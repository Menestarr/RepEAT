/**
 * Codes d'invitation au foyer (SPEC v1.6 §2.3) : 10 caractères Crockford base 32 (sans I, L, O, U).
 * Même normalisation que le serveur (normalize_invite_code) : casse, espaces et tirets ignorés,
 * O lu 0, I et L lus 1.
 */
export const INVITE_CODE_LENGTH = 10;

export function normalizeInviteCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/[^0-9A-Z]/g, '');
}

export function isCompleteInviteCode(input: string): boolean {
  return /^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{10}$/.test(normalizeInviteCode(input));
}

/** XXXXX-XXXXX, plus lisible à dicter et à recopier. */
export function formatInviteCode(code: string): string {
  const c = normalizeInviteCode(code);
  return c.length === INVITE_CODE_LENGTH ? `${c.slice(0, 5)}-${c.slice(5)}` : c;
}

export function inviteShareText(code: string): string {
  return `Code d'invitation RepEAT : ${formatInviteCode(code)}, valable 24 h`;
}
