-- Départ (promotion du plus ancien, dernier membre), retrait, renommage, suppression de compte d'un membre
-- et du dernier membre, suppression depuis le tableau de bord.
begin;

create function pg_temp.uid(who text) returns uuid language sql as $$ select id from tests.ids where name = who $$;
/* who rejoint le foyer de host. */
create function pg_temp.enter(who text, host text) returns void language plpgsql as $$
declare code text;
begin
  perform tests.act_as(host);
  code := public.create_invite() ->> 'code';
  reset role;
  perform tests.act_as(who);
  perform tests.check(public.join_household(code), who || ' rejoint');
  reset role;
end $$;
create function pg_temp.role_of(who text) returns text language sql as $$
  select role from public.household_members where user_id = pg_temp.uid(who)
$$;
create function pg_temp.food(id text, name text) returns jsonb language sql as $$
  select tests.entity('foods', id, '2026-01-01T00:00:00.000Z', jsonb_build_object('name', name))
$$;

-- Foyer d'alice (propriétaire), bob, carol, dave, arrivés dans cet ordre.
select tests.act_as('alice');
select set_config('tests.h', public.create_household('Maison')::text, true);
select public.push_entities(jsonb_build_array(
  pg_temp.food('80000000-0000-4000-8000-000000000001', 'Riz') || jsonb_build_object('owner', current_setting('tests.h')),
  tests.entity('days', '80000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z')));
reset role;
select pg_temp.enter('bob', 'alice');
select pg_temp.enter('carol', 'alice');
select pg_temp.enter('dave', 'alice');

-- Retrait : propriétaire seulement, pas soi-même, membre du foyer seulement.
select tests.act_as('bob');
select tests.expect_error(format('select public.remove_member(%L)', pg_temp.uid('carol')), 'RPE04');
reset role;
select tests.act_as('alice');
select tests.expect_error(format('select public.remove_member(%L)', pg_temp.uid('alice')), 'RPE10');
select tests.expect_error(format('select public.remove_member(%L)', gen_random_uuid()), 'RPE10');
select public.remove_member(pg_temp.uid('dave'));
reset role;
select tests.check(pg_temp.role_of('dave') is null, 'dave retiré');
select tests.act_as('dave');
select tests.check(public.my_household() is null, 'dave n''a plus de foyer');
select tests.check((select count(*) from public.entities) = 0, 'dave ne lit plus le catalogue');
reset role;
select tests.act_as('carol');
select tests.expect_error(format('select public.remove_member(%L)', pg_temp.uid('dave')), 'RPE04');
reset role;

-- Le propriétaire part : bob, le plus ancien, est promu ; le catalogue reste au foyer.
select tests.act_as('alice');
select public.leave_household();
select tests.check(public.my_household() is null, 'alice est partie');
select tests.check((select array_agg(kind) from public.entities) = array['days'], 'alice garde ses journées, pas le catalogue');
select tests.expect_error('select public.leave_household()', 'RPE03');
reset role;
select tests.check(pg_temp.role_of('bob') = 'owner' and pg_temp.role_of('carol') = 'member', 'bob promu');
select tests.check(
  (select count(*) from public.entities where owner_id = current_setting('tests.h')::uuid) = 1, 'catalogue du foyer intact');
select tests.act_as('bob');
select public.rename_household('Coloc');
reset role;
select tests.check((select name from public.households) = 'Coloc', 'renommé par le nouveau propriétaire');

-- Un membre supprime son compte : il quitte le foyer, ses données personnelles disparaissent, le catalogue reste.
select tests.act_as('carol');
select public.push_entities(jsonb_build_array(
  tests.entity('phases', '80000000-0000-4000-8000-000000000003', '2026-01-01T00:00:00.000Z'),
  pg_temp.food('80000000-0000-4000-8000-000000000004', 'Pâtes') || jsonb_build_object('owner', current_setting('tests.h'))));
insert into public.profiles (display_name) values ('Carol');
select public.delete_account();
reset role;
select tests.check(not exists (select from auth.users where id = pg_temp.uid('carol')), 'carol supprimée');
select tests.check(pg_temp.role_of('carol') is null, 'carol n''est plus membre');
select tests.check(not exists (select from public.entities where owner_id = pg_temp.uid('carol')), 'données de carol supprimées');
select tests.check(not exists (select from public.profiles where user_id = pg_temp.uid('carol')), 'profil de carol supprimé');
select tests.check(
  (select count(*) from public.entities where owner_id = current_setting('tests.h')::uuid) = 2, 'catalogue créé par carol gardé');

-- Dernier membre qui part : le foyer est supprimé, son catalogue serveur devient le catalogue personnel du partant.
select tests.act_as('bob');
select public.push_entities(jsonb_build_array(
  -- Copie personnelle périmée (app v1.5) : la version du foyer, plus récente, gagne.
  tests.entity('foods', '80000000-0000-4000-8000-000000000001', '2025-12-01T00:00:00.000Z', '{"name": "Riz perso"}')));
select public.leave_household();
select tests.check(
  (select array_agg(data ->> 'name' order by id) from public.entities where kind = 'foods') = array['Riz', 'Pâtes'],
  'catalogue du foyer transféré à bob');
reset role;
select tests.check(not exists (select from public.households), 'foyer supprimé');
select tests.check(not exists (select from public.entities where owner_id = current_setting('tests.h')::uuid),
  'plus de lignes du foyer');

-- Dernier membre qui supprime son compte : foyer et catalogue serveur supprimés.
select tests.act_as('alice');
select set_config('tests.h', public.create_household('Solo')::text, true);
select public.push_entities(jsonb_build_array(
  pg_temp.food('80000000-0000-4000-8000-000000000005', 'Lentilles') || jsonb_build_object('owner', current_setting('tests.h'))));
select set_config('tests.code', public.create_invite() ->> 'code', true);
select public.delete_account();
reset role;
select tests.check(not exists (select from public.households), 'foyer du dernier membre supprimé');
select tests.check(not exists (select from public.household_invites), 'ses invitations aussi');
select tests.check(not exists (select from public.entities where owner_id in (pg_temp.uid('alice'), current_setting('tests.h')::uuid)),
  'aucune donnée d''alice ni du foyer');

-- Suppression depuis le tableau de bord (sans passer par l'app) : même nettoyage, promotion comprise.
select tests.act_as('bob');
select set_config('tests.h', public.create_household('Coloc 2')::text, true);
reset role;
select pg_temp.enter('dave', 'bob');
delete from auth.users where id = pg_temp.uid('bob');
select tests.check(pg_temp.role_of('dave') = 'owner', 'dave promu après suppression de bob');
select tests.check(not exists (select from public.entities where owner_id = pg_temp.uid('bob')), 'données personnelles de bob supprimées');
select tests.check(
  (select count(*) from public.entities where owner_id = current_setting('tests.h')::uuid) = 2,
  'catalogue de bob transféré au foyer à sa création, gardé');

rollback;
