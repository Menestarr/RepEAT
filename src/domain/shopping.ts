/**
 * Liste de courses et feuille du foyer (SPEC v1.11 §2 et §4). Pur : les journées, les versions et les personnes sont
 * fournies par l'appelant (journées de l'appareil, et journées partagées du foyer lues en ligne).
 */
import { formatParts } from './amountFormat';
import { BLOCK_KCAL } from './calc';
import { aggregate, aggregatePortions, resolveEntry, type AggregatedLine, type DayItem, type Portion } from './entry';
import { addDays } from './dates';
import { groupByMeal } from './meals';
import { latestByDate } from './progress';
import type { Day, DayEntry, MacroTarget, Meal, RecipeVersion } from './types';

/** Période de la liste de courses : 31 jours au plus (même borne que le serveur, RPE15). */
export const MAX_SHOPPING_DAYS = 31;

/** Une personne et ses journées. `id` : identifiant de compte (ou « moi » en local). */
export type PersonDays = { id: string; name: string; days: Day[] };

export type ShoppingLine = AggregatedLine & {
  /** Nombre de journées (toutes personnes confondues) où l'aliment apparaît. */
  days: number;
};

export type ShoppingList = {
  lines: ShoppingLine[];
  /** Journées en brouillon comptées, par personne (ordre d'entrée). */
  counted: { id: string; name: string; days: number }[];
  /** Journées validées de la période, non comptées (déjà mangées). */
  validatedSkipped: number;
  /** Entrées dont la version de recette est introuvable, non comptées. */
  missing: number;
};

/** Nombre de jours de la période, bornes comprises ; 0 si `to` précède `from`. */
export function periodLength(from: string, to: string): number {
  if (to < from) return 0;
  let n = 1;
  for (let d = from; d < to && n <= MAX_SHOPPING_DAYS + 1; d = addDays(d, 1)) n++;
  return n;
}

/** Message d'erreur d'une période, ou null. */
export function validatePeriod(from: string, to: string): string | null {
  if (to < from) return 'La fin de la période précède son début.';
  if (periodLength(from, to) > MAX_SHOPPING_DAYS) return `Période de ${MAX_SHOPPING_DAYS} jours au plus.`;
  return null;
}

/** Journées retenues d'une personne : une par date (la plus récente), non supprimées, dans la période. */
function daysInPeriod(days: Day[], from: string, to: string): Day[] {
  return [...latestByDate(days).values()].filter((d) => d.date >= from && d.date <= to).sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * Liste de courses : somme des quantités arrondies (ce qui sera pesé) des journées en brouillon de la période,
 * pour toutes les personnes données. Les journées validées sont déjà mangées : non comptées.
 */
export function shoppingList(people: PersonDays[], versions: ReadonlyMap<string, RecipeVersion>, from: string, to: string): ShoppingList {
  const items: DayItem[] = [];
  const foodDays = new Map<string, number>();
  const counted: ShoppingList['counted'] = [];
  let validatedSkipped = 0;
  let missing = 0;
  for (const p of people) {
    let n = 0;
    for (const d of daysInPeriod(p.days, from, to)) {
      if (d.status === 'validated') {
        validatedSkipped++;
        continue;
      }
      n++;
      const foods = new Set<string>();
      for (const e of d.entries) {
        const v = versions.get(e.recipe_version_id);
        if (!v) {
          missing++;
          continue;
        }
        const item = { version: v, entry: e };
        items.push(item);
        for (const l of resolvedLines(item)) foods.add(l.food_id);
      }
      for (const f of foods) foodDays.set(f, (foodDays.get(f) ?? 0) + 1);
    }
    counted.push({ id: p.id, name: p.name, days: n });
  }
  const lines = aggregate(items).map((a) => ({ ...a, days: foodDays.get(a.food_id) ?? 0 }));
  return { lines, counted, validatedSkipped, missing };
}

/** Aliments d'une entrée : lignes principales après remplacement et partie fixe. */
function resolvedLines({ version, entry }: DayItem): { food_id: string }[] {
  const p = resolveEntry(version, entry);
  return [...p.lines, ...p.fixed];
}

/** Texte brut de la liste, pour le partage (« - Riz : 1 200 g »). Articles cochés omis. */
export function shoppingText(lines: readonly AggregatedLine[], checked: ReadonlySet<string>): string {
  return lines
    .filter((l) => !checked.has(l.food_id))
    .map((l) => `- ${l.name} : ${formatParts(l.parts, l.snapshot)}`)
    .join('\n');
}

// ---------- Feuille du foyer (§4) ----------

export type SharePart = {
  personId: string;
  personName: string;
  blocks: number;
  macros?: MacroTarget;
  version: RecipeVersion;
  /** Entrée de la personne : remplacements et cuisson compris (v1.14). */
  entry: DayEntry;
  portion: Portion;
};

export type SharedRecipe = {
  /** Clé stable : moment et recette. */
  key: string;
  recipe_id: string;
  meal?: Meal;
  parts: SharePart[];
  /** Quantités à cuisiner pour tous : somme des quantités arrondies de chaque part. */
  total: AggregatedLine[];
  kcal: number;
};

export type SharedSheet = {
  groups: { meal: Meal | undefined; label: string; emoji: string; recipes: SharedRecipe[] }[];
  /** Total par aliment, toutes personnes et recettes confondues. */
  total: AggregatedLine[];
  /** Entrées dont la version de recette est introuvable, non comptées. */
  missing: number;
};

export type PersonEntries = { id: string; name: string; entries: DayEntry[] };

/**
 * Feuille du foyer pour une date : chaque recette (au même moment) une fois, avec la part de chaque personne,
 * calculée avec sa propre version et sa propre cible de macros. Ordre : moments, puis première apparition.
 */
export function sharedSheet(people: PersonEntries[], versions: ReadonlyMap<string, RecipeVersion>): SharedSheet {
  const recipes = new Map<string, SharedRecipe>();
  const all: DayItem[] = [];
  let missing = 0;
  for (const p of people) {
    for (const e of p.entries) {
      const v = versions.get(e.recipe_version_id);
      if (!v) {
        missing++;
        continue;
      }
      const key = `${e.meal ?? ''}|${v.recipe_id}`;
      let r = recipes.get(key);
      if (!r) {
        r = { key, recipe_id: v.recipe_id, parts: [], total: [], kcal: 0 };
        if (e.meal) r.meal = e.meal;
        recipes.set(key, r);
      }
      const part: SharePart = { personId: p.id, personName: p.name, blocks: e.blocks, version: v, entry: e, portion: resolveEntry(v, e) };
      if (e.macros) part.macros = e.macros;
      r.parts.push(part);
      all.push({ version: v, entry: e });
    }
  }
  for (const r of recipes.values()) {
    r.total = aggregatePortions(r.parts.map((p) => p.portion));
    r.kcal = r.parts.reduce((s, p) => s + p.blocks * BLOCK_KCAL, 0);
  }
  const groups = groupByMeal([...recipes.values()], (r) => r.meal).map((g) => ({
    meal: g.meal,
    label: g.label,
    emoji: g.emoji,
    recipes: g.items,
  }));
  return { groups, total: aggregate(all), missing };
}
