import { SERVER_OUTDATED_MESSAGE } from './remote';

/**
 * Messages des refus du serveur pour le foyer et le profil, par SQLSTATE
 * (codes définis dans supabase/migrations/20261206000000_households.sql ; RPE14, espace plein, dans 20261208000000_hardening.sql ;
 * RPE15 à RPE17 dans 20261210000000_sharing_reminders.sql).
 */
const MESSAGES: Record<string, string> = {
  RPE02: 'Vous faites déjà partie d’un foyer. Quittez-le avant d’en rejoindre ou d’en créer un autre.',
  RPE03: 'Vous ne faites plus partie de ce foyer.',
  RPE04: 'Seul le propriétaire du foyer peut faire cela.',
  RPE06: 'Ce foyer est complet (8 membres au plus).',
  RPE07: 'Trop de tentatives. Réessayez dans une heure.',
  RPE08: 'Trop d’invitations en cours (5 au plus). Attendez qu’elles soient utilisées ou expirent (24 h).',
  RPE10: 'Ce membre ne peut pas être retiré.',
  RPE11: 'Nom invalide : de 1 à 40 caractères.',
  RPE14: 'Espace du compte plein : supprimez des données ou contactez l’administrateur.',
  // Migration 6 (SPEC v1.11).
  RPE15: 'Période invalide : 31 jours au plus.',
  RPE16: 'Abonnement aux notifications refusé par le serveur.',
  RPE17: 'Trop d’appareils abonnés au rappel (10 au plus). Désactivez-le sur un ancien appareil.',
  // Fonction absente : migration du serveur pas encore appliquée.
  PGRST202: SERVER_OUTDATED_MESSAGE,
  // Contrainte de la table profiles (écriture directe).
  '23514': 'Nom invalide : de 1 à 40 caractères.',
};

export const INVALID_INVITE_MESSAGE = 'Code inconnu, expiré ou déjà utilisé.';

export type RpcFailure = { error: { code?: string; message: string }; status: number };

/** postgrest-js renvoie status 0 sur échec réseau. */
export function householdMessage({ error, status }: RpcFailure): string {
  const known = error.code ? MESSAGES[error.code] : undefined;
  if (known) return known;
  if (status === 0 || status >= 500) return 'Serveur injoignable. Vérifiez la connexion.';
  if (status === 429) return 'Trop de demandes. Réessayez dans quelques minutes.';
  if (status === 401 || error.code === 'PGRST301' || error.code === 'PGRST303') return 'Session expirée, reconnectez-vous.';
  return `Refus du serveur : ${error.message}`;
}
