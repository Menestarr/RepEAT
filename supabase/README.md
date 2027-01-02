# Mise en service du compte en ligne (Supabase)

Guide de [SPEC-v1.5.md](../SPEC-v1.5.md) §7, complété par [SPEC-v1.6.md](../SPEC-v1.6.md) (foyer) et [SPEC-v1.7.md](../SPEC-v1.7.md) (compte obligatoire, base commune des produits). Depuis la v1.7, l'app ne se construit plus sans ces étapes.

Contenu du dossier :

```
migrations/                 schéma : entities, push_entities, delete_account, off_products, api_usage (1) ;
                            foyers, invitations, profils, entités par propriétaire (2) ;
                            base commune des produits : products, scans, propositions, recherche (3) ;
                            durcissement : quotas, texte sûr, droits par défaut, consentement (4) ;
                            cycle menstruel : types d'entités cycleSettings et periods (5) ;
                            journées partagées du foyer, abonnements au rappel, tâche pg_cron (6) ;
                            cuisine : groupes, modes de cuisson, réglage personnel, format du client (7)
                            aliments seuls dans la journée : format du client 3 (8)
                            quantités saisies d'une recette du jour : format du client 4 (9)
                            import d'un reel : cache des publications, quotas (10)
                            vidéos TikTok : clé (plateforme, code), liens courts (11)
                            pages web : plateforme web dans le cache (12)
                            import depuis un lien : liste des comptes autorisés (13)
                            administration de la liste des comptes autorisés (14)
                            confiance dans la base commune des produits : OFF, voix, décisions (18)
functions/off-product/      Edge Function du code-barres (proxy Open Food Facts)
functions/send-reminders/   Edge Function du rappel de validation (web push, appelée par pg_cron)
functions/reel-recipe/      Edge Function de l'import d'une recette (page web, vidéo Instagram ou TikTok ; Apify, analyse Claude), facultative
functions/reel-admin/       Edge Function de l'administration (comptes autorisés, produits de la base commune à trancher)
functions/carrefour-cart/   Edge Function du panier Carrefour (administrateurs, SPEC v1.28) : connecteur MCP de l'API Claude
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
   - Rappel de validation (facultatif, tout ou rien, voir « Migration 6 ») : `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`,
     `REMINDERS_SECRET`, plus la **variable** `VITE_VAPID_PUBLIC_KEY`.
   - Import d'un reel (facultatif, tout ou rien, voir § 4 bis) : `APIFY_TOKEN`, `ANTHROPIC_API_KEY`, plus la **variable**
     `VITE_REEL_IMPORT` à `1`.
   - Administration de l'import (facultatif) : `ADMIN_EMAILS`, adresses des administrateurs (§ 4 bis).
3. Le workflow part tout seul à chaque push sur `main` qui touche `supabase/` ou le workflow lui-même (v1.13.1) ; sinon,
   onglet *Actions* → *Supabase* → *Run workflow* (branche `main`). Il applique les migrations, déploie `off-product`
   (et `reel-recipe` si `VITE_REEL_IMPORT` vaut `1`) et pose
   `OFF_CONTACT` et `ALLOWED_ORIGINS` (origine de la variable `APP_URL` si elle est renseignée, sinon `https://<propriétaire>.github.io`). Rejouable sans risque : seules les migrations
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

### Migration 6 : journées partagées et rappel (v1.11)

`migrations/20261210000000_sharing_reminders.sql` ([SPEC-v1.11.md](../SPEC-v1.11.md) §3, §5, §6) :

