# SPEC v1.22 : lignes libres d'une recette à quantités saisies

Suite de [SPEC-v1.21.md](SPEC-v1.21.md), modifie [SPEC-v1.16.md](SPEC-v1.16.md) §1, §4 et §5. Dexie inchangé (version
5). Champ optionnel ajouté à `RecipeEntry` (§2). Format du client 5, serveur : migration 15 (§6).

Besoin : « j'ai moins d'avocat (130 g), je garde mes 1 500 kcal ». En v1.16, changer les kcal d'une entrée à quantités
saisies relance le calcul automatique : l'avocat revient à sa quantité de recette.

## 1. Décisions actées

- Une quantité saisie fige sa ligne. Les autres lignes principales restent libres.
- Saisie d'une quantité : inchangée (v1.16 §1). Les autres lignes ne bougent pas, les kcal suivent, arrondies à 50 kcal.
- Nouvelles kcal (− / +, saisie des kcal, « Compléter avec le reste ») : les lignes figées ne bougent pas, les lignes
  libres prennent toutes le même facteur pour que l'entrée fasse exactement ces kcal. Pas de cible de macros (v1.16).
- Kcal demandées sous les kcal des lignes figées et de la partie fixe : refus, minimum indiqué.
- « Recalculer » : retour au calcul automatique, toutes les lignes redeviennent calculées (v1.16 §4 inchangé).
- Remplacement d'une ligne interchangeable : la ligne remplacée devient libre (sa quantité est déduite, pas saisie).
- Entrées v1.16 (toutes les lignes figées) : inchangées. Nouvelles kcal : retour au calcul automatique, comme avant.

## 2. Modèle de données

```ts
type RecipeEntry = {
  /* v1.16 */
  /** Indices croissants des lignes principales libres, avec `quantities` seulement. Absent : toutes figées. */
  free?: number[];
};
```

- Sous-ensemble strict des lignes de `quantities` : au moins une ligne saisie. Omis quand vide.
- Les quantités des lignes libres sont stockées comme celles des lignes figées (unité de la ligne) : elles sont la base
  du facteur commun et gardent les proportions affichées (remplacement, solveur de macros compris).
- Non enregistré dans les modèles (comme `quantities`).

## 3. Calcul et saisie

- `resolveEntry` : inchangé. Les lignes prennent `quantities` telles quelles ; `blocks` reste l'arrondi à 50 kcal des
  kcal réelles. `MainLine.locked` : ligne saisie (entrée à quantités saisies, indice absent de `free`). `free` invalide
  (`validFree`) : ignoré, toutes les lignes figées.
- Ligne figée affichée telle que saisie, sans arrondi au pas (correction de v1.16 : 127 g s'affichait 125 g, écart
  « − 7 kcal ») : `rounded = exact` (au millionième, résidus de conversion des cuillères retirés), `delta_kcal = 0`, pas
  d'« arrondi fort ». Les lignes libres restent arrondies au pas de leur unité.
- `withQuantity` : quantités de départ inchangées (v1.16 §3). Lignes libres : à la première saisie, toutes les lignes
  sauf la ligne saisie ; ensuite, les lignes libres de l'entrée moins la ligne saisie. Entrée v1.16 : aucune.
- `withSwap` (entrée à quantités saisies) : quantité de la ligne remplacée inchangée (v1.16 §4), la ligne rejoint les
  lignes libres. Plus aucune ligne figée : quantités retirées, calcul automatique, kcal gardées.
- `withCooking` : lignes libres gardées, kcal recalculées (v1.16 §4).

## 4. Nouvelles kcal (`withBlocks(version, entrée, blocs)`)

