import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import { DataError } from '../src/data/repos';
import { carbTarget, validateMacroSplit } from '../src/domain/macroTarget';
import { entityError } from '../src/domain/entities';
import { TOLERANCE_CHOICES, validateFatTarget, validateTolerance } from '../src/domain/validation';

const mk = () => createDexieRepos(new RepeatDB(`v19-${crypto.randomUUID()}`));
const base = { name: 'Sèche', kcal_target: 1900, start_date: '2026-11-01' };

afterEach(() => vi.useRealTimers());

describe('v1.10 : marge de réussite', () => {
  it('validateTolerance', () => {
    for (const t of TOLERANCE_CHOICES) expect(validateTolerance(t)).toBeNull();
    for (const t of [-50, 25, 350, 301, NaN, Infinity]) expect(validateTolerance(t)).not.toBeNull();
  });

  it('entityError sur les phases', () => {
    const ph = { id: 'p1', ...base, created_at: '2026-11-01T10:00:00.000Z', updated_at: '2026-11-01T10:00:00.000Z' };
    expect(entityError('phases', ph)).toBeNull();
    expect(entityError('phases', { ...ph, tolerance_kcal: 150 })).toBeNull();
    expect(entityError('phases', { ...ph, tolerance_kcal: 0 })).toBeNull();
    expect(entityError('phases', { ...ph, tolerance_kcal: 120 })).not.toBeNull();
    expect(entityError('phases', { ...ph, tolerance_kcal: 350 })).not.toBeNull();
    expect(entityError('phases', { ...ph, tolerance_kcal: -50 })).not.toBeNull();
    expect(entityError('phases', { ...ph, tolerance_kcal: '100' })).not.toBeNull();
  });

  it('repo : création, modification, retrait', async () => {
    const repos = mk();
    const p = await repos.phases.create({ ...base, tolerance_kcal: 200 });
    expect(p.tolerance_kcal).toBe(200);
    expect((await repos.phases.update(p.id, { tolerance_kcal: 50 })).tolerance_kcal).toBe(50);
    expect((await repos.phases.update(p.id, { name: 'Autre' })).tolerance_kcal).toBe(50);
    const cleared = await repos.phases.update(p.id, { tolerance_kcal: undefined });
    expect('tolerance_kcal' in cleared).toBe(false);
    await expect(repos.phases.create({ ...base, tolerance_kcal: 120 })).rejects.toThrow(DataError);
    await expect(repos.phases.update(p.id, { tolerance_kcal: 400 })).rejects.toThrow(DataError);
    const q = await repos.phases.create(base);
    expect('tolerance_kcal' in q).toBe(false);
  });
});

describe('v1.10 : cible de lipides', () => {
  it('validateFatTarget', () => {
    for (const n of [0, 5, 70, 100]) expect(validateFatTarget(n)).toBeNull();
    for (const n of [-5, 3, 72.5, NaN, Infinity]) expect(validateFatTarget(n)).not.toBeNull();
  });

  it('entityError sur fat_target_g', () => {
    const ph = { id: 'p1', ...base, created_at: '2026-11-01T10:00:00.000Z', updated_at: '2026-11-01T10:00:00.000Z' };
    expect(entityError('phases', { ...ph, fat_target_g: 70 })).toBeNull();
    expect(entityError('phases', { ...ph, fat_target_g: 0 })).toBeNull();
    expect(entityError('phases', { ...ph, fat_target_g: -5 })).not.toBeNull();
    expect(entityError('phases', { ...ph, fat_target_g: '70' })).not.toBeNull();
  });

  it('repo : création, modification, retrait (clé supprimée)', async () => {
    const repos = mk();
    const p = await repos.phases.create({ ...base, fat_target_g: 70 });
    expect(p.fat_target_g).toBe(70);
    expect((await repos.phases.update(p.id, { fat_target_g: 60 })).fat_target_g).toBe(60);
    expect((await repos.phases.update(p.id, { name: 'Autre' })).fat_target_g).toBe(60);
    const cleared = await repos.phases.update(p.id, { fat_target_g: undefined });
    expect('fat_target_g' in cleared).toBe(false);
    expect('fat_target_g' in (await repos.phases.list())[0]!).toBe(false);
    await expect(repos.phases.create({ ...base, fat_target_g: -5 })).rejects.toThrow(DataError);
    expect('fat_target_g' in (await repos.phases.create(base))).toBe(false);
  });
});

describe('v1.10 : journée future', () => {
  it('refuse de valider une date future, accepte aujourd\'hui, le passé et la réouverture', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 5, 12, 0, 0));
    const repos = mk();
    const future = await repos.days.create('2026-12-06', 1900, []);
    await expect(repos.days.update(future.id, { status: 'validated' })).rejects.toThrow(/future/);
    expect((await repos.days.getByDate('2026-12-06'))?.status).toBe('draft');
    expect((await repos.days.update(future.id, { entries: [] })).status).toBe('draft');

    const today = await repos.days.create('2026-12-05', 1900, []);
    expect((await repos.days.update(today.id, { status: 'validated' })).status).toBe('validated');
    const past = await repos.days.create('2026-12-01', 1900, []);
    expect((await repos.days.update(past.id, { status: 'validated' })).status).toBe('validated');
    expect((await repos.days.update(past.id, { status: 'draft' })).status).toBe('draft');
    expect((await repos.days.update(today.id, { status: 'draft' })).status).toBe('draft');
  });
});

describe('v1.10 : glucides calculés', () => {
  it('carbTarget', () => {
    expect(carbTarget(2000, 150, 60)).toBe(215);
    expect(carbTarget(2000, 150)).toBeUndefined();
    expect(carbTarget(2000, undefined, 60)).toBeUndefined();
    expect(carbTarget(2000, 150, 200)).toBe(0);
    expect(carbTarget(2001, 150, 60)).toBe(215);
  });

  it('validateMacroSplit', () => {
    expect(validateMacroSplit(2000, 150, 60)).toBeNull();
    expect(validateMacroSplit(1140, 150, 60)).toBeNull();
    expect(validateMacroSplit(1139, 150, 60)).toBe('Protéines et lipides dépassent la cible de kcal.');
    expect(validateMacroSplit(2000, 150, 200)).not.toBeNull();
    expect(validateMacroSplit(500, 150)).not.toBeNull();
    expect(validateMacroSplit(500)).toBeNull();
  });
});
