// Repères de l'interface de RepEAT, partagés par les scénarios.
/** Feuille du bas ouverte (dialog). */
export const sheet = (a) => a.locator('dialog[open]');
/** Bouton par son nom accessible (texte ou aria-label), exact si `exact`. */
export const btn = (name, exact = false) => (a) => a.getByRole('button', { name, exact });
/** Bouton dans la feuille ouverte. */
export const sheetBtn = (name, exact = false) => (a) => sheet(a).getByRole('button', { name, exact });
/** Onglet de la barre de navigation. */
export const nav = (label) => (a) => a.locator('nav[aria-label="Navigation principale"] a', { hasText: label });
/** Lien par son texte. */
export const link = (name) => (a) => a.getByRole('link', { name });
/** Recette proposée dans la feuille « Ajouter au menu » (liste par catégorie). */
export const pick = (name) => (a) => sheet(a).locator('ul.picks .pick', { hasText: name }).last();
/** Carte d'en-tête de la journée (cercle des kcal). */
export const hero = '.card:has(.num)';
/** Entrée du menu du jour. */
export const entry = (name) => (a) => a.getByRole('button', { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*: détails$`) });
