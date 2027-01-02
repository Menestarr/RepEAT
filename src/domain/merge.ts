import type { Day, DayEntry } from './types';

/** Règles de fusion de la synchronisation (SPEC v1.5 §3.5). */

/** Sérialisation canonique (clés triées) pour comparer deux entités. */
export function canonical(x: unknown): string {
  return JSON.stringify(x, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/** Empreinte des entrées d'une journée (FNV-1a, deux passes de 32 bits). */
export function entriesHash(entries: readonly DayEntry[]): string {
  const s = canonical(entries);
  const pass = (seed: number) => {
    let h = seed;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    return (h >>> 0).toString(16).padStart(8, '0');
  };
  return pass(0x811c9dc5) + pass(0x1b873593);
}

/** Journée en brouillon générée par la semaine type et jamais retouchée (v1.27). */
export function isUntouched(d: Day): boolean {
  return d.status === 'draft' && d.week_hash !== undefined && d.week_hash === entriesHash(d.entries);
}

/**
 * Une seule journée non supprimée par date : en cas de doublon (deux appareils ont créé la même date),
 * une journée saisie ou retouchée passe avant une journée générée intacte (v1.27), puis la plus récente (updated_at,
 * puis id) ; les autres reçoivent un tombstone.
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
    list.sort((a, b) => Number(isUntouched(a)) - Number(isUntouched(b)) || (a.updated_at !== b.updated_at ? (a.updated_at < b.updated_at ? 1 : -1) : a.id < b.id ? 1 : -1));
    for (const loser of list.slice(1)) {
      conflicts++;
      extra.push({ ...loser, deleted_at: now, updated_at: now });
    }
  }
  return { extra, conflicts };
}
