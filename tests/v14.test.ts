import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import type { Repos } from '../src/data/repos';
import { ImportError, parseExport } from '../src/domain/exportFormat';
import { byRecentUse, templateKcal } from '../src/domain/templates';
import type { Template } from '../src/domain/types';

const T0 = '2026-12-01T10:00:00.000Z';
const tpl = (name: string, last_used_at?: string): Template => ({
  id: name,
  name,
  entries: [{ recipe_id: 'r', blocks: 2.5 }],
  created_at: T0,
  updated_at: T0,
  ...(last_used_at ? { last_used_at } : {}),
});

describe('modèles : tri et kcal', () => {
  it('récents d\'abord, puis jamais utilisés par nom', () => {
    const list = [tpl('Zèbre'), tpl('Repos', '2026-12-01T08:00:00Z'), tpl('Avion'), tpl('Sport', '2026-12-02T08:00:00Z')];
    expect(list.sort(byRecentUse).map((t) => t.name)).toEqual(['Sport', 'Repos', 'Avion', 'Zèbre']);
  });
  it('kcal = blocs × 100', () => {
    expect(templateKcal({ ...tpl('a'), entries: [{ recipe_id: 'a', blocks: 6.5 }, { recipe_id: 'b', blocks: 3 }] })).toBe(950);
  });
});

let db: RepeatDB;
let repos: Repos;
let n = 0;
beforeEach(async () => {
  n++;
  db = new RepeatDB(`v14-${n}`);
  repos = createDexieRepos(db, 'test');
  await db.open();
});
afterEach(async () => {
  await db.delete();
});

describe('modèles : utilisation', () => {
  it('markUsed fait remonter le modèle en tête de liste', async () => {
    const a = await repos.templates.create('Avion', [{ recipe_id: 'r1', blocks: 1 }]);
    await repos.templates.create('Bureau', [{ recipe_id: 'r1', blocks: 1 }]);
    const c = await repos.templates.create('Course', [{ recipe_id: 'r1', blocks: 1 }]);
    expect((await repos.templates.list()).map((t) => t.name)).toEqual(['Avion', 'Bureau', 'Course']);
    await repos.templates.markUsed(c.id);
    await new Promise((r) => setTimeout(r, 2));
    await repos.templates.markUsed(a.id);
    expect((await repos.templates.list()).map((t) => t.name)).toEqual(['Avion', 'Course', 'Bureau']);
  });

  it('last_used_at exporté, relu, validé ; absent accepté (anciens fichiers)', async () => {
    const t = await repos.templates.create('Sport', [{ recipe_id: 'r1', blocks: 1 }]);
    await repos.templates.markUsed(t.id);
    const file = await repos.backup.exportData('full');
    const back = parseExport(JSON.stringify(file));
    if (back.export_type !== 'full') throw new Error('export complet attendu');
    expect(back.data.templates[0]!.last_used_at).toEqual(expect.any(String));

    const old = JSON.parse(JSON.stringify(file)) as { data: { templates: { last_used_at?: string }[] } };
    delete old.data.templates[0]!.last_used_at;
    expect(() => parseExport(JSON.stringify(old))).not.toThrow();

    const bad = JSON.parse(JSON.stringify(file)) as { data: { templates: { last_used_at: unknown }[] } };
    bad.data.templates[0]!.last_used_at = 42;
    expect(() => parseExport(JSON.stringify(bad))).toThrow(ImportError);
  });
});
