/**
 * Actions du foyer et du profil pour l'UI (SPEC v1.6 §3.3). Après un changement d'appartenance,
 * une synchronisation immédiate fait la transition du catalogue (§3.2).
 */
import { syncNow } from './account';
import { requireSupabase } from './client';
import { createHouseholdApi, type Invite, type Member } from './householdApi';
import type { Household } from './remote';
import { account } from './session.svelte';

export type { Invite, Member };

const api = () => createHouseholdApi(requireSupabase());

export type HouseholdSnapshot = { household: Household | null; members: Member[] };

export async function loadHousehold(): Promise<HouseholdSnapshot> {
  const household = await api().current();
  account.household = household;
  return { household, members: household ? await api().members() : [] };
}

async function changeMembership(action: () => Promise<void>): Promise<void> {
  await action();
  await syncNow();
}

export const createHousehold = (name: string) => changeMembership(() => api().create(name));
export const joinHousehold = (code: string) => changeMembership(() => api().join(code));
export const leaveHousehold = () => changeMembership(() => api().leave());
export const removeMember = (userId: string) => api().remove(userId);
export const renameHousehold = (name: string) => api().rename(name);
export const createInvite = (): Promise<Invite> => api().invite();

export async function loadDisplayName(): Promise<string | null> {
  return account.userId ? api().displayName(account.userId) : null;
}

export async function saveDisplayName(name: string): Promise<void> {
  if (account.userId) await api().setDisplayName(account.userId, name);
}
