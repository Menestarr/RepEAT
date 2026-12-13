/** v1.16 : quantités saisies d'une recette du jour (SPEC-v1.16.md §7). */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { CLIENT_FORMAT } from '../src/cloud/remote';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import { DataError, type Repos } from '../src/data/repos';
import { cookingSnapshotOf } from '../src/domain/cooking';
import {
  addEntries,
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
  type QuantityEdit,
} from '../src/domain/dayEntries';
import { entityError } from '../src/domain/entities';
import { daySummary, naturalTarget, resolveEntry, validQuantities } from '../src/domain/entry';
import { shoppingList } from '../src/domain/shopping';
import type { CookingMode, RecipeEntry, RecipeLine } from '../src/domain/types';
import { validateQuantities } from '../src/domain/validation';
import { day, snap, T0, version } from './helpers';

// Valeurs pour 100 g, arrondies et illustratives.
const THON = snap({ name: 'Thon', kcal_100g: 116, prot_100g: 26, carb_100g: 0, fat_100g: 1 });
const SAUMON = snap({ name: 'Saumon', kcal_100g: 200, prot_100g: 20, carb_100g: 0, fat_100g: 13 });
const RIZ = snap({ name: 'Riz', kcal_100g: 350, prot_100g: 7, carb_100g: 77, fat_100g: 1 });
const AVOCAT = snap({ name: 'Avocat', kcal_100g: 160, prot_100g: 2, carb_100g: 9, fat_100g: 15 });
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

/** Entrée de 700 kcal : 97 g de thon, 145 g de riz, 49 g d'avocat. */
const E: RecipeEntry = { recipe_version_id: 'v-bol', blocks: 7 };

function ok(r: QuantityEdit): RecipeEntry {
  if (!r.ok) throw new Error(r.error);
  return r.entry;
}
const shown = (e: RecipeEntry, v = BOL) => resolveEntry(v, e).lines.map((l) => l.rounded.value);
/** Entrée telle qu'une app v1.16 l'enregistrait : toutes les lignes figées (pas de lignes libres, v1.21). */
function withoutFree(e: RecipeEntry): RecipeEntry {
  const { free: _free, ...rest } = e;
  return rest;
}

