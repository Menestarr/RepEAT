/**
 * Semaine type (SPEC v1.27 §1) : calcul des journées à créer ou à mettre à jour. Pur : tout est fourni par l'appelant.
 *
 * Plusieurs appareils génèrent les mêmes journées sans se concerter. Deux règles évitent doublons et pertes :
 * - identifiant déterministe (semaine type et date) ;
 * - `updated_at` d'une journée générée = date de ses sources (semaine type, recettes, aliments), jamais l'heure de la
 *   génération : toute modification faite à la main est plus récente et l'emporte.
 */
import { addDays } from './dates';
import { moveToVersion, plainEntry } from './dayEntries';
import { isFoodEntry, recipeVersionIds, validateFoodLine } from './foodEntries';
import { canonical, entriesHash, isUntouched } from './merge';
import { snapshotOf, type Day, type DayEntry, type Food, type Phase, type Recipe, type RecipeVersion, type WeekPlan } from './types';
import { activePhase } from './versions';

export const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'] as const;

/** 0 = lundi … 6 = dimanche. */
export function weekdayIndex(date: string): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export function mondayOf(date: string): string {
  return addDays(date, -weekdayIndex(date));
}

/** Dates de la semaine (lundi à dimanche) qui contient `date`. */
export function weekDates(date: string): string[] {
  const monday = mondayOf(date);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** Dates générées : d'aujourd'hui au dimanche de la semaine suivante. */
export function planDates(today: string): string[] {
  const end = addDays(mondayOf(today), 13);
  const out: string[] = [];
  for (let d = today; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Identifiant d'une journée générée : celui de la semaine type, date à la place des 8 derniers chiffres. */
export function generatedDayId(planId: string, date: string): string {
  return planId.slice(0, -8) + date.replaceAll('-', '');
}

/** Catalogue lu pour la génération. `recipes` et `foods` : supprimés compris. */
export type PlanSources = {
  versions: ReadonlyMap<string, RecipeVersion>;
  currents: ReadonlyMap<string, RecipeVersion>;
  recipes: ReadonlyMap<string, Recipe>;
  foods: ReadonlyMap<string, Food>;
};

/**
 * Entrées d'un jour de la semaine type avec le catalogue actuel (mêmes règles que « Comme hier ») : version courante de
 * chaque recette, valeurs actuelles des aliments seuls ; recette ou aliment supprimé omis. `stamp` : date de la source
 * la plus récente. null si une recette n'est pas encore sur l'appareil (synchronisation en cours).
 */
export function resolvePlanDay(plan: WeekPlan, weekday: number, src: PlanSources): { entries: DayEntry[]; stamp: string } | null {
  let stamp = plan.updated_at;
  const seen = (x: string) => {
    if (x > stamp) stamp = x;
  };
  const entries: DayEntry[] = [];
  for (const e of plan.days[weekday] ?? []) {
    if (isFoodEntry(e)) {
      const f = src.foods.get(e.food.food_id);
      if (!f) return null;
      seen(f.updated_at);
      if (f.deleted_at) continue;
      const next = plainEntry({ ...e, food: { ...e.food, food_snapshot: snapshotOf(f) } });
      if (isFoodEntry(next) && validateFoodLine(next.food).length === 0) entries.push(next);
      continue;
    }
    const recipeId = src.versions.get(e.recipe_version_id)?.recipe_id;
    const recipe = recipeId === undefined ? undefined : src.recipes.get(recipeId);
    if (!recipe) return null;
    seen(recipe.updated_at);
    if (recipe.deleted_at) continue;
    const cur = src.currents.get(recipe.id);
    if (!cur) return null;
    seen(cur.created_at);
    entries.push(moveToVersion(e, cur));
  }
  return { entries, stamp };
}

/** Versions de recettes référencées par la semaine type. */
export function planVersionIds(plan: WeekPlan): string[] {
  return [...new Set(plan.days.flatMap(recipeVersionIds))];
}

/**
 * Journées à écrire. Une journée est créée si la date n'en a aucune et que l'utilisateur n'en a pas supprimé une depuis
 * la création de la semaine type. Une journée générée, future et non retouchée suit la semaine type et ses recettes ;
 * un jour vidé devient une journée vide (une suppression empêcherait de le remplir à nouveau).
 */
export function planChanges(plan: WeekPlan, days: readonly Day[], phases: Phase[], src: PlanSources, today: string): Day[] {
  const out: Day[] = [];
  for (const date of planDates(today)) {
    const sameDate = days.filter((d) => d.date === date);
    const alive = sameDate.filter((d) => !d.deleted_at);
    if (alive.length > 1) continue; // doublon en attente de résolution par la synchronisation
    const cur = alive[0];
    if (!cur && sameDate.some((d) => d.deleted_at! > plan.created_at)) continue;
    if (cur && (date === today || cur.status !== 'draft' || cur.week_hash === undefined)) continue;
    const phase = activePhase(phases, date);
    const next = resolvePlanDay(plan, weekdayIndex(date), src);
    if (!next || !phase) continue;
    const week_hash = entriesHash(next.entries);
    if (!cur) {
      if (next.entries.length === 0) continue;
      out.push({
        id: generatedDayId(plan.id, date),
        date,
        status: 'draft',
        kcal_target_snapshot: phase.kcal_target,
        entries: next.entries,
        week_hash,
        created_at: next.stamp,
        updated_at: next.stamp,
      });
      continue;
    }
    const same = canonical(cur.entries) === canonical(next.entries);
    // Retouchée, puis enregistrée telle quelle comme jour type : elle suit de nouveau la semaine type.
    if (same ? cur.week_hash === week_hash : !isUntouched(cur)) continue;
    // Sources plus anciennes que la journée : un autre appareil en a déjà de plus récentes.
    if (next.stamp <= cur.updated_at) continue;
    out.push({ ...cur, entries: next.entries, kcal_target_snapshot: phase.kcal_target, week_hash, updated_at: next.stamp });
  }
  return out;
}
