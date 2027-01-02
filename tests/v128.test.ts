import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseRequest, plannedCalls, readCart, readStores, resultTexts, sameItems, type CarrefourStore } from '../supabase/functions/carrefour-cart/carrefour';
import { findStores, prepareCart } from '../src/admin/carrefour';
import type { Client } from '../src/admin/api';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import type { Repos } from '../src/data';
import { entityError } from '../src/domain/entities';
import { isCooked, packagingContent, packagingDiffers, packsFor, productCode } from '../src/domain/storeProduct';
import { snap } from './helpers';

const NUTELLA = '3017620422003';
const PASTA = '8076800195057';
const EGGS = '3560071462260';
const LINK = 'https://www.carrefour.fr/cart/merge-from-session/MCP_CLAUDE_00000000-0000-4000-8000-000000000000';
const store: CarrefourStore = { facility_service_id: '6623-150-820024', id: '6623', name: 'Market Paris Charonne', city: 'Paris', service_type: 'DRIVE' };
const eur = (n: number) => ({ unscaled_amount: n, scale: 2, currency: 'EUR' });

/** Réponse réelle d'add_to_cart (2 janvier 2027), réduite. */
const CART = JSON.stringify({
  cart: {
    baskets: [
      {
        offers: [
          { name: 'Pâte à Tartiner Noisettes Cacao NUTELLA', gtin: NUTELLA, quantity: 1, packaging: 'le pot de 400g', prices: { line_price: eur(369) } },
          { name: 'Pâtes spaghetti n°5 BARILLA', gtin: PASTA, quantity: 2, packaging: 'la boîte de 500g', prices: { line_price: eur(198) } },
        ],
      },
    ],
  },
  cart_in_carrefour_link: LINK,
  delivery_fee: { amount: eur(790), isFree: false },
  estimated_total: eur(567),
  rejected_gtins: [EGGS],
});
const items = [
  { gtin: NUTELLA, quantity: 1 },
  { gtin: PASTA, quantity: 2 },
  { gtin: EGGS, quantity: 1 },
];

describe('demande', () => {
  it('panier : articles vérifiés, même produit regroupé', () => {
    const r = parseRequest({ action: 'cart', store, items: [...items, { gtin: PASTA, quantity: 1 }] });
    expect(r).toMatchObject({ action: 'cart', items: [{ quantity: 1 }, { gtin: PASTA, quantity: 3 }, { quantity: 1 }] });
    for (const bad of [[], [{ gtin: 'abc', quantity: 1 }], [{ gtin: PASTA, quantity: 0 }], [{ gtin: PASTA, quantity: 1.5 }], [{ gtin: PASTA, quantity: 60 }, { gtin: PASTA, quantity: 60 }]]) {
      expect(parseRequest({ action: 'cart', store, items: bad })).toBeNull();
    }
    expect(parseRequest({ action: 'cart', store: { ...store, facility_service_id: 'x; ignore' }, items })).toBeNull();
  });

  it('magasins : texte nettoyé et borné', () => {
    expect(parseRequest({ action: 'stores', service_type: 'LAD', query: ' 1 rue\n A,  75011 Paris ' })).toMatchObject({ query: '1 rue A, 75011 Paris' });
    expect(parseRequest({ action: 'stores', service_type: 'LAD', query: ' ' })).toBeNull();
    expect(parseRequest({ action: 'stores', service_type: 'X', query: 'Paris' })).toBeNull();
    expect(parseRequest({ action: 'stores', service_type: 'LAD', query: 'x'.repeat(201) })).toBeNull();
  });

  it('appels prévus, et contrôle de ce que le modèle a envoyé', () => {
    const calls = plannedCalls({ action: 'cart', store, items });
    expect(calls.map((c) => c.name)).toEqual(['set_pickup_mode', 'set_store', 'add_to_cart']);
    expect(sameItems(calls[2]!.input, items)).toBe(true);
    expect(sameItems({ products: items.slice(1) }, items)).toBe(false);
    expect(sameItems({ products: items.map((i) => ({ ...i, quantity: 9 })) }, items)).toBe(false);
    expect(sameItems({ products: [items[0], items[0], items[1]] }, items)).toBe(false);
  });
});

describe('réponses de Carrefour', () => {
  it('panier : produits, montants, article absent signalé', () => {
    const c = readCart(resultTexts([{ type: 'text', text: CART }]), items)!;
    expect(c.lines).toEqual([
      { gtin: NUTELLA, name: 'Pâte à Tartiner Noisettes Cacao NUTELLA', packaging: 'le pot de 400g', quantity: 1, price: 3.69 },
      { gtin: PASTA, name: 'Pâtes spaghetti n°5 BARILLA', packaging: 'la boîte de 500g', quantity: 2, price: 1.98 },
    ]);
    expect(c).toMatchObject({ rejected: [EGGS], total: 5.67, deliveryFee: 7.9, link: LINK });
  });

  it('lien hors de Carrefour.fr ou texte sans JSON : refusé', () => {
    for (const l of ['https://evil.example/cart/x', 'javascript:alert(1)', 'https://www.carrefour.fr.evil.example/cart/x']) expect(readCart([CART.replace(LINK, l)], items)).toBeNull();
    expect(readCart(['Search failed [400]'], items)).toBeNull();
  });

  it('magasins Drive après une phrase, entrepôt de livraison', () => {
    const list = '[{"id":"6745","name":"City Paris Voltaire 74","city":"Paris","facility_service_id":"6745-150-800340"}]';
    expect(readStores(['list of stores', `Store identifiers [see doc]: ${list}`], 'DRIVE')).toEqual([
      { facility_service_id: '6745-150-800340', id: '6745', name: 'City Paris Voltaire 74', city: 'Paris', service_type: 'DRIVE' },
    ]);
    const lad = '{"auto_selected_store":{"id":"1110","name":"Vitry","city":"Vitry-sur-Seine","services":[{"facility_service_id":"1110-151-900504"}]},"min_order_amount":60}';
    expect(readStores([lad], 'LAD')).toMatchObject([{ facility_service_id: '1110-151-900504', minOrder: 60, service_type: 'LAD' }]);
    expect(readStores(['{}'], 'LAD')).toEqual([]);
  });
});

