-- v1.21 (migration 14) : format minimal des données du client relevé à 5 (lignes libres d'une entrée du jour).
begin;

select tests.act_as('alice');
select tests.check(public.min_client_format() = 5, 'min_client_format() = 5');

-- App v1.16 à v1.20 (format 4) : refusée sans rien écrire.
select tests.expect_error(format('select public.push_entities(%L, 4)', jsonb_build_array(
  tests.entity('phases', '90000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z'))), 'RPE18');
select tests.check(not exists (select from public.entities where kind = 'phases'), 'format 4 : rien d''écrit');

-- Format 5 : une journée avec des lignes libres est acceptée telle quelle.
select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('days', '90000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z',
    '{"date": "2026-01-01", "status": "draft", "kcal_target_snapshot": 2000,
      "entries": [{"recipe_version_id": "v1", "blocks": 15, "quantities": [210.4, 130, 0.5], "free": [0, 2]}]}')), 5) = 1,
  'format 5 accepté');
select tests.check(
  (select data #> '{entries,0,free}' from public.entities where kind = 'days') = '[0, 2]'::jsonb,
  'lignes libres conservées');

-- Droits : inchangés par create or replace.
select tests.check(has_function_privilege('authenticated', 'public.min_client_format()', 'execute'),
  'min_client_format : exécutable par authenticated');
select tests.check(not has_function_privilege('anon', 'public.min_client_format()', 'execute'),
  'min_client_format : refusée à anon');

rollback;
