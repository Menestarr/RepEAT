# SPEC v1.7 : compte obligatoire, fin de l'export, base commune des produits

Suite de [SPEC-v1.6.md](SPEC-v1.6.md). Serveur : migration 3. Dexie : inchangé.

## 1. Compte obligatoire

### 1.1 Règle

- L'app construite pour la production exige un compte : sans session, elle affiche l'écran de connexion (code à 6 chiffres par e-mail, inchangé) et rien d'autre.
- La construction échoue si `VITE_SUPABASE_URL` ou `VITE_SUPABASE_PUBLISHABLE_KEY` manque. Le serveur de dev et les tests restent possibles sans configuration (app locale, mention « version locale de développement » dans À propos).
- Écran de connexion : données de l'appareil déjà présentes et jamais rattachées (app utilisée sans compte avant la v1.7) : elles sont rattachées au premier compte connecté et envoyées (comportement v1.5 §3.6). Rattachées à un compte : invitation à se reconnecter avec la même adresse.
- Données d'un autre compte sur l'appareil après connexion : bandeau global « synchronisation en pause » vers Réglages (choix v1.5 §3.8 inchangé).

### 1.2 Hors ligne

supabase-js annonce « pas de session » dès que le jeton d'accès (1 h) a expiré et ne peut être renouvelé faute de réseau ; il garde pourtant la session enregistrée et réessaie seul. Il ne l'efface que si le serveur la refuse (déconnexion, compte supprimé, autres appareils déconnectés).

- Au démarrage, la session enregistrée est lue dans `localStorage` (clé par défaut de supabase-js 2, `sb-<sous-domaine>-auth-token`), sans réseau : l'app s'ouvre directement, hors ligne compris.
- Session annoncée absente mais encore enregistrée : l'app reste ouverte, la synchronisation attend le renouvellement.
- Session effacée : écran de connexion. Les données restent sur l'appareil, rattachées au compte.

### 1.3 Suppression du compte

Supprime aussi les données de l'appareil : sans export, des données détachées n'auraient plus d'usage, et un autre compte connecté ensuite les adopterait.

## 2. Fin de l'export et de l'import

