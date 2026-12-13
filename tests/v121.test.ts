/** v1.21 : lignes libres d'une entrée à quantités saisies (SPEC-v1.21.md §7). */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { CLIENT_FORMAT } from '../src/cloud/remote';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import { DataError, type Repos } from '../src/data/repos';
import {
  manualBlocks,
  mergeInto,
  moveToVersion,
  normalizeEntry,
  plainRecipeEntry,
  templateEntryOf,
  withBlocks,
  withCooking,
  withoutQuantities,
  withQuantity,
  withSwap,
  type EntryEdit,
} from '../src/domain/dayEntries';
import { entityError } from '../src/domain/entities';
import { resolveEntry, validFree } from '../src/domain/entry';
import type { CookingMode, RecipeEntry, RecipeLine } from '../src/domain/types';
import { validateFreeLines } from '../src/domain/validation';
import { day, snap, T0, version } from './helpers';

// Valeurs pour 100 g, arrondies et illustratives.
const THON = snap({ name: 'Thon', kcal_100g: 116, prot_100g: 26, carb_100g: 0, fat_100g: 1 });
const POULET = snap({ name: 'Poulet', kcal_100g: 120, prot_100g: 23, carb_100g: 0, fat_100g: 3 });
const RIZ = snap({ name: 'Riz', kcal_100g: 350, prot_100g: 7, carb_100g: 77, fat_100g: 1 });
const AVOCAT = snap({ name: 'Avocat', kcal_100g: 160, prot_100g: 2, carb_100g: 9, fat_100g: 15 });
const SEL = snap({ name: 'Sel', kcal_100g: 0, prot_100g: 0, carb_100g: 0, fat_100g: 0 });
const HUILE = snap({ name: "Huile d'olive", kcal_100g: 900, prot_100g: 0, carb_100g: 0, fat_100g: 100, density_g_ml: 0.92 });

const thon: RecipeLine = { food_id: 'thon', food_snapshot: THON, quantity: 100, unit: 'g', group_id: 'g', slot_id: 's' };
const riz: RecipeLine = { food_id: 'riz', food_snapshot: RIZ, quantity: 150, unit: 'g' };
const avocat: RecipeLine = { food_id: 'avocat', food_snapshot: AVOCAT, quantity: 50, unit: 'g' };
/** 100 g de thon (interchangeable), 150 g de riz, 50 g d'avocat : 721 kcal. */
const BOL = version([thon, riz, avocat], { id: 'v-bol', recipe_id: 'r-bol' });
const POELE: CookingMode = {
  id: 'm-poele',
  name: 'Poêle',
  lines: [{ food_id: 'huile', food_snapshot: HUILE, quantity: 1, unit: 'cas' }],
  archived: false,
  created_at: T0,
  updated_at: T0,
};
const HUILE_KCAL = 15 * 0.92 * 9;
const KCAL_G = { thon: 1.16, poulet: 1.2, riz: 3.5, avocat: 1.6 };

/** Entrée de 700 kcal : 97 g de thon, 145 g de riz, 49 g d'avocat. */
const E: RecipeEntry = { recipe_version_id: 'v-bol', blocks: 7 };

function ok(r: EntryEdit): RecipeEntry {
  if (!r.ok) throw new Error(r.error);
  return r.entry;
}
const kcalOf = (e: RecipeEntry, v = BOL) => resolveEntry(v, e).macros.kcal;
const locked = (e: RecipeEntry, v = BOL) => resolveEntry(v, e).lines.map((l) => l.locked);

/** Avocat saisi à 40 g : thon et riz libres. */
const A = ok(withQuantity(BOL, E, 2, { unit: 'g', value: 40 }));

