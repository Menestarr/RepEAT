/**
 * Calcul d'une entrée du jour (SPEC v1.14 §3). Point d'entrée unique : resolveEntry(version, entry).
 *
 * Une entrée = lignes principales (mises à la portion) + partie fixe (cuisson et assaisonnement, quantités saisies,
 * une fois par entrée). Les lignes interchangeables remplacées (`swaps`) prennent l'aliment du remplacement ; la mise
 * à la portion tient alors les kcal, puis les protéines de la recette d'origine, puis les lipides au plus près.
 *
 * Le réglage personnel de cuisson n'intervient pas ici : il est déjà figé dans `entry.cooking` (§2.2).
 *
 * Quantités saisies (v1.16) : les lignes principales prennent `entry.quantities` telles quelles, sans mise à la
 * portion ; les kcal comptées (blocs × 100) en sont l'arrondi à 50 kcal, l'écart est compté dans `delta_kcal`.
 * Lignes libres (v1.21) : sans effet ici, elles ne bougent qu'avec de nouvelles kcal (`withBlocks`, dayEntries.ts).
 */
import {
  addMacros,
  BLOCK_KCAL,
  lineGrams,
  lineMacros,
  portionLine,
  scaleMacros,
  versionTotals,
  ZERO_MACROS,
  type Macros,
  type PortionLine,
} from './calc';
import { fmtInt } from './format';
import {
  MACRO_MODE_WEIGHTS,
  MACRO_TOLERANCE_G,
  roleOf,
  solveRoleScales,
  SWAP_WEIGHTS,
  type EquationWeights,
  type MacroSolution,
} from './macroTarget';
import { normalizeSpoons, roundHalfUp } from './rounding';
import type {
  CookingSnapshot,
  ExtraLine,
  FoodLine,
  FoodSnapshot,
  MacroRole,
  MacroTarget,
  RecipeEntry,
  RecipeLine,
  RecipeVersion,
  Swap,
  Unit,
} from './types';
import { MACRO_ROLES } from './types';
import { unitWeightOf, type Amount } from './units';
import { validateFreeLines } from './validation';

/** Ce que le calcul lit d'une version. */
export type EntryVersion = Pick<RecipeVersion, 'lines' | 'cooking' | 'extras'>;

/** Ce que le calcul lit d'une entrée. */
export type EntryInput = Pick<RecipeEntry, 'blocks' | 'macros' | 'swaps' | 'cooking' | 'quantities' | 'free'>;

/** Une recette de la journée : sa version et son entrée. */
export type RecipeItem = { version: EntryVersion; entry: EntryInput };

/** Un aliment seul de la journée (SPEC v1.15 §2) : quantité saisie, pesée telle quelle. */
export type FoodItem = { food: FoodLine };

export type DayItem = RecipeItem | FoodItem;

export function isFoodItem(i: DayItem): i is FoodItem {
  return 'food' in i;
}

/** Ligne de la partie fixe : quantité telle que saisie (cuillères en c. à café), jamais arrondie ni pesée. */
export type FixedLine = PortionLine & { source: 'cooking' | 'extra' };

/**
 * Ligne principale du tableau des portions, avec sa ligne interchangeable éventuelle. `locked` (v1.21) : quantité
 * saisie, figée quand les kcal changent.
 */
export type MainLine = PortionLine & { slot_id?: string; group_id?: string; swapped: boolean; locked: boolean };

export type Portion = {
  /** Lignes principales, après remplacement, arrondies (v1.1 §5). */
  lines: MainLine[];
  /** Partie fixe : cuisson effective puis assaisonnement. */
  fixed: FixedLine[];
  /** Macros exactes de l'entrée : lignes principales (indépendantes des arrondis) + partie fixe. */
  macros: Macros;
  main_macros: Macros;
  fixed_macros: Macros;
  /** Mode macros ou remplacement : solution retenue ; null sinon. */
  solution: MacroSolution | null;
  /**
   * kcal des quantités à peser moins kcal comptées : écarts d'arrondi des lignes principales, plus, avec des quantités
   * saisies, l'écart entre leurs kcal et blocs × 100 (`manual_gap_kcal`).
   */
  delta_kcal: number;
  /** Quantités saisies appliquées (v1.16). */
  manual: boolean;
  /** Avec des quantités saisies : kcal réelles de l'entrée (partie fixe comprise) moins blocs × 100 ; 0 sinon. */
  manual_gap_kcal: number;
  /** Avertissements (§3.1, §3.4), à afficher sous l'entrée. */
  warnings: string[];
  /** Remplacements appliqués (les orphelins sont ignorés). */
  swaps: Swap[];
  /** Cuisson effective (null : aucune). */
  cooking: CookingSnapshot | null;
  /** Avec au moins un remplacement : macros de l'entrée avec les aliments par défaut. */
  reference: Macros | null;
  /** Lignes principales après remplacement, aux quantités de départ (§3.3), et leur facteur. */
  main: RecipeLine[];
  factors: number[];
};

