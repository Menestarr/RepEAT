/**
 * Vérification d'une recette extraite d'un reel (SPEC v1.17 §5.3) : aliments proposés pour chaque ingrédient, quantité
 * dans l'unité de la ligne, brouillon de l'écran Recette. Tout est pur ici, sauf la recherche dans la table Ciqual.
 */
import type { CiqualFood } from '../ciqual/format';
import { searchCiqual } from '../ciqual/load';
import { buildNamedIndex, search, type SearchIndex } from '../ciqual/search';
import { searchGeneric, type GenericFood } from '../generic/foods';
import type { Category, DraftExtraLine, DraftLine, Food, RecipeDraft, Unit } from '../domain/types';
import { defaultUnit, hasUnitWeight, unitStepOf } from '../domain/units';
import type { ReelKind, ReelLine } from '../../supabase/functions/reel-recipe/reel';

/** Aliment proposé pour un ingrédient : du catalogue, générique ou Ciqual (copié dans le catalogue à la création). */
export type Candidate =
  | {
      key: string;
      origin: 'mine';
      label: string;
      kcal: number | null;
      food: Food;
    }
  | {
      key: string;
      origin: 'generic';
      label: string;
      kcal: number;
      generic: GenericFood;
    }
  | {
      key: string;
      origin: 'ciqual';
      label: string;
      kcal: number | null;
      ciqual: CiqualFood;
    };

export const MAX_CANDIDATES = 8;
const PER_SOURCE = 4;

export const mine = (f: Food): Candidate => ({
  key: `mine:${f.id}`,
  origin: 'mine',
  label: f.name,
  kcal: f.kcal_100g,
  food: f,
});
export const fromGenericFood = (g: GenericFood): Candidate => ({
  key: `generic:${g.code}`,
  origin: 'generic',
  label: g.name,
  kcal: g.kcal,
  generic: g,
});
export const fromCiqualFood = (c: CiqualFood): Candidate => ({
  key: `ciqual:${c.code}`,
  origin: 'ciqual',
  label: c.name,
  kcal: c.kcal,
  ciqual: c,
});

const STATE_WORD = { raw: 'cru', cooked: 'cuit' } as const;

/** Requêtes essayées, de la plus précise à la plus large : mots de recherche, nom et état, nom seul. */
export function searchQueries(line: Pick<ReelLine, 'query' | 'name' | 'state'>): string[] {
  const out = [line.query];
  if (line.state !== 'na') out.push(`${line.name} ${STATE_WORD[line.state]}`);
  out.push(line.name);
  const seen = new Set<string>();
  return out.map((q) => q.trim()).filter((q) => q && !seen.has(q.toLowerCase()) && seen.add(q.toLowerCase()));
}

/**
 * Fusion des résultats par requête, dans l'ordre des requêtes puis des sources (catalogue, génériques, Ciqual) ;
 * doublons retirés, aliments génériques ou Ciqual déjà copiés dans le catalogue écartés (le catalogue les propose).
 */
export function mergeCandidates(perQuery: Candidate[][], foods: readonly Food[], limit = MAX_CANDIDATES): Candidate[] {
  const ciqualCodes = new Set(foods.map((f) => f.ciqual_code).filter(Boolean));
  const genericCodes = new Set(foods.map((f) => f.generic_code).filter(Boolean));
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const c of perQuery.flat()) {
    if (seen.has(c.key)) continue;
    if (c.origin === 'ciqual' && ciqualCodes.has(c.ciqual.code)) continue;
    if (c.origin === 'generic' && genericCodes.has(c.generic.code)) continue;
    seen.add(c.key);
    out.push(c);
    if (out.length >= limit) break;
  }
  return out;
}

/** Index du catalogue (aliments non archivés ni supprimés), construit une fois pour tous les ingrédients. */
export function catalogueIndex(foods: readonly Food[]): SearchIndex<Food> {
  return buildNamedIndex(
    foods.filter((f) => !f.archived && !f.deleted_at),
    (f) => f.name,
  );
}

/** Aliments proposés pour un ingrédient. Table Ciqual indisponible : catalogue et génériques seulement. */
export async function findCandidates(line: ReelLine, foods: readonly Food[], index: SearchIndex<Food>): Promise<Candidate[]> {
  const groups: Candidate[][] = [];
  for (const q of searchQueries(line)) {
    let ciqual: CiqualFood[];
    try {
      ciqual = await searchCiqual(q, PER_SOURCE);
    } catch {
      ciqual = [];
    }
    groups.push([
      ...search(index, q, PER_SOURCE).map(mine),
      ...searchGeneric(q, PER_SOURCE).map(fromGenericFood),
      ...ciqual.map(fromCiqualFood),
    ]);
  }
  return mergeCandidates(groups, foods);
}