describe('saisie : la ligne saisie est figée, les autres libres (§3)', () => {
  it('première saisie : les autres lignes deviennent libres, kcal arrondies à 50 kcal (v1.16 inchangé)', () => {
    expect(A.quantities).toEqual([97, 145, 40]);
    expect(A.free).toEqual([0, 1]);
    expect(A.blocks).toBe(manualBlocks(97 * KCAL_G.thon + 145 * KCAL_G.riz + 40 * KCAL_G.avocat));
    expect(locked(A)).toEqual([false, false, true]);
  });

  it('deuxième saisie : la ligne quitte les lignes libres', () => {
    const e = ok(withQuantity(BOL, A, 1, { unit: 'g', value: 120 }));
    expect(e.quantities).toEqual([97, 120, 40]);
    expect(e.free).toEqual([0]);
    expect(locked(e)).toEqual([false, true, true]);
  });

  it('toutes les lignes saisies : plus de lignes libres', () => {
    const e1 = ok(withQuantity(BOL, A, 1, { unit: 'g', value: 120 }));
    const e2 = ok(withQuantity(BOL, e1, 0, { unit: 'g', value: 90 }));
    expect(e2.free).toBeUndefined();
    expect(locked(e2)).toEqual([true, true, true]);
  });

  it('entrée v1.16 (sans lignes libres) : une nouvelle saisie n’en crée pas', () => {
    const legacy: RecipeEntry = { recipe_version_id: 'v-bol', blocks: 6, quantities: [97, 120, 49] };
    const e = ok(withQuantity(BOL, legacy, 2, { unit: 'g', value: 40 }));
    expect(e.free).toBeUndefined();
    expect(locked(e)).toEqual([true, true, true]);
  });

  it('ligne saisie affichée telle quelle, sans arrondi au pas ni écart ; lignes libres arrondies', () => {
    const e = ok(withQuantity(BOL, E, 1, { unit: 'g', value: 127 }));
    const p = resolveEntry(BOL, e);
    expect(p.lines[1]!.rounded).toEqual({ unit: 'g', value: 127 });
    expect(p.lines[1]!.rounded_grams).toBe(127);
    expect(p.lines[1]!.delta_kcal).toBe(0);
    expect(p.lines[1]!.strong).toBe(false);
    expect(p.delta_kcal).toBeCloseTo(p.macros.kcal - e.blocks * 100, 9);
    const up = resolveEntry(BOL, ok(withBlocks(BOL, e, e.blocks + 1)));
    expect(up.lines[0]!.rounded.value % 1).toBe(0);
    expect(up.lines[0]!.rounded.value).not.toBe(up.lines[0]!.exact.value);
  });

  it('cuillères saisies : affichées en c. à café, sans résidu de conversion', () => {
    const v = version([riz, { food_id: 'huile', food_snapshot: HUILE, quantity: 1, unit: 'cas' }], { id: 'v2' });
    const e = ok(withQuantity(v, { recipe_version_id: 'v2', blocks: 6 }, 1, { unit: 'cac', value: 0.7 }));
    expect(resolveEntry(v, e).lines[1]!.rounded).toEqual({ unit: 'cac', value: 0.7 });
  });

  it('sans quantités saisies : aucune ligne figée', () => {
    expect(locked(E)).toEqual([false, false, false]);
  });
});

describe('nouvelles kcal : lignes saisies figées, lignes libres au même facteur (§4)', () => {
  it('+ 100 kcal : avocat inchangé, thon et riz au même facteur, kcal exactes, sans écart', () => {
    const e = ok(withBlocks(BOL, A, A.blocks + 1));
    expect(e.blocks).toBe(A.blocks + 1);
    expect(e.free).toEqual(A.free);
    expect(e.quantities![2]).toBe(40);
    const f = e.quantities![0]! / 97;
    expect(f).toBeGreaterThan(1);
    expect(e.quantities![1]! / 145).toBeCloseTo(f, 12);
    const p = resolveEntry(BOL, e);
    expect(p.macros.kcal).toBeCloseTo(e.blocks * 100, 9);
    expect(p.manual_gap_kcal).toBeCloseTo(0, 9);
    expect(locked(e)).toEqual([false, false, true]);
  });

  it('− : les lignes libres baissent, la ligne saisie reste', () => {
    const e = ok(withBlocks(BOL, A, 5));
    expect(e.quantities![2]).toBe(40);
    expect(e.quantities![0]!).toBeLessThan(97);
    expect(kcalOf(e)).toBeCloseTo(500, 9);
  });

  it('allers-retours : les proportions des lignes libres sont gardées', () => {
    const e = ok(withBlocks(BOL, ok(withBlocks(BOL, A, 12)), A.blocks));
    expect(e.quantities![0]! / e.quantities![1]!).toBeCloseTo(97 / 145, 12);
    expect(kcalOf(e)).toBeCloseTo(A.blocks * 100, 9);
  });

  it('cuisson comptée dans les kcal : les lignes libres font le reste', () => {
    const c = withCooking(BOL, A, POELE);
    const e = ok(withBlocks(BOL, c, 9));
    expect(kcalOf(e)).toBeCloseTo(900, 9);
    expect(e.quantities![2]).toBe(40);
    expect(e.cooking).toEqual(c.cooking);
  });

  it('kcal sous les lignes figées et la cuisson : refus, minimum proposé', () => {
    // Riz saisi à 145 g (507,5 kcal), avocat 40 g (64 kcal) : 571,5 kcal figées.
    const e = ok(withQuantity(BOL, A, 1, { unit: 'g', value: 145 }));
    const r = withBlocks(BOL, e, 5.5);
    expect(r).toEqual({ ok: false, error: 'Les quantités saisies font déjà 572 kcal : au moins 600 kcal, ou « Recalculer ».' });
    expect(withBlocks(BOL, e, 6).ok).toBe(true);
    const c = withBlocks(BOL, withCooking(BOL, e, POELE), 6);
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.error).toMatch(/^Les quantités saisies, cuisson comprise, font déjà/);
  });

  it('entrée v1.16 (toutes figées) : retour au calcul automatique', () => {
    const legacy: RecipeEntry = { recipe_version_id: 'v-bol', blocks: 6, quantities: [97, 120, 49] };
    expect(ok(withBlocks(BOL, legacy, 8))).toEqual({ recipe_version_id: 'v-bol', blocks: 8 });
  });

  it('lignes libres sans kcal : retour au calcul automatique', () => {
    const v = version([riz, { food_id: 'sel', food_snapshot: SEL, quantity: 1, unit: 'g' }], { id: 'v-sel' });
    const e: RecipeEntry = { recipe_version_id: 'v-sel', blocks: 4, quantities: [120, 1], free: [1] };
    expect(ok(withBlocks(v, e, 5))).toEqual({ recipe_version_id: 'v-sel', blocks: 5 });
  });

  it('sans quantités saisies : blocs seuls, cible gardée', () => {
    expect(ok(withBlocks(BOL, { ...E, macros: { prot: 40, fat: 10 } }, 8))).toEqual({ ...E, blocks: 8, macros: { prot: 40, fat: 10 } });
  });
});

