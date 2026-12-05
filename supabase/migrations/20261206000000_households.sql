-- RepEAT v1.6 : foyer (catalogue partagé), profils (SPEC-v1.6.md §2).
-- Migre la table entities en place : les lignes existantes gardent leur propriétaire (l'utilisateur).
--
-- Codes d'erreur propres à l'app (SQLSTATE), traduits par le client (src/cloud/householdErrors.ts) :
--   RPE01 horloge de l'appareil en avance (migration 1)
--   RPE02 déjà membre d'un foyer          RPE03 pas membre de ce foyer
--   RPE04 réservé au propriétaire du foyer RPE06 foyer complet (8 membres)
--   RPE07 trop de tentatives de code       RPE08 trop d'invitations en cours (5)
--   RPE09 type personnel dans un foyer     RPE10 membre impossible à retirer
--   RPE11 nom invalide
-- Code d'invitation refusé (inconnu, expiré, déjà utilisé) : join_household renvoie false au lieu de lever
-- une erreur, sinon la tentative serait annulée avec la transaction et ne compterait pas dans la limite.

-- Sur Supabase, pgcrypto est déjà installée dans le schéma extensions : sans effet.
create extension if not exists pgcrypto with schema extensions;

-- ---------- Foyers, membres, invitations, profils (§2.2) ----------

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now(),
  constraint households_name check (char_length(name) between 1 and 40 and name = btrim(name) and name !~ '[[:cntrl:]]')
);

create table public.household_members (
  household_id uuid not null references public.households (id) on delete cascade,
  -- Un foyer au plus par compte.
  user_id uuid not null unique references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'member')),
  -- clock_timestamp : ordre d'arrivée strict, même dans une transaction (promotion du plus ancien).
  joined_at timestamptz not null default clock_timestamp(),
  primary key (household_id, user_id)
);

create table public.household_invites (
  -- sha256 du code normalisé : le code en clair n'est jamais stocké.
  code_hash bytea primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_by uuid references auth.users (id) on delete set null,
  used_at timestamptz
);

create index household_invites_household on public.household_invites (household_id);

create table public.join_attempts (
  user_id uuid not null references auth.users (id) on delete cascade,
  at timestamptz not null default now()
);

create index join_attempts_user_at on public.join_attempts (user_id, at);

create table public.profiles (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  display_name text not null,
  updated_at timestamptz not null default now(),
  constraint profiles_display_name
    check (char_length(display_name) between 1 and 40 and display_name = btrim(display_name) and display_name !~ '[[:cntrl:]]')
);

alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.household_invites enable row level security;
alter table public.join_attempts enable row level security;
alter table public.profiles enable row level security;

/*
 * Foyer de l'appelant, ou null. security definer : lu par les politiques RLS (dont celles de household_members,
 * qui ne peuvent pas se lire elles-mêmes sans récursion).
 */
create function public.my_household_id() returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select household_id from public.household_members where user_id = auth.uid()
$$;

create policy households_select on public.households for select to authenticated
  using (id = (select public.my_household_id()));
create policy household_members_select on public.household_members for select to authenticated
  using (household_id = (select public.my_household_id()));
-- Invitations et tentatives : aucune politique, accès par les fonctions seulement.

create policy profiles_select on public.profiles for select to authenticated
  using (
    user_id = (select auth.uid())
    or user_id in (select m.user_id from public.household_members m where m.household_id = (select public.my_household_id()))
  );
create policy profiles_insert on public.profiles for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy profiles_update on public.profiles for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy profiles_delete on public.profiles for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------- Entités : propriétaire utilisateur ou foyer (§2.1) ----------

-- Plus de clé étrangère : le propriétaire peut être un foyer. Le nettoyage à la suppression d'un compte
-- passe par purge_user (delete_account et déclencheur sur auth.users).
alter table public.entities drop constraint entities_user_id_fkey;
alter table public.entities rename column user_id to owner_id;
-- La clé primaire (owner_id, kind, id) et l'index (owner_id, seq) suivent le renommage de la colonne.
alter index public.entities_user_seq rename to entities_owner_seq;

alter table public.entities add column updated_by uuid;
-- Lignes existantes : écrites par leur propriétaire. Déclencheur suspendu : seq inchangé, aucun curseur ne repart.
alter table public.entities disable trigger entities_before_write;
update public.entities set updated_by = owner_id;
alter table public.entities enable trigger entities_before_write;

drop policy entities_select on public.entities;
drop policy entities_insert on public.entities;
drop policy entities_update on public.entities;

