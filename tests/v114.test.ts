/** v1.14 : recettes modulables, cuisson et assaisonnement (SPEC-v1.14.md §10). */
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { syncOnce } from '../src/cloud/engine';
import { isUpdateRequired, UPDATE_REQUIRED_MESSAGE } from '../src/cloud/remote';
import { toSyncError } from '../src/cloud/supabaseRemote';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import { DataError, type Repos } from '../src/data/repos';
import { lineGrams, lineMacros } from '../src/domain/calc';
import { cookingContext, cookingForNewEntry, cookingSnapshotOf, groupUsage, outdatedByMode, overrideState } from '../src/domain/cooking';
import { conversionCandidates, DEFAULT_PORTION_KCAL, typicalPortionKcal } from '../src/domain/convert';
import { phasePicks } from '../src/domain/cycleMatch';
import { wholeRecipeBlocks } from '../src/domain/dayInput';
import {
  addEntries,
  entryFromTemplate,
  entryIdentity,
  entryKey,
  moveToVersion,
  newEntry,
  normalizeEntry,
  replaceEntry,
  templateEntryOf,
  withCooking,
  withSwap,
} from '../src/domain/dayEntries';
import { entityError } from '../src/domain/entities';
import { daySummary, meetsTarget, naturalTarget, resolveEntry, startAmount } from '../src/domain/entry';
import { MACRO_TOLERANCE_G, solveRoleScales } from '../src/domain/macroTarget';
import { sharedSheet, shoppingList } from '../src/domain/shopping';
import { suggest } from '../src/domain/suggest';
import type {
  CookingMode,
  CookingOverride,
  CookingSnapshot,
  DayEntry,
  ExtraLine,
  Food,
  FoodSnapshot,
  RecipeEntry,
  RecipeLine,
  RecipeVersion,
  Swap,
} from '../src/domain/types';
import { sameContent } from '../src/domain/versions';
import { FakeRemote } from './fakeRemote';
import { day, food, snap, T0, T1, version } from './helpers';

// Valeurs pour 100 g de l'exemple de la spec (§3.4).
const POULET = snap({ name: 'Poulet', kcal_100g: 110, prot_100g: 23, carb_100g: 0, fat_100g: 2 });
const SAUMON = snap({ name: 'Saumon', kcal_100g: 200, prot_100g: 20, carb_100g: 0, fat_100g: 13 });
const RIZ = snap({ name: 'Riz', kcal_100g: 350, prot_100g: 7, carb_100g: 77, fat_100g: 1 });
const BOEUF = snap({ name: 'Bœuf haché 20 %', kcal_100g: 250, prot_100g: 17, carb_100g: 0, fat_100g: 20 });
const AVOCAT = snap({ name: 'Avocat', kcal_100g: 160, prot_100g: 2, carb_100g: 9, fat_100g: 15 });
const HUILE = snap({ name: "Huile d'olive", kcal_100g: 900, prot_100g: 0, carb_100g: 0, fat_100g: 100, density_g_ml: 0.92 });
const SEL = snap({ name: 'Sel', kcal_100g: 0, prot_100g: 0, carb_100g: 0, fat_100g: 0 });

const SLOT = 's-prot';
const GROUP = 'g-prot';

const poulet = (p: Partial<RecipeLine> = {}): RecipeLine => ({
  food_id: 'poulet',
  food_snapshot: POULET,
  quantity: 150,
  unit: 'g',
  group_id: GROUP,
  slot_id: SLOT,
  ...p,
});
const riz = (p: Partial<RecipeLine> = {}): RecipeLine => ({ food_id: 'riz', food_snapshot: RIZ, quantity: 100, unit: 'g', ...p });
const swap = (food_id: string, food_snapshot: FoodSnapshot, slot_id = SLOT): Swap => ({ slot_id, food_id, food_snapshot });
const extra = (food_id: string, food_snapshot: FoodSnapshot, quantity: number, unit: ExtraLine['unit']): ExtraLine => ({
  food_id,
  food_snapshot,
  quantity,
  unit,
});

const POELE: CookingMode = {
  id: 'm-poele',
  name: 'Poêle',
  lines: [extra('huile', HUILE, 1, 'cas')],
  archived: false,
  created_at: T0,
  updated_at: T0,
};
const EAU: CookingMode = { id: 'm-eau', name: "Poêle à l'eau", lines: [], archived: false, created_at: T0, updated_at: T0 };
const FOUR: CookingMode = { id: 'm-four', name: 'Four', lines: [], archived: true, created_at: T0, updated_at: T0 };

/** Bol de l'exemple : 150 g de poulet (interchangeable), 100 g de riz, sans cuisson. */
const BOL = version([poulet(), riz()], { id: 'v-bol', recipe_id: 'r-bol' });
const HUILE_KCAL = 15 * 0.92 * 9; // 1 c. à soupe : 13,8 g → 124,2 kcal

const override = (id: string, replacement_id: string | null, p: Partial<CookingOverride> = {}): CookingOverride => ({
  id,
  replacement_id,
  created_at: T0,
  updated_at: T0,
  ...p,
});

// ---------- resolveEntry (§3) ----------

