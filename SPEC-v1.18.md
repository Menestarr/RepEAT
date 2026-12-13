# SPEC v1.18 : recette depuis une vidéo TikTok

Suite de [SPEC-v1.17.md](SPEC-v1.17.md). Dexie : inchangé (version 5). Format du client inchangé (4). Serveur :
migration 11 (clé du cache par plateforme, liens courts), Edge Function `reel-recipe` étendue.

Besoin : coller le lien d'une vidéo TikTok comme celui d'un reel Instagram. Même parcours, même analyse, même revue.

## 1. Décisions

- Même fonction, même écran : seuls la reconnaissance du lien, l'acteur Apify et les médias changent. Le reste (analyse,
  revue, brouillon, quotas) est commun aux deux plateformes.
- Liens courts (`vm.tiktok.com/<code>`, `vt.tiktok.com/<code>`, `tiktok.com/t/<code>`, ceux que donne « Copier le
  lien » dans l'app TikTok) : résolus par l'acteur Apify, jamais par une requête du serveur vers TikTok. La
  correspondance lien court → vidéo est gardée (`reel_aliases`) : le même lien court revenu passe par le cache sans
  nouvel appel payant. Chaque partage produisant en principe un lien court différent (non vérifié), deux comptes qui
  importent la même vidéo par deux liens courts paient deux appels.
- Vidéo téléchargée par l'acteur dans le stockage Apify (`shouldDownloadVideos`), relayée par le serveur depuis ce
  stockage : les liens du CDN de TikTok sont liés à la session de l'acteur. Coût Apify plus élevé par import.
- Cache : clé `(platform, code)` (migration 11) plutôt qu'un préfixe dans le code.
- Compatibilité : la fonction accepte encore `{shortcode}` sans plateforme (Instagram) et renvoie `shortcode` pour une
  publication Instagram, pour une app v1.17 restée ouverte. Une app v1.18 face à une fonction v1.17 (quelques minutes
  pendant le déploiement) échoue sur « Import impossible ».

## 2. Lien (`parseReelLink`)

- Instagram : inchangé (SPEC v1.17 §3). Mot à mot, ponctuation finale retirée ; mots contenant `instagram.com/` ou
  `tiktok.com/`.
- Refusés pour toute plateforme : identifiants dans l'URL, port autre que 80 ou 443.
- TikTok, publication identifiée (`kind: 'post'`) : hôte `tiktok.com`, `www.tiktok.com` ou `m.tiktok.com`, chemin
  exact `/@<compte>/video/<id>` ou `/@<compte>/photo/<id>` (diaporama). Compte `[A-Za-z0-9._]{1,64}`, identifiant
  `[0-9]{10,25}` gardé en texte (19 chiffres > 2^53). Lien canonique `https://www.tiktok.com/@<compte>/{video|photo}/<id>`.
- TikTok, lien court (`kind: 'short'`) : `vm.tiktok.com/<code>` et `vt.tiktok.com/<code>` (un seul segment),
  `tiktok.com/t/<code>` et `www.tiktok.com/t/<code>` ; code `[A-Za-z0-9_-]{5,32}`. Clé de correspondance `vm:<code>`,
  `vt:<code>` ou `t:<code>`, lien transmis sans paramètres.

## 3. Serveur

### 3.1 Edge Function `reel-recipe`

- `source` `{url}` : lien identifié : cache `(platform, code)`. Lien court : correspondance, puis cache. Cache frais
  (moins de 6 h) : réponse sans appel. Sinon quota `source`, acteur de la plateforme. Lien court : l'identifiant renvoyé
  par l'acteur fait foi ; la correspondance est écrite après le cache (clé étrangère).
  Réponse `{platform, code, url, caption, owner, has_video, has_image}` (+ `shortcode` pour Instagram). `url` : lien
  canonique de la publication (lien court résolu), null si inconnu.
- `video`, `analyze` : `{platform, code}` (ou `{shortcode}`, §1). Réponse de l'analyse `{platform, code, recipe}`.
- Secrets : `APIFY_TIKTOK_ACTOR` facultatif (défaut `clockworks~tiktok-scraper`) ; les autres inchangés.
- Médias : Instagram inchangé. TikTok : vidéo du stockage Apify seulement (hôte exact `api.apify.com`, chemin
  `/v2/key-value-stores/`, jeton Apify joint) ; couverture du stockage Apify ou des CDN `tiktokcdn.com`,
  `tiktokcdn-us.com`, `tiktokcdn-eu.com`. Redirection du stockage Apify : une seule, suivie sans jeton, vers HTTPS sur
  `apify.com`, `apifyusercontent.com` ou `amazonaws.com` (`isApifyRedirectTarget`). Aucune autre redirection suivie.
- Messages : « Lien non reconnu : collez le lien d'un reel Instagram ou d'une vidéo TikTok. », « {Instagram|TikTok} ne
  répond pas… », « Récupération de la publication impossible… ».
- Journal : plateforme, code, action, résultat, statut (`alias_cache` : lien court servi par le cache).

### 3.2 Acteur TikTok (à vérifier)

- Entrée : `{postURLs: [lien], resultsPerPage: 1, shouldDownloadVideos: true, shouldDownloadCovers: true,
  shouldDownloadSubtitles: false, shouldDownloadSlideshowImages: false}`, même point d'accès synchrone et mêmes délais
  qu'Instagram (60 s d'exécution).
- Lecture défensive (`normalizeTiktokItems`) : identifiant `id` (texte seulement : un nombre JSON de 19 chiffres est
  arrondi) sinon lu dans `webVideoUrl` ; autre identifiant que celui du lien : refusé. Légende `text` (repli `desc`),
  compte `authorMeta.name`, vidéo dans `mediaUrls` (stockage Apify seulement), couverture `videoMeta.coverUrl` ou
  `videoMeta.originalCoverUrl`. Lien : `webVideoUrl` s'il est reconnu, sinon reconstruit depuis le compte, sinon celui
  du lien collé (lien identifié).
