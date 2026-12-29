/**
 * Contrôle des valeurs nutritionnelles pour 100 g ou 100 ml (SPEC v1.26 §3). Même règle que la fonction SQL
 * `macro_issue` (migration 18) : à modifier ensemble, les mêmes cas sont testés des deux côtés.
 */
export type MacroIssue = 'incomplete' | 'impossible' | 'energy';

export type MacroValues = { kcal: number | null; prot: number | null; carb: number | null; fat: number | null };

/** kcal attendues d'après les macros (4P + 4G + 9L) : fibres, polyols et alcool ne sont pas comptés. */
export function atwaterKcal(v: { prot: number; carb: number; fat: number }): number {
  return 4 * v.prot + 4 * v.carb + 9 * v.fat;
}

/** `energy` est un signal, pas une preuve : une étiquette juste peut s'écarter (fibres, polyols, alcool). */
export function macroIssue({ kcal, prot, carb, fat }: MacroValues, per: '100g' | '100ml' = '100g'): MacroIssue | null {
  if (kcal === null || prot === null || carb === null || fat === null) return 'incomplete';
  if (per === '100g' && prot + carb + fat > 105) return 'impossible';
  const expected = atwaterKcal({ prot, carb, fat });
  return Math.abs(kcal - expected) > Math.max(25, 0.2 * Math.max(kcal, expected)) ? 'energy' : null;
}
