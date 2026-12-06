-- Journées partagées dans le foyer (migration 6) : consentement, réciprocité, membres qui ne partagent pas,
-- non-membres, départ et retrait (clé étrangère), période, projection sans objectif, droits.
begin;

/* Journée minimale d'un membre, à une date. */
create function pg_temp.day(id text, date text, status text default 'draft') returns jsonb language sql as $$
  select tests.entity('days', id, '2026-01-01T00:00:00.000Z', jsonb_build_object(
    'date', date, 'status', status, 'kcal_target_snapshot', 1900,
    'entries', jsonb_build_array(jsonb_build_object('recipe_version_id', 'v1', 'blocks', 2, 'meal', 'diner'))))
$$;
grant execute on function pg_temp.day(text, text, text) to authenticated;
create function pg_temp.uid(name text) returns uuid language sql as $$ select id from tests.ids where tests.ids.name = uid.name $$;
grant execute on function pg_temp.uid(text) to authenticated;

-- Foyer : alice (propriétaire), bob, carol ; dave hors du foyer.
select tests.act_as('alice');
select public.create_household('Maison');
select set_config('tests.c1', public.create_invite() ->> 'code', true);
select set_config('tests.c2', public.create_invite() ->> 'code', true);
select public.push_entities(jsonb_build_array(
  pg_temp.day('70000000-0000-4000-8000-0000000000a1', '2026-03-02'),
  pg_temp.day('70000000-0000-4000-8000-0000000000a2', '2026-03-03', 'validated'),
  pg_temp.day('70000000-0000-4000-8000-0000000000a3', '2026-05-01')));
-- Journée supprimée : jamais partagée.
select public.push_entities(jsonb_build_array(tests.entity('days', '70000000-0000-4000-8000-0000000000a4', '2026-01-02T00:00:00.000Z',
  '{"date": "2026-03-04", "status": "draft", "kcal_target_snapshot": 1900, "entries": [], "deleted_at": "2026-01-02T00:00:00.000Z"}')));
reset role;
select tests.act_as('bob');
select tests.check(public.join_household(current_setting('tests.c1')), 'bob rejoint');
select public.push_entities(jsonb_build_array(pg_temp.day('70000000-0000-4000-8000-0000000000b1', '2026-03-02')));
reset role;
select tests.act_as('carol');
select tests.check(public.join_household(current_setting('tests.c2')), 'carol rejoint');
select public.push_entities(jsonb_build_array(pg_temp.day('70000000-0000-4000-8000-0000000000c1', '2026-03-02')));
reset role;

-- Personne ne partage : rien.
select tests.act_as('alice');
select tests.check((select count(*) from public.household_day_sharing()) = 0, 'personne ne partage');
select tests.check((select count(*) from public.household_shared_days('2026-03-01', '2026-03-31')) = 0, 'rien sans partage');
select tests.expect_error($$select public.set_day_sharing(true, 'hier')$$, '22023');
select tests.expect_error($$select public.set_day_sharing(true, '2026-13-45')$$, '22023');
select tests.expect_error($$select public.set_day_sharing(true, null)$$, '22023');
select public.set_day_sharing(true, '2026-12-10');
select public.set_day_sharing(true, '2026-12-10'); -- idempotent
select tests.check((select count(*) from public.household_shared_days('2026-03-01', '2026-03-31')) = 0,
  'alice partage seule : rien à lire');
-- Période : 31 jours au plus, bornes dans l'ordre.
select tests.expect_error($$select * from public.household_shared_days('2026-03-01', '2026-04-01')$$, 'RPE15');
select tests.expect_error($$select * from public.household_shared_days('2026-03-02', '2026-03-01')$$, 'RPE15');
select tests.expect_error($$select * from public.household_shared_days(null, '2026-03-01')$$, 'RPE15');
select tests.check((select count(*) from public.household_shared_days('2026-03-01', '2026-03-31')) = 0, '31 jours acceptés');
-- Tables inaccessibles directement.
select tests.expect_error('select * from public.day_shares', '42501');
select tests.expect_error($$insert into public.day_shares (user_id, household_id, consent_version) values (auth.uid(), public.my_household_id(), '2026-12-10')$$, '42501');
reset role;

