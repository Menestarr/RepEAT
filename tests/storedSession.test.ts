import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { authStorageKey, parseStoredUser, readStoredUser } from '../src/cloud/storedSession';

const URL = 'https://abcdefghij.supabase.co';
const USER = { id: '00000000-0000-4000-8000-00000000000a', email: 'a@example.com', created_at: '2026-11-14T10:00:00Z' };

describe('session enregistrée (lecture hors ligne)', () => {
  it('même clé que supabase-js : la changer déconnecterait tout le monde', () => {
    const memory = new Map<string, string>();
    const storage = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) };
    const client = createClient(URL, 'sb_publishable_test', { auth: { storage, autoRefreshToken: false } });
    expect((client.auth as unknown as { storageKey: string }).storageKey).toBe(authStorageKey(URL));
    expect(authStorageKey(URL)).toBe('sb-abcdefghij-auth-token');
  });

  it('format écrit par supabase-js relu', async () => {
    const memory = new Map<string, string>();
    const storage = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) };
    const client = createClient(URL, 'sb_publishable_test', { auth: { storage, autoRefreshToken: false } });
    const session = { access_token: 'a', refresh_token: 'r', expires_in: 3600, expires_at: 1, token_type: 'bearer', user: { ...USER, aud: 'authenticated', app_metadata: {}, user_metadata: {} } };
    // Méthode interne : la seule façon d'écrire une session sans serveur.
    await (client.auth as unknown as { _saveSession(s: unknown): Promise<void> })._saveSession(session);
    expect(readStoredUser(URL, storage)).toEqual({ id: USER.id, email: USER.email, createdAt: USER.created_at });
  });

  it("jeton d'accès expiré : l'utilisateur reste connu tant que la session est enregistrée", () => {
    const raw = JSON.stringify({ access_token: 'x', refresh_token: 'r', expires_at: 1, user: USER });
    expect(parseStoredUser(raw)).toEqual({ id: USER.id, email: USER.email, createdAt: USER.created_at });
  });

  it('absente, illisible ou sans jeton de renouvellement : pas de session', () => {
    expect(parseStoredUser(null)).toBeNull();
    expect(parseStoredUser('{')).toBeNull();
    expect(parseStoredUser(JSON.stringify({ user: USER }))).toBeNull();
    expect(parseStoredUser(JSON.stringify({ refresh_token: 'r', user: { email: 'a@example.com' } }))).toBeNull();
  });

  it('stockage inaccessible : pas de session, pas d’exception', () => {
    const storage = {
      getItem: () => {
        throw new DOMException('refusé', 'SecurityError');
      },
    };
    expect(readStoredUser(URL, storage)).toBeNull();
  });
});
