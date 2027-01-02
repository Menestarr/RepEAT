import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { syncOnce } from '../src/cloud/engine';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import type { Repos } from '../src/data';
import { addDays, nowIso } from '../src/domain/dates';
import { entityError } from '../src/domain/entities';
import { entriesHash, isUntouched, resolveDayDates } from '../src/domain/merge';
import { buyText, claudeMessage, purchaseLine, purchaseText, stockUnit } from '../src/domain/purchase';
import type { DayEntry, PantryItem, WeekPlan } from '../src/domain/types';
import { generatedDayId, mondayOf, planChanges, planDates, weekdayIndex, type PlanSources } from '../src/domain/weekPlan';
import { FakeRemote } from './fakeRemote';
import { day, food, line, phase, recipe, snap, T0, T1, T2, version } from './helpers';

const PLAN_ID = '11111111-1111-4111-8111-111111111111';
const MONDAY = '2026-11-09';
const WEDNESDAY = '2026-11-11';

const v1 = version([line()], { id: 'v1', recipe_id: 'r1' });
const v2 = version([line({ quantity: 150 })], { id: 'v2', recipe_id: 'r1', created_at: T2 });
const bowl: DayEntry = { recipe_version_id: 'v1', blocks: 5, meal: 'dejeuner' };
const other: DayEntry = { recipe_version_id: 'v1', blocks: 8 };

function plan(p: Partial<WeekPlan> = {}): WeekPlan {
  return { id: PLAN_ID, days: Array.from({ length: 7 }, () => [bowl]), created_at: T0, updated_at: T0, ...p };
}
function sources(p: Partial<PlanSources> = {}): PlanSources {
  return { versions: new Map([['v1', v1]]), currents: new Map([['r1', v1]]), recipes: new Map([['r1', recipe()]]), foods: new Map(), ...p };
}
const changes = (p: WeekPlan, days = [] as ReturnType<typeof day>[], src = sources(), today = WEDNESDAY) => planChanges(p, days, [phase()], src, today);

describe('calendrier', () => {
  it('lundi, rang du jour, horizon jusqu’au dimanche suivant', () => {
    expect(mondayOf('2026-11-15')).toBe(MONDAY);
    expect(weekdayIndex('2026-11-15')).toBe(6);
    const d = planDates(WEDNESDAY);
    expect([d[0], d.at(-1), d.length]).toEqual([WEDNESDAY, '2026-11-22', 12]);
    expect(planDates('2026-11-15')).toHaveLength(8);
  });
  it('identifiant déterministe, au format UUID', () => {
    expect(generatedDayId(PLAN_ID, WEDNESDAY)).toBe('11111111-1111-4111-8111-111120261111');
  });
});

