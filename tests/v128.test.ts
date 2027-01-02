import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseRequest, plannedCalls, readCart, readStores, resultTexts, sameItems, type CarrefourStore } from '../supabase/functions/carrefour-cart/carrefour';
import { findStores, prepareCart } from '../src/admin/carrefour';
import type { Client } from '../src/admin/api';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import type { Repos } from '../src/data';
import { entityError } from '../src/domain/entities';
import { isCooked, packsFor, productCode } from '../src/domain/storeProduct';
import { snap } from './helpers';

const NUTELLA = '3017620422003';
const PASTA = '8076800195057';
const EGGS = '3560071462260';
const CART_ID = 'MCP_CLAUDE_00000000-0000-4000-8000-000000000000';
const LINK = `https://www.carrefour.fr/cart/merge-from-session/${CART_ID}`;
const store: CarrefourStore = { facility_service_id: '6623-150-820024', id: '6623', name: 'Market Paris Charonne', city: 'Paris', service_type: 'DRIVE' };

// Textes réels reçus par l'API Claude (essai du 2 janvier 2027), identifiant du panier remplacé.
const IDS = 'Store identifiers. Pass facility_service_id unchanged to search_products, search_multiple_products, add_to_cart, remove_from_cart and get_cart; the store id alone is not a facility_service_id: ';
const LAD = [
  'On sélectionne pour vous le point de préparation le plus adapté.\nLe minimum de commande pour la livraison est de 60 €.',
  `${IDS}[{"id":"1110","name":"Paris Intra Muros Vitry","city":"Vitry-sur-Seine","facility_service_id":"1110-151-900504"}]`,
  'Open the reply to the customer with: "On sélectionne pour vous le point de préparation le plus adapté.", then "Le minimum de commande pour la livraison est de 60 €." on the next line.',
];
const ADDED = [
  `Successfully added 2 product(s) to cart for facility 1110-151-900504. 1 EAN(s) were NOT added because they are unknown or unavailable at this store: ${EGGS}.`,
  'Announce estimated_total as what the cart costs. Never quote grand_total_price to the customer. This cart carries no bag deposit and no item sold by weight: announce 3,89 € on its own and do not bring up returnable bags.',
  `Only part of this request reached the basket: tell the customer that ${EGGS} could not be added.`,
  `This conversation's cart_id is ${CART_ID}. Pass it as cart_id to every add_to_cart call.`,
];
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
  it('panier : total, article refusé, lien reconstruit', () => {
    expect(readCart(resultTexts(ADDED.map((text) => ({ type: 'text', text }))), items)).toEqual({ rejected: [EGGS], total: 3.89, verified: true, link: LINK });
  });

  it('nombre d’ajouts incohérent, grand total, identifiant absent', () => {
    expect(readCart([ADDED[0]!.replace('added 2', 'added 1'), ADDED[3]!], items)).toMatchObject({ verified: false, total: null });
    expect(readCart(['announce 1 234,50 € on its own', ADDED[3]!], items)).toMatchObject({ total: 1234.5, verified: false });
    expect(readCart(ADDED.slice(0, 3), items)).toBeNull();
    expect(readCart(['Search failed [400]'], items)).toBeNull();
  });

  it('magasins : livraison avec minimum, Drive, aucun, illisible', () => {
    expect(readStores(LAD, 'LAD')).toEqual([
      { facility_service_id: '1110-151-900504', id: '1110', name: 'Paris Intra Muros Vitry', city: 'Vitry-sur-Seine', service_type: 'LAD', minOrder: 60 },
    ]);
    const drive = '[{"id":"6745","name":"City Paris Voltaire 74","city":"Paris","facility_service_id":"6745-150-800340"}]';
    expect(readStores(['list of stores', IDS + drive], 'DRIVE')).toEqual([
      { facility_service_id: '6745-150-800340', id: '6745', name: 'City Paris Voltaire 74', city: 'Paris', service_type: 'DRIVE' },
    ]);
    expect(readStores(['Aucun point de préparation.'], 'LAD')).toEqual([]);
    expect(readStores([`${IDS}n/a`], 'LAD')).toBeNull();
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

  it('poids cuit', () => {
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
    const cart = readCart(ADDED, items)!;
    expect(await prepareCart(client({ cart }), store, items, true)).toEqual(cart);
    expect(seen[0]).toEqual(['carrefour-cart', { action: 'cart', store, items }]);
    await expect(prepareCart(client({ cart: { ...cart, link: 'https://evil.example/' } }), store, items, true)).rejects.toThrow();
    expect(await findStores(client({ stores: [store] }), 'DRIVE', 'Paris', true)).toEqual([store]);
    await expect(findStores(client({ stores: [] }), 'DRIVE', 'Paris', true)).rejects.toThrow();
    await expect(prepareCart(client({ cart }), store, items, false)).rejects.toMatchObject({ code: 'offline' });
  });
});
