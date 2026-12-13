/**
 * Entrées du jour (SPEC v1.11 §1, v1.14 §2.1, §2.2, §5, v1.15 §1, v1.16, v1.19) : identité, fusion, remplacements,
 * cuisson, quantités saisies et lignes libres, modèles, nouvelle version. Une entrée est une recette ou un aliment seul (foodEntries.ts). Pur :
 * versions, aliments et modes sont fournis par l'appelant.
 */
import { BLOCK_KCAL, lineMacros } from './calc';
import { cookingForNewEntry, cookingSnapshotOf, plainExtraLine, sameCooking, type CookingContext } from './cooking';
import { kcalToBlocks } from './dayInput';
import { resolveEntry, startAmount, swappedLines, validFree, validSwaps } from './entry';
import { foodIdentity, isFoodEntry, mergeFoodLines, plainFoodEntry } from './foodEntries';
import { fmtInt } from './format';
import { canonical } from './merge';
import { roundAmount } from './rounding';
import { toGrams, toTeaspoons, TSP_PER_TBSP, UNIT_DEFS, type Amount } from './units';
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
  type Unit,
} from './types';

type Version = Pick<RecipeVersion, 'id' | 'recipe_id' | 'lines' | 'cooking' | 'extras'>;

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
  if (e.quantities !== undefined) out.quantities = [...e.quantities];
  if (e.free !== undefined) out.free = [...e.free];
  return out;
}

/**
 * Forme canonique d'une entrée pour sa version (§2.1) : remplacements seulement pour les lignes interchangeables
 * de la version, un par slot, jamais vers l'aliment par défaut, dans l'ordre des lignes ; cuisson stockée seulement
 * si elle diffère de celle de la version ; quantités saisies gardées seulement si elles comptent une par ligne,
 * lignes libres seulement si elles sont valides pour ces quantités (v1.19).
 */
