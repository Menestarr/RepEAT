-- migrations avant : 20261215000000
-- v1.18 (migration 11) : mise à jour d'une base v1.17 (cache Instagram existant), clé (platform, code), correspondance
-- des liens courts TikTok, réservée à service_role malgré les droits par défaut de Supabase.

-- Droits par défaut d'un projet Supabase (accordés aux rôles de l'API pour tout objet créé dans public).
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

begin;
set local role service_role;
insert into public.reel_sources (shortcode, source, fetched_at)
  values ('DEq_0ZrItcA', '{"caption": "Pâtes au poulet"}', '2026-12-13T10:00:00Z');
commit;

\ir ../migrations/20261215000000_reel_tiktok.sql

begin;

-- Ligne existante : publication Instagram, contenu et date conservés.
select tests.check(
  (select platform = 'instagram' and code = 'DEq_0ZrItcA' and source ->> 'caption' = 'Pâtes au poulet'
     and fetched_at = '2026-12-13T10:00:00Z'
   from public.reel_sources),
  'ligne v1.17 passée en instagram');
select tests.check(
  (select string_agg(a.attname, ',' order by k.ord)
   from pg_index i
   cross join unnest(i.indkey) with ordinality k(attnum, ord)
   join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
   where i.indrelid = 'public.reel_sources'::regclass and i.indisprimary) = 'platform,code',
  'clé primaire (platform, code)');

-- Clients de l'API : aucun accès à la correspondance, droits par défaut compris.
select tests.act_as('alice');
select tests.expect_error('select * from public.reel_aliases', '42501');
select tests.expect_error($$insert into public.reel_aliases (alias, platform, code) values ('vm:ZMabc123', 'tiktok', '7301234567890123456')$$, '42501');
reset role;
select tests.act_as(null);
select tests.expect_error('select * from public.reel_aliases', '42501');
reset role;

set local role service_role;
-- Même code sur deux plateformes : deux lignes distinctes (code TikTok numérique, accepté aussi par Instagram).
insert into public.reel_sources (platform, code, source) values
  ('tiktok', '7301234567890123456', '{"caption": "One pot pasta"}'),
  ('instagram', '7301234567890123456', '{}');
select tests.expect_error($$insert into public.reel_sources (platform, code, source) values ('tiktok', 'DEq_0ZrItcA', '{}')$$, '23514');
select tests.expect_error($$insert into public.reel_sources (platform, code, source) values ('youtube', 'DEq_0ZrItcA', '{}')$$, '23514');
select tests.expect_error($$insert into public.reel_sources (platform, code, source) values ('instagram', 'a/b', '{}')$$, '23514');
select tests.expect_error($$insert into public.reel_sources (platform, code, source) values ('tiktok', '7301234567890123456', '{}')$$, '23505');
select tests.expect_error($$insert into public.reel_sources (code, source) values ('ABCDEF', '{}')$$, '23502');

insert into public.reel_aliases (alias, platform, code) values
  ('vm:ZMabc123', 'tiktok', '7301234567890123456'),
  ('t:ZTRkq9aB', 'tiktok', '7301234567890123456');
select tests.expect_error($$insert into public.reel_aliases (alias, platform, code) values ('xx:ZMabc123', 'tiktok', '7301234567890123456')$$, '23514');
select tests.expect_error($$insert into public.reel_aliases (alias, platform, code) values ('vm:ZMzzz999', 'instagram', 'DEq_0ZrItcA')$$, '23514');
-- Vidéo absente du cache : refusé (clé étrangère).
select tests.expect_error($$insert into public.reel_aliases (alias, platform, code) values ('vt:ZSxyz789', 'tiktok', '7301234567890123999')$$, '23503');

-- Purge du cache : les correspondances suivent.
delete from public.reel_sources where platform = 'tiktok';
select tests.check((select count(*) from public.reel_aliases) = 0, 'correspondances supprimées avec la vidéo');
select tests.check((select count(*) from public.reel_sources) = 2, 'publications Instagram conservées');
reset role;

rollback;
