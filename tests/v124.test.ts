/** v1.24 : cartes du catalogue, fréquence des recettes et début des ingrédients (SPEC-v1.24.md). */
import { describe, expect, it } from 'vitest';
import { formatLine } from '../src/domain/amountFormat';
import type { Day, DayEntry } from '../src/domain/types';
import { recipeUsage, usageVersionIds, USAGE_WINDOW_DAYS } from '../src/domain/usage';
import { line } from './helpers';

const TODAY = '2026-12-20';

function day(date: string, entries: DayEntry[]): Pick<Day, 'date' | 'entries'> {
  return { date, entries };
}
const rec = (v: string, meal?: DayEntry['meal']): DayEntry => ({ recipe_version_id: v, blocks: 5, ...(meal ? { meal } : {}) });
const fruit: DayEntry = { food: line({ snapshot: { name: 'Pomme' } }) };

/** v1 et v2 : deux versions de la recette r1 ; w1 : recette r2. */
const recipeOf = (v: string) => ({ v1: 'r1', v2: 'r1', w1: 'r2' })[v];

describe('fréquence des recettes (§2)', () => {
  it('compte les entrées sur 30 jours, aujourd’hui compris, toutes versions confondues', () => {
    const days = [
      day(TODAY, [rec('v2', 'dejeuner'), rec('v2', 'diner'), fruit]),
      day('2026-12-01', [rec('v1'), rec('w1')]),
      day('2026-11-21', [rec('v1')]), // premier jour de la fenêtre
    ];
    expect(recipeUsage(days, recipeOf, TODAY)).toEqual(
      new Map([
        ['r1', 4],
        ['r2', 1],
      ]),
    );
  });

  it('ignore les journées hors fenêtre et les journées futures', () => {
    const days = [day('2026-11-20', [rec('v1')]), day('2026-12-21', [rec('v1')])];
    expect(recipeUsage(days, recipeOf, TODAY).size).toBe(0);
  });

  it('ignore les versions introuvables', () => {
    expect(recipeUsage([day(TODAY, [rec('inconnue')])], recipeOf, TODAY).size).toBe(0);
  });

  it('versions à charger : celles de la fenêtre, sans doublon ni aliment seul', () => {
    const days = [day(TODAY, [rec('v2'), rec('v2'), fruit]), day('2026-12-01', [rec('v1')]), day('2026-10-01', [rec('w1')])];
    expect(usageVersionIds(days, TODAY).sort()).toEqual(['v1', 'v2']);
  });

  it('fenêtre de 30 jours', () => {
    expect(USAGE_WINDOW_DAYS).toBe(30);
  });
});

describe('ligne en texte (§1)', () => {
  it('quantité puis nom, cuillères décomposées, unités au pluriel', () => {
    expect(formatLine(line({ quantity: 150, unit: 'g', snapshot: { name: 'Riz' } }))).toBe('150 g Riz');
    expect(formatLine(line({ quantity: 4, unit: 'cac', snapshot: { name: 'Huile' } }))).toBe('1 c. à soupe + 1 c. à café Huile');
    expect(formatLine(line({ quantity: 2, unit: 'u', snapshot: { name: 'Skyr nature', is_unit_item: true, unit_label: 'pot' } }))).toBe('2 pots Skyr nature');
  });
});
