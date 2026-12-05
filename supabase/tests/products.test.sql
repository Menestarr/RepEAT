-- Base commune des produits : recherche, propositions et confirmation, priorité d'OFF, compteur de scans,
-- confidentialité (aucun lien utilisateur lisible), suppression de compte, droits.
begin;

create function pg_temp.propose(who text, code text, n text, kcal numeric, prot numeric default 10, per text default '100g')
returns text language plpgsql as $$
declare st text;
begin
  perform tests.act_as(who);
  st := public.propose_product(code, n, 'Marque', kcal, prot, 20, 5, per);
  reset role;
  return st;
end $$;
create function pg_temp.search(who text, q text) returns table (x text) language plpgsql as $$
begin
  perform tests.act_as(who);
  return query select s.barcode from public.search_products(q) s;
  reset role;
end $$;

-- ---------- Texte de recherche ----------

select tests.check(public.fold_text('Crème Brûlée — Œufs & Cie') = 'creme brulee oeufs cie', 'accents et ponctuation');

-- ---------- Produit OFF (service_role, Edge Function) ----------

set local role service_role;
select public.save_off_product(
  '{"barcode":"3017620422003","name":"Pâte à tartiner","brand":"Ferrero","kcal_100g":539,"prot_100g":6.3,"carb_100g":57.5,"fat_100g":30.9,"per":"100g","quantity":"400 g"}',
  (select id from tests.ids where name = 'alice'));
-- Deuxième lecture du même produit par le même compte : compté une fois.
select public.save_off_product(
  '{"barcode":"3017620422003","name":"Pâte à tartiner","brand":"Ferrero","kcal_100g":539,"prot_100g":6.3,"carb_100g":57.5,"fat_100g":30.9,"per":"100g","quantity":"400 g"}',
  (select id from tests.ids where name = 'alice'));
select public.save_off_product(
  '{"barcode":"3017620422003","name":"Pâte à tartiner","brand":"Ferrero","kcal_100g":539,"prot_100g":6.3,"carb_100g":57.5,"fat_100g":30.9,"per":"100g"}',
  (select id from tests.ids where name = 'bob'));
-- Sans nom ni marque : ignoré.
select public.save_off_product('{"barcode":"12345670","per":"100g"}', null);
reset role;

select tests.check(
  (select source = 'off' and status = 'verified' and scan_count = 2 and quantity is null from public.products where barcode = '3017620422003'),
  'produit OFF vérifié, deux comptes distincts, contenance mise à jour');
select tests.check(not exists (select from public.products where barcode = '12345670'), 'produit sans nom ignoré');

-- ---------- Propositions ----------

select tests.check(pg_temp.propose('alice', '20000017', 'Galette de sarrasin', 120) = 'proposed', 'première proposition');
select tests.check(pg_temp.propose('bob', '20000017', 'Galettes sarrasin', 300) = 'proposed', 'valeurs discordantes : toujours proposé');
select tests.check(pg_temp.propose('carol', '20000017', 'Galette sarrasin', 123) = 'confirmed', 'deux comptes concordants : confirmé');
select tests.check(
  (select source = 'user' and kcal_100g = 120 and name = 'Galette de sarrasin' and scan_count = 3
   from public.products where barcode = '20000017'),
  'valeurs de la proposition majoritaire (la plus ancienne), trois comptes');
-- Proposition modifiée : remplace la précédente du même compte, pas de vote en double.
select tests.check(pg_temp.propose('carol', '20000017', 'Galette sarrasin', 300) = 'confirmed', 'carol rejoint bob');
select tests.check((select kcal_100g = 300 from public.products where barcode = '20000017'), 'majorité bob + carol');
select tests.check((select count(*) = 3 from public.product_proposals where barcode = '20000017'), 'une proposition par compte');
-- Liquide : unité différente, jamais concordant avec 100 g.
select tests.check(pg_temp.propose('dave', '20000017', 'Galette sarrasin', 300, 10, '100ml') = 'confirmed', 'per différent : pas un vote de plus');
select tests.check((select per = '100g' from public.products where barcode = '20000017'), 'per de la majorité');

-- OFF prioritaire : une proposition sur un produit OFF est ignorée.
select tests.check(pg_temp.propose('bob', '3017620422003', 'Autre', 100) = 'verified', 'proposition ignorée sur un produit OFF');
select tests.check(not exists (select from public.product_proposals where barcode = '3017620422003'), 'rien enregistré');
-- OFF connaît plus tard un produit proposé : ses valeurs remplacent celles des utilisateurs.
set local role service_role;
select public.save_off_product('{"barcode":"20000017","name":"Galette bretonne","kcal_100g":110,"per":"100g"}', null);
reset role;
select tests.check(
  (select source = 'off' and status = 'verified' and kcal_100g = 110 and scan_count = 4 from public.products where barcode = '20000017'),
  'OFF remplace les valeurs, le compteur reste');
select tests.check(pg_temp.propose('alice', '20000017', 'Galette', 120) = 'verified', 'plus de proposition sur un produit devenu OFF');

