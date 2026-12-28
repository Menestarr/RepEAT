# SPEC v1.11 : moments de repas, liste de courses, journées partagées dans le foyer, rappel de validation

Suite de [SPEC-v1.10.md](SPEC-v1.10.md). Serveur : migration 6 (`20261210000000_sharing_reminders.sql`), Edge Function
`send-reminders`. Dexie : inchangé (version 4). Champs optionnels ajoutés à `DayEntry` et `TemplateEntry` (§1).
Politique de confidentialité : nouvelle version `2026-12-10` (§7), consentement redemandé à tous les comptes.

## 1. Moments de repas

- `Meal = 'petit-dejeuner' | 'dejeuner' | 'gouter' | 'diner' | 'collation'` (`MEALS`, dans cet ordre, avec libellé et émoji).
- `DayEntry.meal?: Meal`, `TemplateEntry.meal?: Meal`. Absent : « Sans moment » (journées et modèles antérieurs).
  Validé à la réception (`entities.ts`) et à l'écriture (`dexieRepos.ts`).
- **Identité d'une entrée** : (recette, moment). Une même recette peut figurer à deux moments (porridge au petit-déjeuner
  et en collation). Les règles de fusion (« + », suggestion, modèle, nouvelle version) s'appliquent à la même recette
  **au même moment** seulement.
- **Moment proposé à l'ajout** (`defaultMeal`, `src/domain/meals.ts`, pur, testé), d'après la catégorie de la recette :
  - Petit-déjeuner, Goûter, Collation : le moment du même nom ;
  - Plat : Déjeuner, sauf si la journée a déjà une entrée au Déjeuner : Dîner ;
  - Autre : sans moment.
- Ajouter une recette déjà présente au moment proposé ouvre son détail (comportement v1.2 §5) ; sinon elle est ajoutée
  entière à ce moment. Un plat choisi deux fois va donc au Déjeuner puis au Dîner.
- Détail d'une entrée : sélecteur « Moment » (les cinq moments et « Sans moment »). Changer vers un moment où la recette
  existe déjà fusionne les deux entrées (blocs additionnés, règle de fusion des macros de v1.2 §7.2).
- Écran Jour : « Au menu » groupé par moment, dans l'ordre de `MEALS`, « Sans moment » en dernier ; un en-tête de groupe
  porte le total de kcal du moment. Sans aucun moment renseigné : liste simple, comme avant.
- Feuille du jour : recettes groupées par moment, même ordre. « Total par aliment » inchangé.
- « Comme hier », modèles (enregistrement et application) : le moment est conservé.
- Compatibilité : une app v1.10 lit ces journées (champ inconnu ignoré par sa validation) mais retire `meal` des entrées
  qu'elle réécrit (`plainDayEntry`) ; deux entrées de la même recette restent deux entrées. Sans conséquence durable :
  elle se met à jour.

## 2. Liste de courses

Route `#/courses`, ouverte depuis l'écran Jour (« 🛒 Liste de courses »).

- **Période** : du, au (dates locales), par défaut aujourd'hui → aujourd'hui + 6. 31 jours au plus.
- **Journées prises** : les journées en **brouillon** de la période (la prévision, v1.10 §1). Les journées validées sont
  déjà mangées : exclues, comptées dans l'en-tête (« 2 journées validées non comptées »).
- **Pour** : « Moi » ou « Foyer » (§3). « Foyer » : mes journées et celles des membres qui partagent, en ligne seulement.
- **Calcul** (`shoppingList`, `src/domain/shopping.ts`, pur, testé) : somme des quantités **arrondies** de chaque recette
  de chaque journée (ce qui sera pesé), par aliment et par famille d'unités, comme « Total par aliment » (`aggregate`).
  Tri par nom. Chaque ligne indique le nombre de journées où l'aliment apparaît.
