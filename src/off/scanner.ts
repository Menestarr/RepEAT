/**
 * Lecture de codes-barres à la caméra (SPEC v1.5 §4.2). Chargé à la demande (import dynamique).
 * API BarcodeDetector native si elle lit les EAN/UPC, sinon polyfill zxing-wasm dont le
 * fichier WASM est servi par l'app elle-même (mis en cache à la première utilisation, aucun CDN).
 */
import { BarcodeDetector as PolyfillDetector, prepareZXingModule } from 'barcode-detector/ponyfill';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import { canonicalBarcode, type ScannedFormat } from '../domain/barcode';

const FORMATS: ScannedFormat[] = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
const SCAN_INTERVAL_MS = 120;

type Detector = Pick<PolyfillDetector, 'detect'>;
type DetectorClass = { new (o: { formats: string[] }): Detector; getSupportedFormats(): Promise<readonly string[]> };

const zxingOverrides = {
  locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? new URL(wasmUrl, location.href).href : prefix + path),
};

let detector: Promise<Detector> | undefined;

async function createDetector(): Promise<Detector> {
  const native = (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  if (native) {
    try {
      const supported = await native.getSupportedFormats();
      if (FORMATS.every((f) => supported.includes(f))) return new native({ formats: FORMATS });
    } catch {
      // API native partielle : repli sur le polyfill
    }
  }
  // Chargé ici (pas à la première image) : un échec du WASM remonte comme une erreur.
  await prepareZXingModule({ overrides: zxingOverrides, fireImmediately: true });
  return new PolyfillDetector({ formats: FORMATS });
}

export type CameraError = 'denied' | 'unavailable' | 'failed';

export class ScannerError extends Error {
  constructor(readonly kind: CameraError) {
    super(kind);
  }
}

function cameraError(e: unknown): ScannerError {
  const name = e instanceof DOMException || e instanceof Error ? e.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return new ScannerError('denied');
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'NotReadableError') return new ScannerError('unavailable');
  return new ScannerError('failed');
}

/** Caméra et lecture en cours ; `stop` coupe la caméra (idempotent). */
export type Scan = { stop(): void };

/**
 * Ouvre la caméra arrière dans `video` et appelle `ondetect` une seule fois avec le premier
 * code valide (forme canonique). La caméra est coupée avant l'appel, ou dès que `signal`
 * est annulé (fermeture pendant l'ouverture de la caméra comprise).
 */
export async function startScan(video: HTMLVideoElement, ondetect: (code: string) => void, signal: AbortSignal): Promise<Scan> {
  if (!navigator.mediaDevices?.getUserMedia) throw new ScannerError('unavailable');
  detector ??= createDetector();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } });
  } catch (e) {
    throw cameraError(e);
  }
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
  if (signal.aborted) {
    stop();
    return { stop };
  }
  signal.addEventListener('abort', stop, { once: true });

  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  try {
    await video.play();
  } catch (e) {
    stop();
    throw cameraError(e);
  }

  let d: Detector;
  try {
    d = await detector;
  } catch {
    detector = undefined;
    stop();
    throw new ScannerError('failed');
  }
  const tick = async () => {
    if (stopped) return;
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      try {
        for (const b of await d.detect(video)) {
          const code = canonicalBarcode(b.rawValue, b.format as ScannedFormat);
          if (code && !stopped) {
            stop();
            ondetect(code);
            return;
          }
        }
      } catch {
        // image illisible ou vidéo pas prête : on réessaie au tour suivant
      }
    }
    if (!stopped) timer = setTimeout(tick, SCAN_INTERVAL_MS);
  };
  void tick();
  return { stop };
}
