/**
 * Fréquence des recettes (SPEC v1.23 §2) : nombre d'entrées du jour de chaque recette sur une fenêtre glissante
 * terminée aujourd'hui. Les journées futures (planifiées) ne comptent pas.
 */
import { addDays } from './dates';
import type { RecipeOf } from './dayEntries';
import { isFoodEntry } from './foodEntries';
import type { Day } from './types';

/** Fenêtre de la fréquence affichée dans le catalogue : 30 jours, aujourd'hui compris. */
export const USAGE_WINDOW_DAYS = 30;

/** Journées de la fenêtre `[today − (window − 1), today]`. */
function inWindow<D extends Pick<Day, 'date'>>(days: readonly D[], today: string, window: number): D[] {
  const from = addDays(today, -(window - 1));
  return days.filter((d) => d.date >= from && d.date <= today);
}

/** Versions de recette citées par les journées de la fenêtre : à charger avant `recipeUsage`. */
export function usageVersionIds(days: readonly Pick<Day, 'date' | 'entries'>[], today: string, window = USAGE_WINDOW_DAYS): string[] {
  const ids = new Set<string>();
  for (const d of inWindow(days, today, window)) for (const e of d.entries) if (!isFoodEntry(e)) ids.add(e.recipe_version_id);
  return [...ids];
}

/**
 * Entrées par recette dans la fenêtre. Une entrée compte une fois, quelle que soit sa portion ; deux moments de repas
 * le même jour comptent deux fois. Version introuvable : entrée ignorée.
 */
export function recipeUsage(
  days: readonly Pick<Day, 'date' | 'entries'>[],
  recipeOf: RecipeOf,
  today: string,
  window = USAGE_WINDOW_DAYS,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const d of inWindow(days, today, window)) {
    for (const e of d.entries) {
      if (isFoodEntry(e)) continue;
      const r = recipeOf(e.recipe_version_id);
      if (r !== undefined) out.set(r, (out.get(r) ?? 0) + 1);
    }
  }
  return out;
}
