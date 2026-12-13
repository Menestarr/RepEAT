/**
 * Images extraites de la vidéo d'un reel, dans le navigateur (SPEC v1.17 §5.2) : le serveur ne peut pas décoder une
 * vidéo (pas de ffmpeg dans une Edge Function, 2 s de calcul par requête). Images réparties sur la durée, réduites,
 * en JPEG ; images noires ou presque identiques à la précédente écartées.
 */
import { MAX_FRAME_B64, MAX_FRAMES } from '../../supabase/functions/reel-recipe/reel';

/** Plus grand côté d'une image envoyée : lisible pour le texte à l'écran, léger à envoyer. */
export const FRAME_MAX_SIDE = 768;
/** Une image toutes les 2,5 s environ. */
const SECONDS_PER_FRAME = 2.5;
/** Vignette de comparaison : 64 × 64 niveaux de gris, découpée en blocs de 8 × 8. */
export const THUMB_SIDE = 64;
export const THUMB_BLOCK = 8;
/**
 * Écart (sur 255) sous lequel deux images sont jugées identiques. Mesuré sur le bloc qui change le plus, pas sur
 * l'image entière : un texte qui change à l'écran (« 200 g de pâtes », puis « 150 g de poulet ») ne touche que
 * quelques blocs, et la moyenne de l'image ne bouge presque pas.
 */
export const SAME_FRAME_DIFF = 4;
/** Écart type (sur 255) sous lequel une image est jugée unie (fondu au noir, écran blanc) : rien à lire. */
export const FLAT_FRAME_STDDEV = 1.5;
const EVENT_TIMEOUT_MS = 15_000;

/** Instants (s) des images : `n` points au milieu de `n` intervalles égaux, n selon la durée. */
export function frameTimes(duration: number, max = MAX_FRAMES): number[] {
  if (!Number.isFinite(duration) || duration <= 0) return [0];
  const n = Math.min(max, Math.max(1, Math.ceil(duration / SECONDS_PER_FRAME)));
  return Array.from({ length: n }, (_, i) => Math.round(((i + 0.5) * duration * 1000) / n) / 1000);
}

/**
 * Écart entre deux vignettes carrées de même taille : écart absolu moyen du bloc `block` × `block` qui diffère le
 * plus. Tailles différentes : Infinity (images jamais jugées identiques).
 */
export function thumbDiff(a: Uint8Array, b: Uint8Array, block = THUMB_BLOCK): number {
  const side = Math.round(Math.sqrt(a.length));
  if (a.length !== b.length || a.length === 0 || side * side !== a.length) return Infinity;
  const size = Math.min(block, side);
  let max = 0;
  for (let by = 0; by < side; by += size) {
    for (let bx = 0; bx < side; bx += size) {
      let sum = 0;
      let n = 0;
      for (let y = by; y < Math.min(by + size, side); y++) {
        for (let x = bx; x < Math.min(bx + size, side); x++) {
          sum += Math.abs(a[y * side + x]! - b[y * side + x]!);
          n++;
        }
      }
      max = Math.max(max, sum / n);
    }
  }
  return max;
}

export function thumbStdDev(a: Uint8Array): number {
  if (a.length === 0) return 0;
  const mean = a.reduce((s, v) => s + v, 0) / a.length;
  return Math.sqrt(a.reduce((s, v) => s + (v - mean) ** 2, 0) / a.length);
}

/** Taille réduite qui garde les proportions, plus grand côté ≤ max. */
export function fitSize(width: number, height: number, max = FRAME_MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function once(target: HTMLVideoElement, event: string, ms = EVENT_TIMEOUT_MS): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(new Error(`vidéo : ${event} trop long`)), ms);
    const ok = () => done();
    const ko = () => done(new Error('vidéo illisible'));
    function done(err?: Error) {
      clearTimeout(timer);
      target.removeEventListener(event, ok);
      target.removeEventListener('error', ko);
      if (err) reject(err);
      else resolve();
    }
    target.addEventListener(event, ok, { once: true });
    target.addEventListener('error', ko, { once: true });
  });
}

function grayThumb(ctx: CanvasRenderingContext2D, source: CanvasImageSource): Uint8Array {
  ctx.drawImage(source, 0, 0, THUMB_SIDE, THUMB_SIDE);
  const px = ctx.getImageData(0, 0, THUMB_SIDE, THUMB_SIDE).data;
  const out = new Uint8Array(THUMB_SIDE * THUMB_SIDE);
  for (let i = 0; i < out.length; i++) out[i] = Math.round(0.299 * px[i * 4]! + 0.587 * px[i * 4 + 1]! + 0.114 * px[i * 4 + 2]!);
  return out;
}

/** JPEG en base64 sans préfixe, sous la taille admise par le serveur (qualité réduite si besoin). */
function jpeg(canvas: HTMLCanvasElement): string | null {
  for (const q of [0.7, 0.55, 0.4]) {
    const b64 = canvas.toDataURL('image/jpeg', q).replace(/^data:image\/jpeg;base64,/, '');
    if (b64.length <= MAX_FRAME_B64 && b64.startsWith('/9j/')) return b64;
  }
  return null;
}

/**
 * Images de la vidéo, JPEG en base64. Liste vide (ou partielle) si la vidéo ne se décode pas : l'analyse se fait
 * alors sur la légende, la couverture et les images obtenues. `onprogress` : images traitées sur le total.
 */
export async function extractFrames(video: Blob, onprogress?: (done: number, total: number) => void): Promise<string[]> {
  const url = URL.createObjectURL(video.type ? video : new Blob([video], { type: 'video/mp4' }));
  const el = document.createElement('video');
  el.muted = true;
  el.playsInline = true;
  el.preload = 'auto';
  el.crossOrigin = 'anonymous';
  // Images déjà extraites : gardées si la suite échoue (recherche trop longue, décodage interrompu).
  const out: string[] = [];
  try {
    const loaded = once(el, 'loadeddata');
    el.src = url;
    el.load();
    await loaded;
    // Safari iOS ne décode parfois aucune image tant que la lecture n'a pas commencé (vidéo muette : autorisé).
    try {
      await el.play();
      el.pause();
    } catch {
      // lecture refusée : on tente quand même les recherches
    }
    const { width, height } = fitSize(el.videoWidth || FRAME_MAX_SIDE, el.videoHeight || FRAME_MAX_SIDE);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const thumb = document.createElement('canvas');
    thumb.width = THUMB_SIDE;
    thumb.height = THUMB_SIDE;
    const ctx = canvas.getContext('2d');
    const tctx = thumb.getContext('2d', { willReadFrequently: true });
    if (!ctx || !tctx) return out;

    const times = frameTimes(el.duration);
    let last: Uint8Array | null = null;
    for (const [i, t] of times.entries()) {
      onprogress?.(i, times.length);
      if (Math.abs(el.currentTime - t) > 0.01) {
        const seeked = once(el, 'seeked');
        el.currentTime = t;
        await seeked;
      }
      ctx.drawImage(el, 0, 0, width, height);
      const g = grayThumb(tctx, canvas);
      if (thumbStdDev(g) < FLAT_FRAME_STDDEV) continue;
      if (last && thumbDiff(g, last) < SAME_FRAME_DIFF) continue;
      const data = jpeg(canvas);
      if (!data) continue;
      out.push(data);
      last = g;
    }
    onprogress?.(times.length, times.length);
    return out;
  } catch (e) {
    console.warn('Images du reel :', e instanceof Error ? e.message : e);
    return out;
  } finally {
    el.removeAttribute('src');
    el.load();
    URL.revokeObjectURL(url);
  }
}
