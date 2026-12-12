/**
 * Calculs nutritionnels d'une recette et d'une journée.
 * Tout est en flottants ; l'arrondi d'affichage est délégué à rounding.ts.
 */
import { roleOf, solveRoleScales, type MacroSolution } from './macroTarget';
import { isStrongRounding, normalizeSpoons, roundAmount } from './rounding';
import type { FoodLine, FoodSnapshot, MacroRole, MacroTarget, RecipeLine, RecipeVersion } from './types';
import { toGrams, type Amount } from './units';

export { densityOf } from './units';

export const BLOCK_KCAL = 100;

export type Macros = { kcal: number; prot: number; carb: number; fat: number };

export const ZERO_MACROS: Readonly<Macros> = Object.freeze({ kcal: 0, prot: 0, carb: 0, fat: 0 });

export class CalcError extends Error {}

type Lines = Pick<RecipeVersion, 'lines'>;

/** grams(line) : quantité saisie convertie en grammes (toutes unités, voir units.toGrams). */
export function lineGrams(line: FoodLine): number {
  return toGrams({ unit: line.unit, value: line.quantity }, line.food_snapshot);
}

export function macrosForGrams(s: FoodSnapshot, grams: number): Macros {
  return {
    kcal: (grams * (s.kcal_100g ?? 0)) / 100,
    prot: (grams * (s.prot_100g ?? 0)) / 100,
    carb: (grams * (s.carb_100g ?? 0)) / 100,
    fat: (grams * (s.fat_100g ?? 0)) / 100,
  };
}

export function lineMacros(line: FoodLine): Macros {
  return macrosForGrams(line.food_snapshot, lineGrams(line));
}

export function addMacros(a: Macros, b: Macros): Macros {
  return { kcal: a.kcal + b.kcal, prot: a.prot + b.prot, carb: a.carb + b.carb, fat: a.fat + b.fat };
}

export function scaleMacros(a: Macros, k: number): Macros {
  return { kcal: a.kcal * k, prot: a.prot * k, carb: a.carb * k, fat: a.fat * k };
}

export function versionTotals(v: Lines): Macros {
  return v.lines.reduce((acc, l) => addMacros(acc, lineMacros(l)), { ...ZERO_MACROS });
}

/** Nombre de blocs de la recette entière. */
export function versionBlocks(v: Lines): number {
  return versionTotals(v).kcal / BLOCK_KCAL;
}

/** Facteur à appliquer aux quantités de la recette pour obtenir N blocs. */
export function scaleFactor(v: Lines, blocks: number): number {
  const total = versionTotals(v).kcal;
  if (!(total > 0)) throw new CalcError('La recette doit avoir un total de kcal strictement positif.');
  return (blocks * BLOCK_KCAL) / total;
}

/** Macros de chaque rôle dans la recette telle que saisie (mode macros, SPEC v1.2 §7). */
export function roleGroups(v: Lines): Record<MacroRole, Macros> {
  const out: Record<MacroRole, Macros> = { prot: { ...ZERO_MACROS }, carb: { ...ZERO_MACROS }, fat: { ...ZERO_MACROS } };
  for (const l of v.lines) {
    const r = roleOf(l);
    out[r] = addMacros(out[r], lineMacros(l));
  }
  return out;
}

/** Solution du mode macros pour N blocs, ou null si la recette n'a aucun rôle réglable. */
export function solveMacros(v: Lines, blocks: number, target: MacroTarget): MacroSolution | null {
  return solveRoleScales(roleGroups(v), blocks * BLOCK_KCAL, target);
}

/**
 * Facteur de chaque ligne pour N blocs. Sans cible : le même pour toutes (scaleFactor).
 * Avec une cible de macros : facteur du rôle de la ligne. Un ingrédient sans kcal
 * (eau, sel, épices) suit le facteur global, sinon il disparaîtrait.
 */
export function lineFactors(v: Lines, blocks: number, macros?: MacroTarget): number[] {
  const global = scaleFactor(v, blocks);
  const sol = macros ? solveMacros(v, blocks, macros) : null;
  if (!sol) return v.lines.map(() => global);
  return v.lines.map((l) => ((l.food_snapshot.kcal_100g ?? 0) > 0 ? sol.scales[roleOf(l)] : global));
}

/** grams_for(line, N) */
export function gramsFor(v: Lines, line: RecipeLine, blocks: number, macros?: MacroTarget): number {
  const i = v.lines.indexOf(line);
  const f = macros && i >= 0 ? lineFactors(v, blocks, macros)[i]! : scaleFactor(v, blocks);
  return lineGrams(line) * f;
}

/**
 * Quantité exacte (non arrondie) pour N blocs, dans l'unité de saisie de la ligne.
 * Les cuillères sont normalisées en c. à café (voir rounding.normalizeSpoons).
 */
export function exactAmountFor(v: Lines, line: RecipeLine, blocks: number, macros?: MacroTarget): Amount {
  const i = v.lines.indexOf(line);
  const f = macros && i >= 0 ? lineFactors(v, blocks, macros)[i]! : scaleFactor(v, blocks);
  return normalizeSpoons({ unit: line.unit, value: line.quantity * f });
}

/** Une ligne du tableau des portions : quantité exacte, quantité à peser et écart en kcal. */
export type PortionLine = {
  food_id: string;
  name: string;
  /** Instantané de l'aliment (libellé d'unité, poids unitaire) pour l'affichage. */
  snapshot: FoodSnapshot;
  /** Quantité exacte pour N blocs, en unité de saisie (cuillères en c. à café). */
  exact: Amount;
  /** Quantité affichée, arrondie au pas de l'unité (jamais 0). */
  rounded: Amount;
  /** Grammes exacts (grams_for). */
  grams: number;
  /** Grammes correspondant à la quantité arrondie. */
  rounded_grams: number;
  /** rounding_delta_kcal : positif = on mange plus que prévu. */
  delta_kcal: number;
  /** « Arrondi fort » : la quantité arrondie dépasse l'exacte de plus de 50 %. */
  strong: boolean;
};

/** Ligne du tableau des portions pour un facteur donné (arrondi au pas de l'unité, écart en kcal). */
export function portionLine(line: FoodLine, factor: number): PortionLine {
  const s = line.food_snapshot;
  const exact = normalizeSpoons({ unit: line.unit, value: line.quantity * factor });
  const rounded = roundAmount(exact, s);
  const grams = lineGrams(line) * factor;
  const roundedGrams = toGrams(rounded, s);
  return {
    food_id: line.food_id,
    name: s.name,
    snapshot: s,
    exact,
    rounded,
    grams,
    rounded_grams: roundedGrams,
    delta_kcal: ((roundedGrams - grams) * (s.kcal_100g ?? 0)) / 100,
    strong: isStrongRounding(exact.value, rounded.value),
  };
}

