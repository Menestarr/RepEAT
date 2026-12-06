/**
 * Rappel de validation par web push (SPEC v1.11 §5.2) : abonnement de l'appareil, heure et fuseau enregistrés sur le
 * compte. Disponible si l'app est construite avec VITE_VAPID_PUBLIC_KEY et que le navigateur gère le push (iOS : app
 * installée sur l'écran d'accueil, iOS 16.4 ou plus).
 */
import { requireSupabase } from './client';
import { householdMessage } from './householdErrors';

export class ReminderError extends Error {}

/** Clé publique VAPID : P-256 non compressée (65 octets) en base64url, 87 caractères. */
export function readVapidKey(raw: string | undefined): string | null {
  const k = raw?.trim() ?? '';
  return /^B[A-Za-z0-9_-]{86}$/.test(k) ? k : null;
}

export const vapidPublicKey = readVapidKey(import.meta.env.VITE_VAPID_PUBLIC_KEY);

export const DEFAULT_REMIND_AT = '21:00';

/** Heures proposées : au quart d'heure, de 06:00 à 23:45. */
export const REMIND_TIMES: readonly string[] = Array.from({ length: (24 - 6) * 4 }, (_, i) => {
  const m = 6 * 60 + i * 15;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
});

export function isRemindTime(s: string): boolean {
  return /^([01]\d|2[0-3]):(00|15|30|45)$/.test(s);
}

export function pushSupported(): boolean {
  return (
    vapidPublicKey !== null &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof window !== 'undefined' &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function b64url(buf: ArrayBuffer | null): string {
  if (!buf) throw new ReminderError('Abonnement incomplet (clés absentes).');
  let s = '';
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * L'abonnement a-t-il été pris avec cette clé VAPID ? Clé inconnue (navigateur qui ne l'expose pas) : supposée identique.
 * Après un changement de paire VAPID, les services de push refusent (403) les envois signés par la nouvelle clé.
 */
export function subscribedWith(applicationServerKey: ArrayBuffer | null | undefined, vapidKey: string): boolean {
  return !applicationServerKey || b64url(applicationServerKey) === vapidKey;
}

function keyBytes(k: string): Uint8Array<ArrayBuffer> {
  const bin = atob(k.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (k.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Service worker actif ; jamais prêt (serveur de dev, enregistrement refusé) : erreur au bout de 10 s. */
async function registration(): Promise<ServiceWorkerRegistration> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ReminderError('Service worker indisponible : rouvrez l’app.')), 10_000);
  });
  try {
    return await Promise.race([navigator.serviceWorker.ready, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
  const res = await requireSupabase().rpc(fn, args);
  if (res.error) throw new ReminderError(householdMessage(res));
  return res.data;
}

export type ReminderState =
  | { kind: 'unsupported' }
  | { kind: 'denied' }
  | { kind: 'off' }
  /** Abonnement pris avec une ancienne clé VAPID : à reprendre (enableReminder). */
  | { kind: 'stale'; remindAt: string }
  | { kind: 'on'; remindAt: string; timeZone: string };

/** État de cet appareil : abonnement du navigateur et réglage enregistré sur le compte. */
export async function reminderState(): Promise<ReminderState> {
  if (!pushSupported()) return { kind: 'unsupported' };
  if (Notification.permission === 'denied') return { kind: 'denied' };
  const sub = await (await registration()).pushManager.getSubscription();
  if (!sub) return { kind: 'off' };
  const data = (await rpc('my_push_subscription', { endpoint: sub.endpoint })) as { remind_at?: unknown; time_zone?: unknown } | null;
  if (!data || typeof data.remind_at !== 'string' || typeof data.time_zone !== 'string') return { kind: 'off' };
  if (!subscribedWith(sub.options.applicationServerKey, vapidPublicKey!)) return { kind: 'stale', remindAt: data.remind_at };
  return { kind: 'on', remindAt: data.remind_at, timeZone: data.time_zone };
}

async function save(sub: PushSubscription, remindAt: string): Promise<void> {
  await rpc('save_push_subscription', {
    endpoint: sub.endpoint,
    p256dh: b64url(sub.getKey('p256dh')),
    auth: b64url(sub.getKey('auth')),
    remind_at: remindAt,
    time_zone: deviceTimeZone(),
  });
}

/** Active le rappel à `remindAt` (geste de l'utilisateur requis pour la permission, sur iOS en particulier). */
export async function enableReminder(remindAt: string): Promise<void> {
  if (!isRemindTime(remindAt)) throw new ReminderError('Heure invalide.');
  if (!pushSupported() || !vapidPublicKey) throw new ReminderError('Notifications non prises en charge sur cet appareil.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new ReminderError('Notifications refusées : autorisez-les dans les réglages de l’appareil.');
  const reg = await registration();
  const options = { userVisibleOnly: true, applicationServerKey: keyBytes(vapidPublicKey) };
  let sub = await reg.pushManager.getSubscription();
  if (sub && !subscribedWith(sub.options.applicationServerKey, vapidPublicKey)) {
    // Clé VAPID changée : l'ancien abonnement est retiré du compte d'abord (sinon envois refusés à chaque rappel).
    await rpc('delete_push_subscription', { endpoint: sub.endpoint });
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe(options);
  await save(sub, remindAt);
}

/** Nouvelle heure, ou fuseau de l'appareil mis à jour (voyage), pour l'abonnement existant. */
export async function updateReminder(remindAt: string): Promise<void> {
  if (!isRemindTime(remindAt)) throw new ReminderError('Heure invalide.');
  const sub = await (await registration()).pushManager.getSubscription();
  if (!sub) throw new ReminderError('Rappel désactivé sur cet appareil.');
  await save(sub, remindAt);
}

export async function disableReminder(): Promise<void> {
  const sub = await (await registration()).pushManager.getSubscription();
  if (!sub) return;
  await rpc('delete_push_subscription', { endpoint: sub.endpoint });
  await sub.unsubscribe();
}
