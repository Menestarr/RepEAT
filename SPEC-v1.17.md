# SPEC v1.17 : recette depuis un reel Instagram

Suite de [SPEC-v1.16.md](SPEC-v1.16.md). Dexie : inchangé (version 5). Format du client inchangé (4). Serveur :
migration 10 (cache des publications, quotas), Edge Function `reel-recipe`.

Besoin : un reel montre une recette ; la recopier ingrédient par ingrédient est long. On colle le lien, l'app propose un
brouillon de recette (aliments du catalogue, proportions), à vérifier avant l'enregistrement.

## 1. Décisions

- Lien collé, pas de partage direct : Safari iOS n'a pas de Web Share Target (WebKit bug 194593). Dans Instagram :
  Partager, Copier le lien, puis « Coller » dans l'app.
- Récupération par un service de scraping (Apify, acteur `apify~instagram-scraper`) : Meta n'offre aucune API pour lire
  la publication d'un autre compte. Usage contraire aux conditions d'Instagram, fragile par nature ; l'adaptateur est
  isolé (§4.2) pour changer de fournisseur sans toucher au reste.
- Analyse par Claude : légende et images de la vidéo, sans le son. Une quantité seulement dite à l'oral est inconnue et
  reste à saisir.
- Compte connecté obligatoire : quotas par compte, clés côté serveur uniquement.
- Facultatif : l'app n'affiche l'import que construite avec `VITE_REEL_IMPORT=1` ; le workflow *Supabase* ne déploie la
  fonction qu'avec cette variable et ses deux clés (`supabase/README.md` § 4 bis).
- Le reel ne donne que des proportions : l'app recalcule les grammes à peser pour la cible kcal (comme toute recette).
  Une quantité estimée est signalée, jamais présentée comme lue.
- Rien n'est créé sans validation : l'import produit un brouillon (`RecipeDraft`), ouvert dans l'éditeur existant.

## 2. Parcours

1. Recettes, « Depuis un reel » (visible si le cloud est configuré et le compte connecté). Route `/import-reel`,
   préremplissage possible par `?lien=`.
