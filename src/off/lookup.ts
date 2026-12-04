/**
 * Recherche d'un produit par code-barres via l'Edge Function `off-product` (SPEC v1.5 §4.1).
 * Les erreurs sont traduites en messages lisibles.
 */
import { FunctionsFetchError, FunctionsHttpError, type SupabaseClient } from '@supabase/supabase-js';
import type { OffErrorBody, OffLookup } from './product';

/** Au-delà du délai de la fonction (8 s vers OFF) : marge pour le démarrage à froid. */
const CLIENT_TIMEOUT_MS = 15_000;

export class OffLookupError extends Error {}

const MESSAGES = {
  offline: 'Hors ligne : la recherche par code-barres demande une connexion.',
  auth: 'Session expirée, reconnectez-vous dans Réglages.',
  rate: 'Trop de recherches : réessayez dans une heure.',
  timeout: 'Open Food Facts ne répond pas, réessayez plus tard.',
  network: 'Serveur injoignable, vérifiez la connexion.',
  server: 'Recherche impossible pour le moment, réessayez plus tard.',
} as const;

async function httpMessage(res: Response): Promise<string> {
  if (res.status === 401) return MESSAGES.auth;
  if (res.status === 429) return MESSAGES.rate;
  if (res.status === 504) return MESSAGES.timeout;
  try {
    const body = (await res.json()) as Partial<OffErrorBody>;
    if (typeof body.message === 'string' && body.message) return body.message;
  } catch {
    // corps absent ou non JSON : message générique
  }
  return MESSAGES.server;
}

function isLookup(v: unknown): v is OffLookup {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as { found?: unknown; product?: unknown; barcode?: unknown };
  return o.found === true ? typeof o.product === 'object' && o.product !== null : o.found === false && typeof o.barcode === 'string';
}

/** Chargé à la demande (import dynamique), comme le client : supabase-js ne pèse pas sur le démarrage. */
export async function lookupBarcode(barcode: string, client: SupabaseClient | null, online = navigator.onLine): Promise<OffLookup> {
  if (!online) throw new OffLookupError(MESSAGES.offline);
  if (!client) throw new OffLookupError(MESSAGES.auth);
  const { data, error } = await client.functions.invoke<unknown>('off-product', { body: { barcode }, timeout: CLIENT_TIMEOUT_MS });
  if (error instanceof FunctionsHttpError) throw new OffLookupError(await httpMessage(error.context as Response));
  if (error instanceof FunctionsFetchError) {
    const cause = error.context as { name?: string } | undefined;
    throw new OffLookupError(cause?.name === 'AbortError' || cause?.name === 'TimeoutError' ? MESSAGES.timeout : MESSAGES.network);
  }
  if (error || !isLookup(data)) throw new OffLookupError(MESSAGES.server);
  return data;
}
