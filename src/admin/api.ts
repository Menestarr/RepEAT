/** Appels à l'Edge Function `reel-admin` : statut d'administrateur, comptes autorisés (SPEC v1.21), produits (v1.26). */
import { FunctionsFetchError, FunctionsHttpError, type SupabaseClient } from '@supabase/supabase-js';
import {
  adminProduct,
  isAdminEntry,
  isGrantOutcome,
  type AdminAction,
  type AdminEntry,
  type AdminErrorBody,
  type AdminProduct,
  type GrantOutcome,
  type ProductDecision,
} from '../../supabase/functions/reel-admin/admin';

export class AdminError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

const MESSAGES = {
  offline: 'Hors ligne : l’administration demande une connexion.',
  auth: 'Session expirée, reconnectez-vous dans Réglages.',
  network: 'Serveur injoignable, vérifiez la connexion.',
  server: 'Action impossible pour le moment, réessayez plus tard.',
} as const;

export type Client = Pick<SupabaseClient, 'functions'>;

/** Appel d'une Edge Function réservée aux administrateurs ; toute erreur devient une AdminError affichable. */
export async function invokeAdmin(client: Client | null, name: string, body: Record<string, unknown>, online: boolean, timeout = 30_000): Promise<unknown> {
  if (!online) throw new AdminError(MESSAGES.offline, 'offline');
  if (!client) throw new AdminError(MESSAGES.auth, 'auth');
  const { data, error } = await client.functions.invoke<unknown>(name, { body, timeout });
  if (error instanceof FunctionsHttpError) {
    const res = error.context as Response;
    if (res.status === 401) throw new AdminError(MESSAGES.auth, 'auth');
    try {
      const b = (await res.json()) as Partial<AdminErrorBody>;
      if (typeof b.message === 'string' && b.message) throw new AdminError(b.message, typeof b.error === 'string' ? b.error : 'server');
    } catch (e) {
      if (e instanceof AdminError) throw e;
    }
    // Fonction absente (pas encore déployée) : 404 sans corps lisible.
    throw new AdminError(MESSAGES.server, res.status === 404 ? 'missing' : 'server');
  }
  if (error instanceof FunctionsFetchError) throw new AdminError(MESSAGES.network, 'network');
  if (error) throw new AdminError(MESSAGES.server, 'server');
  return data;
}

const invoke = (client: Client | null, action: AdminAction, body: Record<string, unknown>, online: boolean) =>
  invokeAdmin(client, 'reel-admin', { action, ...body }, online);

const bad = () => new AdminError(MESSAGES.server, 'server');

/** Le compte connecté est-il administrateur ? null : inconnu (réseau, hors ligne), garder la réponse précédente. */
export async function askAdmin(client: Client | null, online = navigator.onLine): Promise<boolean | null> {
  try {
    const d = (await invoke(client, 'status', {}, online)) as { admin?: unknown } | null;
    return d?.admin === true;
  } catch (e) {
    // Fonction absente (pas encore déployée) : non. Réseau, session, erreur passagère : inconnu.
    if (e instanceof AdminError && e.code === 'missing') return false;
    return null;
  }
}

export async function listAllowed(client: Client | null, online = navigator.onLine): Promise<AdminEntry[]> {
  const d = (await invoke(client, 'list', {}, online)) as { entries?: unknown } | null;
  if (!Array.isArray(d?.entries) || !d.entries.every(isAdminEntry)) throw bad();
  return d.entries;
}

export async function grantAccess(client: Client | null, email: string, note: string, online = navigator.onLine): Promise<GrantOutcome> {
  const d = (await invoke(client, 'grant', { email, note }, online)) as { outcome?: unknown } | null;
  if (!isGrantOutcome(d?.outcome)) throw bad();
  return d.outcome;
}

export async function revokeAccess(client: Client | null, email: string, online = navigator.onLine): Promise<boolean> {
  const d = (await invoke(client, 'revoke', { email }, online)) as { removed?: unknown } | null;
  if (typeof d?.removed !== 'boolean') throw bad();
  return d.removed;
}

/** Produits à trancher, ou celui d'un code-barres (liste vide s'il est inconnu). */
export async function listProducts(client: Client | null, barcode?: string, online = navigator.onLine): Promise<AdminProduct[]> {
  const d = (await invoke(client, 'products', barcode ? { barcode } : {}, online)) as { products?: unknown } | null;
  if (!Array.isArray(d?.products)) throw bad();
  return d.products.map(adminProduct).filter((p) => p !== null);
}

export async function decideProduct(client: Client | null, decision: ProductDecision, online = navigator.onLine): Promise<void> {
  await invoke(client, 'product_decide', decision, online);
}

export async function unlockProduct(client: Client | null, barcode: string, online = navigator.onLine): Promise<void> {
  await invoke(client, 'product_unlock', { barcode }, online);
}
