import { describe, expect, it } from 'vitest';
import { entityError } from '../src/domain/entities';
import { canonical, resolveDayDates } from '../src/domain/merge';
import { day, food, line, phase, recipe, T0, T1, T2, template, version } from './helpers';

const NOW = '2026-11-08T12:00:00.000Z';

function withField<T extends object>(x: T, patch: Record<string, unknown>): Record<string, unknown> {
  return { ...(x as Record<string, unknown>), ...patch };
}

describe('règles de fusion', () => {
  it("comparaison insensible à l'ordre des clés", () => {
    expect(canonical({ a: 1, b: { d: 1, c: 2 } })).toBe(canonical({ b: { c: 2, d: 1 }, a: 1 }));
  });
  it("deux journées à la même date : la plus récente reste, l'autre reçoit un tombstone", () => {
    const mine = day({ id: 'dA', date: '2026-11-05', updated_at: T1 });
    const theirs = day({ id: 'dB', date: '2026-11-05', updated_at: T2 });
    const { extra, conflicts } = resolveDayDates([mine], [theirs], NOW);
    expect(conflicts).toBe(1);
    expect(extra).toEqual([{ ...mine, deleted_at: NOW, updated_at: NOW }]);
  });
  it('une journée supprimée ne compte pas comme doublon', () => {
    const mine = day({ id: 'dA', updated_at: T1, deleted_at: T1 });
    const theirs = day({ id: 'dB', updated_at: T0 });
    expect(resolveDayDates([mine], [theirs], NOW).conflicts).toBe(0);
  });
});

describe('validation des entités reçues du compte', () => {
  it('entités valides de chaque table', () => {
    expect(entityError('foods', food())).toBeNull();
    expect(entityError('foods', food({ source: 'off', barcode: '3017620422003' }))).toBeNull();
    expect(entityError('recipes', recipe())).toBeNull();
    expect(entityError('recipeVersions', version([line()]))).toBeNull();
    expect(entityError('phases', phase({ prot_target_g: 120 }))).toBeNull();
    expect(entityError('days', day({ entries: [{ recipe_version_id: 'v1', blocks: 2, macros: { prot: 30, fat: 10 } }] }))).toBeNull();
    expect(entityError('templates', template())).toBeNull();
    // last_used_at absent : modèles créés avant la v1.4.
    expect(entityError('templates', { ...template(), last_used_at: undefined })).toBeNull();
  });
  it('message lisible avec le chemin du champ', () => {
    expect(entityError('foods', withField(food(), { kcal_100g: 'beaucoup' }))).toMatch(/foods\[0\].*kcal_100g/);
  });
  it('valeurs invalides refusées', () => {
    expect(entityError('foods', withField(food(), { barcode: '12AB' }))).not.toBeNull();
    expect(entityError('foods', withField(food(), { source: 'web' }))).not.toBeNull();
    expect(entityError('phases', phase({ prot_target_g: -5 }))).not.toBeNull();
    expect(entityError('days', day({ date: '2026-13-01' }))).not.toBeNull();
    expect(entityError('days', day({ entries: [{ recipe_version_id: 'v1', blocks: 2, macros: { prot: -1, fat: 0 } }] }))).not.toBeNull();
    expect(entityError('templates', withField(template(), { last_used_at: 12 }))).not.toBeNull();
    expect(entityError('recipeVersions', version([withField(line(), { role: 'sucre' }) as never]))).not.toBeNull();
    expect(entityError('recipeVersions', version([line({ unit: 'u', snapshot: { unit_weight_g: undefined } })]))).not.toBeNull();
    expect(entityError('foods', null)).not.toBeNull();
  });
});
