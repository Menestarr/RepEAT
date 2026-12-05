# SPEC v1.5 : suggestions, cible de protéines, comptes, code-barres

Suite de [SPEC-v1.4.md](SPEC-v1.4.md). Export : schéma 4 (champs optionnels, §5). Dexie : version 3.

Modifie [SPEC.md](SPEC.md) §2 (« sans serveur ni compte ») et §12 (« aucune requête réseau ») : un compte et le réseau deviennent **facultatifs**. Sans compte, l'app fonctionne exactement comme en v1.4, hors ligne. La recherche Ciqual, les génériques et la saisie manuelle restent hors ligne.

## 1. Cible de protéines de la phase

- `Phase.prot_target_g?: number` (grammes, entier ≥ 0, multiple de 5). Absent : pas de cible.
- Écran Phases : champ « Protéines (g/jour) » facultatif à la création et à la modification. Effacer le champ retire la cible.
- `DayHero` : avec une cible, la ligne des protéines affiche « P x / cible g » et le reste (« encore y g », « +y g » au-delà de la cible, « pile » à 0), en vert à ±5 g, sinon neutre. Sans cible, inchangé.
- La cible est lue sur la phase active à la date de la journée (même règle que les kcal). Pas d'instantané dans `Day` : une journée validée affiche la cible de la phase courante à sa date, information indicative uniquement.

## 2. Suggestions pour combler le reste

### 2.1 Où

- Feuille « Ajouter une recette », section « Pour compléter » en tête (avant « Modèles »), masquée pendant une recherche, en lecture seule (journée validée) et quand le reste ≤ 0 kcal.
- 3 suggestions au plus. Chacune : pictogramme de catégorie, nom, kcal proposées, protéines apportées (g), bouton « + » qui ajoute l'entrée (même chemin que l'ajout existant, fusion comprise si la recette est déjà au menu : blocs additionnés dans l'entrée existante, qui garde sa version).
- Fusion avec une entrée en mode macros : sa cible P/L est gardée et augmentée des P et L de la portion ajoutée, aux proportions de la recette (`naturalTarget`). La règle de fusion de SPEC v1.2 §7.2 (cibles retirées si une seule entrée en a) effacerait sans prévenir les macros réglées, et les protéines ajoutées ne seraient pas celles affichées.

### 2.2 Calcul (`src/domain/suggest.ts`, pur, testé)

Entrées : version courante de chaque recette non archivée, kcal restantes `R` (cible − total), protéines restantes `Rp` (cible − total, `null` sans cible), recettes déjà au menu.

Pour chaque recette, candidats `b` en demi-blocs de 0,5 à `min(floor(R / 50) / 2, recette entière)` (jamais de dépassement des kcal ; recette entière : blocs ajoutés par défaut, SPEC v1.2 §5). Protéines d'un candidat : `p(b) = b × 100 × P_kcal_ratio / 4` où `P_kcal_ratio` = part des kcal de la version venant des protéines (macros réelles, 4/4/9 sur les kcal totales de la version).

Score à minimiser, en kcal d'écart :

```
reste_kcal(b)  = R − 100 b
manque_P(b)    = max(0, Rp − p(b))          si Rp ≠ null, sinon 0
excès_P(b)     = max(0, p(b) − Rp)          si Rp ≠ null, sinon 0
score(b)       = reste_kcal(b) + 4 × manque_P(b) + 2 × excès_P(b)
```

