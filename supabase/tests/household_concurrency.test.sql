-- Verrou et curseur par propriétaire : deux membres qui écrivent en même temps dans le foyer sont sérialisés
-- (le curseur du foyer ne saute aucune ligne) ; une écriture personnelle concurrente n'attend pas, et son seq,
-- plus grand, montre pourquoi un curseur global sauterait la ligne du foyer encore en cours.
-- Sessions parallèles via dblink ; :conn est l'URL de cette base (fournie par run.sh).
create extension dblink;

-- Foyer d'alice et bob, validé (visible des autres sessions).
begin;
select tests.act_as('alice');
select set_config('tests.code', public.create_invite() ->> 'code', true)
from (select public.create_household('Maison')) as h;
reset role;
select tests.act_as('bob');
select tests.check(public.join_household(current_setting('tests.code')), 'bob rejoint');
reset role;
commit;

create function pg_temp.hid() returns uuid language sql as $$ select id from public.households $$;
create function pg_temp.food(id text) returns jsonb language sql as $$
  select tests.entity('foods', id, '2026-01-01T00:00:00.000Z') || jsonb_build_object('owner', pg_temp.hid())
$$;

/* Envoi d'un lot par un utilisateur, transaction laissée ouverte sauf si tail = 'commit;'. */
create function pg_temp.push_as(who text, changes jsonb, tail text default '') returns text
language sql
as $$
  select format('begin; set local role authenticated; set local request.jwt.claims = %L; '
    'do $d$ begin perform public.push_entities(%L); end $d$; %s',
    json_build_object('sub', (select id from tests.ids where name = who))::text, changes, tail)
$$;

/* Lit tous les résultats d'une requête asynchrone (un par instruction), jusqu'à la fin. */
create function pg_temp.drain(c text) returns void language plpgsql as $$
begin
  loop
    exit when not exists (select from dblink_get_result(c, false) as r(status text));
  end loop;
end $$;

/* Lignes du foyer après un curseur, comme le client v1.6 (lu en superutilisateur : toutes les lignes validées). */
create function pg_temp.household_after(cursor bigint) returns bigint[] language sql as $$
  select coalesce(array_agg(seq order by seq), '{}') from public.entities where owner_id = pg_temp.hid() and seq > cursor
$$;

select dblink_connect('a', :'conn');
select dblink_connect('b', :'conn');
select dblink_connect('c', :'conn');

-- A : alice écrit dans le foyer, transaction ouverte (verrou du foyer tenu, seq attribué).
select dblink_exec('a', pg_temp.push_as('alice', jsonb_build_array(pg_temp.food('90000000-0000-4000-8000-000000000001'))));
create temp table a_seq as
  select seq from dblink('a', 'select seq from public.entities where id = ''90000000-0000-4000-8000-000000000001''') as r(seq bigint);

-- B : bob écrit dans le même foyer, doit attendre A.
select dblink_send_query('b', pg_temp.push_as('bob', jsonb_build_array(pg_temp.food('90000000-0000-4000-8000-000000000002')), 'commit;'));
-- C : écriture personnelle de bob, autre propriétaire : n'attend pas.
select dblink_exec('c', pg_temp.push_as('bob', jsonb_build_array(
  tests.entity('days', '90000000-0000-4000-8000-000000000003', '2026-01-01T00:00:00.000Z')), 'commit;'));

select pg_sleep(0.3);
select tests.check(dblink_is_busy('b') = 1, 'le second membre attend le premier');
select tests.check(
  (select seq from public.entities where id = '90000000-0000-4000-8000-000000000003') > (select seq from a_seq),
  'l''écriture personnelle, validée, a un seq plus grand que celle du foyer en cours : un curseur global la sauterait');
select tests.check(pg_temp.household_after(0) = '{}', 'rien du foyer n''est visible avant la validation de A');

select dblink_exec('a', 'commit');
select pg_temp.drain('b');

select tests.check(
  (select seq from public.entities where id = '90000000-0000-4000-8000-000000000002')
    > (select seq from public.entities where id = '90000000-0000-4000-8000-000000000001'),
  'seq du foyer attribués dans l''ordre des validations');
select tests.check(cardinality(pg_temp.household_after(0)) = 2, 'curseur du foyer : les deux lignes, aucune sautée');

-- Deux appareils d'alice envoient chacun un lot à deux propriétaires (personnel et foyer), éléments en ordre
-- inverse : verrous pris dans l'ordre des propriétaires, pas d'interblocage.
select dblink_exec('a', pg_temp.push_as('alice', jsonb_build_array(
  tests.entity('days', '90000000-0000-4000-8000-000000000004', '2026-01-01T00:00:00.000Z'),
  pg_temp.food('90000000-0000-4000-8000-000000000005'))));
select dblink_send_query('b', pg_temp.push_as('alice', jsonb_build_array(
  pg_temp.food('90000000-0000-4000-8000-000000000006'),
  tests.entity('days', '90000000-0000-4000-8000-000000000007', '2026-01-01T00:00:00.000Z')), 'commit;'));
select pg_sleep(0.3);
select tests.check(dblink_is_busy('b') = 1, 'le second appareil attend');
select dblink_exec('a', 'commit');
select pg_temp.drain('b');
select tests.check(cardinality(pg_temp.household_after(0)) = 4, 'les deux lots sont passés');

select dblink_disconnect('a');
select dblink_disconnect('b');
select dblink_disconnect('c');
