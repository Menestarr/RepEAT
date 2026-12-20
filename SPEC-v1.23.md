# SPEC v1.23 : écran Aide, tutoriels vidéo

Suite de [SPEC-v1.22.md](SPEC-v1.22.md). Ni modèle de données, ni Dexie, ni serveur modifiés. CSP élargie (§4).

Besoin : montrer chaque fonctionnalité en situation, côté utilisateur, sans quitter l'app.

## 1. Décisions actées

- Vingt vidéos courtes (22 à 48 s), une par fonctionnalité, produites par `tutos/` (vraie app filmée, voir
  [tutos/README.md](tutos/README.md)). Verticales 1080 × 1920, 60 i/s, H.264 et AAC, texte incrusté, sans voix.
- Écran **Aide** (`#/aide`), atteint depuis une carte en tête des Réglages. Pas de sixième onglet : la barre du bas en a
  déjà cinq. L'onglet Réglages reste actif sur l'écran Aide.
- Vidéos servies par l'app elle-même (même origine) : CSP inchangée pour les autres origines, lecture fiable sur iOS
  (requêtes partielles, type `video/mp4`).
- Fichiers hors de l'historique git : release GitHub `tutos-vN`, copiée dans le build par la CI (§5).
- Lecture en ligne seulement : pas de mise en cache par le service worker (140 Mo).

## 2. Liste

- `src/ui/tutorials.ts` : quatre groupes (Les essentiels, Recettes et aliments, S'organiser, Foyer et personnalisation),
  chaque tutoriel avec titre, résumé (vouvoiement, comme l'app), durée.
- Tutoriel masqué quand sa fonctionnalité n'est pas disponible :
  - `cloud` (Démarrer, Le foyer) : app sans compte (`cloudEnabled` faux) ;
  - `reel` (Importer depuis un lien) : même règle que le bouton « Depuis un lien » du catalogue (v1.17 §11) ;
  - `reminder` (Le rappel du soir) : `pushSupported()` faux, comme la carte Rappel.
- Groupe vide retiré.

## 3. Lecteur

- `#/aide/<slug>` : lecteur plein écran (`<dialog>` modal), toujours sombre. Titre, « Tuto N sur M » (parmi les tutoriels
  affichés), vidéo 9:16 aussi grande que l'écran le permet, résumé, « Précédent » et « Suivant » (« Terminer » au dernier).
- Ouverture depuis la liste : la lecture démarre (le toucher l'autorise, son compris). Lecture automatique refusée par
  le navigateur : commandes natives affichées, rien d'autre.
- Fermer (✕, Échap, retour) : revient à la liste à la même position. Précédent et Suivant remplacent l'entrée
  d'historique : un seul retour suffit. Lien direct (`#/aide/<slug>` ouvert sans la liste) : fermer remplace par
  `#/aide`.
- Fin de la vidéo : « Suivant » (ou « Terminer ») devient le bouton principal.
- Slug inconnu ou tutoriel masqué : remplacé par `#/aide`.
- Vidéo en échec : « Vidéo indisponible. », hors ligne « Les tutoriels se regardent en ligne : vérifiez votre
  connexion. », bouton « Réessayer ».
- Accessibilité : pas de piste de sous-titres (aucune parole, texte incrusté) ; le résumé est lié par
  `aria-describedby`.

## 4. Sécurité et en-têtes

- CSP : `media-src 'self' blob:` (avant : `blob:`). Aucune autre origine autorisée.
- `_headers` (Cloudflare Pages) : `<base>tutos/*` en `Cache-Control: public, max-age=31536000, immutable`. Le chemin
  contient le tag de la release : un nouveau rendu change d'URL.
- Précache du service worker inchangé (`mp4` et `jpg` absents des motifs).

## 5. Release et build

- `tutos/publish.mjs <tag>` : affiche de chaque vidéo (`<slug>.jpg`, 540 × 960, carte de titre à 1,5 s), puis
  `tutos/release.json` (tag, dépôt, nom, taille, SHA-256 et durée de chaque fichier). `--upload` crée la release et
  envoie les fichiers (`gh` avec le droit de créer une release).
- Release immuable : un fichier déjà publié avec une autre empreinte arrête l'envoi. Nouveau rendu : nouveau tag, puis
  `TUTORIALS_TAG` dans `src/ui/tutorials.ts` et `tutos/release.json`.
- `npm run fetch:tutorials` (`scripts/fetch-tutorials.ts`) : télécharge les fichiers listés vers
  `public/tutos/<tag>/`, vérifie chaque SHA-256, retire les autres versions. Fichier déjà présent et intact : ignoré.
  Lancé par la CI avant `npm run build` ; un fichier absent ou altéré fait échouer le build.
- `public/tutos/` est ignoré par git. En local, sans ce script, l'écran Aide affiche « Vidéo indisponible ».

## 6. Tests

- `tests/tutorials.test.ts` : slugs uniques et produits par un scénario de `tutos/scenarios/`, `release.json` (même tag,
  une vidéo et une affiche par tutoriel, rien de plus, empreintes bien formées), durées affichées égales à celles des
  vidéos, masquage par fonctionnalité, chemins des fichiers, durée affichée.
- `tests/headers.test.ts` : `media-src 'self' blob:`, cache long de `tutos/*`.

## 7. Limites

- Pas de lecture hors ligne.
- Les vidéos tutoient (« Ta cible du jour ») ; l'app et l'écran Aide vouvoient.
- Le tutoriel 10 montre le bandeau « Brouillon restauré » après un import (défaut de l'app, voir
  `ReelImport.svelte` : même route que la reprise d'un brouillon).
- Pas de lien contextuel depuis les autres écrans (ex. « ? » sur l'écran Jour) : l'Aide se trouve dans les Réglages.