const ROLE_KEY: Readonly<Record<MacroRole, 'prot_100g' | 'carb_100g' | 'fat_100g'>> = {
  prot: 'prot_100g',
  carb: 'carb_100g',
  fat: 'fat_100g',
};

// ---------- Partie fixe (§3.1) ----------

/** Cuisson effective : celle de l'entrée si elle est définie (null : aucune), sinon celle de la version. */
export function effectiveCooking(v: Pick<EntryVersion, 'cooking'>, e: Pick<EntryInput, 'cooking'>): CookingSnapshot | null {
  return e.cooking !== undefined ? e.cooking : (v.cooking ?? null);
}

/** Macros de lignes fixes, quantités telles que saisies. */
export function extraMacros(lines: readonly ExtraLine[]): Macros {
  return lines.reduce((acc, l) => addMacros(acc, lineMacros(l)), { ...ZERO_MACROS });
}

function fixedLine(l: ExtraLine, source: FixedLine['source']): FixedLine {
  const grams = lineGrams(l);
  const amount = normalizeSpoons({ unit: l.unit, value: l.quantity });
  return {
    food_id: l.food_id,
    name: l.food_snapshot.name,
    snapshot: l.food_snapshot,
    exact: amount,
    rounded: amount,
    grams,
    rounded_grams: grams,
    delta_kcal: 0,
    strong: false,
    source,
  };
}

/** Lignes de la partie fixe d'une entrée : cuisson effective, puis assaisonnement de la version. */
export function fixedLines(v: EntryVersion, e: Pick<EntryInput, 'cooking'>): FixedLine[] {
  const cooking = effectiveCooking(v, e);
  return [...(cooking?.lines ?? []).map((l) => fixedLine(l, 'cooking')), ...(v.extras ?? []).map((l) => fixedLine(l, 'extra'))];
}

/** kcal de la partie fixe d'une entrée. */
export function fixedKcal(v: EntryVersion, e: Pick<EntryInput, 'cooking'>): number {
  const cooking = effectiveCooking(v, e);
  return extraMacros([...(cooking?.lines ?? []), ...(v.extras ?? [])]).kcal;
}

// ---------- Remplacement : quantité de départ (§3.3) ----------

/**
 * Quantité de départ du remplaçant : mêmes grammes de la macro du rôle (`q × m_r(défaut) / m_r(remplaçant)`).
 * Sans cette macro (remplaçant ou défaut) : équivalence en kcal ; sans kcal : mêmes grammes.
 * En `u` si la ligne d'origine l'est et que le remplaçant a un poids unitaire, sinon en g.
 */
export function startAmount(line: RecipeLine, replacement: FoodSnapshot): Amount {
  const grams = lineGrams(line);
  const key = ROLE_KEY[roleOf(line)];
  const def = line.food_snapshot;
  const md = def[key] ?? 0;
  const ms = replacement[key] ?? 0;
  const kd = def.kcal_100g ?? 0;
  const ks = replacement.kcal_100g ?? 0;
  let g = grams;
  if (md > 0 && ms > 0) g = (grams * md) / ms;
  else if (kd > 0 && ks > 0) g = (grams * kd) / ks;
  const uw = unitWeightOf(replacement);
  if (line.unit === 'u' && uw !== null) return { unit: 'u', value: g / uw };
  return { unit: 'g', value: g };
}

/** Remplacements valides d'une entrée : slot présent dans la version, un seul par slot (le premier). */
export function validSwaps(v: Pick<EntryVersion, 'lines'>, swaps: readonly Swap[] | undefined): Swap[] {
  if (!swaps || swaps.length === 0) return [];
  const slots = new Set(v.lines.flatMap((l) => (l.slot_id ? [l.slot_id] : [])));
  const seen = new Set<string>();
  return swaps.filter((s) => {
    if (!slots.has(s.slot_id) || seen.has(s.slot_id)) return false;
    seen.add(s.slot_id);
    return true;
  });
}

