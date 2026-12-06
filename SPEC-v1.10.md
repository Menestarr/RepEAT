# SPEC v1.10 : séries, jokers, succès, page Progrès

Suite de [SPEC-v1.9.md](SPEC-v1.9.md). Serveur : inchangé. Dexie : inchangé (version 4). Un champ optionnel ajouté à `Phase` (§3).

## 1. Prévision et réel

- Une journée en **brouillon** est une **prévision** : ce qui est prévu de manger (base de la future liste de courses).
- Une journée **validée** est le **réel** : avant de valider, on ajuste le menu à ce qui a été mangé. Valider veut dire « j'ai mangé ça ».
- Conséquence : une journée datée après aujourd'hui (date locale) ne peut pas être validée. Bouton « Valider » désactivé avec
  l'explication « Tu pourras la valider le jour venu. » ; refus aussi dans le repository (`DataError`), seule garantie hors UI.
  Les journées futures déjà validées (versions antérieures, synchronisation) restent telles quelles et ne comptent qu'une fois leur date passée.
- Valider en retard une journée passée est permis : elle compte rétroactivement.
- Pas de double saisie prévision / réel dans une même journée : écart prévu-réel non conservé. Si un jour la comparaison
  devient utile, il faudra une liste d'entrées prévues distincte (schéma d'entité modifié) ; hors v1.10.

## 2. Journée réussie, série, jokers

Calcul pur dans `src/domain/progress.ts`, recalculé à chaque fois depuis les journées et les phases : rien n'est stocké,
l'historique existant compte dès la mise en ligne, rouvrir une journée met à jour la série.

### 2.1 Issue d'une journée

Pour chaque date du **début** (première journée validée, toutes dates confondues) jusqu'à **aujourd'hui** :