describe('génération (SPEC v1.27 §1)', () => {
  it('crée les journées manquantes, datées de leurs sources, puis plus rien', () => {
    const made = changes(plan());
    expect(made).toHaveLength(12);
    expect(made[0]).toMatchObject({ date: WEDNESDAY, status: 'draft', kcal_target_snapshot: 1900, entries: [bowl], updated_at: T0 });
    expect(made.every(isUntouched)).toBe(true);
    expect(made.every((d) => entityError('days', d) === null)).toBe(true);
    expect(changes(plan(), made)).toEqual([]);
  });
  it('n’écrase ni une journée saisie, ni une journée supprimée depuis la création de la semaine type', () => {
    const mine = day({ date: '2026-11-12', entries: [other] });
    const gone = day({ id: 'x', date: '2026-11-13', deleted_at: T1 });
    const old = day({ id: 'y', date: '2026-11-14', deleted_at: '2026-10-01T00:00:00.000Z' });
    const dates = changes(plan(), [mine, gone, old]).map((d) => d.date);
    expect(dates).not.toContain('2026-11-12');
    expect(dates).not.toContain('2026-11-13');
    expect(dates).toContain('2026-11-14');
  });
  it('semaine type modifiée : journées futures intactes mises à jour, aujourd’hui et retouchées gardées', () => {
    const made = changes(plan());
    const touched = { ...made[1]!, entries: [other], updated_at: T1 };
    const next = plan({ days: Array.from({ length: 7 }, () => [other, bowl]), updated_at: T2 });
    const out = changes(next, [made[0]!, touched, ...made.slice(2)]);
    expect(out).toHaveLength(10);
    expect(out.map((d) => d.date)).not.toContain(WEDNESDAY);
    expect(out.every((d) => d.entries.length === 2 && d.updated_at === T2 && isUntouched(d))).toBe(true);
  });
  it('jour vidé puis rempli à nouveau : la journée suit', () => {
    const made = changes(plan());
    const empty = changes(plan({ days: Array.from({ length: 7 }, () => []), updated_at: T1 }), made);
    expect(empty).toHaveLength(11);
    expect(empty.every((d) => d.entries.length === 0 && !d.deleted_at)).toBe(true);
    expect(changes(plan({ updated_at: T2 }), [made[0]!, ...empty])).toHaveLength(11);
  });
  it('journée retouchée puis enregistrée comme jour type : suit de nouveau', () => {
    const made = changes(plan());
    const touched = { ...made[5]!, entries: [other], updated_at: T1 };
    const days = plan().days.map((d, i) => (i === weekdayIndex(touched.date) ? [other] : d));
    const out = changes(plan({ days, updated_at: T2 }), [touched]).find((d) => d.date === touched.date)!;
    expect(out.week_hash).toBe(entriesHash([other]));
  });
  it('recette modifiée : version courante ; supprimée : omise ; inconnue : rien', () => {
    const made = changes(plan());
    const src = sources({ currents: new Map([['r1', v2]]), recipes: new Map([['r1', recipe({ updated_at: T2 })]]) });
    expect(changes(plan(), made, src)[0]!.entries).toEqual([{ ...bowl, recipe_version_id: 'v2' }]);
    // Un appareil en retard (v1 courante) ne revient pas en arrière.
    expect(changes(plan(), changes(plan(), [], src))).toEqual([]);
    const gone = sources({ recipes: new Map([['r1', recipe({ updated_at: T2, deleted_at: T2 })]]) });
    expect(changes(plan(), [], gone)).toEqual([]);
    expect(changes(plan(), made, gone).every((d) => d.entries.length === 0)).toBe(true);
    expect(changes(plan(), [], sources({ versions: new Map() }))).toEqual([]);
  });
  it('aliment seul : valeurs actuelles', () => {
    const e: DayEntry = { food: { food_id: 'f1', food_snapshot: snap(), quantity: 100, unit: 'g' } };
    const src = sources({ foods: new Map([['f1', food({ kcal_100g: 400, updated_at: T1 })]]) });
    const out = changes(plan({ days: Array.from({ length: 7 }, () => [e]) }), [], src)[0]!;
    expect(out.updated_at).toBe(T1);
    expect(out.entries[0]).toMatchObject({ food: { quantity: 100, food_snapshot: { kcal_100g: 400 } } });
  });
  it('doublon de date : la journée saisie l’emporte sur une journée générée plus récente', () => {
    const made = { ...changes(plan())[0]!, updated_at: T2 };
    const mine = day({ id: 'mine', date: made.date, entries: [other], updated_at: T1 });
    expect(resolveDayDates([made, mine], [], T2).extra.map((d) => d.id)).toEqual([made.id]);
  });
});

