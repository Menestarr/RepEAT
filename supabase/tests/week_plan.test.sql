-- v1.27 (migration 19) : semaine type personnelle, placard partagé par le foyer, move_catalog.
begin;

create function pg_temp.h() returns uuid language sql as $$ select current_setting('tests.h')::uuid $$;
grant execute on function pg_temp.h() to authenticated;
create function pg_temp.owned(e jsonb, owner uuid) returns jsonb language sql as $$ select e || jsonb_build_object('owner', owner) $$;
grant execute on function pg_temp.owned(jsonb, uuid) to authenticated;

select tests.act_as('alice');
select tests.check(tests.push(jsonb_build_array(
  tests.entity('weekPlans', '90000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z',
    '{"days": [[], [], [], [], [], [], []]}'),
  tests.entity('pantry', '90000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z',
    '{"stock": {"quantity": 700, "unit": "g", "at": "2026-01-01T00:00:00.000Z"}}'))) = 2,
  'semaine type et placard acceptés');

-- Création du foyer : le placard suit le catalogue, la semaine type reste personnelle.
select set_config('tests.h', public.create_household('Maison')::text, true);
select tests.check(
  (select array_agg(kind || ':' || (owner_id = pg_temp.h())::text order by kind) from public.entities)
    = array['pantry:true', 'weekPlans:false'],
  'move_catalog : placard seul au foyer');

select tests.expect_error(
  format('select tests.push(%L::jsonb)', jsonb_build_array(pg_temp.owned(
    tests.entity('weekPlans', '90000000-0000-4000-8000-000000000003', '2026-01-02T00:00:00.000Z',
      '{"days": [[], [], [], [], [], [], []]}'), pg_temp.h()))),
  'RPE09');

-- Bob rejoint : il lit et coche les articles du foyer, sans voir la semaine type d'Alice.
select set_config('tests.code', public.create_invite() ->> 'code', true);
reset role;
select tests.act_as('bob');
select tests.check(public.join_household(current_setting('tests.code')), 'bob rejoint');
select tests.check((select array_agg(kind) from public.entities) = array['pantry'], 'bob voit le placard seulement');
select tests.check(tests.push(jsonb_build_array(pg_temp.owned(
  tests.entity('pantry', '90000000-0000-4000-8000-000000000002', '2026-01-03T00:00:00.000Z',
    '{"bought": {"from": "2026-01-05", "to": "2026-01-11"}}'), pg_temp.h()))) = 1, 'bob coche un article');
reset role;

rollback;
