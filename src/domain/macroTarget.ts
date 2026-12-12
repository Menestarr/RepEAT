/**
 * Mode macros (SPEC v1.2 §7).
 *
 * Chaque ingrédient d'une recette a un rôle (protéines, glucides, lipides). Pour une
 * recette du jour, on fixe les kcal (blocs) et les grammes de protéines et de lipides ;
 * les glucides sont déduits. On cherche un facteur par rôle (s_P, s_G, s_L ≥ 0),
 * appliqué aux quantités de la recette telles que saisies, tel que :
 *
 *   Σ s_r · kcal_r = kcal cible     (contrainte prioritaire, toujours tenue)
 *   Σ s_r · prot_r = P cible
 *   Σ s_r · lip_r  = L cible
 *
 * Le calcul utilise les macros réelles de chaque groupe : le saumon (rôle P) apporte
 * aussi des lipides, le riz (rôle G) des protéines. Si la cible est inatteignable
 * (ex. plus de protéines que les kcal ne le permettent), on prend la solution ≥ 0 la
 * plus proche (moindres carrés, écarts mesurés en kcal), puis on recale les kcal.
 */
import type { Macros } from './calc';
import type { FoodSnapshot, MacroRole, MacroTarget, RecipeLine } from './types';
import { MACRO_ROLES } from './types';

/** kcal par gramme (Atwater), pour comparer les écarts de P et de L à ceux des kcal. */
export const KCAL_PER_G: Readonly<Record<'prot' | 'carb' | 'fat', number>> = { prot: 4, carb: 4, fat: 9 };

/**
 * Pondération de chaque équation du solveur, écarts mesurés en kcal (P × 4, L × 9). Plus le poids est grand,
 * plus l'équation est prioritaire.
 */
export type EquationWeights = { kcal: number; prot: number; fat: number };

/** Mode macros (v1.2 §7.3) : les kcal priment, P et L à égalité. */
export const MACRO_MODE_WEIGHTS: Readonly<EquationWeights> = Object.freeze({ kcal: 100, prot: 1, fat: 1 });

/** Remplacement (v1.14 §3.4) : kcal exactes, puis P tenues, puis L au plus près ; les glucides complètent. */
export const SWAP_WEIGHTS: Readonly<EquationWeights> = Object.freeze({ kcal: 100, prot: 100, fat: 1 });

/** Écart toléré (g) pour considérer une cible atteinte. */
export const MACRO_TOLERANCE_G = 0.5;

export const ROLE_LABELS: Readonly<Record<MacroRole, string>> = { prot: 'Protéines', carb: 'Glucides', fat: 'Lipides' };
export const ROLE_SHORT: Readonly<Record<MacroRole, string>> = { prot: 'P', carb: 'G', fat: 'L' };

/**
 * Rôle automatique : la macro qui apporte le plus de kcal dans l'aliment.
 * À égalité : protéines, puis lipides, puis glucides. Aliment sans macros : glucides.
 */
export function autoRole(s: Pick<FoodSnapshot, 'prot_100g' | 'carb_100g' | 'fat_100g'>): MacroRole {
  const kcal = {
    prot: (s.prot_100g ?? 0) * KCAL_PER_G.prot,
    fat: (s.fat_100g ?? 0) * KCAL_PER_G.fat,
    carb: (s.carb_100g ?? 0) * KCAL_PER_G.carb,
  };
  let best: MacroRole = 'carb';
  let max = 0;
  for (const r of ['prot', 'fat', 'carb'] as const) {
    if (kcal[r] > max) {
      max = kcal[r];
      best = r;
    }
  }
  return best;
}

export function roleOf(line: Pick<RecipeLine, 'role' | 'food_snapshot'>): MacroRole {
  return line.role ?? autoRole(line.food_snapshot);
}

export type RoleScales = Record<MacroRole, number>;

export type MacroSolution = {
  /** Facteur par rôle, appliqué aux quantités saisies de la recette. */
  scales: RoleScales;
  /** Macros obtenues (kcal = cible). */
  achieved: Macros;
  /** P et L atteints à MACRO_TOLERANCE_G près. */
  exact: boolean;
};

/** Résout A x = b (n ≤ 3) par élimination de Gauss avec pivot partiel ; null si singulier. */
function solveLinear(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  const scale = Math.max(1, ...m.flat().map(Math.abs));
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[p]![c]!)) p = r;
    if (Math.abs(m[p]![c]!) < 1e-12 * scale) return null;
    [m[c], m[p]] = [m[p]!, m[c]!];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r]![c]! / m[c]![c]!;
      for (let k = c; k <= n; k++) m[r]![k]! -= f * m[c]![k]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}

function subsets<T>(xs: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let mask = 1; mask < 1 << xs.length; mask++) out.push(xs.filter((_, i) => mask & (1 << i)));
  return out;
}

