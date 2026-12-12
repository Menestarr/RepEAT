/**
 * Entrées du jour (SPEC v1.11 §1, v1.14 §2.1, §2.2, §5, v1.15 §1) : identité, fusion, remplacements, cuisson, modèles,
 * nouvelle version. Une entrée est une recette ou un aliment seul (foodEntries.ts). Pur : versions, aliments et modes
 * sont fournis par l'appelant.
 */
import { cookingForNewEntry, cookingSnapshotOf, plainExtraLine, sameCooking, type CookingContext } from './cooking';
import { foodIdentity, isFoodEntry, mergeFoodLines, plainFoodEntry } from './foodEntries';
import { canonical } from './merge';
import {
  snapshotOf,
  type CookingMode,
  type CookingSnapshot,
  type DayEntry,
  type Food,
  type MacroTarget,
  type Meal,
  type RecipeEntry,
  type RecipeVersion,
  type Swap,
  type TemplateRecipeEntry,
} from './types';

type Version = Pick<RecipeVersion, 'id' | 'recipe_id' | 'lines' | 'cooking'>;

function plainCooking(c: CookingSnapshot | null): CookingSnapshot | null {
  return c === null ? null : { mode_id: c.mode_id, name: c.name, lines: c.lines.map(plainExtraLine) };
}

/** Copie d'une entrée, objets simples (pas de proxy Svelte), champs absents omis. */
export function plainEntry(e: DayEntry): DayEntry {
  return isFoodEntry(e) ? plainFoodEntry(e) : plainRecipeEntry(e);
}

/** Copie d'une entrée de recette, objets simples, champs absents omis. */
export function plainRecipeEntry(e: RecipeEntry): RecipeEntry {
  const out: RecipeEntry = { recipe_version_id: e.recipe_version_id, blocks: e.blocks };
  if (e.macros) out.macros = { prot: e.macros.prot, fat: e.macros.fat };
  if (e.meal !== undefined) out.meal = e.meal;
  if (e.swaps && e.swaps.length > 0) {
    out.swaps = e.swaps.map((s) => ({ slot_id: s.slot_id, food_id: s.food_id, food_snapshot: { ...s.food_snapshot } }));
  }
  if (e.cooking !== undefined) out.cooking = plainCooking(e.cooking);
  return out;
}

/**
 * Forme canonique d'une entrée pour sa version (§2.1) : remplacements seulement pour les lignes interchangeables
 * de la version, un par slot, jamais vers l'aliment par défaut, dans l'ordre des lignes ; cuisson stockée seulement
 * si elle diffère de celle de la version.
 */
export function normalizeEntry(v: Pick<Version, 'lines' | 'cooking'>, e: RecipeEntry): RecipeEntry {
  const out = plainRecipeEntry(e);
  delete out.swaps;
  delete out.cooking;
  const bySlot = new Map<string, Swap>();
  for (const s of e.swaps ?? []) if (!bySlot.has(s.slot_id)) bySlot.set(s.slot_id, s);
  const swaps: Swap[] = [];
  for (const l of v.lines) {
    const s = l.slot_id ? bySlot.get(l.slot_id) : undefined;
    if (s && s.food_id !== l.food_id) swaps.push({ slot_id: s.slot_id, food_id: s.food_id, food_snapshot: { ...s.food_snapshot } });
  }
  if (swaps.length > 0) out.swaps = swaps;
  if (e.cooking !== undefined && !sameCooking(e.cooking, v.cooking ?? null)) {
    out.cooking = plainCooking(e.cooking);
  }
  return out;
}

// ---------- Identité et fusion (§5) ----------

/** Signature des remplacements et de la cuisson d'une entrée ('' : aliments par défaut, cuisson de la version). */
function variantSig(e: Pick<RecipeEntry, 'swaps' | 'cooking'>): string {
  const swaps = [...(e.swaps ?? [])].map((s) => `${s.slot_id}=${s.food_id}`).sort();
  const cooking = e.cooking === undefined ? '' : e.cooking === null ? 'none' : canonical(e.cooking);
  return swaps.length === 0 && cooking === '' ? '' : `${swaps.join(',')}|${cooking}`;
}

/** Identité d'une entrée (§5) : recette, moment, remplacements, cuisson. */
export function entryIdentity(recipeId: string, e: Pick<RecipeEntry, 'meal' | 'swaps' | 'cooking'>): string {
  return `${recipeId}|${e.meal ?? ''}|${variantSig(e)}`;
}

