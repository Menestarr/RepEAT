/** v1.19 : suppression des recettes (plus d'archivage), versions masquées, brouillons vides jamais gardés ; v1.20.2 : restauration. */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import { DataError, type Repos } from '../src/data/repos';
import { isEmptyDraft } from '../src/domain/drafts';
import { recentlyDeleted, TRASH_DAYS } from '../src/domain/trash';
import { entityError } from '../src/domain/entities';
import type { RecipeDraft } from '../src/domain/types';
import { T0 } from './helpers';

let db: RepeatDB;
let repos: Repos;

beforeEach(() => {
  db = new RepeatDB(`v119-${crypto.randomUUID()}`);
  repos = createDexieRepos(db);
});

afterEach(async () => {
  await db.delete();
});

const RIZ = { name: 'Riz', kcal_100g: 350, prot_100g: 7, carb_100g: 78, fat_100g: 1 };

function draft(p: Partial<RecipeDraft> = {}): RecipeDraft {
  return { id: 'd1', name: '', category: 'plat', lines: [], created_at: T0, updated_at: new Date().toISOString(), ...p };
}

async function bol() {
  const riz = await repos.foods.create(RIZ);
  return repos.recipes.save({ name: 'Bol', category: 'plat', lines: [{ food_id: riz.id, quantity: 100, unit: 'g' }] });
}

describe('suppression d\'une recette', () => {
  it('tombstone synchronisé ; versions gardées ; brouillon retiré', async () => {
    const { recipe, version } = await bol();
    await repos.drafts.put(draft({ id: recipe.id, recipe_id: recipe.id, name: 'Bol modifié' }));
    await db.outbox.clear();
    await repos.recipes.remove(recipe.id);

    const stored = (await db.recipes.get(recipe.id))!;
    expect(stored.deleted_at).toBeDefined();
    expect(stored.updated_at).toBe(stored.deleted_at);
    expect(entityError('recipes', stored)).toBeNull();
    expect(await db.outbox.get(`recipes:${recipe.id}`)).toBeDefined();
    expect((await repos.recipes.getVersions([version.id])).get(version.id)).toEqual(version);
    expect(await repos.drafts.get(recipe.id)).toBeUndefined();
  });

  it('liste : masquée par défaut, présente avec includeDeleted (noms des journées passées)', async () => {
    const { recipe } = await bol();
    await repos.recipes.remove(recipe.id);
    expect(await repos.recipes.list()).toEqual([]);
    expect((await repos.recipes.list({ includeDeleted: true })).map((r) => r.name)).toEqual(['Bol']);
  });

  it('recettes archivées avant la v1.19 : de nouveau listées', async () => {
    const { recipe } = await bol();
    await db.transaction('rw', ['recipes', 'outbox'], () => db.recipes.put({ ...recipe, archived: true }));
    expect((await repos.recipes.list()).map((r) => r.id)).toEqual([recipe.id]);
  });

  it('notifie les écrans ; deuxième suppression sans effet', async () => {
    const { recipe } = await bol();
    let calls = 0;
    repos.onChange(() => calls++);
    await repos.recipes.remove(recipe.id);
    const first = (await db.recipes.get(recipe.id))!.deleted_at;
    await repos.recipes.remove(recipe.id);
    expect(calls).toBe(2);
    expect((await db.recipes.get(recipe.id))!.deleted_at).toBe(first);
  });

  it('recette inconnue refusée ; enregistrer une recette supprimée refusé', async () => {
    await expect(repos.recipes.remove('nope')).rejects.toThrow(DataError);
    const { recipe } = await bol();
    await repos.recipes.remove(recipe.id);
    const riz = (await repos.foods.list())[0]!;
    await expect(
      repos.recipes.save({ recipeId: recipe.id, name: 'Bol', category: 'plat', lines: [{ food_id: riz.id, quantity: 120, unit: 'g' }] }),
    ).rejects.toThrow(/supprimée/);
  });
});

