-- Verrou par utilisateur : deux envois concurrents d'un même utilisateur sont sérialisés, le second
-- reçoit un seq plus grand et n'est visible qu'après le premier ; un autre utilisateur n'attend pas.
-- Sessions parallèles via dblink ; :conn est l'URL de cette base (fournie par run.sh).
create extension dblink;

/* Envoi d'un lot par un utilisateur, transaction laissée ouverte sauf si tail = 'commit;'. Aucun résultat renvoyé (dblink_exec). */
create function pg_temp.push_as(who text, changes jsonb, tail text default '') returns text
language sql
as $$
  select format('begin; set local role authenticated; set local request.jwt.claims = %L; '
    'do $d$ begin perform public.push_entities(%L); end $d$; %s',
    json_build_object('sub', (select id from tests.ids where name = who))::text, changes, tail)
$$;

select dblink_connect('a', :'conn');
select dblink_connect('b', :'conn');
select dblink_connect('c', :'conn');

-- A : envoi en cours, transaction ouverte (verrou tenu).
select dblink_exec('a', pg_temp.push_as('alice', jsonb_build_array(
  tests.entity('foods', '50000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z'))));

-- B : autre envoi d'alice, doit attendre A.
select dblink_send_query('b', pg_temp.push_as('alice', jsonb_build_array(
  tests.entity('foods', '50000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z')), 'commit;'));
-- C : envoi de bob, ne dépend pas du verrou d'alice.
select dblink_exec('c', pg_temp.push_as('bob', jsonb_build_array(
  tests.entity('foods', '50000000-0000-4000-8000-000000000003', '2026-01-01T00:00:00.000Z')), 'commit;'));

select pg_sleep(0.3);
select tests.check(dblink_is_busy('b') = 1, 'le second envoi d''alice attend le premier');
select tests.check((select count(*) from public.entities) = 1, 'bob n''a pas attendu alice');

select dblink_exec('a', 'commit');
select * from dblink_get_result('b', false) as r(status text);

select tests.check(
  (select seq from public.entities where id = '50000000-0000-4000-8000-000000000002')
    > (select seq from public.entities where id = '50000000-0000-4000-8000-000000000001'),
  'seq attribués dans l''ordre des validations');

select dblink_disconnect('a');
select dblink_disconnect('b');
select dblink_disconnect('c');
