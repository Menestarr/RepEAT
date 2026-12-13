/**
 * Administration de la liste des comptes autorisés à importer depuis un lien (SPEC v1.21). Module pur, sans API Deno :
 * partagé par l'Edge Function `reel-admin`, le client et les tests.
 */

export const MAX_EMAIL = 254;
export const MAX_NOTE = 200;

export type AdminAction = 'status' | 'list' | 'grant' | 'revoke';
export const ADMIN_ACTIONS: readonly AdminAction[] = ['status', 'list', 'grant', 'revoke'];

export type AdminEntry = { email: string; note: string; added_at: string };
export type GrantOutcome = 'added' | 'exists' | 'unknown';
export type AdminErrorBody = { error: string; message: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Adresse saisie, en minuscules ; null si elle n'a pas la forme d'une adresse. */
export function normalizeEmail(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const e = v.trim().toLowerCase();
  return e.length <= MAX_EMAIL && EMAIL.test(e) ? e : null;
}

/** Secret ADMIN_EMAILS : adresses séparées par des virgules, points-virgules ou espaces ; entrées invalides ignorées. */
export function parseAdminEmails(raw: string): Set<string> {
  return new Set(
    raw
      .split(/[\s,;]+/)
      .map(normalizeEmail)
      .filter((e): e is string => e !== null),
  );
}

/** Repère libre : sans caractère de contrôle, espaces repliés ; null si trop long ou d'un autre type. */
export function cleanNote(v: unknown): string | null {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return s.length <= MAX_NOTE ? s : null;
}

export function isAdminEntry(v: unknown): v is AdminEntry {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o.email === 'string' && typeof o.note === 'string' && typeof o.added_at === 'string';
}

export function isGrantOutcome(v: unknown): v is GrantOutcome {
  return v === 'added' || v === 'exists' || v === 'unknown';
}
