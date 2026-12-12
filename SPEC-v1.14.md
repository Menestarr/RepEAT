# SPEC v1.14 : recettes modulables, cuisson et assaisonnement

Suite de [SPEC-v1.13.md](SPEC-v1.13.md). Serveur : migration 7 (`20261211000000_cooking.sql`, §9). Dexie : version 5 (§9).
Entités ajoutées : `foodGroups` et `cookingModes` (catalogue, partagées par le foyer), `cookingOverrides` (personnelle).
Champs optionnels ajoutés à `RecipeLine`, `RecipeVersion`, `DayEntry`, `TemplateEntry`, `RecipeDraft` et `DraftLine` (§2).
Les apps antérieures ne peuvent plus envoyer de données (§9.2).

## 1. Décisions actées

- Une ligne de recette peut être **interchangeable** : elle référence un groupe d'aliments global (« Mes protéines »),
  partagé par le foyer comme le catalogue.
- Le choix se fait **dans la journée**, sur l'entrée. La recette garde son aliment par défaut. Changer l'aliment par
  défaut se fait dans l'écran Recette et crée une nouvelle version.
- Pas de mémoire du dernier choix : chaque ajout part des aliments par défaut.
- Remplacement : kcal de l'entrée exactes, protéines de la recette d'origine tenues, lipides au plus près, glucides en
  complément (§3.4).
- **Cuisson** et **assaisonnement** sortent des lignes principales : quantités fixes **par portion** (par entrée du jour),
  quelle que soit la taille de la portion, indicatives, non pesées, comptées dans les kcal et les macros.
