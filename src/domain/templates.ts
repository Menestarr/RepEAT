import { entryKcal, isFoodEntry } from './foodEntries';
import type { Template } from './types';

/** Tri des modèles : utilisés le plus récemment d'abord, puis jamais utilisés, par nom. */
export function byRecentUse(a: Template, b: Template): number {
  if (a.last_used_at && b.last_used_at) {
    if (a.last_used_at !== b.last_used_at) return a.last_used_at < b.last_used_at ? 1 : -1;
  } else if (a.last_used_at) return -1;
  else if (b.last_used_at) return 1;
  return a.name.localeCompare(b.name, 'fr');
}

/** kcal d'un modèle tel qu'enregistré (1 bloc = 100 kcal ; aliments : instantané enregistré). */
export function templateKcal(t: Template): number {
  return t.entries.reduce((s, e) => s + entryKcal(e), 0);
}

/** « 3 recettes », « 2 recettes · 1 aliment ». */
export function templateContents(t: Pick<Template, 'entries'>): string {
  const foods = t.entries.filter(isFoodEntry).length;
  const recipes = t.entries.length - foods;
  const parts: string[] = [];
  if (recipes > 0 || foods === 0) parts.push(`${recipes} recette${recipes > 1 ? 's' : ''}`);
  if (foods > 0) parts.push(`${foods} aliment${foods > 1 ? 's' : ''}`);
  return parts.join(' · ');
}
