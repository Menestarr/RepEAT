import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { cloudConfig } from './config';

let client: SupabaseClient | null | undefined;

/** Client Supabase unique ; null si l'app est construite sans compte en ligne. */
export function supabase(): SupabaseClient | null {
  if (client !== undefined) return client;
  client = cloudConfig
    ? createClient(cloudConfig.url, cloudConfig.publishableKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: 'pkce' },
      })
    : null;
  return client;
}

/** Client Supabase, pour les actions qui n'existent qu'avec un compte en ligne configuré. */
export function requireSupabase(): SupabaseClient {
  const c = supabase();
  if (!c) throw new Error('Compte en ligne non configuré.');
  return c;
}
