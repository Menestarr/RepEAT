import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import { DataError, type Repos } from '../src/data/repos';
import { entityError } from '../src/domain/entities';
import { defaultMeal, entryKey, groupByMeal, isMeal, mealLabel, sameSlot } from '../src/domain/meals';
import type { DayEntry, Meal } from '../src/domain/types';
import { day, template } from './helpers';

describe('moment proposé à l’ajout (SPEC v1.11 §1)', () => {
  it('catégories à moment fixe', () => {
    expect(defaultMeal('petit-dejeuner', [])).toBe('petit-dejeuner');
    expect(defaultMeal('gouter', ['dejeuner'])).toBe('gouter');
    expect(defaultMeal('collation', [])).toBe('collation');
    expect(defaultMeal('autre', ['dejeuner'])).toBeUndefined();
  });
  it('plat : déjeuner, puis dîner si le déjeuner a déjà une entrée', () => {
    expect(defaultMeal('plat', [])).toBe('dejeuner');
    expect(defaultMeal('plat', ['petit-dejeuner', undefined])).toBe('dejeuner');
    expect(defaultMeal('plat', ['dejeuner'])).toBe('diner');
    expect(defaultMeal('plat', ['dejeuner', 'diner'])).toBe('diner');
  });
});

describe('identité et groupement', () => {
  it('même emplacement : même moment, absent = absent', () => {
    expect(sameSlot({}, {})).toBe(true);
    expect(sameSlot({ meal: 'diner' }, { meal: 'diner' })).toBe(true);
    expect(sameSlot({ meal: 'diner' }, {})).toBe(false);
    expect(sameSlot({ meal: 'diner' }, { meal: 'dejeuner' })).toBe(false);
  });
  it('clé distincte pour une même version à deux moments', () => {
    expect(entryKey({ recipe_version_id: 'v1', blocks: 1, meal: 'gouter' })).not.toBe(entryKey({ recipe_version_id: 'v1', blocks: 1, meal: 'collation' }));
    expect(entryKey({ recipe_version_id: 'v1', blocks: 1 })).toBe('v1|');
  });
  it('groupes dans l’ordre des moments, sans moment en dernier, vides omis', () => {
    const entries: { id: string; meal?: Meal }[] = [
      { id: 'a' },
      { id: 'b', meal: 'diner' },
      { id: 'c', meal: 'petit-dejeuner' },
      { id: 'd', meal: 'diner' },
    ];
    const groups = groupByMeal(entries, (e) => e.meal);
    expect(groups.map((g) => [g.meal, g.items.map((i) => i.id)])).toEqual([
      ['petit-dejeuner', ['c']],
      ['diner', ['b', 'd']],
      [undefined, ['a']],
    ]);
    expect(groups.at(-1)?.label).toBe('Sans moment');
  });
  it('libellés', () => {
    expect(mealLabel('dejeuner')).toBe('Déjeuner');
    expect(mealLabel(undefined)).toBe('Sans moment');
    expect(isMeal('diner')).toBe(true);
    expect(isMeal('souper')).toBe(false);
  });
});

describe('validation des entités reçues', () => {
  it('moment connu accepté, absent accepté, inconnu refusé', () => {
    expect(entityError('days', day({ entries: [{ recipe_version_id: 'v1', blocks: 2, meal: 'diner' }] }))).toBeNull();
    expect(entityError('days', day({ entries: [{ recipe_version_id: 'v1', blocks: 2 }] }))).toBeNull();
    expect(entityError('days', day({ entries: [{ recipe_version_id: 'v1', blocks: 2, meal: 'souper' as Meal }] }))).toMatch(/meal/);
    expect(entityError('templates', template({ entries: [{ recipe_id: 'r1', blocks: 2, meal: 'gouter' }] }))).toBeNull();
    expect(entityError('templates', template({ entries: [{ recipe_id: 'r1', blocks: 2, meal: 'x' as Meal }] }))).toMatch(/meal/);
  });
});

describe('repository', () => {
  let db: RepeatDB;
  let repos: Repos;
  let n = 0;

  beforeEach(async () => {
    db = new RepeatDB(`meals-${++n}`);
    repos = createDexieRepos(db);
    await db.open();
  });
  afterEach(async () => {
    await db.delete();
  });

  it('le moment est conservé, une même version peut figurer à deux moments', async () => {
    const entries: DayEntry[] = [
      { recipe_version_id: 'v1', blocks: 2, meal: 'petit-dejeuner' },
      { recipe_version_id: 'v1', blocks: 1, meal: 'collation' },
      { recipe_version_id: 'v2', blocks: 3 },
    ];
    const d = await repos.days.create('2026-11-08', 1900, entries);
    expect((await repos.days.getByDate('2026-11-08'))?.entries).toEqual(entries);
    const t = await repos.templates.create('Type', [{ recipe_id: 'r1', blocks: 2, meal: 'diner' }]);
    expect(t.entries).toEqual([{ recipe_id: 'r1', blocks: 2, meal: 'diner' }]);
    await expect(repos.days.update(d.id, { entries: [{ recipe_version_id: 'v1', blocks: 1, meal: 'souper' as Meal }] })).rejects.toThrow(DataError);
  });
});
