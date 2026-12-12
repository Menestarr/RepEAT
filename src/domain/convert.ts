/**
 * Conversion des recettes existantes (SPEC v1.14 §7) : candidats proposés, jamais appliqués automatiquement. Pur.
 */
import { lineGrams, versionTotals } from './calc';
import { MAIN_SHARE } from './cycleMatch';
import { recipeEntries } from './foodEntries';
import { latestByDate } from './progress';
import { roundAmount } from './rounding';
import type { CookingMode, Day, RecipeLine, RecipeVersion, Unit } from './types';
import { isOilName, TSP_PER_TBSP } from './units';

/** Portion type sans historique : 500 kcal. */
export const DEFAULT_PORTION_KCAL = 500;
/** Journées validées lues pour la portion type. */
export const PORTION_DAYS = 30;

/**
 * Portion type d'une recette : médiane des kcal de ses entrées sur les 30 dernières journées validées, sinon 500 kcal.
 * `recipeOf` : recette d'une version (undefined si inconnue).
 */
export function typicalPortionKcal(recipeId: string, days: readonly Day[], recipeOf: (versionId: string) => string | undefined): number {
  const validated = [...latestByDate([...days]).values()]
    .filter((d) => d.status === 'validated')
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, PORTION_DAYS);
  const kcals = validated
    .flatMap((d) => recipeEntries(d.entries))
    .filter((e) => recipeOf(e.recipe_version_id) === recipeId)
    .map((e) => e.blocks * 100)
    .sort((a, b) => a - b);
  if (kcals.length === 0) return DEFAULT_PORTION_KCAL;
  const mid = Math.floor(kcals.length / 2);
  return kcals.length % 2 === 1 ? kcals[mid]! : (kcals[mid - 1]! + kcals[mid]!) / 2;
}

export type Candidate = {
  /** Indice de la ligne dans la version. */
  index: number;
  line: RecipeLine;
  kind: 'cooking' | 'extra';
  /** Quantité proposée par portion, arrondie au pas de l'unité. */
  quantity: number;
  unit: Unit;
  /** Cuisson : mode existant dont une ligne est le même aliment ; null : préréglage Poêle à créer avec cet aliment. */
  mode?: Pick<CookingMode, 'id' | 'name'> | null;
};

export type Conversion = {
  candidates: Candidate[];
  /** Recette faite seulement d'huile (v1.1, « Huile d'olive ») : les modes de cuisson la remplacent, l'archiver. */
  oilOnly: boolean;
  /** Portion type utilisée pour les quantités proposées. */
  portionKcal: number;
};

/** Quantité de la ligne mise à l'échelle de la portion type, arrondie (cuillères en c. à soupe si possible). */
function perPortion(line: RecipeLine, factor: number): { quantity: number; unit: Unit } {
  const r = roundAmount({ unit: line.unit, value: line.quantity * factor }, line.food_snapshot);
  if (r.unit === 'cac' && line.unit === 'cas' && Number.isInteger(r.value / TSP_PER_TBSP)) {
    return { quantity: r.value / TSP_PER_TBSP, unit: 'cas' };
  }
  return { quantity: r.value, unit: r.unit };
}

/**
 * Candidats de conversion de la version courante (§7) :
 * - ligne d'huile : en cuisson (assaisonnement si la recette a déjà une cuisson, ou pour une deuxième huile) ;
 * - ligne sous MAIN_SHARE de la masse, hors huile : en assaisonnement.
 * Les lignes interchangeables ne sont jamais proposées.
 */
export function conversionCandidates(v: Pick<RecipeVersion, 'lines' | 'cooking'>, modes: readonly CookingMode[], portionKcal: number): Conversion {
  const lines = v.lines;
  const oilOnly = lines.length > 0 && lines.every((l) => isOilName(l.food_snapshot.name));
  if (oilOnly) return { candidates: [], oilOnly, portionKcal };
  const total = versionTotals(v).kcal;
  const mass = lines.reduce((t, l) => t + lineGrams(l), 0);
  if (!(total > 0) || !(mass > 0)) return { candidates: [], oilOnly, portionKcal };
  const factor = portionKcal / total;
  const live = modes.filter((m) => !m.archived && !m.deleted_at);
  let cookingTaken = !!v.cooking;
  const candidates: Candidate[] = [];
  lines.forEach((line, index) => {
    if (line.group_id) return;
    const oil = isOilName(line.food_snapshot.name);
    if (!oil && lineGrams(line) / mass >= MAIN_SHARE) return;
    const q = perPortion(line, factor);
    if (oil && !cookingTaken) {
      cookingTaken = true;
      const m = live.find((x) => x.lines.some((l) => l.food_id === line.food_id));
      candidates.push({ index, line, kind: 'cooking', ...q, mode: m ? { id: m.id, name: m.name } : null });
    } else {
      candidates.push({ index, line, kind: 'extra', ...q });
    }
  });
  return { candidates, oilOnly, portionKcal };
}