- Recette dont la version n'est pas sur l'appareil (journée d'un autre membre pas encore synchronisée) : lue dans le
  catalogue du foyer sur le serveur ; introuvable : signalée (« 1 recette introuvable, non comptée »).
- **Cocher** un article : état local à l'appareil (`localStorage`, clé = période et portée), jamais synchronisé.
  « Tout décocher ».
- **Partager** : texte brut (« - Riz : 1,2 kg ») par `navigator.share`, sinon copie dans le presse-papiers.

## 3. Journées partagées dans le foyer

Les journées sont des données de santé (RGPD art. 9). Le partage est un **consentement explicite, distinct, réciproque
et révocable**.

- Réglages → Foyer : bouton « Partager mes journées » (« Arrêter de partager mes journées » une fois actif). Activation : confirmation qui dit ce qui est
  partagé (date, recettes, moments de repas et quantités, statut des journées passées et à venir ; jamais les phases,
  objectifs, modèles ni le cycle) et avec qui (membres actuels et futurs du foyer qui partagent aussi). Désactivation : immédiate, sans perte.
- **Réciprocité** : un membre ne lit les journées des autres que s'il partage lui-même les siennes. Il ne voit que celles
  des membres qui partagent.
- Le partage est attaché au foyer : quitter le foyer, en être retiré ou supprimer son compte le retire (clé étrangère `(household_id, user_id)` vers `household_members`, `on delete cascade`).
- Liste des membres : mention « partage ses journées » par membre.
- **Lecture en ligne, à la demande**, jamais copiée dans la base locale d'un autre membre : une fonction serveur renvoie
  les journées non supprimées des autres membres qui partagent, sur une période de 31 jours au plus. La projection omet
  `kcal_target_snapshot` : l'objectif calorique n'est jamais partagé. Hors ligne, les vues
  « Foyer » affichent « Disponible en ligne seulement ». Les journées de l'appelant viennent toujours de l'appareil.
- Doublons de date d'un même membre (synchronisation) : la plus récemment modifiée, comme `DayRepo.getByDate`.

## 4. Feuille du foyer

- Feuille du jour : bascule « Moi / Foyer » (présente si l'appelant partage et qu'au moins un autre membre partage).
- « Foyer » : pour chaque recette (même recette, toutes versions confondues : la version la plus récente du jour sert
  au calcul de chaque personne avec sa propre version), groupée par moment :
  - quantités totales à cuisiner pour tous (somme des quantités arrondies par personne) ;
  - puis la part de chacun (nom affiché ou « Moi »), en kcal et en quantités.
- « Total par aliment » : toutes personnes confondues.
- Mode macros : chaque part est calculée avec la cible de macros de son entrée (`portion`).

## 5. Rappel de validation (web push)

### 5.1 Règle

- Par appareil : heure du rappel (pas de 15 min, défaut 21:00) et fuseau horaire IANA de l'appareil, enregistrés à
  l'activation et à chaque ouverture de Réglages (changement de fuseau en voyage).
- Envoi au plus une fois par jour local et par appareil, entre l'heure choisie et 3 h plus tard (au-delà : rien ce
  jour-là, pas de rappel à 3 h du matin après une panne), **si la journée du jour local n'est pas validée** (absente ou
  en brouillon) sur le compte.
- Texte : « RepEAT » / « Pense à valider ta journée. » Aucune donnée de santé dans la notification. Appui : ouvre
  `#/jour`.
- La journée validée sur un appareil pas encore synchronisé ne bloque pas le rappel : limite assumée.

### 5.2 Client

- Réglages, carte « Rappel » : visible si l'app est construite avec `VITE_VAPID_PUBLIC_KEY` et que le navigateur gère
  `PushManager` (iOS : app installée sur l'écran d'accueil, iOS 16.4 ou plus).
  - « Activer » : `Notification.requestPermission()` (geste de l'utilisateur), `pushManager.subscribe`
    (`userVisibleOnly`, clé publique VAPID), puis `save_push_subscription`.
  - Heure modifiable ; « Désactiver » : `delete_push_subscription` puis `unsubscribe`.
  - Permission refusée : explication (réglages du système).
  - Fuseau de l'appareil changé (voyage) : réenregistré à l'ouverture de la carte.
  - Abonnement pris avec une autre clé VAPID (`subscription.options.applicationServerKey`, paire changée) : à
    l'ouverture de la carte, retiré du compte, désabonné puis réabonné avec la clé courante, sans demande (permission
    déjà accordée) ; en cas d'échec, « Activer » le refait.
- Service worker : `public/push-sw.js`, importé par le service worker généré (`workbox.importScripts`) : affiche la
  notification à la réception, ouvre ou focalise l'app à l'appui.

### 5.3 Serveur

- Table `push_subscriptions` (§6). Aucune écriture directe : fonctions `save_push_subscription`,
  `delete_push_subscription`, `my_push_subscription(endpoint)`.
- Tâche `pg_cron` `repeat-send-reminders` toutes les 15 min : `pg_net` appelle l'Edge Function `send-reminders` avec un
  secret partagé lu dans Supabase Vault (`reminders_url`, `reminders_secret`). Secrets absents : la tâche ne fait rien.