/**
 * Facteurs par rôle pour atteindre la cible. `groups` : macros de chaque rôle dans la
 * recette telle que saisie (facteur 1). Les rôles sans kcal ne sont pas réglables.
 * `weights` : priorité de chaque équation (mode macros par défaut, remplacement : SWAP_WEIGHTS).
 * null si aucun rôle n'a de kcal (recette vide).
 */
export function solveRoleScales(
  groups: Record<MacroRole, Macros>,
  kcal: number,
  target: MacroTarget,
  weights: Readonly<EquationWeights> = MACRO_MODE_WEIGHTS,
): MacroSolution | null {
  const roles = MACRO_ROLES.filter((r) => groups[r].kcal > 0);
  if (roles.length === 0) return null;
  const w = [weights.kcal, weights.prot * KCAL_PER_G.prot, weights.fat * KCAL_PER_G.fat];
  const rowOf = (g: Macros) => [g.kcal * w[0]!, g.prot * w[1]!, g.fat * w[2]!];
  const b = [kcal * w[0]!, target.prot * w[1]!, target.fat * w[2]!];

  let best: { s: Map<MacroRole, number>; err: number } | null = null;
  for (const set of subsets(roles)) {
    // Moindres carrés sur les rôles du sous-ensemble (les autres à 0) : équations normales.
    const cols = set.map((r) => rowOf(groups[r]));
    const ata = cols.map((ci) => cols.map((cj) => ci.reduce((acc, v, k) => acc + v * cj[k]!, 0)));
    const atb = cols.map((ci) => ci.reduce((acc, v, k) => acc + v * b[k]!, 0));
    const x = solveLinear(ata, atb);
    if (!x || x.some((v) => !Number.isFinite(v) || v < -1e-9)) continue;
    const fit = [0, 1, 2].map((k) => cols.reduce((acc, c, i) => acc + c[k]! * x[i]!, 0));
    const err = fit.reduce((acc, v, k) => acc + (v - b[k]!) ** 2, 0);
    if (!best || err < best.err - 1e-9) best = { s: new Map(set.map((r, i) => [r, Math.max(0, x[i]!)])), err };
  }
  if (!best) return null;

  const scales: RoleScales = { prot: best.s.get('prot') ?? 0, carb: best.s.get('carb') ?? 0, fat: best.s.get('fat') ?? 0 };
  // Recalage : les kcal de l'entrée (blocs) sont tenues exactement.
  const got = MACRO_ROLES.reduce((acc, r) => acc + scales[r] * groups[r].kcal, 0);
  if (got > 0) for (const r of MACRO_ROLES) scales[r] *= kcal / got;

  const achieved = MACRO_ROLES.reduce(
    (acc, r) => ({
      kcal: acc.kcal + scales[r] * groups[r].kcal,
      prot: acc.prot + scales[r] * groups[r].prot,
      carb: acc.carb + scales[r] * groups[r].carb,
      fat: acc.fat + scales[r] * groups[r].fat,
    }),
    { kcal: 0, prot: 0, carb: 0, fat: 0 },
  );
  const exact = Math.abs(achieved.prot - target.prot) <= MACRO_TOLERANCE_G && Math.abs(achieved.fat - target.fat) <= MACRO_TOLERANCE_G;
  return { scales, achieved, exact };
}

/** Saisie d'un nombre de grammes (P ou L) : entier ≥ 0, ou null si invalide. */
export function parseGrams(n: number | null): number | null {
  if (n === null || !Number.isFinite(n) || n < 0) return null;
  return Math.round(n);
}

export function validateMacroTarget(t: MacroTarget): string | null {
  for (const v of [t.prot, t.fat]) {
    if (!Number.isFinite(v) || v < 0) return 'Les cibles de macros doivent être des grammes positifs ou nuls.';
  }
  return null;
}

/**
 * Cible de glucides (g), jamais saisie (SPEC v1.10 §5 bis) : ce qui reste des kcal une fois
 * protéines et lipides servis, arrondi au gramme. Sans cible de protéines ou de lipides :
 * undefined. Jamais négative (une phase reçue qui dépasse ses kcal donne 0).
 */
export function carbTarget(kcal: number, prot?: number, fat?: number): number | undefined {
  if (prot === undefined || fat === undefined) return undefined;
  return Math.max(0, Math.round((kcal - KCAL_PER_G.prot * prot - KCAL_PER_G.fat * fat) / KCAL_PER_G.carb));
}

/** Les protéines et les lipides saisis ne peuvent pas apporter plus de kcal que la cible. */
export function validateMacroSplit(kcal: number, prot?: number, fat?: number): string | null {
  return KCAL_PER_G.prot * (prot ?? 0) + KCAL_PER_G.fat * (fat ?? 0) > kcal ? 'Protéines et lipides dépassent la cible de kcal.' : null;
}
