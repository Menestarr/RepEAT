# SPEC v1.14 : recettes modulables, cuisson et assaisonnement

Suite de [SPEC-v1.13.md](SPEC-v1.13.md). Serveur : migration 7 (`20261211000000_cooking.sql`, §9). Dexie : version 5 (§9).
Deux entités de catalogue ajoutées (`foodGroups`, `cookingModes`). Champs optionnels ajoutés à `RecipeLine`,
`RecipeVersion`, `DayEntry`, `TemplateEntry`, `RecipeDraft` et `DraftLine` (§2).

> **À trancher avant implémentation** : règle de calcul d'un remplacement (§3.3) et points ouverts (§11).

## 1. Décisions actées

- Une ligne de recette peut être **interchangeable** : elle référence un groupe d'aliments global (« Mes protéines »),
  partagé par le foyer comme le catalogue.
- Le choix se fait **dans la journée**, sur l'entrée. La recette garde son aliment par défaut. Changer l'aliment par
  défaut se fait dans l'écran Recette et crée une nouvelle version.
- Pas de mémoire du dernier choix : chaque ajout part des aliments par défaut.
- **Cuisson** et **assaisonnement** sortent des lignes principales : quantités fixes **par portion** (par entrée du jour),
  indicatives, non pesées, comptées dans les kcal et les macros.
