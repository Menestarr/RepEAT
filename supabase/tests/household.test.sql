-- Foyer : création, RLS du catalogue partagé (membre, non-membre, ancien membre, anonyme), données
-- personnelles d'un membre invisibles aux autres, kinds personnels refusés, profils, renommage, privilèges.
begin;

create function pg_temp.h() returns uuid language sql as $$ select current_setting('tests.h')::uuid $$;
grant execute on function pg_temp.h() to authenticated, anon;
/* Entité adressée à un propriétaire (push_entities v1.6). */
create function pg_temp.owned(e jsonb, owner uuid) returns jsonb language sql as $$ select e || jsonb_build_object('owner', owner) $$;
grant execute on function pg_temp.owned(jsonb, uuid) to authenticated;

-- Alice a un catalogue personnel et une journée avant de créer le foyer.
select tests.act_as('alice');
select tests.push(jsonb_build_array(
  tests.entity('foods', '60000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z', '{"name": "Riz"}'),
  tests.entity('days', '60000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z')));
select tests.check(public.my_household() is null, 'pas de foyer au départ');
select tests.expect_error($$select public.create_household('   ')$$, 'RPE11');
select tests.expect_error(format('select public.create_household(%L)', repeat('x', 41)), 'RPE11');
select tests.expect_error($$select public.create_household(E'a\nb')$$, 'RPE11');
select set_config('tests.h', public.create_household('  Maison  ')::text, true);
select tests.check(public.my_household() = jsonb_build_object('id', pg_temp.h(), 'name', 'Maison', 'role', 'owner'),
  'my_household : id, nom nettoyé, rôle owner');
select tests.expect_error($$select public.create_household('Autre')$$, 'RPE02');
select tests.check(
  (select array_agg(owner_id = pg_temp.h() order by kind) from public.entities) = array[false, true],
  'le catalogue personnel passe dans le foyer à la création, la journée reste personnelle');
select tests.check(
  (select updated_by from public.entities where kind = 'foods') = (select id from tests.ids where name = 'alice'),
  'updated_by posé par le déclencheur');

-- Kinds personnels refusés dans un foyer ; owner d'un autre compte refusé.
select tests.expect_error(format('select tests.push(%L)', jsonb_build_array(pg_temp.owned(
  tests.entity('phases', '60000000-0000-4000-8000-000000000003', '2026-01-01T00:00:00.000Z'), pg_temp.h()))), 'RPE09');
select tests.expect_error(format('select tests.push(%L)', jsonb_build_array(pg_temp.owned(
  tests.entity('foods', '60000000-0000-4000-8000-000000000003', '2026-01-01T00:00:00.000Z'),
  (select id from tests.ids where name = 'bob')))), 'RPE03');
select tests.expect_error(format('update public.entities set owner_id = %L where kind = ''days''', pg_temp.h()), '42501');
select tests.expect_error(format('insert into public.households (name) values (%L)', 'Pirate'), '42501');
select tests.expect_error('insert into public.household_members (household_id, user_id, role) select h.id, t.id, ''owner'' from public.households h, tests.ids t where t.name = ''bob''', '42501');
select tests.expect_error('update public.household_members set role = ''owner''', '42501');
select tests.expect_error('delete from public.household_members', '42501');
select tests.expect_error('select * from public.household_invites', '42501');
select tests.expect_error('select * from public.join_attempts', '42501');
select tests.expect_error(format('select public.move_catalog(%L, %L)', pg_temp.h(), pg_temp.h()), '42501');
select tests.expect_error(format('select public.household_leave(%L, true)', pg_temp.h()), '42501');
select tests.expect_error(format('select public.purge_user(%L)', pg_temp.h()), '42501');
select tests.expect_error('select public.lock_my_household()', '42501');

-- Profil : écrit par soi seulement.
insert into public.profiles (display_name) values ('Alice');
select tests.expect_error($$insert into public.profiles (user_id, display_name) select id, 'Usurpé' from tests.ids where name = 'bob'$$, '42501');
select tests.expect_error($$update public.profiles set display_name = ' Alice '$$, '23514');
select public.rename_household('Chez nous');
reset role;

-- Bob rejoint ; Carol reste hors du foyer.
select tests.act_as('alice');
select set_config('tests.code', public.create_invite() ->> 'code', true);
reset role;
select tests.act_as('bob');
insert into public.profiles (display_name) values ('Bob');
select tests.push(jsonb_build_array(
  tests.entity('phases', '60000000-0000-4000-8000-000000000004', '2026-01-01T00:00:00.000Z')));
select tests.check(public.join_household(current_setting('tests.code')), 'bob rejoint');
select tests.check(public.my_household() ->> 'role' = 'member', 'bob est membre');
select tests.check(public.my_household() ->> 'name' = 'Chez nous', 'nom renommé visible');
select tests.check(
  (select count(*) from public.entities where owner_id = pg_temp.h()) = 1, 'bob lit le catalogue du foyer');
select tests.check(
  (select count(*) from public.entities where kind = 'days') = 0, 'bob ne lit pas la journée d''alice');
select tests.check(
  (select array_agg(coalesce(display_name, '?') || ':' || role order by joined_at) from public.household_members())
    = array['Alice:owner', 'Bob:member'], 'membres : nom affiché et rôle');
select tests.check((select count(*) from public.profiles) = 2, 'bob voit le profil d''alice');
select tests.expect_error('select email from auth.users', '42501');
select tests.expect_error($$select public.rename_household('Pirate')$$, 'RPE04');
-- Un membre modifie le catalogue du foyer, jamais les lignes personnelles d'alice.
select tests.push(jsonb_build_array(pg_temp.owned(
  tests.entity('foods', '60000000-0000-4000-8000-000000000001', '2026-01-02T00:00:00.000Z', '{"name": "Riz complet"}'), pg_temp.h())));
