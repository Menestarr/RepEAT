# SPEC v1.22.1 : écran d'erreur à la place d'une page blanche

Suite de [SPEC-v1.22.md](SPEC-v1.22.md). Aucun changement de données, de format du client ni du serveur.

Constat : page blanche sur iPhone après une mise à jour, non reproduite dans Chromium (v1.21.0 et v1.22.0, connecté ou
non, écrans Jour, Recettes, Réglages, Administration, Import). Une erreur au démarrage ou dans un écran ne laissait rien
à l'écran, ni message ni moyen d'en sortir.

## 1. Décisions actées

- Toute erreur qui empêche l'affichage montre un écran d'erreur : message exact, version de l'app, navigateur (agent
  utilisateur, qui donne la version d'iOS). Texte sélectionnable, à transmettre pour corriger.
- Deux actions : « Recharger », et « Réparer l'app » (connexion requise) : service worker désinscrit, caches de l'app
  supprimés, rechargement depuis le réseau. IndexedDB et localStorage ne sont pas touchés : données locales, entrées en
  attente d'envoi et session gardées.
- Erreur dans un écran : panneau à la place de l'écran, avec « Réessayer » ; navigation et bandeau de mise à jour
  gardés. Changer d'onglet repart de zéro.

## 2. Mise en œuvre

- `public/boot-guard.js` : script classique en ES5, chargé avant le module de l'app (la CSP interdit les scripts
  inline). Il couvre ce que l'app ne peut pas couvrir elle-même : module refusé par le navigateur (syntaxe non prise en
  charge), script introuvable, exception au montage. Il affiche son écran :
  - au `load`, si l'app n'a pas démarré et qu'une erreur a été vue ;
  - sinon après 8 s sans démarrage (module encore en attente) ;
  - après le démarrage, sur erreur non attrapée, seulement si `#app` est vide.
  Erreurs de chargement d'autres ressources (images, styles) : ignorées.
- Version lue dans `<meta name="repeat-version">`, ajoutée par Vite : le script de `public/` n'est pas traité.
- `main.ts` : `mount` dans un `try` ; succès : `window.repeatBoot.booted = true` ; échec : écran de `boot-guard.js`.
- `App.svelte` : deux `<svelte:boundary>` ; l'un autour de toute l'app, l'autre autour de l'écran courant (clé :
  la section). Panneau `CrashPanel.svelte`. Les erreurs des gestionnaires d'événements et des promesses restent des
  notifications (inchangé).

## 3. Tests

- `tests/v1221.test.ts` : `boot-guard.js` dans un faux navigateur (rien après démarrage ; module refusé ; script
  introuvable ; image en échec sans effet ; délai de grâce ; erreur après démarrage seulement si l'app a disparu ;
  réparation ; description des erreurs).
- Vérifié dans Chromium sur le build de production : démarrage normal, module à la syntaxe invalide, module introuvable
  (404), erreur dans l'écran Jour (panneau, navigation gardée, autre onglet affiché normalement), réparation (caches
  supprimés, rechargement).
- Non vérifié : Safari iOS (WebKit indisponible dans l'environnement de développement).