- Par recette, le meilleur `b` (score minimal ; à égalité, le plus petit `b`).
- Tri : score croissant, puis recette déjà au menu avant les autres (compléter une portion plutôt que multiplier les plats), puis nom.
- Exclus : recettes sans version, `kcal_total ≤ 0`, archivées, celles dont aucun candidat n'existe (`R < 50`).
- Les recettes en mode macros (entrée avec `macros`) sont suggérées aux proportions de la recette (pas de cible de macros sur la suggestion).
- Les poids 4 et 2 sont des constantes nommées, documentées dans le code. Un gramme de protéines manquant compte comme les 4 kcal qu'il aurait apportées ; un gramme en trop compte moitié moins : un plat très protéiné qui fait déborder la cible passe derrière un plat qui la tient.
- Plafond à la recette entière : un aliment réel apporte au plus 0,25 g de protéines par kcal, donc le score décroît toujours avec `b` (−1 kcal par kcal ajoutée, au plus +0,5 de pénalité d'excès). Sans plafond, chaque suggestion comblerait tout le reste d'un seul plat (1 350 kcal de skyr en début de journée). Avec le plafond, en fin de journée la portion comble le reste ; plus tôt, c'est la recette entière, et les recettes se départagent par l'écart restant.

## 3. Comptes et synchronisation

### 3.1 Choix

- **Supabase** : Postgres, Auth, Row Level Security, Edge Functions. Région UE (Francfort ou Paris).
- Dexie reste la source de vérité locale ; la synchronisation se branche derrière les repositories (SPEC §4). Aucun second stockage local.
- Front inchangé sur GitHub Pages. Configuration à la construction : `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (clé publique, protégée par RLS). Absentes : les fonctions en ligne sont masquées, l'app se comporte comme en v1.4.
- Budget : offre gratuite au départ (projet suspendu après une semaine sans activité). Offre Pro (25 $/mois, sauvegardes quotidiennes, pas de suspension) dès que l'app sert à d'autres personnes.

### 3.2 Connexion

- **Code à usage unique par e-mail** (6 chiffres, longueur réglée dans le projet Supabase, dont le défaut peut être différent ; l'app accepte 6 à 10 chiffres), pas de lien magique : sur iOS, un lien s'ouvre dans Safari, dont le stockage est séparé de l'app installée (SPEC §8.8), la session n'arriverait jamais dans l'app.
- Pas de mot de passe stocké. Comptes créés à la première connexion.
- Écran Réglages, section « Compte » : e-mail, état (« Synchronisé il y a x min », « En attente : n modifications », « Hors ligne », erreur lisible), « Synchroniser maintenant », « Se déconnecter », « Supprimer mon compte ».

- Base vide (SPEC §8.7) : avec le compte disponible, la carte « Bienvenue » propose aussi de se connecter ; elle est masquée une fois connecté (la récupération remplit la base).
- Rappel d'export complet (SPEC §8.7) : masqué tant que le compte a été synchronisé avec succès il y a moins de 7 jours.

### 3.3 Données côté serveur

Une table générique, une ligne par entité :

```
entities(user_id uuid, kind text, id uuid, data jsonb, updated_at timestamptz, deleted boolean, seq bigint)
clé primaire (user_id, kind, id)
```

- `kind` ∈ `foods, recipes, recipeVersions, phases, days, templates`. Brouillons et réglages ne quittent jamais l'appareil.
- `data` : l'entité telle qu'exportée (même JSON que l'export complet).
- `seq` : séquence globale, réattribuée à chaque écriture. Sert de curseur de récupération.
- `updated_at` et `deleted` sont dérivés de `data` par le serveur (`data.updated_at`, `created_at` pour les versions ; présence de `deleted_at`), jamais fournis séparément par le client : ils ne peuvent pas contredire l'entité.
- `id` est un UUID en minuscules (`data->>'id' = id::text`). Une entité locale à l'identifiant non standard (fichier d'import écrit à la main) n'est pas envoyée : elle reste sur l'appareil et Réglages la signale.
- RLS activé, une seule politique par opération : `user_id = auth.uid()`. Aucun accès anonyme. Aucune politique `delete` : la suppression passe par les tombstones, ou par la suppression du compte (cascade).
- Contraintes : `jsonb_typeof(data) = 'object'`, `data->>'id' = id::text`, taille de `data` < 64 Kio, `kind` dans la liste.

### 3.4 Envoi (`push`)

- Fonction RPC `push_entities(changes jsonb)`, `security invoker` (RLS s'applique), dans une transaction, verrou consultatif par utilisateur (`pg_advisory_xact_lock`) : les envois d'un même utilisateur sont sérialisés, donc les `seq` visibles d'un utilisateur sont croissants à la lecture (pas de ligne sautée par le curseur).
- Par entité : insertion, ou mise à jour seulement si `updated_at` entrant > stocké (dernière écriture gagnante). `recipeVersions` : insertion seule, jamais de mise à jour (immuables).
- Les politiques `insert` et `update` permettent aussi d'écrire la table sans passer par la fonction : verrou, dernière écriture gagnante, immuabilité des versions, refus des dates futures et réattribution de `seq` sont donc appliqués par un déclencheur sur la table, pas seulement dans la fonction.
- Refus explicite de tout `updated_at` à plus de 10 min dans le futur (horloge de l'appareil fausse, sinon cette écriture gagnerait indéfiniment). Message : « L'horloge de l'appareil est en avance, corrigez l'heure puis réessayez. »
- Lots de 500 entités au plus.

### 3.5 Récupération (`pull`)

- `select … where seq > curseur order by seq limit 1000`, en boucle.
- Chaque ligne est validée côté client avec les validateurs de l'import (`exportFormat.ts`) avant écriture. Ligne invalide : ignorée, signalée, le curseur avance (une ligne corrompue ne bloque pas la synchronisation).
- Application : entité absente localement, ou non modifiée localement (absente de la file d'envoi), ou `updated_at` serveur ≥ local : la version serveur remplace la locale. Sinon la locale est gardée (elle partira au prochain envoi). À égalité, le serveur gagne : tous les appareils convergent.
- Après application, résolution des journées en double sur une même date (même règle que l'import, SPEC §8.7). Les tombstones produits partent au prochain envoi.
- Les écritures issues de la récupération ne passent pas par la file d'envoi.

### 3.6 File d'envoi locale

- Table Dexie `outbox` (clé `${table}:${id}`), remplie **dans la même transaction** que l'écriture de l'entité : aucune modification ne peut être perdue entre l'écriture et l'envoi. Couvre toutes les écritures des repositories, import de fichier compris.
- Retirée après un envoi confirmé, seulement si l'entité n'a pas changé entre-temps (comparaison du contenu canonique : `updated_at` ne suffit pas, un import peut remplacer une entité par une autre de même `updated_at`, et les versions n'en ont pas).
- Une écriture d'une table synchronisée hors de cette file est refusée (hors écritures de la synchronisation elle-même), ainsi que toute suppression définitive : elle ne se propagerait pas.
- Une entité remplacée par la version du serveur à la récupération sort de la file.
- `syncState` : `user_id` lié, curseur, date du dernier succès, dernière erreur.

### 3.7 Déclencheurs

- Au démarrage, au retour au premier plan (`visibilitychange`), au retour du réseau (`online`), 2 s après la dernière écriture (anti-rebond), sur demande. Une seule synchronisation à la fois. Erreur réseau : nouvel essai avec attente exponentielle (2 s à 5 min), sans message tant que l'erreur n'est pas persistante.
- Pas de temps réel (websocket) : inutile pour cet usage, et une connexion permanente de moins.

### 3.8 Première connexion, changement de compte, déconnexion

- Première connexion sur un appareil avec des données : toutes les entités locales entrent dans la file d'envoi, puis envoi et récupération. Les données locales et celles du compte fusionnent (mêmes règles).
- `syncState.user_id` différent du compte qui se connecte, avec des données locales : refus, avec deux choix explicites : « Effacer les données de cet appareil et continuer » (confirmation) ou « Annuler ». Jamais de mélange silencieux entre deux comptes.
- Déconnexion : choix entre effacer les données de l'appareil (appareil partagé) et les garder. Par défaut : effacer. Si la file d'envoi n'est pas vide, avertissement avec l'effacement (« n modifications non envoyées seront perdues »). Gardées, les données restent rattachées au compte (`syncState.user_id` conservé, file comprise) : se reconnecter au même compte reprend la synchronisation ; un autre compte déclenche le refus ci-dessus. Les détacher complètement permettrait de les verser silencieusement dans le compte suivant.
- Suppression du compte : confirmation en saisissant « SUPPRIMER », fonction RPC `delete_account()` (`security definer`, supprime `auth.users` de l'appelant, cascade sur ses données), puis déconnexion. Les données locales restent, non liées (l'utilisateur peut encore exporter).

### 3.9 Sécurité

- RLS sur toutes les tables exposées, testé (un utilisateur ne lit ni n'écrit les lignes d'un autre, l'anonyme rien).
- Seule la clé publique est dans le front. La clé `service_role` n'est utilisée que dans l'Edge Function, jamais versionnée, jamais dans le front.
- Content Security Policy en balise `<meta>` (GitHub Pages ne permet pas les en-têtes) : `default-src 'self'`, `connect-src 'self'` + l'URL Supabase, `img-src 'self' data: blob:`, `media-src blob:`, `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self' blob:`, `style-src 'self' 'unsafe-inline'` (styles Svelte), `object-src 'none'`, `base-uri 'self'`, `form-action 'none'`. Générée à la construction.
- Session Supabase dans `localStorage` (défaut de supabase-js). Risque : XSS. Atténuation : CSP ci-dessus, aucun `{@html}`, aucun contenu tiers interprété comme HTML (les noms Open Food Facts sont du texte).
- Données de santé (RGPD art. 9) : hébergement UE, minimisation (e-mail et données de l'app uniquement), suppression du compte en libre-service, export complet déjà disponible. Mention dans Réglages : ce qui est stocké, où, et comment le supprimer.
- Aucune donnée personnelle dans les journaux de l'Edge Function (ni e-mail ni jeton ; seulement le code-barres et le statut).

## 4. Code-barres (Open Food Facts)

### 4.1 Proxy serveur

Edge Function Supabase `off-product` :

- Authentification obligatoire (JWT vérifié) : l'ajout par code-barres demande un compte.
- Entrée : `POST`, corps JSON `{ "barcode": "…" }`, 8 à 14 chiffres, sinon 400. Origine du navigateur limitée à `ALLOWED_ORIGINS` (CORS).
- Limite : 30 recherches par utilisateur et par heure (table `api_usage`), cache compris, sinon 429 avec message lisible.
- Cache : table `off_products(barcode, payload, fetched_at)`, 30 jours. `payload` : réponse OFF brute (filtrée par `fields`), normalisée à la lecture. Les produits introuvables sont aussi mis en cache (24 h) pour ne pas solliciter OFF en boucle. OFF indisponible : un cache expiré est servi plutôt qu'une erreur.
- Appel OFF : `GET https://world.openfoodfacts.org/api/v2/product/{code}.json?fields=…`, avec un User-Agent `RepEAT/<version> (<contact>)` (exigence d'OFF, impossible à fixer depuis un navigateur), délai maximal 8 s.
- Réponse : `{ found: true, product }` ou `{ found: false, barcode }` (HTTP 200), avec `product` normalisé : `{ barcode, name, brand, kcal_100g, prot_100g, carb_100g, fat_100g, per: '100g' | '100ml', quantity? }`, valeurs `null` si absentes. Énergie : `energy-kcal_100g`, sinon `energy_100g` (kJ) ÷ 4,184. Nom : `product_name_fr`, sinon `product_name`. Marque : première de `brands`.
- `per` : les valeurs `_100g` d'OFF sont pour 100 ml pour les liquides, et `nutrition_data_per` ne vaut que `100g` ou `serving` (il ne dit pas si c'est un liquide). Liquide : `product_quantity_unit` = `ml`, ou à défaut une contenance (`quantity`) en ml, cl, dl ou l.
- Erreurs : `{ error, message }` (400, 401, 429, 502, 504 si OFF ne répond pas en 8 s).
- `off_products` et `api_usage` : RLS activé sans aucune politique (accès réservé à la fonction, via `service_role`).

### 4.2 Scan

- Bibliothèque `barcode-detector` (polyfill de l'API BarcodeDetector, moteur `zxing-wasm`) : l'API native n'est pas activée dans Safari iOS. API native utilisée si présente.
- Le fichier WASM est **auto-hébergé** (pas de CDN : SPEC §12, CSP), mis en cache à la première ouverture du scanner (`CacheFirst`, nom haché), pas précaché : ~950 Ko qui ne servent qu'aux utilisateurs connectés. Conséquence : hors ligne, le scan d'un produit déjà enregistré n'est possible que si le scanner a été ouvert une fois en ligne depuis la dernière mise à jour de l'app. Le module de scan est chargé à la demande (import dynamique), il ne pèse pas sur le démarrage.
- Formats : EAN-13, EAN-8, UPC-A, UPC-E. Code canonique (`src/domain/barcode.ts`), comme OFF : UPC-A complété à 13 chiffres (préfixe 0), UPC-E développé en UPC-A puis complété, EAN-8 tel quel. Un même produit a ainsi un seul code local, quel que soit le lecteur.
- Caméra arrière (`facingMode: environment`), arrêtée dès la détection, à la fermeture de la feuille et au passage en arrière-plan.
- Saisie manuelle du code en repli (caméra refusée ou indisponible, ordinateur), avec vérification de la clé de contrôle avant tout appel réseau.

### 4.3 Ajout de l'aliment

- Points d'entrée : écran Aliments (bouton « Scanner ») et sélecteur d'aliment de l'écran Recette (`FoodPicker`), visibles seulement avec un compte connecté.
- Code déjà présent dans `foods` (index `barcode`, non supprimé) : l'aliment existant est utilisé, sans appel réseau ; désarchivé si besoin (comme `fromCiqual`).
- Sinon, appel au proxy, puis écran de vérification prérempli (nom « Produit (Marque) », marque omise si déjà dans le nom, valeurs pour 100 g) avant enregistrement : l'utilisateur corrige ou complète. Valeurs absentes : `missing_flags`, même signalement que Ciqual.
- Valeurs pour 100 ml (`per: '100ml'`) : vérifiées pour 100 ml, comme sur l'emballage, avec `density_g_ml` préremplie à 1 et un avertissement « valeurs pour 100 ml, densité supposée 1 » ; l'utilisateur peut corriger la densité. À l'enregistrement, valeurs converties pour 100 g (÷ densité, arrondi au dixième) : sans cette conversion, corriger la densité fausserait les grammes.
- Enregistré avec `source: 'off'`, `barcode`. Valeurs figées ensuite, comme Ciqual.
- Produit introuvable : proposer la création manuelle avec le code-barres prérempli. L'aliment est personnalisé (`source: 'custom'`) et garde son `barcode` : un nouveau scan le retrouve sans appel réseau.
- Erreurs lisibles : hors ligne (aucun appel), session expirée (401), limite atteinte (429), OFF ne répond pas (délai), serveur injoignable.
- Attribution dans Réglages : « Données produits : Open Food Facts, sous licence ODbL ».

## 5. Données et export

- Schéma d'export 4 : `Food.source = 'off'`, `Food.barcode` (8 à 14 chiffres), `Phase.prot_target_g` (≥ 0). Migration 3 → 4 sans transformation ; un fichier v4 est refusé par une app v1.4.
- Dexie version 3 : index `barcode` sur `foods`, tables `outbox` et `syncState`. Aucune donnée transformée.
- `outbox`, `syncState`, la session et les brouillons ne sont jamais exportés.

## 6. Tests

- `tests/v15.test.ts` : migration Dexie 2 → 3, schéma d'export 4.
- Suggestions : reste exact, protéines manquantes et excédentaires, aucun dépassement des kcal, égalités, recettes au menu, sans cible de protéines, reste < 50.
- Synchronisation, côté client (fake-indexeddb, serveur simulé derrière une interface) : file d'envoi atomique avec l'écriture, convergence de deux appareils, gagnant à égalité, tombstones, versions immuables, doublons de dates, changement de compte refusé, ligne invalide ignorée.
- Côté serveur (`supabase/tests/`, Postgres local) : RLS (isolation entre utilisateurs, anonyme refusé), dernière écriture gagnante, versions immuables, refus des dates futures, curseur, suppression du compte en cascade.
- Proxy OFF : normalisation (kcal, kJ, valeurs manquantes, 100 ml) testée sur des réponses enregistrées.

## 7. Mise en service

Voir `supabase/README.md` (déploiement possible par le workflow manuel `supabase.yml` : migrations, fonction et secrets, sans CLI locale) : création du projet (région UE), application des migrations, déploiement de la fonction, modèle d'e-mail avec `{{ .Token }}`, variables GitHub Actions.

## 8. Hors v1.5

- Catalogue partagé entre comptes (foyer) : nécessite un espace commun et des droits par membre. Le partage par fichier reste disponible.
- Recherche texte dans Open Food Facts (limite de débit plus basse, disponibilité variable de l'API de recherche).
- USDA FoodData Central (clé d'API, donc proxy à ajouter).
- Synchronisation en temps réel.

## 9. v1.5.1

- Feuilles du bas : à l'ouverture, `showModal()` donnait le focus à la croix (premier élément focusable) et Safari iOS l'entourait de l'anneau de focus (`--accent`, caramel en mode sombre). Le focus initial va au titre de la feuille (`tabindex="-1"`, sans contour), sauf si le contenu a déjà pris le focus. L'anneau reste affiché à la navigation au clavier.

## 10. v1.5.2

- Connexion : supabase-js range toute réponse 5xx avec les échecs réseau (`AuthRetryableFetchError`). L'app affichait « Serveur injoignable » quand le serveur répondait mais échouait à envoyer l'e-mail (SMTP refusé). Seul le statut 0 donne désormais « Serveur injoignable » ; un 5xx affiche le statut et le message du serveur, avec un renvoi à la configuration SMTP si l'erreur concerne l'envoi de l'e-mail (`src/cloud/authMessage.ts`, testé).
- Synchronisation : « Serveur injoignable ou indisponible » (les 5xx et 429 relancent aussi).
- Saisie du code : le champ du code s'affiche après toute demande, même en erreur (le serveur peut envoyer l'e-mail puis répondre par une erreur : SMTP lent, délai de 60 s entre deux demandes), avec « Si un e-mail est arrivé malgré l'erreur, saisissez son code ». Bouton « J'ai déjà un code » sur l'étape de l'adresse.

## Suite

v1.6 : [SPEC-v1.6.md](SPEC-v1.6.md).
