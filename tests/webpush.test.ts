import { describe, expect, it } from 'vitest';
import {
  b64urlDecode,
  b64urlEncode,
  encryptPayload,
  generateVapidKeys,
  importKeyPair,
  isPushEndpoint,
  safeEqual,
  sendPush,
  vapidAuthorization,
} from '../supabase/functions/send-reminders/webpush';

const enc = new TextEncoder();

/** Vecteur de test de la RFC 8291, annexe A. */
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_' +
    'yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: string | Uint8Array<ArrayBuffer>, bytes: number) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const i = typeof info === 'string' ? enc.encode(info) : info;
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: i }, key, bytes * 8));
}

/** Côté navigateur : déchiffre un corps aes128gcm avec la clé privée de l'abonnement (RFC 8291 §3, RFC 8188). */
async function decrypt(body: Uint8Array<ArrayBuffer>, ua: { publicKey: string; privateKey: string }, auth: string): Promise<string> {
  const salt = body.slice(0, 16);
  const rs = new DataView(body.buffer, body.byteOffset).getUint32(16);
  const idlen = body[20]!;
  const asPublic = body.slice(21, 21 + idlen);
  const ciphertext = body.slice(21 + idlen);
  expect(rs).toBe(4096);
  const { privateKey } = await importKeyPair(ua.publicKey, ua.privateKey, 'ECDH');
  const asKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x: b64urlEncode(asPublic.slice(1, 33)), y: b64urlEncode(asPublic.slice(33)) },
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    [],
  );
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, privateKey, 256));
  const uaPublic = b64urlDecode(ua.publicKey);
  const keyInfo = new Uint8Array([...enc.encode('WebPush: info\0'), ...uaPublic, ...asPublic]);
  const ikm = await hkdf(b64urlDecode(auth), secret, keyInfo, 32);
  const cek = await hkdf(salt, ikm, 'Content-Encoding: aes128gcm\0', 16);
  const nonce = await hkdf(salt, ikm, 'Content-Encoding: nonce\0', 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aes, ciphertext));
  expect(plain.at(-1)).toBe(2); // délimiteur du dernier enregistrement
  return new TextDecoder().decode(plain.slice(0, -1));
}

describe('base64url', () => {
  it('aller-retour sans remplissage', () => {
    const bytes = new Uint8Array([0, 251, 255, 62, 63, 1]);
    expect(b64urlEncode(bytes)).toBe('APv_Pj8B');
    expect([...b64urlDecode('APv_Pj8B')]).toEqual([...bytes]);
    expect(() => b64urlDecode('a+b/')).toThrow();
  });
});

describe('chiffrement aes128gcm (RFC 8291)', () => {
  it('reproduit le vecteur de test de l’annexe A', async () => {
    const body = await encryptPayload(enc.encode(RFC.plaintext), RFC.uaPublic, RFC.auth, {
      sender: { publicKey: RFC.asPublic, privateKey: RFC.asPrivate },
      salt: b64urlDecode(RFC.salt),
    });
    expect(b64urlEncode(body)).toBe(RFC.body);
  });
  it('aller-retour avec clé éphémère et sel aléatoires', async () => {
    const message = JSON.stringify({ title: 'RepEAT', body: 'Pense à valider ta journée.', url: '#/jour' });
    const a = await encryptPayload(enc.encode(message), RFC.uaPublic, RFC.auth);
    const b = await encryptPayload(enc.encode(message), RFC.uaPublic, RFC.auth);
    expect(b64urlEncode(a)).not.toBe(b64urlEncode(b));
    expect(await decrypt(a, { publicKey: RFC.uaPublic, privateKey: RFC.uaPrivate }, RFC.auth)).toBe(message);
  });
  it('refuse des clés d’abonnement invalides', async () => {
    await expect(encryptPayload(enc.encode('x'), RFC.uaPublic, 'AAAA')).rejects.toThrow(/16 octets/);
    await expect(encryptPayload(enc.encode('x'), RFC.auth, RFC.auth)).rejects.toThrow(/65 octets/);
  });
});

