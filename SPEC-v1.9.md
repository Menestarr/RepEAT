# SPEC v1.9 : suivi du cycle menstruel

Suite de [SPEC-v1.8.md](SPEC-v1.8.md). Serveur : migration 5. Dexie : version 4.

## 1. Décisions

- Source du cycle : saisie manuelle (début des règles, durée moyenne), recopiée depuis l'app de suivi.
  Flo n'a pas d'API publique ; seuls des agrégateurs payants (Terra) y accèdent, et une PWA ne lit ni Apple Santé ni
  Health Connect. Écartés : agrégateur (tiers, payant, données de santé transmises), export RGPD de Flo (format non
  documenté), raccourci iOS via Santé (écriture de Flo vers Santé non fiable).
- Stockage : entités synchronisées sur le compte, personnelles (jamais dans un foyer), sans chiffrement de bout en bout
  (même modèle que la v1.8 §5). Consentement explicite distinct à l'activation.
- Affichage : carte de phase sur l'écran Jour ; détail dans une feuille.
- Contenu : document « Alimentation - cycle menstruel » fourni par l'utilisateur, repris sans ajout
  (`src/domain/cycleAdvice.ts`), fautes de frappe corrigées.

## 2. Phases (`src/domain/cycle.ts`)

- J1 = premier jour des règles. Document de référence, cycle de 28 jours : règles J1 à J6, folliculaire J7 à J13,
  ovulation J14 à J19, lutéale J20 à J28. Le document place J14 dans deux phases : J14 = ovulation.
- Autre durée L : phase lutéale de 14 jours (la plus stable) ; ovulation à partir de J(L − 14), jamais avant J7,
  fenêtre de 6 jours ; la phase folliculaire absorbe l'écart. Une phase vide est omise (L = 21 : pas de folliculaire).
- Durée retenue : mesurée entre deux débuts saisis (cycle terminé), sinon la durée moyenne déclarée (cycle en cours).
- Cycle en cours au-delà de L : `late` (phase lutéale prolongée, invitation à saisir les règles) jusqu'à 2 L, puis
  `stale` (aucune phase).
- Durée déclarée : entier de 21 à 45 jours. Début de règles : date valide, pas dans le futur, pas en double.

## 3. Données

```ts
type CycleSettings = { id; cycle_length?: number; consent_version: string; consented_at: string } & Timestamps;
type Period = { id; start_date?: string } & Timestamps;
```

- Suivi activé = un `CycleSettings` non supprimé. Sa création porte le consentement (`consent_version` =
  `PRIVACY_VERSION`). Aucun début de règles ne s'enregistre sans lui.
- Deux activations hors ligne sur deux appareils : les réglages les plus récents (`updated_at`, puis `id`) font foi.
- Suppression d'un début : tombstone sans `start_date`.
- Retrait du consentement (« Désactiver et effacer ») : tous les débuts et réglages deviennent des tombstones sans
  `start_date` ni `cycle_length` ; restent `consent_version`, `consented_at` et `deleted_at` (date du retrait).
  Propagé aux autres appareils comme toute suppression. Les sauvegardes chiffrées gardent les données 30 jours au plus.
- Validation (`entities.ts`) : `start_date` et `cycle_length` requis hors tombstone.
- Serveur, migration 5 : `entities_kind` accepte `cycleSettings` et `periods`. Le déclencheur refuse déjà tout type hors
  catalogue sous un propriétaire foyer (`RPE09`). Aucune fonction, aucun droit ajouté.
- Dexie version 4 : tables `cycleSettings`, `periods` ; curseurs de récupération remis à 0 (une app v1.8 sur un autre
  appareil du compte a pu ignorer ces types et avancer ses curseurs).

## 4. App

- Réglages → Cycle menstruel (`#/cycle`) : activation (date des dernières règles, durée, case de consentement),
  ajout et suppression de débuts, durée, bornes des phases, retrait du consentement.
- Écran Jour : carte « J3 · Règles » pour la date affichée (passée comprise), objectifs de la phase ; un appui ouvre la
  feuille : état hormonal, listes, « à limiter », antioxydants (toute phase), mention « pas un avis médical ».
  Données trop anciennes : invitation à saisir les dernières règles.
- Politique de confidentialité : données du cycle, finalité, consentement distinct, conservation, retrait.
  `PRIVACY_VERSION` = `2026-12-09` : le consentement général est redemandé à tous.

## 5. Limites

- Pas de synchronisation avec Flo : chaque nouveau cycle se saisit à la main.
- Pas de lien entre les repères et les recettes (pas de badge ni de tri des suggestions par phase). Levée en v1.12.
- Phases estimées par calendrier, sans mesure (température, tests d'ovulation).

## Suite

v1.10 : [SPEC-v1.10.md](SPEC-v1.10.md).
