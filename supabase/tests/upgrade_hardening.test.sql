-- migrations avant : 20261208000000
-- Mise à jour d'une base en production : données des migrations 1 à 3 (dont du texte trompeur), droits par défaut
-- de Supabase, puis migration 4 : compteurs initialisés depuis les lignes existantes, texte nettoyé, contraintes posées.

-- Droits par défaut d'un projet Supabase (accordés aux rôles de l'API pour tout objet créé dans public).
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

begin;
select tests.act_as('alice');
select public.push_entities(jsonb_build_array(
  tests.entity('foods', 'a0000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z', '{"name": "Riz"}'),
  tests.entity('days', 'a0000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z')));
select public.create_household('Maison');
select public.push_entities(jsonb_build_array(
  tests.entity('recipes', 'a0000000-0000-4000-8000-000000000003', '2026-01-01T00:00:00.000Z', '{"name": "Gratin"}')));
insert into public.profiles (display_name) values (E'Ali\u200bce');
reset role;
select tests.act_as('bob');
select public.push_entities(jsonb_build_array(
  tests.entity('foods', 'a0000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z', '{"name": "Riz de bob"}')));
insert into public.profiles (display_name) values (E'\u200b\u202e');
reset role;
-- Produits et propositions d'avant : texte trompeur, nom vide une fois nettoyé.
insert into public.products (barcode, name, brand, quantity, per, source, status) values
  ('50000010', E'Pâ\u202ete', E'\u200bMarque', E'1\u2060 kg', '100g', 'user', 'proposed'),
  ('50000027', E'\u200b\u200e', E'Seule\u2066', null, '100g', 'user', 'proposed'),
  ('50000034', 'Propre', null, '500 g', '100g', 'off', 'verified');
insert into public.product_proposals (barcode, user_id, name, brand, kcal_100g, per)
  select '50000010', id, E'Pâ\u202ete', E'\ufeff', 100, '100g' from tests.ids where name = 'alice';
update public.households set name = E'Mai\u200eson';
commit;

create temp table before as select owner_id, kind, id, data, updated_at, deleted, seq, updated_by from public.entities;
select set_config('tests.n_entities', (select count(*) from before)::text, false);

\ir ../migrations/20261208000000_hardening.sql

-- Compteurs : exactement le contenu existant, par propriétaire (compte et foyer).
select tests.check(
  (select count(*) from public.owner_usage) = (select count(distinct owner_id) from public.entities)
    and not exists (
      (select owner_id, count(*)::integer, sum(octet_length(data::text))::bigint from public.entities group by owner_id)
      except (select owner_id, row_count, byte_count from public.owner_usage)),
  'owner_usage initialisé depuis les lignes existantes');
select tests.check((select sum(row_count) from public.owner_usage) = current_setting('tests.n_entities')::bigint, 'toutes les lignes comptées');
select tests.check(
  (select row_count from public.owner_usage where owner_id = (select id from public.households)) = 1,
  'catalogue du foyer compté à part');
select tests.check(
  not exists ((select owner_id, kind, id, data, updated_at, deleted, seq, updated_by from before)
              except (select owner_id, kind, id, data, updated_at, deleted, seq, updated_by from public.entities)),
  'entités intactes (seq compris)');

-- Texte nettoyé.
select tests.check(
  (select name = 'Pâte' and brand = 'Marque' and quantity = '1 kg' from public.products where barcode = '50000010'),
  'produit nettoyé');
select tests.check(
  (select name = 'Sans nom' and brand = 'Seule' from public.products where barcode = '50000027'), 'nom vide : repli');
select tests.check(
  (select name = 'Propre' and quantity = '500 g' from public.products where barcode = '50000034'), 'produit propre intact');
select tests.check(
  (select name = 'Pâte' and brand is null from public.product_proposals), 'proposition nettoyée');
select tests.check((select name from public.households) = 'Maison', 'foyer nettoyé');
select tests.check(
  (select array_agg(display_name order by display_name) from public.profiles) = array['Alice', 'Sans nom'], 'profils nettoyés');
select tests.expect_error($$update public.products set name = E'A\u200bB' where barcode = '50000034'$$, '23514');
select tests.expect_error($$update public.households set name = E'A\u202eB'$$, '23514');

-- Les fonctions remplacées gardent leurs droits ; les nouvelles ont les leurs.
select tests.check(has_function_privilege('authenticated', 'public.propose_product(text,text,text,numeric,numeric,numeric,numeric,text)', 'execute'),
  'propose_product exécutable');
select tests.check(not has_function_privilege('anon', 'public.save_off_product(jsonb, uuid)', 'execute'), 'save_off_product fermée à anon');
select tests.check(not has_function_privilege('authenticated', 'public.save_off_product(jsonb, uuid)', 'execute'), 'save_off_product fermée aux clients');
select tests.check(not has_function_privilege('authenticated', 'public.entities_usage()', 'execute'), 'compteur non appelable');

-- Les droits par défaut ne s'appliquent plus aux objets créés ensuite (anon, authenticated).
create table public.future_table (x int);
create sequence public.future_seq;
create function public.future_fn() returns int language sql as 'select 1';
select tests.check(not has_table_privilege('anon', 'public.future_table', 'select,insert,update,delete')
  and not has_table_privilege('authenticated', 'public.future_table', 'select,insert,update,delete'), 'table future fermée');
select tests.check(not has_sequence_privilege('anon', 'public.future_seq', 'usage,select,update')
  and not has_sequence_privilege('authenticated', 'public.future_seq', 'usage,select,update'), 'séquence future fermée');
select tests.check(not exists (select from pg_proc p, aclexplode(p.proacl) a
  where p.proname = 'future_fn' and a.grantee in ('anon'::regrole, 'authenticated'::regrole)), 'fonction future sans octroi explicite');
select tests.check(not has_sequence_privilege('anon', 'public.api_usage_id_seq', 'usage,select,update')
  and not has_sequence_privilege('authenticated', 'public.api_usage_id_seq', 'usage,select,update'), 'api_usage_id_seq fermée');
select tests.check(has_sequence_privilege('service_role', 'public.api_usage_id_seq', 'usage'), 'api_usage_id_seq : service_role');

-- Après mise à jour, l'app continue d'écrire.
begin;
select tests.act_as('alice');
select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('foods', 'a0000000-0000-4000-8000-000000000001', '2026-01-02T00:00:00.000Z', '{"name": "Riz v2"}'))) = 1,
  'écriture après migration');
reset role;
select tests.check(
  (select byte_count from public.owner_usage where owner_id = (select id from tests.ids where name = 'alice'))
    = (select sum(octet_length(data::text)) from public.entities where owner_id = (select id from tests.ids where name = 'alice')),
  'compteur à jour');
rollback;
