import { versionTotals } from './calc';
import { MACRO_ROLES, type ExtraLine, type Food, type RecipeLine, type UnitStep } from './types';
import { hasUnitWeight, isOilName, isUnit } from './units';

const EPS = 1e-9;

export function isMultipleOf(n: number, step: number): boolean {
  if (!Number.isFinite(n)) return false;
  const q = n / step;
  return Math.abs(q - Math.round(q)) < EPS;
}

export function validateBlocks(n: number): string | null {
  if (!Number.isFinite(n) || n <= 0) return 'Les kcal d\'une recette du jour doivent être strictement positives.';
  if (!isMultipleOf(n, 0.5)) return 'Les kcal d\'une recette du jour doivent être un multiple de 50.';
  return null;
}

/** Quantités saisies d'une entrée du jour (v1.16) : liste non vide de nombres finis ≥ 0, pas toutes nulles. */
export function validateQuantities(q: unknown): string | null {
  if (!Array.isArray(q) || q.length === 0) return 'Les quantités saisies doivent être une liste non vide.';
  if (!q.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0)) return 'Les quantités saisies doivent être des nombres positifs ou nuls.';
  if (q.every((x) => x === 0)) return 'Les quantités saisies ne peuvent pas être toutes nulles.';
  return null;
}

/**
 * Lignes libres d'une entrée à quantités saisies (v1.22) : indices entiers croissants d'une ligne de `quantities`, au
 * moins une ligne figée. `quantities` déjà validées.
 */
export function validateFreeLines(free: unknown, quantities: unknown): string | null {
  if (!Array.isArray(quantities)) return 'Lignes libres sans quantités saisies.';
  if (!Array.isArray(free) || free.length === 0) return 'Les lignes libres doivent être une liste non vide.';
  if (!free.every((x, i) => Number.isInteger(x) && x >= 0 && x < quantities.length && (i === 0 || x > free[i - 1]))) {
    return 'Les lignes libres doivent être des indices croissants de lignes.';
  }
  if (free.length >= quantities.length) return 'Au moins une ligne doit être saisie.';
  return null;
}

export function validateKcalTarget(n: number): string | null {
  if (!Number.isFinite(n) || n <= 0) return 'La cible doit être strictement positive.';
  if (!isMultipleOf(n, 50)) return 'La cible doit être un multiple de 50 kcal.';
  return null;
}

/** Cible de protéines d'une phase (SPEC v1.5 §1) : grammes, multiple de 5, 0 compris. */
export function validateProtTarget(n: number): string | null {
  if (!Number.isFinite(n) || n < 0) return 'La cible de protéines doit être positive ou nulle.';
  if (!isMultipleOf(n, 5)) return 'La cible de protéines doit être un multiple de 5 g.';
  return null;
}

/** Cible de lipides d'une phase (SPEC v1.10 §3) : grammes, multiple de 5, 0 compris. */
export function validateFatTarget(n: number): string | null {
  if (!Number.isFinite(n) || n < 0) return 'La cible de lipides doit être positive ou nulle.';
  if (!isMultipleOf(n, 5)) return 'La cible de lipides doit être un multiple de 5 g.';
  return null;
}

/** Marge de réussite d'une phase (SPEC v1.10 §3) : kcal, multiple de 50, de 0 à 300. */
export const TOLERANCE_CHOICES = [0, 50, 100, 150, 200, 300];

export function validateTolerance(n: number): string | null {
  if (!Number.isFinite(n) || n < 0 || n > 300) return 'La marge de réussite doit être comprise entre 0 et 300 kcal.';
  if (!isMultipleOf(n, 50)) return 'La marge de réussite doit être un multiple de 50 kcal.';
  return null;
}

export function validateQuantity(n: number): string | null {
  if (!Number.isFinite(n) || n <= 0) return 'La quantité doit être strictement positive.';
  return null;
}

export function foodUsableInRecipe(food: Pick<Food, 'kcal_100g' | 'name'>): string | null {
  if (food.kcal_100g === null || !Number.isFinite(food.kcal_100g)) {
    return `« ${food.name} » n'a pas de valeur kcal : complétez-la avant de l'utiliser.`;
  }
  return null;
}

/** L'unité `u` exige un poids unitaire dans l'instantané (SPEC v1.1 §4.4). */
export function validateLineUnit(l: Pick<RecipeLine, 'unit' | 'food_snapshot'>): string | null {
  if (!isUnit(l.unit)) return `${l.food_snapshot.name} : unité inconnue.`;
  if (l.unit === 'u' && !hasUnitWeight(l.food_snapshot)) {
    return `${l.food_snapshot.name} : pas de poids unitaire, saisissez la quantité en g.`;
  }
  return null;
}