- **Modes de cuisson** globaux, partagés par le foyer, réglables (Réglages, §6). Un mode peut ne rien ajouter
  (« Poêle à l'eau », « Four »).
- Écran Recette : protéines, lipides, glucides d'abord, puis cuisson et assaisonnement.
- Recettes existantes inchangées. L'app propose leur conversion, jamais automatiquement (§7).

## 2. Modèle de données

```ts
/** Ligne fixe par portion : cuisson ou assaisonnement. Quantité telle que saisie, jamais mise à l'échelle. */
type ExtraLine = { food_id: string; food_snapshot: FoodSnapshot; quantity: number; unit: Unit };

/** Groupe d'aliments interchangeables (catalogue, partagé par le foyer). */
type FoodGroup = { id: string; name: string; food_ids: string[]; archived: boolean } & Timestamps;

/** Mode de cuisson (catalogue, partagé par le foyer). lines vide : n'ajoute rien. */
type CookingMode = { id: string; name: string; lines: ExtraLine[]; archived: boolean } & Timestamps;

/** Instantané d'un mode, figé dans une version ou une entrée du jour. */
type CookingSnapshot = { mode_id: string; name: string; lines: ExtraLine[] };

type RecipeLine = { /* v1.2 */ group_id?: string; slot_id?: string };
type RecipeVersion = { /* v1 */ cooking?: CookingSnapshot; extras?: ExtraLine[] };

/** Remplacement d'une ligne interchangeable dans une entrée du jour. */
type Swap = { slot_id: string; food_id: string; food_snapshot: FoodSnapshot };

type DayEntry = { /* v1.11 */ swaps?: Swap[]; cooking?: CookingSnapshot | null };
type TemplateEntry = { /* v1.11 */ swaps?: { slot_id: string; food_id: string }[]; cooking_mode_id?: string | null };

type DraftLine = { /* v1.2 */ group_id?: string; slot_id?: string };
type DraftExtraLine = { food_id: string; quantity: string; unit: Unit };
type RecipeDraft = { /* v1.1 */ cooking_mode_id?: string | null; extras?: DraftExtraLine[] };
```

### 2.1 Règles

- `slot_id` : uuid généré quand une ligne reçoit un groupe. Conservé par les versions suivantes (le brouillon le garde),
  y compris quand l'aliment par défaut change. Retirer le groupe retire `slot_id`. Unique dans une version.
  Raison : un modèle référence `recipe_id` (version courante à l'usage), l'indice d'une ligne ne survit pas à une
  nouvelle version.
- `group_id` et `slot_id` vont ensemble : l'un sans l'autre est invalide.
- L'aliment par défaut d'une ligne interchangeable n'a pas à appartenir au groupe. À l'affichage, il vient en tête.
- Groupe : `food_ids` sans doublon. Un aliment peut appartenir à plusieurs groupes. Un aliment archivé ou supprimé
  reste dans `food_ids`, il est seulement masqué.
- Ajouter ou retirer un aliment d'un groupe ne crée aucune version : le groupe est lu au moment du choix, et le choix
  est figé dans l'entrée (`Swap.food_snapshot`).
- `DayEntry.cooking` : absent = cuisson de la version ; `null` = aucune cuisson ce jour ; objet = mode choisi ce jour
  (instantané). Stocké seulement s'il diffère de la version.
- `DayEntry.swaps` : seulement les lignes remplacées, au plus une par `slot_id`, `slot_id` présent dans la version.
  Remplacer par l'aliment par défaut retire le `Swap`.
- Modification d'un mode de cuisson : les versions gardent leur instantané. L'app liste les recettes dont la version
  courante utilise ce mode avec un autre contenu et propose leurs nouvelles versions (même mécanisme que la modification
  d'un aliment, v1 §8.1).
- `sameLines` (`versions.ts`) compare aussi `cooking` et `extras` (renommée `sameContent`).
- Champs omis quand absents : versions, journées et modèles existants gardent le même JSON.

### 2.2 Validation (`entities.ts` à la réception, `dexieRepos.ts` à l'écriture)

- `ExtraLine` : mêmes règles qu'une `RecipeLine` (unité, `u` exige un poids unitaire, instantané valide), quantité > 0.
- `FoodGroup` : `name` non vide, `food_ids` liste de textes sans doublon.
- `CookingMode` : `name` non vide, `lines` liste d'`ExtraLine`.
- `RecipeVersion` : `group_id` et `slot_id` ensemble, `slot_id` unique ; `cooking` et `extras` valides.
- `DayEntry` : `swaps` valides et `slot_id` uniques ; `cooking` absent, `null` ou instantané valide. La présence du
  `slot_id` dans la version n'est pas vérifiable à la réception (version parfois absente) : un `Swap` orphelin est ignoré
  au calcul.

## 3. Calcul d'une entrée (`src/domain/entry.ts`, pur, testé)

Point d'entrée unique : `resolveEntry(version, entry)` rend les lignes principales après remplacement, la partie fixe,
la cible de macros appliquée et les avertissements. `portion`, `aggregate`, `daySummary`, `shoppingList`, `sharedSheet`,
la feuille du jour, `cycleMatch` et les suggestions passent tous par lui. `DayItem` devient `{ version, entry }`.

### 3.1 Partie fixe

- Cuisson effective : `entry.cooking` s'il est défini (`null` : aucune), sinon `version.cooking`.
- `F` = macros de la cuisson effective + macros de `version.extras`, quantités telles que saisies, une fois par entrée,
  quel que soit le nombre de blocs. Ni facteur, ni arrondi.
- `K` = blocs × 100. Kcal des lignes principales : `K_main = K − F.kcal`.
- `K_main ≤ 0` : lignes principales à 0, avertissement « Cuisson et assaisonnement : F kcal, plus que la portion ».
  Le compteur du jour reste blocs × 100 ; les macros du jour comptent la partie fixe réelle.

### 3.2 Lignes principales sans remplacement

- Sans cible explicite : facteur unique vers `K_main` (comportement actuel, partie fixe déduite).
- Cible explicite (mode macros, v1.2 §7.2) : la cible porte sur l'entrée entière. Cible des lignes principales =
  cible − `F` (P et L), bornée à 0. Solveur inchangé.

### 3.3 Remplacement : quantité de départ

- Aliment de la ligne : celui du `Swap`. Rôle : celui de la ligne d'origine (même si le rôle automatique du remplaçant
  diffère).
- Quantité de départ en g : `q' = q × m_r(défaut) / m_r(remplaçant)`, `m_r` = teneur pour 100 g de la macro du rôle.
  Remplaçant sans cette macro : équivalence en kcal ; sans kcal : mêmes grammes.
- Unité : `u` si la ligne d'origine est en `u` et que le remplaçant a un poids unitaire, sinon `g`.

### 3.4 Remplacement : mise à la portion (**à trancher**)

Ta règle : kcal de l'entrée fixes, P et L de la recette d'origine fixes, G complètent. Elle n'est tenable que si la
recette garde une ligne réglable dans chaque rôle concerné. Avec l'huile passée en cuisson (partie fixe), beaucoup de
recettes n'auront plus de ligne L : un remplaçant plus gras ne peut alors être compensé qu'en le réduisant lui-même.

Exemple, valeurs arrondies et illustratives (pour 100 g : poulet 110 kcal, P 23, L 2 ; saumon 200 kcal, P 20, L 13 ;
riz cru 350 kcal, P 7, G 77, L 1). Recette : 150 g poulet, 100 g riz. Entrée de 500 kcal.

- Par défaut : 146 g poulet, 97 g riz. P 40 g, L 4 g.
- Remplacement par du saumon, quantité de départ (§3.3) : 172,5 g.

| Option | Saumon | Riz | P | L |
|---|---|---|---|---|
| A. P et L au plus près (solveur actuel, moindres carrés) | 62 g | 108 g | 20 g | 9 g |
| B. P exactes, L libres, G complètent | 189 g | 35 g | 40 g | 25 g |
| C. Équivalence de rôle, puis facteur unique vers les kcal | 124 g | 72 g | 30 g | 17 g |

- **A** applique ta règle à la lettre : le saumon fond pour tenir les lipides, et les protéines sont divisées par deux.
- **B** garde les protéines et les kcal : les glucides absorbent l'excès de lipides. Si le remplaçant est très calorique
  par gramme de protéines (bœuf haché, tofu), les glucides peuvent tomber à 0.
- **C** garde la structure de l'assiette : P et L suivent l'aliment choisi.
- Recommandation : **B**, cohérent avec une app pilotée par kcal et protéines. Le mode macros reste disponible pour
  imposer des L.
- Implémentation de B : variante de `solveRoleScales` avec P à la même pondération que les kcal (contrainte quasi dure),
  L à pondération faible. L'avertissement de cible inatteignable n'apparaît que si les P ne sont pas tenues.
- Une cible explicite (mode macros) garde toujours la règle actuelle (A) : l'utilisateur a demandé ces L.

## 4. Écran Recette (`RecipeEdit.svelte`)

- Lignes principales groupées par rôle : 🥩 Protéines, 🥑 Lipides, 🍚 Glucides, dans cet ordre. Changer le rôle d'une
  ligne la déplace de section.
- Par ligne : « Interchangeable : aucun / {groupe} ▾ » et « + Nouveau groupe ». Choisir un groupe génère `slot_id`.
  Si l'aliment de la ligne n'est pas dans le groupe, proposition « Ajouter {aliment} à {groupe} ? » (changement partagé).
- Changer l'aliment par défaut d'une ligne interchangeable : sélecteur limité au groupe, puis recherche complète.
- Section 🍳 Cuisson : « Mode : aucun / {mode} ▾ », lignes du mode affichées en lecture seule (« 1 c. à soupe huile
  d'olive »), lien « Régler les modes » (§6).
- Section 🧂 Assaisonnement : lignes aliment + quantité par portion, unités `u`, `cac`, `cas`, `pincee`, `g`, `ml`.
  Mention « par portion, non pesé ».
- Totaux : kcal, P, L, G de la recette entière (lignes principales) ; partie fixe affichée à part (« + 135 kcal par
  portion »).
- Brouillon : groupes, mode et assaisonnement inclus (`RecipeDraft`), mêmes règles que v1.1 §6.

## 5. Écran Jour (`Day.svelte`)

- Ajout d'une recette : inchangé, aliments par défaut, cuisson de la recette.
- Entrée au menu : une puce par ligne interchangeable (« 🥩 Poulet ▾ »), et une puce de cuisson si la recette a un mode
  ou si l'entrée en a un. Un appui ouvre le sélecteur : aliments du groupe (défaut en tête, marqué), lien « Ajouter
  au groupe » (recherche, changement partagé). Pour la cuisson : modes non archivés et « Aucune ».
- Puce remplacée en accent. Avertissement de §3.1 ou §3.4 sous l'entrée.
- Détail d'une entrée : mêmes sélecteurs ; tableau des portions avec les lignes principales arrondies (v1.1 §5) puis
  « Cuisson et assaisonnement » en quantités indicatives.
- **Identité d'une entrée** : (recette, moment, remplacements, cuisson). Deux entrées de la même recette au même moment
  avec des remplacements différents restent distinctes. Changer un remplacement vers une combinaison déjà présente
  fusionne les deux entrées (règle v1.11 §1).
- « Comme hier », modèles (enregistrement et application) : remplacements et cuisson conservés. Application d'un modèle :
  instantanés relus depuis l'aliment et le mode actuels. `slot_id` absent de la version courante, aliment ou mode
  supprimé : remplacement ignoré, toast « 1 remplacement n'existe plus ».
- Nouvelle version d'une recette proposée sur une journée (comportement existant) : remplacements gardés si leur
  `slot_id` existe dans la nouvelle version.

## 6. Réglages : carte « 🍳 Cuisine »

- **Modes de cuisson** : liste, création, modification (nom, lignes aliment + quantité par portion), archivage.
  Préréglages proposés à la création (formulaires pré-remplis, pas d'entité créée d'office) : Poêle (1 c. à soupe
  d'huile d'olive), Poêle à l'eau (rien), Four (rien), Vapeur (rien), Air fryer (rien).
  Pas de modes créés automatiquement : des identifiants fixes entreraient en collision dans `move_catalog` à l'arrivée
  dans un foyer, des identifiants aléatoires créés hors ligne par deux membres donneraient des doublons.
- **Groupes interchangeables** : liste, création (nom, aliments par recherche), modification, archivage. Nombre de
  recettes qui utilisent chaque groupe.
- Modification d'un mode : flux de §2.1 (recettes concernées, nouvelles versions proposées).

## 7. Conversion des recettes existantes (`src/domain/convert.ts`, pur, testé)

- Candidats, sur la version courante :
  - ligne d'huile (`isOilName`) : « Passer en cuisson {mode} ». Mode proposé : le premier mode dont une ligne est le même
    aliment ; sinon création du préréglage Poêle avec cet aliment.
  - ligne sous `MAIN_SHARE` de la masse (v1.12 §2), hors huile : « Déplacer en assaisonnement ».
- Quantité par portion proposée : quantité de la ligne mise à l'échelle d'une portion type = médiane des kcal des
  entrées de cette recette sur les 30 dernières journées validées, sinon 500 kcal. Affichée avant acceptation.
- Bandeau dans l'écran Recette : liste des candidats, case par ligne, « Convertir » (modifie le brouillon, l'utilisateur
  vérifie puis enregistre : nouvelle version), « Ne plus proposer » (réglage local, par recette).
- Recette à un seul ingrédient d'huile (v1.1, « Huile d'olive ») : bandeau « Les modes de cuisson remplacent cette
  recette. L'archiver ? », avec les modèles qui l'utilisent. Archivage seulement, historique intact.
- Catalogue : pastille « à convertir » sur les recettes candidates, tant que non convertie ni écartée.

## 8. Effets sur l'existant

- Liste de courses, « Total par aliment », feuille du jour : remplaçants et partie fixe comptés. Partie fixe en quantité
  saisie, additionnée par unité (v1.1 §5.4).
- Journées partagées du foyer (v1.11) : remplacements et cuisson affichés ; instantanés dans l'entrée, aucune lecture
  supplémentaire.
- `cycleMatch` (v1.12) : lignes principales après remplacement ; partie fixe exclue.
- Suggestions « Pour compléter » et « recette entière » (`wholeRecipeBlocks`) : lignes principales + partie fixe d'une
  portion.
- Succès `classic-10` et `classic-50` : même recette, quels que soient les remplacements.
- `naturalTarget` (bouton « Macros ») : calculé sur l'entrée résolue (remplacements et partie fixe compris).

## 9. Serveur, Dexie, compatibilité

- Migration 7 : `entities_kind` accepte `foodGroups` et `cookingModes` ; ces deux types rejoignent la liste des types
  de catalogue dans le déclencheur d'écriture (`in_household`) et dans `move_catalog`. Tests SQL : écriture par un
  membre, passage au foyer, refus d'un type personnel dans le foyer inchangé.
- Client : `SYNCED_TABLES` et `CATALOG_TABLES` les incluent. Serveur pas à jour : message existant (v1.13.1).
- Dexie version 5 : tables `foodGroups: 'id'`, `cookingModes: 'id'`. Remise à 0 des curseurs, comme la version 4 : une
  app v1.13 a pu ignorer ces types et avancer ses curseurs.
- **Compatibilité** : une app v1.13 accepte les nouveaux champs (validation tolérante) mais les ignore. Elle calcule
  donc les entrées remplacées avec l'aliment par défaut et sans partie fixe. Elle retire aussi groupes, cuisson et
  assaisonnement d'une recette qu'elle réenregistre. Mise à jour en mode `prompt` : le risque dure tant qu'un membre du
  foyer n'a pas accepté la mise à jour. Récupération : « Restaurer » une version précédente.

## 10. Tests

- Vitest : `resolveEntry` (partie fixe, `K_main ≤ 0`, quantité de départ par rôle et repli kcal / grammes, unité `u`,
  règle retenue en §3.4, cible explicite moins `F`, `Swap` orphelin), validation des nouvelles entités et champs,
  identité et fusion des entrées, application d'un modèle (slot absent, aliment supprimé), `sameContent`, liste de
  courses et feuille partagée avec remplacements, `cycleMatch` après remplacement, candidats de conversion et portion
  type, migration Dexie 5.
- SQL : §9.

## 11. Points ouverts

1. **§3.4** : option A, B ou C.
2. **Assaisonnement par portion** : dans cette spec, oignon, ail et sauce sont fixes par portion, comme l'huile. Une
   portion de 300 kcal et une de 900 kcal ont le même demi-oignon. L'alternative est de les garder proportionnels à la
   portion, mais affichés à part et non pesés.
3. **Huile et modes partagés** : un membre du foyer cuit à la poêle avec de l'huile, l'autre à l'eau. Avec des modes
   partagés, le second doit changer la cuisson sur chaque entrée. Options :
   - a) le second crée « Poêle à l'eau » et change la puce de cuisson à chaque fois ;
   - b) un réglage personnel, synchronisé mais pas partagé : « Pour moi, {mode} devient {mode} ». Cela demande une
     entité personnelle de plus.
   - Recommandation : b.
4. **Compatibilité (§9)** : accepter le risque de la période de mise à jour, ou ajouter une version minimale du client,
   refusée par `push_entities` ? Cette seconde option demande un changement du protocole d'envoi.
