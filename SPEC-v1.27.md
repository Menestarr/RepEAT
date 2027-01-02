# SPEC v1.27 : semaine type, quantités à acheter, envoi à Claude

Suite de [SPEC-v1.11.md](SPEC-v1.11.md) §2. Serveur : migration 19. Dexie : version 7. Format du client inchangé.

Besoin : prévoir une fois les repas d'une semaine, les retrouver chaque semaine, et en tirer un panier livré.

## 1. Semaine type

- Écran `#/semaine-type` (Jour → ⋯, ou Réglages). Une par compte, personnelle.
- Création : « En faire ma semaine type » depuis une semaine remplie (proposée : la plus remplie à la main).
- Un jour : ajuster une journée, puis ⋯ → « Enregistrer comme lundi type ».
- Génération : d'aujourd'hui au dimanche de la semaine suivante, à l'ouverture, au retour au premier plan et après
  chaque écriture. Journées en brouillon ordinaires : courses, feuille et foyer les lisent sans changement.

### 1.1 Ce qui n'est jamais écrasé

| Journée existante | Semaine type modifiée, ou recette modifiée |
|---|---|
| générée, future, non retouchée | suit |
| retouchée, saisie à la main, validée | gardée |
| aujourd'hui | gardée |
| supprimée depuis la création de la semaine type | pas recréée ; « Comme lundi type » la remet à la demande |

- Retouchée : ses entrées ne correspondent plus à `week_hash`, l'empreinte des entrées générées. Une app v1.26 qui
  modifie la journée est donc détectée aussi.
- Jour vidé dans la semaine type : journée vide, pas supprimée (une suppression empêcherait de la remplir à nouveau).
- Recettes : version courante, comme « Comme hier » (quantités saisies perdues si la recette change). Supprimées : omises.
- Arrêt : semaine type et journées futures non retouchées supprimées.

### 1.2 Plusieurs appareils

- Identifiant d'une journée générée : celui de la semaine type, date à la place des 8 derniers chiffres.
- `updated_at` d'une journée générée : date de la source la plus récente (semaine type, recette, aliment), jamais
  l'heure de génération. Une retouche est donc toujours plus récente et l'emporte.
- Deux journées à la même date : la saisie ou retouchée passe avant la générée, puis la plus récente.

## 2. Quantités à acheter

Dans l'ordre, depuis la quantité prévue (comestible) :

1. placard déduit ;
2. aliment à l'unité : pièces entières, arrondi supérieur ;
3. aliment au poids : divisé par la part comestible (`edible_pct`, fiche de l'aliment, 100 % par défaut).

- Placard : saisi à la main, tel qu'acheté ; sa date est affichée. Il ne baisse pas tout seul.
- Coches et placard : entité `pantry` (id = aliment), partagée par le foyer. Une coche vaut pour une période exacte.
- Liste « Moi » d'un membre d'un foyer : coches locales à l'appareil (v1.11), pour ne pas cocher celles des autres.

## 3. Envoi à Claude

- « Envoyer à Claude pour Carrefour » : feuille de partage, sinon copie. Articles non cochés, règles d'achat, code postal
  et préférences (réglages locaux à l'appareil, jamais synchronisés).
- Claude, connecteur Carrefour activé par l'utilisateur, prépare le panier. Créneau et paiement : sur Carrefour.fr.
- RepEAT n'appelle ni Claude ni Carrefour.

## 4. Limites connues

- Connecteur non testé de bout en bout **(à vérifier)** : arrivée du panier dans le compte Carrefour.
- La génération demande d'ouvrir l'app : aucune journée n'est créée côté serveur.
- Poids cuit : la liste garde le poids prévu ; le message demande à Claude de convertir.
- Pas de taille de paquet, pas de tri par rayon.

## 5. Données et migration

- `weekPlans` (personnel) : `days`, 7 listes d'entrées du jour, lundi d'abord. `pantry` (catalogue) : `stock`, `bought`.
- `days.week_hash`, `foods.edible_pct` : optionnels.
- App v1.26 : ignore les deux types, garde les champs inconnus. Migration avant l'app.
