-- v1.14 (migration 7) : types de la cuisine, catalogue du foyer, move_catalog, format des données du client (RPE18).
begin;

create function pg_temp.h() returns uuid language sql as $$ select current_setting('tests.h')::uuid $$;
grant execute on function pg_temp.h() to authenticated;
create function pg_temp.owned(e jsonb, owner uuid) returns jsonb language sql as $$ select e || jsonb_build_object('owner', owner) $$;
grant execute on function pg_temp.owned(jsonb, uuid) to authenticated;

-- Types acceptés, chez l'utilisateur.
select tests.act_as('alice');
select tests.check(tests.push(jsonb_build_array(
  tests.entity('foodGroups', '70000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z',
    '{"name": "Mes protéines", "food_ids": [], "archived": false}'),
  tests.entity('cookingModes', '70000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z',
    '{"name": "Poêle", "lines": [], "archived": false}'),
  tests.entity('cookingOverrides', '70000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z',
    '{"replacement_id": null}'))) = 3, 'foodGroups, cookingModes et cookingOverrides acceptés');
select tests.check(public.min_client_format() >= 2, 'min_client_format() >= 2');

-- Format du client : refusé sous min_client_format(), sans rien écrire ; ancienne signature toujours refusée.
select tests.expect_error(format('select public.push_entities(%L, 1)', jsonb_build_array(
  tests.entity('phases', '70000000-0000-4000-8000-000000000009', '2026-01-01T00:00:00.000Z'))), 'RPE18');
select tests.expect_error(format('select public.push_entities(%L, null)', jsonb_build_array(
  tests.entity('phases', '70000000-0000-4000-8000-000000000009', '2026-01-01T00:00:00.000Z'))), 'RPE18');
select tests.expect_error(format('select public.push_entities(%L)', jsonb_build_array(
  tests.entity('phases', '70000000-0000-4000-8000-000000000009', '2026-01-01T00:00:00.000Z'))), 'RPE18');
select tests.check(not exists (select from public.entities where kind = 'phases'), 'refus RPE18 : rien d''écrit');
select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('phases', '70000000-0000-4000-8000-000000000009', '2026-01-01T00:00:00.000Z')),
  public.min_client_format() + 1) = 1, 'format plus récent accepté');

-- Création du foyer : groupes et modes passent dans le foyer (move_catalog), le réglage personnel reste.
select set_config('tests.h', public.create_household('Maison')::text, true);
select tests.check(
  (select array_agg(kind || ':' || (owner_id = pg_temp.h())::text order by kind) from public.entities)
    = array['cookingModes:true', 'cookingOverrides:false', 'foodGroups:true', 'phases:false'],
  'move_catalog : foodGroups et cookingModes au foyer, cookingOverrides personnel');

-- Dans le foyer : groupes et modes acceptés, réglage personnel refusé.
select tests.check(tests.push(jsonb_build_array(
  pg_temp.owned(tests.entity('foodGroups', '70000000-0000-4000-8000-000000000003', '2026-01-02T00:00:00.000Z',
    '{"name": "Féculents", "food_ids": [], "archived": false}'), pg_temp.h()),
  pg_temp.owned(tests.entity('cookingModes', '70000000-0000-4000-8000-000000000004', '2026-01-02T00:00:00.000Z',
    '{"name": "Four", "lines": [], "archived": false}'), pg_temp.h()))) = 2, 'groupes et modes au foyer');
select tests.expect_error(format('select tests.push(%L)', jsonb_build_array(pg_temp.owned(
  tests.entity('cookingOverrides', '70000000-0000-4000-8000-000000000004', '2026-01-02T00:00:00.000Z',
    '{"replacement_id": null}'), pg_temp.h()))), 'RPE09');
select tests.check(not exists (select from public.entities where kind = 'cookingOverrides' and owner_id = pg_temp.h()),
  'aucun réglage personnel au foyer');

-- Bob rejoint : il lit les groupes et modes du foyer, pas le réglage d'alice.
select set_config('tests.code', public.create_invite() ->> 'code', true);
reset role;
select tests.act_as('bob');
select tests.check(public.join_household(current_setting('tests.code')), 'bob rejoint');
select tests.check(
  (select array_agg(kind order by kind) from public.entities)
    = array['cookingModes', 'cookingModes', 'foodGroups', 'foodGroups'],
  'bob voit groupes et modes du foyer, ni le réglage ni la phase d''alice');

-- Départ de bob, puis d'alice, dernière membre : le catalogue du foyer revient chez elle (move_catalog).
select public.leave_household();
reset role;
select tests.act_as('alice');
select public.leave_household();
reset role;
select tests.check(
  (select count(*) from public.entities where owner_id = (select id from tests.ids where name = 'alice')
     and kind in ('foodGroups', 'cookingModes')) = 4
    and not exists (select from public.entities where owner_id = pg_temp.h()),
  'dernier départ : groupes et modes reviennent à la dernière membre (move_catalog)');

rollback;