- Supprimés : export complet, export du catalogue, import de fichier, rappel de sauvegarde, carte « Bienvenue », réglage `last_full_export_at` (une valeur déjà enregistrée est ignorée).
- La sauvegarde est le compte ; le partage du catalogue passe par le foyer (v1.6).
- Les règles de validation des entités restent (`src/domain/entities.ts`) : toute ligne reçue du compte est vérifiée avant écriture.
- Entités non envoyables (identifiant non UUID d'un ancien import) : toujours comptées et gardées sur l'appareil.
- RGPD, droit à la portabilité (art. 20) : plus de bouton dans l'app, par décision produit. Une demande se traite à la main : `select kind, data from public.entities where owner_id = '<user_id>'`, plus le catalogue de son foyer.

## 3. Base commune des produits

> Statuts, priorité entre sources, modération : remplacés par [SPEC-v1.26.md](SPEC-v1.26.md).

### 3.1 Principe

Une table `products` partagée par tous les comptes : un produit par code-barres, alimentée par les scans. À terme, elle peut remplacer Ciqual dans la recherche ; en v1.7 elle passe avant Ciqual.

- `source = 'off'`, `status = 'verified'` : produit trouvé dans Open Food Facts lors d'un scan. Toujours prioritaire.
- `source = 'user'` : produit inconnu d'OFF, créé par un utilisateur après un scan sans résultat. `status = 'proposed'` tant qu'un seul compte l'a saisi, `'confirmed'` quand deux comptes au moins ont saisi des valeurs concordantes.
- `scan_count` : nombre de comptes distincts qui ont scanné ou ajouté le produit (classement).

### 3.2 Confidentialité

- `product_scans` (qui a scanné quoi) et `product_proposals` (valeurs saisies par chaque compte) : jamais lisibles par un client, supprimés avec le compte (cascade). Ils servent au comptage par compte distinct et aux votes.
- Le serveur sait déjà quels codes-barres figurent dans le catalogue de chacun (`entities`) : ces tables n'apprennent rien de plus à l'exploitant ; elles ne sont exposées à personne d'autre.
- `products` ne contient aucun identifiant de compte. Un produit reste après la suppression du compte de qui l'a proposé.

### 3.3 Propositions

- Après un scan sans résultat, l'aliment créé (personnel, avec code-barres) est proposé : nom, valeurs pour 100 g. Une modification ultérieure remplace la proposition du compte (une seule par compte et par code).
- Produit déjà proposé, trouvé par scan ou par recherche : l'utilisateur vérifie les valeurs (avertissement « à vérifier ») ; à l'ajout, ses valeurs comptent comme sa proposition.
- Concordance : même unité (100 g ou 100 ml) ; kcal à ±5 kcal ou ±5 % ; protéines, glucides, lipides à ±1 g ou ±10 % ; valeurs absentes des deux côtés.
- Valeurs du produit : celles de la proposition qui recueille le plus de propositions concordantes (la plus ancienne à égalité).
- OFF connaît ensuite le produit : ses valeurs remplacent celles des utilisateurs ; les nouvelles propositions sont ignorées (`'verified'`).
- Limite : 30 propositions par heure et par compte (`RPE12`) ; valeurs hors bornes (`RPE13`).
- Envoi en arrière-plan, en ligne seulement : l'aliment est enregistré sur l'appareil quoi qu'il arrive. Hors ligne, la proposition n'est pas envoyée (pas de file dédiée ; elle part à la prochaine modification de l'aliment en ligne).
- Pas de modération en v1.7 : un nom ou des valeurs fantaisistes se corrigent depuis le tableau de bord (table `products`).

### 3.4 Recherche

- `search_products(q)` : tous les mots de la requête (minuscules, sans accents, pluriel en s/x toléré), 3 caractères au moins ; produits vérifiés ou confirmés d'abord, puis les plus scannés ; 20 résultats.
- Sélecteur d'aliment : mes aliments, puis **produits scannés** (badge « Scanné », « À vérifier » si proposé), puis aliments génériques et Ciqual. Les produits déjà dans mon catalogue (même code-barres) n'apparaissent pas deux fois. Hors ligne : section absente, sans message.
- Choisir un produit scanné ouvre la vérification (comme après un scan), puis l'ajoute. Produit OFF : utilisation notée (`note_product`) pour le classement.

### 3.5 Edge Function `off-product`

- Produit trouvé (OFF, cache compris) : enregistré dans `products` (`save_off_product`, réservé à `service_role`), scan de l'utilisateur noté.
- Inconnu d'OFF : produit `source = 'user'` renvoyé s'il existe, avec `community: { status, scans }`. Une app v1.6 l'affiche comme un produit OFF (champ inconnu ignoré) : sans conséquence durable, elle se met à jour.
- Un échec de la base commune n'empêche jamais la réponse.

### 3.6 Licence

Les produits `source = 'off'` sont des extraits d'Open Food Facts (ODbL) : la mention est conservée dans l'app. `products` mêle ces données et des saisies d'utilisateurs : c'est une base dérivée. Tant qu'elle ne sert qu'à l'app, rien de plus à faire ; si elle était un jour publiée ou partagée hors de l'app, elle devrait l'être sous ODbL.

## 4. Données serveur (migration 3)

```
products(barcode pk, name 1..120, brand, kcal/prot/carb/fat pour 100 g ou 100 ml, per, quantity,
         source 'off'|'user', status 'verified'|'proposed'|'confirmed', scan_count, search_text (généré), dates)
product_scans(barcode → products, user_id → auth.users on delete cascade, scanned_at)
product_proposals(barcode, user_id → auth.users on delete cascade, valeurs, per, dates)
```

- `pg_trgm` (schéma `extensions`) : index trigramme sur `search_text`. Repli des accents par `translate` (pas d'extension `unaccent`), indépendant de la locale.
- RLS sur les trois tables ; `products` lisible par `authenticated`, aucune écriture directe ; les deux autres inaccessibles aux clients.
- Fonctions : `search_products`, `propose_product`, `note_product` (authenticated), `save_off_product` (service_role, security definer). `search_path` vide partout.
- Verrou consultatif par code-barres pour les écritures concurrentes (propositions, données OFF).
- Compteur `scan_count` tenu par déclencheur, suppressions de compte comprises ; statut recalculé quand une proposition disparaît.

## 5. Tests

- SQL (`products.test.sql`) : repli des accents, produit OFF et compteur par compte distinct, propositions (discordance, confirmation, remplacement, unité), priorité d'OFF, validation et limite, recherche (accents, marque, pluriels, tous les mots, longueur minimale, ordre), confidentialité et droits (client, anonyme), `note_product`, suppression de compte (compteur, statut, produit gardé).
- Tests SQL locaux en UTF-8 (`initdb -E UTF8 --locale=C`), comme Supabase et la CI.
- Client : lecture de la session enregistrée (clé et format de supabase-js vérifiés sur la bibliothèque elle-même), validation des entités, lignes `products`, client de la base commune, aliment personnel créé depuis un produit d'utilisateurs.

## 6. Déploiement

Migration 3, puis Edge Function (workflow Supabase), puis app. L'app v1.6 installée continue de fonctionner après la migration 3.

## 7. Hors v1.7

- Modération des produits proposés (signalement, liste noire).
- Recherche dans la base commune sans réseau (copie locale des produits les plus scannés).
- Retrait de Ciqual de la recherche, quand la base commune sera assez fournie.
