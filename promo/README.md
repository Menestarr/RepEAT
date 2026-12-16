# Film promotionnel RepEAT

`RepEAT-pub.mp4` : 40 s, 1080x1920, 60 i/s, H.264 + AAC, -14 LUFS (réseaux sociaux).

Tout est généré : aucune capture de l'app, aucun fichier média externe.

| Fichier | Rôle |
|---|---|
| `index.html` | Le film : scènes en HTML/CSS, `renderAt(t)` dessine l'image à l'instant `t` (s). Police Nunito lue dans `node_modules`. |
| `render.mjs` | Sert le dépôt en local, appelle `renderAt` pour chaque image et la capture (Playwright, Chromium). |
| `audio.py` | Musique (house, 120 BPM, fa majeur) et bruitages synthétisés, calés sur les mêmes instants que `index.html`. |
| `mux.sh` | Fusionne 4 sous-images par image (flou de mouvement), normalise le son, encode. |

## Régénérer

Prérequis : `npm ci` (police), Playwright avec Chromium, Python 3 avec `numpy` et `scipy`, `ffmpeg`.

```sh
node promo/render.mjs --at 8.9,16.7,25.2   # aperçus : promo/build/preview
node promo/render.mjs                       # images : promo/build/frames (9 600 images, environ 13 min, 1,7 Go)
python3 promo/audio.py                      # promo/build/audio.wav
promo/mux.sh                                # promo/RepEAT-pub.mp4
```

`promo/build/` n'est pas versionné. Pour un rendu rapide sans flou : `node promo/render.mjs --fps 60` puis `FPS=60 promo/mux.sh`.

## Modifier

- Textes et rythme : chaque scène de `index.html` déclare ses instants (`scene('s4', 7.95, 14.25, …)`, `taps`, `dropT`…).
  Un instant déplacé dans `index.html` doit l'être aussi dans `audio.py` (section « Bruitages calés sur l'image »).
- Musique : `audio.py` produit une piste synthétisée. Pour une vraie musique sous licence, remplacer `build/audio.wav`
  avant `mux.sh` (garder le temps fort à 6,0 s, entrée du logo).
- Six recettes du défilement « Tes recettes » sont fictives (valeurs indicatives) ; les chiffres des scènes kcal, journée
  et série suivent les calculs de l'app.