describe('brouillon vide', () => {
  it('nouvelle recette sans nom, lien, ingrédient, assaisonnement ni cuisson ; la catégorie seule ne compte pas', () => {
    expect(isEmptyDraft(draft())).toBe(true);
    expect(isEmptyDraft(draft({ category: 'gouter', name: '  ', source_url: ' ', extras: [], cooking_mode_id: null }))).toBe(true);
    expect(isEmptyDraft(draft({ name: 'Bol' }))).toBe(false);
    expect(isEmptyDraft(draft({ source_url: 'https://x.example/' }))).toBe(false);
    expect(isEmptyDraft(draft({ lines: [{ food_id: 'f', quantity: '', unit: 'g' }] }))).toBe(false);
    expect(isEmptyDraft(draft({ extras: [{ food_id: 'f', quantity: '', unit: 'g' }] }))).toBe(false);
    expect(isEmptyDraft(draft({ cooking_mode_id: 'm' }))).toBe(false);
  });

  it('brouillon d\'une recette existante : jamais considéré vide', () => {
    expect(isEmptyDraft(draft({ recipe_id: 'r' }))).toBe(false);
  });
});

describe('restauration (v1.20.2)', () => {
  it('tombstone retiré, synchronisé, de nouveau listée ; strictement après la suppression', async () => {
    const { recipe } = await bol();
    await repos.recipes.remove(recipe.id);
    const deletedAt = (await db.recipes.get(recipe.id))!.deleted_at!;
    await db.outbox.clear();
    const restored = await repos.recipes.restore(recipe.id);
    expect('deleted_at' in restored).toBe(false);
    expect(restored.updated_at > deletedAt).toBe(true);
    expect(await db.recipes.get(recipe.id)).toEqual(restored);
    expect(entityError('recipes', restored)).toBeNull();
    expect(await db.outbox.get(`recipes:${recipe.id}`)).toBeDefined();
    expect((await repos.recipes.list()).map((r) => r.id)).toEqual([recipe.id]);
  });

  it('recette non supprimée : sans effet ; inconnue : refusée', async () => {
    const { recipe } = await bol();
    await db.outbox.clear();
    expect(await repos.recipes.restore(recipe.id)).toEqual(recipe);
    expect(await db.outbox.count()).toBe(0);
    await expect(repos.recipes.restore('nope')).rejects.toThrow(DataError);
  });

  it('modifiable de nouveau après restauration', async () => {
    const { recipe } = await bol();
    await repos.recipes.remove(recipe.id);
    await repos.recipes.restore(recipe.id);
    const riz = (await repos.foods.list())[0]!;
    const res = await repos.recipes.save({ recipeId: recipe.id, name: 'Bol', category: 'plat', lines: [{ food_id: riz.id, quantity: 150, unit: 'g' }] });
    expect(res.newVersion).toBe(true);
  });
});

describe('supprimées récemment', () => {
  const NOW = new Date('2026-12-31T12:00:00.000Z');
  const r = (id: string, deleted_at?: string) => ({ id, ...(deleted_at ? { deleted_at } : {}) });

  it(`moins de ${TRASH_DAYS} jours, plus récentes d'abord ; non supprimées exclues`, () => {
    const list = recentlyDeleted(
      [
        r('vivante'),
        r('ancienne', '2026-11-30T11:59:00.000Z'),
        r('limite', '2026-12-01T12:00:00.000Z'),
        r('hier', '2026-12-30T12:00:00.000Z'),
        r('semaine', '2026-12-24T12:00:00.000Z'),
      ],
      NOW,
    );
    expect(list.map((x) => x.id)).toEqual(['hier', 'semaine', 'limite']);
  });

  it('même date : ordre stable par id', () => {
    const at = '2026-12-30T12:00:00.000Z';
    expect(recentlyDeleted([r('b', at), r('a', at)], NOW).map((x) => x.id)).toEqual(['a', 'b']);
  });
});
