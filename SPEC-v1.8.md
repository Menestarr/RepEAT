# SPEC v1.8 : sécurité des données

Suite de [SPEC-v1.7.md](SPEC-v1.7.md). Serveur : migration 4. Dexie : inchangé.

Modèle de menace retenu : public restreint (inscription ouverte, quelques dizaines de comptes), données de santé (RGPD art. 9),
offre gratuite de Supabase. Pas de chiffrement de bout en bout : RLS, chiffrement au repos de l'hébergeur, quotas.

## 1. Serveur (migration 4)

- **Quotas par propriétaire** (compte ou foyer) : 20 000 entités, 20 Mio. Au-delà : `RPE14`, synchronisation refusée avec
  un message, rien n'est perdu sur l'appareil. Compteur `owner_usage` tenu par déclencheur, illisible et non modifiable par les clients.
- **Texte sûr** : caractères de contrôle, invisibles et de direction (U+200B, U+200E, U+200F, U+202A à U+202E, U+2060 à
  U+2064, U+2066 à U+2069, U+FEFF) refusés dans les noms de produits proposés, de foyers et les noms affichés ; retirés des
  données Open Food Facts. ZWJ et ZWNJ restent permis (émojis composés, persan).
- **Droits par défaut** retirés à `anon` et `authenticated` sur les futurs objets de `public`.
- **Consentement** : `privacy_consents`, `accept_privacy(version)`, `my_privacy_consent()`.
- **Test d'invariants** (`security_lint.test.sql`) : RLS sur toutes les tables, aucun droit pour `anon`, `search_path` fixé
  sur toute fonction `security definer`, listes exactes des fonctions et droits de table ouverts à `authenticated`.

## 2. App