/** Lignes principales après remplacement : aliment du Swap, rôle de la ligne d'origine, quantité de départ. */
export function swappedLines(v: Pick<EntryVersion, 'lines'>, swaps: readonly Swap[]): RecipeLine[] {
  const bySlot = new Map(swaps.map((s) => [s.slot_id, s]));
  return v.lines.map((l) => {
    const s = l.slot_id ? bySlot.get(l.slot_id) : undefined;
    if (!s || s.food_id === l.food_id) return l;
    const a = startAmount(l, s.food_snapshot);
    const out: RecipeLine = { food_id: s.food_id, food_snapshot: s.food_snapshot, quantity: a.value, unit: a.unit, role: roleOf(l) };
    if (l.group_id) out.group_id = l.group_id;
    if (l.slot_id) out.slot_id = l.slot_id;
    return out;
  });
}

// ---------- Mise à la portion (§3.2, §3.4) ----------

function roleGroupsOf(lines: readonly RecipeLine[]): Record<MacroRole, Macros> {
  const out: Record<MacroRole, Macros> = { prot: { ...ZERO_MACROS }, carb: { ...ZERO_MACROS }, fat: { ...ZERO_MACROS } };
  for (const l of lines) out[roleOf(l)] = addMacros(out[roleOf(l)], lineMacros(l));
  return out;
}

type Scaled = { factors: number[]; solution: MacroSolution | null };

/**
 * Facteurs des lignes pour `kcal`. Sans cible : un facteur unique. Avec une cible : un facteur par rôle
 * (solveRoleScales, pondérations données) ; une ligne sans kcal suit le facteur global.
 */
function scaleLines(lines: readonly RecipeLine[], kcal: number, target: MacroTarget | null, weights: Readonly<EquationWeights>): Scaled {
  const total = versionTotals({ lines: [...lines] }).kcal;
  if (!(kcal > 0) || !(total > 0)) return { factors: lines.map(() => 0), solution: null };
  const global = kcal / total;
  const solution = target ? solveRoleScales(roleGroupsOf(lines), kcal, target, weights) : null;
  if (!solution) return { factors: lines.map(() => global), solution: null };
  return { factors: lines.map((l) => ((l.food_snapshot.kcal_100g ?? 0) > 0 ? solution.scales[roleOf(l)] : global)), solution };
}

function sumScaled(lines: readonly RecipeLine[], factors: readonly number[]): Macros {
  return lines.reduce((acc, l, i) => addMacros(acc, scaleMacros(lineMacros(l), factors[i]!)), { ...ZERO_MACROS });
}

/** P et L des lignes par défaut mises à `kcal`, non arrondies : la cible implicite d'un remplacement (§3.4). */
function implicitTarget(lines: readonly RecipeLine[], kcal: number): MacroTarget {
  const t = versionTotals({ lines: [...lines] });
  const k = t.kcal > 0 ? kcal / t.kcal : 0;
  return { prot: t.prot * k, fat: t.fat * k };
}

/**
 * Quantités saisies utilisables pour ces lignes principales (v1.16) : une par ligne, nombres finis ≥ 0.
 * Sinon null : l'entrée est calculée comme sans quantités (liste reçue d'un autre appareil sur une autre version).
 */
export function validQuantities(main: readonly RecipeLine[], q: readonly number[] | undefined): number[] | null {
  if (!q || q.length !== main.length) return null;
  return q.every((x) => Number.isFinite(x) && x >= 0) ? [...q] : null;
}

/**
 * Lignes libres utilisables (v1.21) : indices croissants de lignes, au moins une ligne figée. Sinon (absentes ou
 * invalides) : aucune, toutes les lignes saisies sont figées (entrée v1.16).
 */
export function validFree(count: number, free: readonly number[] | undefined): number[] {
  return free !== undefined && validateFreeLines(free, Array.from({ length: count })) === null ? [...free] : [];
}

/**
 * Lignes principales, partie fixe, cible appliquée et avertissements d'une entrée (§3).
 * Le compteur du jour reste blocs × 100 ; `macros` compte la partie fixe réelle.
 */
