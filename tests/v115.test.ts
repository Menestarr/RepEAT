import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import { DataError, type Repos } from '../src/data/repos';
import { computeAchievements } from '../src/domain/achievements';
import { aggregate, daySummary, foodKcal, foodPortion, itemKcal } from '../src/domain/entry';
import {
  entryItem,
  entryKcal,
  foodOutdated,
  foodQuantityForKcal,
  foodQuantityStep,
  mergeFoodLines,
  recipeVersionIds,
  roundFoodQuantity,
  validateFoodLine,
} from '../src/domain/foodEntries';
import { addEntries, entryKey, replaceEntry } from '../src/domain/dayEntries';
import { entityError } from '../src/domain/entities';
import { computeProgress } from '../src/domain/progress';
import { sharedSheet, shoppingList } from '../src/domain/shopping';
import { templateContents, templateKcal } from '../src/domain/templates';
import type { DayEntry, FoodEntry, FoodLine, FoodSnapshot } from '../src/domain/types';
import { day, line, snap, T0, template, version } from './helpers';

const AMANDES = snap({ name: 'Amandes', kcal_100g: 600, prot_100g: 21, carb_100g: 7, fat_100g: 50 });
const BANANE = snap({ name: 'Banane', kcal_100g: 90, prot_100g: 1, carb_100g: 20, fat_100g: 0.3, unit_weight_g: 120, unit_label: 'banane', unit_step: 0.5, is_unit_item: true });
const HUILE = snap({ name: "Huile d'olive", kcal_100g: 900, prot_100g: 0, carb_100g: 0, fat_100g: 100, density_g_ml: 0.92 });

const fl = (s: FoodSnapshot, quantity: number, unit: FoodLine['unit'] = 'g', food_id = s.name): FoodLine => ({ food_id, food_snapshot: s, quantity, unit });

// Riz : 100 g à 350 kcal = 3,5 blocs ; 7 g de protéines.
const BOL = version([line({ food_id: 'riz', quantity: 100, snapshot: { name: 'Riz' } })], { id: 'v-bol', recipe_id: 'r-bol' });
const VERSIONS = new Map([[BOL.id, BOL]]);

describe('portion et kcal d’un aliment seul (SPEC v1.15 §2)', () => {
  it('quantité pesée telle quelle, écart avec les kcal comptées ; macros exactes', () => {
    const p = foodPortion(fl(AMANDES, 33));
    expect(p.lines[0]!.rounded).toEqual({ unit: 'g', value: 33 });
    expect(p.lines[0]!.delta_kcal).toBe(0);
    // 198 kcal comptées 200 (v1.18.1).
    expect(p.delta_kcal).toBeCloseTo(-2);
    expect(p.macros.kcal).toBeCloseTo(198);
    expect(p.macros.prot).toBeCloseTo(6.93);
  });
  it('kcal comptées à 50 kcal près, demi vers le haut, 0 possible (v1.18.1)', () => {
    expect(foodKcal(fl(AMANDES, 4))).toBe(0); // 24 kcal
    expect(foodKcal(fl(AMANDES, 5))).toBe(50); // 30 kcal
    // 75 kcal : demi vers le haut, sans faux négatif flottant.
    expect(foodKcal(fl(snap({ kcal_100g: 150 }), 50))).toBe(100);
    expect(foodKcal(fl(AMANDES, 26))).toBe(150); // 156 kcal
    expect(foodPortion(fl(AMANDES, 4)).delta_kcal).toBeCloseTo(24);
  });
  it('cuillères en c. à café ; écart d’arrondi compté', () => {
    const l = fl(HUILE, 1, 'cas');
    expect(foodPortion(l).macros.kcal).toBeCloseTo(124.2);
    expect(foodKcal(l)).toBe(100);
    expect(foodPortion(l).delta_kcal).toBeCloseTo(24.2);
    expect(foodPortion(l).lines[0]!.rounded).toEqual({ unit: 'cac', value: 3 });
  });
  it('journée mixte : total entier, reste et macros', () => {
    const s = daySummary([{ version: BOL, entry: { blocks: 3.5 } }, { food: fl(AMANDES, 50) }], 1000);
    expect(s.total_kcal).toBe(650);
    expect(s.remaining_kcal).toBe(350);
    expect(s.macros.prot).toBeCloseTo(17.5);
    expect(s.done).toBe(false);
    expect(daySummary([{ food: fl(HUILE, 1, 'cas') }], 100).done).toBe(true);
  });
  it('total par aliment : un aliment seul et la même chose dans une recette s’additionnent', () => {
    const a = aggregate([{ version: BOL, entry: { blocks: 3.5 } }, { food: fl(snap({ name: 'Riz' }), 40, 'g', 'riz') }]);
    expect(a).toHaveLength(1);
    expect(a[0]!.parts).toEqual([{ unit: 'g', value: 140 }]);
  });
});

