-- Format du client relevé à 3 (migration 8, SPEC-v1.15.md §5) : une app v1.14 (format 2) ne peut plus envoyer.
begin;

select tests.act_as('alice');
select tests.check(public.min_client_format() >= 3, 'min_client_format() >= 3');
select tests.expect_error(format('select public.push_entities(%L, 2)', jsonb_build_array(
  tests.entity('phases', '80000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z'))), 'RPE18');
select tests.check(not exists (select from public.entities where kind = 'phases'), 'format 2 refusé : rien d''écrit');
select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('days', '80000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z',
    '{"date": "2026-01-01", "status": "draft", "kcal_target_snapshot": 2000, "entries": [{"food": {"food_id": "f1", "quantity": 30, "unit": "g", "food_snapshot": {"name": "Amandes", "kcal_100g": 600, "prot_100g": 21, "fat_100g": 50, "carb_100g": 9}}, "meal": "collation"}]}')), public.min_client_format()) = 1,
  'journée avec un aliment seul acceptée au format courant');

rollback;
