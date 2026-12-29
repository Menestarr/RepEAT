-- Confiance dans la base commune (SPEC v1.26) : statuts, voix, contestation, décision d'administrateur, import, droits.
begin;

create function pg_temp.propose(who text, code text, kcal numeric, prot numeric, carb numeric, fat numeric, per text default '100g')
returns text language plpgsql as $$
declare st text;
begin
  perform tests.act_as(who);
  st := public.propose_product(code, 'Nom perso de ' || who, null, kcal, prot, carb, fat, per);
  reset role;
  return st;
end $$;
create function pg_temp.off(code text, kcal numeric, prot numeric, carb numeric, fat numeric, extra jsonb default '{}')
returns void language sql as $$
  select public.save_off_product(jsonb_build_object('barcode', code, 'name', 'Produit ' || code, 'brand', 'Marque', 'kcal_100g', kcal,
    'prot_100g', prot, 'carb_100g', carb, 'fat_100g', fat, 'per', '100g') || extra, null)
$$;
/* « source statut contesté kcal » */
create function pg_temp.state(code text) returns text language sql as $$
  select concat_ws(' ', source, status, case when disputed then 'contesté' end, kcal_100g) from public.products where barcode = code
$$;
create function pg_temp.is(code text, expected text, what text) returns void language plpgsql as $$
begin
  perform tests.check(pg_temp.state(code) = expected, what || ' (obtenu : ' || coalesce(pg_temp.state(code), 'rien') || ')');
end $$;
/* now() est figé dans la transaction : vieillit les propositions existantes. */
create function pg_temp.age(code text) returns void language sql as $$
  update public.product_proposals set updated_at = updated_at - interval '1 day', created_at = created_at - interval '1 day' where barcode = code
$$;

-- ---------- Contrôle des valeurs (mêmes cas que tests/v126.test.ts) ----------

select tests.check(public.macro_issue(539, 6.3, 57.5, 30.9, '100g') is null, 'cohérent');
select tests.check(public.macro_issue(74, 1.2, 2.6, 1.3, '100g') = 'energy', 'kcal trop hautes');
select tests.check(public.macro_issue(133, 5.5, 57, 19, '100g') = 'energy', 'kcal trop basses');
select tests.check(public.macro_issue(2, 0, 0.5, 0, '100ml') is null, 'petites valeurs tolérées');
select tests.check(public.macro_issue(400, 50, 50, 10, '100g') = 'impossible', 'plus de 100 g de macros');
select tests.check(public.macro_issue(400, null, 50, 10, '100g') = 'incomplete', 'valeur absente');

-- ---------- OFF seul, puis utilisateurs ----------

select pg_temp.off('10000001', 200, 10, 20, 9);
select pg_temp.is('10000001', 'off imported 200.0', 'OFF cohérent');
select tests.check(pg_temp.propose('alice', '10000001', 202, 10, 20, 9) = 'confirmed', 'OFF et un compte concordent');
select pg_temp.is('10000001', 'off confirmed 200.0', 'OFF confirmé garde ses valeurs');

select pg_temp.off('10000002', 200, 10, 20, 9);
select tests.check(pg_temp.propose('alice', '10000002', 300, 10, 20, 20) = 'proposed', 'une correction seule');
select pg_temp.is('10000002', 'off imported contesté 200.0', 'une correction seule ne remplace pas OFF cohérent, mais le signale');
select tests.check(pg_temp.propose('bob', '10000002', 301, 10, 20, 20) = 'confirmed', 'deux comptes contre OFF');
select pg_temp.is('10000002', 'user confirmed 300.0', 'deux comptes l''emportent sur OFF');
select tests.check((select name = 'Produit 10000002' and brand = 'Marque' from public.products where barcode = '10000002'),
  'nom et marque d''OFF, jamais le nom personnel');
select pg_temp.off('10000002', 200, 10, 20, 9);
select pg_temp.is('10000002', 'user confirmed 300.0', 'un nouveau scan OFF n''écrase pas la correction');

-- OFF douteux ou incomplet : une proposition cohérente suffit, à vérifier.
select pg_temp.off('10000003', 74, 1.2, 2.6, 1.3);
select pg_temp.is('10000003', 'off suspect 74.0', 'OFF incohérent');
select pg_temp.propose('alice', '10000003', 29, 0.6, 4.7, 0.8);
select pg_temp.is('10000003', 'user proposed 29.0', 'une proposition cohérente remplace OFF douteux');
select pg_temp.off('10000004', null, 1, 2, 3);
select pg_temp.is('10000004', 'off suspect', 'OFF sans kcal');
select pg_temp.propose('alice', '10000004', 39, 1, 2, 3);
select pg_temp.is('10000004', 'user proposed 39.0', 'proposition à la place d''OFF incomplet');
-- Écart d'énergie réel (polyols) : OFF et un compte concordent.
select pg_temp.off('10000005', 160, 0, 65, 0);
select pg_temp.is('10000005', 'off suspect 160.0', 'polyols : signalé');
select pg_temp.propose('alice', '10000005', 160, 0, 65, 0);
select pg_temp.is('10000005', 'off confirmed 160.0', 'polyols : confirmé par un compte');
-- Hors bornes : absent, pas ramené à la borne.
select pg_temp.off('10000006', 2250, 10, 20, 9);
select pg_temp.is('10000006', 'off suspect', 'kcal hors bornes : absentes');

