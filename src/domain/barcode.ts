/**
 * Codes-barres EAN/UPC (SPEC v1.5 §4) : clé de contrôle et forme canonique.
 * Forme canonique : EAN-8 tel quel, UPC-A et UPC-E sur 13 chiffres (préfixe 0),
 * comme les codes d'Open Food Facts. Un même produit a ainsi un seul code local.
 */

export type ScannedFormat = 'ean_13' | 'ean_8' | 'upc_a' | 'upc_e';

/** Clé de contrôle GS1 (modulo 10, poids 3 et 1 depuis la droite) des chiffres hors clé. */
export function gtinCheckDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const digit = body.charCodeAt(body.length - 1 - i) - 48;
    sum += i % 2 === 0 ? digit * 3 : digit;
  }
  return (10 - (sum % 10)) % 10;
}

/** GTIN-8, 12, 13 ou 14 dont la clé de contrôle est juste. */
export function isValidGtin(code: string): boolean {
  if (!/^(\d{8}|\d{12,14})$/.test(code)) return false;
  return gtinCheckDigit(code.slice(0, -1)) === Number(code.at(-1));
}

/** UPC-E (8 chiffres, système 0 ou 1) développé en UPC-A (12 chiffres), ou null. */
export function expandUpcE(code: string): string | null {
  if (!/^[01]\d{7}$/.test(code)) return null;
  const [ns, d1, d2, d3, d4, d5, d6, check] = code.split('');
  let body: string;
  if (d6 === '0' || d6 === '1' || d6 === '2') body = `${d1}${d2}${d6}0000${d3}${d4}${d5}`;
  else if (d6 === '3') body = `${d1}${d2}${d3}00000${d4}${d5}`;
  else if (d6 === '4') body = `${d1}${d2}${d3}${d4}00000${d5}`;
  else body = `${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  const upcA = `${ns}${body}${check}`;
  return isValidGtin(upcA) ? upcA : null;
}

/**
 * Forme canonique d'un code lu ou saisi, ou null si la clé est fausse.
 * Sans format connu (saisie manuelle), 8 chiffres valent EAN-8, sinon UPC-E.
 */
export function canonicalBarcode(raw: string, format?: ScannedFormat): string | null {
  const code = raw.replace(/[\s-]/g, '');
  if (!/^\d+$/.test(code)) return null;
  if (code.length === 8) {
    const asEan8 = format !== 'upc_e' && isValidGtin(code) ? code : null;
    if (asEan8) return asEan8;
    if (format === 'ean_8') return null;
    const upcA = expandUpcE(code);
    return upcA ? `0${upcA}` : null;
  }
  if (!isValidGtin(code)) return null;
  if (code.length === 12) return `0${code}`;
  // GTIN-14 d'unité consommateur (indicateur 0) : même produit que l'EAN-13.
  if (code.length === 14 && code.startsWith('0')) return code.slice(1);
  return code;
}
