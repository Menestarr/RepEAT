-- RepEAT v1.5 : comptes et synchronisation (SPEC-v1.5.md §3), cache Open Food Facts (§4.1).
-- Privilèges explicites : on ne compte pas sur les droits par défaut du schéma public,
-- qui dépendent de la date de création du projet Supabase.

-- ---------- Entités synchronisées (§3.3) ----------

create sequence public.entities_seq as bigint;

create table public.entities (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null,
  id uuid not null,
  data jsonb not null,
  -- Dérivés de data par le déclencheur : jamais fournis par le client.
  updated_at timestamptz not null,
  deleted boolean not null default false,
  seq bigint not null,
  primary key (user_id, kind, id),
  constraint entities_kind check (kind in ('foods', 'recipes', 'recipeVersions', 'phases', 'days', 'templates')),
  constraint entities_data_object check (jsonb_typeof(data) = 'object'),
  constraint entities_data_id check (data ->> 'id' = id::text),
  constraint entities_data_size check (octet_length(data::text) < 65536)
);

-- Curseur de récupération : where user_id = auth.uid() and seq > $1 order by seq.
create index entities_user_seq on public.entities (user_id, seq);

alter table public.entities enable row level security;

create policy entities_select on public.entities for select to authenticated
  using (user_id = (select auth.uid()));
create policy entities_insert on public.entities for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy entities_update on public.entities for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
-- Pas de politique delete : tombstones, ou suppression du compte (cascade).

/*
 * Invariants de toute écriture, par push_entities comme par un accès direct à la table :
 * - verrou consultatif par utilisateur, pris avant l'attribution de seq et gardé jusqu'à la fin
 *   de la transaction : les seq d'un utilisateur deviennent visibles dans l'ordre croissant,
 *   le curseur de récupération ne saute aucune ligne ;
 * - updated_at et deleted dérivés de data (created_at pour les versions, qui n'ont pas d'updated_at) ;
 * - date à plus de 10 minutes dans le futur refusée (RPE01) ;
 * - versions de recettes immuables, dernière écriture gagnante pour le reste (mise à jour ignorée) ;
 * - user_id, kind et id non modifiables.
 */
create function public.entities_before_write() returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.user_id, new.kind, new.id) is distinct from (old.user_id, old.kind, old.id) then
    raise exception 'user_id, kind et id ne sont pas modifiables.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));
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

create trigger entities_before_write
  before insert or update on public.entities
  for each row execute function public.entities_before_write();

/*
 * Envoi d'un lot (§3.4) : [{ "kind": ..., "id": ..., "data": {...} }, ...], 500 au plus.
 * security invoker : RLS s'applique. Renvoie le nombre de lignes écrites (insérées ou remplacées).
 */
create function public.push_entities(changes jsonb) returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  written integer;
begin
  if uid is null then
    raise exception 'Connexion requise.' using errcode = '28000';
  end if;
  if jsonb_typeof(changes) is distinct from 'array' then
    raise exception 'changes doit être une liste.' using errcode = '22023';
  end if;
  if jsonb_array_length(changes) > 500 then
    raise exception 'Lot trop grand (500 entités au plus).' using errcode = '54000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));

  with input as (
    -- Un même (kind, id) deux fois dans le lot : le plus récent seulement
    -- (sinon « ON CONFLICT DO UPDATE command cannot affect row a second time »).
    select distinct on (c ->> 'kind', c ->> 'id')
      c ->> 'kind' as kind, (c ->> 'id')::uuid as id, c -> 'data' as data
    from jsonb_array_elements(changes) as c
    order by c ->> 'kind', c ->> 'id', coalesce(c -> 'data' ->> 'updated_at', c -> 'data' ->> 'created_at') desc
  )
  insert into public.entities as e (user_id, kind, id, data)
  select uid, kind, id, data from input
  on conflict (user_id, kind, id) do update
    set data = excluded.data
    where e.kind <> 'recipeVersions' and excluded.updated_at > e.updated_at;

  get diagnostics written = row_count;
  return written;
end;
$$;

/*
 * Suppression du compte (§3.8) : l'utilisateur connecté et, par cascade, ses entités et son usage de l'API.
 * security definer (propriétaire : postgres) : authenticated n'a aucun droit sur auth.users.
 */
create function public.delete_account() returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Connexion requise.' using errcode = '28000';
  end if;
  delete from auth.users where id = uid;
end;
$$;

-- ---------- Cache Open Food Facts et limite de débit (§4.1) ----------
-- RLS sans politique : accès réservé à l'Edge Function (service_role, qui contourne RLS).

create table public.off_products (
  barcode text primary key check (barcode ~ '^[0-9]{8,14}$'),
  -- Réponse brute d'Open Food Facts, produits introuvables compris (durée de cache selon le cas).
  payload jsonb not null,
  fetched_at timestamptz not null default now()
);

create table public.api_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  at timestamptz not null default now()
);

-- Limite par utilisateur : count(*) where user_id = $1 and at >= now() - interval '1 hour'.
create index api_usage_user_at on public.api_usage (user_id, at);

alter table public.off_products enable row level security;
alter table public.api_usage enable row level security;

-- ---------- Privilèges ----------

revoke all on table public.entities, public.off_products, public.api_usage from public, anon, authenticated;
revoke all on sequence public.entities_seq from public, anon, authenticated;
revoke all on function public.entities_before_write(), public.push_entities(jsonb), public.delete_account()
  from public, anon, authenticated;

grant select, insert, update on table public.entities to authenticated;
-- nextval dans le déclencheur, exécuté avec les droits de l'appelant.
grant usage on sequence public.entities_seq to authenticated;
grant execute on function public.push_entities(jsonb), public.delete_account() to authenticated;

grant select, insert, update, delete on table public.off_products, public.api_usage to service_role;
grant usage on sequence public.api_usage_id_seq to service_role;
