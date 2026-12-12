/**
 * Vues « Foyer » (SPEC v1.11 §2 et §4) : journées des autres membres qui partagent, avec leurs noms et les versions
 * de recettes manquantes sur l'appareil. En ligne seulement.
 */
import { recipeVersionIds } from '../domain/foodEntries';
import type { RecipeVersion } from '../domain/types';
import type { PersonDays } from '../domain/shopping';
import { requireSupabase } from './client';
import { createHouseholdApi } from './householdApi';
import { PRIVACY_VERSION } from './privacy';
import { account } from './session.svelte';
import { createSharingApi } from './sharing';

const sharing = () => createSharingApi(requireSupabase());
const households = () => createHouseholdApi(requireSupabase());

/**
 * État du partage pour l'appelant :
 * - none : pas de foyer ;
 * - off : je ne partage pas (les vues Foyer me sont fermées, réciprocité) ; `sharers` : affichage seulement ;
 * - on : je partage ; `others` : nombre d'autres membres qui partagent.
 */
export type SharingState =
  | { kind: 'none' }
  | { kind: 'off'; householdId: string; sharers: string[] }
  | { kind: 'on'; householdId: string; others: number; sharers: string[] };

export async function sharingState(): Promise<SharingState> {
  const h = await households().current();
  account.household = h;
  if (!h) return { kind: 'none' };
  const sharers = await sharing().members();
  if (!account.userId || !sharers.includes(account.userId)) return { kind: 'off', householdId: h.id, sharers };
  return { kind: 'on', householdId: h.id, others: sharers.filter((id) => id !== account.userId).length, sharers };
}

export async function setDaySharing(enabled: boolean): Promise<void> {
  await sharing().set(enabled, PRIVACY_VERSION);
}

export type HouseholdDays = {
  /** Autres membres qui partagent, avec leurs journées de la période (éventuellement aucune). */
  people: PersonDays[];
  /** Versions lues dans le catalogue du foyer, absentes de l'appareil. */
  versions: Map<string, RecipeVersion>;
  /** Journées reçues invalides, ignorées. */
  invalid: number;
};

/**
 * Journées partagées des autres membres sur la période. `localVersions` : versions déjà sur l'appareil ;
 * les autres sont lues dans le catalogue du foyer.
 */
export async function loadHouseholdDays(
  state: Extract<SharingState, { kind: 'on' }>,
  from: string,
  to: string,
  localVersions: ReadonlyMap<string, RecipeVersion>,
): Promise<HouseholdDays> {
  const [members, shared] = await Promise.all([households().members(), sharing().days(from, to)]);
  const names = new Map(members.map((m) => [m.userId, m.displayName ?? 'Sans nom']));
  const people: PersonDays[] = state.sharers
    .filter((id) => id !== account.userId && names.has(id))
    .map((id) => ({ id, name: names.get(id)!, days: shared.days.filter((d) => d.userId === id).map((d) => d.day) }));
  const missing = new Set<string>();
  for (const p of people) {
    for (const d of p.days) for (const id of recipeVersionIds(d.entries)) if (!localVersions.has(id)) missing.add(id);
  }
  const fetched = await sharing().versions(state.householdId, [...missing]);
  return { people, versions: new Map(fetched.map((v) => [v.id, v])), invalid: shared.invalid };
}
