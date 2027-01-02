import { isRecipeEmoji } from './emoji';
import { isImageData, isImageSize } from './image';
import { isSourceUrl } from './sourceUrl';
import { isIsoDate } from './dates';
import { validateCycleLength } from './cycle';
import type { CookingMode, CookingOverride, CycleSettings, Day, Food, FoodGroup, PantryItem, Period, Phase, Recipe, RecipeImage, RecipeVersion, Template, WeekPlan } from './types';
import { CATEGORIES, IMAGE_SOURCES, IMAGE_TYPES, MACRO_ROLES } from './types';
import { UNITS } from './units';
import { validateFreeLines, validateQuantities, validateTolerance } from './validation';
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
  /** v1.14 : catalogue, partagé par le foyer. */
  foodGroups: FoodGroup[];
  cookingModes: CookingMode[];
  /** v1.14 : personnel, jamais partagé. */
  cookingOverrides: CookingOverride[];
  /** v1.25 : image du plat, catalogue partagé par le foyer. */
  recipeImages: RecipeImage[];
  /** v1.27 : semaine type, personnelle. */
  weekPlans: WeekPlan[];
  /** v1.27 : placard et articles cochés, catalogue partagé par le foyer. */
  pantry: PantryItem[];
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
  c.num(o, 'edible_pct', { optional: true });
  if (typeof o.edible_pct === 'number' && !(o.edible_pct > 0 && o.edible_pct <= 100)) throw c.err('« edible_pct » doit être entre 0 et 100.');
  c.bool(o, 'archived');
  c.timestamps(o);
}

function checkRecipe(c: Checker, o: Obj) {
  c.str(o, 'name');
  c.oneOf(o, 'category', CATEGORIES.map((x) => x.id));
  c.bool(o, 'archived');
  c.str(o, 'source_url', true);
  if (o.source_url !== undefined && !isSourceUrl(o.source_url)) throw c.err('« source_url » doit être un lien https.');
  if (o.emoji !== undefined && !isRecipeEmoji(o.emoji)) throw c.err('« emoji » doit être un seul emoji.');
  c.timestamps(o);
}

/** Image du plat (v1.25) : format autorisé, base64 borné ; tombstone sans données. */
function checkRecipeImage(c: Checker, o: Obj) {
  c.oneOf(o, 'type', IMAGE_TYPES);
  c.oneOf(o, 'source', IMAGE_SOURCES);
  c.timestamps(o);
  if (o.deleted_at !== undefined && o.data === '') return;
  if (!isImageData(o.data)) throw c.err('« data » doit être une image en base64 (taille bornée).');
  if (!isImageSize(o.width) || !isImageSize(o.height)) throw c.err('« width » et « height » invalides.');
}

/** Aliment, quantité, unité et instantané d'une ligne (recette, cuisson, assaisonnement). */
function checkLineBase(c: Checker, l: unknown): Obj {
  if (!isObj(l)) throw c.err('ligne invalide.');
  c.str(l, 'food_id');
  c.num(l, 'quantity');
  c.oneOf(l, 'unit', UNITS);
  const s = checkSnapshot(c, l.food_snapshot);
  // Même règle que validateLineUnit : `u` sans poids unitaire est inutilisable.
  if (l.unit === 'u' && !(typeof s.unit_weight_g === 'number' && s.unit_weight_g > 0)) {
    throw c.err('ligne en unités sans poids unitaire.');
  }
  return l;
}

/** Ligne fixe par portion (v1.14 §2.3) : mêmes règles qu'une ligne de recette, quantité > 0. */
function checkExtraLine(c: Checker, l: unknown) {
  const o = checkLineBase(c, l);
  if (!((o.quantity as number) > 0)) throw c.err('quantité de cuisson ou d’assaisonnement nulle ou négative.');
}

function checkCookingSnapshot(c: Checker, x: unknown) {
  if (!isObj(x)) throw c.err('« cooking » invalide.');
  c.str(x, 'mode_id');
  c.str(x, 'name');
  for (const l of c.arr(x, 'lines')) checkExtraLine(c, l);
}

