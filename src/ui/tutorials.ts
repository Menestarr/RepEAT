/**
 * Tutoriels vidéo de l'écran Aide (SPEC v1.23). Les vidéos sont produites par `tutos/` et publiées dans la release
 * GitHub `TUTORIALS_TAG` ; le build les copie sous `tutos/<tag>/` (scripts/fetch-tutorials.ts), même origine que l'app.
 */

/** Tag de la release des vidéos. Le changer avec `tutos/release.json` (vérifié par les tests). */
export const TUTORIALS_TAG = 'tutos-v1';

/** Fonctionnalité dont dépend un tutoriel : masqué si elle n'est pas disponible. */
export type TutorialRequirement = 'cloud' | 'reel' | 'reminder';

export type Tutorial = {
  /** Nom des fichiers (`<slug>.mp4`, `<slug>.jpg`) et de la route `#/aide/<slug>`. */
  slug: string;
  title: string;
  summary: string;
  /** Durée arrondie à la seconde. */
  seconds: number;
  requires?: TutorialRequirement;
};

export type TutorialGroup = { id: string; emoji: string; title: string; items: Tutorial[] };

export const TUTORIAL_GROUPS: readonly TutorialGroup[] = [
  {
    id: 'essentiels',
    emoji: '🚀',
    title: 'Les essentiels',
    items: [
      { slug: '01-demarrer', title: 'Démarrer', summary: 'Installer l’app, se connecter par code et fixer son objectif.', seconds: 35, requires: 'cloud' },
      { slug: '02-composer-sa-journee', title: 'Composer sa journée', summary: 'Ajouter des recettes au menu et lire les grammes à peser.', seconds: 36 },
      { slug: '03-creer-une-recette', title: 'Créer une recette', summary: 'Ingrédients pesés crus, quantités et mode de cuisson.', seconds: 48 },
      { slug: '04-ajouter-un-aliment', title: 'Ajouter un aliment seul', summary: 'Un fruit, un yaourt : sans passer par une recette.', seconds: 26 },
      { slug: '05-scanner-un-code-barres', title: 'Scanner un code-barres', summary: 'Retrouver un produit du commerce et vérifier sa fiche.', seconds: 28 },
      { slug: '06-valider-sa-journee', title: 'Valider sa journée', summary: 'Le geste du soir : série, jokers et succès.', seconds: 27 },
    ],
  },
  {
    id: 'recettes',
    emoji: '🍲',
    title: 'Recettes et aliments',
    items: [
      { slug: '07-recettes-modulables', title: 'Recettes modulables', summary: 'Remplacer un ingrédient ou changer la cuisson.', seconds: 28 },
      { slug: '08-mode-macros', title: 'Le mode macros', summary: 'Viser une quantité de protéines à kcal égales.', seconds: 22 },
      { slug: '09-quantites-saisies', title: 'Noter ce que vous avez pesé', summary: 'Saisir les quantités réelles d’une recette du jour.', seconds: 26 },
      { slug: '10-importer-depuis-un-lien', title: 'Importer depuis un lien', summary: 'Une recette vue sur Instagram, TikTok ou un blog.', seconds: 27, requires: 'reel' },
      { slug: '11-gerer-ses-recettes', title: 'Modifier, supprimer, restaurer', summary: 'Versions d’une recette et recettes supprimées récemment.', seconds: 32 },
      { slug: '12-creer-un-aliment', title: 'Créer un aliment perso', summary: 'Un produit introuvable : ses kcal et ses macros.', seconds: 32 },
    ],
  },
  {
    id: 'organisation',
    emoji: '🗓️',
    title: 'S’organiser',
    items: [
      { slug: '13-suggestions', title: 'Les suggestions', summary: 'Quoi manger avec les kcal et protéines qui restent.', seconds: 26 },
      { slug: '14-modeles-de-journee', title: 'Les modèles de journée', summary: 'Enregistrer une journée type et la réutiliser.', seconds: 22 },
      { slug: '15-liste-de-courses', title: 'La liste de courses', summary: 'Les journées prévues deviennent une liste de courses.', seconds: 26 },
      { slug: '16-feuille-du-jour', title: 'La feuille du jour', summary: 'En cuisine : tout ce qu’il faut peser sur un écran.', seconds: 25 },
    ],
  },
  {
    id: 'foyer',
    emoji: '🏠',
    title: 'Foyer et personnalisation',
    items: [
      { slug: '17-foyer', title: 'Le foyer', summary: 'Inviter quelqu’un, partager recettes et journées.', seconds: 35, requires: 'cloud' },
      { slug: '18-rappel', title: 'Le rappel du soir', summary: 'Une notification si la journée n’est pas validée.', seconds: 32, requires: 'reminder' },
      { slug: '19-cycle', title: 'Le cycle menstruel', summary: 'Phase du jour et recettes adaptées.', seconds: 40 },
      { slug: '20-apparence', title: 'L’apparence', summary: 'Thème clair ou sombre, couleur d’accent.', seconds: 30 },
    ],
  },
];

export const TUTORIALS: readonly Tutorial[] = TUTORIAL_GROUPS.flatMap((g) => g.items);

export function findTutorial(slug: string): Tutorial | undefined {
  return TUTORIALS.find((t) => t.slug === slug);
}

/** Groupes réduits aux tutoriels disponibles ; groupes vides retirés. */
export function availableGroups(available: Record<TutorialRequirement, boolean>): TutorialGroup[] {
  return TUTORIAL_GROUPS.map((g) => ({ ...g, items: g.items.filter((t) => !t.requires || available[t.requires]) })).filter(
    (g) => g.items.length > 0,
  );
}

/** URL d'un fichier de tutoriel, relative à la base de l'app (`/RepEAT/` ou `/`). */
export function tutorialFile(slug: string, ext: 'mp4' | 'jpg', base: string = import.meta.env.BASE_URL): string {
  return `${base}tutos/${TUTORIALS_TAG}/${slug}.${ext}`;
}

/** 35 → « 0:35 ». */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
