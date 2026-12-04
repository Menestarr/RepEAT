import type { PulledRow } from '../src/data';
import { PUSH_BATCH, SyncError, type RemoteChange, type RemoteStore } from '../src/cloud/remote';

type Row = PulledRow & { stamp: string };

/**
 * Serveur simulé, même sémantique que supabase/migrations (push_entities, déclencheur) :
 * dernière écriture gagnante stricte, versions en insertion seule, seq réattribué à chaque écriture,
 * refus des dates à plus de 10 minutes dans le futur, lot atomique de 500 au plus.
 */
export class FakeRemote implements RemoteStore {
  rows = new Map<string, Row>();
  seq = 0;
  pushes = 0;
  /** Appelé avant chaque envoi (simulation d'écritures concurrentes, panne). */
  beforePush: (changes: RemoteChange[]) => Promise<void> | void = () => {};
  offline = false;

  constructor(private now: () => Date = () => new Date()) {}

  async push(changes: RemoteChange[]): Promise<void> {
    if (this.offline) throw new SyncError('network', 'hors ligne');
    if (changes.length > PUSH_BATCH) throw new SyncError('server', 'lot trop grand');
    await this.beforePush(changes);
    const limit = new Date(this.now().getTime() + 10 * 60_000).toISOString();
    const stamped = changes.map((c) => {
      const d = c.data as { updated_at?: string; created_at: string };
      return { ...c, stamp: d.updated_at ?? d.created_at };
    });
    if (stamped.some((c) => c.stamp > limit)) throw new SyncError('clock', 'horloge en avance');
    this.pushes++;
    for (const c of stamped) {
      const key = `${c.kind}:${c.id}`;
      const cur = this.rows.get(key);
      if (cur && (c.kind === 'recipeVersions' || c.stamp <= cur.stamp)) continue;
      this.rows.set(key, { kind: c.kind, id: c.id, data: structuredClone(c.data), seq: ++this.seq, stamp: c.stamp });
    }
  }

  async pull(after: number, limit: number): Promise<PulledRow[]> {
    if (this.offline) throw new SyncError('network', 'hors ligne');
    return [...this.rows.values()]
      .filter((r) => r.seq > after)
      .sort((a, b) => a.seq - b.seq)
      .slice(0, limit)
      .map(({ kind, id, data, seq }) => ({ kind, id, data: structuredClone(data), seq }));
  }

  /** Écriture brute (ligne corrompue, autre appareil). */
  inject(kind: string, id: string, data: unknown): void {
    this.rows.set(`${kind}:${id}`, { kind, id, data, seq: ++this.seq, stamp: '' });
  }

  get(kind: string, id: string): unknown {
    return this.rows.get(`${kind}:${id}`)?.data;
  }
}
