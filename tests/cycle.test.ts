import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { syncOnce } from '../src/cloud/engine';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import { DataError, type Repos } from '../src/data/repos';
import {
  CYCLE_PHASES,
  cycleDayAt,
  phaseRanges,
  validateCycleLength,
  validatePeriodStart,
} from '../src/domain/cycle';
import { ANTIOXIDANTS, PHASE_ADVICE } from '../src/domain/cycleAdvice';
import { entityError } from '../src/domain/entities';
import { FakeRemote } from './fakeRemote';
import { T0, food } from './helpers';

const USER = '00000000-0000-4000-8000-00000000000a';
const TODAY = '2026-12-05';
const CONSENT = '2026-12-09';

const opened: RepeatDB[] = [];

async function open(name = `cycle-${crypto.randomUUID()}`): Promise<{ db: RepeatDB; repos: Repos }> {
  const db = new RepeatDB(name);
  const repos = createDexieRepos(db);
  await db.open();
  opened.push(db);
  return { db, repos };
}

afterEach(async () => {
  for (const db of opened.splice(0)) await db.delete();
});

describe('phases du cycle', () => {
  it('cycle de 28 jours : bornes du document (J14 à l’ovulation)', () => {
    expect(phaseRanges(28)).toEqual([
      { phase: 'menstruelle', from: 1, to: 6 },
      { phase: 'folliculaire', from: 7, to: 13 },
      { phase: 'ovulatoire', from: 14, to: 19 },
      { phase: 'luteale', from: 20, to: 28 },
    ]);
  });

  it('autre durée : phase lutéale de 14 jours après l’ovulation, la phase folliculaire absorbe l’écart', () => {
    expect(phaseRanges(35)).toEqual([
      { phase: 'menstruelle', from: 1, to: 6 },
      { phase: 'folliculaire', from: 7, to: 20 },
      { phase: 'ovulatoire', from: 21, to: 26 },
      { phase: 'luteale', from: 27, to: 35 },
    ]);
    // 21 jours : pas de phase folliculaire après les règles.
    expect(phaseRanges(21).map((r) => r.phase)).toEqual(['menstruelle', 'ovulatoire', 'luteale']);
    expect(phaseRanges(21)[1]).toEqual({ phase: 'ovulatoire', from: 7, to: 12 });
  });

  it('cycle mesuré très court : ovulation pas avant J7, chaque jour a une phase', () => {
    const ranges = phaseRanges(15);
    expect(ranges[0]).toEqual({ phase: 'menstruelle', from: 1, to: 6 });
    expect(ranges.at(-1)).toEqual({ phase: 'luteale', from: 13, to: 15 });
  });

  it('avant le premier début saisi : aucune phase', () => {
    expect(cycleDayAt(['2026-11-10'], 28, '2026-11-09')).toBeNull();
    expect(cycleDayAt([], 28, '2026-11-09')).toBeNull();
  });

  it('cycle en cours : jour et phase d’après la durée déclarée', () => {
    const starts = ['2026-11-10'];
    expect(cycleDayAt(starts, 28, '2026-11-10')).toMatchObject({ day: 1, phase: 'menstruelle', status: 'ok', measured: false });
    expect(cycleDayAt(starts, 28, '2026-11-16')?.phase).toBe('folliculaire');
    expect(cycleDayAt(starts, 28, '2026-11-23')).toMatchObject({ day: 14, phase: 'ovulatoire' });
    expect(cycleDayAt(starts, 28, '2026-11-29')).toMatchObject({ day: 20, phase: 'luteale', next_start: '2026-12-08' });
    expect(cycleDayAt(starts, 28, '2026-12-07')).toMatchObject({ day: 28, phase: 'luteale', status: 'ok' });
  });

  it('cycle terminé : durée réelle entre deux débuts saisis, quelle que soit la durée déclarée', () => {
    const starts = ['2026-10-01', '2026-11-02']; // 32 jours
    const d = cycleDayAt(starts, 28, '2026-10-19'); // J19 : ovulation dès J18 sur 32 jours
    expect(d).toMatchObject({ day: 19, length: 32, measured: true, phase: 'ovulatoire', next_start: '2026-11-02' });
    expect(cycleDayAt(starts, 28, '2026-11-02')).toMatchObject({ day: 1, start: '2026-11-02', phase: 'menstruelle' });
  });

  it('règles en retard, puis données trop anciennes', () => {
    expect(cycleDayAt(['2026-11-01'], 28, '2026-11-30')).toMatchObject({ day: 30, phase: 'luteale', status: 'late' });
    expect(cycleDayAt(['2026-11-01'], 28, '2026-12-26')).toMatchObject({ day: 56, phase: 'luteale', status: 'late' });
    expect(cycleDayAt(['2026-11-01'], 28, '2026-12-27')).toMatchObject({ day: 57, phase: null, status: 'stale' });
  });

  it('doublons et dates invalides ignorés, ordre indifférent', () => {
    expect(cycleDayAt(['2026-11-02', 'x', '2026-10-01', '2026-11-02'], 28, '2026-11-03')).toMatchObject({ day: 2, start: '2026-11-02' });
  });

  it('validation', () => {
    expect(validateCycleLength(28)).toBeNull();
    expect(validateCycleLength(20)).not.toBeNull();
    expect(validateCycleLength(46)).not.toBeNull();
    expect(validateCycleLength(28.5)).not.toBeNull();
    expect(validatePeriodStart(TODAY, TODAY)).toBeNull();
    expect(validatePeriodStart('2026-12-06', TODAY)).toMatch(/futur/);
    expect(validatePeriodStart('2026-02-30', TODAY)).toMatch(/invalide/);
  });
});

