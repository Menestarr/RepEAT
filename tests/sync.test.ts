import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { syncOnce } from '../src/cloud/engine';
import { SyncError } from '../src/cloud/remote';
import { createScheduler, retryDelay } from '../src/cloud/scheduler';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import { OutboxError } from '../src/data/outbox';
import { AccountMismatchError, type Repos } from '../src/data/repos';
import { buildExport } from '../src/domain/exportFormat';
import type { Food } from '../src/domain/types';
import { FakeRemote } from './fakeRemote';
import { food } from './helpers';

const USER = '00000000-0000-4000-8000-00000000000a';
const OTHER = '00000000-0000-4000-8000-00000000000b';
const RIZ = { name: 'Riz', kcal_100g: 350, prot_100g: 7, carb_100g: 78, fat_100g: 1 };

type Device = { db: RepeatDB; repos: Repos; changes: number };
const opened: RepeatDB[] = [];

async function device(): Promise<Device> {
  const db = new RepeatDB(`sync-${crypto.randomUUID()}`);
  const repos = createDexieRepos(db, 'test');
  await db.open();
  opened.push(db);
  const d: Device = { db, repos, changes: 0 };
  repos.onChange(() => d.changes++);
  return d;
}

const sync = (d: Device, remote: FakeRemote, user = USER) => syncOnce(d.repos.sync, remote.as(user), user, () => new Date().toISOString());

/** Récupération seule, sans envoi (personnel de USER). */
const pullOnly = async (d: Device, remote: FakeRemote) =>
  d.repos.sync.applyPulled(USER, USER, await remote.as(USER).pull(USER, await d.repos.sync.cursor(USER), 1000));

async function outboxKeys(d: Device): Promise<string[]> {
  return (await d.db.outbox.toArray()).map((r) => r.key).sort();
}

afterEach(async () => {
  vi.useRealTimers();
  for (const db of opened.splice(0)) await db.delete();
});

describe("file d'envoi", () => {
  it('chaque écriture des repositories entre dans la file, import compris', async () => {
    const d = await device();
    const riz = await d.repos.foods.create(RIZ);
    const ciq = await d.repos.foods.fromCiqual({
      code: '1', name: 'Pomme', norm: '', kcal: 50, prot: 0, carb: 12, fat: 0, flags: 0, ssgrp: '0',
    });
    const gen = await d.repos.foods.fromGeneric({ code: 'skyr', name: 'Skyr', norm: '', kcal: 60, prot: 10, carb: 4, fat: 0 });
    const { recipe, version } = await d.repos.recipes.create({ name: 'Bol', category: 'plat' }, [
      { food_id: riz.id, quantity: 100, unit: 'g' },
    ]);
    const phase = await d.repos.phases.create({ name: 'Sèche', kcal_target: 1900, start_date: '2026-11-01' });
    const day = await d.repos.days.create('2026-11-05', 1900, []);
    const tpl = await d.repos.templates.create('Semaine', []);
    expect(await outboxKeys(d)).toEqual(
      [
        `foods:${riz.id}`,
        `foods:${ciq.id}`,
        `foods:${gen.id}`,
        `recipes:${recipe.id}`,
        `recipeVersions:${version.id}`,
        `phases:${phase.id}`,
        `days:${day.id}`,
        `templates:${tpl.id}`,
      ].sort(),
    );

    const other = await device();
    const imported = food({ id: crypto.randomUUID() });
    await other.repos.backup.apply(
      buildExport('catalog', { foods: [imported], recipes: [], recipeVersions: [], phases: [], days: [], templates: [], settings: {} }, 'test', ''),
    );
    expect(await outboxKeys(other)).toEqual([`foods:${imported.id}`]);
  });

  it('brouillons et réglages ne sont jamais mis en file', async () => {
    const d = await device();
    await d.repos.drafts.put({ id: 'dr1', name: 'X', category: 'plat', lines: [], updated_at: '2026-11-01T00:00:00.000Z' } as never);
    await d.repos.settings.set({ last_full_export_at: '2026-11-01T00:00:00.000Z' });
    await d.repos.drafts.remove('dr1');
    expect(await d.db.outbox.count()).toBe(0);
  });

  it("écrite dans la même transaction que l'entité : annulée avec elle", async () => {
    const d = await device();
    const f = food({ id: crypto.randomUUID() });
    await expect(
      d.db.transaction('rw', ['foods', 'outbox'], async () => {
        await d.db.foods.put(f);
        expect(await d.db.outbox.get(`foods:${f.id}`)).toBeDefined();
        throw new Error('panne');
      }),
    ).rejects.toThrow('panne');
    expect(await d.db.foods.get(f.id)).toBeUndefined();
    expect(await d.db.outbox.count()).toBe(0);
  });

  it('écriture hors file ou suppression définitive : refusées', async () => {
    const d = await device();
    const f = food({ id: crypto.randomUUID() });
    await expect(d.db.foods.put(f)).rejects.toThrow(OutboxError);
    await expect(d.db.transaction('rw', ['foods', 'outbox'], () => d.db.foods.delete(f.id))).rejects.toThrow(OutboxError);
    expect(await d.db.foods.count()).toBe(0);
  });
});

