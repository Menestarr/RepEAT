import { nowIso } from '../domain/dates';
import { entityError } from '../domain/entities';
import { canonical, resolveDayDates } from '../domain/merge';
import type { Day, Timestamps } from '../domain/types';
import { CATALOG_TABLES, SYNCED_TABLES, isCatalogTable, type RepeatDB, type SyncedTable } from './db';
import { isSyncedTable, outboxKey, outboxRow } from './outbox';
import { AccountMismatchError, type PullResult, type SyncChange, type SyncRepo, type SyncStatus } from './repos';

// Minuscules : Postgres renvoie uuid::text en minuscules, data.id doit lui être identique (§3.3).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Limite du serveur : octet_length(data::text) < 65536 (§3.3). */
const MAX_DATA_BYTES = 65536;

type Entity = SyncChange['data'];

/**
 * Le serveur refuserait le lot entier : identifiant non UUID (fichier importé écrit à la main),
 * entité trop grande. Le texte jsonb de Postgres ajoute une espace après chaque « , » et « : » :
 * on les compte tous, majorant sûr.
 */
function pushable(id: string, data: Entity): boolean {
  return UUID.test(id) && fitsServer(data);
}

/** L'entité tient dans la limite de taille du serveur. */
export function fitsServer(data: Entity): boolean {
  const json = JSON.stringify(data);
  const extra = json.match(/[,:]/g)?.length ?? 0;
  return new TextEncoder().encode(json).length + extra < MAX_DATA_BYTES;
}

/** Date de modification d'une entité ; les versions de recettes, immuables, n'ont que created_at. */
function stampOf(x: Entity): string {
  return 'updated_at' in x ? (x as Timestamps).updated_at : x.created_at;
}

const STATE_KEYS = ['user_id', 'household_id', 'last_success_at', 'last_error', 'rejected'] as const;
type StateKey = (typeof STATE_KEYS)[number];

/** Curseur de récupération d'un propriétaire (SPEC v1.6 §3.1). */
const cursorKey = (owner: string) => `cursor:${owner}`;
/** Curseur unique de la v1.5, celui de l'utilisateur. */
const LEGACY_CURSOR = 'cursor';

