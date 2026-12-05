import type { AuthError } from '@supabase/supabase-js';

/**
 * Message lisible pour une erreur d'authentification Supabase.
 * supabase-js range toute réponse 5xx avec les échecs réseau (AuthRetryableFetchError) :
 * seul le statut 0 signifie que le serveur n'a pas été joint. Un 5xx vient du serveur
 * (souvent l'envoi SMTP de l'e-mail) : on le dit, avec le statut, au lieu de « injoignable ».
 */
export function authMessage(e: Pick<AuthError, 'name' | 'status' | 'message'> & { code?: AuthError['code'] }): string {
  switch (e.code) {
    case 'otp_expired':
      return 'Code incorrect ou expiré. Demandez un nouveau code.';
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
      return 'Trop de demandes. Réessayez dans quelques minutes.';
    case 'email_address_invalid':
    case 'validation_failed':
      return 'Adresse e-mail invalide.';
    // À vérifier : code supposé de Supabase Auth pour un jeton Turnstile refusé, expiré ou déjà utilisé.
    case 'captcha_failed':
      return 'Vérification anti-robots refusée ou expirée. Réessayez.';
    case 'signup_disabled':
    case 'email_address_not_authorized':
      return "Cette adresse n'est pas autorisée à créer un compte.";
  }
  const status = e.status ?? 0;
  if (status === 0) return 'Serveur injoignable. Vérifiez la connexion.';
  if (status >= 500) {
    if (/sending .*email|smtp|mail/i.test(e.message)) {
      return `Le serveur n'a pas pu envoyer l'e-mail (HTTP ${status} : ${e.message}). Vérifiez la configuration SMTP du projet.`;
    }
    return `Erreur du serveur (HTTP ${status} : ${e.message}). Réessayez plus tard.`;
  }
  return `Échec de la connexion : ${e.message}`;
}
