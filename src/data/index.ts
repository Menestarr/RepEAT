import { RepeatDB } from './db';
import { createDexieRepos } from './dexieRepos';
import type { Repos } from './repos';

export type * from './repos';
export { AccountMismatchError } from './repos';
export { isCatalogTable, type SyncedTable } from './db';

let instance: Repos | null = null;

/** Repositories de l'application (base IndexedDB « repeat »). */
export function repos(): Repos {
  instance ??= createDexieRepos(new RepeatDB());
  return instance;
}
