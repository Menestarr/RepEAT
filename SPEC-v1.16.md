# SPEC v1.16 : quantités saisies d'une recette du jour

> Modifiée par [SPEC-v1.21.md](SPEC-v1.21.md) : lignes libres. Changer les kcal garde les quantités saisies et ajuste
> les autres lignes (§1, §4) ; une quantité saisie s'affiche sans arrondi au pas.

Suite de [SPEC-v1.15.md](SPEC-v1.15.md). Serveur : migration 9 (`20261213000000_entry_quantities.sql`, §6).
Champ optionnel ajouté à `RecipeEntry` (§2). Dexie inchangé. Les apps v1.15 ne peuvent plus envoyer de données (§6).

## 1. Décisions actées

- Dans une recette du jour, on peut saisir la quantité d'un ingrédient (« je n'ai que 125 g de riz »). Les autres
  ingrédients **ne bougent pas** : ce sont les kcal de l'entrée qui suivent, à la baisse comme à la hausse.
- La valeur saisie est gardée telle quelle. Le compteur reste en blocs de 50 kcal : les kcal comptées sont les kcal
  réelles arrondies à 50 kcal ; l'écart (25 kcal au plus) est affiché comme un écart d'arrondi.
- Toucher ensuite aux kcal de l'entrée (− / +, saisie, « = reste ») ou à sa cible de macros : retour au calcul
  automatique, quantités saisies abandonnées.

## 2. Modèle de données

```ts
type RecipeEntry = {
  /* v1.14 */
  /** Une quantité par ligne principale après remplacement, dans l'unité de cette ligne. */
  quantities?: number[];
};
```

- Présent : l'entrée est « à quantités saisies ». Absent : calcul v1.14 inchangé.
- Unité : celle de la ligne principale résolue (v1.14 §3.3 : `u` ou `g` pour un remplaçant, unité de la recette
  sinon). Cuillères : unité de la ligne (`cac` ou `cas`).
- Valeurs : nombres finis ≥ 0, pas toutes nulles. Une ligne à 0 est permise (« pas d'avocat »).
- Champ omis quand absent : journées existantes inchangées.
- Aliment seul (v1.15) : non concerné, sa quantité est déjà saisie.
- Non enregistré dans les modèles : un modèle suit la version courante de la recette, dont les lignes peuvent changer.

## 3. Calcul (`resolveEntry`, `withQuantity`)

- `resolveEntry` : si `quantities` compte une valeur valide par ligne principale (`validQuantities`), facteur de
  chaque ligne = quantité saisie / quantité de la ligne. Ni mise à la portion, ni cible de macros, ni avertissement
  de remplacement (§3.4 v1.14), ni référence « avec la recette d'origine ». Liste invalide (autre version, longueur) :
  ignorée, calcul automatique.
- Partie fixe (cuisson, assaisonnement) : inchangée, comptée dans les kcal réelles.
- `blocks` = `manualBlocks(kcal réelles)` = kcal arrondies à 50 kcal (`kcalToBlocks`), au moins 0,5 bloc.
- `Portion.manual`, `Portion.manual_gap_kcal` = kcal réelles − blocs × 100. `delta_kcal` l'inclut : il reste « kcal
  de ce qu'on pèse − kcal comptées ». Le compteur du jour reste blocs × 100, les macros du jour sont les réelles.
- `withQuantity(version, entrée, indice, quantité)` (`dayEntries.ts`, pur) :
  - quantités de départ : celles déjà saisies, sinon les quantités **affichées** (arrondies) de chaque ligne, dans
    l'unité de la ligne. Ce qui est figé est ce que l'utilisateur voyait et pèse ;
  - la ligne saisie prend la valeur donnée (unité affichée : cuillères en c. à café, converties) ;
  - refus : ligne inconnue, valeur négative ou non finie, unité d'une autre famille, toutes les quantités à 0
    (« retire plutôt la recette du menu »).

Exemple (pour 100 g : thon 116 kcal, riz 350 kcal, avocat 160 kcal). Recette : 100 g thon, 150 g riz, 50 g avocat.
Entrée de 700 kcal : 97 g, 145 g, 49 g. Riz saisi à 120 g : 97 g, 120 g, 49 g, 610,9 kcal réelles, 600 kcal comptées,
écart + 11 kcal.

## 4. Opérations sur une entrée à quantités saisies

- − / +, saisie des kcal, « = reste » (`withBlocks`) : quantités retirées, nouvelles kcal, calcul automatique.
- Cible de macros réglée ou « Auto » : quantités retirées. La cible enregistrée est gardée mais sans effet tant que
  les quantités sont saisies ; « Macros » propose les P et L réelles (`naturalTarget`).
- « Recalculer » (`withoutQuantities`) : quantités retirées, kcal et cible de macros gardées.
- Cuisson changée : quantités gardées, kcal recalculées avec la nouvelle partie fixe.
- Remplacement d'une ligne interchangeable : la ligne remplacée garde les grammes de la macro de son rôle (règle de
  la quantité de départ, v1.14 §3.3), arrondis au pas de son unité ; autres lignes inchangées ; kcal recalculées.
  Retour à l'aliment par défaut : même règle.
