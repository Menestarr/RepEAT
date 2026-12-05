import { describe, expect, it } from 'vitest';
import { authMessage } from '../src/cloud/authMessage';

const err = (status: number, message: string, code?: string) => ({ name: 'AuthRetryableFetchError', status, message, code });

describe('messages d\'erreur de connexion', () => {
  it('statut 0 : serveur injoignable', () => {
    expect(authMessage(err(0, 'Failed to fetch'))).toBe('Serveur injoignable. Vérifiez la connexion.');
  });
  it('500 à l\'envoi de l\'e-mail : problème SMTP, pas de réseau', () => {
    const m = authMessage(err(500, 'Error sending magic link email', 'unexpected_failure'));
    expect(m).toContain("n'a pas pu envoyer l'e-mail");
    expect(m).toContain('HTTP 500');
    expect(m).not.toContain('injoignable');
  });
  it('autre 5xx : erreur du serveur avec statut', () => {
    expect(authMessage(err(503, 'Service Unavailable'))).toBe('Erreur du serveur (HTTP 503 : Service Unavailable). Réessayez plus tard.');
  });
  it('codes connus prioritaires', () => {
    expect(authMessage({ name: 'AuthApiError', status: 429, message: 'x', code: 'over_email_send_rate_limit' })).toContain('Trop de demandes');
    expect(authMessage({ name: 'AuthApiError', status: 403, message: 'x', code: 'otp_expired' })).toContain('expiré');
  });
  it('4xx inconnu : message brut', () => {
    expect(authMessage({ name: 'AuthApiError', status: 400, message: 'Bad thing' })).toBe('Échec de la connexion : Bad thing');
  });
});