describe('remplacement (§4)', () => {
  const poulet = { id: 'poulet', ...POULET } as never;

  it('la ligne remplacée devient libre ; avec + 100 kcal, l’avocat saisi reste', () => {
    const e1 = ok(withQuantity(BOL, E, 1, { unit: 'g', value: 120 }));
    const thonSaisi = ok(withQuantity(BOL, e1, 0, { unit: 'g', value: 100 }));
    expect(thonSaisi.free).toEqual([2]);
    const s = withSwap(BOL, thonSaisi, 's', poulet);
    expect(s.free).toEqual([0, 2]);
    // 100 g × 26 / 23 = 113 g → 115 g (pas de 5 g au-delà de 100 g).
    expect(s.quantities).toEqual([115, 120, 49]);
    expect(locked(s)).toEqual([false, true, false]);
  });

  it('entrée v1.16 (toutes figées) : la ligne remplacée devient libre, les autres restent figées', () => {
    const legacy: RecipeEntry = { recipe_version_id: 'v-bol', blocks: 6, quantities: [97, 120, 49] };
    const s = withSwap(BOL, legacy, 's', poulet);
    expect(s.free).toEqual([0]);
    const up = ok(withBlocks(BOL, s, s.blocks + 1));
    expect(up.quantities!.slice(1)).toEqual([120, 49]);
    expect(kcalOf(up)).toBeCloseTo(up.blocks * 100, 9);
  });

  it('seule ligne saisie remplacée : retour au calcul automatique, kcal gardées', () => {
    const t = ok(withQuantity(BOL, E, 0, { unit: 'g', value: 80 }));
    const s = withSwap(BOL, t, 's', poulet);
    expect(s.quantities).toBeUndefined();
    expect(s.free).toBeUndefined();
    expect(s.blocks).toBe(t.blocks);
    expect(s.swaps?.map((x) => x.food_id)).toEqual(['poulet']);
  });

  it('cas de la feuille : avocat réduit, poulet à la place du thon, puis 100 kcal de plus', () => {
    const s = withSwap(BOL, A, 's', poulet);
    const up = ok(withBlocks(BOL, s, s.blocks + 1));
    expect(up.quantities![2]).toBe(40);
    expect(kcalOf(up)).toBeCloseTo(up.blocks * 100, 9);
    expect(up.quantities![0]!).toBeGreaterThan(s.quantities![0]!);
    expect(up.quantities![1]!).toBeGreaterThan(s.quantities![1]!);
  });
});