do $$
declare n integer;
begin
  update public.entities set data = data || '{"updated_at": "2026-01-03T00:00:00Z"}'
  where owner_id = (select id from tests.ids where name = 'alice');
  get diagnostics n = row_count;
  perform tests.check(n = 0, 'bob ne modifie pas les lignes personnelles d''alice');
end
$$;
reset role;

select tests.act_as('alice');
select tests.check(
  (select data ->> 'name' from public.entities where kind = 'foods') = 'Riz complet', 'alice lit la modification de bob');
select tests.check(
  (select updated_by from public.entities where kind = 'foods') = (select id from tests.ids where name = 'bob'),
  'updated_by : bob');
select tests.check((select count(*) from public.entities where kind = 'phases') = 0, 'alice ne lit pas la phase de bob');
reset role;

select tests.act_as('carol');
select tests.check((select count(*) from public.entities) = 0, 'non-membre : aucune ligne');
select tests.check((select count(*) from public.households) = 0, 'non-membre : aucun foyer');
select tests.check((select count(*) from public.household_members) = 0, 'non-membre : aucun membre');
select tests.check((select count(*) from public.household_members()) = 0, 'non-membre : household_members vide');
select tests.check((select count(*) from public.profiles) = 0, 'non-membre : aucun profil');
select tests.check(public.my_household() is null, 'non-membre : my_household null');
select tests.expect_error(format('select tests.push(%L)', jsonb_build_array(pg_temp.owned(
  tests.entity('foods', '60000000-0000-4000-8000-000000000005', '2026-01-01T00:00:00.000Z'), pg_temp.h()))), 'RPE03');
select tests.expect_error('select public.create_invite()', 'RPE03');
select tests.expect_error('select public.leave_household()', 'RPE03');
select tests.expect_error(format('select public.remove_member(%L)', (select id from tests.ids where name = 'bob')), 'RPE03');
reset role;

-- RLS seule (déclencheur suspendu) : seconde barrière.
alter table public.entities disable trigger entities_before_write;
select tests.act_as('carol');
select tests.expect_error(format($$insert into public.entities (owner_id, kind, id, data, updated_at, seq)
  values (%L, 'foods', '60000000-0000-4000-8000-000000000006',
    '{"id": "60000000-0000-4000-8000-000000000006"}', now(), 0)$$, pg_temp.h()), '42501');
reset role;
alter table public.entities enable trigger entities_before_write;

-- Ancien membre : plus rien du foyer.
select tests.act_as('bob');
select public.leave_household();
select tests.check((select count(*) from public.entities where owner_id = pg_temp.h()) = 0, 'ancien membre : plus de catalogue');
select tests.check((select count(*) from public.profiles) = 1, 'ancien membre : seulement son profil');
select tests.check((select count(*) from public.household_members) = 0, 'ancien membre : plus de membres');
select tests.expect_error(format('select tests.push(%L)', jsonb_build_array(pg_temp.owned(
  tests.entity('foods', '60000000-0000-4000-8000-000000000001', '2026-01-05T00:00:00.000Z'), pg_temp.h()))), 'RPE03');
reset role;

-- Anonyme : rien.
select tests.act_as(null);
select tests.expect_error('select * from public.households', '42501');
select tests.expect_error('select * from public.household_members', '42501');
select tests.expect_error('select * from public.profiles', '42501');
select tests.expect_error('select public.my_household()', '42501');
select tests.expect_error('select public.my_household_id()', '42501');
select tests.expect_error('select * from public.household_members()', '42501');
select tests.expect_error($$select public.create_household('x')$$, '42501');
select tests.expect_error($$select public.join_household('x')$$, '42501');
select tests.expect_error('select public.create_invite()', '42501');
select tests.expect_error('select public.leave_household()', '42501');
reset role;

-- Privilèges et fonctions : security definer avec search_path vide, aucune fonction exécutable par anon.
select tests.check(
  (select bool_and(proconfig @> array['search_path=""']) from pg_proc where pronamespace = 'public'::regnamespace),
  'search_path fixé sur toutes les fonctions');
select tests.check(
  not exists (select from pg_proc where pronamespace = 'public'::regnamespace and has_function_privilege('anon', oid, 'execute')),
  'anon : aucune fonction');
select tests.check(
  (select array_agg(proname::text order by proname) from pg_proc
   where pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', oid, 'execute'))
  = array['accept_privacy', 'create_household', 'create_invite', 'delete_account', 'delete_push_subscription',
          'fold_text', 'has_unsafe_chars', 'household_day_sharing', 'household_members', 'household_shared_days',
          'join_household', 'leave_household', 'min_client_format', 'my_household', 'my_household_id',
          'my_privacy_consent', 'my_push_subscription', 'note_product', 'propose_product', 'push_entities',
          'push_entities', 'reel_import_allowed', 'remove_member',
          'rename_household', 'save_push_subscription', 'search_products', 'set_day_sharing'],
  'authenticated : seulement les fonctions de l''API');
select tests.check(
  not exists (select from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
    and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('anon', c.oid, 'insert'))),
  'anon : aucune table');
select tests.check(
  not exists (select from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity),
  'RLS sur toutes les tables');
select tests.check(not has_table_privilege('authenticated', 'public.households', 'insert,update,delete'), 'foyers en lecture seule');
select tests.check(not has_table_privilege('authenticated', 'public.household_members', 'insert,update,delete'),
  'membres en lecture seule');

rollback;