- Sans quantités saisies (ou liste invalide) : blocs remplacés, calcul automatique (v1.16).
- Avec des lignes libres dont les kcal sont > 0 :
  - `figées` = kcal de la partie fixe + kcal des lignes figées ; `libres` = kcal des lignes libres ;
  - `reste = blocs × 100 − figées` ; `reste ≤ 0` : refus « Les quantités saisies[, cuisson comprise,] font déjà N kcal :
    au moins M kcal, ou « Recalculer ». » (M : multiple de 50 suivant N) ;
  - sinon chaque ligne libre est multipliée par `reste / libres` : kcal réelles = blocs × 100, écart nul (hors arrondis
    d'affichage).
- Sans ligne libre (entrée v1.16), ou lignes libres sans kcal : retour au calcul automatique (v1.16 §4).
- Résultat `EntryEdit` (`{ ok, entry }` ou `{ ok: false, error }`) ; l'écran affiche le refus, l'entrée ne change pas.

Exemple (pour 100 g : thon 116 kcal, riz 350 kcal, avocat 160 kcal). Entrée de 700 kcal : 97 g, 145 g, 49 g. Avocat
saisi à 40 g : 684 kcal réelles, 700 kcal comptées. Passage à 800 kcal : avocat 40 g (64 kcal), thon et riz
× 736 / 620 = 1,187 (115,1 g et 172,1 g, affichés 115 g et 170 g), 800 kcal réelles.

## 5. Interface

- « Pour cette portion » : étiquette « saisi » sur une ligne figée (aussi dans la Feuille du jour).
- Sans quantités saisies : « Touche une quantité pour la modifier : les autres ne bougent pas, les kcal suivent. Elle
  reste ensuite fixe quand tu changes les kcal. »
- Avec : sous « Quantités saisies … » et « Recalculer », « Changer les kcal ne touche pas aux quantités saisies : les
  autres suivent. », ou, toutes les lignes figées, « Toutes les quantités sont saisies : changer les kcal les recalcule
  toutes. ».
- Feuille de saisie : « … Si tu changes ensuite les kcal, cette quantité reste fixe : seuls les ingrédients non saisis
  s'ajustent. »
- Cible de macros réglée ou « Auto » : quantités et lignes libres retirées (v1.16 §4).
- Validation à l'écriture (`dexieRepos`) et à la réception (`entities.ts`) : `validateFreeLines`.

## 6. Serveur et compatibilité

- Une app v1.16 à v1.21 copie les entrées champ par champ (`plainRecipeEntry`) : elle retirerait `free` d'une journée
  qu'elle réenregistre, et toutes les lignes deviendraient figées. Lecture non bloquée : elle affiche les mêmes
  quantités (le calcul ne lit pas `free`).
- Migration 15 (`20261219000000_entry_free_lines.sql`) : `min_client_format()` renvoie `5`. Client : `CLIENT_FORMAT =
  5`. Une app v1.21 reçoit `RPE18` à l'envoi.
- Une app v1.22 (format 5) est acceptée par la migration 9 : ordre indifférent ; tant que la migration 15 n'est pas
  appliquée, une app v1.21 peut encore retirer des lignes libres.
- Test SQL de v1.16 : vérifie désormais un format minimal « au moins » 4 et envoie au format courant.

## 7. Tests

- Vitest (`tests/v122.test.ts`) : saisie (lignes libres créées, réduites, entrée v1.16, affichage sans arrondi d'une
  ligne figée, cuillères), nouvelles kcal (lignes figées
  inchangées, facteur commun, kcal exactes, allers-retours, cuisson, refus et minimum, entrée v1.16, lignes libres sans
  kcal), remplacement (ligne libre, entrée v1.16, seule ligne saisie remplacée, cas de l'avocat), cuisson, « Recalculer »,
  fusion, version, normalisation, modèle, validation à l'écriture et à la réception, `CLIENT_FORMAT`.
- `tests/v116.test.ts` : nouvelles kcal testées sur une entrée v1.16 (toutes figées).
- SQL (`entry_free_lines.test.sql`) : `min_client_format() = 5`, format 4 refusé sans écriture, journée avec lignes
  libres acceptée telle quelle, droits inchangés.

## 8. Limites

- Une ligne libre ne revient pas aux proportions de la recette : seul « Recalculer » le fait (toutes les lignes).
- Pas de libération d'une seule ligne saisie : « Recalculer », puis nouvelle saisie des lignes à figer.
- Entrées v1.16 existantes : toutes figées ; « Recalculer » puis nouvelle saisie pour profiter des lignes libres.
