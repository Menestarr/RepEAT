/**
 * Session enregistrée par supabase-js, lue sans réseau (SPEC v1.7 §1.2).
 *
 * Hors ligne, supabase-js annonce « pas de session » dès que le jeton d'accès a expiré (1 h) : il ne peut pas
 * le renouveler, mais garde la session dans le stockage et réessaie plus tard. Il ne l'efface que si le serveur
 * la refuse (déconnexion, compte supprimé, jeton révoqué). Le stockage fait donc foi : session présente,
 * l'app reste ouverte ; absente, écran de connexion.
 */
export type StoredUser = { id: string; email: string | null; createdAt: string | null };

/** Clé par défaut de supabase-js 2 (`sb-<sous-domaine>-auth-token`), à garder identique : la changer déconnecterait tout le monde. */
export function authStorageKey(url: string): string {
  return `sb-${new URL(url).hostname.split('.')[0]}-auth-token`;
}

export function parseStoredUser(raw: string | null): StoredUser | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as { refresh_token?: unknown; user?: { id?: unknown; email?: unknown; created_at?: unknown } };
    // Sans jeton de renouvellement, la session ne peut pas revivre : comme absente.
    if (typeof s.refresh_token !== 'string' || !s.refresh_token) return null;
    const u = s.user;
    if (!u || typeof u.id !== 'string' || !u.id) return null;
    return {
      id: u.id,
      email: typeof u.email === 'string' ? u.email : null,
      createdAt: typeof u.created_at === 'string' ? u.created_at : null,
    };
  } catch {
    return null;
  }
}

export function readStoredUser(url: string, storage: Pick<Storage, 'getItem'> = localStorage): StoredUser | null {
  try {
    return parseStoredUser(storage.getItem(authStorageKey(url)));
  } catch {
    // Stockage inaccessible (navigation privée stricte) : pas de session connue.
    return null;
  }
}