describe('resolveEntry : partie fixe (§3.1)', () => {
  const v = version([poulet(), riz()], { cooking: cookingSnapshotOf(POELE), extras: [extra('sel', SEL, 1, 'pincee')] });

  it('fixe par portion, déduite des kcal des lignes principales ; total = blocs × 100', () => {
    const p = resolveEntry(v, { blocks: 5 });
    expect(p.fixed_macros.kcal).toBeCloseTo(HUILE_KCAL);
    expect(p.main_macros.kcal).toBeCloseTo(500 - HUILE_KCAL);
    expect(p.macros.kcal).toBeCloseTo(500);
    expect(p.fixed.map((l) => [l.name, l.source, l.rounded])).toEqual([
      ["Huile d'olive", 'cooking', { unit: 'cac', value: 3 }],
      ['Sel', 'extra', { unit: 'pincee', value: 1 }],
    ]);
    // Même partie fixe quel que soit le nombre de blocs.
    expect(resolveEntry(v, { blocks: 9 }).fixed_macros.kcal).toBeCloseTo(HUILE_KCAL);
    expect(p.warnings).toEqual([]);
  });

  it('cuisson de l’entrée : null = aucune, objet = autre mode', () => {
    expect(resolveEntry(v, { blocks: 5, cooking: null }).fixed_macros.kcal).toBe(0);
    expect(resolveEntry(v, { blocks: 5, cooking: cookingSnapshotOf(EAU) }).cooking?.name).toBe("Poêle à l'eau");
    expect(resolveEntry(v, { blocks: 5 }).cooking?.mode_id).toBe('m-poele');
  });

  it('K_main ≤ 0 : lignes principales à 0, avertissement ; compteur à blocs × 100, macros réelles', () => {
    const p = resolveEntry(v, { blocks: 1 });
    expect(p.lines.every((l) => l.grams === 0)).toBe(true);
    expect(p.warnings).toEqual(['Cuisson et assaisonnement : 124 kcal, plus que la portion.']);
    const s = daySummary([{ version: v, entry: { blocks: 1 } }], 2000);
    expect(s.total_kcal).toBe(100);
    expect(s.macros.kcal).toBeCloseTo(HUILE_KCAL);
  });

  it('cible explicite : cible − F pour les lignes principales (P et L bornées à 0)', () => {
    const target = { prot: 40, fat: 20 };
    const p = resolveEntry(v, { blocks: 5, macros: target });
    const groups = {
      prot: lineMacros(poulet()),
      carb: lineMacros(riz()),
      fat: { kcal: 0, prot: 0, carb: 0, fat: 0 },
    };
    const direct = solveRoleScales(groups, 500 - HUILE_KCAL, { prot: 40, fat: 20 - HUILE_KCAL / 9 })!;
    expect(p.solution!.scales.prot).toBeCloseTo(direct.scales.prot);
    expect(p.solution!.scales.carb).toBeCloseTo(direct.scales.carb);
    // L de la cible sous la partie fixe : bornée à 0.
    const q = resolveEntry(v, { blocks: 5, macros: { prot: 40, fat: 5 } });
    const zero = solveRoleScales(groups, 500 - HUILE_KCAL, { prot: 40, fat: 0 })!;
    expect(q.solution!.scales.prot).toBeCloseTo(zero.scales.prot);
    // Cible de L sous la partie fixe : jamais atteinte par l'entrée entière.
    expect(meetsTarget(q.macros, { prot: 40, fat: 5 })).toBe(false);
  });

  it('naturalTarget : calculé sur l’entrée résolue, partie fixe comprise', () => {
    const t = naturalTarget(v, { blocks: 5 });
    const m = resolveEntry(v, { blocks: 5 }).macros;
    expect(t).toEqual({ prot: Math.round(m.prot), fat: Math.round(m.fat) });
    expect(m.fat).toBeGreaterThan(13.8);
  });
});