describe('repères alimentaires', () => {
  it('chaque phase a ses groupes, la phase lutéale ses aliments à limiter', () => {
    for (const p of CYCLE_PHASES) {
      expect(PHASE_ADVICE[p].groups.length).toBeGreaterThan(0);
      for (const g of PHASE_ADVICE[p].groups) expect(g.items.length).toBeGreaterThan(0);
    }
    expect(PHASE_ADVICE.luteale.limit).toEqual(['Sucres rapides', 'Trop de sel', 'Café en excès']);
    expect(ANTIOXIDANTS.groups.map((g) => g.title)).toEqual(['Fruits', 'Légumes', 'Épices et herbes']);
  });

  it('aucun doublon dans un même groupe', () => {
    const groups = [...CYCLE_PHASES.flatMap((p) => PHASE_ADVICE[p].groups), ...ANTIOXIDANTS.groups];
    for (const g of groups) expect(new Set(g.items).size, g.title).toBe(g.items.length);
  });
});

describe('validation des entités du cycle', () => {
  const ts = { created_at: T0, updated_at: T0 };
  it('début de règles : date requise, sauf sur un tombstone', () => {
    expect(entityError('periods', { id: 'p', start_date: '2026-11-01', ...ts })).toBeNull();
    expect(entityError('periods', { id: 'p', ...ts })).toMatch(/start_date/);
    expect(entityError('periods', { id: 'p', ...ts, deleted_at: T0 })).toBeNull();
    expect(entityError('periods', { id: 'p', start_date: 'hier', ...ts, deleted_at: T0 })).toMatch(/start_date/);
  });

  it('réglages : durée valide requise, sauf sur un tombstone ; consentement toujours', () => {
    const consent = { consent_version: CONSENT, consented_at: T0 };
    expect(entityError('cycleSettings', { id: 'c', cycle_length: 28, ...consent, ...ts })).toBeNull();
    expect(entityError('cycleSettings', { id: 'c', cycle_length: 60, ...consent, ...ts })).toMatch(/durée/);
    expect(entityError('cycleSettings', { id: 'c', ...consent, ...ts })).toMatch(/cycle_length/);
    expect(entityError('cycleSettings', { id: 'c', ...consent, ...ts, deleted_at: T0 })).toBeNull();
    expect(entityError('cycleSettings', { id: 'c', cycle_length: 28, ...ts })).toMatch(/consent_version/);
  });
});

