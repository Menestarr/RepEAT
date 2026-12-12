import { describe, expect, it } from 'vitest';
import { parseSharedDays, parseSharingMembers, parseVersions, SharingError } from '../src/cloud/sharing';
import { periodLength, sharedSheet, shoppingList, shoppingText, validatePeriod } from '../src/domain/shopping';
import type { RecipeVersion } from '../src/domain/types';
import { day, line, T0, T1, T2, version } from './helpers';

// Bol : 200 g de riz à 350 kcal/100 g = 700 kcal (7 blocs) ; Œufs : 2 œufs de 50 g à 140 kcal/100 g = 140 kcal.
const BOL = version([line({ food_id: 'riz', quantity: 200, snapshot: { name: 'Riz' } })], { id: 'v-bol', recipe_id: 'r-bol' });
const OEUFS = version(
  [line({ food_id: 'oeuf', quantity: 2, unit: 'u', snapshot: { name: 'Œuf', kcal_100g: 140, unit_weight_g: 50, unit_label: 'œuf', is_unit_item: true } })],
  { id: 'v-oeufs', recipe_id: 'r-oeufs' },
);
const VERSIONS = new Map<string, RecipeVersion>([
  [BOL.id, BOL],
  [OEUFS.id, OEUFS],
]);

describe('période', () => {
  it('longueur, bornes comprises', () => {
    expect(periodLength('2026-03-01', '2026-03-01')).toBe(1);
    expect(periodLength('2026-02-27', '2026-03-02')).toBe(4);
    expect(periodLength('2026-03-02', '2026-03-01')).toBe(0);
  });
  it('31 jours au plus, dans l’ordre', () => {
    expect(validatePeriod('2026-03-01', '2026-03-31')).toBeNull();
    expect(validatePeriod('2026-03-01', '2026-04-01')).toMatch(/31 jours/);
    expect(validatePeriod('2026-03-02', '2026-03-01')).toMatch(/précède/);
  });
});

describe('liste de courses (SPEC v1.11 §2)', () => {
  it('brouillons de la période seulement, validées comptées à part, hors période ignorées', () => {
    const days = [
      day({ id: 'a', date: '2026-03-01', entries: [{ recipe_version_id: 'v-bol', blocks: 3.5 }] }),
      day({ id: 'b', date: '2026-03-02', entries: [{ recipe_version_id: 'v-bol', blocks: 3.5 }, { recipe_version_id: 'v-oeufs', blocks: 1.4 }] }),
      day({ id: 'c', date: '2026-03-03', status: 'validated', entries: [{ recipe_version_id: 'v-bol', blocks: 7 }] }),
      day({ id: 'd', date: '2026-03-09', entries: [{ recipe_version_id: 'v-bol', blocks: 7 }] }),
    ];
    const res = shoppingList([{ id: 'moi', name: 'Moi', days }], VERSIONS, '2026-03-01', '2026-03-07');
    expect(res.counted).toEqual([{ id: 'moi', name: 'Moi', days: 2 }]);
    expect(res.validatedSkipped).toBe(1);
    expect(res.missing).toBe(0);
    const riz = res.lines.find((l) => l.food_id === 'riz');
    expect(riz?.parts).toEqual([{ unit: 'g', value: 200 }]);
    expect(riz?.days).toBe(2);
    const oeuf = res.lines.find((l) => l.food_id === 'oeuf');
    expect(oeuf?.parts).toEqual([{ unit: 'u', value: 2 }]);
    expect(oeuf?.days).toBe(1);
  });
  it('une journée par date (la plus récente), supprimées exclues', () => {
    const days = [
      day({ id: 'a', date: '2026-03-01', updated_at: T0, entries: [{ recipe_version_id: 'v-bol', blocks: 7 }] }),
      day({ id: 'b', date: '2026-03-01', updated_at: T1, entries: [{ recipe_version_id: 'v-bol', blocks: 3.5 }] }),
      day({ id: 'c', date: '2026-03-02', updated_at: T2, deleted_at: T2, entries: [{ recipe_version_id: 'v-bol', blocks: 7 }] }),
    ];
    const res = shoppingList([{ id: 'moi', name: 'Moi', days }], VERSIONS, '2026-03-01', '2026-03-07');
    expect(res.lines).toHaveLength(1);
    expect(res.lines[0]!.parts).toEqual([{ unit: 'g', value: 100 }]);
  });
  it('plusieurs personnes : quantités additionnées, journées comptées par personne, versions manquantes signalées', () => {
    const mine = [day({ id: 'a', date: '2026-03-01', entries: [{ recipe_version_id: 'v-bol', blocks: 3.5 }] })];
    const bob = [
      day({ id: 'b', date: '2026-03-01', entries: [{ recipe_version_id: 'v-bol', blocks: 7 }, { recipe_version_id: 'v-inconnue', blocks: 2 }] }),
    ];
    const res = shoppingList(
      [
        { id: 'moi', name: 'Moi', days: mine },
        { id: 'bob', name: 'Bob', days: bob },
      ],
      VERSIONS,
      '2026-03-01',
      '2026-03-01',
    );
    expect(res.counted.map((c) => c.days)).toEqual([1, 1]);
    expect(res.lines[0]!.parts).toEqual([{ unit: 'g', value: 300 }]);
    expect(res.lines[0]!.days).toBe(2);
    expect(res.missing).toBe(1);
  });
  it('texte de partage sans les articles cochés', () => {
    const days = [day({ date: '2026-03-01', entries: [{ recipe_version_id: 'v-bol', blocks: 7 }, { recipe_version_id: 'v-oeufs', blocks: 1.4 }] })];
    const { lines } = shoppingList([{ id: 'moi', name: 'Moi', days }], VERSIONS, '2026-03-01', '2026-03-01');
    expect(shoppingText(lines, new Set(['oeuf']))).toBe('- Riz : 200 g');
  });
});

