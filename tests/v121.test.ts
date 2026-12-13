/** v1.21 : administration de la liste des comptes autorisés à importer depuis un lien (SPEC-v1.21.md §6). */
import { FunctionsFetchError, FunctionsHttpError, type SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { cleanNote, isAdminEntry, MAX_NOTE, normalizeEmail, parseAdminEmails } from '../supabase/functions/reel-admin/admin';
import { AdminError, askAdmin, grantAccess, listAllowed, revokeAccess } from '../src/admin/api';

const client = (result: { data: unknown; error: unknown }, seen: unknown[] = []) =>
  ({
    functions: {
      invoke: async (name: string, opts: unknown) => {
        seen.push({ name, opts });
        return result;
      },
    },
  }) as unknown as SupabaseClient;
const http = (status: number, body?: unknown) =>
  new FunctionsHttpError(new Response(body === undefined ? 'not found' : JSON.stringify(body), { status }));

describe('adresses et notes', () => {
  it('adresse : minuscules, espaces retirés, forme vérifiée', () => {
    expect(normalizeEmail('  Lea@Example.FR ')).toBe('lea@example.fr');
    for (const bad of ['lea', 'lea@', '@example.fr', 'lea@example', 'l ea@example.fr', '', 3, null, `${'a'.repeat(250)}@b.fr`]) {
      expect(normalizeEmail(bad), String(bad)).toBeNull();
    }
  });

  it('secret ADMIN_EMAILS : séparateurs variés, entrées invalides ignorées', () => {
    expect([...parseAdminEmails(' A@x.fr, b@y.fr;c@z.fr\nnope ,, ')]).toEqual(['a@x.fr', 'b@y.fr', 'c@z.fr']);
    expect(parseAdminEmails('').size).toBe(0);
  });

  it('note : contrôle retiré, espaces repliés, longueur bornée', () => {
    expect(cleanNote(undefined)).toBe('');
    expect(cleanNote(null)).toBe('');
    expect(cleanNote('  Léa\u0007\n  amie ')).toBe('Léa amie');
    expect(cleanNote('x'.repeat(MAX_NOTE))).toHaveLength(MAX_NOTE);
    expect(cleanNote('x'.repeat(MAX_NOTE + 1))).toBeNull();
    expect(cleanNote(42)).toBeNull();
  });

  it('entrée de liste', () => {
    expect(isAdminEntry({ email: 'a@b.fr', note: '', added_at: '2026-12-13T10:00:00Z' })).toBe(true);
    expect(isAdminEntry({ email: 'a@b.fr', note: null, added_at: '2026-12-13T10:00:00Z' })).toBe(false);
  });
});

describe('appels à reel-admin', () => {
  it('statut : oui, non, fonction absente, réseau, hors ligne', async () => {
    const seen: unknown[] = [];
    expect(await askAdmin(client({ data: { admin: true }, error: null }, seen), true)).toBe(true);
    expect(seen[0]).toMatchObject({ name: 'reel-admin', opts: { body: { action: 'status' } } });
    expect(await askAdmin(client({ data: { admin: false }, error: null }), true)).toBe(false);
    expect(await askAdmin(client({ data: null, error: http(404) }), true)).toBe(false);
    expect(await askAdmin(client({ data: null, error: http(500, { error: 'server', message: 'Erreur' }) }), true)).toBeNull();
    expect(await askAdmin(client({ data: null, error: new FunctionsFetchError(new TypeError('Failed to fetch')) }), true)).toBeNull();
    expect(await askAdmin(client({ data: { admin: true }, error: null }), false)).toBeNull();
  });

  it('liste, ajout, retrait : réponses vérifiées', async () => {
    const entry = { email: 'lea@example.fr', note: 'Léa', added_at: '2026-12-13T10:00:00Z' };
    expect(await listAllowed(client({ data: { entries: [entry] }, error: null }), true)).toEqual([entry]);
    await expect(listAllowed(client({ data: { entries: [{ email: 1 }] }, error: null }), true)).rejects.toBeInstanceOf(AdminError);
    const seen: unknown[] = [];
    expect(await grantAccess(client({ data: { outcome: 'added' }, error: null }, seen), 'lea@example.fr', 'Léa', true)).toBe('added');
    expect(seen[0]).toMatchObject({ opts: { body: { action: 'grant', email: 'lea@example.fr', note: 'Léa' } } });
    await expect(grantAccess(client({ data: { outcome: 'bizarre' }, error: null }), 'a@b.fr', '', true)).rejects.toBeInstanceOf(AdminError);
    expect(await revokeAccess(client({ data: { removed: false }, error: null }), 'a@b.fr', true)).toBe(false);
  });

  it('erreurs : message du serveur, session, hors ligne', async () => {
    const unknown = { error: 'unknown', message: 'Aucun compte avec cette adresse : la personne doit d’abord se connecter une fois à l’app.' };
    await expect(grantAccess(client({ data: null, error: http(404, unknown) }), 'x@y.fr', '', true)).rejects.toMatchObject({ code: 'unknown', message: unknown.message });
    await expect(listAllowed(client({ data: null, error: http(403, { error: 'not_admin', message: 'Réservé aux administrateurs.' }) }), true)).rejects.toMatchObject({ code: 'not_admin' });
    await expect(listAllowed(client({ data: null, error: http(401, {}) }), true)).rejects.toMatchObject({ code: 'auth' });
    await expect(listAllowed(client({ data: null, error: null }), false)).rejects.toMatchObject({ code: 'offline' });
    await expect(listAllowed(null, true)).rejects.toMatchObject({ code: 'auth' });
  });
});
