# SPEC v1.24 : cartes de recette dans le catalogue

Suite de [SPEC-v1.23.md](SPEC-v1.23.md), modifie l'écran Recettes (catalogue). Dexie inchangé (version 5). Format du
client inchangé (5). Serveur inchangé.

Besoin : la liste des recettes est trop neutre. Chaque recette devient une carte qui montre ce qu'elle contient et à
quelle fréquence elle est mangée.

## 1. Carte de recette

- En haut à gauche : pastille emoji de la catégorie, teintée par `CATEGORY_TINT` (comme l'écran Jour, v1.13).
- En haut à droite : fréquence (§2), « 🔁 6× · 30 j ». À 0 : pastille grise.
- Nom de la recette, badges « brouillon » et « à convertir » inchangés, puis kcal et macros (protéines,
  glucides, lipides) de la recette entière (lignes principales), sur une ligne qui passe à la ligne si besoin.
- Début de la recette : lignes principales dans l'ordre de la recette, « quantité nom » (`formatLine`, cuillères
  décomposées, unités au pluriel), séparées par « · », coupées à 2 lignes.
- Fond de carte : dégradé léger de la teinte de catégorie vers la surface.
- Toucher la carte : ouvre la recette (inchangé).
- « Lire plus » (bouton sous la carte, `aria-expanded`) : déplie la carte sur place. Toutes les lignes principales
  (« interchangeable » signalé), cuisson (🍳) et assaisonnement (🧂). « Réduire » replie.
  L'état déplié n'est pas conservé d'une visite à l'autre. Recette sans ligne : pas de bouton.

## 2. Fréquence

- `recipeUsage(journées, recipeOf, aujourd'hui)` (`src/domain/usage.ts`) : nombre d'entrées de chaque recette sur
  `USAGE_WINDOW_DAYS` = 30 jours glissants, aujourd'hui compris. Journées futures exclues.
- Une entrée compte une fois, quelle que soit sa portion. Deux moments de repas le même jour comptent deux fois.
- Toutes les versions de la recette comptent (`getVersions` sur les versions citées dans la fenêtre,
  `usageVersionIds`). Version introuvable ou aliment seul : ignorés.
- Journées brouillon et validées comptent toutes les deux.
- Lecteurs d'écran : « Mangée N fois ces 30 derniers jours » ou « Pas mangée ces 30 derniers jours ».

## 3. Refactorisation

- `formatLine(ligne)` (`amountFormat.ts`) remplace les deux copies locales (`CookingCard.lineText`,
  `RecipeEdit.extraText`).

## 4. Tests

`tests/v124.test.ts` : fenêtre (bornes, futur), versions multiples, versions introuvables, aliments seuls, versions à
charger, `formatLine`.
