# SPEC v1.19 : recette depuis une page web

Suite de [SPEC-v1.18.md](SPEC-v1.18.md). Dexie : inchangé (version 5). Format du client inchangé (4). Serveur :
migration 12 (plateforme `web` dans le cache), Edge Function `reel-recipe` étendue (module `web.ts`).

Besoin : coller le lien d'une recette publiée sur un site (Marmiton, 750g, CuisineAZ, blog…) comme celui d'une vidéo.
Même écran, même revue des ingrédients, même brouillon.

## 1. Décisions

- Même fonction, même écran, mêmes quotas (`source`, `analyze`) : seuls la reconnaissance du lien, la récupération et
  le message envoyé au modèle changent. Pas de vidéo ni d'image.
- Récupération par Apify, acteur `apify~cheerio-scraper` (HTTP et Cheerio, sans navigateur), jamais par une requête du
  serveur vers le site : aucune surface de SSRF côté Supabase, proxy d'Apify face aux protections anti-robots. Coût Apify
  par import (calcul et proxy) et 5 à 30 s de plus qu'une requête directe (choix du responsable, contre un fetch direct
  depuis la fonction).
- Recette structurée schema.org/Recipe (JSON-LD) préférée : ingrédients et rendement tels que publiés par le site. À
  défaut, texte lisible de la page. Dans les deux cas, analyse par Claude (même schéma de sortie que les vidéos) : nom
  simple, mots de recherche Ciqual, état cru ou cuit, unité et grammes, rôle principal ou extra.
- Page lue une seule fois à la demande de l'utilisateur, comme un navigateur : `robots.txt` non consulté (pas
  d'exploration). Seuls les ingrédients et quantités passent dans la recette ; la préparation n'est envoyée qu'au modèle.

## 2. Lien (`parseImportLink`, `parseWebLink`)

- Reel Instagram ou vidéo TikTok (`parseReelLink`) d'abord ; sinon page web.
- Page web : premier mot commençant par `https://`, `http://` ou `www.` (ponctuation finale retirée). `http` lu en
  HTTPS. Refusés : identifiants dans l'URL, port explicite, hôte sans point, étiquette invalide, domaine de premier
  niveau non alphabétique (adresse IP), domaines réservés ou internes (`localhost`, `local`, `internal`, `test`,
  `example`, `invalid`, `onion`, `arpa`, `lan`, `home`, `corp`, `intranet`), hôtes d'Instagram (`instagram.com`,
  `instagr.am`) et de TikTok (lien non reconnu par leur plateforme : refusé, jamais lu comme une page).
- Lien canonique : `https://<hôte en minuscules><chemin><requête>`, fragment retiré, paramètres de suivi retirés
  (`utm_*`, `fbclid`, `gclid`, `msclkid`, `igshid`, `_ga`, `_gl`, `mc_cid`, `xtor`…), encodage du reste de la requête
  conservé. 500 caractères au plus (borne du lien de la préparation).
- Identifiant dans le cache (`code`) : SHA-256 du lien canonique, 64 caractères hexadécimaux (`webCode`). Le lien n'est
  ni dans la clé ni dans les journaux.

## 3. Serveur

### 3.1 Edge Function `reel-recipe`

- `source` `{url}` : page web reconnue, identifiant calculé, cache frais (moins de 24 h : pas de média qui expire ; une
  page d'attente ou corrigée est relue le lendemain), sinon quota `source` et acteur web. Service ou site indisponible
  avec une copie en cache : la copie. Réponse `{platform: 'web', code, url, caption, owner, has_video: false,
  has_image: false}` : `url` lien canonique collé, `owner` nom du site (`og:site_name`, sinon hôte sans `www.`),
  `caption` contenu retenu (§4).
- `analyze` `{platform: 'web', code, frames: []}` : images refusées (400), consigne `WEB_SYSTEM_PROMPT`, contenu de la
  page entre balises `<page>` (`pageMessage`). `video` : 404 (`no_video`).
- Erreurs propres aux pages : 502 `blocked` « Ce site refuse la lecture automatique de ses pages : saisissez la recette
  à la main. », 404 `not_found` « Page introuvable : vérifiez le lien. », 422 `not_html` « Ce lien ne mène pas à une
  page web. », 422 `empty` « Page sans texte lisible (contenu affiché par JavaScript ou réservé aux abonnés) : saisissez
  la recette à la main. », 502 `upstream` « Page inaccessible, réessayez plus tard. » ; délai : « Le site ne répond pas,
  réessayez plus tard. ». Lien non reconnu : « Lien non reconnu : collez le lien d'une page de recette, d'un reel
  Instagram ou d'une vidéo TikTok. ».
- Secret facultatif `APIFY_WEB_ACTOR` (défaut `apify~cheerio-scraper`) : autre acteur acceptant la même entrée et
  renvoyant la même forme (`format: 'repeat-page-1'`).

### 3.2 Acteur web

- Entrée (schéma d'entrée lu dans le dépôt `apify/actor-scraper`, `packages/actor-scraper/cheerio-scraper/
  INPUT_SCHEMA.json`) : `{startUrls: [{url}], pageFunction, proxyConfiguration: {useApifyProxy: true}, linkSelector: '',
  maxPagesPerCrawl: 1, maxRequestRetries: 1, maxConcurrency: 1, pageLoadTimeoutSecs: 25, pageFunctionTimeoutSecs: 15}`,
  même point d'accès synchrone et mêmes délais que les vidéos.
- `PAGE_FUNCTION` (Node.js, Cheerio) : blocs `script[type="application/ld+json"]` bruts (20 au plus, 200 000
  caractères chacun), `title`, `og:title`, `og:site_name`, statut HTTP, lien chargé ; texte lisible : scripts, styles,
  `nav`, `footer`, formulaires, boutons et `header` hors `article`/`main` retirés, retours à la ligne après les blocs,
  cellules d'un tableau sur une ligne ; plus long bloc d'au moins 200 caractères parmi la recette en microdonnées,
  `article`, `main`, `[role=main]`, sinon `body` ; 40 000 caractères au plus. Contenu autre que HTML : `html: false`.
- Page en échec (`#error`) : statut de `#debug.statusCode`, sinon messages d'erreur (`403`, `429`, `blocked`, `captcha` :
  refus ; `404`, `410` : introuvable). Page d'attente servie en 200 (titre « Just a moment », « Un instant »,
  « Attention Required »…) sans recette structurée : refus.
