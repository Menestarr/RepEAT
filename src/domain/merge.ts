import type { Day } from './types';

/** Règles de fusion de la synchronisation (SPEC v1.5 §3.5). */

/** Sérialisation canonique (clés triées) pour comparer deux entités. */
export function canonical(x: unknown): string {
  return JSON.stringify(x, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/**
 * Une seule journée non supprimée par date : en cas de doublon (deux appareils ont créé la même date),
 * la plus récente (updated_at, puis id) est conservée, les autres reçoivent un tombstone.
 */
export function resolveDayDates(local: Day[], puts: Day[], now: string): { extra: Day[]; conflicts: number } {
  const final = new Map(local.map((d) => [d.id, d]));
  for (const d of puts) final.set(d.id, d);
  const byDate = new Map<string, Day[]>();
  for (const d of final.values()) {
    if (d.deleted_at) continue;
    const list = byDate.get(d.date) ?? [];
    list.push(d);
    byDate.set(d.date, list);
  }
  const extra: Day[] = [];
  let conflicts = 0;
  for (const list of byDate.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => (a.updated_at !== b.updated_at ? (a.updated_at < b.updated_at ? 1 : -1) : a.id < b.id ? 1 : -1));
    for (const loser of list.slice(1)) {
      conflicts++;
      extra.push({ ...loser, deleted_at: now, updated_at: now });
    }
  }
  return { extra, conflicts };
}
