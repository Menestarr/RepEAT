-- Durcissement v1.8 : quotas par propriétaire, texte sans caractères trompeurs, consentement.
begin;

create function pg_temp.usage(who text) returns text language sql as $$
  select coalesce((select row_count || '/' || byte_count from public.owner_usage u
                   where u.owner_id = (select id from tests.ids where name = who)), 'aucun')
$$;
create function pg_temp.bytes(who text) returns bigint language sql as $$
  select coalesce(sum(octet_length(data::text)), 0)::bigint from public.entities
  where owner_id = (select id from tests.ids where name = who)
$$;

-- ---------- Quota : compteurs ----------

select tests.act_as('carol');
select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('foods', 'c0000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z', '{"name": "Riz"}'),
  tests.entity('days', 'c0000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z'))) = 2, 'carol écrit deux lignes');
reset role;
select tests.check(pg_temp.usage('carol') = '2/' || pg_temp.bytes('carol'), 'compteur : 2 lignes, octets exacts');

-- Mise à jour plus récente et plus grosse : une ligne de plus jamais comptée, delta d'octets.
select tests.act_as('carol');
select public.push_entities(jsonb_build_array(
  tests.entity('foods', 'c0000000-0000-4000-8000-000000000001', '2026-01-02T00:00:00.000Z',
    jsonb_build_object('name', 'Riz complet ' || repeat('x', 1000)))));
reset role;
select tests.check(pg_temp.usage('carol') = '2/' || pg_temp.bytes('carol'), 'mise à jour : delta d''octets, pas de ligne en plus');
select tests.check(pg_temp.bytes('carol') > 1000, 'la mise à jour a bien grossi la ligne');

-- Mise à jour ignorée (plus ancienne) : compteur inchangé.
select set_config('tests.before', pg_temp.usage('carol'), false);
select tests.act_as('carol');
select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('foods', 'c0000000-0000-4000-8000-000000000001', '2025-01-01T00:00:00.000Z', '{"name": "Vieux"}'))) = 0,
  'mise à jour plus ancienne ignorée');
reset role;
select tests.check(pg_temp.usage('carol') = current_setting('tests.before'), 'mise à jour ignorée : compteur inchangé');

-- Rétrécissement.
select tests.act_as('carol');
select public.push_entities(jsonb_build_array(
  tests.entity('foods', 'c0000000-0000-4000-8000-000000000001', '2026-01-03T00:00:00.000Z', '{"name": "Riz"}')));
reset role;
select tests.check(pg_temp.usage('carol') = '2/' || pg_temp.bytes('carol') and pg_temp.bytes('carol') < 1000,
  'rétrécissement : delta négatif');

-- Version de recette (immuable) : une insertion, puis rien.
select tests.act_as('carol');
select public.push_entities(jsonb_build_array(
  tests.entity('recipeVersions', 'c0000000-0000-4000-8000-000000000003', '2026-01-01T00:00:00.000Z')));
select public.push_entities(jsonb_build_array(
  tests.entity('recipeVersions', 'c0000000-0000-4000-8000-000000000003', '2026-02-01T00:00:00.000Z')));
reset role;
select tests.check(pg_temp.usage('carol') = '3/' || pg_temp.bytes('carol'), 'version immuable : comptée une fois');

-- Un foyer est un propriétaire à part : le catalogue passe du compte au foyer.
select tests.act_as('carol');
select public.create_household('Maison');
reset role;
select tests.check(
  pg_temp.usage('carol') like '1/%'
    and (select row_count = 2 from public.owner_usage where owner_id = (select id from public.households limit 1)),
  'foyer compté à part : 1 ligne personnelle (journée), 2 au foyer (aliment, version)');
select tests.check(
  (select sum(row_count) from public.owner_usage) = (select count(*) from public.entities)
    and (select sum(byte_count) from public.owner_usage) = (select sum(octet_length(data::text)) from public.entities),
  'compteurs = contenu réel de la table');

-- Suppression du compte : décrément, puis ligne retirée à zéro.
select tests.act_as('carol');
select public.delete_account();
reset role;
select tests.check(not exists (select from public.owner_usage), 'plus de compteur après suppression du compte et du foyer');

-- ---------- Quota : limite de lignes ----------

-- Écritures en superutilisateur sans utilisateur courant : les claims du dernier act_as survivent à reset role.
select set_config('request.jwt.claims', '', true);
insert into public.entities (owner_id, kind, id, data)
select (select id from tests.ids where name = 'alice'), 'foods', g,
  jsonb_build_object('id', g, 'updated_at', '2026-01-01T00:00:00.000Z')