function validateLineRole(l: Pick<RecipeLine, 'role' | 'food_snapshot'>): string | null {
  if (l.role !== undefined && !MACRO_ROLES.includes(l.role)) return `${l.food_snapshot.name} : rôle inconnu.`;
  return null;
}

export function validateLines(lines: RecipeLine[]): string[] {
  const errors: string[] = [];
  if (lines.length === 0) errors.push('La recette doit contenir au moins un ingrédient.');
  for (const l of lines) {
    const q = validateQuantity(l.quantity);
    if (q) errors.push(`${l.food_snapshot.name} : ${q}`);
    const f = foodUsableInRecipe(l.food_snapshot);
    if (f) errors.push(f);
    const u = validateLineUnit(l);
    if (u) errors.push(u);
    const r = validateLineRole(l);
    if (r) errors.push(r);
    if ((l.group_id === undefined) !== (l.slot_id === undefined)) errors.push(`${l.food_snapshot.name} : groupe interchangeable incomplet.`);
  }
  const slots = lines.flatMap((l) => (l.slot_id ? [l.slot_id] : []));
  if (new Set(slots).size !== slots.length) errors.push('Deux lignes interchangeables ont le même identifiant.');
  if (errors.length === 0 && !(versionTotals({ lines }).kcal > 0)) {
    errors.push('Le total de kcal de la recette doit être strictement positif.');
  }
  return errors;
}

/** Lignes fixes par portion (cuisson, assaisonnement, v1.14 §2.3) : mêmes règles qu'une ligne de recette. */
export function validateExtraLines(lines: readonly ExtraLine[]): string[] {
  const errors: string[] = [];
  for (const l of lines) {
    const q = validateQuantity(l.quantity);
    if (q) errors.push(`${l.food_snapshot.name} : ${q}`);
    const f = foodUsableInRecipe(l.food_snapshot);
    if (f) errors.push(f);
    const u = validateLineUnit(l);
    if (u) errors.push(u);
  }
  return errors;
}

export type FoodDraft = {
  name: string;
  kcal_100g: number | null;
  prot_100g: number | null;
  carb_100g: number | null;
  fat_100g: number | null;
  density_g_ml?: number;
  unit_weight_g?: number;
  unit_label?: string;
  unit_step?: UnitStep;
  unit_indicative?: boolean;
  /** Part comestible en % (v1.27), liste de courses. */
  edible_pct?: number;
  /** Code-barres (forme canonique), v1.5 : aliment créé après un scan sans résultat. */
  barcode?: string;
};

function nonNegativeOrNull(v: number | null, label: string, errors: string[]) {
  if (v !== null && (!Number.isFinite(v) || v < 0)) errors.push(`${label} : valeur positive ou vide.`);
}

export function validateFood(d: FoodDraft): string[] {
  const errors: string[] = [];
  if (!d.name.trim()) errors.push('Le nom est requis.');
  nonNegativeOrNull(d.kcal_100g, 'kcal', errors);
  nonNegativeOrNull(d.prot_100g, 'Protéines', errors);
  nonNegativeOrNull(d.carb_100g, 'Glucides', errors);
  nonNegativeOrNull(d.fat_100g, 'Lipides', errors);
  if (d.kcal_100g !== null && d.kcal_100g > 900) errors.push('kcal : 900 kcal pour 100 g au maximum.');
  if (d.density_g_ml !== undefined && !(d.density_g_ml > 0)) errors.push('La densité doit être strictement positive.');
  if (d.unit_weight_g !== undefined && !(d.unit_weight_g > 0)) errors.push("Le poids d'une unité doit être strictement positif.");
  if (d.unit_step !== undefined && d.unit_step !== 0.5 && d.unit_step !== 1) errors.push("Le pas d'une unité vaut 0,5 ou 1.");
  if (d.edible_pct !== undefined && !(d.edible_pct > 0 && d.edible_pct <= 100)) errors.push('La part comestible doit être comprise entre 1 et 100 %.');
  if (d.barcode !== undefined && !/^\d{8,14}$/.test(d.barcode)) errors.push('Le code-barres doit contenir 8 à 14 chiffres.');
  return errors;
}

/** Densité pré-remplie (~0,92 pour les huiles). */
export function defaultDensity(name: string): number | undefined {
  return isOilName(name) ? 0.92 : undefined;
}