describe('repository du cycle', () => {
  const enable = (repos: Repos, first_start = '2026-11-20') =>
    repos.cycle.enable({ cycle_length: 28, consent_version: CONSENT, first_start, today: TODAY });

  it('rien ne s’enregistre avant l’activation', async () => {
    const { repos } = await open();
    expect(await repos.cycle.settings()).toBeUndefined();
    await expect(repos.cycle.addPeriod('2026-11-20', TODAY)).rejects.toThrow(DataError);
    await expect(repos.cycle.setLength(30)).rejects.toThrow(DataError);
  });

  it('activation : consentement daté, premier début, entrée dans la file d’envoi', async () => {
    const { db, repos } = await open();
    await expect(repos.cycle.enable({ cycle_length: 28, consent_version: '', first_start: '2026-11-20', today: TODAY })).rejects.toThrow(DataError);
    await expect(repos.cycle.enable({ cycle_length: 28, consent_version: CONSENT, first_start: '2026-12-06', today: TODAY })).rejects.toThrow(/futur/);
    const s = await enable(repos);
    expect(s).toMatchObject({ cycle_length: 28, consent_version: CONSENT });
    expect(s.consented_at).toBe(s.created_at);
    expect(await repos.cycle.periods()).toEqual([{ id: expect.any(String), start_date: '2026-11-20' }]);
    expect((await db.outbox.toArray()).map((r) => r.table).sort()).toEqual(['cycleSettings', 'periods']);
    await expect(enable(repos)).rejects.toThrow(/déjà activé/);
  });

  it('débuts : tri décroissant, pas de doublon, pas de futur ; suppression sans garder la date', async () => {
    const { db, repos } = await open();
    await enable(repos);
    await repos.cycle.addPeriod('2026-10-22', TODAY);
    await expect(repos.cycle.addPeriod('2026-10-22', TODAY)).rejects.toThrow(/déjà/);
    await expect(repos.cycle.addPeriod('2026-12-06', TODAY)).rejects.toThrow(/futur/);
    const list = await repos.cycle.periods();
    expect(list.map((p) => p.start_date)).toEqual(['2026-11-20', '2026-10-22']);
    await repos.cycle.removePeriod(list[1]!.id);
    expect((await repos.cycle.periods()).map((p) => p.start_date)).toEqual(['2026-11-20']);
    const tomb = await db.periods.get(list[1]!.id);
    expect(tomb?.deleted_at).toBeDefined();
    expect(tomb).not.toHaveProperty('start_date');
    // Date supprimée : saisissable de nouveau.
    await repos.cycle.addPeriod('2026-10-22', TODAY);
  });

  it('durée modifiable, validée', async () => {
    const { repos } = await open();
    await enable(repos);
    await expect(repos.cycle.setLength(50)).rejects.toThrow(DataError);
    expect((await repos.cycle.setLength(31)).cycle_length).toBe(31);
    expect((await repos.cycle.settings())?.cycle_length).toBe(31);
  });

  it('retrait du consentement : tout est vidé, la trace du consentement reste', async () => {
    const { db, repos } = await open();
    const s = await enable(repos);
    await repos.cycle.addPeriod('2026-10-22', TODAY);
    await db.outbox.clear();
    await repos.cycle.disable();
    expect(await repos.cycle.settings()).toBeUndefined();
    expect(await repos.cycle.periods()).toEqual([]);
    for (const p of await db.periods.toArray()) {
      expect(p.deleted_at).toBeDefined();
      expect(p).not.toHaveProperty('start_date');
    }
    const tomb = await db.cycleSettings.get(s.id);
    expect(tomb).toMatchObject({ consent_version: CONSENT, consented_at: s.consented_at });
    expect(tomb?.deleted_at).toBeDefined();
    expect(tomb).not.toHaveProperty('cycle_length');
    expect(await db.outbox.count()).toBe(3);
    for (const t of ['periods', 'cycleSettings'] as const) {
      for (const x of await db.table(t).toArray()) expect(entityError(t, x)).toBeNull();
    }
    // Réactivation possible : nouveau consentement.
    const again = await enable(repos);
    expect(again.id).not.toBe(s.id);
  });

  it('deux activations hors ligne (deux appareils) : la plus récente fait foi', async () => {
    const { db, repos } = await open();
    const base = { consent_version: CONSENT, consented_at: T0, created_at: T0 };
    await db.transaction('rw', ['cycleSettings', 'outbox'], () =>
      db.cycleSettings.bulkPut([
        { id: 'a', cycle_length: 27, ...base, updated_at: '2026-11-01T00:00:00.000Z' },
        { id: 'b', cycle_length: 33, ...base, updated_at: '2026-11-02T00:00:00.000Z' },
      ]),
    );
    expect((await repos.cycle.settings())?.cycle_length).toBe(33);
    await repos.cycle.disable();
    expect(await repos.cycle.settings()).toBeUndefined();
    expect((await db.cycleSettings.toArray()).every((c) => c.deleted_at && c.cycle_length === undefined)).toBe(true);
  });
});