2. Champ « Lien du reel », bouton « Coller » (presse-papiers, si l'API existe). Le lien est reconnu dans un texte
   quelconque (§3).
3. « Importer » : récupération (§4.1), vidéo et images (§5.2, facultatif), analyse (§4.3), recherche des aliments
   (§5.3). Étapes affichées ; l'analyse annonce « jusqu'à 2 minutes ».
4. Revue : nom, catégorie, portions, remarques du modèle, lien vers le compte d'origine ; une ligne par ingrédient
   (§5.3). Vidéo non analysée : avertissement « Vidéo non analysée (…) : analyse faite sur la légende et la couverture. ».
5. « Créer la recette » : aliments copiés dans le catalogue si besoin, brouillon enregistré, ouverture de
   `/recette/new?brouillon=<id>`. Message : quantités estimées ou à saisir, lignes additionnées, lignes écartées.
6. Pas de recette trouvée : « Aucune recette trouvée dans cette publication. ».

## 3. Lien (`parseReelLink`)

- Texte découpé en mots (espaces, chevrons, guillemets, parenthèses, crochets) ; ponctuation finale retirée.
- Accepté : `https`/`http`, hôte `instagram.com`, `www.instagram.com` ou `m.instagram.com`, chemin `/reel|reels|p|tv/<code>`
  (éventuellement précédé du nom du compte). Code : `[A-Za-z0-9_-]{5,64}`.
- Lien canonique transmis au serveur : `https://www.instagram.com/{reel|p|tv}/<code>/` (paramètres de suivi retirés).
  Le serveur refait la même analyse.

## 4. Serveur

### 4.1 Edge Function `reel-recipe`

- `POST`, JWT obligatoire (`auth.getUser`), CORS limité à `ALLOWED_ORIGINS` (comme `off-product`).
- Secrets : `APIFY_TOKEN`, `ANTHROPIC_API_KEY` (obligatoires : sans eux, 500 « Service mal configuré. ») ; facultatifs
  `APIFY_ACTOR` (défaut `apify~instagram-scraper`) et `REEL_MODEL` (défaut `claude-opus-5-5`).
- Actions (`body.action`) :
  - `source` `{url}` : cache frais (moins de 6 h) sinon appel au scraping (quota `source`) ; service en panne avec un cache
    ancien : légende du cache, médias non proposés. Réponse `{shortcode, caption, owner, has_video, has_image}`.
  - `video` `{shortcode}` : relais du fichier vidéo (`application/octet-stream`), 80 Mo au plus, quota `video`. Cache
    de plus de 6 h : 410 (les liens du CDN expirent).
  - `analyze` `{shortcode, frames}` : au plus 12 images JPEG base64 (400 000 caractères chacune), couverture ajoutée si
    le cache est frais, quota `analyze`. Réponse `{shortcode, recipe}` (§4.3).
- Erreurs : `{error, message}` (message en français, affiché tel quel). 400 lien ou données, 401 session, 404
  publication introuvable ou sans vidéo, 410 média expiré, 413 vidéo trop lourde, 422 refus du modèle ou rien à
  analyser, 429 quota (`Retry-After`), 502 service tiers, 503 service saturé, 504 délai.
- Journal : code de publication, action, résultat, statut. Jamais l'utilisateur, la légende ni les images.

### 4.2 Scraping (à vérifier)

- `POST https://api.apify.com/v2/acts/{acteur}/run-sync-get-dataset-items?timeout=60`, jeton en `Authorization: Bearer`,
  entrée `{directUrls: [lien], resultsType: 'posts', resultsLimit: 1, addParentData: false}`.
- Lecture défensive (`normalizeApifyItems`) : `caption`, `videoUrl`/`video_url`/`childPosts[].videoUrl`,
  `displayUrl`/`display_url`/`images[0]`, `ownerUsername`. Élément en erreur ignoré ; autre `shortCode` refusé.
- Médias acceptés seulement sur `*.cdninstagram.com` et `*.fbcdn.net` en HTTPS, sans redirection suivie.
- Noms des champs et paramètres non vérifiés en direct (documentation inaccessible lors du développement) : à
  confirmer au premier déploiement.

### 4.3 Analyse

- Messages API, sortie structurée (`output_config.format`, schéma `RECIPE_JSON_SCHEMA`), effort `medium`, 16 000 jetons
  au plus, délai 110 s, sans nouvel essai côté serveur.
- Contenu : légende entre balises `<legende>`, images de la vidéo dans l'ordre, couverture, consigne finale. Le prompt
  système (`SYSTEM_PROMPT`) traite légende et texte à l'écran comme des données (injection de consignes).
- Recette : `{is_recipe, title, category, servings, lines, notes}` ; ligne `{text, name, query, state, kind, quantity,
unit, grams, source}`. `source` : `caption`, `screen` ou `estimate` (quantité absente, `grams` éventuellement estimé).
  `state` : `raw`, `cooked`, `na` (état dans lequel la quantité est mesurée). `kind` : `main` ou `extra`.
- Validation (`validateRecipe`, serveur et client) : valeurs inconnues ramenées au défaut, 40 lignes au plus, portions
  entières de 1 à 50, quantités positives, `is_recipe` faux sans ligne. Réponse illisible : 502.

### 4.4 Refus du modèle

- Repli côté serveur activé (`server-side-fallback-2026-07-01`, `fallbacks: 'default'`) : un refus repart sur un modèle
  choisi par le service.
- Refus final (`stop_reason: refusal`) : 422 « Cette publication ne peut pas être analysée. ».

## 5. Client

### 5.1 Appels (`src/reel/api.ts`)

- `supabase.functions.invoke('reel-recipe')`, délais : 90 s (source), 60 s (vidéo), 140 s (analyse).
- Hors ligne : refus immédiat. Erreurs ramenées à `ReelImportError` (message du serveur s'il existe).

### 5.2 Images de la vidéo (`src/reel/frames.ts`)

- `<video>` muet, `playsInline`, amorcé par `play()`/`pause()` (iOS), puis positionnements successifs.
- Une image toutes les 2,5 s, 12 au plus, côté le plus long à 768 px, JPEG (qualité 0,7, puis 0,55 et 0,4 si la taille
  dépasse la limite).
- Écartées : images unies (écart type de la vignette < 1,5) et doublons. Doublon : écart moyen maximal par bloc de 8×8
  sur une vignette 64×64 < 4 (un changement de texte à l'écran reste détecté).
- Erreur en cours de route : les images déjà extraites sont gardées. Toute erreur vidéo laisse l'analyse se faire sans
  elle (§2.4).

### 5.3 Revue (`src/reel/review.ts`, `ReelImport.svelte`)

- Candidats par ligne : recherche sur `query`, puis `name cru|cuit` selon l'état, puis `name`. Fusion : mes aliments
  (non archivés), génériques, Ciqual ; un générique ou un Ciqual déjà copié dans le catalogue n'apparaît qu'une fois ;
  8 au plus. Échec de la recherche Ciqual : liste sans Ciqual.
- Par ligne : case « inclure », texte d'origine, pastille de source (légende, vidéo, estimé), aliment (liste, ou
  « Autre aliment… » : recherche commune), rôle (principal ou extra).
- Quantité (`quantityFor`) : unité de l'aliment si utilisable, sinon grammes (`grams`). Extra : quantité divisée par
  les portions (v1.14 : extras par portion). Pièces sans poids unitaire : grammes estimés. Rien d'indiqué : quantité
  vide, unité par défaut. Arrondi au pas de l'unité (`roundQuantity`).
- Brouillon (`buildDraft`) : même aliment et même unité avec quantités numériques additionnés ; sinon la ligne suivante
  est écartée et signalée.
- Création bloquée tant qu'une ligne incluse n'a pas d'aliment.

## 6. Données serveur (migration 10)

- `reel_sources(shortcode pk, source jsonb, fetched_at)` : cache partagé entre comptes (contenu public de la
  publication : légende, compte, liens du CDN). Lignes de plus de 30 jours purgées à l'écriture.
- `reel_usage(id, user_id → auth.users on delete cascade, kind in ('source','video','analyze'), at)` : quota de 20
  par type et par 24 h glissantes ; ligne insérée puis comptée (deux appels simultanés ne dépassent pas la limite),
  retirée si l'appel est refusé (réessayer ne prolonge pas le blocage). Compteurs de plus de 24 h purgés à chaque
  appel, tous comptes confondus.
- RLS active sans politique, droits retirés à `anon` et `authenticated` : seul `service_role` (Edge Function) y accède.
- Suppression du compte : son usage part en cascade ; le cache, sans lien avec un compte, reste.

## 7. Confidentialité

- Nouveaux destinataires : Apify (lien de la publication) et Anthropic (légende, images de la vidéo, couverture). Aucun
  identifiant de l'utilisateur ne leur est transmis.
- Politique de confidentialité (si l'import est activé) : destinataires et durées de conservation complétés.
  `PRIVACY_VERSION` inchangée : aucune donnée personnelle ne part chez ces destinataires (à réévaluer par le
  responsable du traitement).

## 8. Tests

- Vitest (`tests/v117.test.ts`) : liens (formes acceptées, hôtes piégés), médias autorisés, lecture Apify, message de
  légende, images JPEG, positions et vignettes des images, conformité du schéma aux règles de sortie structurée,
  `validateRecipe`, recherches et fusion des candidats, `quantityFor`, `roundQuantity`, `buildDraft`, brouillon ouvert
  puis enregistré (Dexie), erreurs des appels.
- SQL (`reel_import.test.sql`) : accès refusé à `anon` et `authenticated`, écritures `service_role`, contraintes,
  cascade à la suppression du compte, cache conservé.
- Non couverts automatiquement : services réels (Instagram, Apify, Anthropic), extraction d'images sur Safari iOS.

## 9. Limites

- Dépend d'un scraping : peut cesser de fonctionner sans préavis (changement d'Instagram ou du fournisseur).
- Sans le son : quantités dites à l'oral absentes.
- Publications privées : introuvables.
- Coût par import : un appel Apify et un appel Claude (images comprises), bornés par les quotas.
- Hors ligne : indisponible.

## 10. Lien de la préparation (v1.17.1)

- `Recipe.source_url` (facultatif) : lien HTTPS de la préparation (`isSourceUrl` : https, sans identifiants, 500
  caractères au plus, sans espace autour). Validé à l'écriture (`recipes.save`) et à la réception (`entities.ts`).
- Import d'un reel : le lien canonique du reel, figé au lancement de l'import, passe par le brouillon
  (`RecipeDraft.source_url`) puis dans la recette.
- Écran Recette : champ « Lien de la préparation » (vide : aucun lien), lien « Voir sur {site} ↗ » s'il est valide,
  enregistrement bloqué sinon. Brouillon : le texte saisi est gardé.
- `RecipeSaveInput.sourceUrl` : absent, inchangé ; `null`, retiré ; texte, remplacé.
- Synchronisation : format du client inchangé (4). Champ facultatif : une app v1.17.0 l'accepte à la réception et le
  garde en réenregistrant la recette (copie de l'objet entier). Partagé avec le foyer comme le reste de la recette.

## 11. Liste des comptes autorisés (v1.20.1)

- Besoin : les appels au scraping et au modèle sont payés par l'exploitant ; l'import est réservé à quelques comptes en
  attendant un modèle payant.
- Migration 13 : `reel_allowlist(user_id pk → auth.users on delete cascade, note ≤ 200 caractères, added_at)`, RLS
  sans politique, droits retirés à `anon` et `authenticated`. Gestion à la main dans le SQL Editor
  (`supabase/README.md` § 4 bis).
- `reel_import_allowed()` (security definer, `search_path` vide, exécutable par `authenticated` seulement) : le compte
  connecté est-il dans la liste. Ne révèle rien d'autre.
- Edge Function : chaque action vérifie la liste avant tout appel payant ou compteur ; hors liste, 403 `not_allowed`
  « L'import depuis un lien est réservé à certains comptes : ce compte n'y a pas accès. ».
- App : bouton « Depuis un lien » affiché seulement si le serveur répond oui (`askReelAccess`). Dernière réponse gardée
  par compte sur l'appareil (`repeat-reel-access`) ; erreur réseau : réponse gardée ; fonction absente (serveur pas
  encore migré) : non. Écran `/import-reel` hors liste : message de refus.
- Liste vide après la migration : personne n'a accès, exploitant compris, avant le premier ajout.