from (select ('b0000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid as g from generate_series(1, 19999) i) s;
select tests.check(pg_temp.usage('alice') like '19999/%', '19999 lignes comptées');

select tests.act_as('alice');
select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('foods', 'a0000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z'))) = 1, '20000e ligne : permise');
select tests.expect_error($$select public.push_entities(jsonb_build_array(
  tests.entity('foods', 'a0000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z')))$$, 'RPE14');
select tests.expect_error($$insert into public.entities (owner_id, kind, id, data)
  values ((select id from tests.ids where name = 'alice'), 'foods', 'a0000000-0000-4000-8000-000000000003',
  '{"id": "a0000000-0000-4000-8000-000000000003", "updated_at": "2026-01-01T00:00:00.000Z"}')$$, 'RPE14');
-- Une ligne existante reste modifiable, même à la limite (taille inchangée ou réduite).
select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('foods', 'a0000000-0000-4000-8000-000000000001', '2026-01-02T00:00:00.000Z'))) = 1, 'mise à jour à la limite');
reset role;
select tests.check(pg_temp.usage('alice') like '20000/%', 'l''insertion refusée n''est pas comptée');

-- Un autre compte n'est pas touché.
select tests.act_as('bob');
select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('foods', 'a0000000-0000-4000-8000-000000000001', '2026-01-01T00:00:00.000Z'))) = 1, 'bob écrit normalement');
reset role;

-- Suppression : décrément, la place revient.
delete from public.entities where owner_id = (select id from tests.ids where name = 'alice')
  and id = 'b0000000-0000-4000-8000-000000000001';
select tests.check(pg_temp.usage('alice') like '19999/%', 'suppression : décrément');
select tests.act_as('alice');
select tests.check(public.push_entities(jsonb_build_array(
  tests.entity('foods', 'a0000000-0000-4000-8000-000000000002', '2026-01-01T00:00:00.000Z'))) = 1, 'la place libérée sert');
reset role;
delete from public.entities where owner_id = (select id from tests.ids where name = 'alice');
select tests.check(pg_temp.usage('alice') = 'aucun', 'tout supprimé : compteur retiré');

-- ---------- Quota : limite d'octets (20 Mio) ----------

