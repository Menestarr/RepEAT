/**
 * Moments de repas (SPEC v1.11 §1) : moment proposé à l'ajout, identité d'une entrée, groupement pour l'affichage.
 */
import { MEALS, type Category, type DayEntry, type Meal } from './types';

export const MEAL_IDS: readonly Meal[] = MEALS.map((m) => m.id);

export function isMeal(x: unknown): x is Meal {
  return typeof x === 'string' && (MEAL_IDS as readonly string[]).includes(x);
}

export function mealLabel(meal: Meal | undefined): string {
  return MEALS.find((m) => m.id === meal)?.label ?? 'Sans moment';
}

/**
 * Moment proposé pour une recette ajoutée à la journée, d'après sa catégorie. Un plat va au déjeuner, ou au dîner
 * si la journée a déjà une entrée au déjeuner. `dayMeals` : moments des entrées déjà au menu.
 */
export function defaultMeal(category: Category, dayMeals: readonly (Meal | undefined)[]): Meal | undefined {
  switch (category) {
    case 'petit-dejeuner':
      return 'petit-dejeuner';
    case 'gouter':
      return 'gouter';
    case 'collation':
      return 'collation';
    case 'plat':
      return dayMeals.includes('dejeuner') ? 'diner' : 'dejeuner';
    case 'autre':
      return undefined;
  }
}

/** Même entrée : même recette au même moment (les fusions ne se font qu'à cette condition). */
export function sameSlot(a: { meal?: Meal }, b: { meal?: Meal }): boolean {
  return (a.meal ?? null) === (b.meal ?? null);
}

/** Clé d'affichage stable d'une entrée du jour : version (ou aliment, SPEC v1.14) et moment. */
export function entryKey(e: DayEntry): string {
  return 'food' in e ? `aliment:${e.food.food_id}|${e.meal ?? ''}` : `${e.recipe_version_id}|${e.meal ?? ''}`;
}

export type MealGroup<T> = { meal: Meal | undefined; label: string; emoji: string; items: T[] };

/** Groupes non vides, dans l'ordre de MEALS, « Sans moment » en dernier. Ordre des éléments conservé. */
export function groupByMeal<T>(items: readonly T[], mealOf: (x: T) => Meal | undefined): MealGroup<T>[] {
  const groups: MealGroup<T>[] = MEALS.map((m) => ({ meal: m.id, label: m.label, emoji: m.emoji, items: [] }));
  const none: MealGroup<T> = { meal: undefined, label: 'Sans moment', emoji: '🍴', items: [] };
  for (const x of items) {
    const m = mealOf(x);
    (groups.find((g) => g.meal === m) ?? none).items.push(x);
  }
  return [...groups, none].filter((g) => g.items.length > 0);
}
