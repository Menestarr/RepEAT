# SPEC v1.13 : refonte visuelle

Suite de [SPEC-v1.12.md](SPEC-v1.12.md). Serveur : inchangé. Dexie : inchangé. Données : inchangées. Interface seulement.

## 1. Couleurs, police, apparence

- Palette chocolat conservée, plus contrastée : fond `#fbf6f0`, texte `#2a1a12`. Mode sombre décliné (`app.css`).
- Couleur au choix, caramel par défaut (`#a0511a`) : caramel, cacao, framboise, pistache, myrtille. v1.13.1 : chaque couleur
  est une palette complète (fond, surfaces, texte, texte secondaire, bordures, accent, ombres), en clair et en sombre, pas
  seulement l'accent. Contrastes >= 4,5:1 (WCAG AA) pour les dix variantes : texte et texte secondaire sur fond et surfaces,
  accent sur fond, surfaces et `--accent-soft`, texte sur l'accent (`tests/palette.test.ts`).
- Thème : Auto (système), Clair, Sombre. Réglages, carte « Apparence ».
- Préférences de l'appareil, non synchronisées : `localStorage` (`repeat.appearance`), lecture tolérante (valeur inconnue :
  valeur par défaut ; stockage inaccessible : valeurs par défaut, sans erreur). Appliquées sur `<html>` (`data-theme`,
  `data-accent`) dans `main.ts`, avant le montage de l'app (`src/ui/appearance.ts`).
- `meta theme-color` : une par schéma (`media`), couleur du fond de la palette choisie (`THEME_COLOR`) ; thème forcé : les
  deux prennent sa couleur.
- Police unique : Nunito, titres et grands chiffres en graisse 850 à 900. Fraunces retirée (dépendance et précache).
- Macros : protéines `#c2452d`, glucides `#e0a526`, lipides `#4e8a3e` (variantes sombres dans `app.css`).
- Boutons : un seul bouton plein (`.primary`) par écran ; les autres sont tonaux (fond `--surface-2`, sans bordure) ;
  `.tonal` : fond `--accent-soft`, texte accent (ex. « ✓ Valider »).

## 2. Emojis

- Un emoji par macro, partout : 🥩 protéines, 🍚 glucides, 🥑 lipides (`MACROS`, `src/ui/categoryStyle.ts`) : en-tête du jour,
  entrées du menu, suggestions, détail, feuille du jour, recette, phases. Emojis décoratifs (`aria-hidden`), noms des macros
  lus par les lecteurs d'écran (`Macros.svelte`).
- Phase : emoji déduit du nom (texte libre, sans accents ni casse, mot en tête) : 🔥 sèche, 💪 prise de masse, ⚖️ maintien,
  🎯 sinon (`phaseEmoji`).
- Recettes : pastille d'emoji teintée par catégorie (`CATEGORY_TINT`). Titres des cartes de Réglages et des catégories du
  catalogue précédés d'un emoji.
- Barre de navigation : icônes au trait conservées (rendu identique partout, onglet actif coloré).

## 3. Moins de texte

- Bouton ⓘ (`InfoTip.svelte`) : l'explication s'ouvre dans une feuille. Remplace l'intro de la série (Progrès), l'intro et
  les aides des champs de Phases, l'aide de la liste de courses.
- Progrès : le formulaire d'objectif est retiré. Carte résumé de la phase active (emoji, nom, kcal, marge, macros, glucides
  calculés) avec « Modifier » (`/phases?modifier=<id>`) et « Gérer les phases ». Sans phase : « Créer ».
- Succès : grille de tuiles (emoji, titre, jauge si verrouillé), obtenus d'abord dans chaque groupe ; détail au toucher
  (description, date d'obtention ou progression). Point « nouveau » sur les tuiles des succès non vus.
- Jour : « Enregistrer comme modèle », « Liste de courses » et « Recommencer la journée » passent dans une feuille « Plus »
  (bouton ⋯ à côté de « Au menu »). « Recommencer » seulement si la journée existe.
- États vides : un grand emoji, une phrase, une action (Jour, Recettes, Aliments).

## 4. Écran Jour

- En-tête : anneau principal accent, vert à l'objectif atteint, orange au dépassement (au lieu de rouge).
- Trois mini-anneaux 🥩 🍚 🥑 remplacent la barre et la légende : avec une cible, rempli = valeur / cible et « valeur/cible g »,
  ✅ et vert à ± 5 g ; sans cible, rempli = part des kcal. Le reste (« encore N g ») est lu par les lecteurs d'écran.
- Au-dessus de la date : chip « 🔥 N » (série en cours, lien vers Progrès) si N > 0, et chip « ↩ Aujourd'hui » hors du jour
  courant (remplace le bouton « Revenir à aujourd'hui »).
- Bande de la semaine (lundi à dimanche de la date affichée) : pastille d'état par jour (réussie, 🃏 joker, manquée, en
  attente), jour affiché en accent, aujourd'hui cerclé. Un appui ouvre la journée.
- Glissement horizontal sur l'écran (hors feuilles) : vers la gauche, jour suivant ; vers la droite, jour précédent. Seuil
  70 px, geste surtout horizontal (|dy| <= 0,6 |dx|). Raccourci seulement : flèches et bande de semaine restent.

## 5. Confettis

- Après la validation d'une journée réussie ou un succès débloqué, et à l'ouverture de Progrès avec des succès non vus.
- Canvas temporaire (1,8 s), sans bibliothèque, `pointer-events: none`. Rien si `prefers-reduced-motion: reduce`.

## 6. v1.13.2 : blocs masqués

- Plus aucun affichage en blocs : en-tête du Jour (reste la mention « arrondis ± N kcal » si non nulle), champ kcal, détail
  d'une recette en lecture seule, messages de validation, Phases (« Soit N blocs par jour »), modèles (Réglages, en kcal),
  Fiche, Recettes, édition de recette (« Pour 100 kcal »), écran de connexion.
- Modèle inchangé : stockage en blocs, multiples de 0,5. La saisie reste arrondie à 50 kcal, avec le message
  « Arrondi à N kcal. » ; − / + au pas de 50 kcal.

## Suite

v1.14 : [SPEC-v1.14.md](SPEC-v1.14.md).
