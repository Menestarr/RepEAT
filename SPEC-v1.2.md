# SPEC v1.2 : aliments manquants, unités à la pièce, recherche, ajout au jour, mode macros

Complète [SPEC.md](SPEC.md) (v1) et [SPEC-v1.1.md](SPEC-v1.1.md). Seuls les points modifiés ou ajoutés sont décrits ici.

## 1. Décisions actées

| Sujet | Décision |
|---|---|
| Aliments absents de Ciqual | Table embarquée d'aliments génériques, valeurs d'étiquette type, signalées « indicatif ». |
| Whey | Deux entrées : nature, aromatisée. Pas d'entrée par parfum. |
| Unités à la pièce | Tortilla 40 g, pain de mie 25 g (complet 27 g) par tranche, yaourt 125 g par pot, petit-suisse 60 g. Pas de 1. |
| Recherche | Pluriels, synonymes, une faute de frappe tolérée à partir de 5 lettres. Même moteur partout. |
| Ajout d'une recette au jour | La recette entière, arrondie au demi-bloc. Le premier « + » ajoute aussi la recette entière. |
| Pas de saisie | Inchangé : multiples de 50 kcal. |
| Saut de défilement | Compensation manuelle : la ligne touchée reste à la même place. |
| Mode macros | Rôle P/G/L par ingrédient (auto, modifiable). Cible par recette du jour : kcal + P + L, glucides déduits. |
| Schéma d'export | 3. Migration 2 → 3 sans transformation. |
| Dexie | Pas de nouvelle version : aucun index ajouté, champs optionnels uniquement. |

## 2. Aliments génériques

- `src/generic/foods.ts` : liste figée, valeurs pour 100 g.

| Code | Nom | kcal | P | G | L | Unité |
|---|---|---|---|---|---|---|
| `skyr-nature` | Skyr nature, 0% MG | 63 | 11 | 4 | 0,2 | pot 150 g |
| `cottage-cheese` | Cottage cheese (fromage frais en grains) | 98 | 11 | 3,4 | 4,3 | |
| `chocolat-noir-85` | Chocolat noir 85 % de cacao, tablette | 580 | 12,5 | 19 | 46 | carré 10 g |
| `puree-amande` | Purée d'amande complète | 630 | 25 | 7 | 53 | |
| `whey-nature` | Whey (protéine de lactosérum en poudre), nature | 400 | 80 | 6 | 6 | dose 30 g |
| `whey-aromatisee` | Whey (protéine de lactosérum en poudre), aromatisée | 390 | 74 | 8 | 6,5 | dose 30 g |
| `pain-croustillant-seigle` | Pain croustillant suédois au seigle complet (type Wasa) | 340 | 9 | 62 | 1,5 | tranche 10 g |

