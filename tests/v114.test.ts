/** v1.14 : ajustement d'une recette du jour par les quantités (sens inverse du mode macros). */
import { describe, expect, it } from 'vitest';
import { editLineGrams, isAdjustableLine, linkedLines, roleScales, type EntryDraft } from '../src/domain/amountEdit';
import { lineGrams, portion } from '../src/domain/calc';
import { line, version } from './helpers';

// Poké thon avocat : chaque aliment a son rôle (auto).
const riz = line({ food_id: 'riz', quantity: 150, snapshot: { name: 'Riz cuit', kcal_100g: 130, prot_100g: 2.7, carb_100g: 28, fat_100g: 0.3 } });
const thon = line({ food_id: 'thon', quantity: 120, snapshot: { name: 'Thon', kcal_100g: 110, prot_100g: 25, carb_100g: 0, fat_100g: 1 } });
const avocat = line({
  food_id: 'avocat',
  quantity: 0.5,
  unit: 'u',
  snapshot: { name: 'Avocat', kcal_100g: 160, prot_100g: 2, carb_100g: 2, fat_100g: 15, unit_weight_g: 140, unit_label: 'avocat' },
});
const sel = line({ food_id: 'sel', quantity: 2, snapshot: { name: 'Sel', kcal_100g: 0, prot_100g: 0, carb_100g: 0, fat_100g: 0 } });
const poke = version([riz, thon, avocat, sel]);

const grams = (d: EntryDraft) => portion(poke, d.blocks, d.macros).lines.map((l) => l.grams);
const base: EntryDraft = { blocks: 5, pinned: {} };

describe('ajustement par les quantités', () => {
  it('lignes réglables : avec des kcal ; autres aliments du même rôle', () => {
    expect(poke.lines.map(isAdjustableLine)).toEqual([true, true, true, false]);
    const v = version([riz, line({ food_id: 'mangue', snapshot: { name: 'Mangue', kcal_100g: 60, prot_100g: 0.8, carb_100g: 14, fat_100g: 0.4 } }), thon]);
    expect(linkedLines(v, 0)).toEqual(['Mangue']);
    expect(linkedLines(v, 2)).toEqual([]);
    expect(linkedLines(poke, 3)).toEqual([]);
  });

  it('moins de riz, thon et avocat gardés : kcal arrondies à 50, le riz saisi est tenu', () => {
    const before = grams(base);
    const r = editLineGrams(poke, base, 0, 100)!;
    expect(r).not.toBeNull();
    expect(r.draft.blocks % 0.5).toBe(0);
    expect(Math.abs(r.draft.blocks * 100 - r.raw_kcal)).toBeLessThanOrEqual(25);
    expect(r.draft.macros).toBeDefined();
    const after = grams(r.draft);
    // Le riz saisi reste au gramme près ; thon et avocat absorbent l'arrondi (au plus 25 kcal à eux deux).
    expect(after[0]).toBeCloseTo(100, 1);
    const absorbed = ((after[1]! - before[1]!) * 110 + (after[2]! - before[2]!) * 160) / 100;
    expect(Math.abs(absorbed)).toBeLessThanOrEqual(25.5);
    // Le solveur tient les kcal de l'entrée.
    expect(portion(poke, r.draft.blocks, r.draft.macros).macros.kcal).toBeCloseTo(r.draft.blocks * 100, 6);
  });

  it('kcal brutes = somme des quantités saisies, avant arrondi', () => {
    const s = roleScales(poke, 5);
    const r = editLineGrams(poke, base, 0, 100)!;
    const expected = 100 * 1.3 + lineGrams(thon) * s.prot * 1.1 + lineGrams(avocat) * s.fat * 1.6;
    expect(r.raw_kcal).toBeCloseTo(expected, 6);
  });

  it('saisies successives : les rôles saisis gardent leur quantité, le dernier libre absorbe', () => {
    const a = editLineGrams(poke, base, 0, 100)!;
    const b = editLineGrams(poke, a.draft, 1, 130)!;
    expect(b.draft.pinned).toEqual({ carb: 100 / 150, prot: 130 / 120 });
    const g = grams(b.draft);
    expect(g[0]).toBeCloseTo(100, 1);
    expect(g[1]).toBeCloseTo(130, 1);
  });

  it('tous les rôles saisis : l\'arrondi est réparti sur tous', () => {
    let d = base;
    for (const [i, g] of [
      [0, 100],
      [1, 130],
      [2, 70],
    ] as const)
      d = editLineGrams(poke, d, i, g)!.draft;
    const g = grams(d);
    const k = (d.blocks * 100) / (100 * 1.3 + 130 * 1.1 + 70 * 1.6);
    expect(g[0]).toBeCloseTo(100 * k, 0);
    expect(g[1]).toBeCloseTo(130 * k, 0);
    expect(g[2]).toBeCloseTo(70 * k, 0);
  });

  it('trop peu de kcal libres pour absorber l\'arrondi : tous les rôles l\'absorbent', () => {
    // Un soupçon d'avocat libre (≈ 11 kcal) : absorber −14 kcal le ferait disparaître.
    const v = version([riz, line({ ...avocat, quantity: 0.05 })]);
    const r = editLineGrams(v, { blocks: 2, pinned: {} }, 0, 118)!;
    const k = (r.draft.blocks * 100) / r.raw_kcal;
    const before = portion(v, 2).lines.map((l) => l.grams);
    const g = portion(v, r.draft.blocks, r.draft.macros).lines.map((l) => l.grams);
    expect(r.draft.blocks).toBe(1.5);
    expect(g[0]).toBeCloseTo(118 * k, 1);
    expect(g[1]).toBeCloseTo(before[1]! * k, 1);
  });

  it('assez de kcal libres : seuls les rôles libres bougent', () => {
    const r = editLineGrams(poke, base, 1, 150)!;
    expect(grams(r.draft)[1]).toBeCloseTo(150, 1);
  });

  it('un seul rôle : pas de cible de macros, la recette varie en bloc', () => {
    const v = version([riz, line({ food_id: 'pates', snapshot: { name: 'Pâtes', kcal_100g: 150, prot_100g: 5, carb_100g: 30, fat_100g: 1 } })]);
    const r = editLineGrams(v, { blocks: 3, pinned: {} }, 0, 200)!;
    expect(r.draft.macros).toBeUndefined();
    expect(r.draft.blocks).toBe(4.5); // 200 g de riz (260) + 133 g de pâtes (200) = 460 → 450
  });

  it('refus : ligne sans kcal, quantité négative, entrée sans kcal', () => {
    expect(editLineGrams(poke, base, 3, 5)).toBeNull();
    expect(editLineGrams(poke, base, 0, -1)).toBeNull();
    expect(editLineGrams(poke, base, 9, 10)).toBeNull();
    const v = version([riz]);
    expect(editLineGrams(v, { blocks: 2, pinned: {} }, 0, 0)).toBeNull();
  });

  it('0 g d\'un rôle : l\'aliment disparaît, les autres tiennent les kcal', () => {
    const r = editLineGrams(poke, base, 2, 0)!;
    const g = grams(r.draft);
    expect(g[2]).toBeCloseTo(0, 0);
    expect(r.draft.macros!.fat).toBeLessThan(5);
  });

  it('cible P/L au centième de gramme, valide pour le stockage', () => {
    const r = editLineGrams(poke, base, 1, 150)!;
    for (const x of [r.draft.macros!.prot, r.draft.macros!.fat]) expect(Math.round(x * 100) / 100).toBe(x);
  });
});
