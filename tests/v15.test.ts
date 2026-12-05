import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import { entityError } from '../src/domain/entities';

describe('v1.5 : fondations', () => {
  it('une base v2 peuplée se met à jour (v3 et suivantes) : données intactes, index barcode, tables de synchronisation vides', async () => {
    const name = `v2-${crypto.randomUUID()}`;
    const v2 = new Dexie(name);
    v2.version(2).stores({
      foods: 'id, name, ciqual_code',
      recipes: 'id, name, category',
      recipeVersions: 'id, recipe_id, created_at',
      phases: 'id, start_date',
      days: 'id, date',
      templates: 'id',
      settings: 'key',
      recipeDrafts: 'id, recipe_id, updated_at',
    });
    await v2.table('foods').add({ id: 'f1', name: 'Riz' });
    v2.close();

    const db = new RepeatDB(name);
    await db.open();
    expect(db.verno).toBe(4);
    expect(await db.foods.get('f1')).toMatchObject({ name: 'Riz' });
    expect(await db.foods.where('barcode').equals('3017620422003').count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
    expect(await db.syncState.count()).toBe(0);
    await db.delete();
  });

  it('aliment Open Food Facts et cible de protéines écrits par l\'app : acceptés par un autre appareil', async () => {
    const db = new RepeatDB(`exp-${crypto.randomUUID()}`);
    const repos = createDexieRepos(db);
    await repos.foods.create({ name: 'Riz', kcal_100g: 350, prot_100g: 7, carb_100g: 78, fat_100g: 1 });
    await repos.phases.create({ name: 'Sèche', kcal_target: 1900, start_date: '2026-11-01', prot_target_g: 150 });
    for (const f of await db.foods.toArray()) expect(entityError('foods', { ...f, source: 'off', barcode: '3017620422003' })).toBeNull();
    for (const p of await db.phases.toArray()) expect(entityError('phases', p)).toBeNull();
    await db.delete();
  });
});
