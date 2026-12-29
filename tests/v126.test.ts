/** v1.26 : confiance dans la base commune, contrôle des valeurs, import d'Open Food Facts, administration. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { columnsOf, topProducts } from '../scripts/off-export';
import { decideProduct, listProducts } from '../src/admin/api';
import { macroIssue } from '../src/domain/macroCheck';
import { inProductUnit, type Proposal } from '../src/off/community';
import { offModified, productFromRow } from '../supabase/functions/off-product/normalize';
import { adminProduct, parseDecision } from '../supabase/functions/reel-admin/admin';

const v = (kcal: number | null, prot: number | null, carb: number | null, fat: number | null) => ({ kcal, prot, carb, fat });

describe('contrôle des valeurs (mêmes cas que product_trust.test.sql)', () => {
  it.each([
    ['cohérent', v(539, 6.3, 57.5, 30.9), '100g', null],
    ['kcal trop hautes', v(74, 1.2, 2.6, 1.3), '100g', 'energy'],
    ['kcal trop basses', v(133, 5.5, 57, 19), '100g', 'energy'],
    ['petites valeurs tolérées', v(2, 0, 0.5, 0), '100ml', null],
    ['plus de 100 g de macros', v(400, 50, 50, 10), '100g', 'impossible'],
    ['valeur absente', v(400, null, 50, 10), '100g', 'incomplete'],
  ] as const)('%s', (_, values, per, expected) => {
    expect(macroIssue(values, per)).toBe(expected);
  });
});

describe('statut du produit', () => {
  const row = { barcode: '20000017', name: 'Galette', per: '100g', source: 'off', scan_count: 1 };
  it('lu avec la colonne disputed, ignoré avant la migration 18', () => {
    expect(productFromRow({ ...row, status: 'suspect', disputed: true })?.status).toEqual({ trust: 'suspect', disputed: true });
    expect(productFromRow({ ...row, status: 'verified' })).not.toHaveProperty('status');
    expect(productFromRow({ ...row, status: 'autre', disputed: false })).not.toHaveProperty('status');
  });
  it('valeurs fixées par un administrateur : confirmées pour une app antérieure', () => {
    expect(productFromRow({ ...row, source: 'user', status: 'verified', disputed: false })?.community?.status).toBe('confirmed');
  });
  it('date de modification OFF', () => {
    expect(offModified({ product: { last_modified_t: 1797271504 } })).toBe(1797271504);
    expect(offModified({ status: 0 })).toBe(0);
  });
});

describe('proposition dans l’unité du produit', () => {
  const p: Proposal = { barcode: '20000017', name: 'Huile', brand: null, kcal: 900, prot: 0, carb: null, fat: 100, per: '100g' };
  const client = (data: unknown, error: { message: string } | null = null) =>
    ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data, error }) }) }) }) }) as unknown as SupabaseClient;
  it('liquide : reconverti pour 100 ml', async () => {
    expect(await inProductUnit(p, 0.92, client({ per: '100ml' }))).toEqual({ ...p, kcal: 828, fat: 92, per: '100ml' });
  });
  it('solide ou inconnu : inchangé ; erreur : pas de proposition', async () => {
    expect(await inProductUnit(p, 0.5, client({ per: '100g' }))).toEqual(p);
    expect(await inProductUnit(p, 0.5, client(null))).toEqual(p);
    await expect(inProductUnit(p, 0.5, client(null, { message: 'x' }))).rejects.toThrow();
  });
});

describe('export Open Food Facts', () => {
  const cols = ['code', 'product_name', 'brands', 'quantity', 'countries_tags', 'unique_scans_n', 'last_modified_t', 'energy_100g',
    'energy-kcal_100g', 'proteins_100g', 'carbohydrates_100g', 'fat_100g'];
  const line = (o: Record<string, string> = {}) => {
    const d: Record<string, string> = { code: '3017620422003', product_name: 'Nutella', brands: 'Ferrero,Nutella', quantity: '400 g',
      countries_tags: 'en:belgium,en:france', unique_scans_n: '12.0', last_modified_t: '1797271504', energy_100g: '2252',
      'energy-kcal_100g': '539', proteins_100g: '6.3', carbohydrates_100g: '57.5', fat_100g: '30.9', ...o };
    return cols.map((c) => d[c]).join('\t');
  };
  const { product } = columnsOf(cols.join('\t'));
  it('normalisé comme au scan', () => {
    expect(product(line())).toEqual({ barcode: '3017620422003', name: 'Nutella', brand: 'Ferrero', kcal_100g: 539, prot_100g: 6.3,
      carb_100g: 57.5, fat_100g: 30.9, per: '100g', quantity: '400 g', popularity: 12, modified: 1797271504 });
    expect(product(line({ 'energy-kcal_100g': '' }))?.kcal_100g).toBe(538.2);
  });
  it('écarte : autre pays, jamais scanné, sans nom, sans énergie, code court', () => {
    for (const o of [{ countries_tags: 'en:belgium' }, { countries_tags: 'en:france-x' }, { unique_scans_n: '' }, { product_name: '' },
      { 'energy-kcal_100g': '', energy_100g: '' }, { code: '123' }] as Record<string, string>[]) {
      expect(product(line(o))).toBeNull();
    }
  });
  it('format modifié : erreur', () => {
    expect(() => columnsOf('code\tproduct_name')).toThrow(/Colonnes absentes/);
  });
  it('les plus scannés, un par code', () => {
    const a = product(line())!;
    const b = product(line({ code: '20000017', unique_scans_n: '50' }))!;
    expect(topProducts([a, b, a], 5).map((p) => p.barcode)).toEqual(['20000017', '3017620422003']);
    expect(topProducts([a, b], 1)).toEqual([b]);
  });
});

describe('administration des produits', () => {
  const row = { barcode: '20000017', name: 'Galette', brand: null, kcal_100g: '120.0', prot_100g: 4, carb_100g: 20, fat_100g: null, per: '100g',
    source: 'user', status: 'proposed', disputed: true, scan_count: 2, off: null,
    proposals: [{ kcal: 120, prot: 4, carb: 20, fat: null, per: '100g', count: 1 }] };
  const decision = { barcode: '20000017', name: 'Galette', brand: '', kcal: 120.04, prot: 4, carb: 20, fat: 1, per: '100g' };
  it('ligne lue', () => {
    expect(adminProduct(row)).toMatchObject({ values: { kcal: 120, fat: null }, disputed: true, scans: 2, off: null, proposals: [{ count: 1 }] });
    expect(adminProduct({ ...row, barcode: 'x' })).toBeNull();
  });
  it('décision : bornes et valeurs obligatoires', () => {
    expect(parseDecision(decision)).toMatchObject({ kcal: 120, brand: null });
    for (const o of [{ kcal: 901 }, { fat: null }, { prot: -1 }, { name: ' ' }, { per: '100cl' }, { barcode: '1' }, { carb: '20' }]) {
      expect(parseDecision({ ...decision, ...o })).toBeNull();
    }
  });
  it('client : appels et lignes illisibles ignorées', async () => {
    const calls: unknown[] = [];
    const c = { functions: { invoke: async (_: string, o: { body: unknown }) => {
      calls.push(o.body);
      return { data: { products: [row, {}] }, error: null };
    } } } as unknown as SupabaseClient;
    expect(await listProducts(c, undefined, true)).toHaveLength(1);
    await decideProduct(c, parseDecision(decision)!, true);
    expect(calls).toEqual([{ action: 'products' }, { action: 'product_decide', ...parseDecision(decision) }]);
  });
});