export function sameIdentity(
  a: Pick<RecipeEntry, 'meal' | 'swaps' | 'cooking'>,
  ra: string,
  b: Pick<RecipeEntry, 'meal' | 'swaps' | 'cooking'>,
  rb: string,
): boolean {
  return entryIdentity(ra, a) === entryIdentity(rb, b);
}

/** Petit hachage stable (FNV-1a 32 bits) pour une clé d'URL courte. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** Clé d'affichage stable d'une entrée du jour (liste, feuille de détail, URL) : version (ou aliment), moment, variante. */
export function entryKey(e: DayEntry): string {
  if (isFoodEntry(e)) return foodIdentity(e);
  const sig = variantSig(e);
  return `${e.recipe_version_id}|${e.meal ?? ''}${sig ? `|${hash(sig)}` : ''}`;
}

/**
 * Fusion de deux entrées de même identité (v1.11 §1) : blocs additionnés ; cibles de macros additionnées si les deux
 * en ont, sinon retour aux proportions de la recette.
 */
export function mergeInto(target: RecipeEntry, e: { blocks: number; macros?: MacroTarget }): void {
  target.blocks += e.blocks;
  if (target.macros && e.macros) target.macros = { prot: target.macros.prot + e.macros.prot, fat: target.macros.fat + e.macros.fat };
  else delete target.macros;
}

/** Recette d'une entrée, lue dans les versions connues (undefined : version introuvable). */
export type RecipeOf = (versionId: string) => string | undefined;

/**
 * Identité d'une entrée du jour, recette ou aliment seul (v1.15 §1 : aliment et moment) ; undefined si la version de
 * la recette est introuvable (jamais fusionnée).
 */
export function identityOf(e: DayEntry, recipeOf: RecipeOf): string | undefined {
  if (isFoodEntry(e)) return foodIdentity(e);
  const r = recipeOf(e.recipe_version_id);
  return r === undefined ? undefined : entryIdentity(r, e);
}

/**
 * Fusion d'une entrée dans une entrée de même identité : blocs (recette, mergeInto) ou quantités (aliment,
 * mergeFoodLines).
 */
export function mergeEntry(target: DayEntry, e: DayEntry): void {
  if (isFoodEntry(target) && isFoodEntry(e)) target.food = mergeFoodLines(target.food, e.food);
  else if (!isFoodEntry(target) && !isFoodEntry(e)) mergeInto(target, e);
}

/**
 * Ajoute des entrées à une journée : une entrée de même identité qu'une entrée existante (recette, moment,
 * remplacements, cuisson ; ou aliment et moment) y est fusionnée ; l'entrée existante garde sa version.
 */
export function addEntries(entries: readonly DayEntry[], added: readonly DayEntry[], recipeOf: RecipeOf): DayEntry[] {
  const out = entries.map(plainEntry);
  for (const a of added) {
    const id = identityOf(a, recipeOf);
    const existing = id === undefined ? undefined : out.find((e) => identityOf(e, recipeOf) === id);
    if (existing) mergeEntry(existing, a);
    else out.push(plainEntry(a));
  }
  return out;
}

/**
 * Remplace l'entrée d'indice `at` par `next`. Si une autre entrée a la même identité, les deux fusionnent (§5) :
 * la fusion se fait dans l'autre, qui garde sa place. Renvoie les entrées et l'indice de l'entrée résultante.
 */
export function replaceEntry(entries: readonly DayEntry[], at: number, next: DayEntry, recipeOf: RecipeOf): { entries: DayEntry[]; index: number } {
  const out = entries.map(plainEntry);
  const id = identityOf(next, recipeOf);
  const other = id === undefined ? -1 : out.findIndex((e, i) => i !== at && identityOf(e, recipeOf) === id);
  if (other < 0) {
    out[at] = plainEntry(next);
    return { entries: out, index: at };
  }
  mergeEntry(out[other]!, next);
  out.splice(at, 1);
  return { entries: out, index: other > at ? other - 1 : other };
}

// ---------- Remplacements et cuisson d'une entrée ----------

/** Choisit l'aliment d'une ligne interchangeable ; l'aliment par défaut retire le remplacement. */
export function withSwap(v: Pick<Version, 'lines' | 'cooking'>, e: RecipeEntry, slotId: string, food: Pick<Food, 'id'> & Parameters<typeof snapshotOf>[0]): RecipeEntry {
  const swaps = (e.swaps ?? []).filter((s) => s.slot_id !== slotId);
  const line = v.lines.find((l) => l.slot_id === slotId);
  if (line && line.food_id !== food.id) swaps.push({ slot_id: slotId, food_id: food.id, food_snapshot: snapshotOf(food) });
  return normalizeEntry(v, { ...e, swaps });
}

