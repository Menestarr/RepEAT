// Rendu image par image du film (promo/index.html) : chaque image est renderAt(i / FPS), capturée en 1080x1920.
// Usage : node promo/render.mjs [--fps 240] [--at 12.5,16.6]   (--at : aperçus JPEG seulement, dans promo/build/preview)
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(HERE, '..');
const BUILD = join(HERE, 'build');
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const FPS = Number(arg('--fps') ?? 240);
const AT = arg('--at')?.split(',').map(Number);

const TYPES = { '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2', '.js': 'text/javascript' };
const server = createServer((req, res) => {
  const path = normalize(join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!path.startsWith(ROOT)) return res.writeHead(403).end();
  try {
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(readFileSync(path));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const url = `http://127.0.0.1:${server.address().port}/promo/index.html`;

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1080, height: 1920 } })).newPage();
page.on('pageerror', (e) => console.error('pageerror', e.message));
await page.goto(url);
await page.evaluate(() => document.fonts.ready);
const cdp = await page.context().newCDPSession(page);
const shot = async (t) => {
  await page.evaluate((t) => window.renderAt(t), t);
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 95 });
  return Buffer.from(data, 'base64');
};

if (AT) {
  const out = join(BUILD, 'preview');
  mkdirSync(out, { recursive: true });
  for (const t of AT) writeFileSync(join(out, `t${t.toFixed(2)}.jpg`), await shot(t));
  console.log(`${AT.length} aperçus dans ${out}`);
} else {
  const out = join(BUILD, 'frames');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const n = Math.round((await page.evaluate(() => window.DURATION)) * FPS);
  const t0 = Date.now();
  for (let i = 0; i < n; i++) {
    writeFileSync(join(out, `f${String(i).padStart(5, '0')}.jpg`), await shot(i / FPS));
    if (i % 1200 === 0) console.log(`${i} / ${n}  ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  console.log(`${n} images à ${FPS} i/s en ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
await browser.close();
server.close();
