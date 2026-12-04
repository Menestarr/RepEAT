/**
 * Configuration du compte en ligne (SPEC v1.5 §3.1), fixée à la construction.
 * Absente : les fonctions en ligne sont masquées, l'app fonctionne comme en v1.4.
 */
export type CloudConfig = { url: string; publishableKey: string };

export function readCloudConfig(env: Record<string, string | undefined>): CloudConfig | null {
  const url = env.VITE_SUPABASE_URL?.trim();
  const publishableKey = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !publishableKey) return null;
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(url.replace(/\/$/, ''))) {
    throw new Error(`VITE_SUPABASE_URL invalide : ${url}`);
  }
  return { url: url.replace(/\/$/, ''), publishableKey };
}

export const cloudConfig: CloudConfig | null = readCloudConfig(import.meta.env as Record<string, string | undefined>);

export const cloudEnabled = cloudConfig !== null;
