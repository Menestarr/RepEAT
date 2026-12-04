/** v1.2 : recherche, aliments génériques, unités à la pièce, ajout de la recette entière, mode macros, schéma 3. */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fromRow, normalize, type CiqualRow } from '../src/ciqual/format';
import { buildIndex, editDistance, filterByQuery, queryVariants, search } from '../src/ciqual/search';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import { DataError, type Repos } from '../src/data/repos';
import { adjustableRoles, aggregate, daySummary, lineFactors, naturalTarget, portion, scaleFactor, solveMacros } from '../src/domain/calc';
import { wholeRecipeBlocks } from '../src/domain/dayInput';
import { ImportError, parseExport, SCHEMA_VERSION } from '../src/domain/exportFormat';
import { autoRole, roleOf } from '../src/domain/macroTarget';
import { unitDefaultsFor } from '../src/domain/unitDefaults';
import { sameLines } from '../src/domain/versions';
import { GENERIC_FOODS, genericByCode, searchGeneric } from '../src/generic/foods';
import { line, snap, version } from './helpers';

// ---------- Recherche ----------

const CIQUAL = (JSON.parse(readFileSync(new URL('../public/ciqual-2025.json', import.meta.url), 'utf8')) as CiqualRow[]).map(fromRow);
const ciqualIndex = buildIndex(CIQUAL);
const ciq = (q: string, limit = 10) => search(ciqualIndex, q, limit).map((x) => x.name);

describe('recherche : pluriels', () => {
  it('« courgettes » trouve « Courgette », et inversement', () => {
    expect(ciq('courgettes')[0]).toMatch(/^Courgette/);
    expect(ciq('courgette')[0]).toMatch(/^Courgette/);
  });
  it('« oeufs » trouve les œufs, « chevaux » se réduit comme « cheval »', () => {
    expect(ciq('oeufs')[0]).toMatch(/^Oeuf|^Œuf/);
    const idx = buildIndex([{ norm: normalize('Viande de cheval, crue'), name: 'cheval' }]);
    expect(search(idx, 'chevaux').map((x) => x.name)).toEqual(['cheval']);
  });
  it('à égalité, la forme tapée gagne : « pates » préfère « Pâtes » à « Pâté »', () => {
    const items = ['Pâté de campagne', 'Pâtes alimentaires, cuites'].map((name) => ({ name, norm: normalize(name) }));
    expect(search(buildIndex(items), 'pates').map((x) => x.name)[0]).toBe('Pâtes alimentaires, cuites');
    expect(search(buildIndex(items), 'paté').map((x) => x.name)[0]).toBe('Pâté de campagne');
  });
});

describe('recherche : fautes de frappe', () => {
  it('distance de Damerau-Levenshtein bornée', () => {
    expect(editDistance('poulet', 'poulet')).toBe(0);
    expect(editDistance('poulte', 'poulet')).toBe(1); // inversion
    expect(editDistance('poullet', 'poulet')).toBe(1);
    expect(editDistance('pulet', 'poulet')).toBe(1);
    expect(editDistance('pouxet', 'poulet')).toBe(1);
    expect(editDistance('pxuxet', 'poulet')).toBe(2);
  });
  it('une faute tolérée à partir de 5 lettres, résultats exacts en tête', () => {
    expect(ciq('poullet filet')[0]).toMatch(/^Poulet, filet/);
    expect(ciq('courgete')[0]).toMatch(/^Courgette/);
    expect(ciq('brocolli')[0]).toMatch(/^Brocoli/);
  });
  it('pas de tolérance sous 5 lettres', () => {
    const items = ['Riz blanc, cuit'].map((name) => ({ name, norm: normalize(name) }));
    expect(search(buildIndex(items), 'rix')).toEqual([]);
  });
});

