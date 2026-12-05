# Mise en service du compte en ligne (Supabase)

Guide de [SPEC-v1.5.md](../SPEC-v1.5.md) §7, complété par [SPEC-v1.6.md](../SPEC-v1.6.md) (foyer) et [SPEC-v1.7.md](../SPEC-v1.7.md) (compte obligatoire, base commune des produits). Depuis la v1.7, l'app ne se construit plus sans ces étapes.

Contenu du dossier :

```
migrations/                 schéma : entities, push_entities, delete_account, off_products, api_usage (1) ;
                            foyers, invitations, profils, entités par propriétaire (2) ;
                            base commune des produits : products, scans, propositions, recherche (3) ;
                            durcissement : quotas, texte sûr, droits par défaut, consentement (4)
functions/off-product/      Edge Function du code-barres (proxy Open Food Facts)
tests/                      tests SQL (npm run test:db), sur un Postgres local
```

Les points marqués **(à vérifier)** n'ont pas pu être contrôlés sur un vrai projet ni dans la documentation
en ligne de Supabase au moment de l'écriture : l'interface du tableau de bord change souvent.

## 1. Créer le projet

1. <https://supabase.com/dashboard> → *New project*.
2. **Région UE** : *Central EU (Frankfurt)* ou *West EU (Paris)*. Les journées alimentaires sont des données de santé
   (RGPD art. 9) : hébergement dans l'UE.
3. Mot de passe de la base : fort, rangé dans un gestionnaire de mots de passe (utile pour `supabase db push`).
4. Si l'assistant propose « Automatically expose new tables » (Data API), la case peut rester décochée :
   la migration accorde elle-même les droits nécessaires, et rien de plus.

### Offre

| | Gratuite | Pro (25 $/mois) |
| --- | --- | --- |
| Usage | essais, usage personnel | dès que l'app sert à d'autres personnes |
| Inactivité | projet suspendu après une semaine sans activité (réactivation manuelle) | jamais suspendu |
| Sauvegardes | aucune sauvegarde téléchargeable **(à vérifier)** | quotidiennes, conservées 7 jours ; restauration à un instant donné en option |

Depuis la v1.7, il n'y a plus d'export dans l'app : la base Supabase est la seule sauvegarde des utilisateurs (les appareils en gardent une copie). Pour d'autres personnes que vous, l'offre Pro et ses sauvegardes quotidiennes sont recommandées.

## Déploiement par GitHub Actions (sans ligne de commande)

Le workflow `.github/workflows/supabase.yml` exécute les étapes 2 et 4 ci-dessous sur les serveurs de GitHub, depuis un téléphone.
Il ne règle pas l'authentification (étape 3 : longueur du code et modèles d'e-mail), à faire dans le tableau de bord.

