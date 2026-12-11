/**
 * Modes de cuisson, réglage personnel et groupes interchangeables (SPEC v1.14 §2.1, §2.2, §6). Pur.
 */
import { canonical } from './merge';
import type { CookingMode, CookingOverride, CookingSnapshot, ExtraLine, FoodGroup, RecipeVersion } from './types';

/** Instantané d'un mode, figé dans une version ou une entrée. */
export function cookingSnapshotOf(mode: Pick<CookingMode, 'id' | 'name' | 'lines'>): CookingSnapshot {
  return { mode_id: mode.id, name: mode.name, lines: mode.lines.map(plainExtraLine) };
}

/** Copie d'une ligne fixe, sans champ inconnu (JSON stable). */
export function plainExtraLine(l: ExtraLine): ExtraLine {
  return { food_id: l.food_id, food_snapshot: { ...l.food_snapshot }, quantity: l.quantity, unit: l.unit };
}

export function sameCooking(a: CookingSnapshot | null | undefined, b: CookingSnapshot | null | undefined): boolean {
  return canonical(a ?? null) === canonical(b ?? null);
}

/** Mode utilisable : non supprimé et non archivé. */
export function isLiveMode(m: Pick<CookingMode, 'archived' | 'deleted_at'> | undefined): m is CookingMode {
  return !!m && !m.archived && !m.deleted_at;
}

export type OverrideState =
  /** Pas de réglage (ou tombstone). */
  | { kind: 'none' }
  /** Réglage valide : remplacé par ce mode, ou par aucune cuisson (null). */
  | { kind: 'replace'; replacement: CookingMode | null }
  /** Mode de remplacement archivé ou supprimé : réglage ignoré, signalé dans Réglages. */
  | { kind: 'invalid'; replacement_id: string };

/** État du réglage personnel d'un mode. */
export function overrideState(
  modeId: string,
  overrides: ReadonlyMap<string, CookingOverride>,
  modes: ReadonlyMap<string, CookingMode>,
): OverrideState {
  const o = overrides.get(modeId);
  if (!o || o.deleted_at || o.replacement_id === o.id) return { kind: 'none' };
  if (o.replacement_id === null) return { kind: 'replace', replacement: null };
  const r = modes.get(o.replacement_id);
  return isLiveMode(r) ? { kind: 'replace', replacement: r } : { kind: 'invalid', replacement_id: o.replacement_id };
}

/**
 * Cuisson à figer dans une entrée créée depuis cette version (§2.2) : si la version a une cuisson et qu'un réglage
 * valide la remplace, l'instantané du mode de remplacement, ou null (aucune cuisson). Sinon undefined (cuisson de la
 * version). Jamais stocké s'il est identique à la version.
 */
export function cookingForNewEntry(
  v: Pick<RecipeVersion, 'cooking'>,
  overrides: ReadonlyMap<string, CookingOverride>,
  modes: ReadonlyMap<string, CookingMode>,
): CookingSnapshot | null | undefined {
  if (!v.cooking) return undefined;
  const st = overrideState(v.cooking.mode_id, overrides, modes);
  if (st.kind !== 'replace') return undefined;
  if (st.replacement === null) return null;
  const snap = cookingSnapshotOf(st.replacement);
  return sameCooking(snap, v.cooking) ? undefined : snap;
}

/** Contexte du réglage personnel, lu une fois par écran. */
export type CookingContext = { overrides: ReadonlyMap<string, CookingOverride>; modes: ReadonlyMap<string, CookingMode> };

export function cookingContext(overrides: readonly CookingOverride[], modes: readonly CookingMode[]): CookingContext {
  return { overrides: new Map(overrides.map((o) => [o.id, o])), modes: new Map(modes.map((m) => [m.id, m])) };
}

/**
 * Recettes dont la version courante utilise ce mode avec un autre contenu que le sien (§2.1) : leurs nouvelles versions
 * sont proposées, comme après la modification d'un aliment.
 */
export function outdatedByMode(mode: Pick<CookingMode, 'id' | 'name' | 'lines'>, currents: Iterable<RecipeVersion>): string[] {
  const snap = cookingSnapshotOf(mode);
  const out: string[] = [];
  for (const v of currents) if (v.cooking?.mode_id === mode.id && !sameCooking(v.cooking, snap)) out.push(v.recipe_id);
  return out;
}

/** Nombre de recettes (versions courantes) qui utilisent chaque groupe. */
export function groupUsage(currents: Iterable<RecipeVersion>): Map<string, number> {
  const out = new Map<string, number>();
  for (const v of currents) {
    for (const g of new Set(v.lines.flatMap((l) => (l.group_id ? [l.group_id] : [])))) out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

/** Aliments proposés pour une ligne interchangeable : l'aliment par défaut en tête, puis le groupe (§2.1). */
export function groupChoices(defaultFoodId: string, group: Pick<FoodGroup, 'food_ids'> | undefined): string[] {
  return [defaultFoodId, ...(group?.food_ids ?? []).filter((id) => id !== defaultFoodId)];
}

/** Préréglages proposés à la création d'un mode (§6) : formulaires pré-remplis, aucune entité créée d'office. */
export const COOKING_PRESETS: readonly { name: string; oil: boolean }[] = [
  { name: 'Poêle', oil: true },
  { name: "Poêle à l'eau", oil: false },
  { name: 'Four', oil: false },
  { name: 'Vapeur', oil: false },
  { name: 'Air fryer', oil: false },
];