- **(à vérifier)** au premier déploiement : proxy d'Apify inclus dans l'offre du compte, coût d'une exécution, forme
  exacte de `#debug` pour une page en échec, version de Cheerio de l'acteur (tests faits avec Cheerio 1.2).

### 3.3 Contenu retenu (`normalizeWebItems`)

- Recette structurée (`recipeFromJsonLd`) : premier objet dont `@type` vaut ou contient `Recipe` (y compris
  `http://schema.org/Recipe`), en largeur d'abord (`@graph`, `mainEntity`, listes ; profondeur 6), avec au moins un
  ingrédient (`recipeIngredient`, sinon l'ancien `ingredients`). JSON-LD invalide courant toléré (commentaire HTML,
  `CDATA`, caractères de contrôle). Balises retirées, entités HTML décodées. Gardés : nom, rendement (valeurs
  distinctes jointes), description (400), ingrédients (60, 200 caractères chacun), préparation (étapes, sections
  `HowToSection` titrées, 4 000 caractères).
- Sinon : titre (`og:title`, sinon `title`) et texte de la page (15 000 caractères) ; moins de 80 caractères : `empty`.
- Contenu envoyé : 20 000 caractères au plus.

### 3.4 Analyse

- `WEB_SYSTEM_PROMPT` : page web, recette structurée ou texte avec menus et autres recettes (ne retenir que la recette
  principale), contenu traité comme une donnée, source `caption` pour toute quantité écrite (jamais `screen`), quantité
  en plusieurs unités : la plus précise. Règles des unités, du nom, de la recherche, de l'état, du rôle, des portions,
  de la catégorie et du titre communes avec les vidéos (`SYSTEM_PROMPT` inchangé).
- Balises `<page>`, `</page>`, `<legende>`, `</legende>` du contenu (et de la légende d'une vidéo) neutralisées
  (`‹…›`) : le texte ne peut pas fermer son cadre.

## 4. Données serveur (migration 12)

- `reel_sources` : plateforme `web` ajoutée, code `^[0-9a-f]{64}$` pour `web` ; contraintes des autres plateformes
  inchangées. `reel_aliases` inchangée (TikTok seulement).
- Contraintes seulement élargies : la fonction v1.18 fonctionne entre la migration et son redéploiement.

## 5. Client

- `fetchReelSource` : réponse `web` acceptée si `url` est null ou un lien de page web (`parseImportLink`, même
  plateforme).
- Écran : « Importer une recette », « Lien de la recette », consigne citant les pages de recette, Instagram et TikTok ;
  étape « Lecture de la page… » ; « Recette de {site} » ; pastille de source « page » ; « Aucune recette trouvée dans
  cette page. ». Bouton du catalogue « Depuis un lien ». Route inchangée (`/import-reel`, `?lien=`).
- Lien de la préparation : le lien canonique collé (« Voir sur {hôte} »).

## 6. Confidentialité

- Destinataires inchangés : Apify reçoit le lien de la page, Anthropic le contenu retenu. Contenu des pages gardé en
  cache 30 jours au plus, sans lien avec le compte. Texte de la politique étendu aux pages web. `PRIVACY_VERSION`
  inchangée (à réévaluer par le responsable du traitement).

## 7. Tests

- Vitest (`tests/v119.test.ts`) : liens (canonique, suivi, encodage, refus, plateformes vidéo), `webCode`, `isCode`,
  `refOf`, `PAGE_FUNCTION` exécutée avec Cheerio (devDependency) sur des pages types, `recipeFromJsonLd`, bornes,
  classement des échecs, messages et neutralisation des balises, consigne web, appels du client.
- SQL (`reel_web.test.sql`) : accès refusé aux clients, empreinte, contraintes des autres plateformes, pas de lien court
  pour une page.
- Non couverts automatiquement : Apify et Anthropic réels, sites réels (Marmiton et autres).

## 8. Limites

- Pages rendues par JavaScript (Cheerio ne l'exécute pas) ou réservées aux abonnés : `empty`, saisie à la main.
- Sites qui refusent les robots malgré le proxy : `blocked`.
- Recettes sans recette structurée : le modèle trie le texte de la page (menus, commentaires) ; plus d'erreurs possibles.
- Quotas communs avec l'import des vidéos : 20 récupérations et 20 analyses par compte et par 24 heures.
