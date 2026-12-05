import { isCatalogTable, type PulledRow } from '../src/data';
import { PUSH_BATCH, SyncError, type Household, type HouseholdRole, type RemoteChange, type RemoteStore } from '../src/cloud/remote';

type Row = PulledRow & { owner: string; stamp: string };
type Membership = { household: string; role: HouseholdRole; joined: number };

const MAX_MEMBERS = 8;

/**
 * Serveur simulé, mêmes règles que supabase/migrations (push_entities, déclencheur, RLS, fonctions du foyer) :
 * lignes par (propriétaire, kind, id), dernière écriture gagnante stricte, versions en insertion seule, seq global
 * réattribué à chaque écriture, refus des dates à plus de 10 minutes dans le futur, lot atomique de 500 au plus ;
 * propriétaire = l'utilisateur, ou son foyer pour le catalogue ; lecture limitée à ces deux propriétaires.
 * Les opérations du foyer (create, join, leave, remove) jouent le rôle des fonctions SQL, sans les invitations.
 */
export class FakeRemote {
  rows = new Map<string, Row>();
  seq = 0;
  pushes = 0;
  households = new Map<string, string>(); // id → nom
  members = new Map<string, Membership>(); // utilisateur → appartenance
  /** Appelé avant chaque envoi (simulation d'écritures concurrentes, panne). */
  beforePush: (changes: RemoteChange[]) => Promise<void> | void = () => {};
  offline = false;
  private joins = 0;

  constructor(private now: () => Date = () => new Date()) {}

  /** Le serveur vu par un utilisateur connecté. */
  as(user: string): RemoteStore {
    return {
      household: async () => {
        this.checkOnline();
        return this.householdOf(user);
      },
      push: (changes) => this.push(user, changes),
      pull: async (owner, after, limit) => {
        this.checkOnline();
        if (!this.canAccess(user, owner)) return []; // RLS : lignes invisibles
        return [...this.rows.values()]
          .filter((r) => r.owner === owner && r.seq > after)
          .sort((a, b) => a.seq - b.seq)
          .slice(0, limit)
          .map(({ kind, id, data, seq }) => ({ kind, id, data: structuredClone(data), seq }));
      },
    };
  }

  householdOf(user: string): Household | null {
    const m = this.members.get(user);
    return m ? { id: m.household, name: this.households.get(m.household)!, role: m.role } : null;
  }

  createHousehold(user: string, name = 'Maison'): string {
    if (this.members.has(user)) throw new SyncError('server', 'RPE02');
    const id = crypto.randomUUID();
    this.households.set(id, name);
    this.members.set(user, { household: id, role: 'owner', joined: this.joins++ });
    this.moveCatalog(user, id);
    return id;
  }

  join(user: string, household: string): void {
    if (this.members.has(user)) throw new SyncError('server', 'RPE02');
    if (this.memberIds(household).length >= MAX_MEMBERS) throw new SyncError('server', 'RPE06');
    this.members.set(user, { household, role: 'member', joined: this.joins++ });
    this.moveCatalog(user, household);
  }

  /** Départ : promotion du plus ancien ; dernier membre : le catalogue du foyer passe chez lui. */
  leave(user: string): void {
    const m = this.members.get(user);
    if (!m) throw new SyncError('server', 'RPE03');
    this.members.delete(user);
    const rest = this.memberIds(m.household).sort((a, b) => this.members.get(a)!.joined - this.members.get(b)!.joined);
    if (rest.length === 0) {
      this.moveCatalog(m.household, user);
      this.households.delete(m.household);
    } else if (m.role === 'owner' && !rest.some((u) => this.members.get(u)!.role === 'owner')) {
      this.members.get(rest[0]!)!.role = 'owner';
    }
  }

  remove(owner: string, member: string): void {
    const o = this.members.get(owner);
    if (o?.role !== 'owner') throw new SyncError('server', 'RPE04');
    if (member === owner || this.members.get(member)?.household !== o.household) throw new SyncError('server', 'RPE10');
    this.members.delete(member);
  }

  /** Écriture brute (ligne corrompue, autre appareil, ancienne app). */
  inject(owner: string, kind: string, id: string, data: unknown): void {
    this.rows.set(`${owner}:${kind}:${id}`, { owner, kind, id, data, seq: ++this.seq, stamp: '' });
  }

  /** Ligne d'un propriétaire, ou la seule ligne de ce (kind, id) si le propriétaire n'est pas précisé. */
  get(kind: string, id: string, owner?: string): unknown {
    return [...this.rows.values()].find((r) => r.kind === kind && r.id === id && (owner === undefined || r.owner === owner))?.data;
  }

  ownersOf(kind: string, id: string): string[] {
    return [...this.rows.values()].filter((r) => r.kind === kind && r.id === id).map((r) => r.owner);
  }

  private async push(user: string, changes: RemoteChange[]): Promise<void> {
    this.checkOnline();
    if (changes.length > PUSH_BATCH) throw new SyncError('server', 'lot trop grand');
    await this.beforePush(changes);
    const limit = new Date(this.now().getTime() + 10 * 60_000).toISOString();
    const stamped = changes.map((c) => {
      const d = c.data as { updated_at?: string; created_at: string };
      return { ...c, stamp: d.updated_at ?? d.created_at };
    });
    // Lot atomique : tout est vérifié avant d'écrire (déclencheur, RLS).
    for (const c of stamped) {
      if (!this.canAccess(user, c.owner)) throw new SyncError('household', 'RPE03');
      if (c.owner !== user && !isCatalogTable(c.kind)) throw new SyncError('server', 'RPE09');
      if (c.stamp > limit) throw new SyncError('clock', 'horloge en avance');
    }
    this.pushes++;
    for (const c of stamped) this.write(c.owner, c.kind, c.id, c.data, c.stamp);
  }

  private write(owner: string, kind: string, id: string, data: unknown, stamp: string): void {
    const key = `${owner}:${kind}:${id}`;
    const cur = this.rows.get(key);
    if (cur && (kind === 'recipeVersions' || stamp <= cur.stamp)) return;
    this.rows.set(key, { owner, kind, id, data: structuredClone(data), seq: ++this.seq, stamp });
  }

  private moveCatalog(source: string, target: string): void {
    const moved = [...this.rows.values()].filter((r) => r.owner === source && isCatalogTable(r.kind)).sort((a, b) => a.seq - b.seq);
    for (const r of moved) {
      this.write(target, r.kind, r.id, r.data, r.stamp);
      this.rows.delete(`${source}:${r.kind}:${r.id}`);
    }
  }

  private canAccess(user: string, owner: string): boolean {
    return owner === user || owner === this.members.get(user)?.household;
  }

  private memberIds(household: string): string[] {
    return [...this.members].filter(([, m]) => m.household === household).map(([u]) => u);
  }

  private checkOnline(): void {
    if (this.offline) throw new SyncError('network', 'hors ligne');
  }
}
