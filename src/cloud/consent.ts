/**
 * Consentement explicite aux données de santé (RGPD art. 9.2.a), v1.8.
 * Logique pure : le RPC et le cache local sont injectés (tests/consent.test.ts).
 *
 * Contrat serveur : `my_privacy_consent()` renvoie la version acceptée ou null ;
 * `accept_privacy(version)` l'enregistre.
 */
export type ConsentRpc = {
  accepted(): Promise<string | null>;
  accept(version: string): Promise<void>;
};

export type ConsentCache = {
  read(userId: string): string | null;
  write(userId: string, version: string): void;
  clear(userId: string): void;
};

/**
 * `unknown` : vérification en cours ; `required` : à demander ; `ok` : consenti ;
 * `error` : vérification impossible (hors ligne, serveur indisponible ou pas à jour) : app ouverte en mode local,
 * sans synchronisation ni fonction en ligne, nouvel essai automatique (SPEC v1.8.1).
 */
export type ConsentState = 'unknown' | 'required' | 'ok' | 'error';

export type ConsentDecision = { state: 'ok' | 'required' } | { state: 'error'; message: string };

/** Délai avant le n-ième nouvel essai automatique (n >= 1) : 30 s, doublé à chaque échec, 10 min au plus. */
export function consentRetryDelayMs(failures: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, failures - 1), 600_000);
}

export function consentKey(userId: string): string {
  return `repeat-privacy-consent:${userId}`;
}

/** Cache dans localStorage ; stockage inaccessible : pas de cache, le serveur fait foi. */
export function storageConsentCache(storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = () => localStorage): ConsentCache {
  return {
    read(userId) {
      try {
        return storage().getItem(consentKey(userId));
      } catch {
        return null;
      }
    },
    write(userId, version) {
      try {
        storage().setItem(consentKey(userId), version);
      } catch {
        // Sans cache : le consentement sera relu sur le serveur au prochain démarrage.
      }
    },
    clear(userId) {
      try {
        storage().removeItem(consentKey(userId));
      } catch {
        // Stockage inaccessible : rien à effacer.
      }
    },
  };
}

/** Décision possible sans réseau : le cache connaît déjà la version courante. */
export function cachedConsent(cache: ConsentCache, userId: string, version: string): boolean {
  return cache.read(userId) === version;
}

export async function resolveConsent(cache: ConsentCache, rpc: ConsentRpc, userId: string, version: string): Promise<ConsentDecision> {
  if (cachedConsent(cache, userId, version)) return { state: 'ok' };
  let accepted: string | null;
  try {
    accepted = await rpc.accepted();
  } catch (e) {
    return { state: 'error', message: e instanceof Error ? e.message : String(e) };
  }
  if (accepted === version) {
    cache.write(userId, version);
    return { state: 'ok' };
  }
  return { state: 'required' };
}

/** Enregistre le consentement sur le serveur, puis dans le cache (jamais avant : le serveur fait foi). */
export async function acceptConsent(cache: ConsentCache, rpc: ConsentRpc, userId: string, version: string): Promise<void> {
  await rpc.accept(version);
  cache.write(userId, version);
}
