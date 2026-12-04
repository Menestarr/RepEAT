# Mise en service du compte en ligne (Supabase)

Guide de [SPEC-v1.5.md](../SPEC-v1.5.md) §7. Sans ces étapes, l'app se construit et fonctionne sans compte, comme en v1.4.

Contenu du dossier :

```
migrations/                 schéma : table entities, push_entities, delete_account, off_products, api_usage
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

Quelle que soit l'offre, l'export complet de l'app (Réglages) reste la sauvegarde de l'utilisateur.

## 2. Appliquer les migrations

Avec la [CLI Supabase](https://supabase.com/docs/guides/cli) :

```sh
npx supabase login
npx supabase link --project-ref <ref>    # <ref> : dans l'URL du projet, https://<ref>.supabase.co
npx supabase db push                     # applique supabase/migrations/*.sql dans l'ordre
```

Si la CLI réclame un `supabase/config.toml`, `npx supabase init` le crée (sans secret, il peut être versionné).

Sans CLI : *SQL Editor* → coller le contenu de chaque fichier de `migrations/`, dans l'ordre des noms, puis *Run*.
Une migration ne s'applique qu'une fois.

Vérifications après coup (*Table Editor*) : `entities`, `off_products` et `api_usage` affichent « RLS enabled » ;
*Database → Functions* liste `push_entities`, `delete_account`, `entities_before_write`.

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

- **Suppression d'un compte** : en libre-service dans l'app (Réglages → Compte → Supprimer mon compte), qui efface
  l'utilisateur et, en cascade, ses entités et son usage de l'API. Depuis le tableau de bord : *Authentication → Users*
  → *Delete user*, même cascade.
- **Projet suspendu** (offre gratuite) : *Restore project* dans le tableau de bord ; l'app continue hors ligne entre-temps
  et rattrape la synchronisation ensuite.
- **Journaux** : la fonction ne journalise ni e-mail ni jeton, seulement le code-barres et le statut.

## 8. Tests SQL

```sh
npm run test:db
```

Chaque fichier `tests/*.test.sql` tourne dans une base neuve : `tests/bootstrap.sql` (rôles `anon`, `authenticated`,
`service_role`, schéma `auth` minimal qui imite Supabase), les migrations, puis le test. Serveur : `PG_TEST_URL`
(URL d'un superutilisateur), sinon un cluster jetable créé avec `initdb` (Postgres 16 installé localement).
Sans Postgres, les tests sont ignorés avec un message ; la CI (`PG_TEST_REQUIRED=1`, conteneur `postgres:16`) les rend obligatoires.

Ce que les tests ne couvrent pas : le vrai `auth` de Supabase (GoTrue), PostgREST et ses codes HTTP, les droits
par défaut d'un projet réel. À contrôler à la main après la première mise en service : connexion par code,
synchronisation entre deux appareils, suppression du compte.
