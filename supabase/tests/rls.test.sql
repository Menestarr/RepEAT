-- RLS et privilèges : isolation entre utilisateurs, anonyme refusé, tables du proxy fermées.
begin;

select tests.act_as('alice');
select tests.check(
  public.push_entities(jsonb_build_array(
    tests.entity('foods', '10000000-0000-4000-8000-000000000001', '2026-01-02T00:00:00.000Z', '{"name": "Riz"}'))) = 1,
  'alice écrit sa ligne');
select tests.check((select count(*) from public.entities) = 1, 'alice lit sa ligne');
select tests.check((select owner_id from public.entities) = (select id from tests.ids where name = 'alice'),
  'owner_id forcé à l''appelant');
reset role;

select tests.act_as('bob');
select tests.check((select count(*) from public.entities) = 0, 'bob ne lit pas les lignes d''alice');

-- Même (kind, id) que la ligne d'alice : bob crée sa propre ligne, celle d'alice est intacte.
select public.push_entities(jsonb_build_array(
  tests.entity('foods', '10000000-0000-4000-8000-000000000001', '2026-06-01T00:00:00.000Z', '{"name": "Pirate"}')));
select tests.check((select count(*) from public.entities) = 1, 'bob ne voit que sa ligne');

select tests.expect_error($$
  insert into public.entities (owner_id, kind, id, data)
  select id, 'foods', '10000000-0000-4000-8000-000000000002',
    '{"id": "10000000-0000-4000-8000-000000000002", "updated_at": "2026-01-01T00:00:00Z"}'
  from tests.ids where name = 'alice'
$$, 'RPE03'); -- refusé par le déclencheur, avant RLS

do $$
declare n integer;
begin
  update public.entities set data = data || '{"name": "X"}'
  where owner_id = (select id from tests.ids where name = 'alice');
  get diagnostics n = row_count;
  perform tests.check(n = 0, 'bob ne modifie pas les lignes d''alice');
end
$$;

select tests.expect_error($$
  update public.entities set owner_id = (select id from tests.ids where name = 'alice')
$$, '42501');
select tests.expect_error('delete from public.entities', '42501');
select tests.expect_error('select * from auth.users', '42501');
select tests.expect_error('select * from public.off_products', '42501');
select tests.expect_error('select * from public.api_usage', '42501');
select tests.expect_error($$insert into public.api_usage (user_id) select id from tests.ids where name = 'bob'$$, '42501');
reset role;

select tests.check(
  (select data ->> 'name' from public.entities where owner_id = (select id from tests.ids where name = 'alice')) = 'Riz',
  'la ligne d''alice est intacte');

select tests.act_as(null);
select tests.expect_error('select * from public.entities', '42501');
select tests.expect_error($$select public.push_entities('[]')$$, '42501');
select tests.expect_error('select public.delete_account()', '42501');
select tests.expect_error('select * from public.off_products', '42501');
select tests.expect_error('select * from public.api_usage', '42501');
reset role;

-- service_role (Edge Function) : accès au cache et au compteur, RLS contournée.
set local role service_role;
insert into public.off_products (barcode, payload) values ('3017620422003', '{"name": "Pâte à tartiner"}');
insert into public.off_products (barcode, payload) values ('12345678', '{"status": 0}')
  on conflict (barcode) do update set payload = excluded.payload, fetched_at = now();
insert into public.api_usage (user_id) select id from tests.ids where name = 'bob';
select tests.check((select count(*) from public.api_usage) = 1, 'service_role lit api_usage');
select tests.check((select count(*) from public.api_usage
  where user_id = (select id from tests.ids where name = 'bob') and at >= now() - interval '1 hour') = 1, 'comptage horaire');
delete from public.api_usage where at < now() - interval '1 hour';
select tests.expect_error($$insert into public.off_products (barcode, payload) values ('12ab', '{}')$$, '23514');
reset role;

rollback;
