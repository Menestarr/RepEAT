import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { FunctionsFetchError, FunctionsHttpError, type SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isBarcodeParam, normalizeOff, offFoodName, type OffProduct } from '../supabase/functions/off-product/normalize';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import type { Repos } from '../src/data/repos';
import { canonicalBarcode, expandUpcE, gtinCheckDigit, isValidGtin } from '../src/domain/barcode';
import { lookupBarcode } from '../src/off/lookup';

const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/off/${name}.json`, import.meta.url), 'utf8'));

describe('normalisation Open Food Facts', () => {
  it('kcal, macros, contenance, première marque', () => {
    expect(normalizeOff('3017620422003', fixture('nutella'))).toEqual({
      found: true,
      product: {
        barcode: '3017620422003',
        name: 'Pâte à tartiner aux noisettes et au cacao',
        brand: 'Nutella',
        kcal_100g: 539,
        prot_100g: 6.3,
        carb_100g: 57.5,
        fat_100g: 30.9,
        per: '100g',
        quantity: '400 g',
      },
    });
  });

  it('sans kcal : kJ ÷ 4,184, arrondi au dixième', () => {
    const r = normalizeOff('3228857000166', fixture('kj-only'));
    expect(r.found && r.product.kcal_100g).toBe(274.9);
    expect(r.found && r.product.name).toBe('Pain de mie complet');
  });

  it('valeurs absentes ou vides : null ; nombres en texte acceptés ; espaces normalisés', () => {
    const r = normalizeOff('3560070123452', fixture('incomplete'));
    expect(r).toEqual({
      found: true,
      product: {
        barcode: '3560070123452',
        name: 'Biscuits petit déjeuner',
        brand: 'Marque Repère',
        kcal_100g: 352,
        prot_100g: null,
        carb_100g: 62.5,
        fat_100g: null,
        per: '100g',
      },
    });
  });

  it('liquides : unité ml d\'OFF, ou contenance en cl sans unité normalisée', () => {
    const lait = normalizeOff('3428271940011', fixture('lait'));
    expect(lait.found && lait.product.per).toBe('100ml');
    const soda = normalizeOff('5449000000996', fixture('soda-cl'));
    expect(soda.found && soda.product).toMatchObject({ per: '100ml', kcal_100g: 42, fat_100g: 0, quantity: '33 cl' });
  });

  it('introuvable : status 0, réponse vide ou invalide', () => {
    expect(normalizeOff('2000000000008', fixture('not-found'))).toEqual({ found: false, barcode: '2000000000008' });
    expect(normalizeOff('2000000000008', { status: 0 })).toEqual({ found: false, barcode: '2000000000008' });
    expect(normalizeOff('2000000000008', null)).toEqual({ found: false, barcode: '2000000000008' });
    expect(normalizeOff('2000000000008', { status: 1, product: 'x' })).toEqual({ found: false, barcode: '2000000000008' });
  });

  it('valeurs négatives ou non numériques ignorées', () => {
    const r = normalizeOff('3017620422003', {
      status: 1,
      product: { nutriments: { 'energy-kcal_100g': -5, energy_100g: 418.4, proteins_100g: 'abc', fat_100g: Infinity } },
    });
    expect(r.found && r.product).toMatchObject({ name: null, brand: null, kcal_100g: 100, prot_100g: null, fat_100g: null });
  });

  it('nom proposé : « Produit (Marque) », sans répéter la marque', () => {
    expect(offFoodName({ name: 'Pain de mie complet', brand: 'Harrys' })).toBe('Pain de mie complet (Harrys)');
    expect(offFoodName({ name: 'Lait demi-écrémé Lactel', brand: 'lactel' })).toBe('Lait demi-écrémé Lactel');
    expect(offFoodName({ name: null, brand: 'Harrys' })).toBe('Harrys');
    expect(offFoodName({ name: 'Riz', brand: null })).toBe('Riz');
    expect(offFoodName({ name: null, brand: null })).toBe('');
  });

  it('paramètre code-barres : 8 à 14 chiffres', () => {
    expect(isBarcodeParam('3017620422003')).toBe(true);
    expect(isBarcodeParam('1234567')).toBe(false);
    expect(isBarcodeParam('123456789012345')).toBe(false);
    expect(isBarcodeParam('30176204220a3')).toBe(false);
    expect(isBarcodeParam(3017620422003)).toBe(false);
  });
});

describe('clé de contrôle EAN/UPC', () => {
  it('EAN-13, EAN-8, UPC-A, GTIN-14', () => {
    expect(gtinCheckDigit('301762042200')).toBe(3);
    expect(isValidGtin('3017620422003')).toBe(true);
    expect(isValidGtin('3017620422004')).toBe(false);
    expect(isValidGtin('96385074')).toBe(true);
    expect(isValidGtin('96385075')).toBe(false);
    expect(isValidGtin('036000291452')).toBe(true);
    expect(isValidGtin('03017620422003')).toBe(true);
    expect(isValidGtin('12345')).toBe(false);
    expect(isValidGtin('12345678901')).toBe(false);
  });

  it('UPC-E développé en UPC-A selon le dernier chiffre', () => {
    expect(expandUpcE('04252614')).toBe('042100005264');
    expect(expandUpcE('01234505')).toBe('012000003455');
    expect(expandUpcE('01234531')).toBe('012300000451');
    expect(expandUpcE('01234543')).toBe('012340000053');
    expect(expandUpcE('01234565')).toBe('012345000065');
    expect(expandUpcE('04252615')).toBeNull();
    expect(expandUpcE('24252614')).toBeNull();
  });

  it('forme canonique : UPC sur 13 chiffres, EAN-8 tel quel, clé fausse refusée', () => {
    expect(canonicalBarcode('3017620422003')).toBe('3017620422003');
    expect(canonicalBarcode(' 3017 6204 22003 ')).toBe('3017620422003');
    expect(canonicalBarcode('036000291452')).toBe('0036000291452');
    expect(canonicalBarcode('036000291452', 'upc_a')).toBe('0036000291452');
    expect(canonicalBarcode('96385074')).toBe('96385074');
    expect(canonicalBarcode('04252614', 'upc_e')).toBe('0042100005264');
    // Saisie manuelle : clé EAN-8 fausse mais UPC-E valide.
    expect(canonicalBarcode('04252614')).toBe('0042100005264');
    expect(canonicalBarcode('04252614', 'ean_8')).toBeNull();
    expect(canonicalBarcode('03017620422003')).toBe('3017620422003');
    expect(canonicalBarcode('3017620422004')).toBeNull();
    expect(canonicalBarcode('abc')).toBeNull();
    expect(canonicalBarcode('')).toBeNull();
  });
});

describe('aliments Open Food Facts (repository)', () => {
  let db: RepeatDB;
  let repos: Repos;
  let n = 0;

  beforeEach(async () => {
    db = new RepeatDB(`off-${++n}`);
    repos = createDexieRepos(db, 'test');
    await db.open();
  });
  afterEach(async () => {
    await db.delete();
  });

  const product: OffProduct = {
    barcode: '3428271940011',
    name: 'Lait demi-écrémé',
    brand: 'Lactel',
    kcal_100g: 46,
    prot_100g: 3.2,
    carb_100g: null,
    fat_100g: null,
    per: '100ml',
    quantity: '1 L',
  };
  const edits = { name: ' Lait demi-écrémé (Lactel) ', kcal_100g: 46, prot_100g: 3.2, carb_100g: 4.8, fat_100g: null, density_g_ml: 1.03 };

  it('fromOff : source off, code, valeurs vérifiées, valeurs absentes d\'OFF signalées', async () => {
    const f = await repos.foods.fromOff(product, edits);
    expect(f).toMatchObject({
      name: 'Lait demi-écrémé (Lactel)',
      source: 'off',
      barcode: '3428271940011',
      kcal_100g: 46,
      carb_100g: 4.8,
      fat_100g: null,
      density_g_ml: 1.03,
      missing_flags: ['carb', 'fat'],
      archived: false,
    });
    expect(await db.foods.get(f.id)).toEqual(f);
    expect('unit_weight_g' in f).toBe(false);
  });

  it('fromOff : code déjà présent, aliment existant renvoyé et désarchivé', async () => {
    const first = await repos.foods.fromOff(product, edits);
    await repos.foods.update(first.id, { archived: true });
    const again = await repos.foods.fromOff(product, { ...edits, name: 'Autre nom' });
    expect(again).toMatchObject({ id: first.id, name: 'Lait demi-écrémé (Lactel)', archived: false });
    expect(await db.foods.count()).toBe(1);
  });

  it('fromOff : valeurs invalides refusées', async () => {
    await expect(repos.foods.fromOff(product, { ...edits, name: ' ' })).rejects.toThrow('Le nom est requis.');
    await expect(repos.foods.fromOff(product, { ...edits, kcal_100g: 1200 })).rejects.toThrow('900 kcal');
    expect(await db.foods.count()).toBe(0);
  });

  it('getByBarcode : aliment non supprimé, actif avant archivé, sans résultat sinon', async () => {
    expect(await repos.foods.getByBarcode('3428271940011')).toBeUndefined();
    const custom = await repos.foods.create({ name: 'Lait maison', kcal_100g: 46, prot_100g: 3, carb_100g: 5, fat_100g: 1.5, barcode: '3428271940011' });
    expect(custom).toMatchObject({ source: 'custom', barcode: '3428271940011' });
    expect((await repos.foods.getByBarcode('3428271940011'))?.id).toBe(custom.id);

    await repos.foods.update(custom.id, { archived: true });
    expect((await repos.foods.getByBarcode('3428271940011'))?.archived).toBe(true);

    // Hors repository : la file d'envoi doit être dans la transaction (garde-fou de outbox.ts).
    await db.transaction('rw', ['foods', 'outbox'], async () => {
      await db.foods.put({ ...(await db.foods.get(custom.id))!, deleted_at: '2026-12-01T00:00:00.000Z' });
    });
    expect(await repos.foods.getByBarcode('3428271940011')).toBeUndefined();
  });

  it('create : code-barres invalide refusé', async () => {
    await expect(repos.foods.create({ name: 'X', kcal_100g: 1, prot_100g: 0, carb_100g: 0, fat_100g: 0, barcode: '12ab' })).rejects.toThrow(
      'code-barres',
    );
  });
});

describe('appel du proxy (erreurs lisibles)', () => {
  const client = (result: { data: unknown; error: unknown }) =>
    ({ functions: { invoke: async () => result } }) as unknown as SupabaseClient;
  const http = (status: number, body: unknown = {}) =>
    new FunctionsHttpError(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

  it('résultat transmis tel quel', async () => {
    const r = { found: false, barcode: '3017620422003' };
    await expect(lookupBarcode('3017620422003', client({ data: r, error: null }), true)).resolves.toEqual(r);
  });

  it('hors ligne, 401, 429, délai, réseau, réponse inattendue', async () => {
    const call = (c: SupabaseClient, online = true) => lookupBarcode('3017620422003', c, online);
    await expect(call(client({ data: null, error: null }), false)).rejects.toThrow('Hors ligne');
    await expect(call(client({ data: null, error: http(401) }))).rejects.toThrow('reconnectez-vous');
    await expect(call(client({ data: null, error: http(429) }))).rejects.toThrow('Trop de recherches');
    await expect(call(client({ data: null, error: http(504) }))).rejects.toThrow('ne répond pas');
    await expect(call(client({ data: null, error: http(400, { error: 'barcode', message: 'Code refusé.' }) }))).rejects.toThrow('Code refusé.');
    const abort = new DOMException('aborted', 'AbortError');
    await expect(call(client({ data: null, error: new FunctionsFetchError(abort) }))).rejects.toThrow('ne répond pas');
    await expect(call(client({ data: null, error: new FunctionsFetchError(new TypeError('Failed to fetch')) }))).rejects.toThrow('injoignable');
    await expect(call(client({ data: { found: true }, error: null }))).rejects.toThrow('impossible');
    await expect(call(null as unknown as SupabaseClient)).rejects.toThrow('reconnectez-vous');
  });
});
