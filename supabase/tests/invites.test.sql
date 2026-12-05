-- Invitations : code (format, hachage), expiration, usage unique, invitations actives, tentatives, foyer complet,
-- catalogue personnel transféré au foyer à l'arrivée.
begin;

create function pg_temp.uid(who text) returns uuid language sql as $$ select id from tests.ids where name = who $$;
create function pg_temp.invite(who text) returns text language plpgsql as $$
declare code text;
begin
  perform tests.act_as(who);
  code := public.create_invite() ->> 'code';
  reset role;
  return code;
end $$;
create function pg_temp.join(who text, code text) returns boolean language plpgsql as $$
declare ok boolean;
begin
  perform tests.act_as(who);
  ok := public.join_household(code);
  reset role;
  return ok;
end $$;

-- Neuf utilisateurs de plus, pour remplir un foyer.
insert into tests.ids select 'u' || i, ('70000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid from generate_series(1, 9) i;
insert into auth.users select id, name || '@example.test' from tests.ids where name like 'u%';

select tests.act_as('alice');
select public.create_household('Maison');
create temp table invite on commit drop as select public.create_invite() as r;
reset role;

-- Code : 10 caractères Crockford, haché, expire dans 24 h.
select tests.check((select r ->> 'code' ~ '^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{10}$' from invite), 'format du code');
select tests.check(
  (select (r ->> 'expires_at')::timestamptz = now() + interval '24 hours' from invite), 'valable 24 h');
select tests.check(
  (select code_hash = extensions.digest(r ->> 'code', 'sha256') from public.household_invites, invite), 'seul le hachage est stocké');
select tests.check(
  not exists (select from public.household_invites, invite
    where position(convert_to(r ->> 'code', 'UTF8') in code_hash) > 0 or created_by is null),
  'code en clair absent');
select tests.check(
  (select count(distinct x) from (select pg_temp.invite('alice') as x from generate_series(1, 4)) s) = 4, 'codes distincts');
-- 5 invitations actives au plus.
select tests.check((select count(*) from public.household_invites where used_at is null) = 5, '5 invitations actives');
select tests.act_as('alice');
select tests.expect_error('select public.create_invite()', 'RPE08');
reset role;

-- Saisie : casse, espaces, tirets, O/I/L ignorés ou lus 0/1/1.
create function pg_temp.messy(code text) returns text language sql as $$
  select lower(substr(code, 1, 5)) || ' - ' || replace(replace(substr(code, 6), '0', 'o'), '1', 'l')
$$;
select tests.check(public.normalize_invite_code(pg_temp.messy('AB01CDEF1G')) = 'AB01CDEF1G', 'normalisation');
select tests.check(pg_temp.join('bob', (select pg_temp.messy(r ->> 'code') from invite)), 'bob rejoint avec un code mal saisi');

-- Usage unique : l'invitation est consommée.
select tests.check(not pg_temp.join('carol', (select r ->> 'code' from invite)), 'code déjà utilisé refusé');
select tests.check(
  (select used_by = pg_temp.uid('bob') and used_at is not null from public.household_invites, invite
   where code_hash = extensions.digest(r ->> 'code', 'sha256')),
  'invitation marquée utilisée');
select tests.check((select count(*) from public.household_invites where used_at is null) = 4, 'une place d''invitation libérée');

-- Expirée : refusée ; nettoyée à la création suivante.
update public.household_invites set expires_at = now() - interval '1 second' where used_at is null;
create temp table expired on commit drop as
  select code_hash from public.household_invites where used_at is null;
select tests.check(not pg_temp.join('carol', 'ZZZZZZZZZZ'), 'code inconnu refusé');
create temp table fresh on commit drop as select pg_temp.invite('bob') as code;
select tests.check(
  not exists (select from public.household_invites where code_hash in (select code_hash from expired)), 'expirées nettoyées');
update public.household_invites set expires_at = now() - interval '1 second'
  where code_hash = (select extensions.digest(code, 'sha256') from fresh);
select tests.check(not pg_temp.join('carol', (select code from fresh)), 'code expiré refusé');

-- Déjà membre. (Code créé avant act_as : pg_temp.invite change d'utilisateur.)
select set_config('tests.code', pg_temp.invite('alice'), true);
select tests.act_as('bob');
select tests.expect_error(format('select public.join_household(%L)', current_setting('tests.code')), 'RPE02');
reset role;

-- Limite de tentatives : 10 par heure, échecs compris (carol en a déjà 3).
select tests.check((select count(*) from public.join_attempts where user_id = pg_temp.uid('carol')) = 3, 'échecs comptés');
select pg_temp.join('carol', 'AAAAAAAAAA') from generate_series(1, 7);
select set_config('tests.code', pg_temp.invite('alice'), true);
select tests.act_as('carol');
select tests.expect_error(format('select public.join_household(%L)', current_setting('tests.code')), 'RPE07');
reset role;
update public.join_attempts set at = now() - interval '61 minutes' where user_id = pg_temp.uid('carol');
select tests.check(pg_temp.join('carol', pg_temp.invite('alice')), 'tentatives anciennes oubliées');
select tests.check((select count(*) from public.join_attempts where user_id = pg_temp.uid('carol')) = 1, 'anciennes supprimées');

-- Foyer complet : 8 membres.
select tests.check(pg_temp.join('u' || i, pg_temp.invite('alice')), 'u' || i || ' rejoint') from generate_series(1, 5) i;
select tests.check((select count(*) from public.household_members) = 8, '8 membres');
create temp table last_code on commit drop as select pg_temp.invite('alice') as code;
select set_config('tests.code', (select code from last_code), true);
select tests.act_as('u6');
select tests.expect_error(format('select public.join_household(%L)', current_setting('tests.code')), 'RPE06');
reset role;
select tests.check(
  (select used_at is null from public.household_invites where code_hash = (select extensions.digest(code, 'sha256') from last_code)),
  'invitation non consommée par un refus');

-- Arrivée : le catalogue personnel passe dans le foyer (dernière écriture gagnante), le reste ne bouge pas.
select tests.act_as('bob');
select public.leave_household();
select public.push_entities(jsonb_build_array(
  tests.entity('foods', '71000000-0000-4000-8000-000000000001', '2026-01-05T00:00:00.000Z', '{"name": "Récent"}'),
  tests.entity('foods', '71000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z', '{"name": "Vieux"}'),
  tests.entity('recipeVersions', '71000000-0000-4000-8000-000000000003', '2026-01-01T00:00:00.000Z', '{"lines": [1]}'),
  tests.entity('templates', '71000000-0000-4000-8000-000000000004', '2026-01-01T00:00:00.000Z')));
reset role;
select tests.act_as('alice');
select public.push_entities(jsonb_build_array(
  tests.entity('foods', '71000000-0000-4000-8000-000000000001', '2026-01-02T00:00:00.000Z', '{"name": "Foyer"}')
    || jsonb_build_object('owner', public.my_household_id()),
  tests.entity('foods', '71000000-0000-4000-8000-000000000002', '2026-01-02T00:00:00.000Z', '{"name": "Foyer"}')
    || jsonb_build_object('owner', public.my_household_id()),
  tests.entity('recipeVersions', '71000000-0000-4000-8000-000000000003', '2026-01-02T00:00:00.000Z', '{"lines": []}')
    || jsonb_build_object('owner', public.my_household_id())));
reset role;
select tests.check(pg_temp.join('bob', pg_temp.invite('alice')), 'bob revient');
select tests.check(
  (select array_agg(data ->> 'name' order by id) from public.entities where kind = 'foods'
     and owner_id = (select household_id from public.household_members where user_id = pg_temp.uid('bob')))
  = array['Récent', 'Foyer'], 'transfert : dernière écriture gagnante');
select tests.check(
  (select data -> 'lines' from public.entities where kind = 'recipeVersions') = '[]', 'versions existantes immuables');
select tests.check(
  (select array_agg(kind order by kind) from public.entities where owner_id = pg_temp.uid('bob')) = array['templates'],
  'plus de catalogue personnel, modèles gardés');

-- Sans compte : refus.
set local role authenticated;
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select tests.expect_error($$select public.join_household('x')$$, '28000');
select tests.expect_error($$select public.create_household('x')$$, '28000');
select tests.expect_error('select public.create_invite()', '28000');
reset role;

rollback;
