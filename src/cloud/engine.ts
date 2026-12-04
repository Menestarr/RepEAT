import { AccountMismatchError, type SyncRepo } from '../data';
import { PULL_PAGE, PUSH_BATCH, type RemoteStore } from './remote';

export type SyncReport = { pushed: number; pulled: number; invalid: string[]; dayDateConflicts: number };

/** Garde-fou : une entité modifiée pendant chaque envoi resterait indéfiniment dans la file. */
const MAX_PUSH_ROUNDS = 50;

async function pushAll(local: SyncRepo, remote: RemoteStore): Promise<number> {
  let pushed = 0;
  for (let round = 0; round < MAX_PUSH_ROUNDS; round++) {
    const batch = await local.nextBatch(PUSH_BATCH);
    if (batch.length === 0) break;
    await remote.push(batch.map((c) => ({ kind: c.table, id: c.id, data: c.data })));
    await local.ack(batch);
    pushed += batch.length;
  }
  return pushed;
}

/**
 * Une synchronisation complète (SPEC v1.5 §3.4 à §3.8) : liaison au compte, envoi de la file,
 * récupération depuis le curseur, puis envoi des tombstones produits par la récupération.
 * Lève AccountMismatchError si l'appareil contient les données d'un autre compte.
 */
export async function syncOnce(local: SyncRepo, remote: RemoteStore, userId: string, now: () => string): Promise<SyncReport> {
  if ((await local.link(userId)) === 'mismatch') {
    throw new AccountMismatchError('Cet appareil contient les données d’un autre compte.');
  }
  const report: SyncReport = { pushed: 0, pulled: 0, invalid: [], dayDateConflicts: 0 };
  report.pushed += await pushAll(local, remote);
  for (;;) {
    const { cursor } = await local.status();
    const rows = await remote.pull(cursor, PULL_PAGE);
    const r = await local.applyPulled(userId, rows);
    report.pulled += r.applied;
    report.invalid.push(...r.invalid);
    report.dayDateConflicts += r.dayDateConflicts;
    if (rows.length < PULL_PAGE) break;
  }
  report.pushed += await pushAll(local, remote);
  await local.recordResult({ ok: true, at: now() });
  return report;
}
