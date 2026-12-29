# SPEC v1.26 : base commune des produits fiable et modifiable

Suite de [SPEC-v1.7.md](SPEC-v1.7.md) §3 et [SPEC-v1.25.md](SPEC-v1.25.md). Serveur : migration 18, Edge Functions
`off-product` et `reel-admin`, workflow d'import. Dexie et format du client inchangés.

Besoin : un produit scanné donnait parfois de mauvaises macros. Tout produit d'Open Food Facts (OFF) était « vérifié »
d'office, une correction ne profitait à personne d'autre, et OFF écrasait les valeurs des utilisateurs.

## 1. Sources

Trois sources gardées séparément ; `products` n'est que le résultat affiché, toujours recalculable (`recompute_product`).

| Table | Contenu |
|---|---|
| `off_values` | dernières valeurs d'OFF (scan ou import) |
| `product_proposals` | valeurs lues par chaque compte, désormais aussi pour un produit OFF |
| `product_reviews` | décision d'un administrateur |

## 2. Statuts

| Statut | Sens |
|---|---|
| `verified` | fixé par un administrateur |
| `confirmed` | deux sources indépendantes concordent : deux comptes, ou OFF et un compte |
| `imported` | OFF seul, valeurs cohérentes |
| `suspect` | OFF seul, valeurs absentes ou incohérentes |
| `proposed` | un seul compte |

- Priorité : décision, puis deux voix, puis OFF cohérent, puis proposition, puis OFF douteux. Concordance : v1.7 §3.3.
- À voix égales, le groupe appuyé le plus récemment l'emporte (recette modifiée).
- `disputed` : une proposition contredit les valeurs affichées (plus récente que la décision ou la dernière voix concordante).
- Nom, marque et contenance viennent d'OFF s'il connaît le produit : un nom personnel n'y entre pas.
- Compte supprimé : ses propositions partent, le produit est recalculé.

## 3. Contrôle automatique

`macro_issue` (SQL) et `macroIssue` (`src/domain/macroCheck.ts`), même règle et mêmes cas de test :

- `incomplete` : une valeur absente ;
- `impossible` : plus de 105 g de macros pour 100 g ; refusé (`RPE13`) ;
- `energy` : kcal éloignées de 4P + 4G + 9L de plus de 25 kcal et de 20 %. Signalé, pas refusé : fibres, polyols et
  alcool expliquent des écarts réels.

Valeur hors bornes venue d'OFF : absente (elle était ramenée à la borne). Limite connue : une valeur fausse mais
cohérente n'est détectée que par une lecture de l'emballage.

## 4. Propositions des utilisateurs

- À la vérification d'un produit : proposition si une valeur est modifiée ou si « J'ai lu ces valeurs sur l'emballage »
  est coché. Un ajout sans vérification n'est plus une voix (il confirmait des valeurs que personne n'avait lues).
- Fiche d'un aliment : macros modifiées, produit OFF compris. Liquide : reconverti pour 100 ml (`inProductUnit`).
- La correction vaut tout de suite pour son auteur (son aliment), et pour tous selon §2.
- 30 propositions par heure et par compte (inchangé).

## 5. Import d'Open Food Facts

- Workflow `off-import.yml`, chaque lundi et à la main : export public → `scripts/off-import.ts` → `scripts/off-import.sql`.
- Retenus : produits vendus en France avec nom et kcal, les 60 000 plus scannés (décembre 2026 : tous ceux scannés au
  moins 6 fois ; 2,5 % `suspect`). Les autres restent lus dans OFF au scan.
- Pourquoi pas tout : l'offre gratuite de Supabase limite la base à 500 Mo. Mesuré : 33 Mo et 17 s pour 60 000 produits.
- Moins de 20 000 produits, colonne absente ou téléchargement coupé : échec avant toute écriture.
- `off_modified` : une réponse OFF plus ancienne que celle connue (cache de 30 jours) est ignorée.
- OFF injoignable au scan : le produit de la base commune répond.

## 6. Administration

*Réglages → Administration → Produits à trancher*, comptes de `ADMIN_EMAILS` (v1.21) :

- file : contestés d'abord, puis proposés par un seul compte ou douteux et déjà scannés ; ou un code-barres précis ;
- pour chaque produit : valeurs affichées, OFF, propositions regroupées, sans aucun compte ;
- « Valider pour tous » fixe les valeurs, « Déverrouiller » rend la main aux autres sources ;
- un produit vérifié contesté ensuite revient dans la file, sans changer de valeurs.

`reel-admin` garde son nom (apps installées) mais est déployée même sans import depuis un lien.

## 7. Compatibilité

- App v1.25 : lit les nouveaux statuts sans erreur (champs inconnus ignorés, `verified` d'un utilisateur vu « confirmé »
  ou « proposé »).
- App v1.26 avant la migration : `status` absent, affichage de la v1.25.

## 8. Limites connues

- Deux comptes d'une même personne comptent pour deux voix ; un administrateur peut trancher.
- Pas de blocage d'un compte malveillant depuis l'app.
