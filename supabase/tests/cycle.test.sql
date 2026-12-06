-- Cycle menstruel (migration 5) : types personnels acceptés, jamais dans un foyer, lisibles par leur seul propriétaire.
begin;
select tests.act_as('alice');

select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('cycleSettings', '50000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z',
    '{"cycle_length": 28, "consent_version": "2026-12-09", "consented_at": "2026-01-01T00:00:00.000Z"}'),
  tests.entity('periods', '50000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z',
    '{"start_date": "2026-01-01"}'))) = 2,
  'cycleSettings et periods acceptés');

-- Tombstone vidé (retrait du consentement) : accepté, marqué supprimé.
select public.push_entities(jsonb_build_array(
  tests.entity('periods', '50000000-0000-4000-8000-000000000002', '2026-01-02T00:00:00.000Z',
    '{"deleted_at": "2026-01-02T00:00:00.000Z"}')));
select tests.check((select deleted and not data ? 'start_date' from public.entities where kind = 'periods'),
  'tombstone sans date de début');

-- Jamais dans un foyer.
select public.create_household('Maison');
select tests.expect_error(format($$select public.push_entities(jsonb_build_array(jsonb_build_object(
  'owner', %L, 'kind', 'periods', 'id', '50000000-0000-4000-8000-000000000003', 'data', jsonb_build_object(
    'id', '50000000-0000-4000-8000-000000000003', 'created_at', '2026-01-01T00:00:00.000Z',
    'updated_at', '2026-01-01T00:00:00.000Z', 'start_date', '2026-01-01'))))$$, public.my_household_id()), 'RPE09');

-- Type toujours inconnu : refusé.
select tests.expect_error($$select public.push_entities(jsonb_build_array(
  tests.entity('cycles', '50000000-0000-4000-8000-000000000004', '2026-01-01T00:00:00.000Z')))$$, '23514');
reset role;

-- Un membre du même foyer ne lit pas le cycle d'alice.
select tests.act_as('bob');
select tests.check((select count(*) from public.entities where kind in ('cycleSettings', 'periods')) = 0,
  'cycle invisible pour un autre compte');
reset role;
commit;
