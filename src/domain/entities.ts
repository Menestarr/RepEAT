import { isIsoDate } from './dates';
import { validateCycleLength } from './cycle';
import type { CycleSettings, Day, Food, Period, Phase, Recipe, RecipeVersion, Template } from './types';
import { CATEGORIES, MACRO_ROLES } from './types';
import { UNITS } from './units';
import { validateTolerance } from './validation';
import { MEAL_IDS } from './meals';

/**
 * Entités synchronisées et leur validation structurelle (SPEC v1.5 §3.5) : toute ligne reçue du compte
 * est vérifiée avant d'être écrite sur l'appareil. L'export et l'import par fichier ont été retirés en v1.7.
 */

export type EntityTables = {
  foods: Food[];
  recipes: Recipe[];
  recipeVersions: RecipeVersion[];
  phases: Phase[];
  days: Day[];
  templates: Template[];
  cycleSettings: CycleSettings[];
  periods: Period[];
};
export type EntityTableName = keyof EntityTables;

export class EntityError extends Error {}

// ---------- Validation structurelle ----------

type Obj = Record<string, unknown>;

function isObj(x: unknown): x is Obj {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

class Checker {
  constructor(private path: string) {}
  err(msg: string): EntityError {
    return new EntityError(`Élément invalide (${this.path}) : ${msg}`);
  }
  str(o: Obj, k: string, optional = false) {
    const v = o[k];
    if (v === undefined && optional) return;
    if (typeof v !== 'string' || (!optional && v === '')) throw this.err(`« ${k} » doit être un texte.`);
  }
  num(o: Obj, k: string, opts: { nullable?: boolean; optional?: boolean } = {}) {
    const v = o[k];
    if (v === undefined && opts.optional) return;
    if (v === null && opts.nullable) return;
    if (typeof v !== 'number' || !Number.isFinite(v)) throw this.err(`« ${k} » doit être un nombre.`);
  }
  bool(o: Obj, k: string, optional = false) {
    if (o[k] === undefined && optional) return;
    if (typeof o[k] !== 'boolean') throw this.err(`« ${k} » doit être un booléen.`);
  }
  oneOf(o: Obj, k: string, values: readonly string[]) {
    if (!values.includes(o[k] as string)) throw this.err(`« ${k} » doit valoir ${values.join(', ')}.`);
  }
  date(o: Obj, k: string) {
    if (typeof o[k] !== 'string' || !isIsoDate(o[k])) throw this.err(`« ${k} » doit être une date AAAA-MM-JJ.`);
  }
  timestamps(o: Obj) {
    this.str(o, 'created_at');
    this.str(o, 'updated_at');
    this.str(o, 'deleted_at', true);
  }
  arr(o: Obj, k: string): unknown[] {
    const v = o[k];
    if (!Array.isArray(v)) throw this.err(`« ${k} » doit être une liste.`);
    return v;
  }
}

function each(list: unknown[], name: string, check: (c: Checker, o: Obj) => void) {
  list.forEach((item, i) => {
    const c = new Checker(`${name}[${i}]`);
    if (!isObj(item)) throw c.err('élément invalide.');
    c.str(item, 'id');
    check(c, item);
  });
}

const MACRO_KEYS = ['kcal', 'prot', 'carb', 'fat'] as const;

/** Champs d'unité communs à un aliment et à son instantané. */
function checkUnitFields(c: Checker, o: Obj) {
  c.num(o, 'density_g_ml', { optional: true });
  c.num(o, 'unit_weight_g', { optional: true });
  c.str(o, 'unit_label', true);
  if (o.unit_step !== undefined && o.unit_step !== 0.5 && o.unit_step !== 1) throw c.err('« unit_step » doit valoir 0,5 ou 1.');
  c.bool(o, 'is_unit_item');
}

function checkSnapshot(c: Checker, s: unknown): Obj {
  if (!isObj(s)) throw c.err('food_snapshot invalide.');
  c.str(s, 'name');
  for (const k of ['kcal_100g', 'prot_100g', 'carb_100g', 'fat_100g']) c.num(s, k, { nullable: true });
  checkUnitFields(c, s);
  return s;
}

function checkFood(c: Checker, o: Obj) {
  c.str(o, 'name');
  c.oneOf(o, 'source', ['ciqual', 'custom', 'generic', 'off']);
  if (o.barcode !== undefined && (typeof o.barcode !== 'string' || !/^\d{8,14}$/.test(o.barcode))) {
    throw c.err('« barcode » doit contenir 8 à 14 chiffres.');
  }
  c.str(o, 'ciqual_code', true);
  c.str(o, 'ciqual_version', true);
  c.str(o, 'generic_code', true);
  for (const k of ['kcal_100g', 'prot_100g', 'carb_100g', 'fat_100g']) c.num(o, k, { nullable: true });
  const flags = c.arr(o, 'missing_flags');
  if (!flags.every((f) => MACRO_KEYS.includes(f as (typeof MACRO_KEYS)[number]))) throw c.err('missing_flags invalide.');
  checkUnitFields(c, o);
  c.bool(o, 'unit_indicative', true);
  c.bool(o, 'archived');
  c.timestamps(o);
}

function checkRecipe(c: Checker, o: Obj) {
  c.str(o, 'name');
  c.oneOf(o, 'category', CATEGORIES.map((x) => x.id));
  c.bool(o, 'archived');
  c.timestamps(o);
}

function checkRecipeVersion(c: Checker, o: Obj) {
  c.str(o, 'recipe_id');
  c.str(o, 'created_at');
  for (const l of c.arr(o, 'lines')) {
    checkFoodLine(c, l);
    if (l.role !== undefined) c.oneOf(l, 'role', MACRO_ROLES);
  }
}

/** Aliment, instantané, quantité et unité : ligne de recette ou entrée aliment (SPEC v1.14). */
function checkFoodLine(c: Checker, l: unknown): asserts l is Obj {
  if (!isObj(l)) throw c.err('ligne invalide.');
  c.str(l, 'food_id');
  c.num(l, 'quantity');
  c.oneOf(l, 'unit', UNITS);
  const s = checkSnapshot(c, l.food_snapshot);
  // Même règle que validateLineUnit : `u` sans poids unitaire est inutilisable.
  if (l.unit === 'u' && !(typeof s.unit_weight_g === 'number' && s.unit_weight_g > 0)) {
    throw c.err('ligne en unités sans poids unitaire.');
  }
}

/**
 * Entrée aliment d'une journée ou d'un modèle (SPEC v1.14 §1) : `food` seul, sans champ de recette ; quantité
 * strictement positive.
 */
function checkFoodEntry(c: Checker, e: Obj) {
  checkFoodLine(c, e.food);
  if ((e.food.quantity as number) <= 0) throw c.err('« food.quantity » doit être strictement positive.');
  for (const k of ['recipe_version_id', 'recipe_id', 'blocks', 'macros']) {
    if (e[k] !== undefined) throw c.err(`entrée aliment avec « ${k} ».`);
  }
  checkMeal(c, e);
}

/** Cible de macros optionnelle d'une entrée (v1.2) : grammes ≥ 0. */
function checkMacros(c: Checker, e: Obj) {
  if (e.macros === undefined) return;
  if (!isObj(e.macros)) throw c.err('« macros » invalide.');
  for (const k of ['prot', 'fat']) {
    c.num(e.macros, k);
    if ((e.macros[k] as number) < 0) throw c.err(`« macros.${k} » doit être positif ou nul.`);
  }
}

/** Moment de repas optionnel d'une entrée (v1.11). */
function checkMeal(c: Checker, e: Obj) {
  if (e.meal !== undefined) c.oneOf(e, 'meal', MEAL_IDS);
}

function checkPhase(c: Checker, o: Obj) {
  c.str(o, 'name');
  c.num(o, 'kcal_target');
  c.date(o, 'start_date');
  c.num(o, 'prot_target_g', { optional: true });
  if (typeof o.prot_target_g === 'number' && o.prot_target_g < 0) throw c.err('« prot_target_g » doit être positif ou nul.');
  c.num(o, 'fat_target_g', { optional: true });
  if (typeof o.fat_target_g === 'number' && o.fat_target_g < 0) throw c.err('« fat_target_g » doit être positif ou nul.');
  c.num(o, 'tolerance_kcal', { optional: true });
  if (typeof o.tolerance_kcal === 'number' && validateTolerance(o.tolerance_kcal)) {
    throw c.err('« tolerance_kcal » doit être un multiple de 50 compris entre 0 et 300.');
  }
  c.timestamps(o);
}

function checkDay(c: Checker, o: Obj) {
  c.date(o, 'date');
  c.oneOf(o, 'status', ['draft', 'validated']);
  c.num(o, 'kcal_target_snapshot');
  for (const e of c.arr(o, 'entries')) {
    if (!isObj(e)) throw c.err('entrée invalide.');
    if (e.food !== undefined) {
      checkFoodEntry(c, e);
      continue;
    }
    c.str(e, 'recipe_version_id');
    c.num(e, 'blocks');
    checkMacros(c, e);
    checkMeal(c, e);
  }
  c.timestamps(o);
}

function checkTemplate(c: Checker, o: Obj) {
  c.str(o, 'name');
  for (const e of c.arr(o, 'entries')) {
    if (!isObj(e)) throw c.err('entrée invalide.');
    if (e.food !== undefined) {
      checkFoodEntry(c, e);
      continue;
    }
    c.str(e, 'recipe_id');
    c.num(e, 'blocks');
    checkMacros(c, e);
    checkMeal(c, e);
  }
  c.str(o, 'last_used_at', true);
  c.timestamps(o);
}

/** Donnée de santé requise, sauf sur un tombstone qui l'a effacée (v1.9). */
function aliveOnly(o: Obj): boolean {
  return o.deleted_at === undefined;
}

function checkCycleSettings(c: Checker, o: Obj) {
  c.str(o, 'consent_version');
  c.str(o, 'consented_at');
  if (aliveOnly(o) || o.cycle_length !== undefined) {
    c.num(o, 'cycle_length');
    const err = validateCycleLength(o.cycle_length as number);
    if (err) throw c.err(err);
  }
  c.timestamps(o);
}

function checkPeriod(c: Checker, o: Obj) {
  if (aliveOnly(o) || o.start_date !== undefined) c.date(o, 'start_date');
  c.timestamps(o);
}

const ENTITY_CHECKS: Record<EntityTableName, (c: Checker, o: Obj) => void> = {
  foods: checkFood,
  recipes: checkRecipe,
  recipeVersions: checkRecipeVersion,
  phases: checkPhase,
  days: checkDay,
  templates: checkTemplate,
  cycleSettings: checkCycleSettings,
  periods: checkPeriod,
};

/**
 * Valide une entité reçue du compte (SPEC v1.5 §3.5).
 * Renvoie le message d'erreur, ou null si l'entité est valide.
 */
export function entityError(table: EntityTableName, x: unknown): string | null {
  try {
    each([x], table, ENTITY_CHECKS[table]);
    return null;
  } catch (e) {
    if (e instanceof EntityError) return e.message;
    throw e;
  }
}
