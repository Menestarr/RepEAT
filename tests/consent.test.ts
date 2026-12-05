import { describe, expect, it } from 'vitest';
import { authMessage } from '../src/cloud/authMessage';
import { acceptConsent, cachedConsent, consentKey, consentRetryDelayMs, resolveConsent, storageConsentCache, type ConsentRpc } from '../src/cloud/consent';
import { PRIVACY_UNSET, PRIVACY_VERSION, readPrivacyController } from '../src/cloud/privacy';
import { contentSecurityPolicy, readCloudConfig } from '../src/cloud/configParse';
import { loadTurnstile, resetTurnstileLoader, TURNSTILE_LOAD_ERROR, TURNSTILE_SCRIPT_URL } from '../src/cloud/turnstile';

const USER = '00000000-0000-4000-8000-00000000000a';
const V = PRIVACY_VERSION;

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

function fakeRpc(accepted: string | null | Error) {
  const calls = { accepted: 0, accept: [] as string[] };
  const rpc: ConsentRpc = {
    async accepted() {
      calls.accepted++;
      if (accepted instanceof Error) throw accepted;
      return accepted;
    },
    async accept(version) {
      calls.accept.push(version);
      if (accepted instanceof Error) throw accepted;
    },
  };
  return { rpc, calls };
}

describe('consentement : décision', () => {
  it('cache à la version courante : accepté sans appel serveur', async () => {
    const st = memoryStorage();
    st.setItem(consentKey(USER), V);
    const { rpc, calls } = fakeRpc(null);
    expect(await resolveConsent(storageConsentCache(() => st), rpc, USER, V)).toEqual({ state: 'ok' });
    expect(calls.accepted).toBe(0);
  });

  it('sans cache, serveur à la version courante : accepté et mis en cache', async () => {
    const st = memoryStorage();
    const cache = storageConsentCache(() => st);
    expect(await resolveConsent(cache, fakeRpc(V).rpc, USER, V)).toEqual({ state: 'ok' });
    expect(cachedConsent(cache, USER, V)).toBe(true);
  });

  it('serveur sans consentement ou à une ancienne version : à demander, rien en cache', async () => {
    for (const accepted of [null, '2020-01-01']) {
      const st = memoryStorage();
      const cache = storageConsentCache(() => st);
      expect(await resolveConsent(cache, fakeRpc(accepted).rpc, USER, V)).toEqual({ state: 'required' });
      expect(st.m.size).toBe(0);
    }
  });

  it('cache à une ancienne version : le serveur est interrogé', async () => {
    const st = memoryStorage();
    st.setItem(consentKey(USER), '2020-01-01');
    const { rpc, calls } = fakeRpc(null);
    expect(await resolveConsent(storageConsentCache(() => st), rpc, USER, V)).toEqual({ state: 'required' });
    expect(calls.accepted).toBe(1);
  });

  it('échec du serveur : erreur, jamais accepté', async () => {
    const d = await resolveConsent(storageConsentCache(() => memoryStorage()), fakeRpc(new Error('PGRST202')).rpc, USER, V);
    expect(d).toEqual({ state: 'error', message: 'PGRST202' });
  });

  it('le cache est propre à chaque utilisateur', () => {
    const st = memoryStorage();
    st.setItem(consentKey(USER), V);
    const cache = storageConsentCache(() => st);
    expect(cachedConsent(cache, '00000000-0000-4000-8000-00000000000b', V)).toBe(false);
  });

  it("acceptation : serveur d'abord, cache ensuite ; échec serveur : pas de cache", async () => {
    const st = memoryStorage();
    const cache = storageConsentCache(() => st);
    const ko = fakeRpc(new Error('réseau'));
    await expect(acceptConsent(cache, ko.rpc, USER, V)).rejects.toThrow('réseau');
    expect(st.m.size).toBe(0);
    const ok = fakeRpc(null);
    await acceptConsent(cache, ok.rpc, USER, V);
    expect(ok.calls.accept).toEqual([V]);
    expect(st.getItem(consentKey(USER))).toBe(V);
  });

  it('stockage inaccessible : pas de cache, pas de plantage', async () => {
    const broken = () => {
      throw new Error('denied');
    };
    const cache = storageConsentCache(() => ({ getItem: broken, setItem: broken, removeItem: broken }));
    expect(await resolveConsent(cache, fakeRpc(V).rpc, USER, V)).toEqual({ state: 'ok' });
    expect(() => cache.clear(USER)).not.toThrow();
  });
});

