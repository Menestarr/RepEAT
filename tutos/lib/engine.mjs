// Moteur des tutoriels : filme la vraie app (tutos/build/app) image par image, en temps virtuel.
//
// - Horloge de la page simulée (Playwright clock) : minuteries, requestAnimationFrame, Date et performance.now
//   n'avancent que d'une image à la fois ; les animations CSS et Web Animations sont mises en pause et placées à
//   l'instant de l'image (__sync). Un rendu de 240 images par seconde est donc aussi net qu'un rendu à 60.
// - Le doigt, les sous-titres, la caméra, l'intro et la fin sont calculés ici et dessinés par tutos/stage.html.
// - Les touchers sont de vrais événements tactiles envoyés au navigateur : l'app réagit comme sur un téléphone.
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MockSupabase, SUPABASE_URL } from './mock.mjs';
import { pushScript } from './push.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const HERE = fileURLToPath(new URL('.', import.meta.url));
export const TUTOS = resolve(HERE, '..');
const ROOT = resolve(TUTOS, '..');
const APP = join(TUTOS, 'build', 'app');

const W = 393; // largeur logique de l'app
const VIEW_H = 771; // hauteur logique de l'iframe
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = {
  out: (p) => 1 - Math.pow(1 - p, 3),
  io: (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
  // Profil de vitesse d'un geste humain (jerk minimal).
  mj: (p) => p * p * p * (10 + p * (-15 + 6 * p)),
  outQuint: (p) => 1 - Math.pow(1 - p, 5),
};
const lerp = (a, b, p) => a + (b - a) * p;

function rng(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webmanifest': 'application/manifest+json',
};

function startServer() {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let p = decodeURIComponent(url.pathname);
    let file;
    if (p === '/stage.html') file = join(TUTOS, 'stage.html');
    else if (p.startsWith('/RepEAT/')) {
      p = p.slice('/RepEAT/'.length) || 'index.html';
      file = normalize(join(APP, p));
      if (!file.startsWith(APP)) return res.writeHead(403).end();
    } else if (p.startsWith('/node_modules/') || p.startsWith('/tutos/assets/')) {
      file = normalize(join(ROOT, p));
      if (!file.startsWith(ROOT)) return res.writeHead(403).end();
    } else return res.writeHead(404).end();
    try {
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

/** Données de démonstration (tutos/lib/seed.ts), générées par les repositories de l'app. */
export function seedRows(options) {
  const out = execFileSync('npx', ['tsx', join(HERE, 'seed.ts'), JSON.stringify(options)], { cwd: ROOT, maxBuffer: 64 << 20 });
  return JSON.parse(out.toString());
}

// Installé dans chaque document (l'app est dans une iframe de la scène). Animations CSS et Web Animations figées
// puis placées à l'instant virtuel de l'image ; une animation finie est terminée par finish() pour que les
// transitions de sortie de Svelte (onfinish) se concluent.
const SYNC_SCRIPT = () => {
  document.__clicks = 0;
  document.addEventListener('click', () => document.__clicks++, true);
  window.__sync = () => {
    const now = performance.now();
    for (const a of document.getAnimations()) {
      if (a.__t0 === undefined) {
        a.__t0 = now;
        try {
          a.pause();
        } catch {
          /* animation déjà annulée */
        }
      }
      const ct = now - a.__t0;
      const end = a.effect?.getComputedTiming().endTime ?? Infinity;
      try {
        if (ct >= end) {
          if (a.playState !== 'finished') a.finish();
        } else a.currentTime = ct;
      } catch {
        /* animation annulée entre-temps */
      }
    }
    const cs = getComputedStyle(document.body);

    return { bg: cs.backgroundColor, ink: cs.color };
  };
};

// Capacités d'un téléphone absentes du navigateur sans fenêtre : verrou d'écran (feuille du jour).
const DEVICE_SCRIPT = () => {
  if (!location.pathname.startsWith('/RepEAT/')) return;
  const sentinel = () => {
    const t = new EventTarget();
    return Object.assign(t, { released: false, type: 'screen', release: async () => { t.released = true; t.dispatchEvent(new Event('release')); } });
  };
  Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => sentinel() }, configurable: true });
};