export function createSyncRepo(db: RepeatDB, notify: () => void): SyncRepo {
  const tables = () => SYNCED_TABLES.map((t) => db.table<Entity, string>(t));

  async function readState(): Promise<Partial<Record<StateKey, unknown>>> {
    const rows = await db.syncState.bulkGet([...STATE_KEYS]);
    return Object.fromEntries(rows.filter((r) => r !== undefined).map((r) => [r.key, r.value]));
  }

  function writeState(patch: Partial<Record<StateKey, unknown>>): Promise<unknown> {
    return db.syncState.bulkPut(Object.entries(patch).map(([key, value]) => ({ key, value })));
  }

  async function assertLinked(userId: string): Promise<void> {
    if ((await db.syncState.get('user_id'))?.value !== userId) {
      throw new AccountMismatchError('Les données de cet appareil ne sont plus rattachées à ce compte.');
    }
  }

  async function hasData(): Promise<boolean> {
    for (const t of tables()) if ((await t.count()) > 0) return true;
    return false;
  }

  const repo: SyncRepo = {
    async status(): Promise<SyncStatus> {
      const [s, pending] = await Promise.all([readState(), db.outbox.count()]);
      return {
        userId: typeof s.user_id === 'string' ? s.user_id : null,
        householdId: typeof s.household_id === 'string' ? s.household_id : null,
        lastSuccessAt: typeof s.last_success_at === 'string' ? s.last_success_at : null,
        lastError: typeof s.last_error === 'string' ? s.last_error : null,
        pending,
        rejected: typeof s.rejected === 'number' ? s.rejected : 0,
      };
    },

    hasData,

    link(userId) {
      return db.transaction('rw', [...SYNCED_TABLES, 'outbox', 'syncState'], async () => {
        const cur = (await db.syncState.get('user_id'))?.value;
        if (cur === userId) {
          const legacy = (await db.syncState.get(LEGACY_CURSOR))?.value;
          if (legacy !== undefined) {
            await db.syncState.put({ key: cursorKey(userId), value: legacy });
            await db.syncState.delete(LEGACY_CURSOR);
          }
          return 'linked' as const;
        }
        const data = await hasData();
        if (typeof cur === 'string' && data) return 'mismatch' as const;
        await db.outbox.clear();
        for (const t of SYNCED_TABLES) {
          const ids = (await db.table(t).toCollection().primaryKeys()) as string[];
          await db.outbox.bulkPut(ids.map((id) => outboxRow(t, id)));
        }
        await db.syncState.clear();
        await writeState({ user_id: userId });
        return 'linked' as const;
      });
    },

    setHousehold(userId, householdId) {
      return db.transaction('rw', [...CATALOG_TABLES, 'outbox', 'syncState'], async () => {
        await assertLinked(userId);
        const prev = (await db.syncState.get('household_id'))?.value ?? null;
        if (prev === householdId) return false;
        // Le catalogue change de propriétaire : tout repart, y compris ce que d'autres membres ont créé.
        for (const t of CATALOG_TABLES) {
          const ids = (await db.table(t).toCollection().primaryKeys()) as string[];
          await db.outbox.bulkPut(ids.map((id) => outboxRow(t, id)));
        }
        if (typeof prev === 'string') await db.syncState.delete(cursorKey(prev));
        if (householdId !== null) await db.syncState.delete(cursorKey(householdId));
        await writeState({ household_id: householdId });
        return true;
      });
    },

    async cursor(owner) {
      const value = (await db.syncState.get(cursorKey(owner)))?.value;
      return typeof value === 'number' ? value : 0;
    },

    nextBatch(limit) {
      return db.transaction('rw', [...SYNCED_TABLES, 'outbox', 'syncState'], async () => {
        const changes: SyncChange[] = [];
        const dropped: string[] = [];
        let rejected = 0;
        for (const row of await db.outbox.toArray()) {
          if (changes.length >= limit) break;
          const data = await db.table<Entity, string>(row.table).get(row.id);
          if (!data) {
            dropped.push(row.key);
          } else if (!pushable(row.id, data)) {
            dropped.push(row.key);
            rejected++;
          } else {
            changes.push({ table: row.table, id: row.id, data, stamp: canonical(data) });
          }
        }
        await db.outbox.bulkDelete(dropped);
        if (rejected > 0) {
          const prev = (await db.syncState.get('rejected'))?.value;
          await writeState({ rejected: (typeof prev === 'number' ? prev : 0) + rejected });
        }
        return changes;
      });
    },

    async ack(changes) {
      if (changes.length === 0) return;
      const used = [...new Set(changes.map((c) => c.table))];
      await db.transaction('rw', [...used, 'outbox'], async () => {
        const done: string[] = [];
        for (const c of changes) {
          const cur = await db.table<Entity, string>(c.table).get(c.id);
          // Entité réécrite localement pendant l'envoi : sa forme canonique a changé, elle reste dans la file.
          if (!cur || canonical(cur) === c.stamp) done.push(outboxKey(c.table, c.id));
        }
        await db.outbox.bulkDelete(done);
      });
    },

    async applyPulled(userId, owner, rows) {
      const now = nowIso();
      const result: PullResult = { applied: 0, invalid: [], dayDateConflicts: 0 };
      if (rows.length === 0) return result;
      await db.transaction('rw', [...SYNCED_TABLES, 'outbox', 'syncState'], async () => {
        await assertLinked(userId);
        const household = (await db.syncState.get('household_id'))?.value ?? null;
        // Foyer quitté entre-temps (autre onglet) : lot périmé, curseur oublié avec le foyer.
        if (owner !== userId && owner !== household) return;
        let daysTouched = false;
        for (const row of rows) {
          // Catalogue personnel pendant l'appartenance à un foyer : copie périmée (app v1.5), jamais appliquée.
          if (owner === userId && household !== null && isCatalogTable(row.kind)) continue;
          const error = !isSyncedTable(row.kind)
            ? `type « ${row.kind} » inconnu`
            : (entityError(row.kind, row.data) ??
              ((row.data as { id: unknown }).id !== row.id ? 'identifiant incohérent' : null));
          if (error !== null) {
            result.invalid.push(`${row.kind} ${row.id} : ${error}`);
            continue;
          }
          const table = row.kind as SyncedTable;
          const incoming = row.data as Entity;
          const t = db.table<Entity, string>(table);
          const key = outboxKey(table, row.id);
          const local = await t.get(row.id);
          if (local && canonical(local) === canonical(incoming)) {
            await db.outbox.delete(key);
            continue;
          }
          if (table === 'recipeVersions' && local) continue; // immuables
          // Absente, non modifiée localement, ou serveur au moins aussi récent (égalité : le serveur gagne).
          const pendingLocal = local && (await db.outbox.get(key));
          if (pendingLocal && stampOf(incoming) < stampOf(local)) continue;
          await t.put(incoming);
          await db.outbox.delete(key);
          result.applied++;
          if (table === 'days') daysTouched = true;
        }
        if (daysTouched) {
          // Même règle que l'import (SPEC §8.7) ; les tombstones produits partent au prochain envoi.
          const { extra, conflicts } = resolveDayDates(await db.days.toArray(), [], now);
          await db.days.bulkPut(extra);
          await db.outbox.bulkPut(extra.map((d: Day) => outboxRow('days', d.id)));
          result.dayDateConflicts = conflicts;
        }
        const cursor = Math.max(...rows.map((r) => r.seq));
        const prev = (await db.syncState.get(cursorKey(owner)))?.value;
        await db.syncState.put({ key: cursorKey(owner), value: Math.max(cursor, typeof prev === 'number' ? prev : 0) });
      });
      if (result.applied > 0 || result.dayDateConflicts > 0) notify();
      return result;
    },

    async recordResult(r) {
      await db.transaction('rw', ['syncState'], () =>
        r.ok ? writeState({ last_success_at: r.at, last_error: null }) : writeState({ last_error: r.error }),
      );
    },

    async eraseAll() {
      await db.transaction('rw', [...SYNCED_TABLES, 'recipeDrafts', 'outbox', 'syncState'], async () => {
        for (const t of [...tables(), db.recipeDrafts, db.outbox, db.syncState]) await t.clear();
      });
      notify();
    },
  };
  return repo;
}
