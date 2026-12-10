# SPEC v1.14 : aliments seuls dans la journée

Suite de [SPEC-v1.13.md](SPEC-v1.13.md). Serveur : inchangé (les journées et modèles sont stockés en JSON). Dexie :
inchangé (version 4). Nouvelle forme d'entrée dans `Day.entries` et `Template.entries` (§1).

Besoin : compléter une journée (« il me manque 300 kcal ») avec un aliment, sans créer une recette à un ingrédient.

## 1. Données

- `DayEntry = RecipeEntry | FoodEntry` :
  - `RecipeEntry` : forme v1.13 inchangée (`recipe_version_id`, `blocks`, `macros?`, `meal?`) ;
  - `FoodEntry` : `{ food: FoodLine, meal? }`, `FoodLine = { food_id, food_snapshot, quantity, unit }` (même forme qu'une
    ligne de recette, sans rôle). L'instantané fige les valeurs de l'aliment, comme une version de recette.
- `TemplateEntry = TemplateRecipeEntry | FoodEntry`. Un modèle enregistre l'aliment avec son instantané (kcal affichées
  sans lecture des aliments).
- Pas de blocs pour un aliment seul : la quantité saisie fait foi.
- Validation à la réception (`entities.ts`) : `food` présent, instantané complet, unité connue, `u` avec poids unitaire,
  quantité > 0, aucun champ de recette (`recipe_version_id`, `recipe_id`, `blocks`, `macros`) ; moment connu.
- Validation à l'écriture (`dexieRepos.ts`, `validateFoodLine`) : aliment avec kcal, unité utilisable, quantité au pas de
  son unité (§2). Copie simple de l'entrée (proxys Svelte).
- Identité d'une entrée aliment : (aliment, moment), comme (recette, moment) depuis v1.11.

## 2. Calculs (`calc.ts`, `dayEntries.ts`)

- Pas de saisie : 1 g, 1 ml, ½ cuillère, pas de l'aliment en unités (½ banane, 1 œuf), 1 pincée. La saisie est ramenée au
  pas (« Arrondi à 33 g. »), au moins un pas.
- Portion : la quantité saisie est celle qu'on pèse, sans arrondi d'affichage ni écart d'arrondi. Cuillères affichées en
  c. à café (règle v1.1).
- kcal d'un aliment seul : kcal exactes arrondies à la kcal. Le total du jour reste entier : `done`, la progression
  (`computeProgress`, marge de réussite) et les succès comparent des entiers. Macros exactes.
- `DayItem = RecipeItem | FoodItem` : `daySummary`, `aggregate`, liste de courses, feuille du foyer et succès (protéines,
  variété) prennent les deux. Un aliment seul n'est pas une recette : il ne compte pas dans « recettes les plus utilisées ».
- Fusion de deux entrées du même aliment au même moment : même unité, quantités additionnées ; sinon conversion en
  grammes (au gramme), instantané de l'entrée existante conservé.

## 3. Écran Jour

- Bouton « Ajouter au menu » (au lieu de « Ajouter une recette »), feuille à deux onglets : 📖 Recettes (contenu v1.13
  inchangé) et 🥕 Aliments.
- Onglet Aliments : recherche commune (`FoodPicker` : mes aliments, base commune, génériques, Ciqual), scanner,
  « Créer un aliment personnalisé » (retour au Jour, quantité demandée tout de suite, paramètre `ajout`), rappel du reste,
  « Récents » : 6 aliments seuls au plus des 30 dernières journées, non archivés, kcal déjà au menu signalées.
- Feuille de quantité (`FoodAmountForm`) : quantité, unité (`availableUnits`, unité par défaut de la recette :
  `defaultUnit`), kcal et macros en direct, équivalent en grammes hors g, « Compléter le reste → N » (quantité qui apporte
  le reste du jour, au pas de l'unité ; masqué si le reste n'est pas positif), moment (« Sans moment » par défaut).
  Aliment sans kcal : ajout bloqué, lien « Compléter l'aliment ».
- Ajout au même moment qu'une entrée du même aliment : fusion (§2), un seul élément au menu.
- Au menu : pastille 🥕, quantité, macros, kcal. Détail : même formulaire (« Enregistrer », le reste disponible inclut
  les kcal de l'entrée), « Voir l'aliment », « Retirer du menu ». Changer le moment vers un moment où l'aliment existe
  déjà fusionne les deux entrées. Journée validée : lecture seule.
- Aliment modifié depuis l'ajout (instantané différent des valeurs actuelles, ordre des clés ignoré) : repère « aliment
  modifié » et bouton « L'aliment a changé : utiliser ses valeurs actuelles » (quantité gardée). Pas de bascule silencieuse.
- « Comme hier » et application d'un modèle : valeurs actuelles de l'aliment ; aliment supprimé ignoré (et compté dans le
  message du modèle, comme une recette supprimée). « Enregistrer comme modèle » garde les aliments.

## 4. Feuille, courses, foyer, modèles

- Feuille du jour : une carte par aliment seul (quantité à peser), compté dans « Total par aliment ».
- Feuille du foyer : un aliment au même moment regroupe les parts de chacun (`SharedRef` : recette ou aliment).
- Liste de courses : les aliments seuls s'additionnent aux mêmes aliments des recettes.
- Modèles : « 2 recettes · 1 aliment » ; kcal depuis l'instantané enregistré.

## 5. Compatibilité

- Une app v1.13 rejette à la réception (validation stricte de `recipe_version_id` et `blocks`) une journée ou un modèle
  contenant un aliment seul : la ligne est ignorée sur cet appareil, rien n'est corrompu. Si cet appareil modifie ensuite
  sa propre copie antérieure de la même journée, il l'envoie et la dernière écriture gagne (règle v1.5) : l'aliment seul
  est perdu. Limite assumée : l'app se met à jour au prochain lancement (service worker).
- Feuille du foyer et courses d'un membre en v1.13 : journées concernées comptées « reçues invalides ».
- Aucune migration serveur : `household_shared_days` projette `entries` tel quel.

## 6. Tests

`tests/v114.test.ts` : portion et kcal d'un aliment seul, journée mixte, pas de saisie, « Compléter le reste »,
validation (écriture et réception), fusion, aliment modifié, progression, liste de courses, feuille du foyer, succès,
modèles, écriture Dexie (proxys, refus, JSON de l'instantané).