// ---------- Quantités ----------

export type ResolvedQuantity = {
  /** Texte du champ quantité de l'écran Recette (virgule décimale) ; vide : à saisir. */
  quantity: string;
  unit: Unit;
  /** Valeur estimée (rien d'écrit dans la publication, ou conversion approximative) : à vérifier. */
  estimated: boolean;
};

/** Arrondi lisible : grammes et millilitres à l'unité (au dixième sous 10), cuillères au quart, pièces au pas de l'aliment. */
export function roundQuantity(value: number, unit: Unit, food: Pick<Food, 'unit_step'>): number {
  if (unit === 'g' || unit === 'ml') return value >= 10 ? Math.round(value) : Math.max(0.1, Math.round(value * 10) / 10);
  if (unit === 'u') {
    const step = unitStepOf(food);
    return Math.max(step, Math.round(value / step) * step);
  }
  return Math.max(0.25, Math.round(value * 4) / 4);
}

export function qtyText(n: number): string {
  return String(n).replace('.', ',');
}

/**
 * Quantité d'un ingrédient dans l'unité de sa ligne. Ligne principale : quantité de toute la recette (la recette fixe
 * des proportions, l'app calcule les grammes de chaque portion). Cuisson et assaisonnement : quantité par portion
 * (v1.14), donc divisée par le nombre de portions. En pièces sans poids unitaire connu : grammes estimés.
 */
export function quantityFor(
  line: Pick<ReelLine, 'quantity' | 'unit' | 'grams' | 'source'>,
  kind: ReelKind,
  food: Pick<Food, 'name' | 'unit_weight_g' | 'unit_step'>,
  servings: number | null,
): ResolvedQuantity {
  const divisor = kind === 'extra' && servings !== null && servings > 1 ? servings : 1;
  const stated = line.quantity !== null && line.unit !== null && !(line.unit === 'u' && !hasUnitWeight(food));
  if (stated) {
    const unit = line.unit!;
    return {
      quantity: qtyText(roundQuantity(line.quantity! / divisor, unit, food)),
      unit,
      estimated: line.source === 'estimate',
    };
  }
  if (line.grams !== null)
    return {
      quantity: qtyText(roundQuantity(line.grams / divisor, 'g', food)),
      unit: 'g',
      estimated: true,
    };
  return { quantity: '', unit: defaultUnit(food), estimated: true };
}

// ---------- Brouillon ----------

export type ReviewedLine = {
  food: Food;
  kind: ReelKind;
  quantity: ResolvedQuantity;
  text: string;
};

export type DraftBuild = {
  draft: RecipeDraft;
  /** Ingrédients fusionnés avec une ligne précédente du même aliment (même unité : quantités additionnées). */
  merged: string[];
  /** Ingrédients écartés : même aliment qu'une ligne précédente, dans une autre unité. */
  dropped: string[];
};

/**
 * Brouillon de nouvelle recette (SPEC v1.1 §6) prêt pour l'écran Recette : lignes principales, assaisonnement par
 * portion, aucune cuisson (choisie ensuite dans l'écran Recette). Un aliment n'apparaît qu'une fois par partie.
 */
export function buildDraft(input: {
  id: string;
  now: string;
  title: string;
  category: Category;
  lines: readonly ReviewedLine[];
  /** Lien de la publication, gardé comme lien de la préparation (v1.17.1). */
  sourceUrl?: string;
}): DraftBuild {
  const main: DraftLine[] = [];
  const extras: DraftExtraLine[] = [];
  const merged: string[] = [];
  const dropped: string[] = [];
  for (const l of input.lines) {
    const target: { food_id: string; quantity: string; unit: Unit }[] = l.kind === 'main' ? main : extras;
    const prev = target.find((x) => x.food_id === l.food.id);
    if (!prev) {
      target.push({
        food_id: l.food.id,
        quantity: l.quantity.quantity,
        unit: l.quantity.unit,
      });
      continue;
    }
    const a = Number(prev.quantity.replace(',', '.'));
    const b = Number(l.quantity.quantity.replace(',', '.'));
    if (prev.unit === l.quantity.unit && prev.quantity !== '' && l.quantity.quantity !== '' && Number.isFinite(a) && Number.isFinite(b)) {
      prev.quantity = qtyText(Math.round((a + b) * 100) / 100);
      merged.push(l.text);
    } else {
      dropped.push(l.text);
    }
  }
  return {
    draft: {
      id: input.id,
      name: input.title.trim(),
      category: input.category,
      lines: main,
      cooking_mode_id: null,
      extras,
      ...(input.sourceUrl ? { source_url: input.sourceUrl } : {}),
      created_at: input.now,
      updated_at: input.now,
    },
    merged,
    dropped,
  };
}
