# Tutoriels vidéo

Vingt tutoriels courts (25 à 50 s), un par fonctionnalité, filmés sur la vraie app.

- Format : vertical 1080x1920, H.264 en 60 i/s, son AAC normalisé à -16 LUFS.
- Rendu interne en 240 i/s, ramené à 60 i/s avec un flou de mouvement : les défilements, les feuilles et les
  animations restent fluides.
- Texte à l'écran, sans voix ; musique de fond douce et bruitages des touchers.

| # | Fichier | Sujet |
|---|---|---|
| 01 | `01-demarrer` | Connexion par code, consentement, objectif |
| 02 | `02-composer-sa-journee` | Ajouter des recettes au menu, lire le cercle et les macros |
| 03 | `03-creer-une-recette` | Ingrédients, quantités, mode de cuisson |
| 04 | `04-ajouter-un-aliment` | Ajouter un aliment seul (une pomme au goûter) |
| 05 | `05-scanner-un-code-barres` | Scanner un produit, vérifier sa fiche |
| 06 | `06-valider-sa-journee` | Valider la journée : série, jokers, succès |
| 07 | `07-recettes-modulables` | Remplacer un ingrédient, changer la cuisson |
| 08 | `08-mode-macros` | Viser une quantité de protéines |
| 09 | `09-quantites-saisies` | Noter ce qui a été réellement pesé |
| 10 | `10-importer-depuis-un-lien` | Importer une recette depuis une vidéo (comptes autorisés) |
| 11 | `11-gerer-ses-recettes` | Modifier, supprimer, restaurer |
| 12 | `12-creer-un-aliment` | Créer un aliment perso |
| 13 | `13-suggestions` | Compléter la journée avec les suggestions |
| 14 | `14-modeles-de-journee` | Enregistrer et réutiliser une journée type |
| 15 | `15-liste-de-courses` | Liste de courses des jours prévus |
| 16 | `16-feuille-du-jour` | La vue cuisine, total par aliment |
| 17 | `17-foyer` | Inviter, partager ses journées, feuille du foyer |
| 18 | `18-rappel` | Activer et recevoir le rappel du soir |
| 19 | `19-cycle` | Suivi du cycle, phase du jour, recettes adaptées |
| 20 | `20-apparence` | Thème et couleur |

## Fonctionnement

- **L'app filmée est l'app réelle** : `build-app.sh` produit un build de production dans `build/app`, branché sur
  `https://demo.supabase.co`. Ce serveur n'existe pas : Playwright intercepte chaque requête et `lib/mock.mjs` y
  répond (authentification, tables, RPC, Edge Functions). Aucune requête ne sort de la machine.
- **Données de démo** : `lib/seed.ts` les écrit avec les repositories de l'app (sur fake-indexeddb). Les identifiants
  sont déterministes. Le serveur simulé sert ces données au premier pull de synchronisation : l'app démarre avec un
  catalogue, une phase de prise de masse et un historique cohérents.
- **Temps virtuel** : l'horloge de la page (Playwright clock) avance d'exactement 1/240 s par image. Les animations
  CSS et Web Animations sont mises en pause puis placées à l'instant de chaque image (`SYNC_SCRIPT` dans
  `lib/engine.mjs`). Le rendu ne dépend donc pas de la vitesse de la machine.
- **Interactions** : les touchers passent par `page.touchscreen`, le texte par le clavier. Le doigt, les sous-titres,
  les zooms de caméra, l'intro et la fin sont dessinés par `stage.html`, la scène qui contient l'app dans une iframe.
