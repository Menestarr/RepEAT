# RepEAT
Compose tes repas en kcal et obtiens les grammes à peser. PWA hors ligne une fois connecté (compte par code e-mail), pensée pour la prise de masse et la sèche.

Spécification : [SPEC.md](SPEC.md), [SPEC-v1.1.md](SPEC-v1.1.md), [SPEC-v1.2.md](SPEC-v1.2.md), [SPEC-v1.3.md](SPEC-v1.3.md), [SPEC-v1.4.md](SPEC-v1.4.md), [SPEC-v1.5.md](SPEC-v1.5.md), [SPEC-v1.6.md](SPEC-v1.6.md), [SPEC-v1.7.md](SPEC-v1.7.md), [SPEC-v1.8.md](SPEC-v1.8.md) (sécurité, actions du propriétaire §4), [SPEC-v1.9.md](SPEC-v1.9.md) (cycle menstruel), [SPEC-v1.10.md](SPEC-v1.10.md) (séries, jokers, succès), [SPEC-v1.11.md](SPEC-v1.11.md) (moments de repas, liste de courses, journées partagées du foyer, rappel), [SPEC-v1.12.md](SPEC-v1.12.md) (recettes adaptées à la phase du cycle), [SPEC-v1.13.md](SPEC-v1.13.md) (refonte visuelle : couleurs, emojis, thème et accent), [SPEC-v1.14.md](SPEC-v1.14.md) (recettes modulables, cuisson et assaisonnement), [SPEC-v1.15.md](SPEC-v1.15.md) (aliments seuls dans la journée), [SPEC-v1.16.md](SPEC-v1.16.md) (quantités saisies d'une recette du jour), [SPEC-v1.17.md](SPEC-v1.17.md) (recette depuis un reel Instagram), [SPEC-v1.18.md](SPEC-v1.18.md) (recette depuis une vidéo TikTok), [SPEC-v1.19.md](SPEC-v1.19.md) (suppression des recettes, supprimées récemment, versions masquées, brouillons vides), [SPEC-v1.20.md](SPEC-v1.20.md) (recette depuis une page web), [SPEC-v1.21.md](SPEC-v1.21.md) (administration de l'import depuis un lien), [SPEC-v1.22.md](SPEC-v1.22.md) (lignes libres d'une recette à quantités saisies), [SPEC-v1.23.md](SPEC-v1.23.md) (écran Aide, tutoriels vidéo), [SPEC-v1.24.md](SPEC-v1.24.md) (cartes de recette dans le catalogue), [SPEC-v1.25.md](SPEC-v1.25.md) (emoji et image du plat des recettes), [SPEC-v1.26.md](SPEC-v1.26.md) (base commune des produits), [SPEC-v1.27.md](SPEC-v1.27.md) (semaine type, quantités à acheter, envoi à Claude), [SPEC-v1.28.md](SPEC-v1.28.md) (panier Carrefour, administrateurs).

## Développement

Node >= 22.12 requis (Vite 8, Vitest 5). Node 24 LTS recommandé.

```sh
npm ci
npm run dev          # http://localhost:5173/RepEAT/ (sans .env.local : app locale, sans compte)
npm run check        # svelte-check + tsc (scripts, tests)
npm run lint
npm test
npm run test:db      # tests SQL de supabase/ (Postgres 16 local, ignorés s'il est absent)
npm run build        # dist/, service worker compris ; exige VITE_SUPABASE_URL et VITE_SUPABASE_PUBLISHABLE_KEY (.env.local)
npm run preview      # sert dist/ sur http://localhost:4173/RepEAT/
npm run vapid        # paire de clés VAPID du rappel de validation (supabase/README.md, migration 6)
```

Le chemin de base est `/RepEAT/` (GitHub Pages). Pour un autre hébergement : `BASE_PATH=/ npm run build`.

## Ciqual

`public/ciqual-2025.json` est généré et versionné. Pour le régénérer :

```sh
npm run build:ciqual
```

Le script lit les XML dans `data-src/ciqual-2025/` (non versionné, ou `CIQUAL_DIR`) et les télécharge depuis
[Recherche Data Gouv](https://doi.org/10.57745/RDMHWY) s'ils manquent.

Données : Anses. 2025. Table de composition nutritionnelle des aliments Ciqual. Licence Ouverte Etalab 2.0.

## Architecture

```
src/domain/    calculs, validation, règles de fusion de la synchronisation (TS pur, testé)
src/data/      Dexie et repositories : seul accès aux données depuis l'UI ; file d'envoi de la synchronisation
src/cloud/     compte (Supabase, obligatoire en production) : connexion par code, session hors ligne, synchronisation, foyer
src/ciqual/    format, normalisation, chargement du JSON, moteur de recherche commun
src/generic/   aliments génériques embarqués (hors Ciqual)
src/off/       code-barres : scan (chargé à la demande, WASM auto-hébergé), proxy Open Food Facts, base commune des produits
src/admin/     administration : statut d'administrateur, comptes autorisés à importer depuis un lien
src/reel/      import d'une recette (page web, Instagram, TikTok) : appels à l'Edge Function, images de la vidéo, revue des ingrédients, brouillon
src/platform/  standalone iOS, stockage persistant, wake lock, partage de texte
src/ui/        écrans Svelte 5, routeur par hash
scripts/       prétraitement Ciqual
tests/         Vitest (+ fake-indexeddb)
supabase/      migrations SQL, Edge Function, tests SQL ; mise en service : supabase/README.md
```

## Déploiement

Le workflow `.github/workflows/ci.yml` vérifie (`npm audit` bloquant sur les dépendances de production), teste, construit et déploie à chaque push sur `main`.
Avant le build, `npm run fetch:tutorials` copie les tutoriels vidéo de l'écran Aide depuis la release `tutos-vN` (empreintes vérifiées, [SPEC-v1.23.md](SPEC-v1.23.md) §5) ; en local, à lancer une fois pour les voir dans `npm run dev`.
Dependabot propose chaque semaine les mises à jour (`.github/dependabot.yml`). Signalement de vulnérabilité : [SECURITY.md](SECURITY.md).

### GitHub Pages (par défaut)

Variable de dépôt `APP_URL` vide : l'app est servie sous `/RepEAT/`. Prérequis, une seule fois : Settings → Pages → Source : **GitHub Actions**.
GitHub Pages n'envoie pas d'en-têtes HTTP : la Content Security Policy est en balise `<meta>` (sans `frame-ancestors`, ignoré dans une balise).

### Cloudflare Pages (gratuit, en-têtes de sécurité)

Avec `APP_URL` renseignée (ex. `https://repeat.pages.dev`), le workflow construit avec `BASE_PATH=/`, envoie `dist/` sur Cloudflare Pages
(`wrangler pages deploy`, version figée), puis remplace l'app de GitHub Pages par une page « RepEAT a déménagé » (redirection vers `APP_URL`,
service worker de fin de vie qui vide les caches et se désinscrit). Le build génère `dist/_headers` (CSP en en-tête avec `frame-ancestors 'none'`,
HSTS, `nosniff`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` avec `camera=(self)` pour le scanner, COOP et CORP `same-origin`,
`no-cache` sur `sw.js` et `index.html`), depuis `src/cloud/configParse.ts` et `src/cloud/headers.ts` (source unique). `_headers` est ignoré par GitHub Pages.
`camera=(self)` laisse `getUserMedia` au scanner ; COOP et CORP `same-origin` ne gênent ni le décodeur wasm (même origine, `wasm-unsafe-eval` déjà dans la CSP) ni le service worker.

Pas à pas, à faire une fois (le jour où tu veux déménager ; tant que `APP_URL` est vide, rien ne change) :

1. Créer un compte sur <https://dash.cloudflare.com/sign-up> et **activer l'authentification à deux facteurs** (Profil → Authentification).
2. Créer le projet Pages en envoi direct : *Workers & Pages → Create → Pages → Upload assets*, nom `repeat` (l'adresse sera `https://repeat.pages.dev` si le nom est libre **(à vérifier)** ;
   sinon Cloudflare ajoute un suffixe : utiliser l'adresse affichée). Ou en ligne de commande : `npx wrangler pages project create repeat --production-branch main`.
   Le premier envoi du tableau de bord peut être un fichier quelconque : le workflow le remplacera.
3. Jeton d'API : *Mon profil → Jetons d'API → Créer un jeton → Créer un jeton personnalisé*, une seule permission : **Account → Cloudflare Pages → Edit**,
   ressources du compte limitées à ton compte. Copier le jeton (affiché une fois). Relever aussi l'**Account ID** (page d'accueil du compte, ou *Workers & Pages* dans la colonne de droite).
4. GitHub : *Settings → Secrets and variables → Actions*.
   - Secrets : `CLOUDFLARE_API_TOKEN` (le jeton), `CLOUDFLARE_ACCOUNT_ID`.
   - Variables : `CLOUDFLARE_PAGES_PROJECT` = `repeat`, puis `APP_URL` = `https://repeat.pages.dev` (en dernier : c'est elle qui active le déménagement).
5. Pousser sur `main` (ou *Actions → CI → Run workflow*). Le job *deploy-cloudflare* échoue avec `::error::` s'il manque un secret ou une variable ; le déploiement GitHub Pages
   (page de déménagement) ne part qu'après la réussite de Cloudflare. Ouvrir `APP_URL`, vérifier la connexion par code et le scanner (caméra).
6. Lancer *Actions → Supabase → Run workflow* : `ALLOWED_ORIGINS` de la fonction `off-product` prend alors l'origine de `APP_URL` (sans lui, le scanner est refusé par CORS).
7. Tableau de bord Supabase : mettre à jour l'URL d'authentification (voir [supabase/README.md](supabase/README.md), « URL de l'app »).
8. Prévenir les utilisateurs d'iPhone et iPad : l'icône de l'écran d'accueil ne suit pas ; ouvrir la nouvelle adresse dans Safari, *Partager > Sur l'écran d'accueil*, se reconnecter (les données sont sur le compte).
   Les appareils qui ouvrent l'ancienne adresse reçoivent le service worker de fin de vie et sont redirigés.

Retour en arrière : vider `APP_URL`, pousser sur `main` ; GitHub Pages resert l'app (les appareils redirigés doivent la rouvrir et la réinstaller).

Limites : le service worker de fin de vie recharge les fenêtres ouvertes (testé avec Chromium sous Playwright : caches vidés, désinscription, redirection) ;
Safari et iOS ne sont pas testés **(à vérifier)**. Les déploiements Cloudflare par `wrangler pages deploy` n'ont pas pu être exécutés ici **(à vérifier au premier push)**.
Avec `BASE_PATH` autre que `/`, les chemins de `_headers` suivent `base`, mais Cloudflare sert `dist/` à la racine : garder `BASE_PATH=/` sur Cloudflare.