describe('synchronisation', () => {
  it('première connexion : tout part, un second appareil reçoit tout et notifie l’UI', async () => {
    const remote = new FakeRemote();
    const a = await device();
    const riz = await a.repos.foods.create(RIZ);
    await a.repos.recipes.create({ name: 'Bol', category: 'plat' }, [{ food_id: riz.id, quantity: 100, unit: 'g' }]);
    await a.repos.phases.create({ name: 'Sèche', kcal_target: 1900, start_date: '2026-11-01' });
    await a.db.transaction('rw', ['outbox'], () => a.db.outbox.clear()); // données antérieures au compte

    const report = await sync(a, remote);
    expect(report.pushed).toBe(4);
    expect(remote.rows.size).toBe(4);
    expect(await a.db.outbox.count()).toBe(0);
    expect((await a.repos.sync.status()).lastSuccessAt).not.toBeNull();

    const b = await device();
    await sync(b, remote);
    expect(b.changes).toBeGreaterThan(0);
    expect((await b.repos.foods.list()).map((f) => f.name)).toEqual(['Riz']);
    expect((await b.repos.recipes.currents()).size).toBe(1);
    expect(await b.db.outbox.count()).toBe(0);
    expect(await b.repos.sync.cursor(USER)).toBe(remote.seq);
  });

  it('deux appareils convergent : dernière écriture gagnante, tombstones propagés', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-01T10:00:00Z'));
    const remote = new FakeRemote();
    const a = await device();
    const b = await device();
    const p = await a.repos.phases.create({ name: 'Sèche', kcal_target: 1900, start_date: '2026-11-01' });
    await sync(a, remote);
    await sync(b, remote);

    vi.setSystemTime(new Date('2026-11-01T11:00:00Z'));
    await a.repos.phases.update(p.id, { kcal_target: 2000 });
    vi.setSystemTime(new Date('2026-11-01T12:00:00Z'));
    await b.repos.phases.update(p.id, { kcal_target: 2100 });
    await sync(b, remote);
    await sync(a, remote); // la modification de A, plus ancienne, est ignorée par le serveur puis remplacée
    expect((await a.repos.phases.list())[0]?.kcal_target).toBe(2100);
    expect((await b.repos.phases.list())[0]?.kcal_target).toBe(2100);

    vi.setSystemTime(new Date('2026-11-01T13:00:00Z'));
    await a.repos.phases.remove(p.id);
    await sync(a, remote);
    await sync(b, remote);
    expect(await b.repos.phases.list()).toEqual([]);
    expect((await b.db.phases.get(p.id))?.deleted_at).toBe('2026-11-01T13:00:00.000Z');
  });

  it("à date égale, le serveur gagne sur l'appareil", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-01T10:00:00Z'));
    const remote = new FakeRemote();
    const a = await device();
    const b = await device();
    const p = await a.repos.phases.create({ name: 'Sèche', kcal_target: 1900, start_date: '2026-11-01' });
    await sync(a, remote);
    await sync(b, remote);
    vi.setSystemTime(new Date('2026-11-01T11:00:00Z'));
    await a.repos.phases.update(p.id, { name: 'A' });
    await b.repos.phases.update(p.id, { name: 'B' });
    await sync(a, remote);
    // Récupération avant l'envoi : la modification de B, en attente et de même date, cède.
    await pullOnly(b, remote);
    expect((await b.repos.phases.list())[0]?.name).toBe('A');
    expect(await b.db.outbox.count()).toBe(0);
    await sync(b, remote);
    await sync(a, remote);
    expect((await a.repos.phases.list())[0]?.name).toBe('A');
    expect((await b.repos.phases.list())[0]?.name).toBe('A');
    expect(await b.db.outbox.count()).toBe(0);
  });

  it('modification locale plus récente en attente : gardée, puis envoyée', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-01T10:00:00Z'));
    const remote = new FakeRemote();
    const a = await device();
    const p = await a.repos.phases.create({ name: 'Sèche', kcal_target: 1900, start_date: '2026-11-01' });
    await sync(a, remote);
    // Le serveur reçoit une écriture plus ancienne que la modification locale à venir.
    remote.inject(USER, 'phases', p.id, { ...(remote.get('phases', p.id) as object), name: 'Serveur', updated_at: '2026-11-01T10:30:00.000Z' });
    vi.setSystemTime(new Date('2026-11-01T11:00:00Z'));
    await a.repos.phases.update(p.id, { name: 'Local' });
    await pullOnly(a, remote);
    expect((await a.repos.phases.list())[0]?.name).toBe('Local');
    expect(await outboxKeys(a)).toEqual([`phases:${p.id}`]);
    await sync(a, remote);
    expect((remote.get('phases', p.id) as { name: string }).name).toBe('Local');
  });

  it("retirée de la file seulement si l'entité n'a pas changé pendant l'envoi", async () => {
    const remote = new FakeRemote();
    const a = await device();
    const p = await a.repos.phases.create({ name: 'Sèche', kcal_target: 1900, start_date: '2026-11-01' });
    let edited = false;
    remote.beforePush = async () => {
      if (edited) return;
      edited = true;
      await a.repos.phases.update(p.id, { name: 'Pendant' });
    };
    await sync(a, remote);
    // Second tour : la modification faite pendant le premier envoi est partie à son tour.
    expect(remote.pushes).toBe(2);
    expect((remote.get('phases', p.id) as { name: string }).name).toBe('Pendant');
    expect(await a.db.outbox.count()).toBe(0);
  });

  it('versions de recettes immuables des deux côtés', async () => {
    const remote = new FakeRemote();
    const a = await device();
    const riz = await a.repos.foods.create(RIZ);
    const { version } = await a.repos.recipes.create({ name: 'Bol', category: 'plat' }, [{ food_id: riz.id, quantity: 100, unit: 'g' }]);
    await sync(a, remote);
    const altered = { ...version, lines: [{ ...version.lines[0]!, quantity: 999 }] };
    await remote.as(USER).push([{ owner: USER, kind: 'recipeVersions', id: version.id, data: altered }]);
    expect((remote.get('recipeVersions', version.id) as typeof version).lines[0]?.quantity).toBe(100);
    remote.inject(USER, 'recipeVersions', version.id, altered);
    await sync(a, remote);
    expect((await a.db.recipeVersions.get(version.id))?.lines[0]?.quantity).toBe(100);
  });

  it('journées en double sur une date : une seule gardée partout, tombstone envoyé', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-05T08:00:00Z'));
    const remote = new FakeRemote();
    const a = await device();
    const b = await device();
    await a.repos.days.create('2026-11-05', 1900, []);
    vi.setSystemTime(new Date('2026-11-05T09:00:00Z'));
    const newer = await b.repos.days.create('2026-11-05', 1900, []);
    vi.setSystemTime(new Date('2026-11-05T10:00:00Z'));
    await sync(a, remote);
    const report = await sync(b, remote);
    expect(report.dayDateConflicts).toBe(1);
    await sync(a, remote);
    for (const d of [a, b]) {
      const alive = await d.repos.days.list();
      expect(alive.map((x) => x.id)).toEqual([newer.id]);
      expect(await d.db.days.count()).toBe(2);
      expect(await d.db.outbox.count()).toBe(0);
    }
    expect([...remote.rows.values()].filter((r) => r.kind === 'days' && (r.data as { deleted_at?: string }).deleted_at)).toHaveLength(1);
  });

  it("changement de compte refusé sans effacement, jamais de mélange", async () => {
    const remote = new FakeRemote();
    const a = await device();
    await a.repos.foods.create(RIZ);
    await sync(a, remote, USER);
    const other = new FakeRemote();
    await expect(sync(a, other, OTHER)).rejects.toThrow(AccountMismatchError);
    expect(other.rows.size).toBe(0);
    expect((await a.repos.sync.status()).userId).toBe(USER);
    expect(await a.repos.foods.list()).toHaveLength(1);

    await a.repos.sync.eraseAll();
    expect(await a.repos.foods.list()).toHaveLength(0);
    await sync(a, other, OTHER);
    expect((await a.repos.sync.status()).userId).toBe(OTHER);
    expect(other.rows.size).toBe(0);
  });

  it('appareil sans données : liaison à un autre compte acceptée', async () => {
    const a = await device();
    await sync(a, new FakeRemote(), USER);
    await sync(a, new FakeRemote(), OTHER);
    expect((await a.repos.sync.status()).userId).toBe(OTHER);
  });

  it('récupération concurrente avec un changement de compte : annulée', async () => {
    const remote = new FakeRemote();
    const a = await device();
    await sync(a, remote, USER);
    remote.inject(USER, 'foods', crypto.randomUUID(), food());
    await expect(a.repos.sync.applyPulled(OTHER, OTHER, await remote.as(USER).pull(USER, 0, 1000))).rejects.toThrow(AccountMismatchError);
    expect(await a.db.foods.count()).toBe(0);
  });

  it('ligne invalide : ignorée, signalée, le curseur avance', async () => {
    const remote = new FakeRemote();
    const a = await device();
    const good = food({ id: crypto.randomUUID(), name: 'Bon' });
    remote.inject(USER, 'foods', crypto.randomUUID(), { id: 'x', name: 42 });
    remote.inject(USER, 'settings', crypto.randomUUID(), {});
    remote.inject(USER, 'foods', crypto.randomUUID(), food({ id: crypto.randomUUID() })); // id incohérent
    remote.inject(USER, 'foods', good.id, good);
    const report = await sync(a, remote);
    expect(report.invalid).toHaveLength(3);
    expect((await a.repos.foods.list()).map((f: Food) => f.name)).toEqual(['Bon']);
    expect(await a.repos.sync.cursor(USER)).toBe(remote.seq);
  });

  it("entité non envoyable (identifiant non standard) : comptée, gardée localement, n'empêche pas l'envoi", async () => {
    const remote = new FakeRemote();
    const a = await device();
    const bad = food({ id: 'f-maison' });
    await a.repos.backup.apply(
      buildExport('catalog', { foods: [bad], recipes: [], recipeVersions: [], phases: [], days: [], templates: [], settings: {} }, 'test', ''),
    );
    const ok = await a.repos.foods.create(RIZ);
    await sync(a, remote);
    expect([...remote.rows.keys()]).toEqual([`${USER}:foods:${ok.id}`]);
    expect((await a.repos.sync.status()).rejected).toBe(1);
    expect(await a.db.foods.get('f-maison')).toBeDefined();
  });

  it("horloge en avance : refus, la file est gardée", async () => {
    const remote = new FakeRemote(() => new Date('2026-11-01T10:00:00Z'));
    const a = await device();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-01T10:30:00Z'));
    await a.repos.phases.create({ name: 'Sèche', kcal_target: 1900, start_date: '2026-11-01' });
    const err = await sync(a, remote).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncError);
    expect((err as SyncError).kind).toBe('clock');
    expect(await a.db.outbox.count()).toBe(1);
  });

  it('pagination : plus de 500 envois et de 1000 lignes reçues', async () => {
    const remote = new FakeRemote();
    const a = await device();
    const foods = Array.from({ length: 1201 }, (_, i) => food({ id: crypto.randomUUID(), name: `A${i}` }));
    await a.repos.backup.apply(
      buildExport('catalog', { foods, recipes: [], recipeVersions: [], phases: [], days: [], templates: [], settings: {} }, 'test', ''),
    );
    await sync(a, remote);
    expect(remote.pushes).toBe(3);
    const b = await device();
    await sync(b, remote);
    expect(await b.db.foods.count()).toBe(1201);
  });
});

