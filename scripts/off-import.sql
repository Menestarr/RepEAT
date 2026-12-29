-- Charge le fichier NDJSON de scripts/off-import.ts dans la base commune (SPEC v1.26 §5), par lots de 500 : une
-- transaction par lot, donc peu de verrous à la fois et des scans jamais bloqués longtemps.
--   psql "$SUPABASE_DB_URL" -X -f scripts/off-import.sql < produits.ndjson
\set ON_ERROR_STOP on
create temp table staging (n bigint generated always as identity, item jsonb not null);
\copy staging (item) from pstdin with (format csv, quote e'\x01', delimiter e'\x02')
create index on staging ((n / 500));
analyze staging;
\o /dev/null
select format('select public.import_off_products((select jsonb_agg(item) from staging where n / 500 = %s))', lot)
from (select distinct n / 500 as lot from staging order by lot) l
\gexec
\o
select status, count(*) from public.products group by status order by status;
select pg_size_pretty(pg_database_size(current_database())) as base,
       pg_size_pretty(pg_total_relation_size('public.products') + pg_total_relation_size('public.off_values')) as produits;
