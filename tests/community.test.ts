import 'fake-indexeddb/auto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import { CommunityError, proposalOf, proposeProduct, searchProducts } from '../src/off/community';
import { productFromRow } from '../src/off/product';
import { food } from './helpers';

function client(rpc: (fn: string, args: unknown) => { data: unknown; error: { code: string; message: string } | null }) {
  const calls: { fn: string; args: unknown }[] = [];
  const c = {
    rpc: async (fn: string, args: unknown) => {
      calls.push({ fn, args });
      return rpc(fn, args);
    },
  } as unknown as SupabaseClient;
  return { c, calls };
}

const ROW = {
  barcode: '20000017', name: 'Galette  de sarrasin', brand: null, kcal_100g: '120.0', prot_100g: 4, carb_100g: '20.5',
  fat_100g: null, per: '100g', quantity: null, source: 'user', status: 'proposed', scan_count: 1,
};

describe('base commune : lignes de products', () => {
  it('nombres en texte (numeric), espaces, origine et statut', () => {
    expect(productFromRow(ROW)).toEqual({
      product: { barcode: '20000017', name: 'Galette de sarrasin', brand: null, kcal_100g: 120, prot_100g: 4, carb_100g: 20.5, fat_100g: null, per: '100g' },
      community: { status: 'proposed', scans: 1 },
    });
    expect(productFromRow({ ...ROW, source: 'off', status: 'verified', quantity: '400 g' })).toEqual({
      product: expect.objectContaining({ quantity: '400 g' }),
    });
    expect(productFromRow({ ...ROW, barcode: 'abc' })).toBeNull();
  });
});

describe('base commune : client', () => {
  it('recherche : moins de 3 caractères sans appel, lignes invalides ignorées', async () => {
    const { c, calls } = client(() => ({ data: [ROW, { ...ROW, barcode: '1' }], error: null }));
    expect(await searchProducts('ga', c)).toEqual([]);
    expect(calls).toHaveLength(0);
    const r = await searchProducts('galette', c);
    expect(calls).toEqual([{ fn: 'search_products', args: { q: 'galette' } }]);
    expect(r.map((x) => [x.product.barcode, x.scans])).toEqual([['20000017', 1]]);
  });

  it('proposition : erreurs traduites', async () => {
    const { c } = client(() => ({ data: null, error: { code: 'RPE12', message: 'x' } }));
    const p = { barcode: '20000017', name: 'G', brand: null, kcal: 1, prot: null, carb: null, fat: null, per: '100g' as const };
    await expect(proposeProduct(p, c)).rejects.toThrow(CommunityError);
    await expect(proposeProduct(p, c)).rejects.toThrow(/une heure/);
    const ok = client(() => ({ data: 'confirmed', error: null }));
    expect(await proposeProduct(p, ok.c)).toBe('confirmed');
  });

  it('seuls les aliments à code-barres avec kcal sont proposés', () => {
    expect(proposalOf(food({ source: 'custom', barcode: '20000017', kcal_100g: 120 }))).toMatchObject({ barcode: '20000017', kcal: 120, per: '100g' });
    expect(proposalOf(food({ source: 'custom', kcal_100g: 120 }))).toBeNull();
    expect(proposalOf(food({ source: 'off', barcode: '20000017', kcal_100g: 120 }))).toMatchObject({ barcode: '20000017', kcal: 120 });
    expect(proposalOf(food({ source: 'ciqual', kcal_100g: 120 }))).toBeNull();
    expect(proposalOf(food({ source: 'custom', barcode: '20000017', kcal_100g: null }))).toBeNull();
  });

  it("produit saisi par des utilisateurs : aliment personnel, pas Open Food Facts", async () => {
    const db = new RepeatDB(`community-${crypto.randomUUID()}`);
    const repos = createDexieRepos(db);
    const { product } = productFromRow(ROW)!;
    const f = await repos.foods.fromOff(product, { name: 'Galette', kcal_100g: 120, prot_100g: 4, carb_100g: 20.5, fat_100g: null }, 'custom');
    expect(f).toMatchObject({ source: 'custom', barcode: '20000017', missing_flags: ['fat'] });
    expect(proposalOf(f)).not.toBeNull();
    await db.delete();
  });
});