- **Modes de cuisson** globaux, partagés par le foyer, réglables (Réglages, §6). Un mode peut ne rien ajouter
  (« Poêle à l'eau », « Four »).
- **Réglage personnel** par mode : « Pour moi, {mode} devient {autre mode | aucune cuisson} ». Synchronisé, jamais
  partagé.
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

/** Remplacement personnel d'un mode (personnel). id = id du mode remplacé : un seul par mode et par compte. */
type CookingOverride = { id: string; replacement_id: string | null } & Timestamps;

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
- `DayEntry.cooking` : absent = cuisson de la version ; `null` = aucune cuisson ; objet = autre mode (instantané).
  Stocké seulement s'il diffère de la version.
- `DayEntry.swaps` : seulement les lignes remplacées, au plus une par `slot_id`, `slot_id` présent dans la version.
  Remplacer par l'aliment par défaut retire le `Swap`.
- Modification d'un mode de cuisson : les versions gardent leur instantané. L'app liste les recettes dont la version
  courante utilise ce mode avec un autre contenu et propose leurs nouvelles versions (même mécanisme que la modification
  d'un aliment, v1 §8.1).
- `sameLines` (`versions.ts`) compare aussi `cooking` et `extras` (renommée `sameContent`).
- Champs omis quand absents : versions, journées et modèles existants gardent le même JSON.

### 2.2 Réglage personnel de cuisson

- `CookingOverride.id` = id du mode remplacé : deux appareils hors ligne écrivent la même ligne (LWW), jamais deux.
  Supprimer le réglage = tombstone.
- `replacement_id` : un autre mode, ou `null` (aucune cuisson). Égal à `id` : invalide. Mode de remplacement archivé
  ou supprimé : réglage ignoré, signalé dans Réglages.
- **Appliqué à la création de l'entrée, puis figé** (l'historique n'est jamais recalculé, v1 §2) : si la version a une
  cuisson et qu'un réglage valide la remplace, l'entrée reçoit `cooking` = instantané du mode de remplacement, ou `null`.
  Moments d'application : ajout d'une recette au jour, suggestion, application d'un modèle sans `cooking_mode_id`,
  nouvelle version appliquée à une entrée sans `cooking`. « Comme hier » copie les entrées telles quelles.
- Modifier ou retirer le réglage ne change aucune entrée existante.

### 2.3 Validation (`entities.ts` à la réception, `dexieRepos.ts` à l'écriture)

- `ExtraLine` : mêmes règles qu'une `RecipeLine` (unité, `u` exige un poids unitaire, instantané valide), quantité > 0.
- `FoodGroup` : `name` non vide, `food_ids` liste de textes sans doublon.
- `CookingMode` : `name` non vide, `lines` liste d'`ExtraLine`.
- `CookingOverride` : `replacement_id` texte ou `null`, différent de `id`.
- `RecipeVersion` : `group_id` et `slot_id` ensemble, `slot_id` unique ; `cooking` et `extras` valides.
- `DayEntry` : `swaps` valides et `slot_id` uniques ; `cooking` absent, `null` ou instantané valide. La présence du
  `slot_id` dans la version n'est pas vérifiable à la réception (version parfois absente) : un `Swap` orphelin est ignoré
  au calcul.
- `TemplateEntry` : `swaps` (`slot_id`, `food_id`) sans doublon de `slot_id` ; `cooking_mode_id` absent, `null` ou texte.

## 3. Calcul d'une entrée (`src/domain/entry.ts`, pur, testé)

Point d'entrée unique : `resolveEntry(version, entry)` rend les lignes principales après remplacement, la partie fixe,
la cible de macros appliquée et les avertissements. `portion`, `aggregate`, `daySummary`, `shoppingList`, `sharedSheet`,
la feuille du jour, `cycleMatch` et les suggestions passent tous par lui. `DayItem` devient `{ version, entry }`.
Le réglage personnel n'y intervient pas : il est déjà figé dans `entry.cooking` (§2.2).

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
- La quantité de départ fixe les proportions entre lignes d'un même rôle ; la mise à la portion (§3.4) agit par rôle.

### 3.4 Remplacement : mise à la portion

Au moins un remplacement, sans cible explicite :

- Cible implicite : P et L des lignes principales **par défaut** mises à `K_main` (non arrondies).
- Priorités : kcal exactes (`K_main`) ; puis P tenues (à `MACRO_TOLERANCE_G` près) si c'est possible avec des facteurs
  ≥ 0 ; puis L au plus près ; les glucides complètent.
- Méthode : `solveRoleScales` (v1.2 §7.3) avec des pondérations par équation, en kcal : kcal × 100, P × 100, L × 1.
  Recalage final des kcal inchangé. Fonction pure avec pondérations en paramètre ; le mode macros garde les siennes
  (kcal × 100, P × 1, L × 1).
- Lignes sans kcal : facteur global, comme en v1.2.
- Avertissement seulement si les P ne sont pas tenues : « Avec {remplaçant} : P x g au lieu de y g ». L'écart de L est
  affiché sans avertissement (« L 25 g, 4 g avec la recette d'origine »).
- Cible explicite (mode macros) : la cible de l'utilisateur prime, règle de §3.2.

Exemple, valeurs arrondies et illustratives (pour 100 g : poulet 110 kcal, P 23, L 2 ; saumon 200 kcal, P 20, L 13 ;
riz cru 350 kcal, P 7, G 77, L 1). Recette : 150 g poulet, 100 g riz, sans cuisson. Entrée de 500 kcal.

- Par défaut : 146 g poulet, 97 g riz. P 40 g, L 4 g.
- Saumon : départ 172,5 g (§3.3), puis 189 g saumon, 35 g riz. P 40 g, L 25 g.
- Si la recette avait une ligne L réglable (avocat), elle diminuerait pour rapprocher les L de 4 g.
- Remplaçant très calorique par gramme de protéines (bœuf haché, tofu) : les glucides peuvent tomber à 0. Au-delà, les P
  ne sont plus tenables à ces kcal : avertissement.

## 4. Écran Recette (`RecipeEdit.svelte`)

- Lignes principales groupées par rôle : 🥩 Protéines, 🥑 Lipides, 🍚 Glucides, dans cet ordre. Changer le rôle d'une
  ligne la déplace de section.
- Par ligne : « Interchangeable : aucun / {groupe} ▾ » et « + Nouveau groupe ». Choisir un groupe génère `slot_id`.
  Si l'aliment de la ligne n'est pas dans le groupe, proposition « Ajouter {aliment} à {groupe} ? » (changement partagé).
- Changer l'aliment par défaut d'une ligne interchangeable : sélecteur limité au groupe, puis recherche complète.
- Section 🍳 Cuisson : « Mode : aucun / {mode} ▾ », lignes du mode affichées en lecture seule (« 1 c. à soupe huile
  d'olive »). Avec un réglage personnel : « Pour toi : {mode de remplacement | aucune cuisson} ». Lien « Régler les
  modes » (§6).
- Section 🧂 Assaisonnement : lignes aliment + quantité par portion, unités `u`, `cac`, `cas`, `pincee`, `g`, `ml`.
  Mention « par portion, non pesé ».
- Totaux : kcal, P, L, G de la recette entière (lignes principales) ; partie fixe affichée à part (« + 135 kcal par
  portion »).
- Brouillon : groupes, mode et assaisonnement inclus (`RecipeDraft`), mêmes règles que v1.1 §6.

## 5. Écran Jour (`Day.svelte`)

- Ajout d'une recette : aliments par défaut, cuisson de la recette après réglage personnel (§2.2).
- Entrée au menu : une puce par ligne interchangeable (« 🥩 Poulet ▾ »), et une puce de cuisson si la recette a un mode
  ou si l'entrée en a un. Un appui ouvre le sélecteur : aliments du groupe (défaut en tête, marqué), lien « Ajouter
  au groupe » (recherche, changement partagé). Pour la cuisson : modes non archivés et « Aucune ».
- Puce remplacée en accent. Avertissements de §3.1 et §3.4 sous l'entrée.
- Détail d'une entrée : mêmes sélecteurs ; tableau des portions avec les lignes principales arrondies (v1.1 §5) puis
  « Cuisson et assaisonnement » en quantités indicatives.
- **Identité d'une entrée** : (recette, moment, remplacements, cuisson). Deux entrées de la même recette au même moment
  avec des remplacements différents restent distinctes. Changer un remplacement vers une combinaison déjà présente
  fusionne les deux entrées (règle v1.11 §1).
- « Comme hier » : entrées copiées telles quelles. Modèles : remplacements et cuisson enregistrés ; à l'application,
  instantanés relus depuis l'aliment et le mode actuels, réglage personnel appliqué si `cooking_mode_id` est absent.
  `slot_id` absent de la version courante, aliment ou mode supprimé : remplacement ignoré, toast « 1 remplacement
  n'existe plus ».
- Nouvelle version d'une recette proposée sur une journée (comportement existant) : remplacements gardés si leur
  `slot_id` existe dans la nouvelle version.

## 6. Réglages : carte « 🍳 Cuisine »

- **Modes de cuisson** : liste, création, modification (nom, lignes aliment + quantité par portion), archivage.
  Préréglages proposés à la création (formulaires pré-remplis, pas d'entité créée d'office) : Poêle (1 c. à soupe
  d'huile d'olive), Poêle à l'eau (rien), Four (rien), Vapeur (rien), Air fryer (rien).
  Pas de modes créés automatiquement : des identifiants fixes entreraient en collision dans `move_catalog` à l'arrivée
  dans un foyer, des identifiants aléatoires créés hors ligne sur deux appareils donneraient des doublons.
- Par mode : « Pour moi : {ce mode | autre mode | aucune cuisson} » (`CookingOverride`). Réglage invalide (mode de
  remplacement archivé ou supprimé) : signalé, ignoré.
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
  supplémentaire. Le réglage personnel d'un membre n'est jamais lu par les autres.
- `cycleMatch` (v1.12) : lignes principales après remplacement ; partie fixe exclue.
- Suggestions « Pour compléter » et « recette entière » (`wholeRecipeBlocks`) : lignes principales + partie fixe d'une
  portion, réglage personnel appliqué.
- Succès `classic-10` et `classic-50` : même recette, quels que soient les remplacements.
- `naturalTarget` (bouton « Macros ») : calculé sur l'entrée résolue (remplacements et partie fixe compris).

## 9. Serveur, Dexie, compatibilité

### 9.1 Entités

- Migration 7 : `entities_kind` accepte `foodGroups`, `cookingModes` et `cookingOverrides`. `foodGroups` et
  `cookingModes` rejoignent la liste des types de catalogue dans le déclencheur d'écriture (`in_household`) et dans
  `move_catalog`. `cookingOverrides` reste personnel : refusé avec un propriétaire foyer (règle existante).
- Client : `SYNCED_TABLES` inclut les trois, `CATALOG_TABLES` les deux premiers.
- Dexie version 5 : tables `foodGroups: 'id'`, `cookingModes: 'id'`, `cookingOverrides: 'id'`. Remise à 0 des curseurs,
  comme la version 4 : une app v1.13 a pu ignorer ces types et avancer ses curseurs.

### 9.2 Blocage des apps antérieures

Une app v1.13 accepterait les nouveaux champs sans les comprendre, et retirerait groupes, cuisson et assaisonnement
d'une recette qu'elle réenregistre. Elle ne peut donc plus envoyer.

- `public.min_client_format()` : fonction SQL immuable, renvoie `2`. Relever le format plus tard = une migration
  d'une ligne.
- Nouvelle signature `push_entities(changes jsonb, client_format integer)` : refuse si `client_format <
  min_client_format()`, erreur `RPE18` « Mets à jour l'app pour enregistrer. », sans rien écrire.
- L'ancienne signature `push_entities(changes jsonb)` est remplacée par une fonction qui lève toujours `RPE18`. Une
  app v1.13 affiche « Refus du serveur : Mets à jour l'app pour enregistrer. » (repli générique de `toSyncError`) et
  garde ses modifications dans sa file d'envoi.
- Client : `CLIENT_FORMAT = 2` (`src/cloud/remote.ts`), envoyé à chaque `push`. `RPE18` : `SyncError('server')`, sans
  nouvel essai automatique, message « Une nouvelle version de l'app est disponible : mets-la à jour pour enregistrer. »
  et affichage de l'invite de mise à jour du service worker.
- La lecture n'est pas bloquée : une app v1.13 affiche des quantités fausses (aliments par défaut, sans partie fixe)
  jusqu'à sa mise à jour, sans rien abîmer.
- Limite : ce qu'une app v1.13 a modifié hors ligne reste dans sa file d'envoi et part après sa mise à jour. Une
  recette qu'elle a réenregistrée perd groupes, cuisson et assaisonnement dans cette version : « Restaurer » la
  précédente.
- Ordre de déploiement : migration 7 avant l'app (workflow existant, migrations appliquées à la fusion, v1.13.1).
  Entre les deux, l'app v1.13 en service ne peut plus envoyer : fenêtre de quelques minutes.

## 10. Tests

- Vitest :
  - `resolveEntry` : partie fixe, `K_main ≤ 0`, quantité de départ par rôle et replis kcal / grammes, unité `u`,
    priorités de §3.4 (P tenues à 0,5 g, kcal exactes, L au plus près avec et sans ligne L, glucides à 0, P intenables
    et avertissement), cible explicite moins `F`, `Swap` orphelin.
  - Réglage personnel : appliqué à l'ajout, à la suggestion, au modèle sans `cooking_mode_id`, à la nouvelle version ;
    ignoré si le mode de remplacement est archivé ; sans effet sur les entrées existantes.
  - Validation des nouvelles entités et champs, identité et fusion des entrées, application d'un modèle (slot absent,
    aliment supprimé), `sameContent`, liste de courses et feuille partagée avec remplacements, `cycleMatch` après
    remplacement, candidats de conversion et portion type, migration Dexie 5, `RPE18` dans `toSyncError`.
- SQL : types acceptés, `foodGroups` et `cookingModes` dans le foyer et dans `move_catalog`, `cookingOverrides` refusé
  au foyer, `push_entities` refusé sous `min_client_format()` et par l'ancienne signature, sans écriture.

## 11. Limites

- Le réglage personnel s'applique au mode de la recette, pas aux lignes d'assaisonnement.
- Assaisonnement fixe par portion : une portion de 300 kcal et une de 900 kcal ont la même quantité.
- Groupes sans rôle imposé : un groupe peut mêler protéines et glucides ; le rôle reste celui de la ligne.

## 12. v1.14.1 : marges des listes en carte

- `ul.list.card` retrouve une marge horizontale de 1,1rem : `ul.list { padding: 0 }`, plus spécifique, écrasait celle de
  `.card`. Concerne le choix « Nouveau mode » (Cuisine), Aliments, Phases, Catalogue et le choix de l'aliment par défaut
  d'un groupe (édition de recette). Séparateurs de lignes en retrait d'autant.

## Suite

v1.15 : [SPEC-v1.15.md](SPEC-v1.15.md).
