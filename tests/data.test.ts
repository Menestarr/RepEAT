import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import { DataError, type Repos } from '../src/data/repos';

let db: RepeatDB;
let repos: Repos;
let n = 0;

beforeEach(async () => {
  db = new RepeatDB(`test-${++n}`);
  repos = createDexieRepos(db);
  await db.open();
});

afterEach(async () => {
  await db.delete();
});

const RIZ = { name: 'Riz', kcal_100g: 350, prot_100g: 7, carb_100g: 78, fat_100g: 1 };

async function setup() {
  const riz = await repos.foods.create(RIZ);
  const { recipe, version } = await repos.recipes.create({ name: 'Bol', category: 'plat' }, [
    { food_id: riz.id, quantity: 200, unit: 'g' },
  ]);
  return { riz, recipe, version };
}

describe('schéma Dexie', () => {
  it('ouvre la version 7 avec les tables attendues', () => {
    expect(db.verno).toBe(7);
    expect(db.tables.map((t) => t.name).sort()).toEqual(
      [
        'cookingModes',
        'cookingOverrides',
        'cycleSettings',
        'days',
        'foodGroups',
        'foods',
        'outbox',
        'pantry',
        'periods',
        'phases',
        'recipeDrafts',
        'recipeImages',
        'recipeVersions',
        'recipes',
        'settings',
        'syncState',
        'templates',
        'weekPlans',
      ].sort(),
    );
  });
});

describe('aliments', () => {
  it('Ciqual copié à la première utilisation, une seule fois', async () => {
    const c = { code: '17270', name: "Huile d'olive vierge extra", norm: '', kcal: 899, prot: 0.25, carb: null, fat: 99.9, flags: 4, ssgrp: '0902' };
    const a = await repos.foods.fromCiqual(c);
    const b = await repos.foods.fromCiqual({ ...c, kcal: 1 });
    expect(b.id).toBe(a.id);
    expect(b.kcal_100g).toBe(899);
    expect(a.density_g_ml).toBe(0.92);
    expect(a.missing_flags).toEqual(['carb']);
    expect(a.ciqual_version).toBe('2025');
  });
  it('sans kcal : inutilisable en recette', async () => {
    const f = await repos.foods.create({ ...RIZ, kcal_100g: null });
    await expect(repos.recipes.create({ name: 'X', category: 'plat' }, [{ food_id: f.id, quantity: 10, unit: 'g' }])).rejects.toThrow(
      DataError,
    );
  });
  it('validation : erreur explicite, rien d\'écrit', async () => {
    await expect(repos.foods.create({ ...RIZ, name: '' })).rejects.toThrow(DataError);
    expect(await db.foods.count()).toBe(0);
  });
});

describe('recettes versionnées', () => {
  it('modifier un aliment ne change aucune version existante', async () => {
    const { riz, recipe, version } = await setup();
    await repos.foods.update(riz.id, { kcal_100g: 360 });
    const v = await repos.recipes.current(recipe.id);
    expect(v?.id).toBe(version.id);
    expect(v?.lines[0]?.food_snapshot.kcal_100g).toBe(350);
    const outdated = await repos.foods.outdatedRecipes(riz.id);
    expect(outdated.map((r) => r.id)).toEqual([recipe.id]);
  });
  it('refreshFood crée les nouvelles versions', async () => {
    const { riz, recipe, version } = await setup();
    await repos.foods.update(riz.id, { kcal_100g: 360 });
    expect(await repos.recipes.refreshFood([recipe.id], riz.id)).toBe(1);
    const versions = await repos.recipes.versions(recipe.id);
    expect(versions).toHaveLength(2);
    expect(versions[0]?.id).toBe(version.id);
    expect(versions[1]?.lines[0]?.food_snapshot.kcal_100g).toBe(360);
    expect(await repos.foods.outdatedRecipes(riz.id)).toEqual([]);
  });
  it('nouvelle version seulement si les lignes changent', async () => {
    const { riz, recipe, version } = await setup();
    const same = await repos.recipes.addVersion(recipe.id, [{ food_id: riz.id, quantity: 200, unit: 'g' }]);
    expect(same.id).toBe(version.id);
    const next = await repos.recipes.addVersion(recipe.id, [{ food_id: riz.id, quantity: 250, unit: 'g' }]);
    expect(next.id).not.toBe(version.id);
    expect((await repos.recipes.current(recipe.id))?.id).toBe(next.id);
  });
  it('restaurer = nouvelle version identique à l\'ancienne', async () => {
    const { riz, recipe, version } = await setup();
    await repos.recipes.addVersion(recipe.id, [{ food_id: riz.id, quantity: 250, unit: 'g' }]);
    const restored = await repos.recipes.restoreVersion(version.id);
    const all = await repos.recipes.versions(recipe.id);
    expect(all).toHaveLength(3);
    expect(all.at(-1)?.id).toBe(restored.id);
    expect(restored.lines).toEqual(version.lines);
  });
});

describe('journées', () => {
  it('une seule journée par date', async () => {
    await repos.days.create('2026-11-08', 1900, []);
    await expect(repos.days.create('2026-11-08', 1900, [])).rejects.toThrow(/existe déjà/);
  });
  it('blocs invalides refusés', async () => {
    const { version } = await setup();
    const d = await repos.days.create('2026-11-08', 1900, []);
    await expect(repos.days.update(d.id, { entries: [{ recipe_version_id: version.id, blocks: 0.3 }] })).rejects.toThrow(DataError);
  });
  it('suppression = tombstone', async () => {
    const d = await repos.days.create('2026-11-08', 1900, []);
    await repos.days.remove(d.id);
    expect(await repos.days.getByDate('2026-11-08')).toBeUndefined();
    expect((await db.days.get(d.id))?.deleted_at).toBeTruthy();
  });
});

describe('notifications', () => {
  it('notifie les écouteurs après écriture', async () => {
    let calls = 0;
    const off = repos.onChange(() => calls++);
    await repos.foods.create(RIZ);
    off();
    await repos.foods.create(RIZ);
    expect(calls).toBe(1);
  });
});
