/**
 * Web push sans dépendance, sur WebCrypto seulement (Deno et Node) : chiffrement du message (RFC 8291, aes128gcm,
 * RFC 8188) et en-tête d'autorisation VAPID (RFC 8292, JWT ES256). SPEC-v1.11.md §5.3.
 * Testé dans tests/webpush.test.ts (vecteur de l'annexe A de la RFC 8291, aller-retour, signature VAPID).
 */

const enc = new TextEncoder();

export function b64urlEncode(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('base64url invalide');
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Comparaison en temps constant (secret partagé de l'appel par pg_cron). */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** Clé publique P-256 non compressée (65 octets) → JWK (x, y). */
function publicJwk(raw: Uint8Array): JsonWebKey {
  if (raw.length !== 65 || raw[0] !== 4) throw new Error('Clé publique P-256 non compressée attendue (65 octets).');
  return { kty: 'EC', crv: 'P-256', x: b64urlEncode(raw.slice(1, 33)), y: b64urlEncode(raw.slice(33, 65)), ext: true };
}

/** Paire P-256 à partir de la clé publique brute et de la clé privée (scalaire d de 32 octets), en base64url. */
export async function importKeyPair(
  publicKey: string,
  privateKey: string,
  algorithm: 'ECDSA' | 'ECDH',
): Promise<{ publicKey: CryptoKey; privateKey: CryptoKey; publicRaw: Uint8Array<ArrayBuffer> }> {
  const publicRaw = b64urlDecode(publicKey);
  const d = b64urlDecode(privateKey);
  if (d.length !== 32) throw new Error('Clé privée P-256 attendue (32 octets).');
  const jwk = publicJwk(publicRaw);
  const params = { name: algorithm, namedCurve: 'P-256' };
  const usages: KeyUsage[] = algorithm === 'ECDSA' ? ['sign'] : ['deriveBits'];
  return {
    publicKey: await crypto.subtle.importKey('jwk', jwk, params, true, algorithm === 'ECDSA' ? ['verify'] : []),
    privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: b64urlEncode(d) }, params, false, usages),
    publicRaw,
  };
}

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, bytes: number) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

/** Taille d'enregistrement annoncée (un seul enregistrement : le message est court). */
const RECORD_SIZE = 4096;

export type EncryptOptions = {
  /** Paire éphémère de l'émetteur et sel : imposés par les tests (vecteur de la RFC), tirés au hasard sinon. */
  sender?: { publicKey: string; privateKey: string };
  salt?: Uint8Array<ArrayBuffer>;
};

/**
 * Corps chiffré `aes128gcm` d'un message pour un abonnement (`p256dh`, `auth` en base64url) :
 * en-tête (sel, taille d'enregistrement, clé publique éphémère) puis l'unique enregistrement, délimiteur 0x02.
 */
export async function encryptPayload(
  plaintext: Uint8Array<ArrayBuffer>,
  p256dh: string,
  auth: string,
  opts: EncryptOptions = {},
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = b64urlDecode(p256dh);
  const authSecret = b64urlDecode(auth);
  if (authSecret.length !== 16) throw new Error('Secret d’authentification de 16 octets attendu.');
  const uaKey = await crypto.subtle.importKey('jwk', publicJwk(uaPublic), { name: 'ECDH', namedCurve: 'P-256' }, true, []);

  let asPrivate: CryptoKey;
  let asPublic: Uint8Array<ArrayBuffer>;
  if (opts.sender) {
    const pair = await importKeyPair(opts.sender.publicKey, opts.sender.privateKey, 'ECDH');
    asPrivate = pair.privateKey;
    asPublic = pair.publicRaw;
  } else {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
    asPrivate = pair.privateKey;
    asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  }
  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));

  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asPrivate, 256));
  const keyInfo = concat(enc.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const record = concat(plaintext, new Uint8Array([2]));
  if (record.length + 16 > RECORD_SIZE) throw new Error('Message trop long pour un enregistrement.');
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, record));

  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = asPublic.length;
  return concat(header, asPublic, ciphertext);
}