describe('entrées (foodEntries, dayEntries)', () => {
  const recipeEntry: DayEntry = { recipe_version_id: 'v-bol', blocks: 3.5, meal: 'diner' };
  const foodEntry: DayEntry = { food: fl(AMANDES, 50), meal: 'collation' };

  it('kcal, élément de calcul, versions référencées, clé', () => {
    expect(entryKcal(recipeEntry)).toBe(350);
    expect(entryKcal(foodEntry)).toBe(300);
    expect(itemKcal(entryItem(foodEntry, VERSIONS)!)).toBe(300);
    expect(entryItem({ recipe_version_id: 'inconnue', blocks: 1 }, VERSIONS)).toBeUndefined();
    expect(recipeVersionIds([recipeEntry, foodEntry])).toEqual(['v-bol']);
    expect(entryKey(foodEntry)).toBe('aliment:Amandes|collation');
    expect(entryKey(foodEntry)).not.toBe(entryKey({ ...foodEntry, meal: 'gouter' }));
  });

  it('pas de saisie par unité', () => {
    expect(foodQuantityStep('g', AMANDES)).toBe(1);
    expect(foodQuantityStep('ml', AMANDES)).toBe(1);
    expect(foodQuantityStep('cas', HUILE)).toBe(0.5);
    expect(foodQuantityStep('u', BANANE)).toBe(0.5);
    expect(foodQuantityStep('u', snap({ unit_weight_g: 50 }))).toBe(1);
    expect(roundFoodQuantity(33.4, 'g', AMANDES)).toBe(33);
    expect(roundFoodQuantity(0.2, 'g', AMANDES)).toBe(1);
    expect(roundFoodQuantity(1.3, 'u', BANANE)).toBe(1.5);
  });

  it('« Compléter le reste » : quantité au pas inférieur de l’unité, jamais au-delà du reste', () => {
    expect(foodQuantityForKcal(AMANDES, 'g', 300)).toBe(50);
    // 1 700 kcal : 283,3 g → 283 g (1 698 kcal), pas 284 g (1 704 kcal).
    expect(foodQuantityForKcal(AMANDES, 'g', 1700)).toBe(283);
    expect(foodKcal(fl(AMANDES, foodQuantityForKcal(AMANDES, 'g', 1700)!))).toBeLessThanOrEqual(1700);
    expect(foodPortion(fl(AMANDES, foodQuantityForKcal(AMANDES, 'g', 1700)!)).macros.kcal).toBeLessThanOrEqual(1700);
    // Banane : 108 kcal l'unité, 300 kcal → 2,5 bananes (270 kcal).
    expect(foodQuantityForKcal(BANANE, 'u', 300)).toBe(2.5);
    // Huile : 124 kcal la c. à soupe ; 100 kcal → ½ c. à soupe ; 50 kcal : moins d'un pas.
    expect(foodQuantityForKcal(HUILE, 'cas', 100)).toBe(0.5);
    expect(foodQuantityForKcal(HUILE, 'cas', 50)).toBeNull();
    expect(foodQuantityForKcal(AMANDES, 'g', 0)).toBeNull();
    expect(foodQuantityForKcal(snap({ kcal_100g: null }), 'g', 300)).toBeNull();
    expect(foodQuantityForKcal(snap({ kcal_100g: 0 }), 'g', 300)).toBeNull();
    expect(foodQuantityForKcal(AMANDES, 'u', 300)).toBeNull();
  });

  it('validation : kcal, unité, quantité au pas', () => {
    expect(validateFoodLine(fl(AMANDES, 50))).toEqual([]);
    expect(validateFoodLine(fl(BANANE, 1.5, 'u'))).toEqual([]);
    expect(validateFoodLine(fl(AMANDES, 33.5))).toEqual(['Amandes : quantité au pas de 1.']);
    expect(validateFoodLine(fl(snap({ unit_weight_g: 50 }), 1.5, 'u'))).toHaveLength(1);
    expect(validateFoodLine(fl(AMANDES, 1, 'u'))).toEqual(['Amandes : pas de poids unitaire, saisissez la quantité en g.']);
    expect(validateFoodLine(fl(AMANDES, 0))).toEqual(['Amandes : la quantité doit être strictement positive.']);
    expect(validateFoodLine(fl(snap({ name: 'X', kcal_100g: null }), 10))[0]).toMatch(/pas de valeur kcal/);
  });

  it('fusion : même unité additionnée, sinon en grammes', () => {
    expect(mergeFoodLines(fl(AMANDES, 30), fl(AMANDES, 20))).toMatchObject({ unit: 'g', quantity: 50 });
    expect(mergeFoodLines(fl(HUILE, 1, 'cas'), fl(HUILE, 10))).toMatchObject({ unit: 'g', quantity: 24 });
    expect(mergeFoodLines(fl(BANANE, 1, 'u'), fl(BANANE, 0.5, 'u'))).toMatchObject({ unit: 'u', quantity: 1.5 });
  });

  it('addEntries / replaceEntry : même aliment au même moment fusionné, autre moment séparé', () => {
    const recipeOf = (v: string) => (v === 'v-bol' ? 'r-bol' : undefined);
    const base: DayEntry[] = [recipeEntry, foodEntry];
    const added = addEntries(base, [{ food: fl(AMANDES, 20), meal: 'collation' }, { food: fl(AMANDES, 10) }], recipeOf);
    expect(added).toHaveLength(3);
    expect(added[1]).toEqual({ food: fl(AMANDES, 70), meal: 'collation' });
    expect(added[2]).toEqual({ food: fl(AMANDES, 10) });
    const moved = replaceEntry(added, 2, { food: fl(AMANDES, 10), meal: 'collation' }, recipeOf);
    expect(moved.entries).toHaveLength(2);
    expect(moved.index).toBe(1);
    expect(moved.entries[1]).toEqual({ food: fl(AMANDES, 80), meal: 'collation' });
  });

  it('aliment modifié : ordre des clés ignoré (JSON du serveur), valeur changée détectée', () => {
    const reordered = Object.fromEntries(Object.entries(AMANDES).reverse()) as FoodSnapshot;
    expect(foodOutdated(fl(reordered, 50), AMANDES)).toBe(false);
    expect(foodOutdated(fl(AMANDES, 50), { ...AMANDES, kcal_100g: 610 })).toBe(true);
  });
});