export function resolveEntry(v: EntryVersion, e: EntryInput): Portion {
  const cooking = effectiveCooking(v, e);
  const fixed = fixedLines(v, e);
  const fixedMacros = extraMacros([...(cooking?.lines ?? []), ...(v.extras ?? [])]);
  const K = e.blocks * BLOCK_KCAL;
  const kMain = K - fixedMacros.kcal;
  const swaps = validSwaps(v, e.swaps).filter((s) => v.lines.some((l) => l.slot_id === s.slot_id && l.food_id !== s.food_id));
  const main = swaps.length > 0 ? swappedLines(v, swaps) : v.lines;
  const manual = validQuantities(main, e.quantities);
  const warnings: string[] = [];

  let scaled: Scaled;
  let reference: Macros | null = null;
  if (manual) {
    // Quantités saisies : ni mise à la portion, ni cible, ni avertissement (v1.16 §3).
    scaled = { factors: main.map((l, i) => (l.quantity > 0 ? manual[i]! / l.quantity : 0)), solution: null };
  } else if (!(kMain > 0)) {
    scaled = { factors: main.map(() => 0), solution: null };
    warnings.push(`Cuisson et assaisonnement : ${fmtInt(fixedMacros.kcal)} kcal, plus que la portion.`);
  } else if (e.macros) {
    // La cible porte sur l'entrée entière : celle des lignes principales en est déduite (bornée à 0).
    const target = { prot: Math.max(0, e.macros.prot - fixedMacros.prot), fat: Math.max(0, e.macros.fat - fixedMacros.fat) };
    scaled = scaleLines(main, kMain, target, MACRO_MODE_WEIGHTS);
  } else if (swaps.length > 0) {
    const target = implicitTarget(v.lines, kMain);
    scaled = scaleLines(main, kMain, target, SWAP_WEIGHTS);
  } else {
    scaled = scaleLines(main, kMain, null, MACRO_MODE_WEIGHTS);
  }

  const mainMacros = sumScaled(main, scaled.factors);
  if (!manual && swaps.length > 0 && kMain > 0) {
    const def = scaleLines(v.lines, kMain, null, MACRO_MODE_WEIGHTS);
    reference = addMacros(sumScaled(v.lines, def.factors), fixedMacros);
    if (!e.macros) {
      const target = implicitTarget(v.lines, kMain);
      if (Math.abs(mainMacros.prot - target.prot) > MACRO_TOLERANCE_G) {
        const names = [...new Set(swaps.map((s) => s.food_snapshot.name))].join(', ');
        warnings.push(
          `Avec ${names} : P ${fmtInt(mainMacros.prot + fixedMacros.prot)} g au lieu de ${fmtInt(reference.prot)} g.`,
        );
      }
    }
  }

  const free = manual ? new Set(validFree(main.length, e.free)) : new Set<number>();
  const lines: MainLine[] = main.map((l, i) => {
    const pl: MainLine = { ...portionLine(l, scaled.factors[i]!), swapped: l !== v.lines[i], locked: manual !== null && !free.has(i) };
    if (pl.locked) {
      // Quantité saisie : pesée telle quelle, sans arrondi au pas (127 g reste 127 g), comme un aliment seul.
      pl.exact = pl.rounded = { unit: pl.exact.unit, value: Math.round(pl.exact.value * 1e6) / 1e6 };
      pl.rounded_grams = pl.grams;
      pl.delta_kcal = 0;
      pl.strong = false;
    }
    if (l.slot_id) pl.slot_id = l.slot_id;
    if (l.group_id) pl.group_id = l.group_id;
    return pl;
  });
  const macros = addMacros(mainMacros, fixedMacros);
  const gap = manual ? macros.kcal - K : 0;
  return {
    lines,
    fixed,
    macros,
    main_macros: mainMacros,
    fixed_macros: fixedMacros,
    solution: scaled.solution,
    delta_kcal: lines.reduce((s, l) => s + l.delta_kcal, 0) + gap,
    manual: manual !== null,
    manual_gap_kcal: gap,
    warnings,
    swaps,
    cooking,
    reference,
    main: [...main],
    factors: scaled.factors,
  };
}

/**
 * Cible explicite atteinte par l'entrée entière (partie fixe comprise), à MACRO_TOLERANCE_G près. Une cible de L sous
 * la partie fixe est inatteignable même si la solution des lignes principales est exacte.
 */
export function meetsTarget(m: Pick<Macros, 'prot' | 'fat'>, t: MacroTarget): boolean {
  return Math.abs(m.prot - t.prot) <= MACRO_TOLERANCE_G && Math.abs(m.fat - t.fat) <= MACRO_TOLERANCE_G;
}

/** Quantités d'une recette pour N blocs (entrée sans remplacement, cuisson de la version). */
export function portion(v: EntryVersion, blocks: number, macros?: MacroTarget): Portion {
  return resolveEntry(v, macros ? { blocks, macros } : { blocks });
}

