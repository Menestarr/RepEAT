-- migrations avant : 20261206000000
-- Mise à jour d'une base en production : données v1.5, migration 2, puis lecture et écriture comme le fait
-- l'app v1.5 déjà installée (push_entities sans owner, curseur global) et l'app v1.6 (curseur par propriétaire).

begin;
select tests.act_as('alice');
select public.push_entities(jsonb_build_array(
  tests.entity('foods', 'a0000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z', '{"name": "Riz"}'),
  tests.entity('days', 'a0000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z')));
reset role;
select tests.act_as('bob');
select public.push_entities(jsonb_build_array(
  tests.entity('foods', 'a0000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z', '{"name": "Riz de bob"}')));
reset role;
commit;

create temp table before as select user_id, kind, id, data, updated_at, deleted, seq from public.entities;

\ir ../migrations/20261206000000_households.sql

select tests.check(
  (select count(*) from public.entities) = 3
    and not exists (
      (select user_id, kind, id, data, updated_at, deleted, seq from before)
      except (select owner_id, kind, id, data, updated_at, deleted, seq from public.entities)),
  'lignes intactes : même propriétaire, contenu, seq');
select tests.check(
  (select bool_and(updated_by = owner_id) from public.entities), 'updated_by renseigné pour les lignes existantes');
select tests.check(
  (select array_agg(a.attname::text order by k.ord) from pg_constraint c,
     unnest(c.conkey) with ordinality as k(attnum, ord) join pg_attribute a on a.attnum = k.attnum and a.attrelid = 'public.entities'::regclass
   where c.conname = 'entities_pkey') = array['owner_id', 'kind', 'id'],
  'clé primaire (owner_id, kind, id)');
select tests.check(
  not exists (select from pg_constraint where conrelid = 'public.entities'::regclass and contype = 'f'), 'plus de clé étrangère');
select tests.check(
  (select indexdef like '%(owner_id, seq)' from pg_indexes where indexname = 'entities_owner_seq'), 'index (owner_id, seq)');

select set_config('tests.max_seq', (select max(seq) from before)::text, false);

begin;
select tests.act_as('alice');
-- Lecture de l'app v1.5 : curseur global.
select tests.check(
  (select array_agg(data ->> 'name' order by seq) from (select kind, id, data, seq from public.entities where seq > 0 order by seq) r
   where kind = 'foods') = array['Riz'], 'lecture v1.5 : ses lignes seulement');
-- Lecture de l'app v1.6 : curseur par propriétaire.
select tests.check(
  (select count(*) from public.entities where owner_id = (select id from tests.ids where name = 'alice') and seq > 0) = 2,
  'lecture v1.6 par propriétaire');
-- Écriture de l'app v1.5 : sans owner, chez l'utilisateur.
select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('foods', 'a0000000-0000-4000-8000-000000000001', '2026-01-02T00:00:00.000Z', '{"name": "Riz v1.5"}'))) = 1,
  'push_entities sans owner');
select tests.check(
  (select data ->> 'name' from public.entities where kind = 'foods') = 'Riz v1.5'
    and (select seq from public.entities where kind = 'foods') > current_setting('tests.max_seq')::bigint,
  'écrit chez alice, nouveau seq après le curseur');
reset role;
select tests.check(
  (select data ->> 'name' from public.entities where owner_id = (select id from tests.ids where name = 'bob')) = 'Riz de bob',
  'la ligne de bob est intacte');

-- Puis alice crée un foyer : l'app v1.5 garde ses lectures et écritures personnelles.
select tests.act_as('alice');
select public.create_household('Maison');
select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('days', 'a0000000-0000-4000-8000-000000000002', '2026-01-03T00:00:00.000Z'))) = 1, 'v1.5 : journée écrite');
select tests.check(
  (select count(*) from (select kind, id, data, seq from public.entities where seq > 0 order by seq) r) = 2,
  'v1.5 : voit sa journée et le catalogue du foyer');
reset role;
rollback;
