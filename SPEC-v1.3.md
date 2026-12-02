# SPEC v1.3 : interface grand public

Retour utilisateur : interface « trop tech ». Référence : applis de suivi nutritionnel grand public (anneau de progression, chiffre héros en kcal, liste de repas en cartes, actions dans des feuilles du bas). Le modèle de données ne change pas (export schéma 3).

## 1. Principes

- Les kcal sont l'unité principale affichée ; les blocs restent visibles en petit (modèle inchangé : multiples de 0,5 bloc).
- L'écran Jour montre ce qui est mangé, pas les réglages. Les réglages d'une recette passent dans une feuille dédiée.
- Une action principale par écran (« Ajouter une recette »).

## 2. En-tête de la journée (`DayHero`)

- Anneau : kcal restantes au centre ; « +N kcal en trop » en rouge si dépassement ; « Pile, objectif atteint » en vert.
- À droite : kcal mangées / cible, blocs et écart d'arrondi en petit, barre P/G/L proportionnelle aux kcal de chaque macro, grammes par macro, phase en pastille.

## 3. Feuilles du bas (`BottomSheet`)

- `<dialog>` modal : focus piégé, Échap et bouton retour natifs, fermeture par ✕ ou appui sur le fond.
- « Ajouter une recette » : recherche + catalogue groupé par catégorie ; « + » ajoute la recette entière (SPEC v1.2 §5) et laisse la feuille ouverte pour enchaîner ; une recette déjà au menu ouvre son détail.
- Détail d'une recette du jour : champ kcal en grand avec − / +, blocs en petit, « Compléter avec le reste », macros (SPEC v1.2 §7), « Voir la recette », « Retirer du menu ».

## 4. Liste « Au menu »

Lignes en lecture seule : pictogramme de catégorie, nom, grammes P/G/L, kcal. Appui sur la ligne : feuille de détail. La compensation de défilement (SPEC v1.2 §6) est retirée : la liste de recherche n'est plus sur le même écran que « Au menu ».

## 5. Style

- Polices auto-hébergées (fontsource, sous-ensemble latin, précachées pour le hors-ligne) : Fraunces pour les titres et chiffres héros, Nunito pour le texte.
- Couleurs macros dédiées (`--c-prot`, `--c-carb`, `--c-fat`), ombres douces, rayons 18 px / 12 px, palette chocolat (v1.2.1) conservée, clair et sombre.
- Barre de navigation à icônes au trait (`Icon`), onglet actif en pastille.
- Notifications : une seule info à la fois, la plus récente remplace les précédentes ; les erreurs s'empilent.

## 6. Hors v1.3

- Moments de repas (petit-déjeuner, déjeuner, dîner, collation) : nécessite un champ par entrée du jour, donc un schéma d'export 4 et une migration.

## 7. v1.3.1

- `touch-action: manipulation` sur la racine : Safari iOS zoomait au double appui (− / + ou « + » répétés) et l'app installée gardait ce zoom à la réouverture. Le zoom par pincement reste disponible.

## 8. v1.3.2

- « Au menu » débordait à droite avec un nom long : la grille n'avait pas de colonne bornée et s'élargissait au nom (une ligne, sans retour). Colonne `minmax(0, 1fr)`, nom sur 2 lignes au plus, kcal jamais compressées.

## 9. v1.3.3 : logo

- R (Fraunces 800, converti en tracé : pas de police requise) au centre d'un anneau de progression caramel aux 3/4, sur fond chocolat. Reprend l'anneau de l'écran Jour.
- `icon.svg` (favicon), `icon-192.png`, `icon-512.png` (aussi `maskable` : l'anneau, rayon extérieur 38,5 %, tient dans la zone sûre de 40 %), `apple-touch-icon.png`.
- iOS fige l'icône à l'ajout sur l'écran d'accueil : la nouvelle n'apparaît qu'après suppression et nouvel ajout, ce qui efface les données de l'app. Export complet avant, import après.

## 10. Quantités dans le détail d'une recette du jour

- Section « Pour cette portion » dans la feuille de détail, entre les kcal et les macros : quantités à peser pour les kcal et la cible macros de l'entrée (même calcul que la Feuille du jour), mises à jour en direct.
- Affichage compact : aliment, quantité, équivalence en pièces ; sans écart d'arrondi en kcal ni pastille « arrondi fort » (visibles dans la Feuille du jour).

## 11. Suppression de l'onglet Historique

- Remplace SPEC §8.6. L'onglet faisait doublon avec la navigation ‹ › de l'écran Jour, qui ouvre n'importe quel jour passé avec les versions de recettes enregistrées ce jour-là.
- Navigation : Jour, Recettes, Aliments, Réglages.
- Anciens liens : `#/historique/<date>` redirige vers `#/jour?date=<date>`, `#/historique` vers `#/jour` (remplacement d'entrée, Précédent ne boucle pas).
- Code mort retiré : écrans History et HistoryDay, `formatDateShortFr`, `versionNumber`.

## 12. Retour depuis « Voir la recette »

- « Voir la recette » remplace l'entrée courante par `/jour?date=…&detail=<recipe_version_id>`, puis ouvre `/recette/<id>?retour=<cette URL>`.
- Écran Recette : avec `retour`, le lien du haut devient « ‹ Retour » vers l'appelant ; sans, « ‹ Recettes » (inchangé).
- Écran Jour : `detail` rouvre la feuille de la recette, puis est retiré de l'URL. « ‹ Retour » et le Précédent du navigateur (geste iOS compris) ramènent à la portion consultée.

## 13. Modèles de journée

- Carte « Nouvelle journée » : trois boutons, Partir de zéro, Comme hier, Modèle (désactivé sans modèle). « Modèle » ouvre la feuille « Modèles » (liste complète : nom, nombre de recettes, kcal).
- Feuille « Ajouter une recette » : section « Modèles » en tête (masquée pendant une recherche), 3 modèles au plus, puis « Tous les modèles (N) » vers la feuille « Modèles ».
- Application : journée vide, la journée part du modèle ; journée commencée, les recettes s'ajoutent. Recette déjà au menu : kcal additionnées dans l'entrée existante, dont la version est conservée ; cibles de macros additionnées si les deux en ont, sinon proportions de la recette (même règle que la fusion existante). Recettes supprimées ignorées et signalées.
- Tri : utilisés le plus récemment d'abord (`last_used_at`, mis à jour à chaque application), puis jamais utilisés, par nom.
- Données : `Template.last_used_at` optionnel, validé à l'import ; schéma d'export 3 inchangé, anciens fichiers acceptés.
- « Recommencer la journée » : confirmation avant d'effacer (libellé unique, l'ancien « Recommencer (zéro, veille, modèle) » est retiré).

## 14. Confirmation des actions destructrices

- Fenêtre unique `ConfirmDialog` (feuille du bas, montée dans App) appelée par `confirmAction()` ; remplace `window.confirm`. Message d'avertissement ⚠️ sur fond orangé, boutons « Annuler » et action en rouge. ✕, Échap et appui sur le fond valent Annuler.
- Actions confirmées : Recommencer la journée (bouton en rouge avec ⚠️), Retirer du menu (bouton, « − » jusqu'à 0, saisie de 0 kcal), retirer un ingrédient d'une recette, abandonner un brouillon de recette, supprimer un modèle, supprimer une phase (remplace la confirmation en ligne Confirmer / Non).
- Recettes et aliments ne se suppriment pas : seul l'archivage existe, réversible, sans confirmation.
