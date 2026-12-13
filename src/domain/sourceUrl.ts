/**
 * Lien de la préparation d'une recette (SPEC v1.17 §10) : page web ou reel d'où vient la recette. HTTPS seulement :
 * le lien est affiché comme lien cliquable, y compris chez les autres membres du foyer.
 */
export const MAX_SOURCE_URL = 500;

export function isSourceUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_SOURCE_URL || value !== value.trim()) return false;
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  return u.protocol === 'https:' && u.hostname !== '' && u.username === '' && u.password === '';
}

/** Saisie du formulaire : vide → null (pas de lien) ; lien invalide → undefined. */
export function parseSourceUrl(text: string): string | null | undefined {
  const t = text.trim();
  if (t === '') return null;
  return isSourceUrl(t) ? t : undefined;
}