describe('recherche : synonymes et mots outils', () => {
  it('« lait d\'avoine » → Boisson à l\'avoine', () => {
    expect(ciq("lait d'avoine")[0]).toMatch(/^Boisson à l'avoine/);
    expect(ciq('lait amande')[0]).toMatch(/^Boisson à l'amande/);
  });
  it('variantes : requête d\'origine, puis synonymes', () => {
    expect(queryVariants("lait d'avoine")).toEqual([
      ['lait', 'avoine'],
      ['boisson', 'avoine'],
    ]);
  });
  it('« blanc de poulet » → filet de poulet', () => {
    expect(ciq('blanc de poulet')[0]).toMatch(/^Poulet, filet/);
  });
  it('filterByQuery garde l\'ordre de la liste', () => {
    const recipes = [{ name: 'Bol poulet riz' }, { name: 'Omelette' }, { name: 'Wrap au poulet' }];
    expect(filterByQuery(recipes, (r) => r.name, 'poulets').map((r) => r.name)).toEqual(['Bol poulet riz', 'Wrap au poulet']);
    expect(filterByQuery(recipes, (r) => r.name, '')).toHaveLength(3);
  });
});

// ---------- Aliments génériques ----------

describe('aliments génériques', () => {
  it('absents de Ciqual 2025, trouvés par la recherche', () => {
    expect(ciq('skyr')).toEqual([]);
    expect(searchGeneric('skyr')[0]?.code).toBe('skyr-nature');
    expect(searchGeneric('cottage')[0]?.code).toBe('cottage-cheese');
    expect(searchGeneric('chocolat noir 85')[0]?.code).toBe('chocolat-noir-85');
    expect(searchGeneric("purée d'amande")[0]?.code).toBe('puree-amande');
    expect(searchGeneric('wasa')[0]?.code).toBe('pain-croustillant-seigle');
    expect(searchGeneric('whey').map((g) => g.code).sort()).toEqual(['whey-aromatisee', 'whey-nature']);
    expect(searchGeneric('proteine en poudre')).toHaveLength(2);
  });
  it('codes uniques, kcal cohérentes avec les macros (Atwater, ±15 %)', () => {
    expect(new Set(GENERIC_FOODS.map((g) => g.code)).size).toBe(GENERIC_FOODS.length);
    for (const g of GENERIC_FOODS) {
      const atwater = g.prot * 4 + g.carb * 4 + g.fat * 9;
      expect(Math.abs(atwater - g.kcal) / g.kcal).toBeLessThan(0.15);
    }
  });
});

// ---------- Unités à la pièce ----------

describe('unités à la pièce (Ciqual)', () => {
  const at = (name: string, ssgrp: string) => unitDefaultsFor({ name, ssgrp });
  it('tortilla, pain de mie, yaourt, petit-suisse', () => {
    expect(at('Tortilla souple (à garnir), à base de blé', '0302')).toEqual({ unit_step: 1, unit_weight_g: 40, unit_label: 'tortilla' });
    expect(at('Tortilla souple (à garnir), à base de maïs', '0302')?.unit_weight_g).toBe(40);
    expect(at('Pain de mie blanc, préemballé', '0302')).toEqual({ unit_step: 1, unit_weight_g: 25, unit_label: 'tranche' });
    expect(at('Pain de mie complet, préemballé', '0302')?.unit_weight_g).toBe(27);
    expect(at('Pain de mie complet, sans croûte, préemballé', '0302')?.unit_weight_g).toBe(27);
    expect(at('Yaourt à la grecque nature', '0502')).toEqual({ unit_step: 1, unit_weight_g: 125, unit_label: 'pot' });
    expect(at('Yaourt ou lait fermenté, nature, 0% MG', '0502')?.unit_label).toBe('pot');
    expect(at('Fromage frais type petit suisse, nature, 0% MG', '0502')?.unit_weight_g).toBe(60);
  });
  it('exclus : tortilla espagnole, sandwich, yaourt à boire', () => {
    expect(at('Tortilla espagnole aux oignons (omelette aux pommes de terre et oignons), préemballée', '0410')).toBeNull();
    expect(at('Sandwich pain de mie complet, jambon, préemballé', '0103')).toBeNull();
    expect(at('Lait fermenté ou yaourt à boire, aux fruits, sucré', '0502')).toBeNull();
  });
});

// ---------- Ajout de la recette entière ----------

describe('ajout d\'une recette au jour', () => {
  it('recette entière, au demi-bloc', () => {
    const v = (kcal: number) => version([line({ quantity: kcal, snapshot: { kcal_100g: 100 } })]);
    expect(wholeRecipeBlocks(v(530))).toBe(5.5);
    expect(wholeRecipeBlocks(v(520))).toBe(5);
    expect(wholeRecipeBlocks(v(20))).toBe(0.5);
  });
});

// ---------- Mode macros ----------

const POULET = snap({ name: 'Poulet', kcal_100g: 110, prot_100g: 23.4, carb_100g: 0, fat_100g: 1.5 });
const RIZ = snap({ name: 'Riz', kcal_100g: 350, prot_100g: 7, carb_100g: 78, fat_100g: 1 });
const HUILE = snap({ name: 'Huile', kcal_100g: 900, prot_100g: 0, carb_100g: 0, fat_100g: 100 });
const SEL = snap({ name: 'Sel', kcal_100g: 0, prot_100g: 0, carb_100g: 0, fat_100g: 0 });

/** 200 g poulet (220 kcal), 100 g riz (350), 10 g huile (90) : 660 kcal, P 53,8, G 78, L 14. */
const BOL = version([
  line({ food_id: 'poulet', quantity: 200, food_snapshot: POULET }),
  line({ food_id: 'riz', quantity: 100, food_snapshot: RIZ }),
  line({ food_id: 'huile', quantity: 10, food_snapshot: HUILE }),
  line({ food_id: 'sel', quantity: 2, food_snapshot: SEL }),
]);

describe('mode macros : rôles', () => {
  it('rôle automatique = macro dominante en kcal', () => {
    expect(autoRole(POULET)).toBe('prot');
    expect(autoRole(RIZ)).toBe('carb');
    expect(autoRole(HUILE)).toBe('fat');
    expect(autoRole(snap({ prot_100g: 2, carb_100g: 1, fat_100g: 20 }))).toBe('fat'); // avocat
    expect(autoRole(SEL)).toBe('carb');
  });
  it('rôle choisi prioritaire', () => {
    expect(roleOf(line({ food_snapshot: RIZ, role: 'prot' }))).toBe('prot');
  });
  it('rôles réglables : ceux qui ont des kcal', () => {
    expect(adjustableRoles(BOL)).toEqual(['prot', 'carb', 'fat']);
    expect(adjustableRoles(version([line({ food_snapshot: RIZ })]))).toEqual(['carb']);
  });
});

describe('mode macros : calcul', () => {
  it('cible atteignable : kcal, P et L exacts, glucides déduits', () => {
    const sol = solveMacros(BOL, 6, { prot: 60, fat: 15 })!;
    expect(sol.exact).toBe(true);
    expect(sol.achieved.kcal).toBeCloseTo(600, 6);
    expect(sol.achieved.prot).toBeCloseTo(60, 1);
    expect(sol.achieved.fat).toBeCloseTo(15, 1);
    for (const r of ['prot', 'carb', 'fat'] as const) expect(sol.scales[r]).toBeGreaterThan(0);
  });
  it('cible naturelle = proportions de la recette, au gramme près (facteurs quasi égaux)', () => {
    const t = naturalTarget(BOL, 6);
    expect(t).toEqual({ prot: 49, fat: 13 }); // 53,8 × 600/660 = 48,9 ; 14 × 600/660 = 12,7
    const g = scaleFactor(BOL, 6);
    for (const x of lineFactors(BOL, 6, t)) expect(Math.abs(x - g) / g).toBeLessThan(0.03);
  });
  it('cible inatteignable : kcal tenues, facteurs ≥ 0, signalée', () => {
    const sol = solveMacros(BOL, 3, { prot: 80, fat: 0 })!;
    expect(sol.exact).toBe(false);
    expect(sol.achieved.kcal).toBeCloseTo(300, 6);
    expect(sol.achieved.prot).toBeLessThan(80);
    for (const r of ['prot', 'carb', 'fat'] as const) expect(sol.scales[r]).toBeGreaterThanOrEqual(0);
  });
  it('L = 0 retire l\'huile', () => {
    const p = portion(BOL, 6, { prot: 55, fat: 3 });
    expect(p.lines.find((l) => l.food_id === 'huile')!.grams).toBeLessThan(0.5);
  });
  it('un ingrédient sans kcal suit le facteur global', () => {
    const f = lineFactors(BOL, 6, { prot: 60, fat: 15 });
    expect(f[3]).toBeCloseTo(scaleFactor(BOL, 6), 9);
  });
  it('sans cible : un seul facteur (comportement v1.1)', () => {
    const f = lineFactors(BOL, 6);
    expect(new Set(f).size).toBe(1);
    expect(portion(BOL, 6).solution).toBeNull();
  });
  it('portion, journée et liste agrégée suivent la cible', () => {
    const target = { prot: 60, fat: 15 };
    const p = portion(BOL, 6, target);
    expect(p.macros.kcal).toBeCloseTo(600, 6);
    expect(p.macros.prot).toBeCloseTo(60, 1);
    const s = daySummary([{ version: BOL, blocks: 6, macros: target }], 2000);
    expect(s.total_kcal).toBe(600);
    expect(s.macros.prot).toBeCloseTo(60, 1);
    const agg = aggregate([{ version: BOL, blocks: 6, macros: target }]);
    const poulet = agg.find((a) => a.food_id === 'poulet')!;
    expect(poulet.rounded_grams).toBe(p.lines[0]!.rounded_grams);
  });
});

// ---------- Données ----------

let db: RepeatDB;
let repos: Repos;
let n = 0;

beforeEach(async () => {
  n++;
  db = new RepeatDB(`v12-${n}`);
  repos = createDexieRepos(db, 'test');
  await db.open();
});

afterEach(async () => {
  await db.delete();
});

describe('données v1.2', () => {
  it('copie d\'un aliment générique : source, code, unité indicative, sans doublon', async () => {
    const skyr = genericByCode('skyr-nature')!;
    const f = await repos.foods.fromGeneric(skyr);
    expect(f).toMatchObject({ source: 'generic', generic_code: 'skyr-nature', unit_weight_g: 150, unit_label: 'pot', unit_indicative: true, kcal_100g: 63 });
    expect(f.unit_step).toBeUndefined(); // pas 1 = défaut, non stocké
    expect((await repos.foods.fromGeneric(skyr)).id).toBe(f.id);
    const cottage = await repos.foods.fromGeneric(genericByCode('cottage-cheese')!);
    expect(cottage.unit_weight_g).toBeUndefined();
    expect(cottage.unit_indicative).toBeUndefined();
  });

  it('rôle de ligne stocké seulement s\'il est choisi ; changer de rôle crée une version', async () => {
    const riz = await repos.foods.create({ name: 'Riz', kcal_100g: 350, prot_100g: 7, carb_100g: 78, fat_100g: 1 });
    const { recipe, version: v1 } = await repos.recipes.create({ name: 'Bol', category: 'plat' }, [{ food_id: riz.id, quantity: 100, unit: 'g' }]);
    expect('role' in v1.lines[0]!).toBe(false);
    const v2 = await repos.recipes.addVersion(recipe.id, [{ food_id: riz.id, quantity: 100, unit: 'g', role: 'prot' }]);
    expect(v2.id).not.toBe(v1.id);
    expect(v2.lines[0]!.role).toBe('prot');
    expect(sameLines(v1.lines, v2.lines)).toBe(false);
  });

  it('cible de macros d\'une journée : enregistrée, refusée si négative', async () => {
    const d = await repos.days.create('2026-12-01', 2000, [{ recipe_version_id: 'v1', blocks: 6, macros: { prot: 60, fat: 15 } }]);
    expect(d.entries[0]!.macros).toEqual({ prot: 60, fat: 15 });
    await expect(repos.days.update(d.id, { entries: [{ recipe_version_id: 'v1', blocks: 6, macros: { prot: -1, fat: 15 } }] })).rejects.toThrow(DataError);
  });

  it('export au schéma 3 : génériques, rôles, cibles relus ; valeurs invalides refusées', async () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(3);
    const skyr = await repos.foods.fromGeneric(genericByCode('skyr-nature')!);
    const { recipe, version: v } = await repos.recipes.create({ name: 'Bol', category: 'gouter' }, [{ food_id: skyr.id, quantity: 1, unit: 'u', role: 'prot' }]);
    await repos.days.create('2026-12-01', 2000, [{ recipe_version_id: v.id, blocks: 1, macros: { prot: 10, fat: 0 } }]);
    await repos.templates.create('Semaine', [{ recipe_id: recipe.id, blocks: 1, macros: { prot: 10, fat: 0 } }]);
    const file = await repos.backup.exportData('full');
    expect(file.schema_version).toBe(SCHEMA_VERSION);
    const back = parseExport(JSON.stringify(file));
    expect(back.data.foods[0]).toMatchObject({ source: 'generic', generic_code: 'skyr-nature' });
    expect(back.data.recipeVersions[0]!.lines[0]!.role).toBe('prot');

    const badRole = structuredClone(file);
    (badRole.data.recipeVersions[0]!.lines[0] as { role: string }).role = 'fibres';
    expect(() => parseExport(JSON.stringify(badRole))).toThrow(ImportError);

    const badMacros = JSON.parse(JSON.stringify(file)) as { data: { days: { entries: { macros: unknown }[] }[] } };
    badMacros.data.days[0]!.entries[0]!.macros = { prot: 'x', fat: 0 };
    expect(() => parseExport(JSON.stringify(badMacros))).toThrow(ImportError);
  });

  it('fichier v2 importé (migration 2 → 3 sans transformation)', async () => {
    await repos.foods.create({ name: 'Riz', kcal_100g: 350, prot_100g: 7, carb_100g: 78, fat_100g: 1 });
    const file = { ...(await repos.backup.exportData('catalog')), schema_version: 2 };
    expect(parseExport(JSON.stringify(file)).schema_version).toBe(SCHEMA_VERSION);
  });
});

describe('écriture d\'entrées venant de l\'UI', () => {
  it('cibles de macros proxifiées (état Svelte) : enregistrées sans DataCloneError', async () => {
    // structuredClone refuse les Proxy, comme IndexedDB : même cas que $state dans l'écran Jour.
    const macros = new Proxy({ prot: 50, fat: 50 }, {});
    expect(() => structuredClone(macros)).toThrow();
    const d = await repos.days.create('2026-12-02', 2800, [{ recipe_version_id: 'v1', blocks: 26, macros }]);
    const u = await repos.days.update(d.id, { entries: [{ recipe_version_id: 'v1', blocks: 26.5, macros }] });
    expect(u.entries[0]).toEqual({ recipe_version_id: 'v1', blocks: 26.5, macros: { prot: 50, fat: 50 } });
    const t = await repos.templates.create('Masse', [{ recipe_id: 'r1', blocks: 26, macros }]);
    expect(t.entries[0]!.macros).toEqual({ prot: 50, fat: 50 });
    expect((await repos.days.getByDate('2026-12-02'))!.entries[0]!.blocks).toBe(26.5);
  });
});