describe('validation à la réception (entities)', () => {
  const ok: FoodEntry = { food: fl(AMANDES, 50), meal: 'collation' };
  it('journée et modèle avec un aliment seul : acceptés', () => {
    expect(entityError('days', day({ entries: [ok, { recipe_version_id: 'v1', blocks: 2 }] }))).toBeNull();
    expect(entityError('templates', template({ entries: [ok, { recipe_id: 'r1', blocks: 2 }] }))).toBeNull();
  });
  it('entrée aliment invalide : refusée', () => {
    const bad = (e: object) => entityError('days', day({ entries: [e] as DayEntry[] }));
    expect(bad({ ...ok, blocks: 3 })).toMatch(/blocks/);
    expect(bad({ ...ok, recipe_version_id: 'v1' })).toMatch(/recipe_version_id/);
    expect(bad({ ...ok, swaps: [] })).toMatch(/swaps/);
    expect(bad({ ...ok, cooking: null })).toMatch(/cooking/);
    expect(entityError('templates', template({ entries: [{ ...ok, cooking_mode_id: 'm' }] as never }))).toMatch(/cooking_mode_id/);
    expect(bad({ food: fl(AMANDES, 0) })).toMatch(/quantity/);
    expect(bad({ food: { ...fl(AMANDES, 10), unit: 'kg' } })).toMatch(/unit/);
    expect(bad({ food: { food_id: 'x', quantity: 10, unit: 'g' } })).toMatch(/food_snapshot/);
    expect(bad({ food: fl(AMANDES, 1, 'u') })).toMatch(/poids unitaire/);
    expect(bad({ food: 'amandes' })).toMatch(/ligne invalide/);
    expect(bad({ ...ok, meal: 'brunch' })).toMatch(/meal/);
  });
});