- `success` : journée validée et `|total_kcal - kcal_target_snapshot| <= tolérance`. `total_kcal` = blocs × 100 (le chiffre de l'anneau,
  hors écart d'arrondi). Tolérance : celle de la phase active à cette date (§3), 100 kcal par défaut ou sans phase.
- `missed` : journée passée non validée, absente, ou validée hors tolérance. Aujourd'hui validé hors tolérance : `missed` aussi.
- `joker` : journée `missed` couverte par un joker (§2.3).
- `pending` : aujourd'hui, pas encore validé. Ne casse pas la série et ne la prolonge pas.
- Doublons de date (synchronisation) : la journée la plus récemment modifiée (`updated_at`), comme `DayRepo.getByDate`.

### 2.2 Série

- Série en cours = nombre de journées `success` ou `joker` depuis la dernière cassure. Un jour couvert par un joker est un
  jour OK pour la série, quelles que soient ses kcal (validé hors marge, brouillon ou absent).
- Une journée `missed` non couverte casse la série (retour à 0).
- Meilleure série = maximum atteint par la série en cours sur tout l'historique.

### 2.3 Jokers

- Chaque **semaine réussie**, soit 7 journées `success` dans la série en cours (jours `joker` non comptés : seules les
  vraies réussites rapportent un joker), rapporte 1 joker.
- Réserve plafonnée à 2 jokers (`MAX_JOKERS`) : au-delà, le joker gagné est perdu. Raison : sans plafond, une longue série
  rendrait la règle inopérante pendant des semaines.
- Consommation automatique : la première journée `missed` avec un joker en réserve devient `joker`.
- Cassure : réserve et compteur vers le prochain joker remis à 0.
- Exposé : réserve, journées `success` restantes avant le prochain joker.

## 3. Objectif

- L'objectif d'une phase : cible de kcal, de protéines (v1.5, facultative) et de **lipides** (`Phase.fat_target_g?: number`,
  grammes, multiple de 5, facultative ; même règles que les protéines). Seules les kcal décident de la réussite d'une journée ;
  protéines et lipides sont des repères (en-tête de l'écran Jour, succès Protéines).
- `DayHero` : avec une cible de lipides, la ligne des lipides affiche « L x / cible g » et le reste, en vert à ±5 g, comme les protéines.
- `Phase.tolerance_kcal?: number` : marge de réussite en kcal, multiple de 50, de 0 à 300. Absent : 100 kcal
  (`DEFAULT_TOLERANCE_KCAL`). Validée à la réception (`entities.ts`), à la création et à la modification (`validation.ts`).
- Symétrique : en dessous comme au-dessus de la cible (décision produit, prise de masse comprise).
- Formulaire de phase : champ « Marge de réussite » (liste : 0, 50, 100, 150, 200, 300 kcal ; défaut 100).
- Champ ignoré par une app v1.9 ou antérieure : la phase reste valide, la marge est conservée tant que cette app ne la modifie pas
  (`PhaseRepo.update` réécrit l'objet par décomposition).

## 4. Succès

Catalogue fixe dans `src/domain/achievements.ts`. Chaque succès est dérivé des données ; sa date d'obtention aussi
(date à laquelle la condition est devenue vraie pour la première fois, dans l'ordre chronologique). Identifiants stables :
ils servent au marquage « vu ».

Groupes et succès :

- **Régularité**
  - `first-success` Premier pas : 1re journée réussie.
  - `streak-3`, `streak-7`, `streak-14`, `streak-30`, `streak-60`, `streak-100` : meilleure série d'au moins N.
  - `total-50`, `total-200` : N journées réussies au total.
  - `joker-saved` Sauvé par le joker : un joker a protégé la série.
  - `phase-held` Phase tenue : une phase terminée (la suivante a commencé, au plus tard aujourd'hui) d'au moins 14 jours,
    dont au moins 80 % de journées `success` ou `joker`. Date : veille du début de la phase suivante.
- **Protéines** (journées validées dont la phase a une cible de protéines ; atteinte = protéines arrondies au gramme >= cible)
  - `prot-1` : 1re cible de protéines atteinte.
  - `prot-7` : 7 dates consécutives avec cible atteinte.
  - `prot-30` : 30 journées avec cible atteinte.
- **Cuisine**
  - `recipes-5`, `recipes-15`, `recipes-30` : recettes au catalogue (non supprimées, archivées comprises). Date : `created_at`
    (local) de la N-ième. Avec un foyer, le catalogue est commun : le libellé dit « au catalogue », pas « créées ».
  - `classic-10`, `classic-50` : une même recette dans N journées validées.
  - `variety-20`, `variety-30` : N aliments différents dans les journées validées d'une même semaine (lundi à dimanche).
- **Prévision**
  - `plan-ahead` Coup d'avance : une journée validée créée avant sa date (date locale de `created_at` < `date`).
  - `plan-week` Semaine anticipée : 7 dates consécutives validées, chacune créée avant sa date.
- **Catalogue**
  - `first-scan` : premier aliment ajouté par code-barres (`source = 'off'` ou `barcode` renseigné).
  - `first-custom` : premier aliment personnalisé (`source = 'custom'`).
  - `first-template` : premier modèle de journée.

Écarté volontairement : succès de précision (« pile 0 kcal »), qui encourage un rapport obsessionnel au chiffre.

Succès verrouillé à compteur : progression `valeur / objectif` affichée (ex. meilleure série 5 / 7).

### 4.1 « Vu » et notifications

- `Settings.seen_achievements?: string[]`, local à l'appareil (réglages non synchronisés) : un succès peut être annoncé une fois par appareil.
- Premier calcul sur un appareil (`seen_achievements` absent) : tous les succès déjà obtenus sont marqués vus, sans annonce
  (pas de déluge à la mise à jour). La page les montre quand même, avec leur date.
- Nouveau succès non vu : pastille sur l'onglet Progrès ; mention « Nouveau » sur la carte ; marqués vus à l'ouverture de la page.
- À la validation d'une journée, une seule notification (info) : « Journée réussie, série de N jours. » ou
  « Journée validée, hors marge (écart +X kcal). » ; nouveau succès : « Succès débloqué : <titre>. » ajouté au message.
  Les succès annoncés sont marqués vus.

## 5. Page Progrès

- Route `#/progres`, onglet « Progrès » (icône trophée au trait), entre Aliments et Réglages. `#/phases` y est rattaché
  (onglet actif, lien « ‹ Progrès »). La carte « Cible » de Réglages est retirée.
- Sections, de haut en bas :
  1. **Série** : chiffre héros (Fraunces) de la série en cours, meilleure série, jokers en réserve, « encore N journées pour un joker ».
     Calendrier des 5 dernières semaines (lundi à dimanche) : pastille par date, `success` pleine (couleur `--ok`), `joker`
     contour + 🃏, `missed` neutre (`--surface-2`, jamais de rouge), `pending` anneau, avant le début ou futur : vide. Appui sur
     une date : `#/jour?date=…`. Légende.
  2. **Objectif** : réglage sur place de la phase active : kcal, protéines, lipides, marge (« Enregistrer » modifie la phase ;
     les journées en brouillon suivent, les validées gardent leur cible de kcal). Nom et date de la phase affichés ; « Gérer les
     phases » vers `#/phases` (nouvelle phase, historique). Sans phase : même formulaire avec un nom, crée une phase qui commence aujourd'hui.
  3. **Succès** : par groupe, cartes en grille (émoji, titre, description, date d'obtention ou progression). Verrouillés en grisé.
     Compteur « N / total ».
- Accessibilité : calendrier en liste de dates avec libellé (« lundi 30 novembre : réussie ») ; animations limitées, coupées
  par `prefers-reduced-motion`.

## 5 bis. Glucides calculés, suggestions sur trois cibles

- **Glucides** : jamais saisis. Avec une cible de protéines et de lipides, cible de glucides = `(kcal − 4 × P − 9 × L) / 4`,
  arrondie au gramme (`carbTarget` dans `src/domain/macroTarget.ts`). Sans l'une des deux : pas de cible de glucides.
- Validation de l'objectif : `4 × P + 9 × L` au plus égal à la cible de kcal (« Protéines et lipides dépassent la cible de kcal. »),
  dans le formulaire de Progrès et de Phases (pas dans le repository : une phase reçue reste valide, la cible de glucides vaut alors 0).
- Formulaire Objectif : ligne « Glucides : N g (calculés pour compléter les kcal) » mise à jour en direct.
- `DayHero` : avec une cible de glucides, la ligne des glucides affiche « G x / cible g » et le reste, comme protéines et lipides.
- **Suggestions** « Pour compléter » (modifie SPEC v1.5 §2.2) : le score ajoute l'écart de lipides à celui des protéines.

```
manque_L(b) = max(0, Rl − l(b)),  excès_L(b) = max(0, l(b) − Rl)   si Rl ≠ null, sinon 0
score(b)    = reste_kcal(b) + 4 × manque_P(b) + 2 × excès_P(b) + 9 × manque_L(b) + 9 × excès_L(b)
```

  - Un gramme de lipides compte pour les 9 kcal qu'il apporte, dans les deux sens : la cible de lipides se vise, contrairement
    aux protéines où dépasser est moins grave que manquer. Constantes nommées `MISSING_FAT_WEIGHT`, `EXCESS_FAT_WEIGHT`.
  - Les glucides n'ont pas de terme : kcal, protéines et lipides tenus, ils le sont aussi.
  - Ligne de suggestion : protéines et lipides apportés (« P 32 g · L 8 g »).

## 6. Hors v1.10

- Liste de courses depuis les journées prévues.
- Réussite sur les protéines ou les lipides (seules les kcal comptent).
- Succès et séries partagés dans le foyer (exigerait une table serveur d'agrégats, opt-in, RLS).

## 7. Tests

- `progress` : issues (tolérance, phase à la date, défaut, doublons de date, aujourd'hui en attente ou manqué, futur ignoré),
  série et cassure, meilleure série, gain de joker tous les 7 succès, plafond, consommation, remise à zéro.
- `achievements` : chaque succès obtenu, sa date, non obtenu juste sous le seuil, progression.
- Données : validation de `tolerance_kcal` (repository et réception), refus de valider une date future.
