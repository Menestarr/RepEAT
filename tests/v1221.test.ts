import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

// SPEC v1.22.1 : public/boot-guard.js, écran d'erreur à la place d'une page blanche. Script classique hors Vite :
// exécuté ici dans un faux navigateur minimal.
const source = readFileSync(new URL('../public/boot-guard.js', import.meta.url), 'utf8');

type Listener = (ev: unknown) => void;

function browser(options: { appChild?: boolean } = {}) {
  const listeners: Record<string, Listener[]> = {};
  const byId: Record<string, FakeEl> = {};
  class FakeEl {
    id = '';
    tagName: string;
    textContent = '';
    className = '';
    type = '';
    disabled = false;
    style: Record<string, string> = {};
    children: FakeEl[] = [];
    attrs: Record<string, string> = {};
    handlers: Record<string, () => void> = {};
    src = '';
    constructor(tag: string) {
      this.tagName = tag.toUpperCase();
    }
    get firstElementChild(): FakeEl | null {
      return this.children[0] ?? null;
    }
    setAttribute(k: string, v: string) {
      this.attrs[k] = v;
    }
    getAttribute(k: string) {
      return this.attrs[k] ?? null;
    }
    appendChild(c: FakeEl) {
      this.children.push(c);
      if (c.id) byId[c.id] = c;
      return c;
    }
    addEventListener(type: string, fn: () => void) {
      this.handlers[type] = fn;
    }
  }
  const app = new FakeEl('div');
  if (options.appChild) app.appendChild(new FakeEl('main'));
  byId.app = app;
  const body = new FakeEl('body');
  const meta = new FakeEl('meta');
  meta.setAttribute('content', '9.9.9');
  const reload = vi.fn();
  const unregister = vi.fn(async () => true);
  const deleted: string[] = [];
  const window: Record<string, unknown> = {
    addEventListener: (type: string, fn: Listener) => (listeners[type] ??= []).push(fn),
    caches: { keys: async () => ['a', 'b'], delete: async (k: string) => deleted.push(k) },
  };
  const timers: (() => void)[] = [];
  const context = {
    window,
    document: {
      getElementById: (id: string) => byId[id] ?? null,
      createElement: (tag: string) => new FakeEl(tag),
      querySelector: () => meta,
      body,
    },
    navigator: { userAgent: 'TestUA', serviceWorker: { getRegistrations: async () => [{ unregister }] } },
    location: { reload },
    setTimeout: (fn: () => void) => timers.push(fn),
    Promise,
    Error,
    String,
  };
  runInNewContext(source, context);
  const fire = (type: string, ev: unknown) => (listeners[type] ?? []).forEach((fn) => fn(ev));
  const flush = () => {
    while (timers.length) timers.shift()!();
  };
  const boot = window.repeatBoot as { booted: boolean; repair(): Promise<void>; describe(e: unknown): string };
  const panel = () => byId['boot-crash'];
  return { boot, fire, flush, panel, app, reload, unregister, deleted, win: window };
}

describe('écran d’erreur au démarrage (v1.22.1)', () => {
  it('rien quand l’app a démarré', () => {
    const b = browser({ appChild: true });
    b.boot.booted = true;
    b.fire('load', {});
    b.flush();
    expect(b.panel()).toBeUndefined();
  });

  it('module refusé : message exact, version et navigateur', () => {
    const b = browser();
    b.fire('error', { target: b.win, error: new SyntaxError("Unexpected token ';'") });
    b.fire('load', {});
    b.flush();
    const text = b.panel()!.children.map((c) => c.textContent).join('\n');
    expect(text).toContain("SyntaxError: Unexpected token ';'");
    expect(text).toContain('RepEAT 9.9.9 · TestUA');
    expect(b.app.style.display).toBe('none');
  });

  it('script introuvable : nom du fichier', () => {
    const b = browser();
    b.fire('error', { target: { tagName: 'SCRIPT', src: 'https://x/assets/index-abc.js' } });
    b.fire('load', {});
    b.flush();
    expect(b.panel()!.children.map((c) => c.textContent).join('\n')).toContain('Fichier introuvable : https://x/assets/index-abc.js');
  });

  it('autre ressource en échec (image) : sans effet', () => {
    const b = browser({ appChild: true });
    b.boot.booted = true;
    b.fire('error', { target: { tagName: 'IMG', src: 'https://x/a.png' } });
    b.flush();
    expect(b.panel()).toBeUndefined();
  });

  it('aucune erreur et pas démarré : écran après le délai de grâce', () => {
    const b = browser();
    b.fire('load', {});
    b.flush();
    expect(b.panel()!.children.map((c) => c.textContent).join('\n')).toContain('L’app n’a pas démarré.');
  });

  it('erreur après le démarrage : écran seulement si l’app a disparu', () => {
    const kept = browser({ appChild: true });
    kept.boot.booted = true;
    kept.fire('unhandledrejection', { reason: new Error('réseau') });
    kept.flush();
    expect(kept.panel()).toBeUndefined();

    const gone = browser();
    gone.boot.booted = true;
    gone.fire('error', { target: gone.win, error: new TypeError('x is undefined') });
    gone.flush();
    expect(gone.panel()!.children.map((c) => c.textContent).join('\n')).toContain('TypeError: x is undefined');
  });

  it('réparer : service worker et caches retirés, puis rechargement', async () => {
    const b = browser();
    await b.boot.repair();
    expect(b.unregister).toHaveBeenCalledTimes(1);
    expect(b.deleted).toEqual(['a', 'b']);
    expect(b.reload).toHaveBeenCalledTimes(1);
  });

  it('describe : erreur, texte, vide', () => {
    const b = browser();
    expect(b.boot.describe(new RangeError('trop'))).toBe('RangeError: trop');
    expect(b.boot.describe('Script error.')).toBe('Script error.');
    expect(b.boot.describe(undefined)).toBe('Erreur inconnue.');
  });
});