- Fusion de deux entrées (même identité) : blocs additionnés, quantités abandonnées.
- Nouvelle version appliquée : quantités retirées. « Comme hier » dans la même version : gardées.
- Journée validée : lecture seule, quantités non modifiables.

## 5. Interface

- Feuille de détail, « Pour cette portion » : chaque quantité d'une ligne principale est un bouton (souligné en
  pointillés). Il ouvre la feuille « {aliment} » : champ numérique (décimales à virgule), unité affichée, rappel
  « Les autres ingrédients ne bougent pas. Les kcal de la recette suivent, arrondies à 50 kcal. », bouton « Enregistrer ».
- Sans quantités saisies : aide « Touche une quantité pour la modifier : les autres ne bougent pas, les kcal
  suivent. ».
- Avec : « Quantités saisies : 611 kcal, comptées 600 kcal. » (la seconde partie si l'écart arrondi n'est pas nul)
  et bouton « Recalculer ».
- Liste « Au menu » : étiquette « quantités saisies » (à la place de « macros réglées »).
- Feuille du jour : « Quantités saisies : P · G · L » et « Écart avec les kcal comptées : ± N kcal ».
- Validation à l'écriture (`dexieRepos`) et à la réception (`entities.ts`) : `validateQuantities`.

## 6. Serveur et compatibilité

- Une app v1.15 copie les entrées champ par champ (`plainRecipeEntry`) : elle retirerait `quantities` d'une journée
  qu'elle réenregistre, sans le signaler.
- Migration 9 : `min_client_format()` renvoie `4` (`create or replace`, droits de la migration 7 conservés).
- Client : `CLIENT_FORMAT = 4`. Une app v1.15 reçoit `RPE18` à l'envoi (message de mise à jour, v1.14 §9.2).
- Lecture non bloquée : une app v1.15 affiche le calcul automatique aux kcal comptées, sans rien abîmer.
- Ordre de déploiement : une app v1.16 (format 4) est acceptée par la migration 8, l'ordre est donc indifférent. Tant
  que la migration 9 n'est pas appliquée, une app v1.15 peut encore effacer des quantités saisies : migration au plus
  tôt (appliquée à la fusion, workflow existant).
- Tests SQL de v1.14 et v1.15 : vérifient désormais un format minimal « au moins » 2 ou 3, et envoient au format
  courant.

## 7. Tests

- Vitest (`tests/v116.test.ts`) : saisie (exemple de §3, valeur gardée, deuxième saisie, refus, plancher à 50 kcal,
  cuillères, pièces), `resolveEntry` (liste invalide ignorée, cible sans effet, pas d'avertissement de remplacement),
  `daySummary`, liste de courses, opérations de §4, validation à l'écriture et à la réception, `CLIENT_FORMAT`.
- SQL (`entry_quantities.test.sql`) : `min_client_format() = 4`, format 3 refusé sans écriture, journée avec
  quantités acceptée telle quelle, droits inchangés.

## 8. Limites

- L'écart entre kcal réelles et comptées peut atteindre 25 kcal par entrée.
- Une entrée à quantités saisies ne suit plus les nouvelles kcal : les changer revient au calcul automatique.
- Après un remplacement, la quantité du remplaçant est arrondie au pas de son unité (125 g, pas 126 g).
