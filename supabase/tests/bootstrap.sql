-- Simulation minimale de ce que Supabase fournit avant nos migrations :
-- rôles de l'API, schéma auth (auth.users, auth.uid()), pgcrypto dans le schéma extensions,
-- outils d'assertion des tests.
-- Jamais appliqué à un vrai projet.

do $$
begin
  if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
end
$$;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key,
  email text
);

-- Même lecture que la fonction de Supabase : claim « sub » du JWT posé par PostgREST.
create function auth.uid() returns uuid
language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

grant usage on schema public to anon, authenticated, service_role;

-- Comme sur Supabase : extensions installées dans leur propre schéma.
create schema extensions;
grant usage on schema extensions to anon, authenticated, service_role;
create extension pgcrypto with schema extensions;

-- ---------- Outils de test ----------

create schema tests;
grant usage on schema tests to anon, authenticated, service_role;

create table tests.ids (name text primary key, id uuid not null);
insert into tests.ids values
  ('alice', '00000000-0000-4000-8000-00000000000a'),
  ('bob', '00000000-0000-4000-8000-00000000000b'),
  ('carol', '00000000-0000-4000-8000-00000000000c'),
  ('dave', '00000000-0000-4000-8000-00000000000d');
insert into auth.users select id, name || '@example.test' from tests.ids;
grant select on tests.ids to anon, authenticated, service_role;

/* Se faire passer pour un utilisateur (nom de tests.ids) ou l'anonyme (null), jusqu'à la fin de la transaction. */
create function tests.act_as(who text) returns void
language plpgsql
as $$
begin
  if who is null then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    execute 'set local role anon';
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', (select id from tests.ids where name = who), 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
  end if;
end;
$$;

/* Lève une exception si l'instruction ne lève pas l'erreur attendue (SQLSTATE). */
create function tests.expect_error(stmt text, code text) returns void
language plpgsql
as $$
begin
  begin
    execute stmt;
  exception when others then
    if sqlstate <> code then
      raise exception 'attendu %, obtenu % (%) pour : %', code, sqlstate, sqlerrm, stmt;
    end if;
    return;
  end;
  raise exception 'erreur % attendue pour : %', code, stmt;
end;
$$;

create function tests.check(ok boolean, what text) returns void
language plpgsql
as $$
begin
  if ok is not true then
    raise exception 'échec : %', what;
  end if;
end;
$$;

/* Entité minimale au format de l'export. */
create function tests.entity(kind text, id text, updated_at text, extra jsonb default '{}') returns jsonb
language sql immutable
as $$
  select jsonb_build_object('kind', kind, 'id', id, 'data',
    jsonb_build_object('id', id, 'created_at', '2026-01-01T00:00:00.000Z')
      || case when kind = 'recipeVersions' then jsonb_build_object('created_at', updated_at)
              else jsonb_build_object('updated_at', updated_at) end
      || extra)
$$;

/*
 * Envoi au format courant du client (push_entities v1.14, migration 7). Les tests de mise à jour, qui s'arrêtent
 * avant la migration 7, appellent l'ancienne signature directement.
 */
create function tests.push(changes jsonb) returns integer
language plpgsql
as $$
begin
  return public.push_entities(changes, public.min_client_format());
end;
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;
