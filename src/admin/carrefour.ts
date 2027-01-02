/** Appels à l'Edge Function `carrefour-cart` (SPEC v1.28), administrateurs seulement. */
import { isCart, parseStore, type CarrefourCart, type CarrefourStore, type CartItem, type ServiceType } from '../../supabase/functions/carrefour-cart/carrefour';
import { AdminError, invokeAdmin, type Client } from './api';

const TIMEOUT_MS = 130_000;
const bad = () => new AdminError('Réponse de Carrefour illisible, réessayez plus tard.', 'server');

export async function findStores(client: Client | null, service_type: ServiceType, query: string, online = navigator.onLine): Promise<CarrefourStore[]> {
  const d = (await invokeAdmin(client, 'carrefour-cart', { action: 'stores', service_type, query }, online, TIMEOUT_MS)) as { stores?: unknown } | null;
  const stores = Array.isArray(d?.stores) ? d.stores.map(parseStore).filter((s) => s !== null) : [];
  if (stores.length === 0) throw bad();
  return stores;
}

/** Crée un nouveau panier à chaque appel : jamais rejoué tout seul. */
export async function prepareCart(client: Client | null, store: CarrefourStore, items: CartItem[], online = navigator.onLine): Promise<CarrefourCart> {
  const d = (await invokeAdmin(client, 'carrefour-cart', { action: 'cart', store, items }, online, TIMEOUT_MS)) as { cart?: unknown } | null;
  if (!isCart(d?.cart)) throw bad();
  return d.cart;
}