- `send-reminders` (Deno, `--no-verify-jwt`, secret vérifié en temps constant) :
  1. `claim_due_reminders()` (service_role) : abonnements dus (§5.1), marqués envoyés pour le jour local dans la même
     instruction (deux exécutions concurrentes ne doublent pas l'envoi) ;
  2. pour chacun : chiffrement du message (RFC 8291, `aes128gcm`), en-tête VAPID (RFC 8292, ES256), `TTL` 3 h,
     `Urgency: normal` ; services de push connus seulement (`isPushEndpoint`), sans suivre de redirection, 10 s au plus ;
  3. réponse 404 ou 410 du service de push : abonnement supprimé (`drop_push_subscription`, service_role).
- Chiffrement et VAPID implémentés sur WebCrypto seulement (`webpush.ts`, sans dépendance), testés dans Vitest
  (déchiffrement avec la clé du destinataire, vérification de la signature).
- Journaux : nombre d'envois et de suppressions, jamais d'endpoint ni d'identifiant.
- Clés VAPID générées une fois (`npm run vapid`, §8) : publique en variable de dépôt `VITE_VAPID_PUBLIC_KEY`, privée en
  secret de la fonction.

## 6. Données serveur (migration 6)

```
day_shares(user_id pk → auth.users on delete cascade, household_id → households on delete cascade,
           consent_version text, shared_at timestamptz)
push_subscriptions(endpoint text pk, user_id → auth.users on delete cascade, p256dh text, auth text,
                   remind_at time (minutes multiples de 15), time_zone text (pg_timezone_names), last_sent_on date,
                   created_at, updated_at)
```

- RLS sur les deux tables, aucune politique pour `authenticated` : accès par fonctions `security definer`,
  `search_path` vide.
- Fonctions (authenticated) :
  - `set_day_sharing(enabled boolean, consent_version text)` : membre d'un foyer requis (`RPE03`) ; active (version de
    la politique acceptée, AAAA-MM-JJ) ou retire le partage.
  - `household_day_sharing()` : `user_id` des membres de mon foyer qui partagent (moi compris).
  - `household_shared_days(from_date date, to_date date)` : `user_id`, `data` des journées des autres membres qui
    partagent, si je partage ; période de 31 jours au plus (`RPE15`) ; vide sinon.
  - `save_push_subscription(endpoint, p256dh, auth, remind_at, time_zone)` : `endpoint` en `https://`, 1 000 caractères
    au plus ; clés base64url de longueur attendue ; heure au quart d'heure ; fuseau connu (`RPE16`) ; 10 appareils au
    plus par compte (`RPE17`). Endpoint déjà connu (appareil passé à un autre compte) : réattribué à l'appelant.
  - `delete_push_subscription(endpoint)`, `my_push_subscription(endpoint)` : les siens seulement.
- Fonctions (service_role) : `claim_due_reminders(at timestamptz)`, `drop_push_subscription(endpoint)`.
- Déclencheur `household_members` après suppression : partage de l'ancien membre retiré.
- `pg_cron`, `pg_net`, Vault : installés et la tâche planifiée seulement s'ils sont disponibles (projet Supabase) ;
  sinon avertissement (tests locaux).
- Codes d'erreur : `RPE15` période invalide, `RPE16` abonnement invalide, `RPE17` trop d'appareils.

## 7. Confidentialité

Nouvelle version de la politique (`PRIVACY_VERSION = '2026-12-10'`) :

- Données : journées partagées avec le foyer (si activé) ; abonnement aux notifications (adresse du service de push de
  l'appareil, clés publiques, heure et fuseau du rappel).
- Base légale du partage : consentement explicite distinct (art. 9.2.a), retirable dans Réglages → Foyer.
- Destinataires : membres du foyer qui partagent aussi (journées) ; service de push du système (Apple, Google, Mozilla) :
  reçoit des notifications chiffrées de bout en bout, sans donnée de santé.
- Conservation : abonnement supprimé à la désactivation, au rejet par le service de push ou avec le compte.

## 8. Déploiement

1. `npm run vapid` (local) : affiche une paire de clés VAPID (P-256, base64url).
2. GitHub : variable `VITE_VAPID_PUBLIC_KEY` (clé publique) ; secrets `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`
   (`mailto:` ou `https:`), `REMINDERS_SECRET` (32 octets aléatoires, `openssl rand -hex 32`).
3. Workflow *Supabase* : migration 6, fonctions `off-product` et `send-reminders`, secrets des fonctions.
4. Tableau de bord Supabase, *SQL Editor*, une fois :
   `select vault.create_secret('https://<ref>.supabase.co/functions/v1/send-reminders', 'reminders_url');`
   `select vault.create_secret('<REMINDERS_SECRET>', 'reminders_secret');`
5. App : déployée par le workflow CI. Sans migration 6, l'app reste utilisable : partage et rappel affichent
   « Indisponible pour le moment ».

## 9. Tests

- Vitest : `defaultMeal`, validation de `meal`, fusion par (recette, moment), `shoppingList` (brouillons seuls, unités,
  plusieurs personnes, versions manquantes), parts de la feuille du foyer, chiffrement web push (aller-retour RFC 8291,
  JWT VAPID vérifié), heure et fuseau du rappel.
- SQL (`sharing.test.sql`, `reminders.test.sql`) : réciprocité, membres qui ne partagent pas, non-membres, ancien membre
  (cascade), période, anonyme ; abonnements (validation, réattribution, limite, droits), `claim_due_reminders`
  (fenêtre, fuseau, journée validée ou non, une fois par jour), privilèges (`security_lint`).

## 10. Hors v1.11

- Rappel matinal « rien de prévu aujourd'hui ».
- Copie locale des journées partagées (vues Foyer hors ligne).
- Rayons et quantités d'achat (paquet de 500 g) dans la liste de courses.

## Suite

v1.12 : [SPEC-v1.12.md](SPEC-v1.12.md).