describe('feuille du foyer (SPEC v1.11 §4)', () => {
  it('une recette par moment, part de chacun, total à cuisiner', () => {
    const sheet = sharedSheet(
      [
        { id: 'moi', name: 'Moi', entries: [{ recipe_version_id: 'v-bol', blocks: 3.5, meal: 'diner' }, { recipe_version_id: 'v-oeufs', blocks: 1.4, meal: 'petit-dejeuner' }] },
        { id: 'bob', name: 'Bob', entries: [{ recipe_version_id: 'v-bol', blocks: 7, meal: 'diner' }, { recipe_version_id: 'v-bol', blocks: 3.5, meal: 'dejeuner' }] },
      ],
      VERSIONS,
    );
    expect(sheet.groups.map((g) => [g.meal, g.recipes.map((r) => (r.ref.kind === 'recipe' ? r.ref.recipe_id : r.ref.food_id))])).toEqual([
      ['petit-dejeuner', ['r-oeufs']],
      ['dejeuner', ['r-bol']],
      ['diner', ['r-bol']],
    ]);
    const diner = sheet.groups[2]!.recipes[0]!;
    expect(diner.parts.map((p) => [p.personName, p.kcal])).toEqual([
      ['Moi', 350],
      ['Bob', 700],
    ]);
    expect(diner.total[0]!.parts).toEqual([{ unit: 'g', value: 300 }]);
    expect(diner.kcal).toBe(1050);
    expect(sheet.total.find((l) => l.food_id === 'riz')?.parts).toEqual([{ unit: 'g', value: 400 }]);
    expect(sheet.missing).toBe(0);
  });
  it('mode macros : la part est calculée avec la cible de l’entrée', () => {
    const sheet = sharedSheet([{ id: 'moi', name: 'Moi', entries: [{ recipe_version_id: 'v-bol', blocks: 7, macros: { prot: 14, fat: 2 } }] }], VERSIONS);
    expect(sheet.groups[0]!.recipes[0]!.parts[0]!.macros).toEqual({ prot: 14, fat: 2 });
  });
});

describe('réponses du serveur (partage)', () => {
  it('membres qui partagent', () => {
    expect(parseSharingMembers([{ user_id: 'u1' }])).toEqual(['u1']);
    expect(() => parseSharingMembers({})).toThrow(SharingError);
    expect(() => parseSharingMembers([{ user_id: 1 }])).toThrow(SharingError);
  });
  it('journées : projection sans cible, validées, invalides comptées', () => {
    const { kcal_target_snapshot: _t, ...projected } = day({ entries: [{ recipe_version_id: 'v-bol', blocks: 2, meal: 'diner' }] });
    const res = parseSharedDays([
      { user_id: 'u1', data: projected },
      { user_id: 'u1', data: { ...projected, status: 'mangé' } },
      { user_id: 2, data: projected },
      { user_id: 'u1', data: null },
    ]);
    expect(res.days).toHaveLength(1);
    expect(res.days[0]!.day.kcal_target_snapshot).toBe(0);
    expect(res.days[0]!.day.entries[0]!.meal).toBe('diner');
    expect(res.invalid).toBe(3);
  });
  it('versions du catalogue du foyer : invalides ignorées', () => {
    expect(parseVersions([{ data: BOL }, { data: { id: 'x' } }])).toEqual([BOL]);
  });
});
