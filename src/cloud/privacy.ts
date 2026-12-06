/**
 * Politique de confidentialité (v1.8) : version à consentir et responsable du traitement.
 * Changer PRIVACY_VERSION redemande le consentement à tous les comptes.
 * 2026-12-09 (v1.9) : suivi du cycle menstruel, consentement distinct.
 * 2026-12-10 (v1.11) : journées partagées dans le foyer (consentement distinct), rappel de validation (web push).
 */
export const PRIVACY_VERSION = '2026-12-10';

export const PRIVACY_UNSET = 'Non renseigné (version de développement)';

export type PrivacyController = { name: string; contact: string };

/** Responsable du traitement et contact, fixés à la construction (VITE_PRIVACY_*). */
export function readPrivacyController(env: Record<string, string | undefined>): PrivacyController {
  return {
    name: env.VITE_PRIVACY_CONTROLLER?.trim() || PRIVACY_UNSET,
    contact: env.VITE_PRIVACY_CONTACT?.trim() || PRIVACY_UNSET,
  };
}

export const privacyController: PrivacyController = readPrivacyController(import.meta.env as Record<string, string | undefined>);
