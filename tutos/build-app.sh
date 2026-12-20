#!/usr/bin/env bash
# Construit l'app des tutoriels dans tutos/build/app : la vraie app, branchée sur un serveur Supabase simulé
# (tutos/lib/mock.mjs, intercepté par Playwright : aucune requête ne sort).
# La clé VAPID est une clé publique de démonstration, sans clé privée conservée : aucun rappel réel ne peut être envoyé.
set -euo pipefail
cd "$(dirname "$0")/.."
VITE_SUPABASE_URL=https://demo.supabase.co \
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_demo \
VITE_VAPID_PUBLIC_KEY=BC5ZD1xr7J9BB72ONxBYP6Djwz6cOz4Fpx69pjtvhvJgcfCwenOvNc7V9x2SJgcLiroblr3wrd6A3h97rMQY5Dk \
VITE_REEL_IMPORT=1 \
VITE_PRIVACY_CONTROLLER=RepEAT \
  npx vite build --outDir tutos/build/app --emptyOutDir --logLevel warn
