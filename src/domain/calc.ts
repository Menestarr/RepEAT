/**
 * Calculs nutritionnels d'une recette et d'une journée.
 * Tout est en flottants ; l'arrondi d'affichage est délégué à rounding.ts.
 */
import { roleOf, solveRoleScales, type MacroSolution } from './macroTarget';
import { isStrongRounding, normalizeSpoons, roundAmount } from './rounding';
import type { FoodLine, FoodSnapshot, MacroRole, MacroTarget, RecipeLine, RecipeVersion, Unit } from './types';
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

/** Rôles réglables (avec des kcal) : le mode macros a du sens à partir de deux. */
export function adjustableRoles(v: Lines): MacroRole[] {
  const g = roleGroups(v);
  return (['prot', 'carb', 'fat'] as const).filter((r) => g[r].kcal > 0);
}

/** Cible « naturelle » pour N blocs : P et L de la recette à ses proportions, au gramme. */
export function naturalTarget(v: Lines, blocks: number): MacroTarget {
  const m = scaleMacros(versionTotals(v), scaleFactor(v, blocks));
  return { prot: Math.round(m.prot), fat: Math.round(m.fat) };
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

export type Portion = {
  lines: PortionLine[];
  /** Macros exactes (blocs × 100 kcal), indépendantes des arrondis. */
  macros: Macros;
  /** Mode macros : solution retenue (cible atteinte ou non) ; null sinon. */
  solution: MacroSolution | null;
  /** Somme des écarts d'arrondi des lignes. */
  delta_kcal: number;
};

function portionLine(line: RecipeLine, factor: number): PortionLine {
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

/**
 * Quantités d'une recette pour N blocs. `macros` : mode macros (facteur par rôle),
 * sinon toutes les lignes varient ensemble.
 */
export function portion(v: Lines, blocks: number, macros?: MacroTarget): Portion {
  const solution = macros ? solveMacros(v, blocks, macros) : null;
  const factors = lineFactors(v, blocks, macros);
  const lines = v.lines.map((line, i) => portionLine(line, factors[i]!));
  const exactMacros = v.lines.reduce((acc, l, i) => addMacros(acc, scaleMacros(lineMacros(l), factors[i]!)), { ...ZERO_MACROS });
  return {
    lines,
    macros: exactMacros,
    solution,
    delta_kcal: lines.reduce((s, l) => s + l.delta_kcal, 0),
  };
}

/** Une recette de la journée : version, blocs et, en mode macros, la cible. */
export type RecipeItem = { version: Lines; blocks: number; macros?: MacroTarget };

/** Un aliment seul de la journée (SPEC v1.14 §2) : quantité saisie, pesée telle quelle. */
export type FoodItem = { food: FoodLine };

export type DayItem = RecipeItem | FoodItem;

export function isFoodItem(i: DayItem): i is FoodItem {
  return 'food' in i;
}

/**
 * kcal d'un aliment seul, à la kcal près (SPEC v1.14 §2) : la journée garde un total entier, comparé tel quel à la
 * cible et à la marge de réussite. Les macros restent exactes.
 */
export function foodKcal(line: FoodLine): number {
  return Math.round(lineMacros(line).kcal);
}

/**
 * Portion d'un aliment seul : la quantité saisie est celle qu'on pèse (déjà au pas de son unité, voir
 * foodAmount.ts), sans arrondi ni écart. Cuillères normalisées en c. à café pour l'affichage et les totaux.
 */
export function foodPortion(line: FoodLine): Portion {
  const s = line.food_snapshot;
  const amount = normalizeSpoons({ unit: line.unit, value: line.quantity });
  const grams = lineGrams(line);
  return {
    lines: [
      {
        food_id: line.food_id,
        name: s.name,
        snapshot: s,
        exact: amount,
        rounded: amount,
        grams,
        rounded_grams: grams,
        delta_kcal: 0,
        strong: false,
      },
    ],
    macros: lineMacros(line),
    solution: null,
    delta_kcal: 0,
  };
}

export function itemPortion(i: DayItem): Portion {
  return isFoodItem(i) ? foodPortion(i.food) : portion(i.version, i.blocks, i.macros);
}

/** kcal comptées pour un élément de la journée : blocs × 100, ou kcal entières de l'aliment. */
export function itemKcal(i: DayItem): number {
  return isFoodItem(i) ? foodKcal(i.food) : i.blocks * BLOCK_KCAL;
}

/** Quantités pour 1 bloc. */
export function perBlock(v: Lines): PortionLine[] {
  return portion(v, 1).lines;
}

/**
 * Total d'un aliment sur la journée (SPEC v1.1 §5.4) : somme des quantités
 * arrondies de chaque recette, par famille d'unités, sans conversion entre familles.
 */
export type AggregatedLine = {
  food_id: string;
  name: string;
  snapshot: FoodSnapshot;
  /** Un total par famille d'unités, dans l'ordre de AGGREGATE_ORDER (« 1 avocat + 60 g »). */
  parts: Amount[];
  rounded_grams: number;
  delta_kcal: number;
};

/** Ordre d'affichage des parts d'une ligne agrégée. Les cuillères sont en c. à café. */
const AGGREGATE_ORDER: readonly Unit[] = ['u', 'cac', 'g', 'ml', 'pincee'];

export function aggregate(items: DayItem[]): AggregatedLine[] {
  type Acc = Omit<AggregatedLine, 'parts'> & { totals: Map<Unit, number> };
  const map = new Map<string, Acc>();
  for (const item of items) {
    for (const pl of itemPortion(item).lines) {
      let acc = map.get(pl.food_id);
      if (!acc) {
        acc = { food_id: pl.food_id, name: pl.name, snapshot: pl.snapshot, totals: new Map(), rounded_grams: 0, delta_kcal: 0 };
        map.set(pl.food_id, acc);
      }
      // rounded est déjà normalisé (cuillères en cac) : une clé par famille.
      acc.totals.set(pl.rounded.unit, (acc.totals.get(pl.rounded.unit) ?? 0) + pl.rounded.value);
      acc.rounded_grams += pl.rounded_grams;
      acc.delta_kcal += pl.delta_kcal;
    }
  }
  return [...map.values()]
    .map(({ totals, ...a }): AggregatedLine => ({
      ...a,
      parts: AGGREGATE_ORDER.filter((u) => totals.has(u)).map((u) => ({ unit: u, value: totals.get(u)! })),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

export type DaySummary = {
  target_kcal: number;
  total_kcal: number;
  remaining_kcal: number;
  macros: Macros;
  /** Écart total d'arrondi, informatif : le reste n'en tient pas compte. */
  delta_kcal: number;
  done: boolean;
};

export function daySummary(items: DayItem[], targetKcal: number): DaySummary {
  let macros: Macros = { ...ZERO_MACROS };
  let delta = 0;
  let total = 0;
  for (const item of items) {
    const p = itemPortion(item);
    macros = addMacros(macros, p.macros);
    delta += p.delta_kcal;
    total += itemKcal(item);
  }
  const remaining = targetKcal - total;
  return {
    target_kcal: targetKcal,
    total_kcal: total,
    remaining_kcal: remaining,
    macros,
    delta_kcal: delta,
    done: Math.abs(remaining) < 1e-9,
  };
}
