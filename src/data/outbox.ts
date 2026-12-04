import type { DBCore, DBCoreMutateRequest, DBCoreTransaction, Middleware } from 'dexie';
import { SYNCED_TABLES, type OutboxRow, type SyncedTable } from './db';

/**
 * File d'envoi (SPEC v1.5 §3.6), alimentée par un middleware DBCore : toute écriture d'une table
 * synchronisée ajoute la clé de l'entité à `outbox` dans la même transaction IndexedDB.
 * Rien à oublier dans les repositories, import compris ; le middleware voit chaque écriture.
 *
 * La portée de la transaction décide :
 * - portée avec `syncState` : écriture de la synchronisation (récupération, effacement), non enregistrée ;
 *   la synchronisation alimente elle-même la file quand il le faut (tombstones des journées en double) ;
 * - portée avec `outbox` : écriture locale, enregistrée ;
 * - sinon : refusée. Une écriture qui échapperait à la file ne serait jamais envoyée.
 * Les suppressions définitives sont refusées hors synchronisation : elles ne se propagent pas (tombstones).
 */

export function isSyncedTable(name: string): name is SyncedTable {
  return (SYNCED_TABLES as readonly string[]).includes(name);
}

export function outboxKey(table: SyncedTable, id: string): string {
  return `${table}:${id}`;
}

export function outboxRow(table: SyncedTable, id: string): OutboxRow {
  return { key: outboxKey(table, id), table, id };
}

/** Ajoute `outbox` à la portée d'une transaction qui écrit une table synchronisée. */
export function withOutbox(tables: readonly string[]): string[] {
  return tables.some(isSyncedTable) && !tables.includes('outbox') ? [...tables, 'outbox'] : [...tables];
}

export class OutboxError extends Error {}

function createOutboxCore(down: DBCore): DBCore {
  const scopes = new WeakMap<DBCoreTransaction, ReadonlySet<string>>();
  return {
    ...down,
    transaction(stores, mode, options) {
      const trans = down.transaction(stores, mode, options);
      scopes.set(trans, new Set(stores));
      return trans;
    },
    table(name) {
      const table = down.table(name);
      if (!isSyncedTable(name)) return table;
      return {
        ...table,
        async mutate(req: DBCoreMutateRequest) {
          const scope = scopes.get(req.trans);
          if (scope?.has('syncState')) return table.mutate(req);
          if (!scope?.has('outbox')) {
            throw new OutboxError(`Écriture de « ${name} » hors de la file d'envoi.`);
          }
          if (req.type === 'delete' || req.type === 'deleteRange') {
            throw new OutboxError(`Suppression définitive dans « ${name} » : utiliser un tombstone.`);
          }
          const res = await table.mutate(req);
          const keys: unknown[] = res.results ?? req.keys ?? req.values.map((v: { id: unknown }) => v.id);
          const rows = keys
            .filter((k, i) => typeof k === 'string' && !res.failures[i])
            .map((id) => outboxRow(name, id as string));
          if (rows.length > 0) await down.table('outbox').mutate({ type: 'put', trans: req.trans, values: rows });
          return res;
        },
      };
    },
  };
}

export const outboxMiddleware: Middleware<DBCore> = {
  stack: 'dbcore',
  name: 'outbox',
  create: createOutboxCore,
};
