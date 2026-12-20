import { suggestEmoji } from '../domain/emoji';
import type { Category, Recipe } from '../domain/types';

/** Emoji de catégorie : repère visuel des recettes (liste du jour, catalogue). */
export const CATEGORY_EMOJI: Readonly<Record<Category, string>> = {
  'petit-dejeuner': '🥣',
  plat: '🍽️',
  gouter: '🍪',
  collation: '🍎',
  autre: '🍴',
};

/** Emoji affiché d'une recette (v1.25) : choisi, sinon suggéré d'après le nom, sinon celui de la catégorie. */
export function recipeEmoji(r: Pick<Recipe, 'name' | 'category' | 'emoji'>): string {
  return r.emoji ?? suggestEmoji(r.name) ?? CATEGORY_EMOJI[r.category];
}

/** Teinte de la pastille d'emoji d'une recette (v1.13), mêlée au fond de carte dans le CSS. */
export const CATEGORY_TINT: Readonly<Record<Category, string>> = {
  'petit-dejeuner': '#e0a526',
  plat: '#c2452d',
  gouter: '#b0284f',
  collation: '#4e8a3e',
  autre: '#8a7362',
};

export type MacroKey = 'prot' | 'carb' | 'fat';

/** Une couleur (app.css) et un emoji par macro, partout (SPEC v1.13 §2). */
export const MACROS: readonly { key: MacroKey; emoji: string; label: string; color: string }[] = [
  { key: 'prot', emoji: '🥩', label: 'protéines', color: 'var(--c-prot)' },
  { key: 'carb', emoji: '🍚', label: 'glucides', color: 'var(--c-carb)' },
  { key: 'fat', emoji: '🥑', label: 'lipides', color: 'var(--c-fat)' },
];

/**
 * Emoji d'une phase d'après son nom (texte libre) : 🔥 sèche, 💪 prise de masse, ⚖️ maintien, 🎯 sinon.
 * Comparaison sans accents ni casse.
 */
export function phaseEmoji(name: string): string {
  const n = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
  if (/\b(seche|cut|deficit|perte|minceur|regime)/.test(n)) return '🔥';
  if (/\b(masse|bulk|prise|surplus)/.test(n)) return '💪';
  if (/\b(maintien|maintenance|stabil|equilibre)/.test(n)) return '⚖️';
  return '🎯';
}

/** Aliment seul de la journée (SPEC v1.15) : emoji et teinte de sa pastille. */
export const FOOD_EMOJI = '🥕';
export const FOOD_TINT = '#5f8f86';