- `day_shares` : consentement au partage des journées, retiré en cascade quand le membre quitte le foyer.
  Lecture par `household_shared_days(from_date, to_date)` seulement (réciproque, 31 jours au plus, sans l'objectif calorique).
- `push_subscriptions` : abonnements au rappel (10 appareils au plus par compte), heure au quart d'heure, fuseau IANA.
- `claim_due_reminders()` et `drop_push_subscription()` : réservées à `service_role` (Edge Function).
- `send_reminders_tick()` : appelée toutes les 15 min par pg_cron (tâche `repeat-send-reminders`), elle appelle
  `send-reminders` par pg_net avec l'URL et le secret lus dans Vault. Sans les deux secrets Vault, elle ne fait rien.
- Codes d'erreur `RPE15` à `RPE17` : en tête de la migration.

Sans la migration, l'app v1.11 fonctionne : partage, vue Foyer et rappel affichent « Indisponible pour le moment. ».

**Rappel de validation** (facultatif) :

1. Clés VAPID : `npm run vapid`. La clé publique va dans la **variable** GitHub `VITE_VAPID_PUBLIC_KEY` (publique, elle
   finit dans le JavaScript), la clé privée dans le **secret** `VAPID_PRIVATE_KEY`. Changer de paire réabonne les appareils
   à la prochaine ouverture de Réglages ; les anciens abonnements expirent (404, 410) et sont supprimés.
2. Secrets GitHub `VAPID_SUBJECT` (`mailto:…` ou `https:…`, contact transmis aux services de push) et `REMINDERS_SECRET`
   (`openssl rand -hex 32`).
3. Workflow *Supabase* : migration 6, déploiement de `send-reminders` (`--no-verify-jwt` : pg_net n'envoie pas de JWT,
   le secret partagé `x-reminders-secret` en tient lieu), secrets de la fonction.
4. *SQL Editor*, une fois (le secret ne passe pas par le dépôt) :

   ```sql
   select vault.create_secret('https://<ref>.supabase.co/functions/v1/send-reminders', 'reminders_url');
   select vault.create_secret('<REMINDERS_SECRET>', 'reminders_secret');
   ```

   Changer le secret : `select vault.update_secret(id, '<nouveau>') from vault.secrets where name = 'reminders_secret';`,
   puis mettre à jour le secret GitHub et relancer le workflow.
5. Vérifier : `select jobname, schedule from cron.job;` doit lister `repeat-send-reminders`. Sinon, l'avertissement du
   `db push` donne la cause ; activer `pg_cron` et `pg_net` dans *Database → Extensions*, puis :

   ```sql
   select cron.schedule('repeat-send-reminders', '*/15 * * * *', 'select public.send_reminders_tick()');
   ```

6. Suivi : `select * from net._http_response order by created desc limit 10;` (réponses de la fonction, `{"sent":…}`),
   journaux de la fonction dans le tableau de bord (nombres seulement).

**(à vérifier)** sur le projet : schéma d'installation de `pg_net` (`extensions`, repli sur le schéma par défaut),
signature de `vault.create_secret`, comportement des notifications sur iOS (PWA installée sur l'écran d'accueil
requise, iOS 16.4 et plus).

### Migration 5 : cycle menstruel (v1.9)

`migrations/20261209000000_cycle.sql` : la contrainte `entities_kind` accepte `cycleSettings` et `periods`
([SPEC-v1.9.md](../SPEC-v1.9.md) §3). Types personnels : le déclencheur refuse déjà de les placer dans un foyer (`RPE09`).
Aucune fonction ni aucun droit ajouté.

**Ordre** : le workflow *Supabase* l'applique dès la fusion sur `main` (lancement automatique depuis la v1.13.1). Tant
que la migration manque, un compte qui active le suivi du cycle voit sa synchronisation refusée (violation de
`entities_kind`, affichée « Le serveur n'est pas à jour… » depuis la v1.13.1) ; rien n'est perdu, l'envoi repart à la
synchronisation suivante (app rouverte, nouvelle modification) une fois la migration appliquée.

### Migration 7 : recettes modulables, cuisson et assaisonnement (v1.14)

`migrations/20261211000000_cooking.sql` ([SPEC-v1.14.md](../SPEC-v1.14.md) §9) :

- `entities_kind` accepte `foodGroups`, `cookingModes` (catalogue : partagés par le foyer, déplacés par `move_catalog`)
  et `cookingOverrides` (personnel : refusé sous un propriétaire foyer, `RPE09`).
- `public.min_client_format()` (immuable, renvoie `2` ; `3` depuis la migration 8, `4` depuis la 9) et `push_entities(changes jsonb, client_format integer)` : un
  format absent ou inférieur est refusé (`RPE18`, « Mets à jour l'app pour enregistrer. »), sans rien écrire. Relever le
  format plus tard : une migration d'une ligne qui redéfinit `min_client_format()`.
- L'ancienne signature `push_entities(changes jsonb)` lève toujours `RPE18` : une app v1.13 garde ses modifications dans
  sa file d'envoi et les envoie après sa mise à jour. La lecture n'est pas bloquée.

**Ordre** : migration 7 avant l'app (workflow *Supabase* à la fusion sur `main`, puis déploiement de l'app). Entre les
deux, l'app v1.13 encore en service ne peut plus envoyer (quelques minutes). Une app v1.14 servie avant la migration
voit « Le serveur n'est pas encore à jour… » (fonction absente, `PGRST202`) et reprend l'envoi ensuite.

### Migration 8 : aliments seuls dans la journée (v1.15)

`migrations/20261212000000_food_entries.sql` ([SPEC-v1.15.md](../SPEC-v1.15.md) §5) : `min_client_format()` renvoie
`3`. Une app v1.14 rejette à la lecture une journée contenant un aliment seul et, en réenregistrant sa copie antérieure,
l'effacerait : elle ne peut plus envoyer (`RPE18`) et garde ses modifications dans sa file d'envoi jusqu'à sa mise à
jour. La lecture n'est pas bloquée. Ordre indifférent : une app v1.15 (format 3) est acceptée par la migration 7.

### Migration 9 : quantités saisies d'une recette du jour (v1.16)

`migrations/20261213000000_entry_quantities.sql` ([SPEC-v1.16.md](../SPEC-v1.16.md) §6) : `min_client_format()` renvoie
`4`. Une app v1.15 copie les entrées champ par champ et retirerait `quantities` d'une journée qu'elle réenregistre : elle
ne peut plus envoyer (`RPE18`). La lecture n'est pas bloquée. Une app v1.16 (format 4) est acceptée par la migration 8 :
ordre indifférent, mais tant que la migration 9 n'est pas appliquée, une app v1.15 peut encore effacer des quantités
saisies.

### Migration 10 : import d'un reel (v1.17)

`migrations/20261214000000_reel_import.sql` ([SPEC-v1.17.md](../SPEC-v1.17.md) §6) : `reel_sources` (cache partagé des
publications : légende, compte, liens du CDN ; purgé après 30 jours) et `reel_usage` (quotas par compte, supprimé avec
le compte). RLS sans politique : seule l'Edge Function `reel-recipe` (`service_role`) y accède. Format du client
inchangé, ordre indifférent. Appliquée même si l'import n'est pas activé (tables vides).

### Migration 11 : vidéos TikTok (v1.18)

`migrations/20261215000000_reel_tiktok.sql` ([SPEC-v1.18.md](../SPEC-v1.18.md) §4) : `reel_sources` prend la clé
`(platform, code)` (colonne `shortcode` renommée `code`, lignes existantes en `instagram`) ; nouvelle table
`reel_aliases` (lien court TikTok → vidéo, supprimée avec la publication du cache). Mêmes droits que la migration 10.
**Ordre** : la fonction `reel-recipe` v1.17 ne fonctionne plus une fois la migration appliquée ; le workflow redéploie la
fonction v1.18 juste après (appels en échec entre les deux étapes, à réessayer).

### Migration 12 : pages web (v1.20)

`migrations/20261216000000_web_recipe.sql` ([SPEC-v1.20.md](../SPEC-v1.20.md) §4) : `reel_sources` accepte la plateforme
`web` (identifiant : SHA-256 du lien canonique). Contraintes seulement élargies : ordre indifférent avec le déploiement de
la fonction.

### Migration 13 : comptes autorisés à importer depuis un lien (v1.20.1)

`migrations/20261217000000_reel_allowlist.sql` ([SPEC-v1.17.md](../SPEC-v1.17.md) §11) : `reel_allowlist` et
`reel_import_allowed()`. Liste vide à la création : personne n'importe avant le premier ajout (§ 4 bis).

### Migration 14 : administration de la liste (v1.21)

`migrations/20261218000000_reel_admin.sql` ([SPEC-v1.21.md](../SPEC-v1.21.md) §3) : `reel_admin_list()`,
`reel_admin_grant(email, note)`, `reel_admin_revoke(email)`, réservées à `service_role` (Edge Function `reel-admin`).

### Migration 15 : lignes libres d'une entrée à quantités saisies (v1.22)

`migrations/20261219000000_entry_free_lines.sql` ([SPEC-v1.22.md](../SPEC-v1.22.md) §6) : `min_client_format()` renvoie
`5`. Une app v1.16 à v1.21 copie les entrées champ par champ et retirerait `free` d'une journée qu'elle réenregistre
(toutes les lignes deviendraient figées) : elle ne peut plus envoyer (`RPE18`). La lecture n'est pas bloquée. Une app
v1.22 (format 5) est acceptée par la migration 9 : ordre indifférent, mais tant que la migration 15 n'est pas
appliquée, une app v1.21 peut encore retirer des lignes libres.

### Migration 17 : invitations annulées au retrait d'un membre

`migrations/20261228000000_revoke_invites.sql` : `remove_member` annule les invitations non utilisées du foyer. Le
propriétaire en crée une nouvelle si besoin. Ordre indifférent avec le déploiement de l'app.

### Migration 19 : semaine type et courses (v1.27)

`migrations/20270102000000_week_plan.sql` ([SPEC-v1.27.md](../SPEC-v1.27.md) §5) : `entities_kind` accepte `weekPlans`
(personnel, refusé sous un propriétaire foyer, `RPE09`) et `pantry` (catalogue : partagé par le foyer, déplacé par
`move_catalog`). Format du client inchangé. **Ordre** : migration avant l'app ; sinon la synchronisation d'un compte qui
utilise la semaine type est refusée jusqu'à la migration, sans perte (file d'envoi).

## 3. Authentification par code à usage unique

*Authentication → Sign In / Providers → Email* **(emplacements à vérifier)** :

- **Email** activé ; *Allow new users to sign up* activé (les comptes sont créés à la première connexion).
- **Email OTP Length : 6** (l'app annonce un code à 6 chiffres ; les projets récents proposent 8 par défaut **(à vérifier)**,
  l'app accepte de 6 à 10 chiffres).
- **Email OTP Expiration** : 600 s (10 min) suffit.
- *Confirm email* : **activé, obligatoire**. Désactivé, l'API d'inscription par mot de passe (ouverte même si l'app ne
  l'emploie pas) confirme n'importe quelle adresse sans preuve : une adresse de `ADMIN_EMAILS` sans compte donnerait
  alors les droits d'administration à qui l'inscrit.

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

- *Site URL* : `https://<utilisateur>.github.io/RepEAT/` (après un déménagement : voir « URL de l'app » ci-dessous)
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

## 4 bis. Edge Function `reel-recipe` (import d'une recette depuis un lien, facultatif)

[SPEC-v1.17.md](../SPEC-v1.17.md), [SPEC-v1.18.md](../SPEC-v1.18.md) (TikTok), [SPEC-v1.20.md](../SPEC-v1.20.md) (pages
web). Deux comptes payants, à créer par vous :

1. **Apify** (<https://console.apify.com>) : *Settings → API & Integrations* → jeton personnel **(emplacement à vérifier)**.
   Acteurs utilisés : `apify~instagram-scraper` et `clockworks~tiktok-scraper` (facturés à l'usage ; vérifier le tarif
   par résultat sur leur page : pour TikTok, la vidéo et la couverture sont téléchargées dans le stockage Apify, en
   supplément). Le scraping d'Instagram et de TikTok est contraire à leurs conditions : il peut cesser de fonctionner
   sans préavis. Pages web : `apify~cheerio-scraper` (facturé au calcul, proxy d'Apify compris ; vérifier que l'offre du
   compte inclut le proxy).
2. **Anthropic** (<https://console.anthropic.com>) : *API Keys* → clé dédiée à cette fonction, avec une limite de
   dépense mensuelle (*Limits*). Un import de vidéo envoie la légende et jusqu'à 13 images ; un import de page, jusqu'à
   20 000 caractères de texte.

```sh
npx supabase secrets set APIFY_TOKEN="apify_api_…" ANTHROPIC_API_KEY="sk-ant-…"
npx supabase functions deploy reel-recipe
```

- `APIFY_TOKEN`, `ANTHROPIC_API_KEY` (obligatoires) : sans eux la fonction répond 500. Jamais dans l'app ni le dépôt.
- `APIFY_ACTOR`, `APIFY_TIKTOK_ACTOR`, `APIFY_WEB_ACTOR` (facultatifs) : autre acteur Instagram, TikTok ou de page web
  au format `utilisateur~nom`, même entrée et même sortie attendues.
- `REEL_MODEL` (facultatif) : modèle Claude, défaut `claude-opus-5-5`.
- `ALLOWED_ORIGINS` : la même que `off-product` (secret commun aux fonctions).
- Côté app : construire avec `VITE_REEL_IMPORT=1` (variable GitHub du même nom), sinon le bouton « Depuis un lien »
  reste masqué.
- **Comptes autorisés** (migration 13) : seuls les comptes de `reel_allowlist` voient le bouton et peuvent importer
  (les autres reçoivent 403).
- **Administration dans l'app** (v1.21) : secret GitHub `ADMIN_EMAILS` (ton adresse de connexion ; plusieurs adresses
  séparées par des virgules), puis relancer le workflow *Supabase*. Réglages → Administration → Gérer : ajouter
  (adresse, note) ou retirer un compte. L'adresse doit être confirmée (connexion par code faite). Secret vidé : plus
  personne n'est administrateur après la relance.
- Sans l'app, *SQL Editor* :

  ```sql
  -- Ajouter un compte (l'adresse de connexion de la personne) ; note : repère libre.
  insert into public.reel_allowlist (user_id, note)
  select id, 'moi' from auth.users where email = 'adresse@exemple.fr'
  on conflict (user_id) do nothing;

  -- Lister.
  select u.email, a.note, a.added_at from public.reel_allowlist a join auth.users u on u.id = a.user_id;

  -- Retirer.
  delete from public.reel_allowlist where user_id = (select id from auth.users where email = 'adresse@exemple.fr');
  ```

  Effet immédiat côté serveur ; l'app met à jour le bouton à la prochaine ouverture de Recettes. Le compte doit déjà
  exister (première connexion faite).
- Quotas : 20 récupérations, 20 vidéos et 20 analyses par compte et par 24 heures, pages web et vidéos confondues.
- Durée : jusqu'à 2 minutes par analyse, sous la limite de 150 s d'une fonction sur l'offre gratuite.
- **(à vérifier)** au premier essai : noms des champs renvoyés par l'acteur Apify (`caption`, `videoUrl`, `displayUrl`,
  `ownerUsername`) ; en cas d'écart, la fonction répond « Publication introuvable » (404) et le journal de la fonction
  l'indique.
- **(à vérifier)** au premier essai TikTok ([SPEC-v1.18.md](../SPEC-v1.18.md) §3.2) : liens courts acceptés par
  l'acteur, champs `id`, `text`, `webVideoUrl`, `authorMeta.name`, `mediaUrls`, `videoMeta.coverUrl`, lecture du
  stockage Apify (jeton, redirection éventuelle), durée de l'exécution avec téléchargement de la vidéo (60 s au plus).
- **(à vérifier)** au premier essai d'une page web ([SPEC-v1.20.md](../SPEC-v1.20.md) §3.2) : proxy d'Apify disponible,
  coût d'une exécution, lecture d'une page Marmiton (recette structurée) et d'un blog sans recette structurée.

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
- **Journaux** : `off-product` ne journalise ni e-mail ni jeton, seulement le code-barres et le statut ; `reel-recipe`,
  seulement la plateforme et le code de la publication (page web : empreinte du lien, jamais le lien), l'action et le statut.
  « Analyse impossible pour le moment » dans l'app : chercher `model_error` dans *Edge Functions → reel-recipe → Logs*,
  qui donne le motif de l'API d'Anthropic (`status`, `type`, `message`, `request_id`).
- **Base commune des produits** : *Réglages → Administration → Produits à trancher* (comptes du secret `ADMIN_EMAILS`,
  SPEC-v1.26.md §6). Import des produits d'Open Food Facts : workflow *Import Open Food Facts*, chaque lundi ou à la main
  (secret `SUPABASE_DB_URL`, celui des sauvegardes) ; environ 35 Mo pour 60 000 produits. Ne pas corriger la table
  `products` à la main : elle est recalculée depuis ses sources (`off_values`, `product_proposals`, `product_reviews`).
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

## 9. URL de l'app (déménagement vers Cloudflare Pages)

Quand `APP_URL` est renseignée dans GitHub (README.md, « Déploiement »), l'app change d'adresse : trois endroits côté Supabase.

1. **`ALLOWED_ORIGINS`** (CORS de `off-product`) : rien à saisir, relancer *Actions → Supabase → Run workflow* ; le workflow pose l'origine de `APP_URL`
   (ex. `https://repeat.pages.dev`, sans chemin). Sans cela, le scanner de codes-barres échoue (origine refusée). Pour le développement local,
   ajouter `http://localhost:5173,http://localhost:4173` à la main (`npx supabase secrets set`).
2. **Site URL** : *Authentication → URL Configuration* **(emplacement à vérifier)** → `https://repeat.pages.dev/` (avec la barre finale).
3. **Redirect URLs** : la même adresse (`https://repeat.pages.dev/**` si le tableau de bord demande un motif **(à vérifier)**) ; l'ancienne
   (`https://<utilisateur>.github.io/RepEAT/`) peut rester quelques semaines pour les appareils pas encore redirigés, puis être retirée.
   Le parcours par code n'utilise aucune redirection : ces valeurs servent aux liens des e-mails.

Rien à changer : la clé publishable, l'URL du projet, les migrations. La CSP de l'app autorise l'origine Supabase (`connect-src`) quel que soit l'hébergeur.

## 10. Sauvegardes

Le workflow `.github/workflows/backup.yml` exporte chaque jour à 03:17 UTC les schémas `public` (données de l'app) et `auth` (comptes)
avec `pg_dump`, chiffre le résultat avec [age](https://github.com/FiloSottile/age) et le dépose comme artefact GitHub, conservé **30 jours**
(durée annoncée dans la politique de confidentialité). Le clair n'est jamais écrit sur disque (tube `pg_dump | age`).
Les artefacts d'un dépôt public sont téléchargeables par tout compte GitHub connecté : sans le chiffrement, les données de santé seraient publiques.

### Mise en place (une fois)

1. Sur ton ordinateur, installer [age](https://github.com/FiloSottile/age) 1.4 ou plus récent (Windows : `winget install --id FiloSottile.age`, puis
   rouvrir le terminal ; macOS : `brew install age`), puis, depuis un dossier où l'on peut écrire (pas `C:\WINDOWS\system32`) :
   `age-keygen -o repeat-backup.key`. Depuis age 1.4, la paire est **post-quantique** (ML-KEM-768 + X25519) : le fichier contient
   `# public key: age1pq1...` (1 959 caractères) et la clé privée `AGE-SECRET-KEY-PQ-1...`. Les sauvegardes d'un dépôt public pouvant être
   récupérées aujourd'hui et attaquées plus tard, c'est le format retenu (une clé classique `age1` + 58 caractères, `-pq=false`, reste acceptée).
   **Garder `repeat-backup.key` hors ligne** (gestionnaire de mots de passe, copie sur support chiffré, pas de dossier synchronisé en clair) :
   sans elle, les sauvegardes sont illisibles ; ne jamais la mettre sur GitHub.
2. GitHub : *Settings → Secrets and variables → Actions → Variables* : `BACKUP_AGE_RECIPIENT` = la clé publique seule, sans `# public key: `.
   Elle est trop longue pour un copier-coller fiable à la souris ; PowerShell : `((Select-String -Path repeat-backup.key -Pattern '^# public key: ').Line -replace '^# public key: ', '') | Set-Clipboard`
   (macOS ou Linux : `age-keygen -y repeat-backup.key`). Le workflow compile age v1.4.0 depuis son module Go (empreintes vérifiées par
   sum.golang.org) : le paquet Ubuntu ne connaît pas les clés `age1pq1`.
3. URI de connexion : tableau de bord Supabase → *Project Settings → Database → Connection string* (ou bouton *Connect*) → onglet *URI*, méthode **Session pooler**
   **(emplacement à vérifier)** ; remplacer `[YOUR-PASSWORD]` par le mot de passe de la base, caractères `@ : / # ? %` encodés (`@` → `%40`, `#` → `%23`…). Le pooler session passe en IPv4, contrairement à la connexion directe de l'offre gratuite **(à vérifier)**.
4. GitHub : *Secrets* : `SUPABASE_DB_URL` = cette URI complète.
5. *Actions → Backup → Run workflow* : le job échoue avec `::error::` en listant tous les problèmes de configuration (secret ou variable absents,
   `[YOUR-PASSWORD]` laissé, connexion directe ou port 6543 au lieu du pooler session, clé mal copiée ou clé privée collée).

Le workflow vérifie seulement que le fichier chiffré fait plus de 10 Ko ; il ne teste pas la restauration.

### Restaurer

1. *Actions → Backup → (exécution) → Artifacts → backup* : télécharger et décompresser le zip (le fichier `repeat-AAAAMMJJTHHMMZ.dump.age`).
2. Déchiffrer avec age 1.4 ou plus récent : `age --decrypt -i repeat-backup.key repeat-....dump.age > repeat.dump`. Le fichier obtenu est en clair : le supprimer après usage.
3. Inspecter : `pg_restore --list repeat.dump` (utiliser une version de `pg_restore` au moins égale à 18, celle du conteneur de sauvegarde).
4. Nouveau projet Supabase (région UE), puis appliquer les migrations (section 2 ci-dessus, `db push` ou *SQL Editor*) **avant** toute restauration de données.
5. Utilisateurs d'abord, puis données de l'app, avec la chaîne de connexion du nouveau projet (`$NEW_DB_URL`) **(commandes à vérifier sur un vrai projet)** :

```sh
pg_restore --data-only --schema=auth --table=users --table=identities --dbname "$NEW_DB_URL" repeat.dump
pg_restore --data-only --schema=public --disable-triggers --dbname "$NEW_DB_URL" repeat.dump
```

   `--disable-triggers` demande d'être superutilisateur ; sur Supabase le rôle `postgres` ne l'est pas **(à vérifier)** : si la commande refuse, restaurer sans l'option
   après avoir désactivé temporairement les déclencheurs concernés (`alter table ... disable trigger user`), puis les réactiver. Le déclencheur de `entities`
   (numéro de séquence `seq`) et les clés étrangères imposent l'ordre : `households`, `profiles`, puis le reste ; en cas d'erreur de clé étrangère, restaurer table par table (`--table=`).
6. Contrôler : nombre de lignes de `entities`, `households`, `profiles` ; connexion d'un compte de test par code ; synchronisation d'un appareil.

### Limites et points d'attention

- **Schéma `auth`** : le rôle `postgres` de Supabase n'a peut-être pas le droit de tout lire dans `auth` ; `pg_dump` peut échouer avec une erreur de permission **(à vérifier)**.
  Dans ce cas, retirer `--schema=auth` de `backup.yml` (sauvegarde de `public` seule) et exporter les utilisateurs autrement : tableau de bord *Authentication → Users*
  (pas d'export en un clic **(à vérifier)**) ou requête `select id, email, created_at from auth.users` dans le *SQL Editor*. Les utilisateurs devront alors se reconnecter
  par code avec leur adresse ; les `owner_id` de `entities` ne retrouveront leur compte que si les identifiants d'utilisateur sont conservés (d'où l'intérêt de sauvegarder `auth.users`).
- **GitHub désactive les workflows planifiés** après 60 jours sans activité dans un dépôt public : un push, ou *Enable workflow* dans l'onglet *Actions*, les réactive.
  Vérifier de temps en temps qu'une sauvegarde récente existe.
- **Pas de test de restauration automatique.** Recommandé : tous les trimestres, restaurer la dernière sauvegarde dans un Postgres local
  (`docker run -e POSTGRES_PASSWORD=x -p 5433:5432 postgres:18`, rôles `anon`, `authenticated`, `service_role` à créer comme dans `tests/bootstrap.sql`, migrations, `pg_restore`).
- Rétention 30 jours maximum (`retention-days: 30`) : ne pas l'allonger sans mettre à jour la politique de confidentialité.
- Perte de la clé privée age = sauvegardes perdues. Rotation : nouvelle paire, nouvelle variable `BACKUP_AGE_RECIPIENT`, garder l'ancienne clé privée 30 jours.
