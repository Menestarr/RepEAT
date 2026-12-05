# RepEAT
Planifie tes repas par blocs de 100 kcal et obtiens les grammes à peser. PWA hors ligne une fois connecté (compte par code e-mail), pensée pour la prise de masse et la sèche.

Spécification : [SPEC.md](SPEC.md), [SPEC-v1.1.md](SPEC-v1.1.md), [SPEC-v1.2.md](SPEC-v1.2.md), [SPEC-v1.3.md](SPEC-v1.3.md), [SPEC-v1.4.md](SPEC-v1.4.md), [SPEC-v1.5.md](SPEC-v1.5.md), [SPEC-v1.6.md](SPEC-v1.6.md), [SPEC-v1.7.md](SPEC-v1.7.md).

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
src/platform/  standalone iOS, stockage persistant, wake lock, partage de texte
src/ui/        écrans Svelte 5, routeur par hash
scripts/       prétraitement Ciqual
tests/         Vitest (+ fake-indexeddb)
supabase/      migrations SQL, Edge Function, tests SQL ; mise en service : supabase/README.md
```

## Déploiement

Le workflow `.github/workflows/ci.yml` vérifie, teste, construit et déploie sur GitHub Pages à chaque push sur `main`.
Prérequis, une seule fois : Settings → Pages → Source : **GitHub Actions**.