-- Validation et limite.
select tests.act_as('alice');
select tests.expect_error($$select public.propose_product('123', 'X', null, 100, 1, 1, 1, '100g')$$, 'RPE13');
select tests.expect_error($$select public.propose_product('20000024', ' ', null, 100, 1, 1, 1, '100g')$$, 'RPE13');
select tests.expect_error($$select public.propose_product('20000024', 'X', null, null, 1, 1, 1, '100g')$$, 'RPE13');
select tests.expect_error($$select public.propose_product('20000024', 'X', null, 100, 101, 1, 1, '100g')$$, 'RPE13');
select tests.expect_error($$select public.propose_product('20000024', 'X', null, 100, 1, 1, 1, '100cl')$$, 'RPE13');
reset role;
insert into public.product_proposals (barcode, user_id, name, kcal_100g, per)
select lpad(i::text, 8, '9'), (select id from tests.ids where name = 'dave'), 'P' || i, 100, '100g' from generate_series(1, 29) i;
select tests.act_as('dave');
select tests.expect_error($$select public.propose_product('20000031', 'X', null, 100, 1, 1, 1, '100g')$$, 'RPE12');
reset role;

-- ---------- Recherche ----------

select pg_temp.propose('alice', '20000048', 'Yaourt grec nature', 130);
select tests.check((select array_agg(x) from pg_temp.search('bob', 'pate tartiner')) = array['3017620422003'], 'mots sans accents');
select tests.check((select array_agg(x) from pg_temp.search('bob', 'ferrero')) = array['3017620422003'], 'par la marque');
select tests.check((select array_agg(x) from pg_temp.search('bob', 'yaourts grecs')) = array['20000048'], 'pluriels');
select tests.check(not exists (select from pg_temp.search('bob', 'yaourt fraise')), 'tous les mots requis');
select tests.check(not exists (select from pg_temp.search('bob', 'ya')), 'moins de 3 caractères : rien');
-- Vérifiés et confirmés avant les proposés, puis par nombre de scans.
select pg_temp.propose('alice', '20000055', 'Yaourt nature brebis', 90);
select pg_temp.propose('bob', '20000055', 'Yaourt nature brebis', 91);
select tests.check(
  (select array_agg(x) from pg_temp.search('carol', 'yaourt nature')) = array['20000055', '20000048'], 'confirmé avant proposé');
-- Les colonnes renvoyées ne disent rien des comptes.
select tests.check(
  not exists (select from pg_proc, unnest(proargnames) a where proname = 'search_products' and a like '%user%'),
  'aucun identifiant de compte dans la recherche');

-- ---------- Confidentialité et droits ----------

select tests.act_as('bob');
select tests.expect_error('select * from public.product_scans', '42501');
select tests.expect_error('select * from public.product_proposals', '42501');
select tests.expect_error($$update public.products set kcal_100g = 1$$, '42501');
select tests.expect_error($$insert into public.products (barcode, name, per, source, status) values ('20000062', 'X', '100g', 'off', 'verified')$$, '42501');
select tests.expect_error($$select public.save_off_product('{"barcode":"20000062","name":"X"}', null)$$, '42501');
reset role;
select tests.act_as(null);
select tests.expect_error('select * from public.products', '42501');
select tests.expect_error($$select * from public.search_products('yaourt')$$, '42501');
select tests.expect_error($$select public.propose_product('20000062', 'X', null, 100, 1, 1, 1, '100g')$$, '42501');
reset role;

-- note_product : produit ajouté depuis la recherche, compté une fois ; inconnu : sans effet.
select tests.act_as('carol');
select public.note_product('20000048');
select public.note_product('20000048');
select public.note_product('99999999');
reset role;
select tests.check((select scan_count = 2 from public.products where barcode = '20000048'), 'utilisation notée une fois');
select tests.check(not exists (select from public.products where barcode = '99999999'), 'code inconnu : rien créé');

-- ---------- Suppression de compte ----------

-- bob part : ses scans et propositions disparaissent, le compteur suit, le produit confirmé repasse en proposé.
select tests.act_as('bob');
select public.delete_account();
reset role;
select tests.check(not exists (select from public.product_scans where user_id = (select id from tests.ids where name = 'bob')), 'scans de bob supprimés');
select tests.check(not exists (select from public.product_proposals where user_id = (select id from tests.ids where name = 'bob')), 'propositions de bob supprimées');
select tests.check((select scan_count = 1 from public.products where barcode = '3017620422003'), 'compteur OFF suit');
select tests.check((select status = 'proposed' and scan_count = 1 from public.products where barcode = '20000055'), 'plus que alice : proposé');
-- Dernier proposant supprimé : le produit reste, sans lien.
select tests.act_as('alice');
select public.delete_account();
reset role;
select tests.check((select status = 'proposed' and scan_count = 0 from public.products where barcode = '20000055'), 'produit gardé sans proposant');

-- Fonctions : search_path fixé.
select tests.check(
  (select bool_and(proconfig @> array['search_path=""']) from pg_proc where pronamespace = 'public'::regnamespace),
  'search_path fixé sur toutes les fonctions');

rollback;
