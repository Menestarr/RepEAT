-- v1.16 (migration 9) : format minimal des données du client relevé à 4 (quantités saisies d'une entrée du jour).
begin;

select tests.act_as('alice');
select tests.check(public.min_client_format() >= 4, 'min_client_format() >= 4');

-- App v1.15 (format 3) : refusée sans rien écrire.
select tests.expect_error(format('select public.push_entities(%L, 3)', jsonb_build_array(
  tests.entity('phases', '80000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z'))), 'RPE18');
select tests.check(not exists (select from public.entities where kind = 'phases'), 'format 3 : rien d''écrit');

-- Format courant : une journée avec des quantités saisies est acceptée telle quelle.
select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('days', '80000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z',
    '{"date": "2026-01-01", "status": "draft", "kcal_target_snapshot": 2000,
      "entries": [{"recipe_version_id": "v1", "blocks": 5.5, "quantities": [125, 80, 0.5]}]}')),
  public.min_client_format()) = 1, 'format courant accepté');
select tests.check(
  (select data #> '{entries,0,quantities}' from public.entities where kind = 'days') = '[125, 80, 0.5]'::jsonb,
  'quantités saisies conservées');

-- Droits : inchangés par create or replace.
select tests.check(has_function_privilege('authenticated', 'public.min_client_format()', 'execute'),
  'min_client_format : exécutable par authenticated');
select tests.check(not has_function_privilege('anon', 'public.min_client_format()', 'execute'),
  'min_client_format : refusée à anon');

rollback;