1. Jeton d'accès Supabase : <https://supabase.com/dashboard/account/tokens>, portée limitée à ce projet, expiration 30 jours.
   Droits requis par les commandes du workflow (relevés dans l'aide de la CLI 3.5.0) :
   - lecture du projet : `project_admin_read`, `projects_read` ;
   - base de données : `database_write`, `database_pooling_config_read` ;
   - fonctions : `edge_functions_write`, `edge_functions_read`, `edge_functions_secrets_write`.
   Facultatifs : `database_network_bans_read` et `database_network_bans_write` (la CLI peut lever un blocage d'IP), lecture des branches
   (`branching_production_read`, rubrique Infrastructure and delivery) si une erreur de branche apparaît. Rien d'autre.
2. GitHub : *Settings → Secrets and variables → Actions → Secrets* :
   - `SUPABASE_ACCESS_TOKEN` : le jeton ;
   - `SUPABASE_DB_PASSWORD` : le mot de passe de la base, choisi à la création du projet ;
   - `OFF_CONTACT` : contact placé dans le User-Agent envoyé à Open Food Facts (adresse e-mail ou site ; visible d'Open Food Facts).
3. Onglet *Actions* → *Supabase* → *Run workflow* (branche `main`). Il applique les migrations, déploie `off-product` et pose
   `OFF_CONTACT` et `ALLOWED_ORIGINS` (`https://<propriétaire>.github.io`). Rejouable sans risque : seules les migrations
   nouvelles sont appliquées.
4. Jeton expiré ou plus nécessaire : le révoquer sur la même page Supabase et supprimer le secret GitHub. L'app en ligne n'en dépend pas.

Non vérifié : `db push` depuis GitHub (la connexion directe à la base est en IPv6 seulement sur l'offre gratuite, la CLI doit passer
par le pooler) ; si l'étape échoue, coller `migrations/*.sql` dans le *SQL Editor* (étape 2, sans CLI).

## 2. Appliquer les migrations

Avec la [CLI Supabase](https://supabase.com/docs/guides/cli) :

```sh
npx supabase login
npx supabase link --project-ref <ref>    # <ref> : dans l'URL du projet, https://<ref>.supabase.co
npx supabase db push --remote            # applique supabase/migrations/*.sql dans l'ordre (sans --remote : base locale, CLI 3.x)
```

Si la CLI réclame un `supabase/config.toml`, `npx supabase init` le crée (sans secret, il peut être versionné).

Sans CLI : *SQL Editor* → coller le contenu de chaque fichier de `migrations/`, dans l'ordre des noms, puis *Run*.
Une migration ne s'applique qu'une fois.

Vérifications après coup (*Table Editor*) : `entities`, `off_products` et `api_usage` affichent « RLS enabled » ;
*Database → Functions* liste `push_entities`, `delete_account`, `entities_before_write`.

### Migration 2 : foyer (v1.6)

`migrations/20261206000000_households.sql`, appliquée par le workflow *Supabase* (ou `db push`) comme la première,
**avant** de déployer l'app v1.6. Rien d'autre à configurer : pas de secret, pas de réglage du tableau de bord.

- `entities` est migrée en place, sans recopie : `user_id` devient `owner_id` (l'utilisateur, ou un foyer pour le
  catalogue partagé), la clé étrangère vers `auth.users` disparaît, la clé primaire et l'index suivent le renommage
  (`(owner_id, kind, id)`, `entities_owner_seq`). Colonne `updated_by` ajoutée (remplie avec le propriétaire pour les
  lignes existantes, sans changer leur `seq` : aucun appareil ne retélécharge tout). Déclencheur, politiques RLS,
  `push_entities` et `delete_account` remplacés.
- Nouvelles tables (RLS, aucune écriture directe sauf `profiles`) : `households`, `household_members`,
  `household_invites` (codes hachés), `join_attempts`, `profiles`. Nouvelles fonctions : `create_household`,
  `create_invite`, `join_household`, `leave_household`, `remove_member`, `rename_household`, `my_household`,
  `household_members`, `my_household_id` (lue par RLS).
- Déclencheur `repeat_on_user_deleted` sur `auth.users` : un compte supprimé depuis le tableau de bord quitte son foyer
  et perd ses données, comme avec la cascade de la migration 1. Si le projet refuse ce déclencheur, la migration passe
  quand même avec un avertissement (`delete_account` fait le ménage de lui-même) ; supprimer alors les comptes depuis l'app.
- Utilise `pgcrypto` (`extensions.gen_random_bytes`, `extensions.digest`), installée d'office par Supabase dans le
  schéma `extensions` ; la migration l'installe là si elle manque.
- L'app v1.5 encore installée continue de fonctionner (envoi sans propriétaire, lecture par curseur global).

Codes d'erreur propres à l'app (SQLSTATE `RPE01` à `RPE11`) : en tête de la migration.

### Migration 4 : durcissement (v1.8)

`migrations/20261208000000_hardening.sql`, appliquée comme les précédentes. Rien à configurer. Codes d'erreur
`RPE01` à `RPE14` : en tête de la migration.

- **Quotas par propriétaire** (compte ou foyer) sur `entities` : 20 000 lignes ou 20 Mio de données au plus, au-delà
  l'écriture est refusée (`RPE14`, « Espace du compte plein »). Les compteurs sont dans `owner_usage` (RLS sans politique,
  lisible par `service_role` seulement), initialisés depuis les lignes existantes et tenus par un déclencheur après
  écriture (`entities_usage`, `security definer`, non appelable par l'API : un client ne peut pas fausser son compteur).
  Les suppressions (compte, foyer, catalogue déplacé) les décrémentent. Pour relever ou lever une limite : modifier les
  constantes en tête de `entities_usage` dans une nouvelle migration. Consulter l'usage : `select * from public.owner_usage
  order by byte_count desc` (*SQL Editor*).
- **Texte sans caractères trompeurs** : les caractères de contrôle et les caractères Unicode invisibles ou de direction
  (U+200B à U+200F, U+202A à U+202E, U+2060 à U+2064, U+2066 à U+2069, U+FEFF) sont refusés dans les noms de produits
  proposés (`RPE13`), de foyers et de profils (`RPE11`), et retirés des produits venus d'Open Food Facts. Les lignes
  existantes sont nettoyées par la migration, puis des contraintes de table (`products`, `product_proposals`, `households`,
  `profiles`) empêchent leur retour, y compris pour une écriture directe depuis le tableau de bord.
- **Droits par défaut** : `alter default privileges` retire à `anon` et `authenticated` les droits que Supabase accorde
  d'office aux objets créés ensuite dans `public` (tables, séquences, fonctions). Les migrations accordent toujours
  explicitement. Le droit d'exécution de `PUBLIC` sur les fonctions est un réglage global de Postgres, non modifié :
  chaque migration continue de révoquer explicitement. `api_usage_id_seq` est fermée à `anon` et `authenticated`.
- **Consentement aux données de santé** (RGPD art. 9, 2, a) : table `privacy_consents` (RLS, aucun droit direct), fonctions
  `accept_privacy(version)` (format `AAAA-MM-JJ`, date valide, enregistre ou remplace) et `my_privacy_consent()` (version
  acceptée par l'appelant, ou `null`), exécutables par `authenticated` seulement. Supprimée avec le compte (cascade).
- `pg_graphql` et les extensions gérées par Supabase ne sont pas touchées.

## 3. Authentification par code à usage unique

*Authentication → Sign In / Providers → Email* **(emplacements à vérifier)** :

- **Email** activé ; *Allow new users to sign up* activé (les comptes sont créés à la première connexion).
- **Email OTP Length : 6** (l'app annonce un code à 6 chiffres ; les projets récents proposent 8 par défaut **(à vérifier)**,
  l'app accepte de 6 à 10 chiffres).
- **Email OTP Expiration** : 600 s (10 min) suffit.
- *Confirm email* : sans effet sur ce parcours (la saisie du code confirme l'adresse).

*Authentication → Emails → Templates* : le code n'est envoyé que si le modèle contient `{{ .Token }}`. Sans lui,
l'e-mail contient un lien magique, inutilisable dans l'app installée sur iOS (SPEC-v1.5 §3.2). Modifier **Magic Link**
et **Confirm signup** (un nouvel utilisateur peut recevoir ce dernier **(à vérifier)**), par exemple :

```html
<h2>Votre code RepEAT</h2>
<p>Saisissez ce code dans l'app : <strong style="font-size: 1.5em; letter-spacing: 0.2em">{{ .Token }}</strong></p>
<p>Il expire dans 10 minutes. Si vous n'avez rien demandé, ignorez cet e-mail.</p>
```

Sujet : « Votre code RepEAT ». Ne pas laisser `{{ .ConfirmationURL }}` dans ces modèles.

### Envoi des e-mails (SMTP)

Le service d'e-mail intégré de Supabase n'envoie qu'aux adresses des membres de l'équipe du projet, environ
2 e-mails par heure, sans garantie : il ne sert qu'aux essais. Pour d'autres utilisateurs, configurer un SMTP
(*Authentication → Emails → SMTP Settings*) : Brevo, Resend, Postmark, Scaleway TEM (UE)… avec un domaine vérifié
(SPF, DKIM). Puis relever la limite *Authentication → Rate Limits → emails per hour* (ex. 30).

### Limites de débit

*Authentication → Rate Limits* : garder les valeurs par défaut pour la vérification des codes (protection contre
l'essai de tous les codes) ; envoi d'e-mails selon le fournisseur SMTP.

### Réserver l'app à des invités (facultatif)

Désactiver *Allow new users to sign up*, puis *Authentication → Users → Invite user* pour chaque personne.
Une adresse inconnue reçoit alors dans l'app « Cette adresse n'est pas autorisée à créer un compte. »
Le modèle **Invite user** doit lui aussi contenir `{{ .Token }}`, ou la personne invitée se connecte simplement
ensuite avec son adresse dans l'app **(à vérifier)**.

### URL du site

*Authentication → URL Configuration* :

- *Site URL* : `https://<utilisateur>.github.io/RepEAT/`
- *Redirect URLs* : la même. Le parcours par code n'utilise aucune redirection ; ces valeurs évitent seulement
  des liens vers `localhost` dans les e-mails.

## 4. Edge Function `off-product` (code-barres)

```sh
npx supabase secrets set OFF_CONTACT="contact@exemple.fr" ALLOWED_ORIGINS="https://<utilisateur>.github.io"
npx supabase functions deploy off-product
```

- `OFF_CONTACT` (obligatoire) : contact placé dans le User-Agent exigé par Open Food Facts ; sans lui la fonction répond 500.
- `ALLOWED_ORIGINS` : origines autorisées (CORS), séparées par des virgules. Pour le développement, ajouter
  `http://localhost:5173,http://localhost:4173`.
- `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` sont fournies automatiquement à la fonction : ne pas les définir.
- La vérification du JWT reste activée (défaut) : seul un utilisateur connecté peut appeler la fonction.

## 5. Construire l'app avec le compte

*Project Settings → API Keys* : copier l'URL du projet et la clé **publishable** (`sb_publishable_…`).
Jamais la clé secrète (`sb_secret_…`) ni `service_role` : elles contournent RLS.

GitHub : *Settings → Secrets and variables → Actions → Variables* (variables, pas secrets : ces valeurs sont publiques,
elles finissent dans le JavaScript servi) :

- `VITE_SUPABASE_URL` = `https://<ref>.supabase.co`
- `VITE_SUPABASE_PUBLISHABLE_KEY` = `sb_publishable_…`

Le workflow `ci.yml` les passe à `npm run build`. Le prochain push sur `main` déploie l'app avec la section
Réglages → Compte, et la Content Security Policy autorise alors l'origine Supabase (`connect-src`).

En local : un fichier `.env.local` (ignoré par git) avec les deux mêmes variables, puis `npm run dev` ou `npm run build`.

## 6. Rotation des clés

- **Clé publishable** : *API Keys* → créer une nouvelle clé publishable, mettre à jour la variable GitHub, pousser
  sur `main`, attendre que les appareils aient pris la mise à jour (bannière « Nouvelle version disponible »),
  puis supprimer l'ancienne clé. Une app restée sur l'ancienne version ne se synchronise plus jusqu'à sa mise à jour ;
  ses données locales ne sont pas touchées.
- **Clé secrète / service_role** : jamais dans le dépôt ni dans le front ; l'Edge Function la reçoit automatiquement.
  En cas de fuite : créer une nouvelle clé secrète, supprimer la compromise, redéployer la fonction **(à vérifier :
  quelle clé est injectée dans `SUPABASE_SERVICE_ROLE_KEY` après la migration vers les nouvelles clés)**.
- **Clés de signature des JWT** : *Project Settings → JWT Keys*, rotation sans coupure (clé de secours, puis bascule) ;
  les sessions en cours se renouvellent d'elles-mêmes.

## 7. Exploitation

- **Suppression d'un compte** : en libre-service dans l'app (Réglages → Compte → Supprimer mon compte), qui fait
  quitter le foyer (le catalogue partagé reste aux autres membres ; dernier membre : foyer supprimé), puis efface ses
  entités, son profil, son usage de l'API, ses scans et propositions de produits, et l'utilisateur. Les produits de la
  base commune restent, sans lien avec lui. Depuis le tableau de bord : *Authentication → Users*
  → *Delete user*, même nettoyage (déclencheur sur `auth.users`).
- **Projet suspendu** (offre gratuite) : *Restore project* dans le tableau de bord ; l'app continue hors ligne entre-temps
  et rattrape la synchronisation ensuite.
- **Journaux** : la fonction ne journalise ni e-mail ni jeton, seulement le code-barres et le statut.
- **Base commune des produits** : pas de modération dans l'app. Un produit proposé fantaisiste se corrige ou se supprime
  dans *Table Editor → products* (supprimer la ligne supprime aussi ses scans ; supprimer aussi ses lignes dans
  `product_proposals`, sinon la prochaine proposition le recrée).
- **Demande d'accès RGPD** (plus d'export dans l'app) : *SQL Editor*, `select kind, data from public.entities where
  owner_id = '<user_id>'` (et `owner_id = '<household_id>'` pour le catalogue de son foyer).

## 8. Tests SQL

```sh
npm run test:db
```

`security_lint.test.sql` vérifie des invariants sur tout le schéma `public` (RLS partout, rien pour `anon`, `search_path` des
fonctions `security definer`, listes blanches des fonctions et des droits de `authenticated`) : un nouvel objet exposé à
l'API doit y être ajouté en connaissance de cause. `upgrade_hardening.test.sql` applique la migration 4 sur des données
existantes (compteurs, nettoyage du texte).

Chaque fichier `tests/*.test.sql` tourne dans une base neuve : `tests/bootstrap.sql` (rôles `anon`, `authenticated`,
`service_role`, schéma `auth` minimal qui imite Supabase, `pgcrypto` dans le schéma `extensions`), les migrations,
puis le test. `upgrade.test.sql` (première ligne `-- migrations avant : …`) ne reçoit que la migration 1, écrit des
données comme l'app v1.5, puis applique lui-même la migration 2 : elle vérifie que les lignes de production survivent. Serveur : `PG_TEST_URL`
(URL d'un superutilisateur), sinon un cluster jetable créé avec `initdb` (Postgres 16 installé localement).
Sans Postgres, les tests sont ignorés avec un message ; la CI (`PG_TEST_REQUIRED=1`, conteneur `postgres:16`) les rend obligatoires.

Ce que les tests ne couvrent pas : le vrai `auth` de Supabase (GoTrue), PostgREST et ses codes HTTP, les droits
par défaut d'un projet réel. À contrôler à la main après la première mise en service : connexion par code,
synchronisation entre deux appareils, suppression du compte ; foyer : création, invitation et arrivée d'un second
compte, catalogue partagé entre les deux, départ ; v1.7 : ouverture hors ligne d'une app déjà connectée, scan d'un
produit (il apparaît ensuite dans la recherche d'un autre compte), produit inconnu créé puis confirmé par un second compte.
