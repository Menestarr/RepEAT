-- push_entities : dernière écriture gagnante, versions immuables, dates futures, lots, contraintes.
begin;
select tests.act_as('alice');

create temp table seen (label text primary key, seq bigint) on commit drop;

-- Insertion, puis mise à jour plus récente : remplacée, nouveau seq.
select public.push_entities(jsonb_build_array(
  tests.entity('phases', '20000000-0000-4000-8000-000000000001', '2026-01-02T00:00:00.000Z', '{"name": "A"}')));
insert into seen select 'v1', seq from public.entities;
select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('phases', '20000000-0000-4000-8000-000000000001', '2026-01-03T00:00:00.000Z', '{"name": "B"}'))) = 1,
  'mise à jour plus récente écrite');
select tests.check((select data ->> 'name' from public.entities) = 'B', 'la plus récente gagne');
select tests.check((select seq from public.entities) > (select seq from seen where label = 'v1'), 'seq réattribué');
select tests.check((select updated_at from public.entities) = '2026-01-03T00:00:00Z', 'updated_at dérivé de data');
insert into seen select 'v2', seq from public.entities;

-- Plus ancienne, puis égale : ignorées, seq inchangé.
select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('phases', '20000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z', '{"name": "Vieux"}'))) = 0,
  'écriture plus ancienne ignorée');
select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('phases', '20000000-0000-4000-8000-000000000001', '2026-01-03T00:00:00.000Z', '{"name": "Égal"}'))) = 0,
  'écriture de même date ignorée (le serveur garde la sienne)');
select tests.check((select data ->> 'name' from public.entities) = 'B', 'contenu inchangé');
select tests.check((select seq from public.entities) = (select seq from seen where label = 'v2'), 'seq inchangé');

-- Accès direct à la table : mêmes règles (déclencheur).
update public.entities set data = data || '{"name": "Direct", "updated_at": "2025-01-01T00:00:00Z"}';
select tests.check((select data ->> 'name' from public.entities) = 'B', 'mise à jour directe plus ancienne ignorée');

-- Tombstone.
select public.push_entities(jsonb_build_array(
  tests.entity('phases', '20000000-0000-4000-8000-000000000001', '2026-01-04T00:00:00.000Z',
    '{"name": "B", "deleted_at": "2026-01-04T00:00:00.000Z"}')));
select tests.check((select deleted from public.entities), 'deleted dérivé de deleted_at');

-- Versions de recettes : insertion seule.
select public.push_entities(jsonb_build_array(
  tests.entity('recipeVersions', '20000000-0000-4000-8000-000000000002', '2026-01-02T00:00:00.000Z', '{"lines": []}')));
insert into seen select 'rv', seq from public.entities where kind = 'recipeVersions';
select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('recipeVersions', '20000000-0000-4000-8000-000000000002', '2026-01-05T00:00:00.000Z',
    '{"lines": [{"x": 1}]}'))) = 0, 'version existante jamais remplacée');
update public.entities set data = data || '{"lines": [{"y": 1}], "created_at": "2026-02-01T00:00:00Z"}'
  where kind = 'recipeVersions';
select tests.check((select data -> 'lines' from public.entities where kind = 'recipeVersions') = '[]',
  'version immuable, même par accès direct');
select tests.check((select seq from public.entities where kind = 'recipeVersions') = (select seq from seen where label = 'rv'),
  'seq de la version inchangé');

-- Dates futures : refus au-delà de 10 minutes, avec le message de l'horloge.
select tests.expect_error(format('select public.push_entities(%L)', jsonb_build_array(
  tests.entity('days', '20000000-0000-4000-8000-000000000003', to_char((now() + interval '11 minutes') at time zone 'utc',
    'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))), 'RPE01');
select public.push_entities(jsonb_build_array(
  tests.entity('days', '20000000-0000-4000-8000-000000000003', to_char((now() + interval '9 minutes') at time zone 'utc',
    'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))));
select tests.check((select count(*) from public.entities where kind = 'days') = 1, 'avance de 9 minutes acceptée');
do $$
begin
  perform public.push_entities(jsonb_build_array(
    tests.entity('templates', '20000000-0000-4000-8000-000000000004', '2099-01-01T00:00:00.000Z')));
  raise exception 'refus attendu';
exception when sqlstate 'RPE01' then
  perform tests.check(sqlerrm like 'L''horloge de l''appareil est en avance%', 'message lisible');
end
$$;

-- Le lot est atomique : une entité refusée annule tout le lot.
select tests.expect_error(format('select public.push_entities(%L)', jsonb_build_array(
  tests.entity('templates', '20000000-0000-4000-8000-000000000005', '2026-01-01T00:00:00.000Z'),
  tests.entity('templates', '20000000-0000-4000-8000-000000000006', '2099-01-01T00:00:00.000Z'))), 'RPE01');
select tests.check((select count(*) from public.entities where kind = 'templates') = 0, 'lot refusé en entier');

-- Doublon dans un lot : le plus récent.
select public.push_entities(jsonb_build_array(
  tests.entity('templates', '20000000-0000-4000-8000-000000000007', '2026-01-02T00:00:00.000Z', '{"name": "Récent"}'),
  tests.entity('templates', '20000000-0000-4000-8000-000000000007', '2026-01-01T00:00:00.000Z', '{"name": "Vieux"}')));
select tests.check((select data ->> 'name' from public.entities where kind = 'templates') = 'Récent', 'doublon : le plus récent');

-- Taille des lots.
select tests.expect_error(format('select public.push_entities(%L)',
  (select jsonb_agg(tests.entity('foods', gen_random_uuid()::text, '2026-01-01T00:00:00.000Z')) from generate_series(1, 501))),
  '54000');
select tests.check(public.push_entities(
  (select jsonb_agg(tests.entity('foods', gen_random_uuid()::text, '2026-01-01T00:00:00.000Z')) from generate_series(1, 500)))
  = 500, 'lot de 500 accepté');
select tests.expect_error($$select public.push_entities('{}')$$, '22023');

-- Contraintes.
select tests.expect_error(format('select public.push_entities(%L)', jsonb_build_array(
  tests.entity('settings', '20000000-0000-4000-8000-000000000008', '2026-01-01T00:00:00.000Z'))), '23514');
select tests.expect_error(format('select public.push_entities(%L)', jsonb_build_array(jsonb_build_object(
  'kind', 'foods', 'id', '20000000-0000-4000-8000-000000000009',
  'data', jsonb_build_object('id', '20000000-0000-4000-8000-00000000000f', 'updated_at', '2026-01-01T00:00:00Z')))), '23514');
select tests.expect_error(format('select public.push_entities(%L)', jsonb_build_array(
  tests.entity('foods', '20000000-0000-4000-8000-00000000000a', '2026-01-01T00:00:00.000Z',
    jsonb_build_object('name', repeat('x', 70000))))), '23514');
select tests.expect_error(format('select public.push_entities(%L)', jsonb_build_array(jsonb_build_object(
  'kind', 'foods', 'id', '20000000-0000-4000-8000-00000000000b', 'data', '[]'::jsonb))), '23502'); -- pas d'updated_at
select tests.expect_error(format('select public.push_entities(%L)', jsonb_build_array(jsonb_build_object(
  'kind', 'foods', 'id', '20000000-0000-4000-8000-00000000000c',
  'data', '{"id": "20000000-0000-4000-8000-00000000000c"}'::jsonb))), '23502');
select tests.expect_error(format('select public.push_entities(%L)', jsonb_build_array(
  tests.entity('foods', 'pas-un-uuid', '2026-01-01T00:00:00.000Z'))), '22P02');

reset role;
rollback;
