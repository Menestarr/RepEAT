# SPEC v1.21 : administration de l'import depuis un lien

Suite de [SPEC-v1.20.md](SPEC-v1.20.md) et de [SPEC-v1.17.md](SPEC-v1.17.md) §11 (liste des comptes autorisés).
Dexie : inchangé. Format du client inchangé. Serveur : migration 14, Edge Function `reel-admin`.

Besoin : gérer la liste des comptes autorisés depuis l'app, sans SQL.

## 1. Administrateurs

- Désignés par le secret `ADMIN_EMAILS` de la fonction (adresses séparées par des virgules, points-virgules ou espaces ;
  casse ignorée ; entrées invalides ignorées). Vide ou absent : personne.
- Workflow *Supabase* : secret GitHub `ADMIN_EMAILS` posé avec l'import (`VITE_REEL_IMPORT=1`) ; vide, retiré du projet.
- Un compte est administrateur si son adresse est **confirmée** (`email_confirmed_at`) et figure dans la liste.
- Pas de table ni de rôle en base : changer d'administrateur passe par le secret et une relance du workflow.

## 2. Edge Function `reel-admin`

- `POST`, JWT obligatoire, CORS limité à `ALLOWED_ORIGINS`. Journal : action, résultat, statut ; jamais d'adresse.
- `status` : `{admin}` pour tout compte connecté.
- Administrateurs seulement (403 `not_admin` « Réservé aux administrateurs. » sinon, sans accès à la base) :
  - `list` : `{entries: [{email, note, added_at}]}` ;
  - `grant {email, note?}` : `{outcome: 'added' | 'exists'}` ; aucun compte avec cette adresse : 404 `unknown`
    « Aucun compte avec cette adresse : la personne doit d'abord se connecter une fois à l'app. » ;
  - `revoke {email}` : `{removed}`.
- Validation : adresse (forme, 254 caractères au plus, minuscules), note (caractères de contrôle retirés, espaces
  repliés, 200 caractères au plus). 400 `email` ou `note` sinon.

## 3. Base (migration 14)

- `reel_admin_list()`, `reel_admin_grant(email, note)`, `reel_admin_revoke(email)` : security definer, `search_path`
  vide, exécutables par `service_role` seulement (lecture de `auth.users`, que l'API n'expose pas). Adresse comparée
  sans la casse. Ajout d'un compte déjà présent : note inchangée.

## 4. App

- Réglages : carte « Administration » (lien « Gérer ») pour les administrateurs. Statut demandé au serveur à chaque
  ouverture de Réglages ; dernière réponse gardée par compte (`repeat-admin`) ; réseau : réponse gardée ; fonction absente
  (404) : non.
- Écran `#/admin` : formulaire « Adresse e-mail », « Note (facultatif, visible ici seulement) », « Autoriser » ; liste
  « Comptes autorisés (n) » (adresse, note, date d'ajout), « Retirer » avec confirmation. Non administrateur : « Réservé
  aux administrateurs. ». Le serveur vérifie chaque action ; l'app ne fait qu'afficher.

## 5. Sécurité

- Seule la fonction lit les adresses des comptes, et seulement pour un administrateur.
- Un administrateur peut savoir si une adresse a un compte (réponse `unknown`) : acceptable, il exploite le service.

## 6. Tests

- Vitest (`tests/v121.test.ts`) : adresses, secret, note, entrées de liste, appels (statut, liste, ajout, retrait,
  erreurs, hors ligne).
- SQL (`reel_admin.test.sql`) : fonctions refusées à `authenticated` et `anon`, ajout (casse ignorée, déjà présent,
  inconnu), note bornée, liste, retrait.
- Fonction : banc local (statut, liste, ajout normalisé, erreurs, adresse non confirmée, non administrateur refusé sans
  appel à la base, origine refusée).
