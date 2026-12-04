# SPEC v1.4 : portions, modèles, confirmations

Suite de [SPEC-v1.3.md](SPEC-v1.3.md). Retours d'usage sur l'interface v1.3. Export : schéma 3 inchangé (un champ optionnel ajouté, §4).

## 1. Quantités dans le détail d'une recette du jour

- Section « Pour cette portion » dans la feuille de détail, entre les kcal et les macros : quantités à peser pour les kcal et la cible macros de l'entrée (même calcul que la Feuille du jour), mises à jour en direct.
- Affichage compact : aliment, quantité, équivalence en pièces ; sans écart d'arrondi en kcal ni pastille « arrondi fort » (visibles dans la Feuille du jour).

## 2. Suppression de l'onglet Historique

- Remplace [SPEC.md](SPEC.md) §8.6. L'onglet faisait doublon avec la navigation ‹ › de l'écran Jour, qui ouvre n'importe quel jour passé avec les versions de recettes enregistrées ce jour-là.
- Navigation : Jour, Recettes, Aliments, Réglages.
- Anciens liens : `#/historique/<date>` redirige vers `#/jour?date=<date>`, `#/historique` vers `#/jour` (remplacement d'entrée, Précédent ne boucle pas).
- Code mort retiré : écrans History et HistoryDay, `formatDateShortFr`, `versionNumber`.

## 3. Retour depuis « Voir la recette »

- « Voir la recette » remplace l'entrée courante par `/jour?date=…&detail=<recipe_version_id>`, puis ouvre `/recette/<id>?retour=<cette URL>`.
- Écran Recette : avec `retour`, le lien du haut devient « ‹ Retour » vers l'appelant ; sans, « ‹ Recettes » (inchangé).
- Écran Jour : `detail` rouvre la feuille de la recette, puis est retiré de l'URL. « ‹ Retour » et le Précédent du navigateur (geste iOS compris) ramènent à la portion consultée.

## 4. Modèles de journée

- Carte « Nouvelle journée » : trois boutons, Partir de zéro, Comme hier, Modèle (désactivé sans modèle). « Modèle » ouvre la feuille « Modèles » (liste complète : nom, nombre de recettes, kcal).
- Feuille « Ajouter une recette » : section « Modèles » en tête (masquée pendant une recherche), 3 modèles au plus, puis « Tous les modèles (N) » vers la feuille « Modèles ».
- Application : journée vide, la journée part du modèle ; journée commencée, les recettes s'ajoutent. Recette déjà au menu : kcal additionnées dans l'entrée existante, dont la version est conservée ; cibles de macros additionnées si les deux en ont, sinon proportions de la recette (même règle que la fusion existante). Recettes supprimées ignorées et signalées.
- Tri : utilisés le plus récemment d'abord (`last_used_at`, mis à jour à chaque application), puis jamais utilisés, par nom.
- Données : `Template.last_used_at` optionnel, validé à l'import ; schéma d'export 3 inchangé, anciens fichiers acceptés.
- « Recommencer la journée » : confirmation avant d'effacer (libellé unique, l'ancien « Recommencer (zéro, veille, modèle) » est retiré).

## 5. Confirmation des actions destructrices

- Fenêtre unique `ConfirmDialog` (feuille du bas, montée dans App) appelée par `confirmAction()` ; remplace `window.confirm`. Message d'avertissement ⚠️ sur fond orangé, boutons « Annuler » et action en rouge. ✕, Échap et appui sur le fond valent Annuler.
- Actions confirmées : Recommencer la journée (bouton en rouge avec ⚠️), Retirer du menu (bouton, « − » jusqu'à 0, saisie de 0 kcal), retirer un ingrédient d'une recette, abandonner un brouillon de recette, supprimer un modèle, supprimer une phase (remplace la confirmation en ligne Confirmer / Non).
- Recettes et aliments ne se suppriment pas : seul l'archivage existe, réversible, sans confirmation.

## Suite

v1.5 : [SPEC-v1.5.md](SPEC-v1.5.md).