describe('consentement : nouvel essai en mode local', () => {
  it('30 s, doublé à chaque échec, plafonné à 10 min', () => {
    expect([1, 2, 3, 4, 5, 6, 50].map(consentRetryDelayMs)).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000]);
  });
});

describe('confidentialité : configuration', () => {
  it('responsable absent : mention de développement', () => {
    expect(readPrivacyController({})).toEqual({ name: PRIVACY_UNSET, contact: PRIVACY_UNSET });
    expect(readPrivacyController({ VITE_PRIVACY_CONTROLLER: ' Jean ', VITE_PRIVACY_CONTACT: 'a@b.fr' })).toEqual({ name: 'Jean', contact: 'a@b.fr' });
  });
});

describe('Turnstile', () => {
  const base = { VITE_SUPABASE_URL: 'https://x.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x' };

  it('clé absente ou vide : null, CSP sans Cloudflare', () => {
    expect(readCloudConfig(base)?.turnstileSiteKey).toBeNull();
    expect(readCloudConfig({ ...base, VITE_TURNSTILE_SITE_KEY: '  ' })?.turnstileSiteKey).toBeNull();
    const csp = contentSecurityPolicy(readCloudConfig(base));
    expect(csp).not.toContain('challenges.cloudflare.com');
    expect(csp).toContain("frame-src 'none'");
  });

  it('clé valide : lue, CSP ouverte au script et à l’iframe Turnstile', () => {
    const c = readCloudConfig({ ...base, VITE_TURNSTILE_SITE_KEY: ' 1x00000000000000000000AA ' });
    expect(c?.turnstileSiteKey).toBe('1x00000000000000000000AA');
    const csp = contentSecurityPolicy(c);
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval' https://challenges.cloudflare.com");
    expect(csp).toContain('frame-src https://challenges.cloudflare.com');
    expect(csp).not.toContain('frame-ancestors');
    expect(contentSecurityPolicy(c, { header: true })).toContain("frame-ancestors 'none'");
  });

  it('clé invalide : erreur à la construction', () => {
    expect(() => readCloudConfig({ ...base, VITE_TURNSTILE_SITE_KEY: 'a b' })).toThrow();
  });

  function env() {
    const script: { src?: string; async?: boolean; onload?: () => void; onerror?: () => void } = {};
    const win: { turnstile?: unknown } = {};
    let appended = 0;
    const doc = {
      createElement: () => script as unknown as HTMLScriptElement,
      head: { appendChild: () => void appended++ },
    };
    return { script, win: win as { turnstile?: never }, raw: win, doc, appended: () => appended };
  }

  it('charge le script une seule fois', async () => {
    resetTurnstileLoader();
    const e = env();
    const a = loadTurnstile(e);
    const b = loadTurnstile(e);
    expect(e.appended()).toBe(1);
    expect(e.script.src).toBe(TURNSTILE_SCRIPT_URL);
    e.raw.turnstile = { render: () => 'w', reset: () => undefined, remove: () => undefined };
    e.script.onload?.();
    expect(await a).toBe(await b);
  });

  it('échec de chargement : message clair, nouvel essai possible', async () => {
    resetTurnstileLoader();
    const e = env();
    const p = loadTurnstile(e);
    e.script.onerror?.();
    await expect(p).rejects.toThrow(TURNSTILE_LOAD_ERROR);
    loadTurnstile(e).catch(() => undefined);
    expect(e.appended()).toBe(2);
  });

  it('erreur captcha de Supabase : message dédié', () => {
    expect(authMessage({ name: 'AuthApiError', status: 400, message: 'captcha verification process failed', code: 'captcha_failed' })).toContain('anti-robots');
  });
});
