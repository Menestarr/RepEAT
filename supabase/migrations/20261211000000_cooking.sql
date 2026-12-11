-- RepEAT v1.14 : recettes modulables, cuisson et assaisonnement (SPEC-v1.14.md §9).
--
-- Trois types d'entités : foodGroups et cookingModes (catalogue, partagés par le foyer comme les aliments et les
-- recettes), cookingOverrides (personnel, refusé sous un propriétaire foyer par la règle existante, RPE09).
--
-- Blocage des apps antérieures (§9.2) : une app v1.13 retirerait groupes, cuisson et assaisonnement d'une recette
-- qu'elle réenregistre. push_entities exige désormais le format des données du client.
--
-- Code d'erreur propre à l'app (SQLSTATE), suite de la migration 6 :
--   RPE18 app trop ancienne pour enregistrer (format des données inférieur à min_client_format())

alter table public.entities drop constraint entities_kind;
alter table public.entities add constraint entities_kind check (
  kind in ('foods', 'recipes', 'recipeVersions', 'phases', 'days', 'templates', 'cycleSettings', 'periods',
    'foodGroups', 'cookingModes', 'cookingOverrides')
);

-- ---------- Catalogue du foyer ----------

/* Identique à la migration 2, avec foodGroups et cookingModes dans les types du catalogue. */
create or replace function public.entities_before_write() returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  in_household boolean;
begin
  if tg_op = 'UPDATE' and (new.owner_id, new.kind, new.id) is distinct from (old.owner_id, old.kind, old.id) then
    raise exception 'owner_id, kind et id ne sont pas modifiables.' using errcode = '42501';
  end if;
  if uid is not null then
    if new.owner_id is distinct from uid and new.owner_id is distinct from public.my_household_id() then
      raise exception 'Vous ne faites pas partie de ce foyer.' using errcode = 'RPE03';
    end if;
    in_household := new.owner_id <> uid;
  else
    in_household := exists (select from public.households where id = new.owner_id);
  end if;
  if in_household and new.kind not in ('foods', 'recipes', 'recipeVersions', 'foodGroups', 'cookingModes') then
    raise exception 'Seuls les aliments, les recettes, les groupes et les modes de cuisson se partagent dans un foyer.'
      using errcode = 'RPE09';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.owner_id::text, 0));
  new.updated_by := uid;
  new.updated_at := coalesce(new.data ->> 'updated_at', new.data ->> 'created_at')::timestamptz;
  new.deleted := new.data ? 'deleted_at';
  if new.updated_at > now() + interval '10 minutes' then
    raise exception 'L''horloge de l''appareil est en avance, corrigez l''heure puis réessayez.'
      using errcode = 'RPE01', hint = 'clock_ahead';
  end if;
  if tg_op = 'UPDATE' and (old.kind = 'recipeVersions' or new.updated_at <= old.updated_at) then
    return null;
  end if;
  new.seq := nextval('public.entities_seq');
  return new;
end;
$$;

/* Identique à la migration 2, avec foodGroups et cookingModes dans les types du catalogue. */
create or replace function public.move_catalog(source uuid, target uuid) returns void
language plpgsql
volatile
set search_path = ''
as $$
begin
  perform public.lock_owners(source, target);
  insert into public.entities as e (owner_id, kind, id, data)
  select target, kind, id, data from public.entities
  where owner_id = source and kind in ('foods', 'recipes', 'recipeVersions', 'foodGroups', 'cookingModes')
  order by seq
  on conflict (owner_id, kind, id) do update
    set data = excluded.data
    where e.kind <> 'recipeVersions' and excluded.updated_at > e.updated_at;
  delete from public.entities
  where owner_id = source and kind in ('foods', 'recipes', 'recipeVersions', 'foodGroups', 'cookingModes');
end;
$$;

-- ---------- Format des données du client (§9.2) ----------

/* Format minimal accepté à l'envoi. Relever le format plus tard : une migration d'une ligne. */
create function public.min_client_format() returns integer
language sql
immutable
set search_path = ''
as $$
  select 2
$$;

/*
 * Envoi d'un lot (migration 2), avec le format des données du client. Format absent ou inférieur à
 * min_client_format() : refus RPE18, rien n'est écrit.
 */
create function public.push_entities(changes jsonb, client_format integer) returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  owner uuid;
  written integer;
begin
  if uid is null then
    raise exception 'Connexion requise.' using errcode = '28000';
  end if;
  if client_format is null or client_format < public.min_client_format() then
    raise exception 'Mets à jour l''app pour enregistrer.' using errcode = 'RPE18';
  end if;
  if jsonb_typeof(changes) is distinct from 'array' then
    raise exception 'changes doit être une liste.' using errcode = '22023';
  end if;
  if jsonb_array_length(changes) > 500 then
    raise exception 'Lot trop grand (500 entités au plus).' using errcode = '54000';
  end if;

  for owner in
    select distinct coalesce((c ->> 'owner')::uuid, uid) as o from jsonb_array_elements(changes) as c order by o
  loop
    perform pg_advisory_xact_lock(hashtextextended(owner::text, 0));
  end loop;

  with input as (
    -- Un même (propriétaire, kind, id) deux fois dans le lot : le plus récent seulement.
    select distinct on (o, c ->> 'kind', c ->> 'id')
      coalesce((c ->> 'owner')::uuid, uid) as o, c ->> 'kind' as kind, (c ->> 'id')::uuid as id, c -> 'data' as data
    from jsonb_array_elements(changes) as c
    order by o, c ->> 'kind', c ->> 'id', coalesce(c -> 'data' ->> 'updated_at', c -> 'data' ->> 'created_at') desc
  )
  insert into public.entities as e (owner_id, kind, id, data)
  select o, kind, id, data from input
  on conflict (owner_id, kind, id) do update
    set data = excluded.data
    where e.kind <> 'recipeVersions' and excluded.updated_at > e.updated_at;

  get diagnostics written = row_count;
  return written;
end;
$$;

/*
 * Ancienne signature, appelée par les apps antérieures à la v1.14 : refus RPE18, rien n'est écrit. L'app v1.13 affiche
 * « Refus du serveur : Mets à jour l'app pour enregistrer. » et garde ses modifications dans sa file d'envoi.
 */
create or replace function public.push_entities(changes jsonb) returns integer
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception 'Mets à jour l''app pour enregistrer.' using errcode = 'RPE18';
end;
$$;

-- ---------- Privilèges ----------

revoke all on function public.min_client_format(), public.push_entities(jsonb, integer) from public, anon, authenticated;
-- min_client_format : lue par push_entities, exécutée avec les droits de l'appelant.
grant execute on function public.min_client_format(), public.push_entities(jsonb, integer) to authenticated;