describe('resolveEntry : remplacement (§3.3, §3.4)', () => {
  it('sans remplacement : exemple de la spec, 146 g poulet, 97 g riz, P 40 g, L 4 g', () => {
    const p = resolveEntry(BOL, { blocks: 5 });
    expect(p.lines.map((l) => Math.round(l.grams))).toEqual([146, 97]);
    expect(Math.round(p.macros.prot)).toBe(40);
    expect(Math.round(p.macros.fat)).toBe(4);
    expect(p.reference).toBeNull();
  });

  it('quantité de départ : mêmes grammes de la macro du rôle (172,5 g de saumon)', () => {
    expect(startAmount(poulet(), SAUMON)).toEqual({ unit: 'g', value: 172.5 });
    // Rôle de la ligne d'origine, même si celui du remplaçant diffère (saumon : lipides).
    const p = resolveEntry(BOL, { blocks: 5, swaps: [swap('saumon', SAUMON)] });
    expect(p.main[0]!.role).toBe('prot');
    expect(p.main[0]!.quantity).toBeCloseTo(172.5);
  });

  it('replis : sans la macro du rôle, équivalence en kcal ; sans kcal, mêmes grammes', () => {
    const sansP = snap({ name: 'Sans P', kcal_100g: 350, prot_100g: null });
    expect(startAmount(poulet(), sansP).value).toBeCloseTo((150 * 110) / 350);
    const vide = snap({ name: 'Vide', kcal_100g: null, prot_100g: null });
    expect(startAmount(poulet(), vide).value).toBe(150);
  });

  it('unité : u si la ligne est en u et que le remplaçant a un poids unitaire, sinon g', () => {
    const oeuf = snap({ name: 'Œuf', kcal_100g: 140, prot_100g: 12, fat_100g: 10, unit_weight_g: 50, is_unit_item: true });
    const gros = snap({ name: 'Gros œuf', kcal_100g: 140, prot_100g: 12, fat_100g: 10, unit_weight_g: 60, is_unit_item: true });
    const l = { ...poulet(), food_snapshot: oeuf, quantity: 2, unit: 'u' as const };
    expect(startAmount(l, gros)).toEqual({ unit: 'u', value: (100 * 12) / 12 / 60 });
    expect(startAmount(l, POULET).unit).toBe('g');
    expect(startAmount(poulet(), gros).unit).toBe('g');
  });

  it('saumon : kcal exactes, P tenues à 0,5 g, L au plus près (189 g saumon, 35 g riz, L 25 g)', () => {
    const def = resolveEntry(BOL, { blocks: 5 });
    const p = resolveEntry(BOL, { blocks: 5, swaps: [swap('saumon', SAUMON)] });
    expect(p.macros.kcal).toBeCloseTo(500, 6);
    expect(Math.abs(p.macros.prot - def.macros.prot)).toBeLessThanOrEqual(MACRO_TOLERANCE_G);
    expect(p.lines.map((l) => Math.round(l.grams))).toEqual([189, 35]);
    expect(Math.round(p.macros.fat)).toBe(25);
    expect(p.reference!.fat).toBeCloseTo(def.macros.fat);
    expect(p.warnings).toEqual([]);
    expect(p.lines[0]!).toMatchObject({ food_id: 'saumon', name: 'Saumon', swapped: true, slot_id: SLOT });
  });

  it('avec une ligne L réglable, elle diminue pour rapprocher les L de la recette d’origine', () => {
    const v = version([poulet(), riz(), { food_id: 'avocat', food_snapshot: AVOCAT, quantity: 50, unit: 'g' }]);
    const def = resolveEntry(v, { blocks: 5 });
    const p = resolveEntry(v, { blocks: 5, swaps: [swap('saumon', SAUMON)] });
    const avocatDef = def.lines[2]!.grams;
    expect(p.lines[2]!.grams).toBeLessThan(avocatDef);
    expect(p.macros.kcal).toBeCloseTo(500, 6);
    expect(Math.abs(p.macros.prot - def.macros.prot)).toBeLessThanOrEqual(MACRO_TOLERANCE_G);
    // Plus proche des L d'origine que sans ligne L réglable.
    const sansL = resolveEntry(BOL, { blocks: 5, swaps: [swap('saumon', SAUMON)] });
    expect(Math.abs(p.macros.fat - def.macros.fat)).toBeLessThan(Math.abs(sansL.macros.fat - resolveEntry(BOL, { blocks: 5 }).macros.fat));
  });

  it('remplaçant trop calorique par gramme de protéines : glucides à 0, P intenables, avertissement', () => {
    const p = resolveEntry(BOL, { blocks: 5, swaps: [swap('boeuf', BOEUF)] });
    expect(p.lines[1]!.grams).toBeCloseTo(0, 6);
    expect(p.macros.kcal).toBeCloseTo(500, 6);
    expect(p.warnings).toHaveLength(1);
    expect(p.warnings[0]).toMatch(/^Avec Bœuf haché 20 % : P 34 g au lieu de 40 g\.$/);
  });

  it('cible explicite avec remplacement : la cible de l’utilisateur prime, pas d’avertissement de P', () => {
    const p = resolveEntry(BOL, { blocks: 5, swaps: [swap('boeuf', BOEUF)], macros: { prot: 30, fat: 20 } });
    expect(p.warnings).toEqual([]);
    expect(p.solution).not.toBeNull();
  });

  it('Swap orphelin (slot absent de la version) ou vers l’aliment par défaut : ignoré', () => {
    const def = resolveEntry(BOL, { blocks: 5 });
    const p = resolveEntry(BOL, { blocks: 5, swaps: [swap('saumon', SAUMON, 'inconnu'), swap('poulet', POULET)] });
    expect(p.swaps).toEqual([]);
    expect(p.lines.map((l) => l.grams)).toEqual(def.lines.map((l) => l.grams));
  });
});

// ---------- Réglage personnel de cuisson (§2.2) ----------