/** Durée de validité du JWT VAPID : 12 h (24 h au plus selon la RFC 8292). */
const VAPID_TTL_S = 12 * 3600;

/**
 * En-tête `Authorization: vapid t=<JWT>, k=<clé publique>` pour l'origine du service de push.
 * `subject` : `mailto:` ou `https:` (contact de l'exploitant, exigé par certains services).
 */
export async function vapidAuthorization(
  endpoint: string,
  subject: string,
  keys: { publicKey: string; privateKey: string },
  nowS: number = Math.floor(Date.now() / 1000),
): Promise<string> {
  const { privateKey } = await importKeyPair(keys.publicKey, keys.privateKey, 'ECDSA');
  const header = b64urlEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = b64urlEncode(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: nowS + VAPID_TTL_S, sub: subject })));
  const input = `${header}.${payload}`;
  // WebCrypto signe ECDSA au format brut r || s (64 octets), celui de JWS.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, enc.encode(input)));
  return `vapid t=${input}.${b64urlEncode(sig)}, k=${keys.publicKey}`;
}

/** Paire VAPID neuve, en base64url : clé publique brute (65 octets) et scalaire privé d (32 octets). */
export async function generateVapidKeys(): Promise<{ publicKey: string; privateKey: string }> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const publicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  if (!jwk.d) throw new Error('Export de la clé privée impossible.');
  return { publicKey: b64urlEncode(publicRaw), privateKey: jwk.d };
}

export type PushMessage = { title: string; body: string; url: string };

export type PushResult = 'sent' | 'gone' | 'failed';

/** Services de push des navigateurs : hôtes exacts (Chrome, Edge Android, Samsung ; Firefox)… */
const PUSH_HOSTS = ['fcm.googleapis.com', 'jmt17.google.com', 'updates.push.services.mozilla.com'];
/** … et domaines dont les sous-domaines sont acceptés (Safari ; Edge Windows). */
const PUSH_DOMAINS = ['push.apple.com', 'notify.windows.com'];

/**
 * L'adresse d'un abonnement est fournie par le client : seuls les services de push connus sont appelés (pas de SSRF).
 * Un navigateur qui emploie un autre service ne reçoit pas de rappel tant que son hôte n'est pas ajouté ici.
 */
export function isPushEndpoint(endpoint: string): boolean {
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port !== '') return false;
  return PUSH_HOSTS.includes(u.hostname) || PUSH_DOMAINS.some((d) => u.hostname.endsWith(`.${d}`));
}

/** Un service muet ne doit pas bloquer les envois suivants : ils sont déjà marqués envoyés. */
const PUSH_TIMEOUT_MS = 10_000;

/**
 * Envoie un message chiffré à un abonnement. 404 et 410 : abonnement expiré (`gone`), à supprimer. Hôte inconnu :
 * `failed`, sans appel réseau. Lève une erreur si le service est injoignable ou trop lent.
 * `fetcher` et `timeoutMs` : injectés par les tests.
 */
export async function sendPush(
  sub: { endpoint: string; p256dh: string; auth: string },
  message: PushMessage,
  vapid: { publicKey: string; privateKey: string; subject: string },
  fetcher: typeof fetch = fetch,
  timeoutMs = PUSH_TIMEOUT_MS,
): Promise<PushResult> {
  if (!isPushEndpoint(sub.endpoint)) return 'failed';
  const body = await encryptPayload(enc.encode(JSON.stringify(message)), sub.p256dh, sub.auth);
  const res = await fetcher(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuthorization(sub.endpoint, vapid.subject, vapid),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(3 * 3600),
      Urgency: 'normal',
    },
    body,
    // Une redirection pourrait sortir des hôtes autorisés.
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  await res.body?.cancel();
  if (res.status === 404 || res.status === 410) return 'gone';
  return res.ok ? 'sent' : 'failed';
}
