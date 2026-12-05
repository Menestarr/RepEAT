-- Curseur de récupération : seq croissant dans l'ordre des écritures, une mise à jour repasse après le curseur.
begin;
select tests.act_as('alice');

select public.push_entities(jsonb_build_array(
  tests.entity('foods', '30000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z'),
  tests.entity('foods', '30000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z'),
  tests.entity('recipes', '30000000-0000-4000-8000-000000000003', '2026-01-01T00:00:00.000Z')));

create temp table cursor_at on commit drop as select max(seq) as seq from public.entities;
select tests.check(
  (select count(*) from public.entities where seq > (select seq from cursor_at)) = 0, 'rien après le curseur');
select tests.check((select count(distinct seq) from public.entities) = 3, 'un seq distinct par ligne');

-- Bob écrit entre-temps : son seq est global, invisible pour alice.
reset role;
select tests.act_as('bob');
select public.push_entities(jsonb_build_array(
  tests.entity('foods', '30000000-0000-4000-8000-000000000009', '2026-01-01T00:00:00.000Z')));
reset role;
select tests.act_as('alice');

select public.push_entities(jsonb_build_array(
  tests.entity('foods', '30000000-0000-4000-8000-000000000001', '2026-01-02T00:00:00.000Z', '{"name": "Modifié"}'),
  tests.entity('phases', '30000000-0000-4000-8000-000000000004', '2026-01-02T00:00:00.000Z')));

select tests.check(
  (select array_agg(id::text order by seq) from public.entities where seq > (select seq from cursor_at))
    = array['30000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000004'],
  'les lignes écrites après le curseur reviennent, dans l''ordre des écritures');

-- Pagination : limit puis reprise au dernier seq lu.
do $$
declare
  c bigint := 0;
  page bigint[];
  total integer := 0;
begin
  loop
    select array_agg(seq order by seq) into page
    from (select seq from public.entities where seq > c order by seq limit 2) p;
    exit when page is null;
    total := total + cardinality(page);
    c := page[cardinality(page)];
  end loop;
  perform tests.check(total = 4, 'pagination complète, sans doublon ni saut');
end
$$;

-- Requête de récupération servie par l'index (owner_id, seq).
reset role;
set local enable_seqscan = off;
do $$
declare
  plan text := '';
  line text;
begin
  for line in execute $q$explain select kind, id, data, seq from public.entities
    where owner_id = '00000000-0000-4000-8000-00000000000a' and seq > 0 order by seq limit 1000$q$ loop
    plan := plan || line || E'\n';
  end loop;
  perform tests.check(plan like '%entities_owner_seq%', 'index entities_owner_seq utilisé : ' || plan);
end
$$;

rollback;