describe('réglage personnel de cuisson', () => {
  const V = version([poulet(), riz()], { id: 'v-poele', recipe_id: 'r', cooking: cookingSnapshotOf(POELE) });
  const ctxOf = (overrides: CookingOverride[], modes = [POELE, EAU, FOUR]) => cookingContext(overrides, modes);

  it('appliqué à l’ajout : mode de remplacement, ou aucune cuisson', () => {
    expect(newEntry(V, 5, ctxOf([override('m-poele', 'm-eau')])).cooking).toEqual(cookingSnapshotOf(EAU));
    expect(newEntry(V, 5, ctxOf([override('m-poele', null)])).cooking).toBeNull();
    expect('cooking' in newEntry(V, 5, ctxOf([]))).toBe(false);
  });

  it('ignoré si le mode de remplacement est archivé ou supprimé, ou si le réglage est retiré', () => {
    const ctx = ctxOf([override('m-poele', 'm-four')]);
    expect(overrideState('m-poele', ctx.overrides, ctx.modes)).toEqual({ kind: 'invalid', replacement_id: 'm-four' });
    expect('cooking' in newEntry(V, 5, ctx)).toBe(false);
    expect(cookingForNewEntry(V, ctxOf([override('m-poele', 'gone')]).overrides, ctx.modes)).toBeUndefined();
    expect(cookingForNewEntry(V, ctxOf([override('m-poele', null, { deleted_at: T1 })]).overrides, ctx.modes)).toBeUndefined();
  });

  it('recette sans cuisson : aucun effet', () => {
    expect('cooking' in newEntry(BOL, 5, ctxOf([override('m-poele', null)]))).toBe(false);
  });

  it('appliqué à la suggestion (portion entière avec la cuisson remplacée)', () => {
    const recipe = { id: 'r', name: 'Bol', archived: false };
    const ctx = ctxOf([override('m-poele', null)]);
    const cooking = cookingForNewEntry(V, ctx.overrides, ctx.modes);
    expect([wholeRecipeBlocks(V), wholeRecipeBlocks(V, { cooking: null })]).toEqual([6.5, 5]);
    const withOil = suggest({ recipes: [{ recipe, version: V }], remainingKcal: 2000, remainingProt: null, remainingFat: null, inMenu: new Set() });
    const without = suggest({
      recipes: [{ recipe, version: V, entry: { cooking } }],
      remainingKcal: 2000,
      remainingProt: null,
      remainingFat: null,
      inMenu: new Set(),
    });
    expect(withOil[0]!.blocks).toBe(6.5);
    expect(without[0]!.blocks).toBe(5);
    expect(without[0]!.fat).toBeLessThan(withOil[0]!.fat);
  });

  it('appliqué au modèle sans cooking_mode_id, pas au modèle qui en a un', () => {
    const ctx = ctxOf([override('m-poele', 'm-eau')]);
    const foods = new Map<string, Food | undefined>();
    expect(entryFromTemplate({ recipe_id: 'r', blocks: 5 }, V, foods, ctx).entry.cooking).toEqual(cookingSnapshotOf(EAU));
    expect('cooking' in entryFromTemplate({ recipe_id: 'r', blocks: 5, cooking_mode_id: 'm-poele' }, V, foods, ctx).entry).toBe(false);
    expect(entryFromTemplate({ recipe_id: 'r', blocks: 5, cooking_mode_id: null }, V, foods, ctx).entry.cooking).toBeNull();
  });

  it('appliqué à la nouvelle version sur une entrée sans cuisson ; « Comme hier » copie telle quelle', () => {
    const ctx = ctxOf([override('m-poele', null)]);
    const e: DayEntry = { recipe_version_id: BOL.id, blocks: 5 };
    expect(moveToVersion(e, V, ctx).cooking).toBeNull();
    expect('cooking' in moveToVersion(e, V)).toBe(false);
    // Entrée qui a déjà une cuisson : gardée.
    expect(moveToVersion({ ...e, cooking: cookingSnapshotOf(EAU) }, V, ctx).cooking).toEqual(cookingSnapshotOf(EAU));
  });

  it('sans effet sur les entrées existantes : la cuisson est figée dans l’entrée', () => {
    const e = newEntry(V, 5, ctxOf([override('m-poele', null)]));
    // Le réglage change ensuite : le calcul de l'entrée ne lit que l'entrée.
    expect(resolveEntry(V, e).fixed_macros.kcal).toBe(0);
    const e2 = newEntry(V, 5, ctxOf([]));
    expect(resolveEntry(V, e2).fixed_macros.kcal).toBeCloseTo(HUILE_KCAL);
  });
});

// ---------- Validation (§2.3) ----------

describe('validation des nouvelles entités et champs', () => {
  const ts = { created_at: T0, updated_at: T0 };
  const xl = { food_id: 'h', food_snapshot: HUILE, quantity: 1, unit: 'cas' };

  it('groupes : nom non vide, food_ids sans doublon', () => {
    expect(entityError('foodGroups', { id: 'g', name: 'P', food_ids: ['a', 'b'], archived: false, ...ts })).toBeNull();
    expect(entityError('foodGroups', { id: 'g', name: ' ', food_ids: [], archived: false, ...ts })).toMatch(/name/);
    expect(entityError('foodGroups', { id: 'g', name: 'P', food_ids: ['a', 'a'], archived: false, ...ts })).toMatch(/doublon/);
    expect(entityError('foodGroups', { id: 'g', name: 'P', food_ids: [1], archived: false, ...ts })).toMatch(/food_ids/);
  });

  it('modes : nom, lignes valides (quantité > 0, u avec poids unitaire)', () => {
    expect(entityError('cookingModes', { id: 'm', name: 'Poêle', lines: [xl], archived: false, ...ts })).toBeNull();
    expect(entityError('cookingModes', { id: 'm', name: 'Four', lines: [], archived: false, ...ts })).toBeNull();
    expect(entityError('cookingModes', { id: 'm', name: 'P', lines: [{ ...xl, quantity: 0 }], archived: false, ...ts })).toMatch(/quantité/);
    expect(entityError('cookingModes', { id: 'm', name: 'P', lines: [{ ...xl, unit: 'u' }], archived: false, ...ts })).toMatch(/poids unitaire/);
  });

  it('réglage personnel : replacement_id texte ou null, différent de id', () => {
    expect(entityError('cookingOverrides', { id: 'm', replacement_id: null, ...ts })).toBeNull();
    expect(entityError('cookingOverrides', { id: 'm', replacement_id: 'n', ...ts })).toBeNull();
    expect(entityError('cookingOverrides', { id: 'm', replacement_id: 'm', ...ts })).toMatch(/lui-même/);
    expect(entityError('cookingOverrides', { id: 'm', replacement_id: 3, ...ts })).toMatch(/replacement_id/);
  });

  it('version : group_id et slot_id ensemble, slot unique, cuisson et assaisonnement valides', () => {
    const v = (p: Partial<RecipeVersion>) => ({ ...version([poulet(), riz()]), ...p });
    expect(entityError('recipeVersions', v({ cooking: cookingSnapshotOf(POELE), extras: [extra('s', SEL, 1, 'pincee')] }))).toBeNull();
    expect(entityError('recipeVersions', v({ lines: [{ ...poulet(), slot_id: undefined }] }))).toMatch(/ensemble/);
    expect(entityError('recipeVersions', v({ lines: [poulet(), poulet()] }))).toMatch(/double/);
    expect(entityError('recipeVersions', v({ extras: [{ ...extra('s', SEL, 1, 'pincee'), quantity: -1 }] }))).toMatch(/quantité/);
    expect(entityError('recipeVersions', v({ cooking: { mode_id: 'm', name: 'X' } as unknown as CookingSnapshot }))).toMatch(/lines/);
  });

  it('journée : swaps valides et uniques, cuisson absente, null ou instantané', () => {
    const d = (e: Partial<DayEntry>) => day({ entries: [{ recipe_version_id: 'v', blocks: 5, ...e }] });
    expect(entityError('days', d({ swaps: [swap('saumon', SAUMON)], cooking: null }))).toBeNull();
    expect(entityError('days', d({ cooking: cookingSnapshotOf(POELE) }))).toBeNull();
    expect(entityError('days', d({ swaps: [swap('a', SAUMON), swap('b', SAUMON)] }))).toMatch(/double/);
    expect(entityError('days', d({ swaps: [{ slot_id: 's', food_id: 'a' } as Swap] }))).toMatch(/food_snapshot/);
    expect(entityError('days', d({ cooking: 'poele' as unknown as null }))).toMatch(/cooking/);
  });

  it('modèle : swaps sans doublon, cooking_mode_id absent, null ou texte', () => {
    const t = (e: object) => ({ id: 't', name: 'S', entries: [{ recipe_id: 'r', blocks: 5, ...e }], ...ts });
    expect(entityError('templates', t({ swaps: [{ slot_id: 's', food_id: 'a' }], cooking_mode_id: null }))).toBeNull();
    expect(entityError('templates', t({ cooking_mode_id: 'm' }))).toBeNull();
    expect(entityError('templates', t({ swaps: [{ slot_id: 's', food_id: 'a' }, { slot_id: 's', food_id: 'b' }] }))).toMatch(/double/);
    expect(entityError('templates', t({ cooking_mode_id: 3 }))).toMatch(/cooking_mode_id/);
  });
});