describe('withQuantity (§3)', () => {
  it('riz à 120 g : thon et avocat inchangés, kcal réelles arrondies à 50 kcal', () => {
    expect(shown(E)).toEqual([97, 145, 49]);
    const e = ok(withQuantity(BOL, E, 1, { unit: 'g', value: 120 }));
    expect(e.quantities).toEqual([97, 120, 49]);
    const kcal = 97 * 1.16 + 120 * 3.5 + 49 * 1.6; // 610,92
    expect(e.blocks).toBe(6);
    const p = resolveEntry(BOL, e);
    expect(p.manual).toBe(true);
    expect(p.lines.map((l) => l.rounded.value)).toEqual([97, 120, 49]);
    expect(p.macros.kcal).toBeCloseTo(kcal, 6);
    expect(p.manual_gap_kcal).toBeCloseTo(kcal - 600, 6);
    expect(p.delta_kcal).toBeCloseTo(kcal - 600, 6);
    expect(p.warnings).toEqual([]);
  });

  it('valeur saisie gardée telle quelle (125 g reste 125 g), les kcal augmentent aussi', () => {
    const e = ok(withQuantity(BOL, E, 1, { unit: 'g', value: 125 }));
    expect(shown(e)).toEqual([97, 125, 49]);
    const up = ok(withQuantity(BOL, E, 1, { unit: 'g', value: 200 }));
    expect(up.blocks).toBe(manualBlocks(97 * 1.16 + 200 * 3.5 + 49 * 1.6));
    expect(up.blocks).toBeGreaterThan(E.blocks);
  });

  it('deuxième saisie : la première est gardée', () => {
    const e1 = ok(withQuantity(BOL, E, 1, { unit: 'g', value: 120 }));
    const e2 = ok(withQuantity(BOL, e1, 0, { unit: 'g', value: 110 }));
    expect(e2.quantities).toEqual([110, 120, 49]);
  });

  it('0 accepté pour une ligne ; toutes à 0, négatif, unité d’une autre famille ou ligne inconnue : refusés', () => {
    expect(ok(withQuantity(BOL, E, 2, { unit: 'g', value: 0 })).quantities).toEqual([97, 145, 0]);
    const zero = ok(withQuantity(BOL, E, 0, { unit: 'g', value: 0 }));
    const z2 = ok(withQuantity(BOL, zero, 1, { unit: 'g', value: 0 }));
    expect(withQuantity(BOL, z2, 2, { unit: 'g', value: 0 })).toMatchObject({ ok: false });
    expect(withQuantity(BOL, E, 1, { unit: 'g', value: -5 })).toMatchObject({ ok: false });
    expect(withQuantity(BOL, E, 1, { unit: 'g', value: Number.NaN })).toMatchObject({ ok: false });
    expect(withQuantity(BOL, E, 1, { unit: 'u', value: 1 })).toMatchObject({ ok: false });
    expect(withQuantity(BOL, E, 3, { unit: 'g', value: 10 })).toMatchObject({ ok: false });
  });

  it('au moins 50 kcal comptées', () => {
    expect(manualBlocks(10)).toBe(0.5);
    expect(manualBlocks(74.9)).toBe(0.5);
    expect(manualBlocks(75)).toBe(1);
    const tiny = { ...E, quantities: [1, 0, 0] };
    expect(ok(withQuantity(BOL, tiny, 0, { unit: 'g', value: 2 })).blocks).toBe(0.5);
  });

  it('cuillères : saisie en c. à café, stockée dans l’unité de la ligne (c. à soupe)', () => {
    const v = version([riz, { food_id: 'huile', food_snapshot: HUILE, quantity: 1, unit: 'cas' }], { id: 'v2' });
    const e = ok(withQuantity(v, { recipe_version_id: 'v2', blocks: 6 }, 1, { unit: 'cac', value: 1.5 }));
    expect(e.quantities![1]).toBeCloseTo(0.5, 9);
    expect(resolveEntry(v, e).lines[1]!.rounded).toEqual({ unit: 'cac', value: 1.5 });
  });

  it('pièces : saisie en unités', () => {
    const AV_U = snap({ ...AVOCAT, unit_weight_g: 140, is_unit_item: true });
    const v = version([riz, { food_id: 'avocat', food_snapshot: AV_U, quantity: 0.5, unit: 'u' }], { id: 'v3' });
    const e = ok(withQuantity(v, { recipe_version_id: 'v3', blocks: 7 }, 1, { unit: 'u', value: 1 }));
    expect(e.quantities![1]).toBe(1);
    expect(resolveEntry(v, e).lines[1]!.rounded_grams).toBe(140);
  });
});

