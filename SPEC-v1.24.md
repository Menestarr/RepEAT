# SPEC v1.24 : emoji et image du plat des recettes

Suite de [SPEC-v1.23.md](SPEC-v1.23.md). Dexie : version 6 (table `recipeImages`, curseurs remis à zéro). Champ
optionnel `Recipe.emoji`. Format du client inchangé (5). Serveur : migration 16 (type `recipeImages`), Edge Function
`reel-recipe` (couverture renvoyée, image de la page web).

Besoin : rendre le catalogue plus vivant. Une image du plat pour les recettes importées (vidéo, page web) ou prises en
photo, et un emoji propre à chaque recette.

## 1. Emoji

- `Recipe.emoji?` : un seul graphème pictographique (`isRecipeEmoji`), 32 unités UTF-16 au plus.
- Emoji affiché (`recipeEmoji`) : choisi, sinon suggéré d'après le nom (`suggestEmoji`), sinon celui de la catégorie.
  La suggestion n'est pas enregistrée : renommer la recette la met à jour, et une meilleure table de mots-clés profite
  aux recettes existantes.
- Suggestion : mots-clés sans accents ni casse (« œ » lu « oe »), au début d'un mot, du plus précis au plus général :
  plat (poke, pancakes, gaufres…) avant ingrédients, fruit ou légume avant laitage.
- Écran Recette : bouton emoji (feuille : « Automatique », grille de choix, saisie libre au clavier emoji, premier
  emoji retenu). Brouillon : `emoji` (null = automatique).
- Affiché : carte du catalogue, écran Jour (entrées, suggestions), recettes supprimées. En-têtes de catégorie
  inchangés.

## 2. Image du plat

- Entité `recipeImages` (catalogue, partagée par le foyer), `id` = id de la recette : une image par recette.
  `{ type: 'image/webp' | 'image/jpeg', data (base64), width, height, source: 'video' | 'web' | 'photo' }`.
- Vignette faite dans le navigateur (`makeThumbnail`) : orientation EXIF appliquée, plus grand côté 320 px, WebP (JPEG
  si le navigateur n'encode pas le WebP), qualité 0,82 à 0,5 puis côté 256, 200, 160 px jusqu'à 24 Ko au plus. Au-delà :
  pas d'image. Ré-encodée par le canvas : aucune métadonnée de l'appareil (EXIF, GPS) n'est gardée.
- Validation à l'écriture et à la réception : type, source, base64 de 32 000 caractères au plus, côtés de 1 à 320.
- Retrait : tombstone sans données (`data` vide), pour libérer l'espace du compte. Recette supprimée : l'image reste
  (restauration).
- Espace : environ 30 Ko par image dans le quota de 20 Mio du propriétaire (foyer pour le catalogue).
- Serveur (migration 16) : `recipeImages` ajouté aux types (`entities_kind`), au catalogue du foyer
  (`entities_before_write`, `move_catalog`). Pas de relèvement de `min_client_format` : une app v1.23 garde `emoji`
  (copie de l'objet recette) et compte les images comme éléments ignorés jusqu'à sa mise à jour, qui relit tout
  (Dexie version 6).

## 3. Écran Recette

- En haut de la fiche : emoji, vignette (ou « Pas d'image »), « Ajouter une photo » / « Changer la photo » (appareil
  photo ou galerie), « Retirer ».
- Brouillon : `image` absente = celle de la recette, null = retirée, objet = nouvelle vignette. Enregistrement : même
  transaction que la recette (`RecipeSaveInput.emoji`, `RecipeSaveInput.image`).

## 4. Import depuis un lien

- Vidéo : relecture, section « Image du plat » : couverture de la publication (renvoyée par `analyze`, champ `cover`)
  et images extraites de la vidéo, au choix, ou « Aucune ». Par défaut : la couverture, sinon la dernière image de la
  vidéo (le plat fini, le plus souvent).
- Page web : la fonction de page de l'acteur Apify lit l'image de la recette JSON-LD (`Recipe.image` : texte, liste ou
  `ImageObject`, recette imbriquée comprise), sinon `og:image`, sinon `twitter:image`, et la télécharge avec
  `context.sendRequest` (crawlee 3, réponse en buffer, 8 s) : HTTPS, JPEG, PNG ou WebP, 1,5 Mo au plus. Le serveur ne
  contacte toujours pas le site (v1.20). Image gardée dans le cache de la page (30 jours), renvoyée par `analyze`
  (`cover`), jamais envoyée au modèle. `pageFunctionTimeoutSecs` passe de 15 à 25 s.
- Couverture validée côté client (`isCover`) : type d'image autorisé, base64 borné. Serveur antérieur : pas de `cover`,
  import inchangé.
- Création : vignette faite au moment de « Créer la recette », gardée dans le brouillon ; échec : brouillon créé sans
  image, motif affiché.

## 5. Catalogue

- Carte avec image : vignette 56 px à la place de la pastille, emoji en badge dans le coin. Sans image : pastille
  emoji (v1.23).

## 6. Confidentialité

- Politique : image du plat parmi les données de l'app ; image de la recette parmi le contenu des pages importées
  conservé 30 jours. Version de la politique inchangée (contenus publics, aucune nouvelle finalité).

## 7. Tests

`tests/v124.test.ts` : emoji (validation, saisie, suggestions, affichage), vignette (bornes, dimensions, budget
d'encodage, adresse `data:`), validation à la réception, enregistrement (création, modification, retrait, refus,
brouillon), fonction de page (JSON-LD imbriqué, `og:image`, refus), lecture du résultat, couverture.
`supabase/tests/recipe_images.test.sql` : type accepté, `move_catalog`, foyer, tombstone, départs.
