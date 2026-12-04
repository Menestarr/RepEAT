/**
 * État du compte partagé par l'UI. Alimenté par la couche de synchronisation (src/cloud/account.ts).
 * `isSignedIn()` conditionne les fonctions en ligne (scan de code-barres, section Compte).
 */
export const account = $state<{ email: string | null; userId: string | null }>({ email: null, userId: null });

export function isSignedIn(): boolean {
  return account.userId !== null;
}

/** État de la synchronisation affiché dans Réglages (SPEC v1.5 §3.2). */
export const syncView = $state({
  running: false,
  pending: 0,
  lastSuccessAt: null as string | null,
  /** Erreur lisible, affichée seulement quand elle persiste (§3.7). */
  error: null as string | null,
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  /** Données d'un autre compte sur l'appareil : synchronisation bloquée jusqu'au choix (§3.8). */
  mismatch: false,
  /** Entités gardées sur l'appareil mais impossibles à envoyer. */
  rejected: 0,
  /** Lignes du compte ignorées à la dernière récupération (invalides). */
  invalid: 0,
});