describe('migration Dexie version(4)', () => {
  it('une base v3 s’ouvre (v4 et suivantes) : tables du cycle vides, curseurs de récupération remis à zéro', async () => {
    const name = `cycle-legacy-${crypto.randomUUID()}`;
    const v3 = new Dexie(name);
    v3.version(3).stores({
      foods: 'id, name, ciqual_code, barcode',
      recipes: 'id, name, category',
      recipeVersions: 'id, recipe_id, created_at',
      phases: 'id, start_date',
      days: 'id, date',
      templates: 'id',
      settings: 'key',
      recipeDrafts: 'id, recipe_id, updated_at',
      outbox: 'key, table',
      syncState: 'key',
    });
    await v3.table('foods').add(food({ id: 'f1' }));
    await v3.table('syncState').bulkPut([
      { key: 'user_id', value: USER },
      { key: 'household_id', value: 'h1' },
      { key: `cursor:${USER}`, value: 42 },
      { key: 'cursor:h1', value: 7 },
      { key: 'cursor', value: 3 },
    ]);
    v3.close();

    const db = new RepeatDB(name);
    await db.open();
    opened.push(db);
    expect(db.verno).toBe(5);
    expect(await db.foods.get('f1')).toBeDefined();
    expect(await db.cycleSettings.count()).toBe(0);
    expect(await db.periods.count()).toBe(0);
    expect((await db.syncState.toArray()).map((r) => r.key).sort()).toEqual(['household_id', 'user_id']);
  });
});

describe('synchronisation du cycle', () => {
  const sync = (repos: Repos, remote: FakeRemote) => syncOnce(repos.sync, remote.as(USER), USER, () => new Date().toISOString());

  it('activation, ajout et retrait propagés ; le serveur ne garde aucune date après le retrait', async () => {
    const remote = new FakeRemote();
    const a = await open();
    const b = await open();
    await a.repos.sync.link(USER);
    await b.repos.sync.link(USER);

    await a.repos.cycle.enable({ cycle_length: 30, consent_version: CONSENT, first_start: '2026-11-20', today: TODAY });
    await a.repos.cycle.addPeriod('2026-10-21', TODAY);
    await sync(a.repos, remote);
    await sync(b.repos, remote);
    expect((await b.repos.cycle.settings())?.cycle_length).toBe(30);
    expect((await b.repos.cycle.periods()).map((p) => p.start_date)).toEqual(['2026-11-20', '2026-10-21']);

    await b.repos.cycle.disable();
    await sync(b.repos, remote);
    await sync(a.repos, remote);
    expect(await a.repos.cycle.settings()).toBeUndefined();
    expect(await a.repos.cycle.periods()).toEqual([]);
    const serverRows = [...remote.rows.values()].filter((r) => r.kind === 'periods' || r.kind === 'cycleSettings');
    expect(serverRows).toHaveLength(3);
    for (const r of serverRows) {
      expect(r.data).not.toHaveProperty('start_date');
      expect(r.data).not.toHaveProperty('cycle_length');
    }
  });

  it('dans un foyer, le cycle reste personnel', async () => {
    const remote = new FakeRemote();
    const a = await open();
    await a.repos.sync.link(USER);
    const household = remote.createHousehold(USER);
    await a.repos.cycle.enable({ cycle_length: 28, consent_version: CONSENT, first_start: '2026-11-20', today: TODAY });
    await sync(a.repos, remote);
    const owners = [...remote.rows.values()].filter((r) => r.kind === 'periods' || r.kind === 'cycleSettings').map((r) => r.owner);
    expect(owners).toEqual([USER, USER]);
    expect(owners).not.toContain(household);
  });
});