create policy entities_select on public.entities for select to authenticated
  using (owner_id = (select auth.uid()) or owner_id = (select public.my_household_id()));
create policy entities_insert on public.entities for insert to authenticated
  with check (owner_id = (select auth.uid()) or owner_id = (select public.my_household_id()));
create policy entities_update on public.entities for update to authenticated
  using (owner_id = (select auth.uid()) or owner_id = (select public.my_household_id()))
  with check (owner_id = (select auth.uid()) or owner_id = (select public.my_household_id()));

/*
 * Invariants v1.5 conservés, et :
 * - verrou consultatif par propriétaire : les seq d'un propriétaire deviennent visibles dans l'ordre croissant,
 *   même quand plusieurs membres d'un foyer écrivent en même temps ;
 * - propriétaire = l'appelant, ou son foyer pour le catalogue seulement (RPE03, RPE09) ; vérifié avant RLS,
 *   qui reste la seconde barrière. Sans utilisateur (service_role) : seul le type est vérifié ;
 * - updated_by : l'appelant, jamais fourni par le client.
 */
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
  if in_household and new.kind not in ('foods', 'recipes', 'recipeVersions') then
    raise exception 'Seuls les aliments et les recettes se partagent dans un foyer.' using errcode = 'RPE09';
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

/*
 * Envoi d'un lot : [{ "owner"?: uuid, "kind": ..., "id": ..., "data": {...} }, ...], 500 au plus.
 * owner absent : l'appelant (app v1.5). Verrous pris d'avance dans l'ordre des propriétaires :
 * deux envois qui touchent les mêmes propriétaires ne peuvent pas s'interbloquer.
 */
create or replace function public.push_entities(changes jsonb) returns integer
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

-- ---------- Fonctions internes (aucun droit d'exécution pour l'API) ----------

/* Verrous consultatifs de deux propriétaires, dans l'ordre de push_entities. */
create function public.lock_owners(a uuid, b uuid) returns void
language sql
volatile
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended(o::text, 0)) from (values (a), (b)) as v (o) order by o
$$;

/*
 * Copie le catalogue d'un propriétaire chez un autre (dernière écriture gagnante, versions en insertion seule),
 * puis le supprime chez la source.
 */
create function public.move_catalog(source uuid, target uuid) returns void
language plpgsql
volatile
set search_path = ''
as $$
begin
  perform public.lock_owners(source, target);
  insert into public.entities as e (owner_id, kind, id, data)
  select target, kind, id, data from public.entities
  where owner_id = source and kind in ('foods', 'recipes', 'recipeVersions')
  order by seq
  on conflict (owner_id, kind, id) do update
    set data = excluded.data
    where e.kind <> 'recipeVersions' and excluded.updated_at > e.updated_at;
  delete from public.entities where owner_id = source and kind in ('foods', 'recipes', 'recipeVersions');
end;
$$;

/*
 * Départ d'un membre (§2.3). Propriétaire qui part : le plus ancien membre restant devient propriétaire.
 * Dernier membre : le foyer est supprimé ; son catalogue serveur passe chez lui (keep_catalog), ou est effacé
 * (suppression du compte). Renvoie false si uid n'est membre d'aucun foyer.
 */
create function public.household_leave(uid uuid, keep_catalog boolean) returns boolean
language plpgsql
volatile
set search_path = ''
as $$
declare
  hid uuid;
  was_owner boolean;
begin
  select household_id into hid from public.household_members where user_id = uid;
  if hid is null then
    return false;
  end if;
  perform from public.households where id = hid for update;
  delete from public.household_members where user_id = uid and household_id = hid returning role = 'owner' into was_owner;
  if was_owner is null then
    return false; -- retiré entre-temps
  end if;
  if not exists (select from public.household_members where household_id = hid) then
    if keep_catalog then
      perform public.move_catalog(hid, uid);
    else
      delete from public.entities where owner_id = hid;
    end if;
    delete from public.households where id = hid;
  elsif was_owner and not exists (select from public.household_members where household_id = hid and role = 'owner') then
    update public.household_members set role = 'owner'
    where (household_id, user_id) = (
      select household_id, user_id from public.household_members where household_id = hid order by joined_at, user_id limit 1);
  end if;
  return true;
end;
$$;

/* Données serveur d'un compte : départ du foyer (catalogue du dernier membre effacé), entités personnelles. */
create function public.purge_user(uid uuid) returns void
language plpgsql
volatile
set search_path = ''
as $$
begin
  perform public.household_leave(uid, false);
  delete from public.entities where owner_id = uid;
