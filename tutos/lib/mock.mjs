// Serveur Supabase simulé pour les tutoriels : authentification par code, synchronisation (push_entities, lecture
// de `entities`), foyer, partage des journées, rappel, base commune des produits, Edge Functions. Les requêtes vers
// l'URL de démonstration sont interceptées par Playwright (page.route) : rien ne sort de la machine.
// Seul ce que les tutoriels montrent est simulé ; un appel inconnu est signalé et reçoit `null`.

export const SUPABASE_URL = 'https://demo.supabase.co';
const CATALOG = new Set(['foods', 'recipes', 'recipeVersions', 'foodGroups', 'cookingModes']);

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

export class MockSupabase {
  /**
   * @param {object} o
   * @param {{ id: string, email: string, created_at?: string }} o.user
   * @param {{ kind: string, id: string, data: unknown }[]} o.rows  données du compte (seed.ts)
   * @param {{ id: string, name: string, role: 'owner'|'member' } | null} [o.household]
   * @param {object[]} [o.members]   membres du foyer (user_id, display_name, role, joined_at)
   * @param {object[]} [o.sharedDays] journées partagées des autres membres (user_id, data)
   * @param {object[]} [o.sharing]   partage des journées par membre (user_id, display_name, enabled)
   * @param {object} [o.functions]   réponses des Edge Functions : { 'off-product': (body) => …, 'reel-recipe': … }
   * @param {object[]} [o.products]  base commune (search_products)
   * @param {number} o.now           horloge virtuelle (ms), pour expires_at
   */
  constructor(o) {
    this.o = o;
    this.user = { aud: 'authenticated', role: 'authenticated', created_at: '2026-10-01T09:00:00Z', ...o.user };
    this.seq = 0;
    this.entities = [];
    this.household = o.household ?? null;
    this.members = o.members ?? [];
    this.sharing = o.sharing ?? [];
    this.sharedDays = o.sharedDays ?? [];
    this.profiles = new Map(o.profiles ?? []);
    this.push = null;
    this.consented = o.consented ?? true;
    this.calls = [];
    this.unknown = [];
    for (const r of o.rows) this.store(this.ownerOf(r.kind), r.kind, r.id, r.data);
  }

  ownerOf(kind) {
    return this.household && CATALOG.has(kind) ? this.household.id : this.user.id;
  }

  store(owner, kind, id, data) {
    this.entities = this.entities.filter((e) => !(e.owner === owner && e.kind === kind && e.id === id));
    this.entities.push({ owner, kind, id, data, seq: ++this.seq });
  }