// ---------- Identité, fusion, modèles (§5) ----------

describe('identité et fusion des entrées', () => {
  const versions = new Map([[BOL.id, BOL]]);
  const recipeOf = (id: string) => versions.get(id)?.recipe_id;
  const base: RecipeEntry = { recipe_version_id: BOL.id, blocks: 5, meal: 'dejeuner' };
  const saumon = withSwap(BOL, base, SLOT, { ...food({ id: 'saumon' }), ...SAUMON });

  it('remplacements différents : entrées distinctes ; même combinaison : fusionnées', () => {
    expect(entryIdentity('r-bol', base)).not.toBe(entryIdentity('r-bol', saumon));
    expect(entryKey(base)).not.toBe(entryKey(saumon));
    const day1 = addEntries([base], [saumon], recipeOf);
    expect(day1).toHaveLength(2);
    const day2 = addEntries(day1, [{ ...saumon, blocks: 2 }], recipeOf);
    expect(day2.map((e) => (e as RecipeEntry).blocks)).toEqual([5, 7]);
  });

  it('changer un remplacement vers une combinaison déjà présente fusionne (blocs additionnés)', () => {
    const entries = [base, { ...saumon, blocks: 3 }];
    const back = withSwap(BOL, entries[1]!, SLOT, { ...food({ id: 'poulet' }), ...POULET });
    expect(back.swaps).toBeUndefined();
    const r = replaceEntry(entries, 1, back, recipeOf);
    expect(r.entries).toHaveLength(1);
    expect((r.entries[0] as RecipeEntry).blocks).toBe(8);
    expect(r.index).toBe(0);
  });

  it('cuisson différente : entrées distinctes ; normalisée si identique à la version', () => {
    const none = withCooking(BOL, base, null);
    expect('cooking' in none).toBe(false); // la version n'a pas de cuisson : « aucune » = la version
    const eau = withCooking(BOL, base, EAU);
    expect(entryIdentity('r-bol', eau)).not.toBe(entryIdentity('r-bol', base));
  });

  it('normalisation : remplacement vers l’aliment par défaut retiré, slot inconnu retiré', () => {
    const e = normalizeEntry(BOL, { ...base, swaps: [swap('poulet', POULET), swap('x', SAUMON, 'inconnu')] });
    expect(e.swaps).toBeUndefined();
  });

  it('modèle : remplacements et cuisson enregistrés ; slot absent ou aliment supprimé ignorés', () => {
    const t = templateEntryOf({ ...saumon, cooking: cookingSnapshotOf(EAU) }, 'r-bol');
    expect(t).toEqual({ recipe_id: 'r-bol', blocks: 5, meal: 'dejeuner', swaps: [{ slot_id: SLOT, food_id: 'saumon' }], cooking_mode_id: 'm-eau' });
    const ctx = cookingContext([], [EAU]);
    // Instantané relu depuis l'aliment actuel.
    const saumonV2 = food({ id: 'saumon', name: 'Saumon frais', kcal_100g: 210, prot_100g: 20, fat_100g: 14 });
    const ok = entryFromTemplate(t, BOL, new Map([['saumon', saumonV2]]), ctx);
    expect(ok.ignored).toBe(0);
    expect(ok.entry.swaps![0]!.food_snapshot.name).toBe('Saumon frais');
    expect(ok.entry.cooking).toEqual(cookingSnapshotOf(EAU));
    // Aliment supprimé, slot absent, mode supprimé.
    expect(entryFromTemplate(t, BOL, new Map([['saumon', { ...saumonV2, deleted_at: T1 }]]), ctx).ignored).toBe(1);
    const sansSlot = version([riz()], { id: 'v2', recipe_id: 'r-bol' });
    expect(entryFromTemplate(t, sansSlot, new Map([['saumon', saumonV2]]), ctx).ignored).toBe(1);
    const gone = entryFromTemplate(t, BOL, new Map([['saumon', saumonV2]]), cookingContext([], [{ ...EAU, deleted_at: T1 }]));
    expect(gone.ignored).toBe(1);
    expect('cooking' in gone.entry).toBe(false);
  });

  it('nouvelle version : remplacements gardés si leur slot existe', () => {
    const v2 = version([poulet({ quantity: 200 }), riz()], { id: 'v2', recipe_id: 'r-bol' });
    expect(moveToVersion(saumon, v2).swaps).toEqual(saumon.swaps);
    const v3 = version([riz()], { id: 'v3', recipe_id: 'r-bol' });
    expect(moveToVersion(saumon, v3).swaps).toBeUndefined();
  });
});