describe('resolveEntry avec quantités saisies', () => {
  it('liste invalide (longueur, valeur) : ignorée, calcul automatique', () => {
    expect(validQuantities(BOL.lines, [1, 2])).toBeNull();
    expect(validQuantities(BOL.lines, [1, -2, 3])).toBeNull();
    expect(validQuantities(BOL.lines, [1, 2, 3])).toEqual([1, 2, 3]);
    const p = resolveEntry(BOL, { ...E, quantities: [1, 2] });
    expect(p.manual).toBe(false);
    expect(p.lines.map((l) => l.rounded.value)).toEqual([97, 145, 49]);
  });

  it('cible de macros gardée mais sans effet ; naturalTarget = P et L réelles', () => {
    const e = ok(withQuantity(BOL, { ...E, macros: { prot: 40, fat: 10 } }, 1, { unit: 'g', value: 120 }));
    expect(e.macros).toEqual({ prot: 40, fat: 10 });
    const p = resolveEntry(BOL, e);
    expect(p.solution).toBeNull();
    expect(shown(e)).toEqual(e.quantities);
    expect(naturalTarget(BOL, e)).toEqual({ prot: Math.round(p.macros.prot), fat: Math.round(p.macros.fat) });
  });

  it('remplacement : pas d’avertissement de P ni de référence', () => {
    const s = { slot_id: 's', food_id: 'saumon', food_snapshot: SAUMON };
    const e = { ...E, swaps: [s], quantities: [300, 10, 10] };
    const p = resolveEntry(BOL, e);
    expect(p.manual).toBe(true);
    expect(p.warnings).toEqual([]);
    expect(p.reference).toBeNull();
  });

  it('daySummary : compteur à blocs × 100, macros réelles, écart compté', () => {
    const e = ok(withQuantity(BOL, E, 1, { unit: 'g', value: 120 }));
    const s = daySummary([{ version: BOL, entry: e }], 2000);
    const p = resolveEntry(BOL, e);
    expect(s.total_kcal).toBe(600);
    expect(s.macros.kcal).toBeCloseTo(p.macros.kcal, 9);
    expect(s.delta_kcal).toBeCloseTo(p.macros.kcal - 600, 9);
  });

  it('liste de courses : quantités saisies', () => {
    const e = ok(withQuantity(BOL, E, 1, { unit: 'g', value: 120 }));
    const d = day({ date: '2026-11-05', entries: [e] });
    const list = shoppingList([{ id: 'me', name: 'Moi', days: [d] }], new Map([[BOL.id, BOL]]), '2026-11-05', '2026-11-05');
    expect(list.lines.find((l) => l.food_id === 'riz')!.parts).toEqual([{ unit: 'g', value: 120 }]);
  });
});

describe('opérations sur une entrée à quantités saisies (§4)', () => {
  const M = ok(withQuantity(BOL, E, 1, { unit: 'g', value: 120 }));

  it('nouvelles kcal (− / +, saisie, « = reste ») sur une entrée v1.16 (toutes figées) : retour au calcul automatique', () => {
    const legacy = withoutFree(M);
    const r = withBlocks(BOL, legacy, 7);
    expect(r.ok).toBe(true);
    const e = ok(r);
    expect(e.quantities).toBeUndefined();
    expect(e.blocks).toBe(7);
    expect(shown(e)).toEqual([97, 145, 49]);
  });

  it('« Recalculer » : quantités retirées, kcal et cible gardées', () => {
    const e = withoutQuantities({ ...M, macros: { prot: 40, fat: 10 } });
    expect(e).toEqual({ recipe_version_id: 'v-bol', blocks: 6, macros: { prot: 40, fat: 10 } });
  });

  it('fusion : quantités abandonnées', () => {
    const t = plainRecipeEntry(M);
    mergeInto(t, { blocks: 2 });
    expect(t.quantities).toBeUndefined();
    expect(t.blocks).toBe(8);
    const merged = addEntries([M], [{ recipe_version_id: 'v-bol', blocks: 1 }], () => 'r-bol');
    expect(merged).toEqual([{ recipe_version_id: 'v-bol', blocks: 7 }]);
  });

  it('cuisson : quantités gardées, kcal recalculées avec la partie fixe', () => {
    const e = withCooking(BOL, M, POELE);
    expect(e.quantities).toEqual(M.quantities);
    expect(e.cooking).toEqual(cookingSnapshotOf(POELE));
    expect(e.blocks).toBe(manualBlocks(97 * 1.16 + 120 * 3.5 + 49 * 1.6 + HUILE_KCAL));
    expect(withCooking(BOL, e, null).blocks).toBe(6);
  });

  it('remplacement : mêmes grammes de la macro du rôle, arrondis ; autres lignes inchangées ; retour au défaut', () => {
    const e = withSwap(BOL, M, 's', { id: 'saumon', ...SAUMON } as never);
    // 97 g × 26 / 20 = 126,1 g → 125 g (pas de 5 g au-delà de 100 g).
    expect(e.quantities).toEqual([125, 120, 49]);
    expect(e.blocks).toBe(manualBlocks(125 * 2 + 120 * 3.5 + 49 * 1.6));
    const back = withSwap(BOL, e, 's', { id: 'thon', ...THON } as never);
    expect(back.swaps).toBeUndefined();
    // 125 g × 20 / 26 = 96,2 g → 96 g.
    expect(back.quantities).toEqual([96, 120, 49]);
  });

  it('remplacement sans quantités saisies : comportement v1.14', () => {
    const e = withSwap(BOL, E, 's', { id: 'saumon', ...SAUMON } as never);
    expect(e.quantities).toBeUndefined();
    expect(e.blocks).toBe(7);
  });

  it('nouvelle version : quantités retirées ; même version (« Comme hier ») : gardées', () => {
    const v2 = version([thon, riz], { id: 'v-bol-2', recipe_id: 'r-bol' });
    expect(moveToVersion(M, v2).quantities).toBeUndefined();
    expect(moveToVersion(M, BOL).quantities).toEqual(M.quantities);
  });

  it('normalisation : une quantité par ligne, sinon retirées', () => {
    expect(normalizeEntry(BOL, { ...E, quantities: [1, 2] }).quantities).toBeUndefined();
    expect(normalizeEntry(BOL, M).quantities).toEqual(M.quantities);
  });

  it('modèle : quantités non enregistrées', () => {
    expect(templateEntryOf(M, 'r-bol')).toEqual({ recipe_id: 'r-bol', blocks: 6 });
  });
});

