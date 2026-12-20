/**
 * Image du plat d'une recette (SPEC v1.25 §2) : vignette bornée, stockée en base64 dans une entité synchronisée.
 * Bornes choisies pour tenir loin des limites du serveur (64 Kio par entité, 20 Mio par propriétaire).
 */
import { IMAGE_TYPES, type ImageInput, type ImageType } from './types';

/** Plus grand côté de la vignette, en pixels : net en 56 px affichés sur un écran ×3, et sur l'écran Recette. */
export const MAX_IMAGE_SIDE = 320;
/** Poids maximal de la vignette encodée, en octets. */
export const MAX_IMAGE_BYTES = 24_000;
/** Longueur base64 correspondante. */
export const MAX_IMAGE_BASE64 = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function isImageData(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_IMAGE_BASE64 && value.length % 4 === 0 && BASE64.test(value);
}

export function isImageSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_IMAGE_SIDE;
}

export function isImageType(value: unknown): value is ImageType {
  return (IMAGE_TYPES as readonly unknown[]).includes(value);
}

/** Adresse `data:` affichable ; null si l'image est invalide (jamais d'autre type que ceux autorisés). */
export function imageSrc(img: Pick<ImageInput, 'type' | 'data'> | null | undefined): string | null {
  if (!img || !isImageType(img.type) || !isImageData(img.data)) return null;
  return `data:${img.type};base64,${img.data}`;
}

/** Dimensions réduites pour que le plus grand côté fasse au plus `max`, proportions gardées, au moins 1 px. */
export function fitSize(width: number, height: number, max = MAX_IMAGE_SIDE): { width: number; height: number } {
  const k = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

export type Encoded = { type: ImageType; bytes: Uint8Array; width: number; height: number };
/** Encodeur : vignette dont le plus grand côté fait au plus `maxSide`, à la qualité donnée (0 à 1). */
export type Encoder = (maxSide: number, quality: number) => Promise<Encoded>;

const QUALITIES = [0.82, 0.7, 0.6, 0.5] as const;
/** Côtés essayés quand la qualité minimale ne suffit pas. */
const SIDES = [MAX_IMAGE_SIDE, 256, 200, 160] as const;

/**
 * Premier encodage sous MAX_IMAGE_BYTES : qualité décroissante, puis côté décroissant. null si même le plus petit
 * dépasse (image très bruitée) : pas d'image plutôt qu'une entité refusée par le serveur.
 */
export async function encodeWithinBudget(encode: Encoder): Promise<Encoded | null> {
  for (const side of SIDES) {
    for (const q of QUALITIES) {
      const out = await encode(side, q);
      if (out.bytes.byteLength <= MAX_IMAGE_BYTES) return out;
    }
  }
  return null;
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(data: string): Uint8Array<ArrayBuffer> {
  const bin = atob(data);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
