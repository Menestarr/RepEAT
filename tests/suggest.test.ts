import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import { DataError, type Repos } from '../src/data/repos';
import { versionTotals } from '../src/domain/calc';
import { EXCESS_FAT_WEIGHT, EXCESS_PROT_WEIGHT, MISSING_FAT_WEIGHT, MISSING_PROT_WEIGHT, suggest, suggestionScore, type SuggestInput } from '../src/domain/suggest';
import type { FoodSnapshot, RecipeVersion } from '../src/domain/types';
import { validateProtTarget } from '../src/domain/validation';
import { line, recipe, version } from './helpers';

/** Recette d'un seul ingrédient (`grams` g). */
function v(s: Partial<FoodSnapshot>, grams = 100): RecipeVersion {
  return version([line({ snapshot: s, quantity: grams })]);
}

/** 600 kcal : 6 blocs entiers. */
const POULET = v({ name: 'Poulet', kcal_100g: 120, prot_100g: 25, carb_100g: 0, fat_100g: 2 }, 500);
/** 700 kcal : 7 blocs entiers. */
const PATES = v({ name: 'Pâtes', kcal_100g: 350, prot_100g: 12, carb_100g: 70, fat_100g: 2 }, 200);

function entry(id: string, name: string, version: RecipeVersion | undefined, p: { archived?: boolean; deleted_at?: string } = {}) {
  return { recipe: recipe({ id, name, ...p }), version };
}

function run(p: Partial<SuggestInput> & Pick<SuggestInput, 'recipes' | 'remainingKcal'>) {
  return suggest({ remainingProt: null, remainingFat: null, inMenu: new Set(), ...p });
}

describe('score lipides (SPEC v1.10 §5 bis)', () => {
  it('manque et excès de lipides, 9 kcal par gramme dans les deux sens', () => {
    expect(suggestionScore(500, null, 3, 30, 20, 20)).toBe(200);
    expect(suggestionScore(500, null, 3, 30, 20, 12)).toBe(200 + MISSING_FAT_WEIGHT * 8);
    expect(suggestionScore(500, null, 3, 30, 20, 27)).toBe(200 + EXCESS_FAT_WEIGHT * 7);
    expect(MISSING_FAT_WEIGHT).toBe(EXCESS_FAT_WEIGHT);
  });

  it('remainingFat null : comportement inchangé', () => {
    expect(suggestionScore(500, 40, 3, 30, null, 99)).toBe(suggestionScore(500, 40, 3, 30));
    const recipes = [entry('a', 'Poulet', POULET), entry('b', 'Pâtes', PATES)];
    expect(run({ recipes, remainingKcal: 500, remainingProt: 40 })).toEqual(run({ recipes, remainingKcal: 500, remainingProt: 40, remainingFat: null }));
  });

  it('à kcal et protéines égales, la recette qui tient les lipides passe devant', () => {
    const MAIGRE = v({ name: 'Maigre', kcal_100g: 200, prot_100g: 20, carb_100g: 10, fat_100g: 6 }, 300); // 600 kcal
    const GRAS = v({ name: 'Gras', kcal_100g: 200, prot_100g: 20, carb_100g: 0, fat_100g: 10.5 }, 300); // 600 kcal
    const recipes = [entry('g', 'Aaa gras', GRAS), entry('m', 'Zzz maigre', MAIGRE)];
    // Sans cible de lipides : égalité, ordre alphabétique.
    expect(run({ recipes, remainingKcal: 600, remainingProt: 60 }).map((s) => s.name)).toEqual(['Aaa gras', 'Zzz maigre']);
    const list = run({ recipes, remainingKcal: 600, remainingProt: 60, remainingFat: 18 });
    expect(list.map((s) => s.name)).toEqual(['Zzz maigre', 'Aaa gras']);
    expect(list[0]!.fat).toBeCloseTo(18);
    expect(list[1]!.fat).toBeCloseTo(31.5);
  });
});

describe('score', () => {
  it('kcal laissées + 4 × protéines manquantes + 2 × protéines en trop', () => {
    expect(MISSING_PROT_WEIGHT).toBe(4);
    expect(EXCESS_PROT_WEIGHT).toBe(2);
    expect(suggestionScore(500, null, 3, 30)).toBe(200);
    expect(suggestionScore(500, 40, 3, 30)).toBe(200 + 4 * 10);
    expect(suggestionScore(500, 40, 3, 50)).toBe(200 + 2 * 10);
    expect(suggestionScore(500, 40, 5, 40)).toBe(0);
  });
});