select set_config('request.jwt.claims', '', true);
insert into public.entities (owner_id, kind, id, data)
select (select id from tests.ids where name = 'dave'), 'foods', ('d0000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
  jsonb_build_object('id', ('d0000000-0000-4000-8000-' || lpad(i::text, 12, '0')), 'updated_at', '2026-01-01T00:00:00.000Z',
    'pad', repeat('x', 60000))
from generate_series(1, 340) i;
select tests.check(pg_temp.usage('dave') = '340/' || pg_temp.bytes('dave') and pg_temp.bytes('dave') < 20 * 1024 * 1024,
  '340 grosses lignes sous les 20 Mio');

select tests.act_as('dave');
select tests.expect_error($$select public.push_entities(
  (select jsonb_agg(tests.entity('foods', ('d1000000-0000-4000-8000-' || lpad(i::text, 12, '0')), '2026-01-01T00:00:00.000Z',
     jsonb_build_object('pad', repeat('y', 60000)))) from generate_series(1, 20) i))$$, 'RPE14');
-- Une ligne existante qui grossit au-delà de la limite : refusée aussi.
select tests.expect_error($$select public.push_entities(
  (select jsonb_agg(tests.entity('foods', ('d0000000-0000-4000-8000-' || lpad(i::text, 12, '0')), '2026-02-01T00:00:00.000Z',
     jsonb_build_object('pad', repeat('z', 65000)))) from generate_series(1, 340) i))$$, 'RPE14');
reset role;
select tests.check(pg_temp.usage('dave') = '340/' || pg_temp.bytes('dave'), 'refus : rien de compté, rien d''écrit');

-- ---------- Quota : l'API ne peut pas toucher au compteur ----------

select tests.act_as('bob');
select tests.expect_error('select * from public.owner_usage', '42501');
select tests.expect_error('update public.owner_usage set row_count = 0', '42501');
select tests.expect_error('delete from public.owner_usage', '42501');
select tests.expect_error('select public.entities_usage()', '42501');
reset role;
select tests.act_as(null);
select tests.expect_error('select * from public.owner_usage', '42501');
reset role;
set local role service_role;
select tests.check((select count(*) from public.owner_usage) = 2, 'service_role lit owner_usage');
select tests.expect_error('delete from public.owner_usage', '42501');
reset role;

-- ---------- Texte : caractères trompeurs ----------

select tests.check(not public.has_unsafe_chars('Crème Brûlée d''été – 100 % pur'), 'texte courant accepté');
select tests.check(public.has_unsafe_chars(E'a\u200bb'), 'U+200B');
select tests.check(not public.has_unsafe_chars(E'Lou \U0001F468\u200D\U0001F469\u200D\U0001F467'), 'ZWJ des émojis composés permis');
select tests.check(not public.has_unsafe_chars(E'\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645'), 'ZWNJ (persan) permis');
select tests.check(public.has_unsafe_chars(E'a\u202eb'), 'U+202E (inversion)');
select tests.check(public.has_unsafe_chars(E'a\u2066b'), 'U+2066');
select tests.check(public.has_unsafe_chars(E'a\ufeffb'), 'U+FEFF');
select tests.check(public.has_unsafe_chars(E'a\u0085b'), 'contrôle C1');
select tests.check(public.has_unsafe_chars(E'a\x01b'), 'contrôle C0');
select tests.check(public.has_unsafe_chars(E'a\nb'), 'saut de ligne');
select tests.check(not public.has_unsafe_chars(E'a‐bé'), 'U+2010 et accents acceptés');
-- Chaque caractère et borne de plage de SPEC-v1.8 §1.
select tests.check(public.has_unsafe_chars('a' || chr(c) || 'b'), 'refusé : U+' || to_hex(c))
  from unnest(array[x'200b', x'200e', x'200f', x'202a', x'202c', x'202e', x'2060', x'2062', x'2064',
                    x'2066', x'2069', x'feff', x'7f', x'9f']::int[]) c;
-- Voisins hors liste : espaces insécables (typographie française), espaces fines, ZWNJ et ZWJ.
select tests.check(not public.has_unsafe_chars('a' || chr(c) || 'b'), 'accepté : U+' || to_hex(c))
  from unnest(array[x'a0', x'200a', x'200c', x'200d', x'202f', x'205f']::int[]) c;
select tests.check(public.strip_unsafe_chars('a' || string_agg(chr(c), '') || 'b') = 'ab', 'nettoyage de toute la liste')
  from unnest(array[x'200b', x'200e', x'200f', x'202a', x'202b', x'202c', x'202d', x'202e', x'2060', x'2061',
                    x'2062', x'2063', x'2064', x'2066', x'2067', x'2068', x'2069', x'feff']::int[]) c;
select tests.check(public.has_unsafe_chars(null) is null, 'null reste null');
select tests.check(public.strip_unsafe_chars(E' \u200bPâ\u202ete\n\tà tartiner\ufeff ') = 'Pâte à tartiner', 'nettoyage');

-- propose_product : refus (RPE13), espaces de contrôle normalisés.
select tests.act_as('alice');
select tests.expect_error($$select public.propose_product('30000015', E'Riz\u200b', 'M', 100, 1, 1, 1, '100g')$$, 'RPE13');
select tests.expect_error($$select public.propose_product('30000015', E'\u202eRiz', 'M', 100, 1, 1, 1, '100g')$$, 'RPE13');
select tests.expect_error($$select public.propose_product('30000015', 'Riz', E'M\ufeff', 100, 1, 1, 1, '100g')$$, 'RPE13');
select tests.expect_error($$select public.propose_product('30000015', E'Riz\x01', 'M', 100, 1, 1, 1, '100g')$$, 'RPE13');
select tests.check(public.propose_product('30000015', E'Riz\t complet\n', 'M', 100, 1, 1, 1, '100g') = 'proposed',
  'tabulation et saut de ligne : normalisés en espace');
reset role;
select tests.check((select name from public.product_proposals where barcode = '30000015') = 'Riz complet', 'nom normalisé');

-- save_off_product : nettoyage au lieu du refus.
set local role service_role;
select public.save_off_product(
  jsonb_build_object('barcode', '3017620422003', 'name', E'P\u200bâte\u202e à tartiner\n', 'brand', E'\ufeffFerrero',
    'kcal_100g', 539, 'per', '100g', 'quantity', E'400\u2060 g'), null);
select public.save_off_product(
  jsonb_build_object('barcode', '3017620422010', 'name', E'\u200b\u200e', 'brand', E'\u200bMarque seule', 'per', '100g'), null);
select public.save_off_product(jsonb_build_object('barcode', '3017620422027', 'name', E'\u200b', 'per', '100g'), null);
reset role;
select tests.check(
  (select name = 'Pâte à tartiner' and brand = 'Ferrero' and quantity = '400 g' from public.products where barcode = '3017620422003'),
  'OFF : caractères retirés');
select tests.check(
  (select name = 'Marque seule' and brand = 'Marque seule' from public.products where barcode = '3017620422010'),
  'OFF : nom vide après nettoyage, marque en repli');
select tests.check(not exists (select from public.products where barcode = '3017620422027'), 'OFF : rien d''utilisable, ignoré');

-- Contraintes de table : écriture directe refusée.
set local role service_role;
select tests.expect_error($$insert into public.products (barcode, name, per, source, status) values ('40000019', E'A\u200bB', '100g', 'user', 'proposed')$$, '23514');
select tests.expect_error($$insert into public.products (barcode, name, brand, per, source, status) values ('40000019', 'AB', E'A\u202eB', '100g', 'user', 'proposed')$$, '23514');
select tests.expect_error($$insert into public.products (barcode, name, quantity, per, source, status) values ('40000019', 'AB', E'1\ufeff', '100g', 'user', 'proposed')$$, '23514');
select tests.expect_error($$insert into public.product_proposals (barcode, user_id, name, kcal_100g, per)
  select '40000019', id, E'A\u200bB', 100, '100g' from tests.ids where name = 'alice'$$, '23514');
reset role;

-- Foyer et profil.
select tests.act_as('bob');
select tests.expect_error($$select public.create_household(E'Mai\u200bson')$$, 'RPE11');
select tests.expect_error($$select public.create_household(E'\u202eMaison')$$, 'RPE11');
select tests.expect_error($$select public.create_household(E'Mai\u0085son')$$, 'RPE11');
select public.create_household('Maison');
select tests.expect_error($$select public.rename_household(E'Cha\u200flet')$$, 'RPE11');
select public.rename_household('Chalet');
-- profiles : écriture directe par authenticated (la contrainte doit pouvoir s'exécuter sous ce rôle).
insert into public.profiles (display_name) values ('Bob');
select tests.check((select display_name from public.profiles where user_id = (select id from tests.ids where name = 'bob')) = 'Bob',
  'profil propre accepté');
select tests.expect_error($$update public.profiles set display_name = E'Bo\u200bb'$$, '23514');
select tests.expect_error($$update public.profiles set display_name = E'\u202eBob'$$, '23514');
reset role;
select tests.check((select name from public.households) = 'Chalet', 'foyer renommé');

-- ---------- Consentement ----------

select tests.act_as(null);
select tests.expect_error($$select public.accept_privacy('2026-12-08')$$, '42501');
select tests.expect_error('select public.my_privacy_consent()', '42501');
select tests.expect_error('select * from public.privacy_consents', '42501');
reset role;

select tests.act_as('bob');
select tests.check(public.my_privacy_consent() is null, 'pas encore de consentement');
select tests.expect_error('select * from public.privacy_consents', '42501');
select tests.expect_error($$insert into public.privacy_consents (user_id, version) select id, '2026-12-08' from tests.ids where name = 'bob'$$, '42501');
select tests.expect_error($$select public.accept_privacy('v1')$$, '22023');
select tests.expect_error($$select public.accept_privacy('2026-1-8')$$, '22023');
select tests.expect_error($$select public.accept_privacy('2026-13-45')$$, '22023');
select tests.expect_error($$select public.accept_privacy('2026-12-08 ')$$, '22023');
select tests.expect_error($$select public.accept_privacy(null)$$, '22023');
select public.accept_privacy('2026-12-08');
select tests.check(public.my_privacy_consent() = '2026-12-08', 'consentement enregistré');
reset role;
select tests.check((select accepted_at from public.privacy_consents) <= now(), 'accepted_at renseigné');
update public.privacy_consents set accepted_at = '2020-01-01';

select tests.act_as('bob');
select public.accept_privacy('2027-01-15');
select tests.check(public.my_privacy_consent() = '2027-01-15', 'upsert : nouvelle version');
reset role;
select tests.check((select count(*) = 1 and bool_and(accepted_at > '2020-01-01') from public.privacy_consents), 'une ligne, date renouvelée');

select tests.act_as('alice');
select tests.check(public.my_privacy_consent() is null, 'le consentement de bob est privé');
select public.accept_privacy('2026-12-08');
reset role;
select tests.check((select count(*) from public.privacy_consents) = 2, 'une ligne par compte');

-- Jeton sans utilisateur.
set local role authenticated;
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select tests.expect_error($$select public.accept_privacy('2026-12-08')$$, '28000');
select tests.check(public.my_privacy_consent() is null, 'sans utilisateur : null');
reset role;

-- Suppression du compte par l'app, puis depuis le tableau de bord.
select tests.act_as('alice');
select public.delete_account();
reset role;
select tests.check((select count(*) from public.privacy_consents) = 1, 'delete_account : consentement supprimé');
delete from auth.users where email = 'bob@example.test';
select tests.check(not exists (select from public.privacy_consents), 'suppression depuis le tableau de bord : consentement supprimé');

rollback;