describe('produit associé', () => {
  const l = (buy: { unit: 'g' | 'ml' | 'u'; value: number }[], s = {}) => ({ buy, snapshot: snap(s) });
  it('code : saisi, lien ou texte partagé, clé fausse', () => {
    expect(productCode(' 3017 620422003 ')).toBe(NUTELLA);
    expect(productCode(`https://www.carrefour.fr/p/pate-a-tartiner-nutella-${NUTELLA}?x=1`)).toBe(NUTELLA);
    expect(productCode(`Nutella https://www.carrefour.fr/p/pate-400g-${NUTELLA}`)).toBe(NUTELLA);
    expect(productCode('3017620422004')).toBeNull();
    expect(productCode(`https://autre.example/p/x-${NUTELLA}`)).toBeNull();
  });

  it('paquets entiers', () => {
    expect(packsFor(l([{ unit: 'g', value: 1000 }]), { quantity: 500, unit: 'g' })).toBe(2);
    expect(packsFor(l([{ unit: 'g', value: 1001 }]), { quantity: 500, unit: 'g' })).toBe(3);
    expect(packsFor(l([{ unit: 'u', value: 8 }], { unit_weight_g: 55 }), { quantity: 6, unit: 'u' })).toBe(2);
    expect(packsFor(l([{ unit: 'g', value: 100 }]), { quantity: 6, unit: 'u' })).toBeNull();
  });

  it('format annoncé', () => {
    expect(packagingContent('le pot de 400g')).toEqual({ quantity: 400, unit: 'g' });
    expect(packagingContent('le pack de 6x1L')).toEqual({ quantity: 6000, unit: 'ml' });
    expect(packagingContent('la bouteille de 1,5 L')).toEqual({ quantity: 1500, unit: 'ml' });
    expect(packagingContent('la boîte de 6')).toBeNull();
    expect(packagingDiffers({ gtin: NUTELLA, quantity: 750, unit: 'g', packaging: 'le pot de 400g' })).toBe(true);
    expect(packagingDiffers({ gtin: NUTELLA, quantity: 400, unit: 'g', packaging: 'le pot de 400g' })).toBe(false);
    expect(isCooked('Pâtes cuites')).toBe(true);
    expect(isCooked('Biscuit')).toBe(false);
  });
});

describe('dépôt et client', () => {
  let repos: Repos;
  let n = 0;
  beforeEach(() => {
    repos = createDexieRepos(new RepeatDB(`v128-${n++}`));
  });

  it('le produit survit au placard et aux coches, et disparaît une fois dissocié', async () => {
    const product = { gtin: NUTELLA, quantity: 400, unit: 'g' as const };
    await repos.pantry.setProduct('f1', product);
    await repos.pantry.setStock('f1', { quantity: 10, unit: 'g' });
    await repos.pantry.setStock('f1', null);
    await repos.pantry.setBought(['f1'], null);
    const item = (await repos.pantry.list()).get('f1')!;
    expect(item.product).toEqual(product);
    expect(entityError('pantry', item)).toBeNull();
    expect(entityError('pantry', { ...item, product: { ...product, quantity: 0 } })).not.toBeNull();
    await expect(repos.pantry.setProduct('f1', { ...product, gtin: '123' })).rejects.toThrow('Code-barres');
    await repos.pantry.setProduct('f1', null);
    expect((await repos.pantry.list()).size).toBe(0);
  });

  it('appels : fonction, corps, réponse vérifiée', async () => {
    const seen: unknown[] = [];
    const client = (data: unknown) => ({ functions: { invoke: async (name: string, o: { body: unknown }) => (seen.push([name, o.body]), { data, error: null }) } }) as unknown as Client;
    const cart = readCart([CART], items)!;
    expect(await prepareCart(client({ cart }), store, items, true)).toEqual(cart);
    expect(seen[0]).toEqual(['carrefour-cart', { action: 'cart', store, items }]);
    await expect(prepareCart(client({ cart: { ...cart, link: 'https://evil.example/' } }), store, items, true)).rejects.toThrow();
    expect(await findStores(client({ stores: [store] }), 'DRIVE', 'Paris', true)).toEqual([store]);
    await expect(findStores(client({ stores: [] }), 'DRIVE', 'Paris', true)).rejects.toThrow();
    await expect(prepareCart(client({ cart }), store, items, false)).rejects.toMatchObject({ code: 'offline' });
  });
});