- **Ce qui est simulé** (et absent d'un navigateur sans écran) :
  - la caméra et la lecture du code-barres (`lib/camera.mjs`) : produit fictif, mais code EAN-13 valide ;
  - les notifications push et la demande d'autorisation (`lib/push.mjs`) ;
  - le maintien de l'écran allumé (Wake Lock).
- **Image** : capture JPEG par CDP, envoyée à ffmpeg. Le filtre `tmix=frames=4,fps=60` produit le flou de mouvement,
  encodé en libx264 (crf 17, preset slow, tune animation).
- **Son** : `audio.py` (numpy, scipy) synthétise la musique et place les bruitages d'après `build/out/<slug>.events.json`.
  `mux.sh` assemble l'image et le son, puis normalise le volume.

Marques, produits et comptes montrés sont fictifs : Laiterie du Val, camille.cuisine, Camille, Alex.

## Utilisation

Prérequis :

- Node et les dépendances du projet (`npm ci`) ;
- Playwright avec Chromium ;
- ffmpeg ;
- Python 3 avec numpy et scipy.

```bash
tutos/build-app.sh                                  # build de l'app de démo (à refaire après un changement de l'app)
node tutos/render.mjs 07                            # aperçu : une image toutes les 0,5 s dans build/out/07-….preview/
node tutos/render.mjs 07 --at 3,8.5                 # aperçu aux instants donnés
tutos/sheet.sh tutos/build/out/07-recettes-modulables.preview 6   # planche contact des aperçus
node tutos/render.mjs all --render --jobs 4         # vidéos 240 → 60 i/s, sans son
tutos/mux.sh 07-recettes-modulables …               # son, puis tutos/videos/<slug>.mp4
```

Ordres de grandeur sur 4 cœurs :

- aperçu : environ 150 images par seconde de calcul ;
- rendu : environ 13 images par seconde et par tâche, soit 10 à 15 min pour un tutoriel de 35 s ;
- les tâches parallèles (`--jobs`) se cumulent sans se ralentir.

En cas d'échec d'un scénario, l'état de l'écran est enregistré dans `build/out/<slug>.fail.png`.

## Publication dans l'écran Aide

L'app sert les vidéos sous `tutos/<tag>/` ([SPEC-v1.23.md](../SPEC-v1.23.md)). Elles ne sont pas dans git : la CI les
copie depuis la release GitHub `<tag>` (`npm run fetch:tutorials`) en vérifiant les empreintes de `tutos/release.json`.

Une release publiée ne change plus. Après un nouveau rendu :

1. `node tutos/publish.mjs tutos-v2` : affiches (`videos/<slug>.jpg`) et `tutos/release.json` ;
2. `TUTORIALS_TAG = 'tutos-v2'` dans `src/ui/tutorials.ts`, durées mises à jour (vérifiées par `tests/tutorials.test.ts`) ;
3. publier la release, au choix :
   - `node tutos/publish.mjs tutos-v2 --upload`, avec un `gh` autorisé à créer une release ;
   - sinon, une branche jetable `tutos-v2-assets` (`git worktree add --orphan`) avec `files/` (les 40 fichiers),
     `SHA256SUMS` (tiré de `release.json`) et `.github/workflows/publish-tutos.yml`, copié de `tutos/publish-tutos.yml`
     (tag et commit source à changer). Le workflow vérifie les empreintes et crée la release avec le jeton de GitHub
     Actions. Supprimer la branche ensuite ;
4. commiter `tutos/release.json` et `src/ui/tutorials.ts`.

## Écrire un scénario

Un scénario (`scenarios/NN-slug.mjs`) exporte :

- `id`, `slug`, `title`, `goal` ;
- les données de départ : `route`, `clock`, `seed` (options de `lib/seed.ts`), `server` (état du serveur simulé,
  objet ou fonction des données de démo) ;
- `ready` : un sélecteur attendu avant de commencer ;
- `outro` : `{ title, sub }` ;
- `play(f)` : le déroulé.

Dans `play`, `f` est le film :

- `f.say(html, durée)` : sous-titre ; le texte entre `<em>` est mis en couleur ;
- `f.tap(cible)` : toucher ;
- `f.type(texte)`, `f.clear()` : saisie au clavier ;
- `f.choose(select, option)` : choix dans une liste ;
- `f.scroll(dy)` : défilement ;
- `f.reveal(cible)` : rendre un élément visible ;
- `f.ring(cible, durée)` : cerclage d'un élément ;
- `f.zoom(cible, s)` : zoom de caméra ;
- `f.wait(s)` : pause ;
- `f.skip(ms)` : saut dans le temps ;
- `f.sfx(type)` : bruitage ;
- `f.act(fn)` : action libre sur la page de l'app.

Une cible est une fonction `(app) => Locator`. Les repères communs de l'interface sont dans `lib/ui.mjs`.
