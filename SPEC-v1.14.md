# SPEC v1.14 : ajuster une recette du jour par les quantités

Suite de [SPEC-v1.13.md](SPEC-v1.13.md). Serveur : inchangé. Dexie : inchangé. Modèle : inchangé (blocs multiples de 0,5,
cible P/L optionnelle).

## 1. Calcul (`src/domain/amountEdit.ts`)

Sens inverse du mode macros (SPEC v1.2 §7) : on saisit la quantité d'un aliment, on obtient kcal, protéines et lipides.

- La saisie fixe le facteur du rôle de la ligne (`roleOf`) : les aliments d'un même rôle varient ensemble (« varie avec … »
  affiché sous la ligne). Les facteurs des autres rôles sont ceux de l'entrée (solution du mode macros, ou facteur global).
- Lignes réglables : aliment avec des kcal. Sel, eau, épices suivent le facteur global (inchangé), non saisissables.
- Les rôles saisis restent fixés d'une saisie de quantité à l'autre (`pinned`). Une saisie de kcal ou de P/L les libère.
- kcal brutes = somme des rôles ; arrondies à 50 kcal (`kcalToBlocks`, au moins 50). L'écart (25 kcal au plus) est absorbé :
  - par les rôles non saisis, au prorata de leurs kcal, si leur variation reste <= 50 % (`MAX_FREE_CHANGE`) ;
  - sinon (aucun rôle libre, ou trop peu de kcal libres) par tous les rôles, au prorata.
- Cible enregistrée : P et L des quantités obtenues, au centième de gramme (le solveur retrouve les quantités à moins de
  0,1 g). Recette à un seul rôle réglable : pas de cible, les kcal suffisent.
- 0 est accepté (l'aliment disparaît). Refus si l'entrée n'a plus de kcal.

## 2. Écran Jour, feuille de détail

- Bouton « ⚖️ Ajuster les quantités » sous « Pour cette portion » (journée non validée, au moins une ligne réglable).
- Mode ajustement, brouillon local : kcal (− / + / saisie, arrondi à 50), quantité de chaque aliment (au gramme pour g et
  ml, au dixième pour les unités et les c. à café, pas l'arrondi de pesée à 5 g), P et L (mode macros). Chaque saisie
  met les autres valeurs à jour. Message si les kcal saisies sont arrondies (« 408 kcal arrondies à 400 : les autres
  quantités compensent. »).
- « Appliquer » enregistre kcal et cible en une écriture ; « Annuler » ou la fermeture de la feuille abandonnent le brouillon.
- Échap dans un champ de quantité annule la saisie sans fermer la feuille.

## 3. Tests

`tests/v114.test.ts` : lignes réglables et liées, riz réduit avec thon et avocat gardés (riz tenu, arrondi absorbé par les
rôles libres), kcal brutes, saisies successives, tous les rôles saisis, kcal libres insuffisantes, un seul rôle, refus,
0 g, précision de la cible.

Vérifié dans Chromium (Pixel 7) : poké thon avocat 500 kcal, riz 171 → 100 g : 400 kcal, thon 133 g, P 37, L 13 ; puis
P = 45 met les quantités à jour ; « Appliquer » enregistre `blocks` et `macros`. **Non vérifié sur iPhone.**

## 4. Limites

- Deux aliments d'un même rôle ne se règlent pas séparément (facteur par rôle). Changer le rôle d'un aliment dans la recette
  (écran Recette) les sépare.
- Les kcal restent des multiples de 50 : une quantité saisie peut bouger légèrement si tous les rôles ont été saisis.
