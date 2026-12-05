# SPEC v1.6 : foyer (catalogue partagé), profil, sécurité du compte

Suite de [SPEC-v1.5.md](SPEC-v1.5.md). Export local : schéma 4 inchangé. Serveur : migration 2. Dexie : inchangé (seul le contenu de `syncState` évolue).

Le besoin d'origine (SPEC §1) : deux personnes, un catalogue commun, des journées personnelles. Jusqu'ici le catalogue se partageait par fichier. La v1.6 le partage par le compte.

## 1. Concepts

- **Foyer** : groupe de comptes (8 au plus) qui partagent le **catalogue** : aliments, recettes, versions de recettes. Un compte appartient à un foyer au plus.
- Les **phases, journées et modèles** restent personnels, toujours.
- **Propriétaire d'une entité** (`owner_id`) côté serveur : l'utilisateur (données personnelles, et catalogue hors foyer) ou le foyer (catalogue d'un membre de foyer).
- Rôles : `owner` (créateur, ou membre promu) et `member`. Le propriétaire invite, renomme, retire un membre. Tout membre invite, quitte.

## 2. Données serveur (migration 2)

### 2.1 Entités

- `entities.user_id` devient `owner_id` (uuid, sans clé étrangère : utilisateur ou foyer). Clé primaire `(owner_id, kind, id)`. Lignes existantes inchangées (`owner_id` = l'utilisateur).
- `updated_by uuid` : dernier auteur (`auth.uid()`), posé par le déclencheur. Affichage éventuel, audit.
- Déclencheur `entities_before_write` (invariants v1.5 conservés) :
  - verrou consultatif par **propriétaire** (et non plus par utilisateur) : les `seq` d'un propriétaire deviennent visibles dans l'ordre croissant, même avec plusieurs membres qui écrivent ;
  - propriétaire = foyer : `kind` ∈ catalogue, et l'auteur en est membre ; propriétaire = utilisateur : `owner_id = auth.uid()`.
- RLS : lecture et écriture si `owner_id = auth.uid()` ou `owner_id` ∈ foyers de l'utilisateur. Toujours aucune politique `delete`.
- `push_entities(changes jsonb)` : même signature. Chaque élément peut porter `owner` ; absent : `auth.uid()` (compatibilité avec l'app v1.5 déjà installée). Lot trié par propriétaire avant écriture (ordre des verrous constant, pas d'interblocage).
- Curseur **par propriétaire** : `where owner_id = $owner and seq > $cursor order by seq`. Un curseur global sauterait des lignes entre deux propriétaires écrits en parallèle. Index `(owner_id, seq)`.

### 2.2 Foyers

```
households(id uuid pk, name text 1..40, created_at)
household_members(household_id, user_id unique, role 'owner'|'member', joined_at)
household_invites(code_hash bytea pk, household_id, created_by, expires_at, used_by, used_at)
join_attempts(user_id, at)
profiles(user_id pk → auth.users on delete cascade, display_name text 1..40)
```

- RLS sur toutes. Aucun accès direct en écriture aux foyers, membres et invitations : tout passe par des fonctions `security definer` (`search_path` vide), qui vérifient l'appelant.
- `profiles` : lecture par soi et par les membres de son foyer ; écriture par soi. Les membres ne voient jamais l'e-mail des autres : seulement le nom affiché.

### 2.3 Fonctions

- `create_household(name)` : refus si déjà membre d'un foyer. Crée le foyer, l'appelant en `owner`. Son catalogue personnel serveur passe dans le foyer (même transfert que `join_household`).
- `create_invite()` : membre requis. Code de 10 caractères (alphabet Crockford base 32, sans I L O U, ~50 bits) tiré de `gen_random_bytes`, valable 24 h, usage unique. Seul `sha256(code)` est stocké. Renvoie le code en clair une fois. 5 invitations actives au plus par foyer.
- `join_household(code)` :
  - limite : 10 tentatives par heure et par utilisateur (`join_attempts`), échecs compris ;
  - refus si déjà membre, code inconnu, expiré, déjà utilisé, ou foyer complet (8) ;
  - ajoute le membre, marque l'invitation utilisée ;
  - **transfère les lignes de catalogue personnelles de l'appelant dans le foyer** (dernière écriture gagnante, versions en insertion seule), puis les supprime de son espace personnel : des copies personnelles périmées resteraient sinon visibles par un ancien client. Une simple suppression perdrait les entités dont aucun appareil n'a de copie (appareil neuf qui rejoint avant sa première récupération, seul appareil effacé) ; ses appareils les renvoient quand même au foyer (§3.2), sans effet si elles y sont déjà.
  - code refusé (inconnu, expiré, déjà utilisé) : la fonction renvoie `false` au lieu de lever une erreur, sinon la tentative serait annulée avec la transaction et ne compterait pas dans la limite. Les autres refus sont des erreurs (§2.4).
- `leave_household()` : retire l'appelant. Propriétaire qui part : le membre le plus ancien devient propriétaire. Dernier membre : le foyer est supprimé et son catalogue serveur passe dans l'espace personnel du partant (rien ne dépend alors de la copie de l'appareil).
- `remove_member(user_id)` : propriétaire seulement, pas soi-même.
- `rename_household(name)` : propriétaire seulement.
- `my_household()` : `{ id, name, role }` ou rien. Appelé à chaque synchronisation.
- `household_members()` : membres de son foyer : `user_id`, nom affiché (ou null), rôle, date d'arrivée.
- `delete_account()` (remplacée) : quitte le foyer (mêmes règles que `leave_household`, sauf le dernier membre : catalogue du foyer supprimé), supprime ses entités personnelles, puis l'utilisateur. Plus de clé étrangère sur `entities` : un déclencheur sur `auth.users` fait le même nettoyage pour une suppression depuis le tableau de bord.

### 2.4 Codes d'erreur

SQLSTATE propres à l'app, traduits en français par le client : `RPE01` horloge en avance, `RPE02` déjà membre d'un foyer, `RPE03` pas membre de ce foyer (aussi : envoi vers un foyer quitté, le client relit alors le foyer et réessaie), `RPE04` réservé au propriétaire, `RPE06` foyer complet, `RPE07` trop de tentatives, `RPE08` trop d'invitations en cours, `RPE09` type personnel dans un foyer, `RPE10` membre impossible à retirer, `RPE11` nom invalide.

## 3. Client

### 3.1 Routage

- Catalogue (`foods`, `recipes`, `recipeVersions`) → propriétaire = foyer si membre, sinon l'utilisateur. Personnel (`phases`, `days`, `templates`) → l'utilisateur.
- Le propriétaire est choisi **à l'envoi** (pas dans la file) : une modification faite hors ligne avant d'entrer dans un foyer part dans le foyer.
- `RemoteStore` : `push(changes)` avec `owner` par élément ; `pull(owner, after, limit)` ; `household()` (= `my_household()`).
- `syncState` : `household_id` (dernier foyer connu, ou null) et un curseur par propriétaire (`cursor:<owner_id>`). L'ancien `cursor` devient `cursor:<user_id>` à la première synchronisation v1.6.

### 3.2 Changement de foyer, détecté à chaque synchronisation

Avant l'envoi, `household()` est comparé à `syncState.household_id` :

- **Entrée** (null → F) : toutes les entités locales du catalogue entrent dans la file ; curseur de F à 0. L'envoi les pousse dans F, la récupération ramène le catalogue des autres membres. Les deux catalogues fusionnent (union par id, dernière écriture gagnante) : deux « Riz » créés séparément restent deux aliments (pas de fusion par nom, l'utilisateur archive le doublon).
- **Sortie** (F → null, départ ou retrait) : le catalogue local, y compris ce que les autres membres ont créé, reste sur l'appareil et devient le catalogue personnel : tout entre dans la file, vers l'utilisateur. Curseur de F oublié.
- **Changement** (F → G) : sortie puis entrée.
- Réponse en erreur : pas de synchronisation (on ne devine pas le propriétaire).
- Pendant l'appartenance à un foyer, le catalogue reçu du propriétaire « utilisateur » est ignoré (copies périmées écrites par une app v1.5) ; son curseur avance quand même.

### 3.3 Interface (Réglages → Compte)

- **Profil** : « Nom affiché » (vu par les membres du foyer), enregistré à la validation.
- **Foyer** :
  - sans foyer : explication (partagé : aliments et recettes ; personnel : phases, journées, modèles), « Créer un foyer » (nom), « Rejoindre avec un code » (saisie insensible à la casse, espaces et tirets ignorés) ;
  - avec foyer : nom, membres (nom affiché, rôle, « vous »), « Inviter » (code affiché en grand, expiration, bouton Partager via `navigator.share` avec texte « Code d'invitation RepEAT : XXXXX-XXXXX, valable 24 h », sinon copie), « Quitter le foyer » (confirmation qui dit ce qui reste sur l'appareil), propriétaire : « Renommer », « Retirer » par membre (confirmation).
  - avant de rejoindre : avertissement que le catalogue de l'appareil sera partagé avec le foyer.
- **Sécurité** : « Se déconnecter des autres appareils » (`signOut({ scope: 'others' })`, confirmation).
- **Compte** : e-mail, date de création du compte.

### 3.4 Compatibilité

- L'app v1.5 installée continue de fonctionner après la migration : `push_entities` sans `owner` écrit chez l'utilisateur ; sa lecture (`select kind, id, data, seq … where seq > cursor`) reste valide. Elle verrait aussi le catalogue du foyer, sans le garantir (curseur global) : sans conséquence tant qu'elle se met à jour.
- Ordre de déploiement : migration serveur (workflow Supabase), puis app.

## 4. Sécurité

- Codes d'invitation : ~50 bits, 24 h, usage unique, stockés hachés, 10 tentatives par heure et par utilisateur : une attaque par essai est hors de portée.
- Un membre lit et modifie le catalogue du foyer, jamais les données personnelles d'un autre membre (RLS, testé).
- Les noms affichés et les noms de foyer sont du texte, jamais du HTML.
- Fonctions `security definer` : `search_path` vide, appelant vérifié, `revoke all` puis `grant execute` à `authenticated` seulement.

## 5. Tests

- SQL (`supabase/tests/`) : RLS du foyer (membre, non-membre, ancien membre, anonyme), données personnelles d'un membre invisibles aux autres, kinds personnels refusés dans un foyer, invitations (hachage, expiration, usage unique, limite d'invitations actives, limite de tentatives, foyer complet), départ (promotion, dernier membre), retrait, suppression de compte membre et dernier membre, curseur et verrou par propriétaire (concurrence entre deux membres), compatibilité de `push_entities` sans `owner`.
- Client (`tests/`, serveur simulé multi-propriétaires) : routage, entrée, sortie, changement de foyer, curseurs par propriétaire, migration de l'ancien curseur, convergence de deux membres qui modifient la même recette.

## 6. Hors v1.6

- Changement d'adresse e-mail : le modèle « Change email address » contient un lien par défaut, inutilisable dans l'app installée sur iOS. À faire avec un code, après personnalisation du modèle.
- Plusieurs foyers par compte, droits fins (lecture seule).
- Historique « modifié par » dans l'interface (`updated_by` est déjà stocké).

Suite : [SPEC-v1.7.md](SPEC-v1.7.md) (compte obligatoire, fin de l'export, base commune des produits).