export class Film {
  /**
   * @param {object} sc scénario (tutos/scenarios/*.mjs)
   * @param {object} o
   * @param {'render'|'preview'} o.mode  render : toutes les images vers ffmpeg ; preview : quelques images JPEG
   * @param {number} [o.fps]   images par seconde du rendu (240) ; en preview, pas de simulation (60)
   * @param {number[]|number} [o.at]  preview : instants (s) ou intervalle d'échantillonnage
   * @param {string} o.out   dossier de sortie
   */
  constructor(sc, o) {
    this.sc = sc;
    this.mode = o.mode;
    this.fps = o.fps ?? (o.mode === 'render' ? 240 : 60);
    this.at = o.at ?? 0.5;
    this.out = o.out;
    this.rand = rng(sc.seedRandom ?? Number.parseInt(sc.id, 10) * 7919);
    this.frame = 0;
    this.t = 0;
    this.events = [];
    this.captions = [];
    this.rings = [];
    this.ripples = [];
    this.finger = { x: W / 2, y: 600, o: 0, press: 0 };
    this.lastTouch = -10;
    this.cam = { s: 1, cx: W / 2, cy: 426 };
    this.camAnim = null;
    this.dim = 0;
    this.appStyle = { bg: 'rgb(251, 246, 240)', ink: 'rgb(43, 26, 16)' };
    this.shots = [];
  }

