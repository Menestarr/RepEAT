import type { Category } from '../domain/types';

/** Emoji de catégorie : repère visuel des recettes (liste du jour, catalogue). */
export const CATEGORY_EMOJI: Readonly<Record<Category, string>> = {
  'petit-dejeuner': '🥣',
  plat: '🍽️',
  gouter: '🍪',
  collation: '🍎',
  autre: '🍴',
};