describe('autres opérations (§4)', () => {
  it('cuisson : lignes libres gardées, kcal recalculées', () => {
    const c = withCooking(BOL, A, POELE);
    expect(c.free).toEqual([0, 1]);
    expect(c.quantities).toEqual(A.quantities);
    expect(c.blocks).toBe(manualBlocks(kcalOf(A) + HUILE_KCAL));
  });

  it('« Recalculer », fusion, nouvelle version : lignes libres retirées avec les quantités', () => {
    expect(withoutQuantities(A)).toEqual({ recipe_version_id: 'v-bol', blocks: A.blocks });
    const t = plainRecipeEntry(A);
    mergeInto(t, { blocks: 1 });
    expect(t.free).toBeUndefined();
    const v2 = version([thon, riz], { id: 'v-bol-2', recipe_id: 'r-bol' });
    expect(moveToVersion(A, v2).free).toBeUndefined();
    expect(moveToVersion(A, BOL).free).toEqual([0, 1]);
  });

  it('copie et normalisation : lignes libres gardées si valides', () => {
    expect(plainRecipeEntry(A).free).toEqual([0, 1]);
    expect(normalizeEntry(BOL, A).free).toEqual([0, 1]);
    expect(normalizeEntry(BOL, { ...A, free: [0, 1, 2] }).free).toBeUndefined();
    expect(normalizeEntry(BOL, { ...A, free: [1, 0] }).free).toBeUndefined();
    expect(normalizeEntry(BOL, { ...A, quantities: [1, 2] }).free).toBeUndefined();
  });

  it('modèle : ni quantités ni lignes libres', () => {
    expect(templateEntryOf(A, 'r-bol')).toEqual({ recipe_id: 'r-bol', blocks: A.blocks });
  });

  it('lignes libres invalides à la lecture : ignorées, toutes figées', () => {
    expect(validFree(3, [0, 3])).toEqual([]);
    expect(locked({ ...A, free: [0, 3] })).toEqual([true, true, true]);
  });
});

describe('validation (§5)', () => {
  it('indices croissants de lignes, au moins une ligne saisie, avec des quantités', () => {
    expect(validateFreeLines([0, 2], [1, 2, 3])).toBeNull();
    expect(validateFreeLines([0, 1, 2], [1, 2, 3])).toMatch(/saisie/);
    expect(validateFreeLines([], [1, 2, 3])).toMatch(/non vide/);
    expect(validateFreeLines([2, 0], [1, 2, 3])).toMatch(/croissants/);
    expect(validateFreeLines([0, 0], [1, 2, 3])).toMatch(/croissants/);
    expect(validateFreeLines([3], [1, 2, 3])).toMatch(/croissants/);
    expect(validateFreeLines([0.5], [1, 2, 3])).toMatch(/croissants/);
    expect(validateFreeLines([0], undefined)).toMatch(/sans quantités/);
  });

  it('réception : journée avec lignes libres valides acceptée, invalides refusées', () => {
    const d = (e: Partial<RecipeEntry>) => day({ entries: [{ recipe_version_id: 'v', blocks: 5, ...e }] });
    expect(entityError('days', d({ quantities: [97, 120, 49], free: [0, 1] }))).toBeNull();
    expect(entityError('days', d({ quantities: [97, 120, 49], free: [0, 1, 2] }))).toMatch(/saisie/);
    expect(entityError('days', d({ free: [0] }))).toMatch(/sans quantités/);
  });
});

const opened: RepeatDB[] = [];
afterEach(async () => {
  for (const db of opened.splice(0)) await db.delete();
});

async function open(): Promise<Repos> {
  const db = new RepeatDB(`v121-${crypto.randomUUID()}`);
  await db.open();
  opened.push(db);
  return createDexieRepos(db);
}

describe('repositories et synchronisation (§6)', () => {
  it('journée : lignes libres enregistrées ; invalides refusées', async () => {
    const repos = await open();
    const e: RecipeEntry = { recipe_version_id: 'v', blocks: 7, quantities: [97, 145, 40], free: [0, 1] };
    const d = await repos.days.create('2026-12-01', 2000, [e]);
    expect(d.entries[0]).toEqual(e);
    await expect(repos.days.update(d.id, { entries: [{ ...e, free: [0, 1, 2] }] })).rejects.toThrow(DataError);
    await expect(repos.days.update(d.id, { entries: [{ recipe_version_id: 'v', blocks: 7, free: [0] }] })).rejects.toThrow(DataError);
  });

  it('format des données du client : 5', () => {
    expect(CLIENT_FORMAT).toBe(5);
  });
});