// ---------- sameContent, courses, feuille, cycle (§2.1, §8) ----------

describe('sameContent', () => {
  it('compare lignes, cuisson et assaisonnement ; champs absents = vides', () => {
    const a = version([poulet(), riz()]);
    expect(sameContent(a, { lines: a.lines, extras: [] })).toBe(true);
    expect(sameContent(a, { lines: a.lines, cooking: cookingSnapshotOf(POELE) })).toBe(false);
    expect(sameContent(a, { lines: a.lines, extras: [extra('s', SEL, 1, 'pincee')] })).toBe(false);
    expect(sameContent({ lines: a.lines, cooking: cookingSnapshotOf(POELE) }, { lines: a.lines, cooking: cookingSnapshotOf({ ...POELE, name: 'Wok' }) })).toBe(false);
  });
});

describe('effets sur l’existant (§8)', () => {
  const V = version([poulet(), riz()], { id: 'v-bol', recipe_id: 'r-bol', cooking: cookingSnapshotOf(POELE) });
  const versions = new Map<string, RecipeVersion>([[V.id, V]]);
  const saumonEntry: DayEntry = { recipe_version_id: V.id, blocks: 5, swaps: [swap('saumon', SAUMON)] };

  it('liste de courses : remplaçant compté, partie fixe en quantité saisie, additionnée par unité', () => {
    const days = [
      day({ id: 'a', date: '2026-03-01', entries: [saumonEntry] }),
      day({ id: 'b', date: '2026-03-02', entries: [{ recipe_version_id: V.id, blocks: 5 }] }),
    ];
    const res = shoppingList([{ id: 'moi', name: 'Moi', days }], versions, '2026-03-01', '2026-03-07');
    const names = res.lines.map((l) => l.name);
    expect(names).toEqual(["Huile d'olive", 'Poulet', 'Riz', 'Saumon']);
    const huile = res.lines.find((l) => l.food_id === 'huile')!;
    expect(huile.parts).toEqual([{ unit: 'cac', value: 6 }]);
    expect(huile.days).toBe(2);
    expect(res.lines.find((l) => l.food_id === 'saumon')!.days).toBe(1);
  });

  it('feuille du foyer : chaque part avec ses remplacements, total compté', () => {
    const sheet = sharedSheet(
      [
        { id: 'a', name: 'A', entries: [saumonEntry] },
        { id: 'b', name: 'B', entries: [{ recipe_version_id: V.id, blocks: 5, cooking: null }] },
      ],
      versions,
    );
    const r = sheet.groups[0]!.recipes[0]!;
    expect(r.parts.map((p) => p.portion.lines[0]!.name)).toEqual(['Saumon', 'Poulet']);
    expect(r.parts[1]!.portion.fixed).toEqual([]);
    expect(r.total.map((l) => l.name)).toEqual(["Huile d'olive", 'Poulet', 'Riz', 'Saumon']);
  });

  it('cycleMatch : lignes principales après remplacement, partie fixe exclue', () => {
    const recipe = { id: 'r-bol', name: 'Bol', archived: false };
    const poisson = snap({ name: 'Saumon, cru', kcal_100g: 200, prot_100g: 20, fat_100g: 13 });
    const before = phasePicks({ phase: 'luteale', recipes: [{ recipe, version: V }] });
    const after = phasePicks({ phase: 'luteale', recipes: [{ recipe, version: V, swaps: [swap('saumon', poisson)] }] });
    expect(before.some((p) => p.matches.includes('Poisson'))).toBe(false);
    expect(after[0]?.matches).toContain('Poisson');
  });

  it('groupes : nombre de recettes qui les utilisent ; mode : recettes à mettre à jour', () => {
    expect(groupUsage([V, version([riz()], { recipe_id: 'r2' })]).get(GROUP)).toBe(1);
    expect(outdatedByMode(POELE, [V])).toEqual([]);
    expect(outdatedByMode({ ...POELE, lines: [extra('huile', HUILE, 2, 'cas')] }, [V])).toEqual(['r-bol']);
  });
});

// ---------- Conversion (§7) ----------