describe('progression, courses, feuille du foyer, succès', () => {
  it('journée validée : les aliments comptent dans le total, à 50 kcal près (v1.18.1)', () => {
    const entries: DayEntry[] = [{ recipe_version_id: 'v-bol', blocks: 15 }, { food: fl(AMANDES, 60) }];
    const p = computeProgress([day({ date: '2026-11-05', status: 'validated', kcal_target_snapshot: 1800, entries })], [], '2026-11-05');
    // 360 kcal comptées 350.
    expect(p.days[0]).toMatchObject({ total_kcal: 1850, outcome: 'success' });
    // 420 kcal comptées 400 : 1 900 kcal, dans la marge de 100 kcal.
    const edge = computeProgress([day({ date: '2026-11-05', status: 'validated', kcal_target_snapshot: 1800, entries: [entries[0]!, { food: fl(AMANDES, 70) }] })], [], '2026-11-05');
    expect(edge.days[0]).toMatchObject({ total_kcal: 1900, outcome: 'success' });
    // 450 kcal comptées 450 : 1 950 kcal, hors marge.
    const over = computeProgress([day({ date: '2026-11-05', status: 'validated', kcal_target_snapshot: 1800, entries: [entries[0]!, { food: fl(AMANDES, 75) }] })], [], '2026-11-05');
    expect(over.days[0]).toMatchObject({ total_kcal: 1950, outcome: 'missed' });
  });

  it('liste de courses : aliments seuls comptés, sans version requise', () => {
    const days = [
      day({ id: 'a', date: '2026-11-05', entries: [{ recipe_version_id: 'v-bol', blocks: 3.5 }, { food: fl(AMANDES, 30) }] }),
      day({ id: 'b', date: '2026-11-06', entries: [{ food: fl(AMANDES, 20) }] }),
    ];
    const res = shoppingList([{ id: 'moi', name: 'Moi', days }], VERSIONS, '2026-11-05', '2026-11-06');
    expect(res.missing).toBe(0);
    expect(res.lines.map((l) => [l.name, l.parts, l.days])).toEqual([
      ['Amandes', [{ unit: 'g', value: 50 }], 2],
      ['Riz', [{ unit: 'g', value: 100 }], 1],
    ]);
  });

  it('feuille du foyer : un aliment au même moment regroupe les parts', () => {
    const sheet = sharedSheet(
      [
        { id: 'moi', name: 'Moi', entries: [{ food: fl(AMANDES, 30), meal: 'collation' }] },
        { id: 'bob', name: 'Bob', entries: [{ food: fl(AMANDES, 50), meal: 'collation' }, { recipe_version_id: 'v-bol', blocks: 3.5 }] },
      ],
      VERSIONS,
    );
    const collation = sheet.groups.find((g) => g.meal === 'collation')!.recipes[0]!;
    expect(collation.ref).toEqual({ kind: 'food', food_id: 'Amandes', name: 'Amandes' });
    expect(collation.parts.map((p) => [p.personName, p.kcal])).toEqual([
      ['Moi', 200],
      ['Bob', 300],
    ]);
    expect(collation.kcal).toBe(500);
    expect(collation.total[0]!.parts).toEqual([{ unit: 'g', value: 80 }]);
    expect(sheet.missing).toBe(0);
  });

  it('succès : variété et protéines comptent les aliments seuls', () => {
    const entries: DayEntry[] = Array.from({ length: 20 }, (_, i) => ({ food: fl(AMANDES, 10, 'g', `f${i}`) }));
    const days = [day({ date: '2026-11-03', status: 'validated', kcal_target_snapshot: 1200, entries })];
    const phases = [{ id: 'p', name: 'P', kcal_target: 1200, prot_target_g: 40, start_date: '2026-11-01', created_at: T0, updated_at: T0 }];
    const list = computeAchievements({ today: '2026-11-05', progress: computeProgress(days, phases, '2026-11-05'), days, phases, versions: new Map(), recipes: [], foods: [], templates: [] });
    expect(list.find((a) => a.id === 'variety-20')!.earned_on).toBe('2026-11-03');
    // 20 × 10 g d'amandes : 42 g de protéines.
    expect(list.find((a) => a.id === 'prot-1')!.earned_on).toBe('2026-11-03');
  });

  it('modèle : kcal et contenu', () => {
    const t = template({ entries: [{ recipe_id: 'r1', blocks: 3 }, { food: fl(AMANDES, 50) }] });
    expect(templateKcal(t)).toBe(600);
    expect(templateContents(t)).toBe('1 recette · 1 aliment');
    expect(templateContents(template({ entries: [{ recipe_id: 'r1', blocks: 3 }, { recipe_id: 'r2', blocks: 1 }] }))).toBe('2 recettes');
    expect(templateContents(template())).toBe('0 recette');
  });
});

