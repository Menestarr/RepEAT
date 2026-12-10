/**
 * Entrées d'une journée ou d'un modèle (SPEC v1.14) : recette (version et blocs) ou aliment seul (quantité saisie).
 * Pur, testé.
 */
import { BLOCK_KCAL, foodKcal, type DayItem } from './calc';
import { canonical } from './merge';
import { roundHalfUp } from './rounding';
import { snapshotOf, type DayEntry, type FoodEntry, type FoodLine, type FoodSnapshot, type RecipeVersion, type TemplateEntry, type Unit } from './types';
import { hasUnitWeight, isUnit, toGrams, unitStepOf, UNIT_DEFS } from './units';
import { foodUsableInRecipe } from './validation';

export function isFoodEntry(e: DayEntry | TemplateEntry): e is FoodEntry {
  return 'food' in e;
}

/** Élément de calcul d'une entrée ; undefined si sa version de recette n'est pas connue. */
export function entryItem(e: DayEntry, versions: ReadonlyMap<string, Pick<RecipeVersion, 'lines'>>): DayItem | undefined {
  if (isFoodEntry(e)) return { food: e.food };
  const version = versions.get(e.recipe_version_id);
  if (!version) return undefined;
  return e.macros ? { version, blocks: e.blocks, macros: e.macros } : { version, blocks: e.blocks };
}

/** kcal comptées pour une entrée, sans lecture des versions (progression, modèles). */
export function entryKcal(e: DayEntry | TemplateEntry): number {
  return isFoodEntry(e) ? foodKcal(e.food) : e.blocks * BLOCK_KCAL;
}

/** Versions de recettes référencées (les aliments seuls portent leur instantané). */
export function recipeVersionIds(entries: readonly DayEntry[]): string[] {
  return entries.flatMap((e) => (isFoodEntry(e) ? [] : [e.recipe_version_id]));
}

// ---------- Quantité d'un aliment seul ----------

/**
 * Pas de saisie d'une quantité, dans son unité : 1 g ou 1 ml (pesée), ½ cuillère, pas de l'aliment en unités
 * (½ fruit, 1 œuf), 1 pincée.
 */
export function foodQuantityStep(unit: Unit, s: Pick<FoodSnapshot, 'unit_step'>): number {
  switch (UNIT_DEFS[unit].family) {
    case 'weight':
    case 'volume':
    case 'pinch':
      return 1;
    case 'spoon':
      return 0.5;
    case 'unit':
      return unitStepOf(s);
  }
}

/** Quantité au pas de son unité, au moins un pas. */
export function roundFoodQuantity(q: number, unit: Unit, s: Pick<FoodSnapshot, 'unit_step'>): number {
  const step = foodQuantityStep(unit, s);
  return Math.max(step, roundHalfUp(q / step) * step);
}

/**
 * Quantité, dans `unit`, qui apporte `kcal` (raccourci « Compléter le reste », SPEC v1.14 §3), au pas de l'unité.
 * null si l'aliment n'a pas de kcal, si `kcal` n'est pas positif, ou si l'unité est inutilisable (`u` sans poids).
 */
export function foodQuantityForKcal(s: FoodSnapshot, unit: Unit, kcal: number): number | null {
  const per100 = s.kcal_100g;
  if (per100 === null || !(per100 > 0) || !(kcal > 0)) return null;
  const gramsPerUnit = toGrams({ unit, value: 1 }, s);
  if (!(gramsPerUnit > 0)) return null;
  return roundFoodQuantity((kcal * 100) / per100 / gramsPerUnit, unit, s);
}

const EPS = 1e-9;

/** Erreurs d'une entrée aliment à l'écriture : aliment avec kcal, unité utilisable, quantité au pas. */
export function validateFoodLine(l: FoodLine): string[] {
  const errors: string[] = [];
  const name = l.food_snapshot.name;
  const usable = foodUsableInRecipe(l.food_snapshot);
  if (usable) errors.push(usable);
  if (!isUnit(l.unit)) return [...errors, `${name} : unité inconnue.`];
  if (l.unit === 'u' && !hasUnitWeight(l.food_snapshot)) errors.push(`${name} : pas de poids unitaire, saisissez la quantité en g.`);
  if (!Number.isFinite(l.quantity) || l.quantity <= 0) {
    errors.push(`${name} : la quantité doit être strictement positive.`);
  } else {
    const step = foodQuantityStep(l.unit, l.food_snapshot);
    const q = l.quantity / step;
    if (Math.abs(q - Math.round(q)) > EPS) errors.push(`${name} : quantité au pas de ${String(step).replace('.', ',')}.`);
  }
  return errors;
}

/** Copie simple d'une ligne (objets venant de l'UI : proxys refusés par IndexedDB). */
export function plainFoodLine(l: FoodLine): FoodLine {
  return { food_id: l.food_id, food_snapshot: snapshotOf(l.food_snapshot), quantity: l.quantity, unit: l.unit };
}

/**
 * Fusion de deux entrées du même aliment au même moment : même unité, quantités additionnées ; sinon tout en
 * grammes (au gramme). Instantané de `target` conservé.
 */
export function mergeFoodLines(target: FoodLine, added: FoodLine): FoodLine {
  if (target.unit === added.unit) return { ...target, quantity: target.quantity + added.quantity };
  const grams = toGrams({ unit: target.unit, value: target.quantity }, target.food_snapshot) + toGrams({ unit: added.unit, value: added.quantity }, added.food_snapshot);
  return { ...target, unit: 'g', quantity: Math.max(1, roundHalfUp(grams)) };
}

/** L'instantané de l'entrée diffère des valeurs actuelles de l'aliment (ordre des clés ignoré : JSON du serveur). */
export function foodOutdated(l: FoodLine, current: FoodSnapshot): boolean {
  return canonical(l.food_snapshot) !== canonical(snapshotOf(current));
}