  // ---------------------------------------------------------------- mise en place (hors film)
  async open() {
    const sc = this.sc;
    this.start = new Date(sc.clock ?? '2026-12-16T12:05:00+01:00');
    const today = sc.today ?? '2026-12-16';
    this.seed = sc.seed === false ? { rows: [], ids: {} } : seedRows({ today, ...(sc.seed ?? {}) });
    this.server = await startServer();
    this.origin = `http://127.0.0.1:${this.server.address().port}`;
    this.browser = await chromium.launch({ env: { ...process.env, LANG: 'fr_FR.UTF-8', LANGUAGE: 'fr', LC_ALL: 'fr_FR.UTF-8' }, args: ['--lang=fr-FR', '--font-render-hinting=none', '--disable-lcd-text', ...(sc.chromiumArgs ?? [])] });
    this.context = await this.browser.newContext({
      viewport: { width: 1080, height: 1920 },
      deviceScaleFactor: 1,
      hasTouch: true,
      serviceWorkers: 'block',
      locale: 'fr-FR',
      timezoneId: 'Europe/Paris',
      colorScheme: 'light',
      reducedMotion: 'no-preference',
      permissions: sc.permissions ?? [],
    });
    await this.context.clock.install({ time: this.start });
    // Horloge à l'arrêt : seul runFor la fait avancer. Sinon le temps réel s'y ajoute et le rendu, plus lent que
    // l'aperçu, verrait les minuteries de l'app (toasts, détection, délais) partir trop tôt.
    await this.context.clock.pauseAt(this.start.getTime() + 1);
    const user = { id: '7d4a1c52-3e8b-4f6a-9c21-5b0e8d3f4a17', email: 'camille@exemple.fr', ...(sc.user ?? {}) };
    const privacyVersion = /PRIVACY_VERSION = '([^']+)'/.exec(readFileSync(join(ROOT, 'src/cloud/privacy.ts'), 'utf8'))[1];
    this.mock = new MockSupabase({
      user,
      rows: this.seed.rows,
      now: this.start.getTime(),
      privacyVersion,
      householdId: 'c3f0b9e2-6a14-4d7e-8b25-91a7e6d0c4f3',
      ...(typeof sc.server === 'function' ? sc.server(this.seed) : (sc.server ?? {})),
    });
    // Latence simulée en temps virtuel (images du film), identique en aperçu et en rendu.
    this.mock.sleep = async (ms) => {
      const end = this.frame + Math.round((ms / 1000) * this.fps);
      while (this.frame < end) await new Promise((ok) => setTimeout(ok, 5));
    };
    await this.context.route(`${SUPABASE_URL}/**`, (r) => this.mock.handle(r));
    // Rien d'autre ne sort : toute autre origine que le serveur local est refusée.
    await this.context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => (r.request().url().startsWith(SUPABASE_URL) ? r.fallback() : r.abort()));
    await this.context.addInitScript(SYNC_SCRIPT);
    await this.context.addInitScript(DEVICE_SCRIPT);
    // Notifications d'un téléphone : permission à demander, abonnement push simulé (carte Rappel des Réglages).
    await this.context.addInitScript({ content: `(${pushScript})(${JSON.stringify({ title: 'RepEAT', body: 'Pense à valider ta journée.', url: '#/jour', ...sc.push })})` });
    const signedIn = sc.signedIn !== false;
    await this.context.addInitScript(
      ({ session, signedIn, extra }) => {
        if (!location.pathname.startsWith('/RepEAT/')) return;
        if (signedIn && !sessionStorage.getItem('demo-init')) {
          localStorage.setItem('sb-demo-auth-token', JSON.stringify(session));
          sessionStorage.setItem('demo-init', '1');
        }
        for (const [k, v] of Object.entries(extra)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
      },
      { session: this.mock.session(), signedIn, extra: sc.localStorage ?? {} },
    );
    if (sc.initScript) await this.context.addInitScript(sc.initScript);
    this.page = await this.context.newPage();
    this.page.on('pageerror', (e) => console.error(`[${sc.id}] pageerror`, e.message));
    this.page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') console.error(`[${sc.id}] console.${m.type()}`, m.text());
    });
    await this.page.goto(`${this.origin}/stage.html`);
    await this.page.evaluate(() => document.fonts.ready);
    await this.page.evaluate((src) => (document.getElementById('app').src = src), `${this.origin}/RepEAT/#${sc.route ?? '/jour'}`);
    await this.idle(2500, () => this.app()?.url().includes('/RepEAT/'));
    this.cdp = await this.context.newCDPSession(this.page);
    if (sc.ready) await this.until(sc.ready, 15000);
    await this.idle(600);
    if (sc.setup) await sc.setup(this);
    await this.idle(400);
  }

  app() {
    return this.page.frames().find((f) => f.url().includes('/RepEAT/'));
  }

  /** Hors film : fait avancer l'horloge par pas de 50 ms jusqu'à `ms` (et `cond` vraie, si donnée). */
  async idle(ms, cond) {
    for (let t = 0; t < ms || (cond && !(await cond())); t += 50) {
      await this.page.clock.runFor(50);
      await this.page.waitForTimeout(15);
      if (t > 60000) throw new Error('idle : délai dépassé');
    }
  }

  /** Hors film : attend qu'un élément de l'app existe. */
  async until(target, ms = 8000) {
    const loc = this.loc(target);
    for (let t = 0; t < ms; t += 50) {
      if ((await loc.count()) > 0) return;
      await this.page.clock.runFor(50);
      await this.page.waitForTimeout(15);
    }
    throw new Error(`[${this.sc.id}] introuvable : ${String(target)}`);
  }

  loc(target) {
    const app = this.app();
    if (typeof target === 'function') return target(app);
    if (typeof target === 'string') return app.locator(target);
    return target;
  }

  // ---------------------------------------------------------------- sortie
  async begin() {
    mkdirSync(this.out, { recursive: true });
    if (this.mode === 'render') {
      this.videoPath = join(this.out, `${this.sc.slug}.video.mp4`);
      const blur = this.fps / 60;
      const weights = Array(blur).fill(1).join(' ');
      this.ff = spawn(
        'ffmpeg',
        ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(this.fps), '-i', '-',
          '-vf', `tmix=frames=${blur}:weights='${weights}',fps=60,format=yuv420p`,
          '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-profile:v', 'high', '-tune', 'animation', '-movflags', '+faststart', this.videoPath],
        { stdio: ['pipe', 'inherit', 'inherit'] },
      );
      this.ffDone = new Promise((ok, ko) => this.ff.on('close', (c) => (c === 0 ? ok() : ko(new Error(`ffmpeg ${c}`)))));
    } else {
      this.previewDir = join(this.out, `${this.sc.slug}.preview`);
      rmSync(this.previewDir, { recursive: true, force: true });
      mkdirSync(this.previewDir, { recursive: true });
    }
    this.t0 = Date.now();
    this.setupMs = (await this.page.evaluate(() => Date.now())) - this.start.getTime();
  }

  wantShot(t, dt) {
    if (this.mode === 'render') return true;
    if (Array.isArray(this.at)) return this.at.some((a) => a >= t - 1e-9 && a < t + dt - 1e-9);
    return Math.floor((t + 1e-9) / this.at) !== Math.floor((t - dt + 1e-9) / this.at) || t === 0;
  }

  state(t) {
    const sc = this.sc;
    const intro = sc.intro ?? 2.6;
    const s = {};
    // Caméra
    if (this.camAnim) {
      const a = this.camAnim;
      const p = ease.io(clamp((t - a.t0) / a.d));
      this.cam = { s: lerp(a.from.s, a.to.s, p), cx: lerp(a.from.cx, a.to.cx, p), cy: lerp(a.from.cy, a.to.cy, p) };
      if (p >= 1) this.camAnim = null;
    }
    s.cam = this.cam;
    const clock = new Date(this.start.getTime() + (this.setupMs ?? 0) + (this.skipMs ?? 0) + t * 1000);
    s.clock = clock.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }).replace(' ', '');
    s.appBg = this.appStyle.bg;
    // Barre d'état claire sur fond d'app sombre (thème Sombre), couleur par défaut sinon.
    const [r, g, b] = (this.appStyle.bg.match(/\d+(\.\d+)?/g) ?? [255, 255, 255]).map(Number);
    s.statusInk = 0.2126 * r + 0.7152 * g + 0.0722 * b < 128 ? '#f6eee8' : '';
    s.kicker = `<b>${sc.id}</b>${sc.title}`;
    // Sous-titres
    let cur = null, prev = null;
    for (const c of this.captions) {
      if (c.t > t) continue;
      prev = cur;
      cur = c;
    }
    s.caption = { cur: cur && { key: cur.key, html: cur.html, age: t - cur.t }, prev: prev && cur && { key: prev.key, html: prev.html, age: t - cur.t } };
    // Doigt (inactif plus de 0,9 s : il s'efface)
    const f = { ...this.finger };
    if (!this.fingerBusy) f.o *= 1 - ease.out(clamp((t - this.lastTouch - 0.9) / 0.35));
    s.finger = f;
    s.ripples = this.ripples.filter((r) => t - r.t < 0.6).map((r) => ({ x: r.x, y: r.y, age: t - r.t }));
    const ring = this.rings.find((r) => t >= r.t0 && t <= r.t1 + 0.3);
    s.ring = ring && { ...ring.rect, radius: ring.radius, age: t - ring.t0, o: Math.min(ease.out(clamp((t - ring.t0) / 0.25)), 1 - clamp((t - ring.t1) / 0.3)) };
    s.dim = this.dim;
    if (this.menu && (this.menu.t1 === undefined || t - this.menu.t1 < 0.25)) {
      const m = this.menu;
      s.menu = { x: m.x, y: m.y, w: m.w, options: m.options, sel: m.sel, hl: m.hl, age: t - m.t0, out: m.t1 === undefined ? undefined : t - m.t1 };
    }
    // Intro : carte seule, puis le téléphone monte pendant que la carte s'efface.
    const pi = clamp((t - (intro - 0.75)) / 0.75);
    s.intro = { pill: sc.pill ?? `Tuto ${sc.id}`, title: sc.title, sub: sc.goal, age: t, o: 1 - ease.io(pi), lift: 80 * ease.io(pi) };
    const pe = ease.out(pi);
    let phone = { y: lerp(360, 0, pe), s: lerp(0.92, 1, pe), o: clamp(pi * 1.6) };
    let capO = clamp((t - intro + 0.2) / 0.4);
    // Fin
    if (this.outroAt !== undefined && t >= this.outroAt) {
      const po = clamp((t - this.outroAt) / 0.6);
      s.outro = { title: sc.outro?.title ?? 'À toi de jouer !', sub: sc.outro?.sub ?? '', age: t - this.outroAt - 0.25, o: ease.io(po) };
      phone = { y: lerp(0, -40, ease.io(po)), s: lerp(1, 0.96, ease.io(po)), o: 1 };
      capO *= 1 - ease.io(po);
    }
    s.phone = phone;
    s.capO = capO;
    return s;
  }

  /** Une image : horloge avancée d'un pas, état de la scène, animations de l'app placées, capture. */
  async step() {
    const dt = 1 / this.fps;
    if (this.frame > 0) {
      const ms = Math.round(this.frame * 1000 / this.fps) - Math.round((this.frame - 1) * 1000 / this.fps);
      await this.page.clock.runFor(ms);
    }
    const t = this.frame / this.fps;
    this.t = t;
    const st = this.state(t);
    this.appStyle = await this.page.evaluate((s) => {
      window.render(s);
      const w = document.getElementById('app').contentWindow;
      return w.__sync ? w.__sync() : null;
    }, st) ?? this.appStyle;
    if (this.wantShot(t, dt)) {
      const { data } = await this.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: this.mode === 'render' ? 93 : 80, optimizeForSpeed: true });
      const buf = Buffer.from(data, 'base64');
      if (this.mode === 'render') {
        if (!this.ff.stdin.write(buf)) await new Promise((ok) => this.ff.stdin.once('drain', ok));
      } else {
        const name = `t${t.toFixed(2).padStart(6, '0')}.jpg`;
        writeFileSync(join(this.previewDir, name), buf);
        this.shots.push(name);
      }
    }
    this.frame++;
    if (this.frame % (this.fps * 5) === 0) {
      const rt = (Date.now() - this.t0) / 1000;
      console.log(`[${this.sc.id}] ${t.toFixed(1)} s  (${(this.frame / rt).toFixed(1)} i/s)`);
    }
  }

  /** Images jusqu'à l'instant t (s) ; `each(t)` met l'état à jour avant chaque image. */
  async until_t(tEnd, each) {
    while (this.frame / this.fps < tEnd - 1e-9) {
      each?.(this.frame / this.fps);
      await this.step();
    }
  }

  get now() {
    return this.frame / this.fps;
  }

  // ---------------------------------------------------------------- actions du scénario
  /** Laisse passer `s` secondes (l'app vit : chargements, animations). */
  async wait(s) {
    await this.until_t(this.now + s);
  }

  /** Nouveau sous-titre ; `hold` : temps de lecture laissé avant l'action suivante (défaut selon la longueur). */
  async say(html, hold) {
    const words = html.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
    this.captions.push({ t: this.now, html, key: `${this.captions.length}` });
    this.events.push({ t: this.now, type: 'caption' });
    await this.wait(hold ?? Math.max(1.3, 0.55 + words * 0.24));
  }

  /** Rectangle logique d'un élément de l'app (pixels de l'iframe). */
  async rect(target) {
    const loc = this.loc(target);
    const n = await loc.count();
    if (n === 0) throw new Error(`[${this.sc.id}] introuvable : ${String(target)}`);
    if (n > 1) throw new Error(`[${this.sc.id}] ${n} éléments pour : ${String(target)}`);
    return loc.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    });
  }

  /** Amène un élément dans la zone visible par un glissement du doigt, si besoin. */
  async reveal(target, { margin = 90, at = 0.42 } = {}) {
    const r = await this.rect(target);
    // Feuilles du bas : le conteneur qui défile est l'ancêtre défilant le plus proche.
    const info = await this.loc(target).evaluate((el) => {
      // Élément fixe (barre d'onglets) : toujours visible, rien à faire défiler.
      for (let q = el; q && q !== document.body; q = q.parentElement) {
        const cs = getComputedStyle(q);
        if (q !== el && /(auto|scroll)/.test(cs.overflowY) && q.scrollHeight > q.clientHeight + 1) break;
        if (cs.position === 'fixed') return { fixed: true };
      }
      let p = el.parentElement;
      while (p && p !== document.body) {
        const cs = getComputedStyle(p);
        if (/(auto|scroll)/.test(cs.overflowY) && p.scrollHeight > p.clientHeight + 1) break;
        p = p.parentElement;
      }
      const sc = p && p !== document.body ? p : document.scrollingElement;
      const box = sc === document.scrollingElement ? { top: 0, bottom: innerHeight } : sc.getBoundingClientRect();
      if (sc !== document.scrollingElement) sc.setAttribute('data-tuto-scroll', '1');
      return { doc: sc === document.scrollingElement, top: box.top, bottom: box.bottom, scrollTop: sc.scrollTop, max: sc.scrollHeight - sc.clientHeight };
    });
    if (info.fixed) return;
    const top = info.top + margin * 0.6, bottom = Math.min(info.bottom, VIEW_H) - margin;
    if (r.y >= top && r.y + r.h <= bottom) return;
    const want = info.top + (Math.min(info.bottom, VIEW_H) - info.top) * at - r.h / 2;
    const delta = clamp(r.y - want, -info.scrollTop, info.max - info.scrollTop);
    if (Math.abs(delta) < 4) return;
    await this.scroll(delta, info.doc ? null : '[data-tuto-scroll="1"]');
  }

  /** Défilement de `dy` pixels logiques (positif : vers le bas du contenu), geste du doigt compris. */
  async scroll(dy, container = null, { dur } = {}) {
    // Un cerclage ne suit pas le contenu : il s'efface dès que la page défile.
    for (const r of this.rings) if (r.t1 > this.now) r.t1 = Math.max(r.t0, this.now);
    const d = dur ?? clamp(0.55 + Math.abs(dy) / 900, 0.6, 1.25);
    const from = await this.app().evaluate((sel) => (sel ? document.querySelector(sel) : document.scrollingElement).scrollTop, container);
    // Geste : le doigt pose, glisse (contenu collé au doigt), puis relâche ; l'élan finit le défilement.
    const swipe = clamp(Math.abs(dy) * 0.55, 60, 260) * Math.sign(dy);
    const x0 = W * (0.58 + this.rand() * 0.1), y0 = dy > 0 ? 560 : 260;
    await this.approach(x0, y0, 0.32);
    const t0 = this.now;
    this.fingerBusy = true;
    this.events.push({ t: t0, type: 'swipe' });
    const contact = 0.42 * d;
    await this.until_t(t0 + d, (t) => {
      const p = clamp((t - t0) / d);
      const q = clamp((t - t0) / contact);
      this.finger.press = q < 1 ? Math.min(1, q * 6) * 0.7 : Math.max(0, 0.7 - (t - t0 - contact) * 6);
      this.finger.y = y0 - swipe * ease.io(q);
      this.finger.x = x0 - swipe * 0.08 * ease.io(q);
      if (q >= 1) this.finger.o = Math.max(0, 1 - (t - t0 - contact) * 4);
      this.pendingScroll = from + dy * (p < 0.42 ? 0.5 * ease.io(p / 0.42) : 0.5 + 0.5 * ease.outQuint((p - 0.42) / 0.58));
    });
    this.fingerBusy = false;
    this.pendingScroll = undefined;
    this.lastTouch = this.now - 1;
  }

  /** Le doigt vient au point logique (x, y), sans toucher. */
  async approach(x, y, minDur = 0) {
    const f = this.finger;
    const visible = f.o > 0.05 && this.now - this.lastTouch < 1.15;
    const from = visible ? { x: f.x, y: f.y } : { x: x + 46 + this.rand() * 30, y: y + 150 + this.rand() * 40 };
    const dist = Math.hypot(x - from.x, y - from.y);
    const d = Math.max(minDur, clamp(0.3 + 0.11 * Math.log2(1 + dist / 30), 0.34, 0.85));
    // Trajet légèrement courbe, comme un pouce.
    const nx = -(y - from.y) / (dist || 1), ny = (x - from.x) / (dist || 1);
    const bulge = dist * (0.06 + this.rand() * 0.08) * (this.rand() < 0.5 ? -1 : 1);
    const c1 = { x: from.x + (x - from.x) * 0.3 + nx * bulge, y: from.y + (y - from.y) * 0.3 + ny * bulge };
    const c2 = { x: from.x + (x - from.x) * 0.75 + nx * bulge * 0.6, y: from.y + (y - from.y) * 0.75 + ny * bulge * 0.6 };
    const o0 = visible ? f.o : 0;
    const t0 = this.now;
    this.fingerBusy = true;
    await this.until_t(t0 + d, (t) => {
      const u = ease.mj(clamp((t - t0) / d));
      const a = 1 - u;
      f.x = a * a * a * from.x + 3 * a * a * u * c1.x + 3 * a * u * u * c2.x + u * u * u * x;
      f.y = a * a * a * from.y + 3 * a * a * u * c1.y + 3 * a * u * u * c2.y + u * u * u * y;
      f.o = visible ? Math.max(o0, Math.min(1, o0 + (t - t0) * 6)) : ease.out(clamp((t - t0) / (d * 0.6)));
      f.press = 0;
    });
    f.o = 1;
    this.fingerBusy = false;
    this.lastTouch = this.now;
  }

  /** Point visé dans un élément : près du centre, jamais au pixel près. */
  aim(r, where) {
    if (where) return { x: r.x + r.w * where[0], y: r.y + r.h * where[1] };
    const jx = (this.rand() - 0.5) * Math.min(0.3, 24 / Math.max(r.w, 1));
    const jy = (this.rand() - 0.5) * Math.min(0.3, 10 / Math.max(r.h, 1));
    return { x: r.x + r.w * (0.5 + jx), y: r.y + r.h * (0.5 + jy) };
  }

  /** Touche un élément de l'app : le doigt y va, appuie, l'app reçoit un vrai toucher. */
  async tap(target, { where, pause = 0.28, reveal = true, dispatch = true } = {}) {
    if (reveal) await this.reveal(target);
    let r = await this.rect(target);
    let p = this.aim(r, where);
    await this.approach(p.x, p.y);
    // L'app a pu bouger la cible pendant l'approche (liste réordonnée, feuille qui défile) : on la remesure et le
    // doigt se recale avant d'appuyer.
    for (let i = 0; i < 3; i++) {
      if (reveal) await this.reveal(target);
      const r2 = await this.rect(target);
      if (Math.abs(r2.x - r.x) < 3 && Math.abs(r2.y - r.y) < 3 && Math.abs(r2.w - r.w) < 3 && Math.abs(r2.h - r.h) < 3) break;
      r = r2;
      p = this.aim(r, where);
      await this.approach(p.x, p.y, 0.22);
    }
    // Le toucher change l'écran (feuille, navigation) : un cerclage en cours s'efface.
    for (const g of this.rings) if (g.t1 > this.now) g.t1 = Math.max(g.t0, this.now);
    await this.press(p.x, p.y, { dispatch });
    await this.wait(pause);
  }

  /**
   * Choisit une option d'une liste déroulante : toucher du champ, menu dessiné par la scène (le menu natif n'est pas
   * rendu sans fenêtre), toucher de l'option, puis sélection réelle dans l'app.
   */
  async choose(target, label, { maxItems = 7 } = {}) {
    // Pas de vrai toucher : Chromium sans fenêtre peindrait son menu natif dans la page.
    await this.tap(target, { pause: 0.05, dispatch: false });
    const loc = this.loc(target);
    await loc.focus();
    const { options, sel } = await loc.evaluate((el) => ({ options: [...el.options].map((o) => o.textContent.trim()), sel: el.selectedIndex }));
    const want = options.findIndex((o) => (label instanceof RegExp ? label.test(o) : o === label));
    if (want < 0) throw new Error(`[${this.sc.id}] option absente : ${label} (${options.join(' | ')})`);
    // Fenêtre d'au plus maxItems options autour de l'option voulue.
    let from = 0;
    if (options.length > maxItems) from = clamp(want - Math.floor(maxItems / 2), 0, options.length - maxItems);
    const shown = options.slice(from, from + maxItems);
    const r = await this.rect(target);
    const w = Math.max(r.w, 200), h = shown.length * 44;
    const x = clamp(r.x + r.w - w, 10, W - w - 10);
    const y = r.y + r.h + 6 + h < VIEW_H - 20 ? r.y + r.h + 6 : Math.max(10, r.y - h - 6);
    this.menu = { x, y, w, options: shown, sel: sel - from, hl: -1, t0: this.now };
    await this.wait(0.45);
    const iy = y + (want - from) * 44 + 22;
    await this.approach(x + Math.min(w * 0.4, 110), iy);
    this.menu.hl = want - from;
    await this.press(x + Math.min(w * 0.4, 110), iy, { dispatch: false });
    this.menu.sel = want - from;
    await loc.selectOption({ index: want });
    await this.page.waitForTimeout(60);
    await this.wait(0.12);
    this.menu.t1 = this.now;
    await this.wait(0.3);
    this.menu = null;
  }

  /** Remplit un champ date ou heure : toucher, puis la valeur s'affiche (le sélecteur natif n'est pas rendu). */
  async setValue(target, value) {
    await this.tap(target, { pause: 0.15 });
    await this.loc(target).fill(value);
    await this.page.waitForTimeout(60);
    await this.wait(0.35);
  }

  async press(x, y, { dispatch = true } = {}) {
    const f = this.finger;
    this.fingerBusy = true;
    const t0 = this.now;
    await this.until_t(t0 + 0.09, (t) => (f.press = ease.out(clamp((t - t0) / 0.09))));
    if (dispatch) await this.touch(x, y);
    this.ripples.push({ x, y, t: this.now });
    this.events.push({ t: this.now, type: 'tap' });
    const t1 = this.now;
    await this.until_t(t1 + 0.12, (t) => (f.press = 1 - ease.out(clamp((t - t1) / 0.12))));
    this.fingerBusy = false;
    this.lastTouch = this.now;
  }

  async touch(x, y) {
    const pt = await this.page.evaluate(({ x, y }) => window.toPage(x, y), { x, y });
    // Le navigateur produit le clic du toucher avec un délai réel variable : on l'attend, pour que l'app réagisse
    // à la même image quel que soit le mode de rendu.
    const clicks = await this.app().evaluate(() => document.__clicks ?? 0);
    await this.page.touchscreen.tap(pt.x, pt.y);
    for (let i = 0; i < 50 && (await this.app().evaluate(() => document.__clicks ?? 0)) === clicks; i++) await this.page.waitForTimeout(10);
    await this.page.waitForTimeout(60); // l'app traite le toucher (IndexedDB, rendu) avant l'image suivante
  }

  /** Saisie au clavier dans le champ actif, au rythme d'une personne. */
  async type(text, { speed = 1 } = {}) {
    for (const ch of text) {
      const gap = (ch === ' ' ? 0.16 : 0.075) + this.rand() * 0.07;
      await this.wait(gap / speed);
      await this.page.keyboard.type(ch);
      this.events.push({ t: this.now, type: 'key' });
      await this.page.waitForTimeout(20);
    }
    this.lastTouch = Math.max(this.lastTouch, this.now - 0.5);
  }

  /** Efface le champ actif (sélection puis suppression), comme un appui long. */
  async clear() {
    await this.page.keyboard.press('ControlOrMeta+A');
    await this.page.keyboard.press('Backspace');
    this.events.push({ t: this.now, type: 'key' });
    await this.page.waitForTimeout(30);
  }

  /** Repère doré autour d'un élément pendant `dur` secondes (sans attendre). */
  async ring(target, dur = 1.6, { radius, pad = 0 } = {}) {
    const r = await this.rect(target);
    this.rings.push({ rect: { x: r.x - pad, y: r.y - pad, w: r.w + 2 * pad, h: r.h + 2 * pad }, radius, t0: this.now, t1: this.now + dur });
  }

  /** Caméra : zoom `s` sur un point d'un élément (`anchor`, fractions de sa taille), ou retour au plan large (null). */
  async zoom(target, s = 1.3, d = 0.8, { anchor = [0.5, 0.5] } = {}) {
    let to = { s: 1, cx: W / 2, cy: 426 };
    if (target && s !== 1) {
      const r = await this.rect(target);
      // L'élément reste entier à l'écran : zoom borné par sa largeur, centre décalé si besoin.
      const z = Math.min(s, W / (r.w + 20));
      const half = W / z / 2;
      const cx = clamp(r.x + r.w * anchor[0], r.x + r.w + 10 - half, r.x - 10 + half);
      to = { s: z, cx, cy: r.y + r.h * anchor[1] };
    }
    this.camAnim = { from: { ...this.cam }, to, t0: this.now, d };
  }

  /** Action directe sur l'app, sans geste (navigation, sélection d'option…). */
  /** Saut dans le temps (« plus tard… ») : l'horloge de la page avance de `ms` d'un coup, minuteries échues comprises. */
  async skip(ms) {
    await this.page.clock.fastForward(ms);
    this.skipMs = (this.skipMs ?? 0) + ms;
  }

  async act(fn) {
    await fn(this.app(), this);
    await this.page.waitForTimeout(60);
  }

  sfx(type) {
    this.events.push({ t: this.now, type });
  }

  // ---------------------------------------------------------------- film complet
  async run() {
    await this.open();
    await this.begin();
    const sc = this.sc;
    const intro = sc.intro ?? 2.6;
    this.events.push({ t: 0, type: 'intro' });
    // Défilement animé : appliqué avant chaque image (voir scroll()).
    const step = this.step.bind(this);
    this.step = async () => {
      if (this.pendingScroll !== undefined) {
        await this.app().evaluate(({ y, sel }) => ((sel ? document.querySelector(sel) : document.scrollingElement).scrollTop = y), {
          y: this.pendingScroll,
          sel: this.scrollSel ?? null,
        });
      }
      await step();
    };
    const scroll = this.scroll.bind(this);
    this.scroll = async (dy, container = null, o) => {
      this.scrollSel = container;
      await scroll(dy, container, o);
      this.scrollSel = null;
    };
    await this.wait(intro);
    try {
      await sc.play(this);
    } catch (e) {
      // Échec : capture de l'état pour le diagnostic, vidéo partielle supprimée.
      await this.page.screenshot({ path: join(this.out, `${sc.slug}.fail.png`) }).catch(() => {});
      this.ff?.kill('SIGKILL');
      if (this.videoPath) rmSync(this.videoPath, { force: true });
      await this.browser.close();
      this.server.close();
      throw e;
    }
    await this.wait(0.6);
    this.outroAt = this.now;
    this.events.push({ t: this.now, type: 'outro' });
    await this.wait(sc.outroDur ?? 2.8);
    const duration = this.now;
    if (this.mode === 'render') {
      this.ff.stdin.end();
      await this.ffDone;
    }
    writeFileSync(join(this.out, `${sc.slug}.events.json`), JSON.stringify({ duration, events: this.events }, null, 1));
    if (this.mock.unknown.length) console.warn(`[${sc.id}] appels non simulés :`, [...new Set(this.mock.unknown)].join(', '));
    await this.browser.close();
    this.server.close();
    return { duration, shots: this.shots, previewDir: this.previewDir, videoPath: this.videoPath };
  }
}
