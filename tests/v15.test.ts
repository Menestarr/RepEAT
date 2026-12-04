import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import { ImportError, parseExport, SCHEMA_VERSION } from '../src/domain/exportFormat';

describe('v1.5 : fondations', () => {
  it('une base v2 peuplée s\'ouvre en v3 : données intactes, index barcode, tables de synchronisation vides', async () => {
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
    expect(db.verno).toBe(3);
    expect(await db.foods.get('f1')).toMatchObject({ name: 'Riz' });
    expect(await db.foods.where('barcode').equals('3017620422003').count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
    expect(await db.syncState.count()).toBe(0);
    await db.delete();
  });

  it('export au schéma 4 ; source off, barcode et prot_target_g validés', async () => {
    const db = new RepeatDB(`exp-${crypto.randomUUID()}`);
    const repos = createDexieRepos(db, 'test');
    await repos.foods.create({ name: 'Riz', kcal_100g: 350, prot_100g: 7, carb_100g: 78, fat_100g: 1 });
    await repos.phases.create({ name: 'Sèche', kcal_target: 1900, start_date: '2026-11-01' });
    const file = await repos.backup.exportData('full');
    expect(SCHEMA_VERSION).toBe(4);
    expect(file.schema_version).toBe(4);
    if (file.export_type !== 'full') throw new Error('full attendu');

    const ok = structuredClone(file);
    ok.data.foods[0] = { ...ok.data.foods[0]!, source: 'off', barcode: '3017620422003' };
    ok.data.phases[0] = { ...ok.data.phases[0]!, prot_target_g: 150 };
    expect(() => parseExport(JSON.stringify(ok))).not.toThrow();

    const badCode = structuredClone(ok);
    badCode.data.foods[0]!.barcode = '12ab';
    expect(() => parseExport(JSON.stringify(badCode))).toThrow(ImportError);

    const badProt = structuredClone(ok);
    badProt.data.phases[0]!.prot_target_g = -1;
    expect(() => parseExport(JSON.stringify(badProt))).toThrow(ImportError);

    const v3 = { ...file, schema_version: 3 };
    expect(parseExport(JSON.stringify(v3)).schema_version).toBe(4);
    await db.delete();
  });
});