describe('validation (§5)', () => {
  it('liste non vide de nombres finis ≥ 0, pas toutes nulles', () => {
    expect(validateQuantities([0, 120, 49])).toBeNull();
    expect(validateQuantities([])).toMatch(/liste/);
    expect(validateQuantities('120')).toMatch(/liste/);
    expect(validateQuantities([1, -1])).toMatch(/positifs/);
    expect(validateQuantities([1, Infinity])).toMatch(/positifs/);
    expect(validateQuantities([0, 0])).toMatch(/nulles/);
  });

  it('réception : journée avec quantités valides acceptée, invalides refusées', () => {
    const d = (e: Partial<RecipeEntry>) => day({ entries: [{ recipe_version_id: 'v', blocks: 5, ...e }] });
    expect(entityError('days', d({ quantities: [97, 120, 49] }))).toBeNull();
    expect(entityError('days', d({ quantities: [97, '120'] as unknown as number[] }))).toMatch(/quantités/);
    expect(entityError('days', d({ quantities: [] }))).toMatch(/quantités/);
  });
});

const opened: RepeatDB[] = [];
afterEach(async () => {
  for (const db of opened.splice(0)) await db.delete();
});

async function open(): Promise<Repos> {
  const db = new RepeatDB(`v116-${crypto.randomUUID()}`);
  await db.open();
  opened.push(db);
  return createDexieRepos(db);
}

describe('repositories et synchronisation (§6)', () => {
  it('journée : quantités enregistrées ; invalides refusées', async () => {
    const repos = await open();
    const e: RecipeEntry = { recipe_version_id: 'v', blocks: 6, quantities: [97, 120, 49] };
    const d = await repos.days.create('2026-12-01', 2000, [e]);
    expect(d.entries[0]).toEqual(e);
    await expect(repos.days.update(d.id, { entries: [{ ...e, quantities: [0, 0, 0] }] })).rejects.toThrow(DataError);
    await expect(repos.days.update(d.id, { entries: [{ ...e, quantities: [-1, 2, 3] }] })).rejects.toThrow(DataError);
  });

  it('format des données du client : au moins 4', () => {
    expect(CLIENT_FORMAT).toBeGreaterThanOrEqual(4);
  });
});