describe('conversion des recettes existantes', () => {
  const oil = (q: number): RecipeLine => ({ food_id: 'huile', food_snapshot: HUILE, quantity: q, unit: 'cas' });
  const sel = { food_id: 'sel', food_snapshot: SEL, quantity: 2, unit: 'g' } as RecipeLine;

  it('portion type : médiane des 30 dernières journées validées, sinon 500 kcal', () => {
    const recipeOf = (id: string) => (id === 'v' ? 'r' : 'autre');
    expect(typicalPortionKcal('r', [], recipeOf)).toBe(DEFAULT_PORTION_KCAL);
    const days = [
      day({ id: 'a', date: '2026-03-01', status: 'validated', entries: [{ recipe_version_id: 'v', blocks: 4 }] }),
      day({ id: 'b', date: '2026-03-02', status: 'validated', entries: [{ recipe_version_id: 'v', blocks: 6 }] }),
      day({ id: 'c', date: '2026-03-03', status: 'validated', entries: [{ recipe_version_id: 'v', blocks: 7 }] }),
      day({ id: 'd', date: '2026-03-04', status: 'draft', entries: [{ recipe_version_id: 'v', blocks: 20 }] }),
    ];
    expect(typicalPortionKcal('r', days, recipeOf)).toBe(600);
    expect(typicalPortionKcal('r', days.slice(0, 2), recipeOf)).toBe(500);
  });

  it('huile : en cuisson (mode existant avec cet aliment, sinon préréglage Poêle) ; petite ligne : en assaisonnement', () => {
    const v = version([poulet({ group_id: undefined, slot_id: undefined }), riz(), oil(2), sel]);
    const total = 165 + 350 + 2 * HUILE_KCAL;
    const none = conversionCandidates(v, [], 500);
    expect(none.oilOnly).toBe(false);
    expect(none.candidates.map((c) => [c.index, c.kind])).toEqual([
      [2, 'cooking'],
      [3, 'extra'],
    ]);
    expect(none.candidates[0]!.mode).toBeNull();
    // 2 c. à soupe × 500 / total, arrondi au ½ c. à café.
    const tsp = Math.round(((2 * 3 * 500) / total) * 2) / 2;
    expect(none.candidates[0]).toMatchObject(tsp % 3 === 0 ? { quantity: tsp / 3, unit: 'cas' } : { quantity: tsp, unit: 'cac' });
    expect(conversionCandidates(v, [POELE], 500).candidates[0]!.mode).toEqual({ id: 'm-poele', name: 'Poêle' });
    // Ligne interchangeable jamais proposée ; grosse ligne non plus.
    expect(conversionCandidates(version([poulet(), riz()]), [], 500).candidates).toEqual([]);
  });

  it('recette à un seul ingrédient d’huile : archivage proposé', () => {
    expect(conversionCandidates(version([oil(1)]), [], 500)).toMatchObject({ oilOnly: true, candidates: [] });
  });
});

// ---------- Synchronisation, Dexie, RPE18 (§9) ----------

describe('RPE18', () => {
  it('toSyncError : refus serveur, sans nouvel essai, message de mise à jour', () => {
    const err = toSyncError({ error: { code: 'RPE18', message: "Mets à jour l'app pour enregistrer." }, status: 400 })!;
    expect(err.kind).toBe('server');
    expect(err.message).toBe(UPDATE_REQUIRED_MESSAGE);
    expect(isUpdateRequired(err)).toBe(true);
    expect(isUpdateRequired(toSyncError({ error: { code: 'RPE14', message: 'x' }, status: 400 }))).toBe(false);
  });
});

const USER = '00000000-0000-4000-8000-00000000000a';
const opened: RepeatDB[] = [];
afterEach(async () => {
  for (const db of opened.splice(0)) await db.delete();
});

async function open(): Promise<{ db: RepeatDB; repos: Repos }> {
  const db = new RepeatDB(`v114-${crypto.randomUUID()}`);
  await db.open();
  opened.push(db);
  return { db, repos: createDexieRepos(db) };
}

describe('migration Dexie version(5)', () => {
  it('une base v4 s’ouvre en v5 : tables de la cuisine vides, curseurs remis à zéro, données intactes', async () => {
    const name = `v114-legacy-${crypto.randomUUID()}`;
    const v4 = new Dexie(name);
    v4.version(4).stores({
      foods: 'id, name, ciqual_code, barcode',
      recipes: 'id, name, category',
      recipeVersions: 'id, recipe_id, created_at',
      phases: 'id, start_date',
      days: 'id, date',
      templates: 'id',
      settings: 'key',
      recipeDrafts: 'id, recipe_id, updated_at',
      outbox: 'key, table',
      syncState: 'key',
      cycleSettings: 'id',
      periods: 'id, start_date',
    });
    await v4.table('foods').add(food({ id: 'f1' }));
    await v4.table('syncState').bulkPut([
      { key: 'user_id', value: USER },
      { key: `cursor:${USER}`, value: 42 },
      { key: 'cursor:h1', value: 7 },
    ]);
    v4.close();
    const db = new RepeatDB(name);
    await db.open();
    opened.push(db);
    expect(db.verno).toBe(5);
    expect(await db.foods.get('f1')).toBeDefined();
    expect(await db.foodGroups.count()).toBe(0);
    expect(await db.cookingModes.count()).toBe(0);
    expect(await db.cookingOverrides.count()).toBe(0);
    expect((await db.syncState.toArray()).map((r) => r.key)).toEqual(['user_id']);
  });
});