- Ces valeurs ne viennent pas d'une source officielle. Ce sont des ordres de grandeur d'étiquette, **à vérifier sur le produit acheté** (l'écran Aliment le rappelle). Un test vérifie seulement leur cohérence avec Atwater (±15 %).
- Le lait d'avoine n'est pas dans la table : Ciqual le contient sous le nom « Boisson à l'avoine », trouvé par synonyme (§4).
- `Food.source` accepte `generic`, avec `generic_code`. Copie à la première utilisation (`foods.fromGeneric`), comme Ciqual : sans doublon par code, valeurs ensuite figées et modifiables. Les champs d'unité sont marqués `unit_indicative`.
- Sélecteur d'aliments : ordre mes aliments, génériques (badge « Indicatif »), Ciqual.

## 3. Unités à la pièce (Ciqual)

Ajout à `unitDefaults.ts`, mêmes règles qu'en v1.1 (valeurs indicatives à la copie, bouton « valeurs indicatives » pour un aliment déjà copié) :

| Sous-groupe | Début du nom | Poids | Libellé |
|---|---|---|---|
| 0302 | Tortilla souple | 40 g | tortilla |
| 0302 | Pain de mie (hors « complet ») | 25 g | tranche |
| 0302 | Pain de mie complet | 27 g | tranche |
| 0502 | Yaourt | 125 g | pot |
| 0502 | Fromage frais type petit suisse | 60 g | petit-suisse |

Exclus par construction : « Tortilla espagnole » (0410), « Sandwich pain de mie » (0103), « Lait fermenté ou yaourt à boire » (premier mot « lait »).

## 4. Recherche

Module unique `src/ciqual/search.ts`, utilisé par Ciqual, les génériques, mes aliments, le catalogue des recettes et la recherche de recettes du jour.

- **Pluriels** : réduction appliquée à l'index et à la requête : `-aux` → `-al`, `-s` (hors `-ss`) et `-x` retirés au-delà de 3 lettres. « courgettes » ↔ « courgette ».
- **Préfixe** : chaque mot de la requête doit être le début d'un mot du nom (v1).
- **Faute de frappe** : à partir de 5 lettres, une erreur (Damerau-Levenshtein ≤ 1) sur le début d'un mot. Score inférieur à une correspondance exacte.
- **Synonymes** : la requête est aussi cherchée sous des formes équivalentes (« lait d'avoine » → « boisson avoine », « blanc de poulet » → « poulet filet », « pdt » → « pomme de terre », « wasa », « whey »…). Une variante passe après la requête tapée.
- **Mots outils** (de, d', la, au…) ignorés dans la requête.
- **Classement** : premier mot, mot exact, forme tapée identique (« pates » place « Pâtes » avant « Pâté »), puis noms courts.
- Les listes affichées par groupe (recettes du jour, catalogue, mes aliments) gardent leur ordre : la recherche filtre sans reclasser.
- Coût mesuré : 1 à 10 ms par requête sur la table Ciqual complète (Node, poste de développement).

## 5. Ajout d'une recette au jour

- Valeur proposée dans le champ kcal d'une recette absente : kcal totales de la recette, arrondies au demi-bloc (530 → 550 kcal, 520 → 500), au moins 50 kcal.
- Le premier « + » sur une recette absente l'ajoute entière ; ensuite, pas de 50 kcal. « − » inchangé.
- Le modèle reste en blocs multiples de 0,5.

## 6. Défilement stable

> **Retiré en v1.3** ([SPEC-v1.3.md](SPEC-v1.3.md) §4) : la recherche est dans une feuille du bas, séparée de « Au menu ». Texte conservé pour l'historique.

Ajouter, retirer ou modifier une recette depuis la liste de recherche change la hauteur de « Au menu », placé au-dessus. La ligne touchée est mesurée avant l'écriture, puis le défilement est compensé après la mise à jour du DOM, avant l'affichage. L'ancrage natif (`overflow-anchor`) est désactivé sur l'écran Jour : Safari iOS ne l'applique pas, et deux mécanismes se cumuleraient sous Chrome.

## 7. Mode macros

### 7.1 Rôles

- `RecipeLine.role?: 'prot' | 'carb' | 'fat'`. Absent : rôle automatique = macro qui apporte le plus de kcal dans l'aliment (4/4/9). À égalité : P, L, G. Aliment sans macros : G.
- Écran Recette : sélecteur par ligne « Auto (P) / Protéines / Glucides / Lipides ». Changer un rôle crée une nouvelle version (lignes différentes). Le rôle est aussi gardé dans le brouillon.
- Le rôle n'est stocké que s'il est choisi : les versions existantes gardent le même JSON.

### 7.2 Cible

- `DayEntry.macros?: { prot: number; fat: number }` (grammes). Les kcal restent celles de l'entrée (blocs). Absent : proportions de la recette (v1.1).
- Écran Jour, recette au menu : ligne « P · G · L » de la portion ; bouton « Macros » si la recette a au moins deux rôles avec des kcal. Il active le mode avec les P et L de la recette à ses proportions, au gramme. Champs P et L, G affiché, bouton « Auto » pour revenir aux proportions.
- Changer les kcal (+/−, saisie, « = reste ») garde la cible P/L.
- Modèles et « Comme la veille » conservent la cible. Fusion de deux entrées d'une même recette : blocs additionnés ; cibles additionnées si les deux en ont, sinon retirées.

### 7.3 Calcul

Facteur par rôle `s_r ≥ 0` appliqué aux quantités saisies, sur les macros **réelles** de chaque groupe (le poulet apporte aussi des lipides, le riz des protéines) :

```
Σ s_r · kcal_r = kcal cible
Σ s_r · P_r    = P cible
Σ s_r · L_r    = L cible
```

- Moindres carrés non négatifs par énumération des sous-ensembles de rôles (≤ 7), écarts exprimés en kcal (P × 4, L × 9), contrainte kcal pondérée ×100. Puis recalage de tous les facteurs pour tenir les kcal exactement.
- Cible atteinte : P et L à 0,5 g près. Sinon, avertissement « Cible inatteignable à ces kcal : P x g, L y g » avec les valeurs obtenues.
- Un ingrédient sans kcal (sel, eau, épices) suit le facteur global, sinon il disparaîtrait.
- Une cible L à 0 retire les ingrédients du rôle L : comportement voulu.
- Les arrondis d'affichage (v1.1 §5) s'appliquent ensuite ligne par ligne, inchangés.
- Feuille du jour, historique et liste agrégée utilisent les mêmes facteurs.

## 8. Données et export

- Schéma d'export 3 : `Food.source = 'generic'`, `generic_code`, `RecipeLine.role`, `DayEntry.macros`, `TemplateEntry.macros`. Tous optionnels. Migration 2 → 3 sans transformation ; un fichier v3 est refusé par une app v1.1 (comportement prévu).
- Validation à l'import : rôle dans `prot | carb | fat`, macros numériques ≥ 0. Mêmes règles à l'écriture des journées et des modèles.

## 9. Tests

`tests/v12.test.ts` : pluriels et forme tapée, fautes de frappe, synonymes sur la vraie table Ciqual, génériques, unités à la pièce et exclusions, recette entière, rôles automatiques, solveur (cible atteignable, naturelle, inatteignable, L = 0, ingrédient sans kcal), portion, journée et liste agrégée avec cible, copie d'un générique, rôle et nouvelle version, validation des cibles, export schéma 3, migration 2 → 3.

Vérifié dans Chromium (Pixel 7) : ligne de recherche stable à 0,3 px près sur six ajouts successifs, ajout de la recette entière, mode macros (cible atteinte, inatteignable), feuille du jour, recherche d'aliments, sélecteur de rôle. **Non vérifié sur iPhone.**

## 10. Hors v1.2

- Cible de macros à l'échelle de la journée (répartie entre les recettes).
- Cible de glucides explicite (G est toujours déduit).
- Entrée de whey par parfum.

## 11. v1.2.1

- **Correctif** : « Échec de l'enregistrement (journée) : DataCloneError » en changeant les kcal d'une recette en mode macros. La cible `macros` restait un proxy d'état Svelte après la copie superficielle des entrées, et IndexedDB ne sait pas le cloner. Corrigé à deux niveaux : instantané (`$state.snapshot`) avant toute écriture dans l'écran Jour, et copie explicite des entrées de journée et de modèle dans le repository (objets simples, sans champ inconnu). Test de non-régression avec un `Proxy`.
- **Palette chocolat** : crème, cacao (`#6b3a1f`), caramel (`#e2a66b` en sombre et dans l'icône). Mode clair et sombre, contrastes texte et boutons ≥ 4,5:1 (WCAG AA). Icônes PNG régénérées, `theme_color` et `background_color` du manifeste mis à jour.