let n = 0;
let db: RepeatDB;
let repos: Repos;

beforeEach(async () => {
  n++;
  db = new RepeatDB(`v115-${n}`);
  repos = createDexieRepos(db);
  await db.open();
});

afterEach(async () => {
  await db.delete();
});

describe('écriture (dexieRepos)', () => {
  it('journée avec un aliment : copie simple (proxys Svelte), relue valide par un autre appareil', async () => {
    const f = await repos.foods.create({ name: 'Amandes', kcal_100g: 600, prot_100g: 21, carb_100g: 7, fat_100g: 50 });
    const snapshot = new Proxy({ ...AMANDES }, {});
    expect(() => structuredClone(snapshot)).toThrow();
    const d = await repos.days.create('2026-11-05', 1800, [{ food: { food_id: f.id, food_snapshot: snapshot, quantity: 50, unit: 'g' }, meal: 'collation' }]);
    expect(d.entries).toEqual([{ food: { food_id: f.id, food_snapshot: AMANDES, quantity: 50, unit: 'g' }, meal: 'collation' }]);
    for (const row of await db.days.toArray()) expect(entityError('days', row)).toBeNull();
  });

  it('entrée aliment invalide : refusée avant écriture', async () => {
    await expect(repos.days.create('2026-11-05', 1800, [{ food: fl(AMANDES, 33.5) }])).rejects.toThrow(DataError);
    await expect(repos.days.create('2026-11-05', 1800, [{ food: fl(snap({ name: 'X', kcal_100g: null }), 10) }])).rejects.toThrow(/kcal/);
    await expect(repos.days.create('2026-11-05', 1800, [{ food: fl(AMANDES, 10), meal: 'brunch' as never }])).rejects.toThrow(/Moment/);
    expect(await db.days.count()).toBe(0);
  });

  it('modèle avec un aliment : enregistré et valide', async () => {
    const t = await repos.templates.create('Collation', [{ recipe_id: 'r1', blocks: 2 }, { food: fl(AMANDES, 50) }]);
    expect(t.entries[1]).toEqual({ food: fl(AMANDES, 50) });
    expect(entityError('templates', (await db.templates.toArray())[0])).toBeNull();
  });

  it('instantané d’une entrée : même JSON que celui d’une ligne de recette', async () => {
    const f = await repos.foods.create({ name: 'Banane', kcal_100g: 90, prot_100g: 1, carb_100g: 20, fat_100g: 0.3, unit_weight_g: 120, unit_label: 'banane', unit_step: 0.5 });
    const { version: v } = await repos.recipes.create({ name: 'B', category: 'gouter' }, [{ food_id: f.id, quantity: 1, unit: 'u' }]);
    const d = await repos.days.create('2026-11-05', 1800, [{ food: { food_id: f.id, food_snapshot: v.lines[0]!.food_snapshot, quantity: 1.5, unit: 'u' } }]);
    const e = d.entries[0]!;
    expect('food' in e && JSON.stringify(e.food.food_snapshot)).toBe(JSON.stringify(v.lines[0]!.food_snapshot));
    expect(foodOutdated('food' in e ? e.food : fl(BANANE, 1), (await repos.foods.get(f.id))!)).toBe(false);
  });
});
