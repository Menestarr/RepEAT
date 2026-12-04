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
