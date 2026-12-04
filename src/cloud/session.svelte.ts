/**
 * État du compte partagé par l'UI. Alimenté par la couche de synchronisation (src/cloud/).
 * `signedIn` conditionne les fonctions en ligne (scan de code-barres, section Compte).
 */
export const account = $state<{ email: string | null; userId: string | null }>({ email: null, userId: null });

export function isSignedIn(): boolean {
  return account.userId !== null;
}
