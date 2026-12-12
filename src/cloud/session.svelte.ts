import type { ConsentState } from './consent';
import type { Household } from './remote';

/**
 * État du compte partagé par l'UI. Alimenté par la couche de synchronisation (src/cloud/account.ts).
 * `isSignedIn()` conditionne les fonctions en ligne (scan de code-barres, section Compte).
 */
export const account = $state<{
  email: string | null;
  userId: string | null;
  /** Date de création du compte (ISO). */
  createdAt: string | null;
  /** Foyer lu à la dernière synchronisation ou action ; undefined : pas encore connu. */
  household: Household | null | undefined;
  /** Session enregistrée lue au démarrage : l'app sait quel écran afficher (SPEC v1.7 §1). */
  ready: boolean;
  /** Consentement à la politique de confidentialité (v1.8) : l'app et la synchronisation attendent `ok`. */
  consent: ConsentState;
  /** Détail technique quand `consent` vaut `error`. */
  consentError: string | null;
}>({ email: null, userId: null, createdAt: null, household: undefined, ready: false, consent: 'unknown', consentError: null });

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
  /** Le serveur refuse l'envoi tant que l'app n'est pas mise à jour (RPE18, v1.14 §9.2). */
  updateRequired: false,
});
