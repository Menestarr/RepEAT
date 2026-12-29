-- migrations avant : 20261229
-- Mise à jour d'une base en production (v1.25) : produits OFF « vérifiés » d'office, propositions existantes.
insert into public.products (barcode, name, brand, kcal_100g, prot_100g, carb_100g, fat_100g, per, quantity, source, status) values
  ('10000001', 'Cohérent', 'M', 200, 10, 20, 9, '100g', '1 kg', 'off', 'verified'),
  ('10000002', 'Douteux', null, 500, 10, 20, 9, '100g', null, 'off', 'verified'),
  ('10000003', 'Utilisateur', null, 100, 5, 11, 4, '100g', null, 'user', 'proposed'),
  ('10000004', 'Orphelin', null, 100, 5, 11, 4, '100g', null, 'user', 'confirmed');
insert into public.product_proposals (barcode, user_id, name, kcal_100g, prot_100g, carb_100g, fat_100g, per)
select '10000003', id, 'Utilisateur', 100, 5, 11, 4, '100g' from tests.ids where name = 'alice';

\ir ../migrations/20261229000000_product_trust.sql

select tests.check(
  (select string_agg(barcode || ' ' || source || ' ' || status, ', ' order by barcode) from public.products)
  = '10000001 off imported, 10000002 off suspect, 10000003 user proposed, 10000004 user confirmed', 'statuts repris');
select tests.check((select quantity = '1 kg' and kcal_100g = 200 from public.products where barcode = '10000001'), 'valeurs intactes');
select tests.check((select count(*) = 2 from public.off_values), 'valeurs OFF gardées à part');
