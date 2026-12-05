-- delete_account : supprime l'appelant et, en cascade, ses données ; rien chez les autres.
begin;

select tests.act_as('alice');
select public.push_entities(jsonb_build_array(
  tests.entity('foods', '40000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z')));
reset role;
select tests.act_as('bob');
select public.push_entities(jsonb_build_array(
  tests.entity('foods', '40000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z')));
reset role;
insert into public.api_usage (user_id) select id from tests.ids where name in ('alice', 'bob');

select tests.act_as('alice');
select public.delete_account();
select tests.check((select count(*) from public.entities) = 0, 'alice n''a plus de données');
reset role;

select tests.check(not exists (select from auth.users where email = 'alice@example.test'), 'utilisateur supprimé');
select tests.check((select count(*) from public.entities) = 1, 'les données de bob restent');
select tests.check(
  (select count(*) from public.api_usage) = 1
    and (select user_id from public.api_usage) = (select id from tests.ids where name = 'bob'),
  'usage de l''API d''alice supprimé en cascade');

-- Sans utilisateur (jeton sans sub) : refus, rien supprimé.
set local role authenticated;
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select tests.expect_error('select public.delete_account()', '28000');
select tests.expect_error($$select public.push_entities('[]')$$, '28000');
reset role;
select tests.check((select count(*) from auth.users) = 3, 'bob existe toujours');

-- Fonctions : search_path fixé, droits d'exécution explicites.
select tests.check(
  (select bool_and(proconfig @> array['search_path=""'])
   from pg_proc where pronamespace = 'public'::regnamespace),
  'search_path fixé sur toutes les fonctions');
select tests.check(not has_function_privilege('anon', 'public.delete_account()', 'execute'), 'anon : pas de delete_account');
select tests.check(not has_function_privilege('anon', 'public.push_entities(jsonb)', 'execute'), 'anon : pas de push');
select tests.check(not has_table_privilege('anon', 'public.entities', 'select'), 'anon : pas de select');
select tests.check(not has_table_privilege('authenticated', 'public.entities', 'delete'), 'authenticated : pas de delete');
select tests.check(not has_table_privilege('authenticated', 'public.entities', 'truncate'), 'authenticated : pas de truncate');

rollback;