end;
$$;

/* Code saisi : majuscules, sans espaces ni tirets ; O, I, L lus 0, 1, 1 (Crockford). */
create function public.normalize_invite_code(code text) returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(translate(upper(left(code, 64)), 'OIL', '011'), '[^0-9A-Z]', '', 'g')
$$;

/* Le foyer de l'appelant, verrouillé ; son rôle. RPE03 s'il n'est membre d'aucun foyer. */
create function public.lock_my_household(out hid uuid, out role text)
language plpgsql
volatile
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Connexion requise.' using errcode = '28000';
  end if;
  hid := public.my_household_id();
  if hid is not null then
    perform from public.households h where h.id = hid for update;
    -- Relu après le verrou : un retrait concurrent a pu passer entre-temps.
    select m.role into role from public.household_members m where m.user_id = uid and m.household_id = hid;
  end if;
  if role is null then
    raise exception 'Vous ne faites partie d''aucun foyer.' using errcode = 'RPE03';
  end if;
end;
$$;

create function public.check_name(name text) returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  name := btrim(name);
  if name is null or char_length(name) not between 1 and 40 or name ~ '[[:cntrl:]]' then
    raise exception 'Nom invalide : de 1 à 40 caractères.' using errcode = 'RPE11';
  end if;
  return name;
end;
$$;

-- ---------- Fonctions de l'API (§2.3) ----------
-- security definer (propriétaire : postgres) : seules portes d'écriture des foyers, membres et invitations.

create function public.create_household(name text) returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  hid uuid;
  clean text := public.check_name(name);
begin
  if uid is null then
    raise exception 'Connexion requise.' using errcode = '28000';
  end if;
  if exists (select from public.household_members where user_id = uid) then
    raise exception 'Vous faites déjà partie d''un foyer.' using errcode = 'RPE02';
  end if;
  insert into public.households (name) values (clean) returning id into hid;
  insert into public.household_members (household_id, user_id, role) values (hid, uid, 'owner');
  perform public.move_catalog(uid, hid);
  return hid;
end;
$$;

/* Code de 10 caractères Crockford base 32 (50 bits), valable 24 h, usage unique. Renvoyé une seule fois. */
create function public.create_invite() returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  h record;
  bytes bytea := extensions.gen_random_bytes(10);
  code text := '';
  expires timestamptz := now() + interval '24 hours';
begin
  select * into h from public.lock_my_household();
  delete from public.household_invites where household_id = h.hid and expires_at <= now();
  if (select count(*) from public.household_invites where household_id = h.hid and used_at is null) >= 5 then
    raise exception 'Trop d''invitations en cours (5 au plus).' using errcode = 'RPE08';
  end if;
  for i in 0..9 loop
    -- 256 est un multiple de 32 : tirage uniforme.
    code := code || substr(alphabet, (get_byte(bytes, i) & 31) + 1, 1);
  end loop;
  insert into public.household_invites (code_hash, household_id, created_by, expires_at)
  values (extensions.digest(code, 'sha256'), h.hid, auth.uid(), expires);
  return jsonb_build_object('code', code, 'expires_at', expires);
end;
$$;

/*
 * Rejoindre un foyer. false : code inconnu, expiré ou déjà utilisé (tentative comptée).
 * Le catalogue personnel de l'appelant passe dans le foyer côté serveur (§2.3) : rien ne se perd, même si
 * aucun de ses appareils n'en a de copie à jour.
 */
create function public.join_household(code text) returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  inv public.household_invites;
begin
  if uid is null then
    raise exception 'Connexion requise.' using errcode = '28000';
  end if;
  -- Deux essais simultanés ne passent pas la limite ensemble.
  perform pg_advisory_xact_lock(hashtextextended('join:' || uid::text, 0));
  delete from public.join_attempts where user_id = uid and at < now() - interval '1 hour';
  if (select count(*) from public.join_attempts where user_id = uid) >= 10 then
    raise exception 'Trop de tentatives, réessayez dans une heure.' using errcode = 'RPE07';
  end if;
  if exists (select from public.household_members where user_id = uid) then
    raise exception 'Vous faites déjà partie d''un foyer.' using errcode = 'RPE02';
  end if;
  insert into public.join_attempts (user_id) values (uid);

  select * into inv from public.household_invites
  where code_hash = extensions.digest(public.normalize_invite_code(code), 'sha256')
  for update;
  if not found or inv.used_at is not null or inv.expires_at <= now() then
    return false;
  end if;
  perform from public.households where id = inv.household_id for update;
  if (select count(*) from public.household_members where household_id = inv.household_id) >= 8 then
    raise exception 'Ce foyer est complet (8 membres).' using errcode = 'RPE06';
  end if;
  insert into public.household_members (household_id, user_id, role) values (inv.household_id, uid, 'member');
  update public.household_invites set used_by = uid, used_at = now() where code_hash = inv.code_hash;
  perform public.move_catalog(uid, inv.household_id);
  return true;
