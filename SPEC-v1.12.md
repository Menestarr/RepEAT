# SPEC v1.12 : repères du cycle lisibles, recettes adaptées à la phase

Suite de [SPEC-v1.11.md](SPEC-v1.11.md). Serveur, Dexie, données : inchangés. Contenu des repères (v1.9 §1) inchangé.

## 1. Feuille de phase (`CycleCard.svelte`)

- État hormonal : puces discrètes sous le titre.
- Chaque groupe : titre, précision à côté (« Digestion simplifiée. »), aliments en puces.
- Groupe de plus de 7 aliments : 6 puces, puis « +N » qui déplie le groupe (état gardé tant que l'écran reste ouvert).
- « À limiter » : puces d'avertissement.
- Antioxydants (toute phase) : section repliée par défaut.

## 2. Recettes adaptées à la phase (`src/domain/cycleMatch.ts`, pur, testé)

- Repères pris en compte : tous les groupes de la phase à la date affichée, « à limiter » et antioxydants exclus.
- **Correspondance** ingrédient ↔ repère : le nom de l'aliment commence par une forme du repère, mot à mot, au singulier,
  accents ignorés (`normalize`, `stem` de la recherche). Mot suivant « de », « d' », « du », « des » : autre aliment
  (« Pomme de terre », « Noix de coco », « Kéfir d'eau »), sauf forme qui l'inclut (« Noix de cajou »).
- **Formes** (`FORMS`) quand le libellé ne suffit pas : nom Ciqual inversé (« Courge, graine » pour « Graines de
  courge »), catégorie (« Légumineuses », « Poisson », « Agrumes », « Baies »), repère composé (« Riz basmati ou complet »),
  mot exigé (`+nature` pour « Yaourt nature »), mot exact (`=pates`, « Pâtes » ≠ « Pâté »). Boissons et plats (eau,
  tisanes, smoothie, soupe froide, salades colorées) : aucune forme.
- **Ingrédient principal** : au moins 5 % de la masse de la recette (`MAIN_SHARE`). Huile, ail, herbes et épices d'un plat
  ne le rendent pas adapté.
- **Classement** : nombre de repères distincts, puis part de la masse couverte, puis nom. Recettes archivées ou sans
  version exclues.

## 3. Feuille « Ajouter une recette » (`Day.svelte`)

- Suivi du cycle actif et phase connue à la date : section « {émoji} Pour ta phase · {phase} » après « Pour compléter »,
  5 recettes au plus, avec les repères trouvés (« Épinards · Œufs »). Masquée pendant une recherche.
- Émoji de la phase après le nom de chaque recette adaptée, dans « Pour compléter » et dans les catégories.
- Un appui ajoute la recette comme depuis les catégories (moment proposé, recette entière, v1.11 §1).

## 4. Limites

- Correspondance par nom : un aliment perso ou Open Food Facts nommé autrement (« Barilla n°5 ») n'est pas reconnu.
- Le « Pour compléter » (macros) n'est pas pondéré par la phase.