export function normalizeEntry(v: Pick<Version, 'lines' | 'cooking'>, e: RecipeEntry): RecipeEntry {
  const out = plainRecipeEntry(e);
  delete out.swaps;
  delete out.cooking;
  if (out.quantities && out.quantities.length !== v.lines.length) delete out.quantities;
  if (out.free && (!out.quantities || validFree(out.quantities.length, out.free).length === 0)) delete out.free;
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
 * en ont, sinon retour aux proportions de la recette ; quantités saisies abandonnées (v1.16 §4).
 */
export function mergeInto(target: RecipeEntry, e: { blocks: number; macros?: MacroTarget }): void {
  target.blocks += e.blocks;
  delete target.quantities;
  delete target.free;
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

/**
 * Choisit l'aliment d'une ligne interchangeable ; l'aliment par défaut retire le remplacement. Avec des quantités
 * saisies (v1.16 §4) : la ligne remplacée garde les grammes de la macro de son rôle (même règle que la quantité de
 * départ, v1.14 §3.3), arrondis au pas de son unité ; les autres lignes ne bougent pas ; kcal recalculées. La ligne
 * remplacée devient libre (v1.19 §3) ; plus aucune ligne saisie : retour au calcul automatique, kcal gardées.
 */
export function withSwap(v: EntryVersionOf, e: RecipeEntry, slotId: string, food: Pick<Food, 'id'> & Parameters<typeof snapshotOf>[0]): RecipeEntry {
  const swaps = (e.swaps ?? []).filter((s) => s.slot_id !== slotId);
  const line = v.lines.find((l) => l.slot_id === slotId);
  if (line && line.food_id !== food.id) swaps.push({ slot_id: slotId, food_id: food.id, food_snapshot: snapshotOf(food) });
  const next = normalizeEntry(v, { ...e, swaps });
  const before = resolveEntry(v, e);
  if (!before.manual) return withoutQuantities(next);
  const after = swappedLines(v, validSwaps(v, next.swaps));
  const free = new Set(validFree(e.quantities!.length, e.free));
  const q = e.quantities!.map((x, i) => {
    const a = before.main[i]!;
    const b = after[i]!;
    if (a.food_id === b.food_id) return x;
    free.add(i);
    const grams = toGrams(startAmount({ ...a, quantity: x }, b.food_snapshot), b.food_snapshot);
    const perUnit = toGrams({ unit: b.unit, value: 1 }, b.food_snapshot);
    if (!(grams > 0) || !(perUnit > 0)) return 0;
    return inLineUnit(roundAmount({ unit: b.unit, value: grams / perUnit }, b.food_snapshot), b.unit);
  });
  if (free.size >= q.length) return withoutQuantities(next);
  return withManual(v, next, q, [...free]);
}

/** Choisit la cuisson d'une entrée : un mode (instantané), ou null (aucune). Quantités saisies : kcal recalculées. */
export function withCooking(v: EntryVersionOf, e: RecipeEntry, mode: Pick<CookingMode, 'id' | 'name' | 'lines'> | null): RecipeEntry {
  const next = normalizeEntry(v, { ...e, cooking: mode === null ? null : cookingSnapshotOf(mode) });
  return resolveEntry(v, next).manual ? withManual(v, next, next.quantities!, next.free ?? []) : next;
}

// ---------- Quantités saisies (v1.16) et lignes libres (v1.19) ----------

/** Ce que les quantités saisies lisent d'une version. */
type EntryVersionOf = Pick<Version, 'lines' | 'cooking' | 'extras'>;

/** Blocs d'une entrée à quantités saisies : ses kcal réelles arrondies à 50 kcal, au moins 50 kcal (v1.16 §3). */
export function manualBlocks(kcal: number): number {
  return Math.max(0.5, kcalToBlocks(kcal));
}

/** Valeur d'une quantité dans l'unité d'une ligne de même famille (cuillères : c. à café ou c. à soupe). */
function inLineUnit(a: Amount, unit: Unit): number {
  if (UNIT_DEFS[a.unit].family !== 'spoon') return a.value;
  const tsp = toTeaspoons(a);
  return unit === 'cas' ? tsp / TSP_PER_TBSP : tsp;
}

/**
 * Entrée à quantités saisies `q` et lignes libres `free` (triées ici, omises si vides), blocs recalculés depuis ses
 * kcal réelles (partie fixe comprise).
 */
function withManual(v: EntryVersionOf, e: RecipeEntry, q: number[], free: readonly number[]): RecipeEntry {
  const next: RecipeEntry = { ...withoutQuantities(e), quantities: q };
  if (free.length > 0) next.free = [...free].sort((a, b) => a - b);
  next.blocks = manualBlocks(resolveEntry(v, next).macros.kcal);
  return next;
}

export type EntryEdit = { ok: true; entry: RecipeEntry } | { ok: false; error: string };
/** Résultat d'une saisie de quantité (v1.16). */
export type QuantityEdit = EntryEdit;

/**
 * Saisit la quantité d'une ligne principale (indice dans les lignes après remplacement), dans l'unité affichée pour
 * cette ligne (cuillères en c. à café). Les autres lignes gardent leurs quantités : celles déjà saisies, sinon les
 * quantités à peser affichées. Les kcal de l'entrée en découlent, arrondies à 50 kcal (v1.16 §3).
 * La ligne saisie est figée ; à la première saisie, les autres lignes sont libres (v1.19 §3).
 */
export function withQuantity(v: EntryVersionOf, e: RecipeEntry, index: number, amount: Amount): QuantityEdit {
  const p = resolveEntry(v, e);
  const line = p.main[index];
  if (!line) return { ok: false, error: 'Ligne introuvable.' };
  if (!Number.isFinite(amount.value) || amount.value < 0) return { ok: false, error: 'Quantité invalide.' };
  if (UNIT_DEFS[amount.unit].family !== UNIT_DEFS[line.unit].family) return { ok: false, error: 'Unité incompatible.' };
  const q = p.manual ? [...e.quantities!] : p.lines.map((pl, i) => inLineUnit(pl.rounded, p.main[i]!.unit));
  const free = p.manual ? validFree(q.length, e.free) : q.map((_, i) => i);
  q[index] = inLineUnit(amount, line.unit);
  if (q.every((x) => x === 0)) return { ok: false, error: 'Toutes les quantités à 0 : retire plutôt la recette du menu.' };
  return { ok: true, entry: withManual(v, e, q, free.filter((i) => i !== index)) };
}

/** Retour au calcul automatique (« Recalculer ») : quantités saisies retirées, kcal et cible de macros gardées. */
export function withoutQuantities(e: RecipeEntry): RecipeEntry {
  const out = plainRecipeEntry(e);
  delete out.quantities;
  delete out.free;
  return out;
}

/**
 * Nouvelles kcal d'une entrée (− / +, saisie, « = reste », v1.19 §4). Sans quantités saisies : calcul automatique.
 * Avec des lignes libres : les lignes saisies restent figées, les lignes libres prennent toutes le même facteur pour
 * que l'entrée fasse exactement ces kcal (partie fixe comprise) ; refus si les lignes figées et la partie fixe les
 * atteignent déjà. Sans ligne libre à ajuster (entrée v1.16, lignes libres sans kcal) : retour au calcul automatique.
 */
export function withBlocks(v: EntryVersionOf, e: RecipeEntry, blocks: number): EntryEdit {
  const p = resolveEntry(v, e);
  const free = p.manual ? new Set(validFree(p.main.length, e.free)) : new Set<number>();
  let lockedKcal = p.fixed_macros.kcal;
  let freeKcal = 0;
  p.main.forEach((l, i) => {
    const kcal = lineMacros(l).kcal * p.factors[i]!;
    if (free.has(i)) freeKcal += kcal;
    else lockedKcal += kcal;
  });
  if (!(freeKcal > 0)) return { ok: true, entry: { ...withoutQuantities(e), blocks } };
  const available = blocks * BLOCK_KCAL - lockedKcal;
  if (!(available > 0)) {
    const min = (Math.floor(lockedKcal / (BLOCK_KCAL / 2)) + 1) * (BLOCK_KCAL / 2);
    const what = p.fixed_macros.kcal > 0 ? 'Les quantités saisies, cuisson comprise,' : 'Les quantités saisies';
    return { ok: false, error: `${what} font déjà ${fmtInt(lockedKcal)} kcal : au moins ${fmtInt(min)} kcal, ou « Recalculer ».` };
  }
  const f = available / freeKcal;
  const next: RecipeEntry = { ...plainRecipeEntry(e), blocks };
  next.quantities = e.quantities!.map((x, i) => (free.has(i) ? x * f : x));
  return { ok: true, entry: next };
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
  // Quantités saisies : gardées seulement dans la même version (« Comme hier »), les lignes d'une autre diffèrent.
  if (v.id !== e.recipe_version_id) {
    delete next.quantities;
    delete next.free;
  }
  if (next.cooking === undefined && ctx) {
    const cooking = cookingForNewEntry(v, ctx.overrides, ctx.modes);
    if (cooking !== undefined) next.cooking = cooking;
  }
  return normalizeEntry(v, next);
}

// ---------- Modèles (§5) ----------

/**
 * Entrée de modèle depuis une entrée du jour : remplacements et cuisson enregistrés par identifiant. Quantités
 * saisies non enregistrées : un modèle suit la version courante de la recette, dont les lignes peuvent changer.
 */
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