-- Recette modifiée : à voix égales, le groupe le plus récent.
select pg_temp.age('10000002');
select pg_temp.propose('carol', '10000002', 250, 10, 20, 14);
select pg_temp.is('10000002', 'user confirmed contesté 300.0', 'une voix plus récente conteste sans remplacer');
select pg_temp.propose('dave', '10000002', 250, 10, 20, 14);
select pg_temp.is('10000002', 'user confirmed 250.0', 'deux voix plus récentes remplacent');

-- Valeurs impossibles refusées.
select tests.act_as('alice');
select tests.expect_error($$select public.propose_product('10000001', 'X', null, 400, 50, 50, 10, '100g')$$, 'RPE13');
reset role;

-- ---------- Fraîcheur d'OFF ----------

select pg_temp.off('10000007', 100, 5, 11, 4, '{"modified": 2000, "popularity": 50}');
select pg_temp.off('10000007', 200, 10, 20, 9, '{"modified": 1000}');
select pg_temp.is('10000007', 'off imported 100.0', 'réponse plus ancienne ignorée');
select pg_temp.off('10000007', 200, 10, 20, 9, '{"modified": 3000}');
select pg_temp.is('10000007', 'off imported 200.0', 'réponse plus récente prise');
select tests.check((select popularity = 50 from public.products where barcode = '10000007'), 'popularité gardée au scan');

-- ---------- Administration ----------

set local role service_role;
select tests.check(
  (select array_agg(barcode order by barcode) from public.product_admin_list(null)) = array['10000003', '10000004'],
  'à trancher : proposés ; douteux jamais scannés absents');
select tests.check(
  (select proposals = '[{"kcal": 29.0, "prot": 0.6, "carb": 4.7, "fat": 0.8, "per": "100g", "count": 1}]'::jsonb and (off ->> 'kcal')::numeric = 74
   from public.product_admin_list('10000003')), 'détail : OFF et propositions regroupées, sans compte');
select tests.check(public.product_admin_decide('10000003', 'Velouté', null, 30, 0.6, 4.7, 0.8, '100ml'), 'décision');
select tests.check(not public.product_admin_decide('19999999', 'X', null, 30, 1, 1, 1, '100g'), 'produit inconnu');
reset role;
select pg_temp.is('10000003', 'user verified 30.0', 'valeurs fixées');
select pg_temp.off('10000003', 200, 10, 20, 9);
select pg_temp.is('10000003', 'user verified 30.0', 'OFF ne change pas un produit vérifié');
update public.product_reviews set decided_at = decided_at - interval '1 hour';
select pg_temp.propose('bob', '10000003', 80, 1, 10, 4);
select pg_temp.propose('carol', '10000003', 80, 1, 10, 4);
select pg_temp.is('10000003', 'user verified contesté 30.0', 'deux comptes contestent sans remplacer');
select tests.check((select count(*) = 1 from public.product_admin_list(null) where barcode = '10000003'), 'revient à trancher');
select tests.check(public.product_admin_unlock('10000003'), 'déverrouillage');
select tests.check(not public.product_admin_unlock('10000003'), 'déjà déverrouillé');
select pg_temp.is('10000003', 'user confirmed 80.0', 'suit de nouveau les comptes');

-- ---------- Import ----------

set local role service_role;
select tests.check(public.import_off_products('[
  {"barcode":"10000020","name":"Yaourt import peu connu","kcal_100g":60,"prot_100g":4,"carb_100g":5,"fat_100g":3,"per":"100g","popularity":10},
  {"barcode":"10000021","name":"Yaourt import connu","kcal_100g":60,"prot_100g":4,"carb_100g":5,"fat_100g":3,"per":"100g","popularity":900},
  {"barcode":"10000022","name":"Yaourt import douteux","kcal_100g":600,"prot_100g":4,"carb_100g":5,"fat_100g":3,"per":"100g","popularity":9000}
]') = 3, 'lot importé');
reset role;
select tests.act_as('bob');
select tests.check((select array_agg(barcode) from public.search_products('yaourt import')) = array['10000021', '10000020', '10000022'],
  'recherche : populaires d''abord, douteux en dernier');

-- ---------- Droits ----------

select tests.expect_error('select * from public.off_values', '42501');
select tests.expect_error('select * from public.product_reviews', '42501');
select tests.expect_error($$select public.import_off_products('[]')$$, '42501');
select tests.expect_error('select * from public.product_admin_list(null)', '42501');
select tests.expect_error($$select public.product_admin_decide('10000001', 'X', null, 1, 1, 1, 1, '100g')$$, '42501');
select tests.expect_error($$select public.product_admin_unlock('10000001')$$, '42501');
reset role;

-- ---------- Suppression de compte ----------

select tests.act_as('alice');
select public.delete_account();
reset role;
select pg_temp.is('10000001', 'off imported 200.0', 'OFF redevient seul');
select pg_temp.is('10000004', 'off suspect', 'OFF incomplet redevient affiché');

rollback;