describe('suggestions (SPEC v1.5 §2.2)', () => {
  it('reste exact : la portion comble le reste, au demi-bloc', () => {
    const [s] = run({ recipes: [entry('r1', 'Pâtes', PATES)], remainingKcal: 500 });
    expect(s).toMatchObject({ recipe_id: 'r1', blocks: 5, score: 0 });
  });

  it('jamais de dépassement des kcal : demi-bloc inférieur', () => {
    for (const R of [50, 120, 480, 499, 600]) {
      const [s] = run({ recipes: [entry('r1', 'Poulet', POULET)], remainingKcal: R, remainingProt: 0 });
      expect(s!.blocks * 100).toBeLessThanOrEqual(R);
      expect(s!.blocks).toBe(Math.floor(R / 50) / 2);
    }
  });

  it('jamais plus que la recette entière', () => {
    const list = run({ recipes: [entry('a', 'Poulet', POULET), entry('b', 'Pâtes', PATES)], remainingKcal: 1350 });
    expect(list.map((s) => [s.name, s.blocks, s.score])).toEqual([
      ['Pâtes', 7, 650],
      ['Poulet', 6, 750],
    ]);
  });

  it('protéines apportées : b × 100 × P_kcal_ratio / 4, sur les kcal totales de la version', () => {
    const [s] = run({ recipes: [entry('r1', 'Poulet', POULET)], remainingKcal: 300 });
    const t = versionTotals(POULET);
    const ratio = (t.prot * 4) / t.kcal;
    expect(s!.prot).toBeCloseTo((3 * 100 * ratio) / 4, 9);
  });

  it('protéines manquantes : le plat protéiné passe devant', () => {
    const list = run({ recipes: [entry('a', 'Pâtes', PATES), entry('b', 'Poulet', POULET)], remainingKcal: 500, remainingProt: 100 });
    expect(list.map((s) => s.name)).toEqual(['Poulet', 'Pâtes']);
    // Pâtes : 5 blocs, 17,1 g de protéines, 82,9 g manquants.
    expect(list[1]!.score).toBeCloseTo(4 * (100 - 500 * (12 / 350)), 9);
  });

  it('protéines excédentaires : pénalisées, le plat le moins protéiné passe devant', () => {
    const list = run({ recipes: [entry('a', 'Poulet', POULET), entry('b', 'Pâtes', PATES)], remainingKcal: 500, remainingProt: 10 });
    expect(list.map((s) => s.name)).toEqual(['Pâtes', 'Poulet']);
    expect(list[1]!.score).toBeCloseTo(2 * (500 * (25 / 120) - 10), 9);
  });

  it('protéines déjà dépassées (reste négatif) : tout apport compte en trop', () => {
    const [s] = run({ recipes: [entry('a', 'Poulet', POULET)], remainingKcal: 200, remainingProt: -10 });
    expect(s!.score).toBeCloseTo(2 * (200 * (25 / 120) + 10), 9);
  });

  it('sans cible de protéines : seules les kcal comptent', () => {
    const list = run({ recipes: [entry('a', 'Poulet', POULET), entry('b', 'Pâtes', PATES)], remainingKcal: 430 });
    expect(list.map((s) => [s.name, s.blocks, s.score])).toEqual([
      ['Pâtes', 4, 30],
      ['Poulet', 4, 30],
    ]);
  });

  it('égalité de b : le plus petit est retenu', () => {
    // 0,5 g de protéines par kcal (données incohérentes mais possibles) : le score ne varie pas avec b.
    const flat = v({ kcal_100g: 100, prot_100g: 50, carb_100g: 0, fat_100g: 0 });
    const [s] = run({ recipes: [entry('a', 'Isolat', flat)], remainingKcal: 300, remainingProt: 0 });
    expect(s).toMatchObject({ blocks: 0.5, score: 300 });
  });

  it('égalité de score : recette au menu d’abord, puis nom', () => {
    const list = run({
      recipes: [entry('a', 'Bol', PATES), entry('b', 'abricots', PATES), entry('c', 'Zeste', PATES)],
      remainingKcal: 300,
      inMenu: new Set(['c']),
    });
    expect(list.map((s) => [s.name, s.in_menu])).toEqual([
      ['Zeste', true],
      ['abricots', false],
      ['Bol', false],
    ]);
  });

  it('au menu ne passe pas devant un meilleur score', () => {
    const list = run({
      recipes: [entry('a', 'Poulet', POULET), entry('b', 'Pâtes', PATES)],
      remainingKcal: 500,
      remainingProt: 100,
      inMenu: new Set(['b']),
    });
    expect(list.map((s) => s.name)).toEqual(['Poulet', 'Pâtes']);
  });

  it('reste < 50 kcal : aucune suggestion ; 50 kcal : un demi-bloc', () => {
    const recipes = [entry('a', 'Pâtes', PATES)];
    expect(run({ recipes, remainingKcal: 49 })).toEqual([]);
    expect(run({ recipes, remainingKcal: 0 })).toEqual([]);
    expect(run({ recipes, remainingKcal: -200 })).toEqual([]);
    expect(run({ recipes, remainingKcal: 50 })[0]!.blocks).toBe(0.5);
  });

  it('exclues : sans version, kcal ≤ 0, supprimées ; plus d\'archivage des recettes (v1.19)', () => {
    const zero = v({ kcal_100g: 0, prot_100g: 0, carb_100g: 0, fat_100g: 0 });
    const list = run({
      recipes: [
        entry('a', 'Sans version', undefined),
        entry('b', 'Eau', zero),
        entry('c', 'Archivée', PATES, { archived: true }),
        entry('d', 'Supprimée', PATES, { deleted_at: '2026-11-02T10:00:00.000Z' }),
        entry('e', 'Pâtes', PATES),
      ],
      remainingKcal: 500,
    });
    expect(list.map((s) => s.recipe_id).sort()).toEqual(['c', 'e']);
  });

  it('3 suggestions au plus', () => {
    const recipes = ['A', 'B', 'C', 'D'].map((n) => entry(n, n, PATES));
    expect(run({ recipes, remainingKcal: 500 })).toHaveLength(3);
    expect(run({ recipes, remainingKcal: 500, limit: 1 })).toHaveLength(1);
  });
});