/** Choisit la cuisson d'une entrée : un mode (instantané), ou null (aucune). */
export function withCooking(v: Pick<Version, 'lines' | 'cooking'>, e: RecipeEntry, mode: Pick<CookingMode, 'id' | 'name' | 'lines'> | null): RecipeEntry {
  return normalizeEntry(v, { ...e, cooking: mode === null ? null : cookingSnapshotOf(mode) });
}

/**
 * Entrée d'une recette ajoutée au jour (ajout, suggestion) : aliments par défaut, cuisson de la recette après réglage
 * personnel (§2.2).
 */
export function newEntry(v: Version, blocks: number, ctx: CookingContext, extra: { meal?: Meal; macros?: MacroTarget } = {}): RecipeEntry {
  const e: RecipeEntry = { recipe_version_id: v.id, blocks };
  if (extra.macros) e.macros = { ...extra.macros };
  if (extra.meal !== undefined) e.meal = extra.meal;
  const cooking = cookingForNewEntry(v, ctx.overrides, ctx.modes);
  if (cooking !== undefined) e.cooking = cooking;
  return normalizeEntry(v, e);
}

/**
 * Passe une entrée à une autre version de sa recette (§5) : remplacements gardés si leur slot existe ;
 * cuisson de l'entrée gardée, sinon celle de la nouvelle version, réglage personnel appliqué si `ctx` est donné
 * (nouvelle version proposée), pas pour « Comme hier » (entrées copiées telles quelles).
 */
export function moveToVersion(e: RecipeEntry, v: Version, ctx?: CookingContext): RecipeEntry {
  const next: RecipeEntry = { ...plainRecipeEntry(e), recipe_version_id: v.id };
  if (next.cooking === undefined && ctx) {
    const cooking = cookingForNewEntry(v, ctx.overrides, ctx.modes);
    if (cooking !== undefined) next.cooking = cooking;
  }
  return normalizeEntry(v, next);
}

// ---------- Modèles (§5) ----------

/** Entrée de modèle depuis une entrée du jour : remplacements et cuisson enregistrés par identifiant. */
export function templateEntryOf(e: RecipeEntry, recipeId: string): TemplateRecipeEntry {
  const out: TemplateRecipeEntry = { recipe_id: recipeId, blocks: e.blocks };
  if (e.macros) out.macros = { prot: e.macros.prot, fat: e.macros.fat };
  if (e.meal !== undefined) out.meal = e.meal;
  if (e.swaps && e.swaps.length > 0) out.swaps = e.swaps.map((s) => ({ slot_id: s.slot_id, food_id: s.food_id }));
  if (e.cooking !== undefined) out.cooking_mode_id = e.cooking === null ? null : e.cooking.mode_id;
  return out;
}

export type TemplateApplication = { entry: RecipeEntry; /** Remplacements (ou cuisson) qui n'existent plus, ignorés. */ ignored: number };

/**
 * Entrée du jour depuis une entrée de modèle, pour la version courante de la recette. Instantanés relus depuis
 * l'aliment et le mode actuels ; réglage personnel appliqué si `cooking_mode_id` est absent. Slot absent de la version,
 * aliment ou mode supprimé : ignoré et compté.
 */
export function entryFromTemplate(
  t: TemplateRecipeEntry,
  v: Version,
  foods: ReadonlyMap<string, Food | undefined>,
  ctx: CookingContext,
): TemplateApplication {
  let ignored = 0;
  const e = newEntry(v, t.blocks, ctx, { meal: t.meal, macros: t.macros });
  const swaps: Swap[] = [];
  for (const s of t.swaps ?? []) {
    const line = v.lines.find((l) => l.slot_id === s.slot_id);
    const food = foods.get(s.food_id);
    if (!line || !food || food.deleted_at) {
      ignored++;
      continue;
    }
    if (food.id !== line.food_id) swaps.push({ slot_id: s.slot_id, food_id: food.id, food_snapshot: snapshotOf(food) });
  }
  if (swaps.length > 0) e.swaps = swaps;
  if (t.cooking_mode_id === null) e.cooking = null;
  else if (t.cooking_mode_id !== undefined) {
    const mode = ctx.modes.get(t.cooking_mode_id);
    if (mode && !mode.deleted_at) e.cooking = cookingSnapshotOf(mode);
    else ignored++;
  }
  return { entry: normalizeEntry(v, e), ignored };
}

/** Swaps d'une entrée par slot (sélecteurs de l'écran Jour). */
export function swapOf(e: Pick<RecipeEntry, 'swaps'>, slotId: string): Swap | undefined {
  return e.swaps?.find((s) => s.slot_id === slotId);
}

