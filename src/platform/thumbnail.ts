/**
 * Vignette d'une image (SPEC v1.25 §2), dans le navigateur : décodage (orientation EXIF appliquée), réduction,
 * encodage WebP (JPEG si le navigateur ne sait pas encoder le WebP) sous MAX_IMAGE_BYTES.
 */
import { encodeWithinBudget, fitSize, fromBase64, toBase64, type Encoded } from '../domain/image';
import type { ImageInput, ImageSource, ImageType } from '../domain/types';

export class ThumbnailError extends Error {}

function toBlob(canvas: HTMLCanvasElement, type: ImageType, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

async function encodeBitmap(bitmap: ImageBitmap, maxSide: number, quality: number): Promise<Encoded> {
  const { width, height } = fitSize(bitmap.width, bitmap.height, maxSide);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new ThumbnailError('Image illisible.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  // Un navigateur qui ne sait pas encoder le WebP renvoie du PNG : JPEG à la place.
  let blob = await toBlob(canvas, 'image/webp', quality);
  if (blob?.type !== 'image/webp') blob = await toBlob(canvas, 'image/jpeg', quality);
  if (!blob || blob.type !== 'image/jpeg' && blob.type !== 'image/webp') throw new ThumbnailError('Image illisible.');
  return { type: blob.type, bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
}

/** Vignette d'un fichier ou d'une image en base64 (images de la vidéo, couverture). */
export async function makeThumbnail(input: Blob | { type: string; data: string }, source: ImageSource): Promise<ImageInput> {
  const blob = input instanceof Blob ? input : new Blob([fromBase64(input.data)], { type: input.type });
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    throw new ThumbnailError('Format d’image non pris en charge.');
  }
  try {
    const out = await encodeWithinBudget((side, q) => encodeBitmap(bitmap, side, q));
    if (!out) throw new ThumbnailError('Image trop détaillée pour être enregistrée.');
    return { type: out.type, data: toBase64(out.bytes), width: out.width, height: out.height, source };
  } finally {
    bitmap.close();
  }
}