/** Quantités pour 1 bloc, lignes principales seules, sans partie fixe (écran Recette). */
export function perBlock(v: Pick<EntryVersion, 'lines'>): PortionLine[] {
  return portion({ lines: v.lines }, 1).lines;
}

/** Rôles réglables (avec des kcal) des lignes principales après remplacement : le mode macros a du sens à partir de deux. */
export function adjustableRoles(v: EntryVersion, e: Pick<EntryInput, 'swaps'> = {}): MacroRole[] {
  const g = roleGroupsOf(swappedLines(v, validSwaps(v, e.swaps)));
  return MACRO_ROLES.filter((r) => g[r].kcal > 0);
}

/** Cible « naturelle » d'une entrée (bouton « Macros ») : P et L de l'entrée résolue, au gramme (§8). */
export function naturalTarget(v: EntryVersion, e: EntryInput): MacroTarget {
  const { macros: _target, ...rest } = e;
  const m = resolveEntry(v, rest).macros;
  return { prot: Math.round(m.prot), fat: Math.round(m.fat) };
}

// ---------- Aliment seul (SPEC v1.15 §2) ----------

/**
 * kcal comptées d'un aliment seul (v1.18.1) : kcal exactes arrondies à 50 kcal, demi vers le haut, 0 possible (moins de
 * 25 kcal). Le total du jour reste un multiple de 50, comparé tel quel à la cible et à la marge de réussite. L'écart avec
 * les kcal exactes est compté dans `delta_kcal` ; les macros restent exactes.
 */
export function foodKcal(line: FoodLine): number {
  return roundHalfUp(lineMacros(line).kcal / (BLOCK_KCAL / 2)) * (BLOCK_KCAL / 2);
}

/**
 * Portion d'un aliment seul : la quantité saisie est celle qu'on pèse (déjà au pas de son unité, foodEntries.ts),
 * sans arrondi de quantité, sans partie fixe. Cuillères en c. à café pour l'affichage et les totaux. `delta_kcal` :
 * kcal exactes moins kcal comptées (arrondi à 50 kcal, v1.18.1).
 */
export function foodPortion(line: FoodLine): Portion {
  const macros = lineMacros(line);
  const pl: MainLine = { ...portionLine(line, 1), swapped: false, locked: false };
  pl.exact = pl.rounded = normalizeSpoons({ unit: line.unit, value: line.quantity });
  pl.rounded_grams = pl.grams;
  pl.delta_kcal = 0;
  pl.strong = false;
  return {
    lines: [pl],
    fixed: [],
    macros,
    main_macros: macros,
    fixed_macros: { ...ZERO_MACROS },
    solution: null,
    delta_kcal: macros.kcal - foodKcal(line),
    manual: false,
    manual_gap_kcal: 0,
    warnings: [],
    swaps: [],
    cooking: null,
    reference: null,
    main: [line],
    factors: [1],
  };
}

/** Portion d'un élément de la journée : recette résolue (§3) ou aliment seul. */
export function itemPortion(i: DayItem): Portion {
  return isFoodItem(i) ? foodPortion(i.food) : resolveEntry(i.version, i.entry);
}

/** kcal comptées pour un élément de la journée : blocs × 100, ou kcal entières de l'aliment. */
export function itemKcal(i: DayItem): number {
  return isFoodItem(i) ? foodKcal(i.food) : i.entry.blocks * BLOCK_KCAL;
}

// ---------- Journée ----------

/**
 * Total d'un aliment sur la journée (SPEC v1.1 §5.4) : somme des quantités arrondies des lignes principales et des
 * quantités saisies de la partie fixe, par famille d'unités, sans conversion entre familles.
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

/** Lignes d'une entrée résolue à compter : principales puis partie fixe. */
export function portionAllLines(p: Pick<Portion, 'lines' | 'fixed'>): PortionLine[] {
  return [...p.lines, ...p.fixed];
}

export function aggregatePortions(portions: readonly Pick<Portion, 'lines' | 'fixed'>[]): AggregatedLine[] {
  type Acc = Omit<AggregatedLine, 'parts'> & { totals: Map<Unit, number> };
  const map = new Map<string, Acc>();
  for (const p of portions) {
    for (const pl of portionAllLines(p)) {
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

export function aggregate(items: readonly DayItem[]): AggregatedLine[] {
  return aggregatePortions(items.map(itemPortion));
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

export function daySummary(items: readonly DayItem[], targetKcal: number): DaySummary {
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
