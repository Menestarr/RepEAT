# RepEAT v1.28 : panier Carrefour (administrateurs)

Bouton « Préparer mon panier Carrefour » dans la liste de courses. Visible des administrateurs (`ADMIN_EMAILS`), contrôlé
par le serveur à chaque appel. Le message « Envoyer à Claude » (v1.27 §3) reste disponible pour tous, et en secours.

## 1. Parcours

1. Magasin : livraison (adresse complète, entrepôt choisi par Carrefour) ou Drive (ville, choix dans une liste). Gardé sur
   l'appareil, jamais synchronisé.
2. Produits : chaque aliment est associé une fois à un produit (§2). Nombre de paquets proposé, modifiable, 0 pour exclure.
3. Panier : articles ajoutés, total hors livraison, articles refusés, puis lien vers Carrefour.fr, où les produits, formats et
   quantités sont à vérifier.

Le compte Carrefour est celui du navigateur qui ouvre le lien : un compte par administrateur, aucun identifiant dans RepEAT.
Créneau et paiement : sur Carrefour.fr. Chaque préparation crée un nouveau panier, ajouté au panier du compte à l'ouverture.

## 2. Produit associé

- `pantry.product` : `gtin`, `quantity` et `unit` (contenu du paquet). Partagé par le foyer avec le placard. Optionnel : aucune migration.
- Code : celui de l'aliment s'il a été scanné, sinon scan, saisie, ou lien d'une page produit de Carrefour.fr.
- Paquets : quantité à acheter (v1.27 §2) divisée par le contenu, arrondi supérieur.
- Poids cuit : le contenu se saisit en poids cuit.

## 3. Serveur

Edge Function `carrefour-cart`, déployée avec l'import depuis un lien (même clé `ANTHROPIC_API_KEY`).

- Passe par le connecteur MCP de l'API Claude : le service de Carrefour refuse les autres clients (403).
- Recherche par nom inutilisable : le service n'envoie les produits qu'à son affichage, pas au modèle. D'où les codes-barres.
- Le modèle exécute des appels fixés par le serveur, outils limités à ceux-ci. Résultat lu dans la réponse de l'outil,
  jamais dans le texte du modèle ; articles envoyés comparés à la demande ; article refusé signalé.
- L'API Claude ne transmet que les textes des outils, pas leurs données structurées (v1.28.1) : identifiant du panier,
  total et refus sont lus dans des phrases ; nom, format et prix de chaque produit ne sont pas disponibles. Le lien est
  reconstruit depuis l'identifiant. Nombre d'ajouts incohérent : signalé à l'écran.
- Aucune nouvelle tentative : elle pourrait créer un second panier.
- Journaux : action, résultat, jetons. Ni adresse, ni article, ni panier.
- Coût : un appel Claude par recherche de magasin et par panier, sur la clé de l'app. `CART_MODEL` change le modèle.

## 4. Limites connues

- Aucune autorisation de Carrefour pour une app tierce n'a été trouvée : l'accès peut être coupé.
- Le service demande des codes issus de sa recherche ; ceux d'ailleurs sont acceptés aux essais du 2 janvier 2027.
- Quantité limitée par Carrefour : non détectée, à vérifier sur le site.
- L'app Carrefour n'ouvre pas les liens de panier (absents de sa liste de liens) : le site s'ouvre.
- Produits au poids (fruits, légumes en vrac) : code et unité de vente à vérifier au premier panier.