end;
$$;

create function public.leave_household() returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Connexion requise.' using errcode = '28000';
  end if;
  if not public.household_leave(uid, true) then
    raise exception 'Vous ne faites partie d''aucun foyer.' using errcode = 'RPE03';
  end if;
end;
$$;

create function public.remove_member(member uuid) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  h record;
begin
  select * into h from public.lock_my_household();
  if h.role <> 'owner' then
    raise exception 'Réservé au propriétaire du foyer.' using errcode = 'RPE04';
  end if;
  if member is not distinct from auth.uid() then
    raise exception 'Pour partir vous-même, quittez le foyer.' using errcode = 'RPE10';
  end if;
  delete from public.household_members where household_id = h.hid and user_id = member;
  if not found then
    raise exception 'Ce compte ne fait pas partie du foyer.' using errcode = 'RPE10';
  end if;
end;
$$;

create function public.rename_household(name text) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  clean text := public.check_name(name);
  h record;
begin
  select * into h from public.lock_my_household();
  if h.role <> 'owner' then
    raise exception 'Réservé au propriétaire du foyer.' using errcode = 'RPE04';
  end if;
  update public.households set name = clean where id = h.hid;
end;
$$;

-- Lectures : security invoker, RLS filtre.

/* { id, name, role } du foyer de l'appelant, ou null. */
create function public.my_household() returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object('id', h.id, 'name', h.name, 'role', m.role)
  from public.household_members m
  join public.households h on h.id = m.household_id
  where m.user_id = auth.uid()
$$;

/* Membres du foyer de l'appelant : nom affiché (jamais l'e-mail), rôle, arrivée. */
create function public.household_members()
returns table (user_id uuid, display_name text, role text, joined_at timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
  select m.user_id, p.display_name, m.role, m.joined_at
  from public.household_members m
  left join public.profiles p on p.user_id = m.user_id
  where m.household_id = public.my_household_id()
  order by m.joined_at, m.user_id
$$;

-- ---------- Suppression du compte (§2.3) ----------

create or replace function public.delete_account() returns void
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
  perform public.purge_user(uid);
  delete from auth.users where id = uid;
end;
$$;

/* Utilisateur supprimé depuis le tableau de bord : même nettoyage (remplace la cascade de la migration 1). */
create function public.on_auth_user_deleted() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.purge_user(old.id);
  return old;
end;
$$;

-- Supabase autorise les déclencheurs sur auth.users (modèle documenté) ; si un projet le refusait,
-- la migration passe quand même : delete_account nettoie de lui-même, seule la suppression depuis le
-- tableau de bord laisserait alors les données du compte (avertissement affiché par la CLI).
do $$
begin
  create trigger repeat_on_user_deleted before delete on auth.users
    for each row execute function public.on_auth_user_deleted();
exception when insufficient_privilege then
  raise warning 'Déclencheur sur auth.users refusé : supprimer les comptes depuis l''app (delete_account).';
end
$$;

-- ---------- Privilèges ----------

revoke all on table public.households, public.household_members, public.household_invites, public.join_attempts,
  public.profiles from public, anon, authenticated;
revoke all on function
  public.my_household_id(), public.lock_owners(uuid, uuid), public.move_catalog(uuid, uuid),
  public.household_leave(uuid, boolean), public.purge_user(uuid), public.normalize_invite_code(text),
  public.lock_my_household(), public.check_name(text), public.create_household(text), public.create_invite(),
  public.join_household(text), public.leave_household(), public.remove_member(uuid), public.rename_household(text),
  public.my_household(), public.household_members(), public.on_auth_user_deleted()
  from public, anon, authenticated;

grant select on table public.households, public.household_members to authenticated;
grant select, insert, update, delete on table public.profiles to authenticated;
-- my_household_id : lue par les politiques RLS, exécutées avec les droits de l'appelant.
grant execute on function
  public.my_household_id(), public.create_household(text), public.create_invite(), public.join_household(text),
  public.leave_household(), public.remove_member(uuid), public.rename_household(text), public.my_household(),
  public.household_members()
  to authenticated;