describe('repositories de la cuisine', () => {
  it('recette avec groupe, cuisson et assaisonnement ; même contenu : pas de nouvelle version', async () => {
    const { repos } = await open();
    const p = await repos.foods.create({ name: 'Poulet', kcal_100g: 110, prot_100g: 23, carb_100g: 0, fat_100g: 2 });
    const r = await repos.foods.create({ name: 'Riz', kcal_100g: 350, prot_100g: 7, carb_100g: 77, fat_100g: 1 });
    const h = await repos.foods.create({ name: "Huile d'olive", kcal_100g: 900, prot_100g: 0, carb_100g: 0, fat_100g: 100, density_g_ml: 0.92 });
    const s = await repos.foods.create({ name: 'Sel', kcal_100g: 0, prot_100g: 0, carb_100g: 0, fat_100g: 0 });
    const g = await repos.cooking.createGroup({ name: 'Mes protéines', food_ids: [p.id, p.id] });
    expect(g.food_ids).toEqual([p.id]);
    const mode = await repos.cooking.createMode({ name: 'Poêle', lines: [{ food_id: h.id, quantity: 1, unit: 'cas' }] });
    const input = {
      name: 'Bol',
      category: 'plat' as const,
      lines: [
        { food_id: p.id, quantity: 150, unit: 'g' as const, group_id: g.id, slot_id: 'slot-1' },
        { food_id: r.id, quantity: 100, unit: 'g' as const },
      ],
      cookingModeId: mode.id,
      extras: [{ food_id: s.id, quantity: 1, unit: 'pincee' as const }],
    };
    const first = await repos.recipes.save(input);
    expect(first.version.cooking).toEqual(cookingSnapshotOf(mode));
    expect(first.version.extras).toHaveLength(1);
    expect(first.version.lines[0]).toMatchObject({ group_id: g.id, slot_id: 'slot-1' });
    const again = await repos.recipes.save({ ...input, recipeId: first.recipe.id });
    expect(again.newVersion).toBe(false);
    const noCooking = await repos.recipes.save({ ...input, recipeId: first.recipe.id, cookingModeId: null });
    expect(noCooking.newVersion).toBe(true);
    expect('cooking' in noCooking.version).toBe(false);
    await expect(repos.recipes.save({ ...input, recipeId: first.recipe.id, extras: [{ food_id: s.id, quantity: 0, unit: 'g' }] })).rejects.toThrow(DataError);
    await expect(
      repos.recipes.save({ ...input, recipeId: first.recipe.id, lines: [{ ...input.lines[0]!, slot_id: undefined }, input.lines[1]!] }),
    ).resolves.toMatchObject({ newVersion: true });
  });

  it('modification d’un mode : recettes concernées, nouvelles versions ; restauration garde la cuisson', async () => {
    const { repos } = await open();
    const r = await repos.foods.create({ name: 'Riz', kcal_100g: 350, prot_100g: 7, carb_100g: 77, fat_100g: 1 });
    const h = await repos.foods.create({ name: 'Huile', kcal_100g: 900, prot_100g: 0, carb_100g: 0, fat_100g: 100 });
    const mode = await repos.cooking.createMode({ name: 'Poêle', lines: [{ food_id: h.id, quantity: 1, unit: 'cas' }] });
    const { recipe, version: v1 } = await repos.recipes.save({ name: 'Riz sauté', category: 'plat', lines: [{ food_id: r.id, quantity: 100, unit: 'g' }], cookingModeId: mode.id });
    expect(await repos.cooking.outdatedRecipes(mode.id)).toEqual([]);
    await repos.cooking.updateMode(mode.id, { lines: [{ food_id: h.id, quantity: 2, unit: 'cas' }] });
    expect((await repos.cooking.outdatedRecipes(mode.id)).map((x) => x.id)).toEqual([recipe.id]);
    expect(await repos.recipes.refreshMode([recipe.id], mode.id)).toBe(1);
    const v2 = (await repos.recipes.current(recipe.id))!;
    expect(v2.cooking!.lines[0]!.quantity).toBe(2);
    await repos.recipes.restoreVersion(v1.id);
    expect((await repos.recipes.current(recipe.id))!.cooking).toEqual(v1.cooking);
  });

  it('réglage personnel : une ligne par mode, retrait = tombstone ; refus de soi-même', async () => {
    const { db, repos } = await open();
    await repos.cooking.setOverride('m1', 'm2');
    await repos.cooking.setOverride('m1', null);
    expect(await repos.cooking.overrides()).toMatchObject([{ id: 'm1', replacement_id: null }]);
    await repos.cooking.setOverride('m1', undefined);
    expect(await repos.cooking.overrides()).toEqual([]);
    expect((await db.cookingOverrides.get('m1'))!.deleted_at).toBeDefined();
    await expect(repos.cooking.setOverride('m1', 'm1')).rejects.toThrow(DataError);
  });

  it('journée : remplacements et cuisson enregistrés ; doublon de slot refusé', async () => {
    const { repos } = await open();
    const e: DayEntry = { recipe_version_id: 'v', blocks: 5, swaps: [swap('saumon', SAUMON)], cooking: null };
    const d = await repos.days.create('2026-12-01', 2000, [e]);
    expect(d.entries[0]).toEqual(e);
    await expect(repos.days.update(d.id, { entries: [{ ...e, swaps: [swap('a', SAUMON), swap('b', SAUMON)] }] })).rejects.toThrow(DataError);
  });

  it('synchronisation : groupes et modes au foyer, réglage personnel chez l’utilisateur', async () => {
    const remote = new FakeRemote();
    const a = await open();
    const b = await open();
    const sync = (repos: Repos) => syncOnce(repos.sync, remote.as(USER), USER, () => new Date().toISOString());
    const h = await a.repos.foods.create({ name: 'Huile', kcal_100g: 900, prot_100g: 0, carb_100g: 0, fat_100g: 100 });
    const mode = await a.repos.cooking.createMode({ name: 'Poêle', lines: [{ food_id: h.id, quantity: 1, unit: 'cas' }] });
    await a.repos.cooking.createGroup({ name: 'P', food_ids: [h.id] });
    await a.repos.cooking.setOverride(mode.id, null);
    await sync(a.repos);
    await sync(b.repos);
    expect((await b.repos.cooking.modes()).map((m) => m.name)).toEqual(['Poêle']);
    expect((await b.repos.cooking.groups()).map((g) => g.name)).toEqual(['P']);
    expect(await b.repos.cooking.overrides()).toMatchObject([{ id: mode.id, replacement_id: null }]);
    const household = remote.createHousehold(USER, 'Maison');
    await sync(a.repos);
    const kinds = [...remote.rows.values()].filter((r) => r.owner === household).map((r) => r.kind).sort();
    expect(kinds).toEqual(['cookingModes', 'foodGroups', 'foods']);
    expect([...remote.rows.values()].find((r) => r.kind === 'cookingOverrides')!.owner).toBe(USER);
  });
});

// Utilisé par les tests de partie fixe : 1 c. à soupe d'huile = 13,8 g.
describe('rappel : grammes d’une ligne fixe', () => {
  it('cuillère à soupe d’huile : 15 ml × 0,92', () => {
    expect(lineGrams(extra('huile', HUILE, 1, 'cas'))).toBeCloseTo(13.8);
  });
});
