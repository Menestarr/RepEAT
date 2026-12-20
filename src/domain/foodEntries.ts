/**
 * Aliments seuls dans une journée ou un modèle (SPEC v1.15) : distinction recette / aliment, kcal sans lecture des
 * versions, quantité au pas de son unité, « Compléter le reste », validation, fusion. Pur, testé.
 */
import { BLOCK_KCAL } from './calc';
import { foodKcal, type DayItem } from './entry';
import { numberText } from './format';
import { canonical } from './merge';
import { roundHalfUp } from './rounding';
import { snapshotOf, type DayEntry, type FoodEntry, type FoodLine, type FoodSnapshot, type RecipeEntry, type RecipeVersion, type TemplateEntry, type Unit } from './types';
import { hasUnitWeight, isUnit, toGrams, unitStepOf, UNIT_DEFS } from './units';
import { foodUsableInRecipe } from './validation';

export function isFoodEntry(e: DayEntry | TemplateEntry): e is FoodEntry {
  return 'food' in e;
}

/** Élément de calcul d'une entrée ; undefined si sa version de recette n'est pas connue. */
export function entryItem(e: DayEntry, versions: ReadonlyMap<string, Pick<RecipeVersion, 'lines' | 'cooking' | 'extras'>>): DayItem | undefined {
  if (isFoodEntry(e)) return { food: e.food };
  const version = versions.get(e.recipe_version_id);
  return version ? { version, entry: e } : undefined;
}

/** kcal comptées pour une entrée, sans lecture des versions (progression, modèles). Recette : blocs × 100. */
export function entryKcal(e: DayEntry | TemplateEntry): number {
  return isFoodEntry(e) ? foodKcal(e.food) : e.blocks * BLOCK_KCAL;
}

/** Versions de recettes référencées (les aliments seuls portent leur instantané). */
export function recipeVersionIds(entries: readonly DayEntry[]): string[] {
  return entries.flatMap((e) => (isFoodEntry(e) ? [] : [e.recipe_version_id]));
}

/** Entrées de recette seules. */
export function recipeEntries(entries: readonly DayEntry[]): RecipeEntry[] {
  return entries.filter((e): e is RecipeEntry => !isFoodEntry(e));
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
 * Plus grande quantité, dans `unit` et au pas de l'unité, qui apporte au plus `kcal` (raccourci « Compléter le reste »,
 * SPEC v1.15 §3) : arrondie au pas inférieur, comme une recette au demi-bloc inférieur (v1.2), pour ne pas dépasser la
 * cible. null si l'aliment n'a pas de kcal, si `kcal` n'est pas positif, si l'unité est inutilisable (`u` sans poids)
 * ou si un seul pas dépasse déjà `kcal`.
 */
export function foodQuantityForKcal(s: FoodSnapshot, unit: Unit, kcal: number): number | null {
  const per100 = s.kcal_100g;
  if (per100 === null || !(per100 > 0) || !(kcal > 0)) return null;
  const gramsPerUnit = toGrams({ unit, value: 1 }, s);
  if (!(gramsPerUnit > 0)) return null;
  const step = foodQuantityStep(unit, s);
  // Tolérance : 300 kcal d'un aliment à 600 kcal/100 g donnent 50 g, pas 49 g par erreur d'arrondi flottant.
  const steps = Math.floor((kcal * 100) / per100 / gramsPerUnit / step + 1e-9);
  return steps >= 1 ? steps * step : null;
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
    if (Math.abs(q - Math.round(q)) > EPS) errors.push(`${name} : quantité au pas de ${numberText(step)}.`);
  }
  return errors;
}

/** Copie simple d'une ligne (objets venant de l'UI : proxys refusés par IndexedDB). */
export function plainFoodLine(l: FoodLine): FoodLine {
  return { food_id: l.food_id, food_snapshot: snapshotOf(l.food_snapshot), quantity: l.quantity, unit: l.unit };
}

/** Copie simple d'une entrée aliment, champs absents omis. */
export function plainFoodEntry(e: FoodEntry): FoodEntry {
  const out: FoodEntry = { food: plainFoodLine(e.food) };
  if (e.meal !== undefined) out.meal = e.meal;
  return out;
}

/** Identité d'une entrée aliment (§1) : aliment et moment. */
export function foodIdentity(e: FoodEntry): string {
  return `aliment:${e.food.food_id}|${e.meal ?? ''}`;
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