describe('validation des entités', () => {
  const ts = { created_at: T0, updated_at: T0 };
  it('semaine type', () => {
    expect(entityError('weekPlans', plan())).toBeNull();
    expect(entityError('weekPlans', { ...plan(), days: [[]] })).toMatch(/7 jours/);
    expect(entityError('weekPlans', { ...plan(), days: [[{}], [], [], [], [], [], []] })).toMatch(/recipe_version_id/);
  });
  it('placard', () => {
    expect(entityError('pantry', { id: 'f', ...ts, stock: { quantity: 2, unit: 'u', at: T0 }, bought: { from: MONDAY, to: MONDAY } })).toBeNull();
    expect(entityError('pantry', { id: 'f', ...ts, stock: { quantity: 0, unit: 'g', at: T0 } })).toMatch(/quantity/);
    expect(entityError('pantry', { id: 'f', ...ts, stock: { quantity: 1, unit: 'cas', at: T0 } })).toMatch(/unit/);
    expect(entityError('foods', food({ edible_pct: 65 }))).toBeNull();
    expect(entityError('foods', food({ edible_pct: 120 }))).toMatch(/edible_pct/);
  });
});

describe('quantités à acheter (SPEC v1.27 §2)', () => {
  const agg = (parts: { unit: 'g' | 'ml' | 'u' | 'cac' | 'pincee'; value: number }[], s = {}) => ({
    food_id: 'f1', name: 'X', snapshot: snap(s), parts, rounded_grams: 0, delta_kcal: 0, days: 2,
  });
  const stock = (quantity: number, unit: 'g' | 'ml' | 'u'): PantryItem => ({ id: 'f1', stock: { quantity, unit, at: T0 }, created_at: T0, updated_at: T0 });
  const banana = { unit_weight_g: 120, unit_label: 'banane' };

  it('sans ajustement', () => {
    const l = purchaseLine(agg([{ unit: 'g', value: 300 }]), food());
    expect([l.buy, l.adjusted]).toEqual([[{ unit: 'g', value: 300 }], false]);
  });
  it('pièces entières, grammes et unités réunis', () => {
    expect(buyText(purchaseLine(agg([{ unit: 'u', value: 1.5 }, { unit: 'g', value: 90 }], banana)))).toBe('3 bananes');
    expect(purchaseLine(agg([{ unit: 'g', value: 240 }], banana)).buy).toEqual([{ unit: 'u', value: 2 }]);
  });
  it('part comestible au poids, ignorée à la pièce', () => {
    expect(purchaseLine(agg([{ unit: 'g', value: 325 }]), food({ edible_pct: 65 })).buy).toEqual([{ unit: 'g', value: 500 }]);
    expect(purchaseLine(agg([{ unit: 'g', value: 240 }], banana), food({ ...banana, edible_pct: 65 })).buy).toEqual([{ unit: 'u', value: 2 }]);
  });
  it('placard déduit, dans l’état acheté', () => {
    expect(purchaseLine(agg([{ unit: 'g', value: 1000 }]), food(), stock(700, 'g')).buy).toEqual([{ unit: 'g', value: 300 }]);
    expect(purchaseLine(agg([{ unit: 'g', value: 325 }]), food({ edible_pct: 65 }), stock(200, 'g')).buy).toEqual([{ unit: 'g', value: 300 }]);
    expect(purchaseLine(agg([{ unit: 'u', value: 5 }], banana), undefined, stock(2, 'u')).buy).toEqual([{ unit: 'u', value: 3 }]);
    expect(purchaseLine(agg([{ unit: 'ml', value: 500 }], { density_g_ml: 1.03 }), undefined, stock(200, 'ml')).buy).toEqual([{ unit: 'ml', value: 300 }]);
    expect(purchaseLine(agg([{ unit: 'g', value: 300 }]), food(), stock(300, 'g')).buy).toEqual([]);
  });
  it('unité du placard', () => {
    expect(stockUnit(agg([{ unit: 'g', value: 1 }], banana))).toBe('u');
    expect(stockUnit(agg([{ unit: 'ml', value: 1 }]))).toBe('ml');
    expect(stockUnit(agg([{ unit: 'cac', value: 1 }]))).toBe('g');
  });
  it('texte : cochés et couverts omis, cuillères en grammes', () => {
    const a = purchaseLine(agg([{ unit: 'cac', value: 6 }]));
    const b = { ...purchaseLine(agg([{ unit: 'g', value: 10 }])), food_id: 'f2' };
    const c = { ...purchaseLine(agg([{ unit: 'g', value: 10 }]), food(), stock(10, 'g')), food_id: 'f3' };
    expect(purchaseText([a, b, c], new Set(['f2']))).toBe('- X : 2 c. à soupe (30\u00a0g)');
  });
  it('message pour Claude', () => {
    const m = claudeMessage('- Riz : 300 g', { from: MONDAY, to: '2026-11-15', postalCode: ' 31000 ', notes: 'bio' });
    expect(m).toContain('à domicile au 31000.');
    expect(m).toContain('- Riz : 300 g');
    expect(m).toContain('Mes préférences : bio');
    expect(claudeMessage('x', { from: MONDAY, to: MONDAY })).not.toMatch(/préférences| au {2}|undefined/);
  });
});

