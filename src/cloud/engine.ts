import { AccountMismatchError, isCatalogTable, type SyncedTable, type SyncRepo } from '../data';
import { PULL_PAGE, PUSH_BATCH, type Household, type RemoteStore } from './remote';

export type SyncReport = {
  pushed: number;
  pulled: number;
  invalid: string[];
  dayDateConflicts: number;
  household: Household | null;
  /** Entrée, sortie ou changement de foyer détecté pendant cette synchronisation. */
  householdChanged: boolean;
};

/** Garde-fou : une entité modifiée pendant chaque envoi resterait indéfiniment dans la file. */
const MAX_PUSH_ROUNDS = 50;

/** Propriétaire d'une entité, choisi à l'envoi (SPEC v1.6 §3.1) : le foyer pour le catalogue, sinon l'utilisateur. */
export function ownerOf(table: SyncedTable, userId: string, householdId: string | null): string {
  return householdId !== null && isCatalogTable(table) ? householdId : userId;
}

async function pushAll(local: SyncRepo, remote: RemoteStore, userId: string, householdId: string | null): Promise<number> {
  let pushed = 0;
  for (let round = 0; round < MAX_PUSH_ROUNDS; round++) {
    const batch = await local.nextBatch(PUSH_BATCH);
    if (batch.length === 0) break;
    await remote.push(batch.map((c) => ({ owner: ownerOf(c.table, userId, householdId), kind: c.table, id: c.id, data: c.data })));
    await local.ack(batch);
    pushed += batch.length;
  }
  return pushed;
}

/**
 * Une synchronisation complète (SPEC v1.5 §3.4 à §3.8, v1.6 §3.2) : liaison au compte, foyer relu et comparé
 * au dernier connu, envoi de la file, récupération propriétaire par propriétaire depuis son curseur, puis envoi
 * des tombstones produits par la récupération.
 * Lève AccountMismatchError si l'appareil contient les données d'un autre compte.
 */
export async function syncOnce(local: SyncRepo, remote: RemoteStore, userId: string, now: () => string): Promise<SyncReport> {
  if ((await local.link(userId)) === 'mismatch') {
    throw new AccountMismatchError('Cet appareil contient les données d’un autre compte.');
  }
  const household = await remote.household();
  const householdId = household?.id ?? null;
  const report: SyncReport = {
    pushed: 0,
    pulled: 0,
    invalid: [],
    dayDateConflicts: 0,
    household,
    householdChanged: await local.setHousehold(userId, householdId),
  };
  report.pushed += await pushAll(local, remote, userId, householdId);
  for (const owner of householdId === null ? [userId] : [userId, householdId]) {
    for (;;) {
      const after = await local.cursor(owner);
      const rows = await remote.pull(owner, after, PULL_PAGE);
      const r = await local.applyPulled(userId, owner, rows);
      report.pulled += r.applied;
      report.invalid.push(...r.invalid);
      report.dayDateConflicts += r.dayDateConflicts;
      // Curseur immobile : lot ignoré (foyer quitté depuis un autre onglet), inutile d'insister.
      if (rows.length < PULL_PAGE || (await local.cursor(owner)) <= after) break;
    }
  }
  report.pushed += await pushAll(local, remote, userId, householdId);
  await local.recordResult({ ok: true, at: now() });
  return report;
}
