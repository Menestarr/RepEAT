-- RepEAT v1.25 : image du plat des recettes (SPEC-v1.25.md §2).
--
-- Un type d'entité : recipeImages (catalogue, partagé par le foyer comme les recettes), id = id de la recette. Vignette
-- en base64 de 24 Ko au plus, sous la limite existante de 64 Kio par entité ; les quotas par propriétaire (migration 4)
-- s'appliquent. Aucun relèvement du format des données du client : une app v1.24 conserve le champ `emoji` d'une
-- recette qu'elle réenregistre (copie de l'objet entier) et ignore le nouveau type.

alter table public.entities drop constraint entities_kind;
alter table public.entities add constraint entities_kind check (
  kind in ('foods', 'recipes', 'recipeVersions', 'phases', 'days', 'templates', 'cycleSettings', 'periods',
    'foodGroups', 'cookingModes', 'cookingOverrides', 'recipeImages')
);

-- ---------- Catalogue du foyer ----------

/* Identique à la migration 7, avec recipeImages dans les types du catalogue. */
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
  if in_household and new.kind not in ('foods', 'recipes', 'recipeVersions', 'foodGroups', 'cookingModes', 'recipeImages') then
    raise exception 'Seuls les aliments, les recettes, leurs images, les groupes et les modes de cuisson se partagent dans un foyer.'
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

/* Identique à la migration 7, avec recipeImages dans les types du catalogue. */
create or replace function public.move_catalog(source uuid, target uuid) returns void
language plpgsql
volatile
set search_path = ''
as $$
begin
  perform public.lock_owners(source, target);
  insert into public.entities as e (owner_id, kind, id, data)
  select target, kind, id, data from public.entities
  where owner_id = source and kind in ('foods', 'recipes', 'recipeVersions', 'foodGroups', 'cookingModes', 'recipeImages')
  order by seq
  on conflict (owner_id, kind, id) do update
    set data = excluded.data
    where e.kind <> 'recipeVersions' and excluded.updated_at > e.updated_at;
  delete from public.entities
  where owner_id = source and kind in ('foods', 'recipes', 'recipeVersions', 'foodGroups', 'cookingModes', 'recipeImages');
end;
$$;