  /** Session telle que l'enregistre supabase-js (clé sb-demo-auth-token). */
  session() {
    const exp = Math.floor(this.o.now / 1000) + 30 * 24 * 3600;
    const jwt = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: this.user.id, email: this.user.email, role: 'authenticated', aud: 'authenticated', exp })}.demo`;
    return { access_token: jwt, token_type: 'bearer', expires_in: 30 * 24 * 3600, expires_at: exp, refresh_token: 'demo-refresh', user: this.user };
  }

  async handle(route) {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
      'access-control-expose-headers': 'content-range,x-supabase-api-version',
    };
    const json = (body, status = 200) =>
      route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: body === undefined ? '' : JSON.stringify(body) });
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    let body;
    try {
      body = req.postData() ? JSON.parse(req.postData()) : null;
    } catch {
      body = null;
    }
    this.calls.push({ method, path, body });

    // ---------- Auth ----------
    if (path === '/auth/v1/otp') return json({});
    if (path === '/auth/v1/verify') return json(this.session());
    if (path === '/auth/v1/token') return json(this.session());
    if (path === '/auth/v1/user') return json(this.user);
    if (path === '/auth/v1/logout') return route.fulfill({ status: 204, headers: cors });

    // ---------- RPC ----------
    const rpc = /^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(path);
    if (rpc) {
      const fn = rpc[1];
      const handler = this.rpcs[fn];
      if (!handler) {
        this.unknown.push(fn);
        return json(null);
      }
      const out = await handler.call(this, body ?? {});
      if (out && out.__error) return json(out.__error, out.status ?? 400);
      return json(out ?? null);
    }

    // ---------- Tables ----------
    if (path === '/rest/v1/entities' && method === 'GET') {
      const q = (k) => url.searchParams.get(k);
      const owner = q('owner_id')?.replace(/^eq\./, '');
      const after = Number(q('seq')?.replace(/^gt\./, '') ?? -1);
      const kind = q('kind')?.replace(/^eq\./, '');
      const ids = q('id')?.replace(/^in\.\(|\)$/g, '').split(',').map((s) => s.replace(/"/g, ''));
      let rows = this.entities.filter((e) => e.owner === owner && (q('seq') ? e.seq > after : true));
      if (kind) rows = rows.filter((e) => e.kind === kind);
      if (ids) rows = rows.filter((e) => ids.includes(e.id));
      rows.sort((a, b) => a.seq - b.seq);
      const limit = Number(q('limit') ?? 1000);
      return json(rows.slice(0, limit).map((e) => ({ kind: e.kind, id: e.id, data: e.data, seq: e.seq })));
    }
    if (path === '/rest/v1/profiles') {
      const uid = url.searchParams.get('user_id')?.replace(/^eq\./, '');
      if (method === 'GET') {
        const name = this.profiles.get(uid);
        return json(name ? [{ display_name: name }] : []);
      }
      if (method === 'POST') {
        this.profiles.set(body.user_id, body.display_name);
        return route.fulfill({ status: 201, headers: cors });
      }
      if (method === 'DELETE') {
        this.profiles.delete(uid);
        return route.fulfill({ status: 204, headers: cors });
      }
    }

    // Unité d'un produit de la base commune, lue avant de proposer une correction (v1.26).
    if (path === '/rest/v1/products' && method === 'GET') {
      const code = url.searchParams.get('barcode')?.replace(/^eq\./, '');
      return json((this.o.products ?? []).filter((p) => p.barcode === code));
    }

    // ---------- Edge Functions ----------
    const fn = /^\/functions\/v1\/([a-z-]+)$/.exec(path);
    if (fn) {
      // Réglages demande le statut d'administrateur : jamais dans les tutoriels.
      const defaults = { 'reel-admin': () => ({ admin: false }) };
      const f = this.o.functions?.[fn[1]] ?? defaults[fn[1]];
      if (!f) {
        this.unknown.push(`functions/${fn[1]}`);
        return json({ error: 'server', message: 'Indisponible dans la démo.' }, 500);
      }
      const out = await f(body ?? {}, { sleep: (ms) => (this.sleep ? this.sleep(ms) : Promise.resolve()) });
      if (out instanceof Buffer) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'video/mp4' }, body: out });
      return json(out);
    }

    this.unknown.push(`${method} ${path}`);
    return json(null, 404);
  }

  rpcs = {
    my_privacy_consent() {
      return this.consented ? this.o.privacyVersion : null;
    },
    accept_privacy() {
      this.consented = true;
      return null;
    },
    my_household() {
      return this.household;
    },
    push_entities({ changes }) {
      for (const c of changes) this.store(c.owner, c.kind, c.id, c.data);
      return null;
    },
    household_members() {
      return this.members;
    },
    create_household({ name }) {
      this.household = { id: this.o.householdId, name, role: 'owner' };
      this.members = [{ user_id: this.user.id, display_name: this.profiles.get(this.user.id) ?? null, role: 'owner', joined_at: '2026-12-16T11:00:00Z' }];
      // Catalogue rattaché au foyer, comme le fait le serveur (migration 2).
      for (const e of this.entities) if (CATALOG.has(e.kind) && e.owner === this.user.id) e.owner = this.household.id;
      return null;
    },
    rename_household({ name }) {
      if (this.household) this.household.name = name;
      return null;
    },
    create_invite() {
      return { code: this.o.inviteCode ?? 'K7RQM4TWXA', expires_at: '2026-12-23T11:00:00Z' };
    },
    join_household() {
      this.household = this.o.joinHousehold;
      this.members = this.o.joinMembers ?? this.members;
      return true;
    },
    leave_household() {
      this.household = null;
      return null;
    },
    remove_member({ member }) {
      this.members = this.members.filter((m) => m.user_id !== member);
      return null;
    },
    set_day_sharing({ enabled }) {
      const me = this.sharing.find((s) => s.user_id === this.user.id);
      if (me) me.enabled = enabled;
      else this.sharing.push({ user_id: this.user.id, display_name: this.profiles.get(this.user.id) ?? null, enabled });
      return null;
    },
    household_day_sharing() {
      return this.sharing.filter((s) => s.enabled !== false);
    },
    // Comme le serveur : rien tant que l'on ne partage pas soi-même (réciprocité), jamais ses propres journées.
    household_shared_days({ from_date, to_date }) {
      if (!this.sharing.some((s) => s.user_id === this.user.id && s.enabled !== false)) return [];
      return this.sharedDays.filter((d) => d.user_id !== this.user.id && d.data.date >= from_date && d.data.date <= to_date);
    },
    reel_import_allowed() {
      return this.o.reelAllowed ?? true;
    },
    is_admin() {
      return false;
    },
    my_push_subscription() {
      return this.push;
    },
    save_push_subscription(args) {
      this.push = { remind_at: args.remind_at, time_zone: args.time_zone };
      return null;
    },
    delete_push_subscription() {
      this.push = null;
      return null;
    },
    search_products({ q }) {
      const n = q.toLowerCase();
      return (this.o.products ?? []).filter((p) => p.name.toLowerCase().includes(n));
    },
    note_product() {
      return null;
    },
    propose_product() {
      return 'proposed';
    },
  };
}