describe('repositories et synchronisation', () => {
  const USER = 'aaaaaaaa-0000-4000-8000-000000000001';
  const BOB = 'bbbbbbbb-0000-4000-8000-000000000001';
  const TODAY = new Date().toISOString().slice(0, 10);
  let n = 0;
  type Device = { db: RepeatDB; repos: Repos };
  let a: Device;
  let b: Device;
  let remote: FakeRemote;

  const device = (): Device => {
    const db = new RepeatDB(`v127-${n++}`);
    return { db, repos: createDexieRepos(db) };
  };
  const sync = (d: Device, user = USER) => syncOnce(d.repos.sync, remote.as(user), user, nowIso);
  const wait = () => new Promise((r) => setTimeout(r, 5));

  async function seed(d: Device) {
    await d.repos.phases.create({ name: 'P', kcal_target: 2000, start_date: '2020-01-01' });
    const rice = await d.repos.foods.create({ name: 'Riz', kcal_100g: 350, prot_100g: 7, carb_100g: 78, fat_100g: 1 });
    const { version: v } = await d.repos.recipes.create({ name: 'Bol', category: 'plat' }, [{ food_id: rice.id, quantity: 100, unit: 'g' }]);
    const e: DayEntry = { recipe_version_id: v.id, blocks: 5 };
    return { rice, v, e };
  }

  beforeEach(() => {
    a = device();
    b = device();
    remote = new FakeRemote();
  });

  it('génère, sans notification quand rien ne change', async () => {
    const { e } = await seed(a);
    await a.repos.weekPlan.save(Array.from({ length: 7 }, () => [e]));
    const count = await a.repos.weekPlan.generate(TODAY);
    expect(count).toBe(planDates(TODAY).length);
    let notified = 0;
    a.repos.onChange(() => notified++);
    expect(await a.repos.weekPlan.generate(TODAY)).toBe(0);
    expect(notified).toBe(0);
  });

  it('semaine vide refusée, trop volumineuse refusée', async () => {
    const { e } = await seed(a);
    await expect(a.repos.weekPlan.save(Array.from({ length: 7 }, () => []))).rejects.toThrow(/vide/);
    await expect(a.repos.weekPlan.save(Array.from({ length: 7 }, () => Array.from({ length: 200 }, () => e)))).rejects.toThrow(/volumineuse/);
  });

  it('deux appareils génèrent les mêmes journées : aucun doublon, la retouche l’emporte', async () => {
    const { e } = await seed(a);
    await a.repos.weekPlan.save(Array.from({ length: 7 }, () => [e]));
    await sync(a);
    await sync(b);
    const tomorrow = addDays(TODAY, 1);
    await a.repos.weekPlan.generate(TODAY);
    await wait();
    await a.repos.days.update((await a.repos.days.getByDate(tomorrow))!.id, { entries: [{ ...e, blocks: 9 }] });
    await sync(a);
    await b.repos.weekPlan.generate(TODAY); // hors ligne, après la retouche de A
    await sync(b);
    await sync(a);
    for (const d of [a, b]) {
      const days = await d.repos.days.list();
      expect(days).toHaveLength(planDates(TODAY).length);
      expect((await d.repos.days.getByDate(tomorrow))!.entries).toEqual([{ ...e, blocks: 9 }]);
    }
  });

  it('journée supprimée : pas recréée, sauf à la demande', async () => {
    const { e } = await seed(a);
    await a.repos.weekPlan.save(Array.from({ length: 7 }, () => [e]));
    await a.repos.weekPlan.generate(TODAY);
    await a.repos.days.remove((await a.repos.days.getByDate(TODAY))!.id);
    expect(await a.repos.weekPlan.generate(TODAY)).toBe(0);
    const d = await a.repos.weekPlan.applyTo(TODAY);
    expect(isUntouched(d)).toBe(true);
    await expect(a.repos.weekPlan.applyTo(TODAY)).rejects.toThrow(/existe déjà/);
  });

  it('arrêt : journées futures intactes supprimées, retouchées et aujourd’hui gardées ; une nouvelle semaine type regénère', async () => {
    const { e } = await seed(a);
    const week = Array.from({ length: 7 }, () => [e]);
    await a.repos.weekPlan.save(week);
    await a.repos.weekPlan.generate(TODAY);
    const tomorrow = addDays(TODAY, 1);
    await a.repos.days.update((await a.repos.days.getByDate(tomorrow))!.id, { entries: [{ ...e, blocks: 9 }] });
    await wait();
    await a.repos.weekPlan.remove(TODAY);
    expect((await a.repos.days.list()).map((d) => d.date)).toEqual([tomorrow, TODAY]);
    expect(await a.repos.weekPlan.get()).toBeUndefined();
    await wait();
    await a.repos.weekPlan.save(week);
    expect(await a.repos.weekPlan.generate(TODAY)).toBe(planDates(TODAY).length - 2);
  });

  it('jour type : crée la semaine type au besoin', async () => {
    const { e } = await seed(a);
    const p = await a.repos.weekPlan.setDay(2, [e]);
    expect(p.days.map((d) => d.length)).toEqual([0, 0, 1, 0, 0, 0, 0]);
    expect((await a.repos.weekPlan.setDay(0, [e])).id).toBe(p.id);
  });

  it('placard et coches partagés par le foyer, semaine type personnelle', async () => {
    const { rice, e } = await seed(a);
    const h = remote.createHousehold(USER);
    remote.join(BOB, h);
    await a.repos.weekPlan.setDay(0, [e]);
    await a.repos.pantry.setStock(rice.id, { quantity: 700, unit: 'g' });
    await sync(a);
    await sync(b, BOB);
    expect((await b.repos.pantry.list()).get(rice.id)?.stock).toMatchObject({ quantity: 700, unit: 'g' });
    expect(await b.repos.weekPlan.get()).toBeUndefined();
    await wait();
    await b.repos.pantry.setBought([rice.id], { from: MONDAY, to: '2026-11-15' });
    await sync(b, BOB);
    await sync(a);
    expect((await a.repos.pantry.list()).get(rice.id)).toMatchObject({ stock: { quantity: 700 }, bought: { from: MONDAY } });
    await a.repos.pantry.setStock(rice.id, null);
    await a.repos.pantry.setBought([rice.id], null);
    expect((await a.repos.pantry.list()).size).toBe(0);
  });

  it('part comestible enregistrée, 100 % omise', async () => {
    const { rice } = await seed(a);
    expect((await a.repos.foods.update(rice.id, { edible_pct: 65 })).edible_pct).toBe(65);
    expect('edible_pct' in (await a.repos.foods.update(rice.id, { edible_pct: 100 }))).toBe(false);
  });
});