function checkRecipeVersion(c: Checker, o: Obj) {
  c.str(o, 'recipe_id');
  c.str(o, 'created_at');
  const slots = new Set<string>();
  for (const l of c.arr(o, 'lines')) {
    checkLineBase(c, l);
    const x = l as Obj;
    if (x.role !== undefined) c.oneOf(x, 'role', MACRO_ROLES);
    c.str(x, 'group_id', true);
    c.str(x, 'slot_id', true);
    if ((x.group_id === undefined) !== (x.slot_id === undefined)) throw c.err('« group_id » et « slot_id » vont ensemble.');
    if (typeof x.slot_id === 'string') {
      if (slots.has(x.slot_id)) throw c.err('« slot_id » en double.');
      slots.add(x.slot_id);
    }
  }
  if (o.cooking !== undefined) checkCookingSnapshot(c, o.cooking);
  if (o.extras !== undefined) for (const l of c.arr(o, 'extras')) checkExtraLine(c, l);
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

/** Champs d'une entrée de recette, interdits dans une entrée aliment. */
const RECIPE_ENTRY_KEYS = ['recipe_version_id', 'recipe_id', 'blocks', 'macros', 'swaps', 'cooking', 'cooking_mode_id'];

/**
 * Entrée aliment seul d'une journée ou d'un modèle (SPEC v1.15 §1) : `food` (ligne avec instantané), sans champ de
 * recette ; quantité strictement positive.
 */
function checkFoodEntry(c: Checker, e: Obj) {
  const l = checkLineBase(c, e.food);
  if (!((l.quantity as number) > 0)) throw c.err('« food.quantity » doit être strictement positive.');
  for (const k of RECIPE_ENTRY_KEYS) if (e[k] !== undefined) throw c.err(`entrée aliment avec « ${k} ».`);
  checkMeal(c, e);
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

/** Remplacements d'une entrée (v1.14 §2.3) : `slot_id` uniques ; `withSnapshot` : instantané exigé (journée). */
function checkSwaps(c: Checker, e: Obj, withSnapshot: boolean) {
  if (e.swaps === undefined) return;
  const seen = new Set<string>();
  for (const s of c.arr(e, 'swaps')) {
    if (!isObj(s)) throw c.err('remplacement invalide.');
    c.str(s, 'slot_id');
    c.str(s, 'food_id');
    if (withSnapshot) checkSnapshot(c, s.food_snapshot);
    if (seen.has(s.slot_id as string)) throw c.err('remplacement en double.');
    seen.add(s.slot_id as string);
  }
}

/** Entrées d'une journée, ou d'un jour de la semaine type. */
function checkDayEntries(c: Checker, entries: unknown[]) {
  for (const e of entries) {
    if (!isObj(e)) throw c.err('entrée invalide.');
    if (e.food !== undefined) {
      checkFoodEntry(c, e);
      continue;
    }
    c.str(e, 'recipe_version_id');
    c.num(e, 'blocks');
    checkMacros(c, e);
    checkMeal(c, e);
    checkSwaps(c, e, true);
    if (e.cooking !== undefined && e.cooking !== null) checkCookingSnapshot(c, e.cooking);
    if (e.quantities !== undefined) {
      const err = validateQuantities(e.quantities);
      if (err) throw c.err(err);
    }
    if (e.free !== undefined) {
      const err = validateFreeLines(e.free, e.quantities);
      if (err) throw c.err(err);
    }
  }
}

function checkDay(c: Checker, o: Obj) {
  c.date(o, 'date');
  c.oneOf(o, 'status', ['draft', 'validated']);
  c.num(o, 'kcal_target_snapshot');
  checkDayEntries(c, c.arr(o, 'entries'));
  c.str(o, 'week_hash', true);
  c.timestamps(o);
}

function checkWeekPlan(c: Checker, o: Obj) {
  const days = c.arr(o, 'days');
  if (days.length !== 7) throw c.err('« days » doit compter 7 jours.');
  for (const d of days) {
    if (!Array.isArray(d)) throw c.err('jour de la semaine invalide.');
    checkDayEntries(c, d);
  }
  c.timestamps(o);
}

function checkPantryItem(c: Checker, o: Obj) {
  if (o.stock !== undefined) {
    if (!isObj(o.stock)) throw c.err('« stock » invalide.');
    c.num(o.stock, 'quantity');
    if (!((o.stock.quantity as number) > 0)) throw c.err('« stock.quantity » doit être strictement positive.');
    c.oneOf(o.stock, 'unit', ['g', 'ml', 'u']);
    c.str(o.stock, 'at');
  }
  if (o.bought !== undefined) {
    if (!isObj(o.bought)) throw c.err('« bought » invalide.');
    c.date(o.bought, 'from');
    c.date(o.bought, 'to');
  }
  if (o.product !== undefined) {
    if (!isObj(o.product)) throw c.err('« product » invalide.');
    c.str(o.product, 'gtin');
    c.num(o.product, 'quantity');
    if (!((o.product.quantity as number) > 0)) throw c.err('« product.quantity » doit être strictement positive.');
    c.oneOf(o.product, 'unit', ['g', 'ml', 'u']);
    for (const k of ['name', 'packaging']) if (o.product[k] !== undefined) c.str(o.product, k);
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
    checkSwaps(c, e, false);
    if (e.cooking_mode_id !== undefined && e.cooking_mode_id !== null) c.str(e, 'cooking_mode_id');
  }
  c.str(o, 'last_used_at', true);
  c.timestamps(o);
}

function checkFoodGroup(c: Checker, o: Obj) {
  if (typeof o.name !== 'string' || !o.name.trim()) throw c.err('« name » doit être un texte non vide.');
  const ids = c.arr(o, 'food_ids');
  if (!ids.every((x) => typeof x === 'string' && x !== '')) throw c.err('« food_ids » doit être une liste de textes.');
  if (new Set(ids).size !== ids.length) throw c.err('« food_ids » contient un doublon.');
  c.bool(o, 'archived');
  c.timestamps(o);
}

function checkCookingMode(c: Checker, o: Obj) {
  if (typeof o.name !== 'string' || !o.name.trim()) throw c.err('« name » doit être un texte non vide.');
  for (const l of c.arr(o, 'lines')) checkExtraLine(c, l);
  c.bool(o, 'archived');
  c.timestamps(o);
}

function checkCookingOverride(c: Checker, o: Obj) {
  if (o.replacement_id !== null) c.str(o, 'replacement_id');
  if (o.replacement_id === o.id) throw c.err('un mode ne peut pas se remplacer lui-même.');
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
  foodGroups: checkFoodGroup,
  cookingModes: checkCookingMode,
  cookingOverrides: checkCookingOverride,
  recipeImages: checkRecipeImage,
  weekPlans: checkWeekPlan,
  pantry: checkPantryItem,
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
