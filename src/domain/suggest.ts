/**
 * Suggestions pour combler le reste de la journée (SPEC v1.5 §2.2, v1.10 §5 bis).
 *
 * Pour chaque recette, on essaie toutes les portions en demi-blocs qui tiennent dans
 * le reste de kcal, sans dépasser la recette entière, et on garde celle dont l'écart
 * (en kcal) est le plus faible : kcal non comblées, plus les protéines manquantes ou
 * en trop, plus les lipides manquants ou en trop, convertis en kcal. Les glucides n'ont
 * pas de terme : kcal, protéines et lipides tenus, ils le sont aussi.
 */
import { BLOCK_KCAL, versionTotals } from './calc';
import { HALF_BLOCK_KCAL, wholeRecipeBlocks } from './dayInput';
import { resolveEntry, type EntryInput, type EntryVersion } from './entry';
import type { Recipe } from './types';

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

/**
 * Poids d'un gramme de lipides manquant : 9 kcal, ce qu'il aurait apporté (Atwater).
 */
export const MISSING_FAT_WEIGHT = 9;

/**
 * Poids d'un gramme de lipides en trop : le même que manquant. Contrairement aux
 * protéines, la cible de lipides se vise : un gramme de trop apporte 9 kcal qui
 * déséquilibrent la journée autant qu'un gramme manquant.
 */
export const EXCESS_FAT_WEIGHT = 9;

export const MAX_SUGGESTIONS = 3;

const EPS = 1e-9;

export type SuggestInput = {
  /** Recettes avec leur version courante (absente : recette sans version). */
  recipes: {
    recipe: Pick<Recipe, 'id' | 'name' | 'archived' | 'deleted_at'>;
    version?: EntryVersion;
    /** Cuisson de l'entrée qui serait ajoutée (réglage personnel appliqué, v1.14 §2.2) ; absente : celle de la version. */
    entry?: Pick<EntryInput, 'cooking'>;
  }[];
  /** R : kcal restantes (cible − total). */
  remainingKcal: number;
  /** Rp : protéines restantes en g (cible − total), null sans cible de protéines. */
  remainingProt: number | null;
  /** Rl : lipides restants en g (cible − total), null sans cible de lipides. */
  remainingFat: number | null;
  /** Recettes déjà au menu (recipe_id). */
  inMenu: ReadonlySet<string>;
  limit?: number;
};

export type Suggestion = {
  recipe_id: string;
  name: string;
  /** Portion proposée, en blocs (multiple de 0,5). */
  blocks: number;
  /** Protéines apportées par la portion (g), partie fixe comprise. */
  prot: number;
  /** Lipides apportés par la portion (g), partie fixe comprise. */
  fat: number;
  /** Écart restant, en kcal : plus il est faible, meilleure est la suggestion. */
  score: number;
  in_menu: boolean;
};

export function suggestionScore(
  remainingKcal: number,
  remainingProt: number | null,
  blocks: number,
  prot: number,
  remainingFat: number | null = null,
  fat = 0,
): number {
  let score = remainingKcal - blocks * BLOCK_KCAL;
  if (remainingProt !== null) {
    score += MISSING_PROT_WEIGHT * Math.max(0, remainingProt - prot) + EXCESS_PROT_WEIGHT * Math.max(0, prot - remainingProt);
  }
  if (remainingFat !== null) {
    score += MISSING_FAT_WEIGHT * Math.max(0, remainingFat - fat) + EXCESS_FAT_WEIGHT * Math.max(0, fat - remainingFat);
  }
  return score;
}

function compare(a: Suggestion, b: Suggestion): number {
  if (Math.abs(a.score - b.score) > EPS) return a.score - b.score;
  if (a.in_menu !== b.in_menu) return a.in_menu ? -1 : 1;
  return a.name.localeCompare(b.name, 'fr');
}

export function suggest(input: SuggestInput): Suggestion[] {
  const { remainingKcal: R, remainingProt: Rp, remainingFat: Rl, inMenu } = input;
  const fitHalves = Math.floor(R / HALF_BLOCK_KCAL + EPS);
  if (fitHalves < 1) return [];
  const out: Suggestion[] = [];
  for (const { recipe, version, entry } of input.recipes) {
    if (!version || recipe.archived || recipe.deleted_at) continue;
    if (!(versionTotals(version).kcal > 0)) continue;
    const cooking = entry?.cooking === undefined ? {} : { cooking: entry.cooking };
    // Plafond : la recette entière (partie fixe d'une portion comprise, v1.14 §8). Sinon, le score décroissant
    // avec b (moins de 0,5 g de protéines par kcal), chaque suggestion comblerait tout le reste d'un seul plat.
    const maxHalves = Math.min(fitHalves, wholeRecipeBlocks(version, cooking) * 2);
    let best: Suggestion | undefined;
    for (let h = 1; h <= maxHalves; h++) {
      const blocks = h / 2;
      // Entrée résolue : lignes principales + partie fixe d'une portion (v1.14 §8).
      const m = resolveEntry(version, { blocks, ...cooking }).macros;
      const prot = m.prot;
      const fat = m.fat;
      const score = suggestionScore(R, Rp, blocks, prot, Rl, fat);
      // Candidats en b croissant : à égalité, le premier (plus petit b) est gardé.
      if (!best || score < best.score - EPS) {
        best = { recipe_id: recipe.id, name: recipe.name, blocks, prot, fat, score, in_menu: inMenu.has(recipe.id) };
      }
    }
    if (best) out.push(best);
  }
  return out.sort(compare).slice(0, input.limit ?? MAX_SUGGESTIONS);
}