-- Bob ne partage pas : il ne lit rien (réciprocité) mais voit qui partage.
select tests.act_as('bob');
select tests.check((select count(*) from public.household_shared_days('2026-03-01', '2026-03-31')) = 0, 'réciprocité : bob ne lit rien');
select tests.check((select array_agg(user_id) from public.household_day_sharing()) = array[pg_temp.uid('alice')], 'bob voit qu''alice partage');
select public.set_day_sharing(true, '2026-12-10');
-- Bob partage : il lit les journées non supprimées d'alice sur la période, jamais les siennes ni celles de carol.
create temp table got as select * from public.household_shared_days('2026-03-01', '2026-03-31');
select tests.check((select count(*) from got) = 2, 'deux journées d''alice en mars (supprimée exclue, mai hors période)');
select tests.check((select bool_and(user_id = pg_temp.uid('alice')) from got), 'seulement alice');
select tests.check((select array_agg(data ->> 'status' order by data ->> 'date') from got) = array['draft', 'validated'], 'statuts');
select tests.check((select bool_and(not data ? 'kcal_target_snapshot') from got), 'jamais la cible de kcal');
select tests.check((select data -> 'entries' -> 0 ->> 'meal' from got limit 1) = 'diner', 'entrées complètes');
select tests.check((select array_agg(k order by k) from (select distinct jsonb_object_keys(data) as k from got) x)
  = array['created_at', 'date', 'entries', 'id', 'status', 'updated_at'], 'projection : menu seulement');
drop table got;
reset role;

-- Alice lit les journées de bob, pas celles de carol (qui ne partage pas).
select tests.act_as('alice');
select tests.check((select array_agg(distinct user_id) from public.household_shared_days('2026-03-01', '2026-03-31')) = array[pg_temp.uid('bob')],
  'alice lit bob, pas carol');
reset role;

-- Dave, hors du foyer : rien, et ne peut pas partager.
select tests.act_as('dave');
select tests.check((select count(*) from public.household_shared_days('2026-03-01', '2026-03-31')) = 0, 'non-membre : rien');
select tests.check((select count(*) from public.household_day_sharing()) = 0, 'non-membre : aucun partageur visible');
select tests.expect_error($$select public.set_day_sharing(true, '2026-12-10')$$, 'RPE03');
select public.set_day_sharing(false, '2026-12-10'); -- retirer sans foyer : sans effet, sans erreur
reset role;

-- Anonyme : aucun droit.
select tests.act_as(null);
select tests.expect_error($$select * from public.household_shared_days('2026-03-01', '2026-03-31')$$, '42501');
select tests.expect_error($$select public.set_day_sharing(true, '2026-12-10')$$, '42501');
select tests.expect_error($$select * from public.household_day_sharing()$$, '42501');
reset role;

-- Bob retire son partage : alice ne le lit plus, et lui ne lit plus alice.
select tests.act_as('bob');
select public.set_day_sharing(false, null);
select tests.check((select count(*) from public.household_shared_days('2026-03-01', '2026-03-31')) = 0, 'bob ne lit plus');
reset role;
select tests.act_as('alice');
select tests.check((select count(*) from public.household_shared_days('2026-03-01', '2026-03-31')) = 0, 'alice ne lit plus bob');
reset role;

-- Départ : le partage disparaît avec l'appartenance (clé étrangère), et ne revient pas en rejoignant un autre foyer.
select tests.act_as('bob');
select public.set_day_sharing(true, '2026-12-10');
select public.leave_household();
reset role;
select tests.check(not exists (select from public.day_shares where user_id = pg_temp.uid('bob')), 'départ : partage retiré');
-- Retrait par la propriétaire.
select tests.act_as('carol');
select public.set_day_sharing(true, '2026-12-10');
reset role;
select tests.act_as('alice');
select public.remove_member(pg_temp.uid('carol'));
select tests.check((select count(*) from public.household_day_sharing()) = 1, 'retrait : seule alice partage encore');
reset role;
select tests.check(not exists (select from public.day_shares where user_id = pg_temp.uid('carol')), 'retrait : partage retiré');
-- Suppression du compte.
select tests.act_as('alice');
select public.delete_account();
reset role;
select tests.check(not exists (select from public.day_shares), 'suppression du compte : partage retiré');

commit;