- **Consentement explicite** aux données de santé après la connexion, avant toute synchronisation (et avant l'app quand le
  serveur répond qu'il manque ; vérification impossible : mode local, §6).
  Version de la politique : `PRIVACY_VERSION` (src/cloud/privacy.ts) ; la changer redemande le consentement à tous.
  Refus : déconnexion ou suppression du compte.
- **Politique de confidentialité** complète, `#/confidentialite`, lisible sans compte.
- **CAPTCHA Turnstile** à l'envoi du code si `VITE_TURNSTILE_SITE_KEY` est fournie ; sinon comportement inchangé.
- Libellé « Code reçu par e-mail » (codes de 6 à 10 chiffres acceptés).

## 3. Hébergement, CI, sauvegardes

- En-têtes HTTP (`dist/_headers`, Cloudflare Pages) : CSP avec `frame-ancestors 'none'`, HSTS, `nosniff`, `X-Frame-Options`,
  `Referrer-Policy: no-referrer`, `Permissions-Policy` (caméra seule), COOP et CORP `same-origin`.
- Déménagement vers Cloudflare Pages piloté par la variable `APP_URL` ; GitHub Pages sert alors une page de redirection et
  un service worker de fin de vie (supabase/README.md §9).
- CI : `npm ci --ignore-scripts`, `npm audit` bloquant (dépendances de production, sévérité haute), `persist-credentials: false`,
  Dependabot (npm, actions).
- Sauvegarde quotidienne chiffrée (age, clé publique), 30 jours (supabase/README.md §10).
- [SECURITY.md](SECURITY.md) : signalement des vulnérabilités.

## 4. Actions du propriétaire

Ordre conseillé. Rien de ceci ne bloque l'app actuelle : chaque point active une protection.

### 4.1 Comptes (immédiat)

1. **2FA** sur GitHub, Supabase et Cloudflare (application TOTP ou clé de sécurité, pas de SMS).
2. GitHub, *Settings → Advanced Security* : *Dependabot alerts*, *Dependabot security updates*, *Secret scanning*,
   *Push protection*, *Private vulnerability reporting*, *CodeQL analysis → Default*.
3. GitHub, *Settings → Branches* (ou *Rules → Rulesets*) sur `main` : interdire force-push et suppression, exiger les
   vérifications `build` et `db`.
4. GitHub, *Settings → Actions → General* : *Require actions to be pinned to a full-length commit SHA* **(à vérifier : disponibilité)**,
   puis remplacer les tags `@vN` des workflows par les SHA (Dependabot les tiendra à jour).

### 4.2 Supabase (tableau de bord)

1. *Authentication → Sign In / Providers → Email* : **Email OTP Length : 8** (l'app accepte 6 à 10), expiration 600 s.
   Désactiver les fournisseurs inutilisés (téléphone, connexions anonymes).
2. *Authentication → Rate Limits* : envois d'e-mails selon le fournisseur SMTP ; vérifications de code : valeurs par défaut.
3. SMTP dédié (Brevo, offre gratuite, hébergement UE) avec domaine vérifié (SPF, DKIM, DMARC).
4. *Database → Extensions* : désactiver `pg_graphql` (l'app n'utilise que l'API REST) **(à vérifier : aucune dépendance du tableau de bord)**.
5. *Database → Settings* : *Enforce SSL on incoming connections*.
6. *Advisors → Security Advisor* : corriger tout avertissement restant.
7. Jeton d'accès du workflow *Supabase* : expiration courte, révoqué après usage (§ Déploiement du README Supabase).

### 4.3 CAPTCHA (gratuit)

1. Cloudflare → *Turnstile* → *Add widget* : domaines de l'app (`<utilisateur>.github.io`, puis l'adresse Cloudflare), mode *Managed*.
2. Supabase → *Authentication → Attack Protection* (ou *Bot and Abuse Protection*) **(à vérifier : emplacement)** :
   *Enable CAPTCHA protection*, fournisseur Turnstile, clé **secrète**.
3. GitHub, variable `VITE_TURNSTILE_SITE_KEY` = clé de **site** (publique). Les deux ensemble : sans la variable, le serveur
   refuserait tous les envois de code ; sans la clé secrète, le jeton est ignoré.
   Ordre : variable GitHub, push, attendre le déploiement, puis activer côté Supabase.

### 4.4 Politique de confidentialité

Variables GitHub `VITE_PRIVACY_CONTROLLER` (nom du responsable du traitement) et `VITE_PRIVACY_CONTACT` (adresse de contact).
Sans elles la page affiche « Non renseigné » et la CI émet un avertissement.

### 4.5 Cloudflare Pages et sauvegardes

Pas à pas : [supabase/README.md](supabase/README.md) §9 (déménagement, `APP_URL` en dernier) et §10 (clé age, `SUPABASE_DB_URL`,
`BACKUP_AGE_RECIPIENT`, premier lancement manuel du workflow *Backup*, test de restauration trimestriel).

## 5. Limites connues

- Un administrateur du projet Supabase lit les données (pas de chiffrement de bout en bout, choix assumé).
- Jetons de session dans `localStorage` (supabase-js) : une faille XSS les exposerait ; la CSP stricte (`script-src 'self'`) est la parade.
- Copie locale (IndexedDB) non chiffrée sur l'appareil ; effaçable à la déconnexion.
- Base commune des produits sans modération : deux comptes peuvent confirmer un produit fantaisiste (correction au tableau de bord).
- GitHub Pages (tant que `APP_URL` est vide) n'envoie aucun en-tête : pas de protection contre l'intégration dans un cadre.
- Les workflows planifiés d'un dépôt public sont désactivés après 60 jours sans activité : surveiller *Backup*.

## 6. v1.8.1 : mode local quand le consentement ne peut pas être vérifié

Incident : app v1.8.0 en ligne avant la migration 4 (workflow *Supabase* manuel non relancé) ; `my_privacy_consent()`
absente (`PGRST202`), app fermée pour tous les comptes sans consentement en cache. Même blocage au premier lancement hors ligne.

- Vérification impossible (hors ligne, délai de 10 s dépassé, erreur serveur, fonction absente) : état `error`, l'app s'ouvre
  en **mode local**. Rien n'est envoyé au serveur : ni synchronisation, ni scan, ni base commune, ni profil, ni foyer
  (`onlineReady()`). Bandeau dans l'app, détail et bouton *Réessayer* dans Réglages → Compte.
- Nouvel essai automatique : 30 s, doublé à chaque échec, 10 min au plus ; aussi au retour au premier plan et du réseau.
- Résultat `ok` : la synchronisation démarre. Résultat `required` : écran de consentement, après l'enregistrement de la saisie
  en cours s'il y en a une. Les données saisies en mode local ne partent qu'après le consentement.
- Le déploiement du serveur reste manuel (jeton à durée courte, §4.2.7) : l'ordre *migration, puis app* reste à respecter,
  ce mode évite seulement le blocage quand il ne l'est pas.
