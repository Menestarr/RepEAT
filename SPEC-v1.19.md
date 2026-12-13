# SPEC v1.19 : suppression des recettes, versions masquées, brouillons vides, supprimées récemment

Suite de [SPEC-v1.18.md](SPEC-v1.18.md). Dexie : inchangé (version 5). Format du client inchangé (4). Serveur : inchangé.

Besoin : l'archivage et l'historique des versions encombrent l'écran Recette ; un brouillon « Sans nom » reste après
chaque ouverture de « + Nouvelle », et l'abandonner ramène sur l'écran de création, qui le réenregistre.

## 1. Décisions

- Recettes : la suppression remplace l'archivage (remplace SPEC-v1.4 « seul l'archivage existe » pour les recettes).
  Aliments, modes de cuisson et groupes gardent l'archivage.
- Les versions immuables restent en base : une journée garde la version qu'elle référence (valeurs et nom), y compris
  d'une recette supprimée. Seule l'interface ne les montre plus.
- Un brouillon de nouvelle recette n'existe que s'il a un contenu (remplace SPEC-v1.1 §6.3 « brouillon dès l'ouverture,
  même vide »).

## 2. Suppression d'une recette

- `recipes.remove(id)` : tombstone (`deleted_at = updated_at = maintenant`), synchronisé comme toute écriture ; le
  brouillon de la recette est supprimé dans la même transaction. Deuxième appel sans effet. Recette inconnue refusée.
- Recette partagée par le foyer : supprimée pour tout le foyer (dernière écriture gagnante, comme les autres champs).
- Écran Recette : bouton « Supprimer », confirmation « « {nom} » disparaît des recettes. Les journées où elle figure la
  gardent. », avec les modèles qui l'utilisent (ignorée à leur application, comportement existant). Retour à l'écran
  appelant, sinon au catalogue.
- Conversion « huile seule » (SPEC-v1.14 §7) : « La supprimer ? » au lieu de « L'archiver ? ».
- Recette supprimée ouverte par un lien : fiche en lecture seule (§5), sans formulaire. Enregistrer une recette
  supprimée est refusé.
- `recipes.list()` : recettes non supprimées, archivées comprises. `list({ includeDeleted: true })` : toutes, pour
  le nom des entrées existantes (Jour, Feuille, succès).
- Jour : une entrée d'une recette supprimée garde son nom ; pas de mise à jour proposée. « Voir la recette » ouvre la
  fiche en lecture seule (§5, v1.19.1).
  Choix, suggestions et recettes de la phase : recettes non supprimées.
- Recettes archivées avant la v1.19 : de nouveau visibles (catalogue, choix, suggestions), à supprimer au besoin.
  Le champ `archived` reste dans le format (compatibilité), toujours `false` à la création.
- Succès `recipes-5/15/30` : « recettes créées », supprimées comprises (une suppression ne retire pas un succès).

## 3. Versions masquées

- Écran Recette : plus d'historique ni de « Restaurer » ; un seul bouton « Enregistrer ». Message « Recette
  enregistrée. ».
- Jour : étiquette « recette modifiée » et bouton « La recette a changé : mettre à jour » (même effet qu'avant).
- Aliment et mode de cuisson modifiés : « Mettre à jour les recettes » (nouvelle version en interne), message
  « {n} recette(s) mise(s) à jour. ».

## 4. Brouillons

- Contenu : nom, lien, ingrédient, assaisonnement ou mode de cuisson (`isEmptyDraft`, même critère que le formulaire).
  La catégorie seule ne compte pas.
- Écriture continue (SPEC-v1.1 §6.1) inchangée, sauf : formulaire sans contenu, brouillon retiré au lieu d'être écrit.
- Nouvelle recette, « Supprimer » (bandeau de brouillon restauré, ou « Supprimer le brouillon » à côté de « Créer la
  recette ») : confirmation, brouillon supprimé, écran quitté (retour à l'écran appelant, sinon au catalogue).
  Recette existante, « Abandonner » : inchangé (formulaire revenu à la recette).
- Catalogue : bouton ✕ par brouillon de nouvelle recette, avec confirmation.
- Purge au démarrage : brouillons de plus de 30 jours, brouillons vides (les « Sans nom » d'avant la v1.19) et
  brouillons d'une recette supprimée.
- Correction : l'état « brouillon en base » n'était jamais marqué après une écriture (résultat `void` lu comme un
  échec) ; revenir au contenu de la recette ne retirait pas le brouillon écrit pendant la même visite.

## 5. Supprimées récemment (v1.19.1)

Besoin : retrouver une recette supprimée par erreur, ou la consulter.

- Catalogue : lien « 🗑️ Supprimées récemment (n) » en bas, s'il y en a. Route `/recettes-supprimees`.
- Liste : recettes supprimées depuis moins de 30 jours (`TRASH_DAYS`, `recentlyDeleted`), plus récentes d'abord :
  emoji de catégorie, nom, « Supprimée il y a … », kcal de la recette, bouton « Restaurer ». Liste vide : « Aucune
  recette supprimée récemment. ».
- Fiche d'une recette supprimée (`/recette/<id>`, depuis la liste avec retour vers elle, ou « Voir la recette » du
  Jour) : nom, bandeau « Supprimée il y a …. Les journées où elle figure la gardent. » avec « Restaurer », ingrédients
  (quantité, rôle, interchangeable), cuisson, assaisonnement, kcal et macros, lien de la préparation. Pas de
  modification avant restauration.
- `recipes.restore(id)` : retire `deleted_at`, `updated_at` strictement après la suppression (la restauration gagne
  à la synchronisation, foyer compris). Sans effet sur une recette non supprimée ; inconnue refusée. Le brouillon
  supprimé avec la recette n'est pas restauré.
- Au-delà de 30 jours : hors de la liste, mais la recette reste en base (journées) et restaurable depuis sa fiche.
- Confirmation de suppression : « « {nom} » disparaît des recettes ; tu la retrouves 30 jours dans « Supprimées
  récemment ». Les journées où elle figure la gardent. ».