describe('déclencheurs', () => {
  it('attente exponentielle de 2 s à 5 min', () => {
    expect([1, 2, 3, 8, 9, 20].map(retryDelay)).toEqual([2000, 4000, 8000, 256000, 300000, 300000]);
  });

  it('une seule synchronisation à la fois, demandes groupées, anti-rebond, nouvel essai', async () => {
    vi.useFakeTimers();
    let calls = 0;
    let release: () => void = () => {};
    let fail = false;
    const errors: number[] = [];
    const s = createScheduler({
      run: () => {
        calls++;
        if (fail) return Promise.reject(new SyncError('network', 'x'));
        return new Promise<void>((r) => (release = r));
      },
      retryable: (e) => e instanceof SyncError && e.kind === 'network',
      onError: (_e, n) => errors.push(n),
    });
    const first = s.now();
    void s.now();
    void s.now();
    expect(calls).toBe(1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(2); // demandes pendant la synchronisation : une seule de plus
    release();
    await first;

    s.soon();
    await vi.advanceTimersByTimeAsync(1500);
    s.soon();
    await vi.advanceTimersByTimeAsync(1500);
    expect(calls).toBe(2);
    await vi.advanceTimersByTimeAsync(500);
    expect(calls).toBe(3);
    release();
    await vi.advanceTimersByTimeAsync(0);

    fail = true;
    await s.now();
    expect(errors).toEqual([1]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(errors).toEqual([1, 2]);
    await vi.advanceTimersByTimeAsync(4000);
    expect(errors).toEqual([1, 2, 3]);
    await s.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(errors).toEqual([1, 2, 3]);
  });
});