describe('VAPID (RFC 8292)', () => {
  it('JWT ES256 vérifiable, audience = origine du service, expiration 12 h', async () => {
    const keys = await generateVapidKeys();
    expect(b64urlDecode(keys.publicKey)).toHaveLength(65);
    expect(b64urlDecode(keys.privateKey)).toHaveLength(32);
    const now = 1_800_000_000;
    const header = await vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc', 'mailto:contact@example.test', keys, now);
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
    expect(m).not.toBeNull();
    const [, h, p, s, k] = m!;
    expect(k).toBe(keys.publicKey);
    expect(JSON.parse(new TextDecoder().decode(b64urlDecode(h!)))).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(new TextDecoder().decode(b64urlDecode(p!)))).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: now + 12 * 3600,
      sub: 'mailto:contact@example.test',
    });
    const { publicKey } = await importKeyPair(keys.publicKey, keys.privateKey, 'ECDSA');
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, b64urlDecode(s!), enc.encode(`${h}.${p}`));
    expect(ok).toBe(true);
  });
});

describe('envoi', () => {
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: RFC.uaPublic, auth: RFC.auth };
  const message = { title: 'RepEAT', body: 'Pense à valider ta journée.', url: '#/jour' };

  it('en-têtes et corps déchiffrable ; 201 = envoyé, 404 et 410 = abonnement expiré, 500 = échec', async () => {
    const vapid = { ...(await generateVapidKeys()), subject: 'mailto:contact@example.test' };
    const calls: { url: string; init: RequestInit }[] = [];
    const reply = (status: number) =>
      (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init: init! });
        return new Response(null, { status });
      }) as typeof fetch;
    expect(await sendPush(sub, message, vapid, reply(201))).toBe('sent');
    expect(await sendPush(sub, message, vapid, reply(410))).toBe('gone');
    expect(await sendPush(sub, message, vapid, reply(404))).toBe('gone');
    expect(await sendPush(sub, message, vapid, reply(500))).toBe('failed');
    const { url, init } = calls[0]!;
    const headers = init.headers as Record<string, string>;
    expect(url).toBe(sub.endpoint);
    expect(headers['Content-Encoding']).toBe('aes128gcm');
    expect(headers.TTL).toBe('10800');
    expect(headers.Authorization).toMatch(/^vapid t=.+, k=/);
    const plain = await decrypt(init.body as Uint8Array<ArrayBuffer>, { publicKey: RFC.uaPublic, privateKey: RFC.uaPrivate }, RFC.auth);
    expect(JSON.parse(plain)).toEqual(message);
    expect(init.redirect).toBe('manual');
  });

  it('hôte inconnu : aucun appel réseau', async () => {
    const vapid = { ...(await generateVapidKeys()), subject: 'mailto:contact@example.test' };
    let called = false;
    const fetcher = (async () => {
      called = true;
      return new Response(null, { status: 201 });
    }) as typeof fetch;
    expect(await sendPush({ ...sub, endpoint: 'https://attaquant.example/x' }, message, vapid, fetcher)).toBe('failed');
    expect(called).toBe(false);
  });

  it('service muet : abandon après le délai', async () => {
    const vapid = { ...(await generateVapidKeys()), subject: 'mailto:contact@example.test' };
    const silent = ((_url: string | URL | Request, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason as Error));
      })) as typeof fetch;
    await expect(sendPush(sub, message, vapid, silent, 20)).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('services de push reconnus', () => {
    for (const ok of [
      'https://fcm.googleapis.com/fcm/send/x',
      'https://web.push.apple.com/x',
      'https://updates.push.services.mozilla.com/wpush/v2/x',
      'https://wns2-par02p.notify.windows.com/w/?token=x',
    ])
      expect(isPushEndpoint(ok), ok).toBe(true);
    for (const ko of [
      'http://fcm.googleapis.com/x',
      'https://fcm.googleapis.com:8443/x',
      'https://a@fcm.googleapis.com/x',
      'https://fcm.googleapis.com.attaquant.example/x',
      'https://storage.googleapis.com/x',
      'https://faux-push.apple.com/x',
      'https://127.0.0.1/x',
      'pas une adresse',
    ])
      expect(isPushEndpoint(ko), ko).toBe(false);
  });
});

describe('secret partagé', () => {
  it('comparaison exacte', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual('', 'a')).toBe(false);
  });
});