describe('cible de protéines de la phase (SPEC v1.5 §1)', () => {
  it('validation : entier ≥ 0, multiple de 5', () => {
    expect(validateProtTarget(0)).toBeNull();
    expect(validateProtTarget(150)).toBeNull();
    expect(validateProtTarget(152)).not.toBeNull();
    expect(validateProtTarget(12.5)).not.toBeNull();
    expect(validateProtTarget(-5)).not.toBeNull();
    expect(validateProtTarget(Number.NaN)).not.toBeNull();
  });

  describe('repository', () => {
    let db: RepeatDB;
    let repos: Repos;
    const base = { name: 'Sèche', kcal_target: 1900, start_date: '2026-11-01' };

    beforeEach(async () => {
      db = new RepeatDB(`prot-${crypto.randomUUID()}`);
      repos = createDexieRepos(db);
      await db.open();
    });

    afterEach(async () => {
      await db.delete();
    });

    it('création : cible facultative, clé absente sans cible', async () => {
      const without = await repos.phases.create(base);
      expect('prot_target_g' in (await db.phases.get(without.id))!).toBe(false);
      const withTarget = await repos.phases.create({ ...base, prot_target_g: 150 });
      expect((await db.phases.get(withTarget.id))!.prot_target_g).toBe(150);
      expect((await repos.phases.create({ ...base, prot_target_g: 0 })).prot_target_g).toBe(0);
    });

    it('création refusée : pas un multiple de 5, négative', async () => {
      await expect(repos.phases.create({ ...base, prot_target_g: 152 })).rejects.toThrow(DataError);
      await expect(repos.phases.create({ ...base, prot_target_g: -5 })).rejects.toThrow(DataError);
      expect(await db.phases.count()).toBe(0);
    });

    it('modification : changer, refuser une valeur invalide, effacer (clé retirée)', async () => {
      const p = await repos.phases.create({ ...base, prot_target_g: 150 });
      expect((await repos.phases.update(p.id, { prot_target_g: 140 })).prot_target_g).toBe(140);
      await expect(repos.phases.update(p.id, { prot_target_g: 143 })).rejects.toThrow(DataError);
      expect((await db.phases.get(p.id))!.prot_target_g).toBe(140);
      // Une autre modification sans la clé garde la cible.
      expect((await repos.phases.update(p.id, { name: 'Maintien' })).prot_target_g).toBe(140);
      await repos.phases.update(p.id, { prot_target_g: undefined });
      expect('prot_target_g' in (await db.phases.get(p.id))!).toBe(false);
    });
  });
});