- Non vérifiés en direct (documentation inaccessible lors du développement) : liens courts acceptés par l'acteur, noms
  des champs, forme des liens du stockage, redirection éventuelle, accès au stockage avec le jeton, durée d'une
  exécution avec téléchargement de la vidéo.

### 3.3 Analyse

- Prompt système : « publication vidéo (reel Instagram ou vidéo TikTok) » ; reste inchangé (SPEC v1.17 §4.3).
- Message de la légende : plateforme et compte cités (« compte TikTok @… »).

## 4. Données serveur (migration 11)

- `reel_sources` : `shortcode` renommée `code`, colonne `platform` (`instagram` ou `tiktok`, lignes existantes en
  `instagram`), clé primaire `(platform, code)`, contrainte du code selon la plateforme (forme de `isCode`).
- `reel_aliases(alias pk, platform = 'tiktok', code, resolved_at)`, clé étrangère `(platform, code)` vers
  `reel_sources` `on delete cascade` : purgée avec la publication (30 jours). RLS sans politique, droits retirés à
  `anon` et `authenticated`, `service_role` seul.
- Déploiement : la fonction v1.17 lit `shortcode` ; entre la migration et le redéploiement de la fonction (étapes
  suivantes du workflow *Supabase*), ses appels échouent (500, à réessayer).

## 5. Client

- `fetchReelVideo`, `analyzeReel` : `{platform, code}`. Réponse de la source validée : plateforme, code de la forme de
  la plateforme, lien null ou HTTPS reconnu par `parseReelLink` sur la même plateforme.
- Écran : « Importer une vidéo », « Lien de la vidéo », consigne « Dans Instagram ou TikTok : Partager, puis Copier le
  lien. », « Recette de @compte sur {plateforme} ». Bouton du catalogue « Depuis une vidéo ». Route inchangée
  (`/import-reel`).
- Lien de la préparation (SPEC v1.17 §10) : le lien canonique renvoyé par le serveur, sinon le lien collé. Libellé
  « Voir sur tiktok.com » (préfixes `www.`, `m.`, `vm.`, `vt.` retirés).

## 6. Confidentialité

- Destinataires inchangés (Apify, Anthropic) ; texte de la politique étendu à TikTok, durée de la correspondance des
  liens courts (30 jours au plus) ajoutée. `PRIVACY_VERSION` inchangée : aucune donnée personnelle nouvelle (à
  réévaluer par le responsable du traitement).

## 7. Tests

- Vitest (`tests/v118.test.ts`) : liens TikTok (formes acceptées, liens courts, hôtes et chemins piégés), `isCode`,
  `isAlias`, `refOf` (dont `{shortcode}`), stockage Apify et médias par plateforme, cibles de redirection, lecture de
  l'acteur (identifiant en texte, en nombre, dans le lien ; autre vidéo ; médias écartés), message de la légende,
  validation de la réponse de la source et corps des appels. `tests/v117.test.ts` adapté aux nouvelles signatures.
- SQL (`reel_tiktok.test.sql`) : mise à jour d'une base v1.17 avec les droits par défaut de Supabase (ligne conservée en
  `instagram`, clé primaire), accès refusé à `anon` et `authenticated`, contraintes, clé étrangère, cascade.
  `reel_import.test.sql` vérifie le schéma de la migration 10 seule.
- Non couverts automatiquement : services réels (TikTok, Apify, Anthropic), enchaînement des actions de la fonction.

## 8. Limites

- Celles de SPEC v1.17 §9, pour TikTok aussi. Sur TikTok, les quantités sont souvent dites à l'oral : plus de quantités
  « à saisir » qu'avec Instagram.
- Diaporamas TikTok (`/photo/`) : légende et couverture seulement (images du diaporama non téléchargées).

## 9. v1.18.1 : aliments seuls comptés à 50 kcal près

Remplace la règle de SPEC v1.15 §2 (« kcal exactes arrondies à la kcal »).

- kcal comptées d'un aliment seul (`foodKcal`) : kcal exactes arrondies à 50 kcal, demi vers le haut (`roundHalfUp`,
  tolérance flottante). Pas de plancher : moins de 25 kcal comptent 0 kcal (une recette à quantités saisies garde son
  plancher de 50 kcal, v1.16 §3). Le total du jour redevient un multiple de 50.
- Calculé à la lecture depuis la quantité et l'instantané : aucun champ stocké, format inchangé. Effet rétroactif
  assumé : le total des journées passées (progression, marge de réussite, succès), les modèles et la feuille du foyer
  suivent la nouvelle règle.
- `foodPortion` : `delta_kcal` = kcal exactes moins kcal comptées (« arrondis ± N kcal » du Jour, « Écart d'arrondi » de
  la Fiche) ; écart de la ligne toujours nul (quantité pesée telle quelle). Macros exactes.
- Feuille de quantité : kcal comptées en premier, kcal exactes en rappel si elles diffèrent (« 150 kcal (157 exactes) »).
- « Compléter le reste » inchangé : plus grande quantité dont les kcal exactes n'excèdent pas le reste. Les kcal
  comptées n'excèdent donc jamais le reste ; avec un pas grossier (unités, cuillères), elles peuvent finir 50 kcal en
  dessous (2,5 bananes : 270 kcal exactes, 250 comptées pour un reste de 300).
- Tests : `tests/v115.test.ts` adapté (arrondi, 0 possible, demi vers le haut, écart, journée validée à la limite de la
  marge, feuille du foyer).
