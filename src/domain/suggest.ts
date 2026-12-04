/**
 * Suggestions pour combler le reste de la journée (SPEC v1.5 §2.2).
 *
 * Pour chaque recette, on essaie toutes les portions en demi-blocs qui tiennent dans
 * le reste de kcal, sans dépasser la recette entière, et on garde celle dont l'écart
 * (en kcal) est le plus faible : kcal non comblées, plus les protéines manquantes ou
 * en trop, converties en kcal.
 */
import { BLOCK_KCAL, versionTotals } from './calc';
import { HALF_BLOCK_KCAL, wholeRecipeBlocks } from './dayInput';
import type { Recipe, RecipeVersion } from './types';

/**
 * Poids d'un gramme de protéines manquant : 4 kcal, ce qu'il aurait apporté (Atwater).
 * Un gramme manquant compte autant que les kcal laissées vides.
 */
export const MISSING_PROT_WEIGHT = 4;

/**
 * Poids d'un gramme de protéines en trop : moitié moins qu'un gramme manquant. Dépasser
 * la cible de protéines est moins grave que la manquer, mais un plat très protéiné
 * reste classé derrière un plat qui la tient.
 */
export const EXCESS_PROT_WEIGHT = 2;

export const MAX_SUGGESTIONS = 3;

const EPS = 1e-9;

export type SuggestInput = {
  /** Recettes avec leur version courante (absente : recette sans version). */
  recipes: { recipe: Pick<Recipe, 'id' | 'name' | 'archived' | 'deleted_at'>; version?: Pick<RecipeVersion, 'lines'> }[];
  /** R : kcal restantes (cible − total). */
  remainingKcal: number;
  /** Rp : protéines restantes en g (cible − total), null sans cible de protéines. */
  remainingProt: number | null;
  /** Recettes déjà au menu (recipe_id). */
  inMenu: ReadonlySet<string>;
  limit?: number;
};

export type Suggestion = {
  recipe_id: string;
  name: string;
  /** Portion proposée, en blocs (multiple de 0,5). */
  blocks: number;
  /** Protéines apportées par la portion (g), aux proportions de la recette. */
  prot: number;
  /** Écart restant, en kcal : plus il est faible, meilleure est la suggestion. */
  score: number;
  in_menu: boolean;
};

export function suggestionScore(remainingKcal: number, remainingProt: number | null, blocks: number, prot: number): number {
  const left = remainingKcal - blocks * BLOCK_KCAL;
  if (remainingProt === null) return left;
  const missing = Math.max(0, remainingProt - prot);
  const excess = Math.max(0, prot - remainingProt);
  return left + MISSING_PROT_WEIGHT * missing + EXCESS_PROT_WEIGHT * excess;
}

function compare(a: Suggestion, b: Suggestion): number {
  if (Math.abs(a.score - b.score) > EPS) return a.score - b.score;
  if (a.in_menu !== b.in_menu) return a.in_menu ? -1 : 1;
  return a.name.localeCompare(b.name, 'fr');
}

export function suggest(input: SuggestInput): Suggestion[] {
  const { remainingKcal: R, remainingProt: Rp, inMenu } = input;
  const fitHalves = Math.floor(R / HALF_BLOCK_KCAL + EPS);
  if (fitHalves < 1) return [];
  const out: Suggestion[] = [];
  for (const { recipe, version } of input.recipes) {
    if (!version || recipe.archived || recipe.deleted_at) continue;
    const totals = versionTotals(version);
    if (!(totals.kcal > 0)) continue;
    // p(b) = b × 100 × P_kcal_ratio / 4, avec P_kcal_ratio = 4 × prot / kcal.
    const protPerKcal = totals.prot / totals.kcal;
    // Plafond : la recette entière. Sinon, le score décroissant avec b (moins de 0,5 g de
    // protéines par kcal), chaque suggestion comblerait tout le reste d'un seul plat.
    const maxHalves = Math.min(fitHalves, wholeRecipeBlocks(version) * 2);
    let best: Suggestion | undefined;
    for (let h = 1; h <= maxHalves; h++) {
      const blocks = h / 2;
      const prot = blocks * BLOCK_KCAL * protPerKcal;
      const score = suggestionScore(R, Rp, blocks, prot);
      // Candidats en b croissant : à égalité, le premier (plus petit b) est gardé.
      if (!best || score < best.score - EPS) {
        best = { recipe_id: recipe.id, name: recipe.name, blocks, prot, score, in_menu: inMenu.has(recipe.id) };
      }
    }
    if (best) out.push(best);
  }
  return out.sort(compare).slice(0, input.limit ?? MAX_SUGGESTIONS);
}
