/**
 * Apparence (SPEC v1.13 §1) : thème et couleur d'accent, préférences de l'appareil (localStorage, non synchronisées).
 * Appliquées sur <html> (data-theme, data-accent) avant le premier rendu de l'app (main.ts).
 */

export type Theme = 'auto' | 'light' | 'dark';
export type Accent = 'caramel' | 'cacao' | 'framboise' | 'pistache' | 'myrtille';
export type Appearance = { theme: Theme; accent: Accent };

export const THEMES: readonly { id: Theme; label: string; emoji: string }[] = [
  { id: 'auto', label: 'Auto', emoji: '🌗' },
  { id: 'light', label: 'Clair', emoji: '☀️' },
  { id: 'dark', label: 'Sombre', emoji: '🌙' },
];

/** `swatch` : couleur de la pastille de choix (variante claire de l'accent, app.css). */
export const ACCENTS: readonly { id: Accent; label: string; swatch: string }[] = [
  { id: 'caramel', label: 'Caramel', swatch: '#a0511a' },
  { id: 'cacao', label: 'Cacao', swatch: '#6b3a1f' },
  { id: 'framboise', label: 'Framboise', swatch: '#b0284f' },
  { id: 'pistache', label: 'Pistache', swatch: '#456c25' },
  { id: 'myrtille', label: 'Myrtille', swatch: '#3f55a8' },
];

export const DEFAULT_APPEARANCE: Appearance = { theme: 'auto', accent: 'caramel' };

/** Couleur de la barre d'état (meta theme-color) : le fond de l'app par accent (app.css, --bg-l / --bg-d). */
export const THEME_COLOR: Readonly<Record<Accent, Readonly<Record<'light' | 'dark', string>>>> = {
  caramel: { light: '#fbf6f0', dark: '#17100c' },
  cacao: { light: '#efe1d3', dark: '#120b07' },
  framboise: { light: '#f9e8ee', dark: '#170b0f' },
  pistache: { light: '#e9f2dd', dark: '#0e140a' },
  myrtille: { light: '#e7ecf9', dark: '#0c0f1a' },
};

const KEY = 'repeat.appearance';

/** Valeur enregistrée, tolérante : tout champ absent ou inconnu reprend la valeur par défaut. */
export function parseAppearance(raw: string | null): Appearance {
  let o: unknown;
  try {
    o = raw ? JSON.parse(raw) : null;
  } catch {
    o = null;
  }
  const rec = o !== null && typeof o === 'object' ? (o as Record<string, unknown>) : {};
  const theme = THEMES.find((t) => t.id === rec.theme)?.id ?? DEFAULT_APPEARANCE.theme;
  const accent = ACCENTS.find((a) => a.id === rec.accent)?.id ?? DEFAULT_APPEARANCE.accent;
  return { theme, accent };
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Stockage inaccessible (navigation privée, quota) : valeurs par défaut, sans erreur. */
export function readAppearance(storage: () => Store = () => localStorage): Appearance {
  try {
    return parseAppearance(storage().getItem(KEY));
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export function saveAppearance(a: Appearance, storage: () => Store = () => localStorage): void {
  try {
    storage().setItem(KEY, JSON.stringify(a));
  } catch {
    // Préférence perdue au prochain lancement : sans conséquence sur les données.
  }
}

/** Attributs de <html> : absents pour les valeurs par défaut (le CSS suit alors le système, accent caramel). */
export function applyAppearance(a: Appearance, doc: Document = document): void {
  const root = doc.documentElement;
  if (a.theme === 'auto') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', a.theme);
  if (a.accent === DEFAULT_APPEARANCE.accent) root.removeAttribute('data-accent');
  else root.setAttribute('data-accent', a.accent);
  // index.html : une meta theme-color par schéma (media). Thème forcé : les deux prennent sa couleur.
  for (const meta of doc.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const scheme = meta.media.includes('dark') ? 'dark' : 'light';
    meta.content = THEME_COLOR[a.accent][a.theme === 'auto' ? scheme : a.theme];
  }
}
