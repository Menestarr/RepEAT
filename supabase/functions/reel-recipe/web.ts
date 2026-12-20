/**
 * Import d'une recette depuis une page web quelconque (SPEC v1.20) : Marmiton, 750g, blog… Module pur, sans API Deno,
 * partagé par l'Edge Function `reel-recipe`, le client et les tests.
 *
 * La page est lue par l'acteur Apify `apify~cheerio-scraper` (aucune requête du serveur vers le site), qui renvoie les
 * blocs JSON-LD et le texte de la page (`PAGE_FUNCTION`). La recette structurée schema.org/Recipe est préférée ; à
 * défaut, le texte de la page est confié au modèle.
 */
import { cleanText, isCover, parseReelLink, record, type ReelCover, type ReelLink, type ReelSource } from './reel.ts';

/** Même borne que le lien de la préparation d'une recette (`MAX_SOURCE_URL`, src/domain/sourceUrl.ts). */
export const MAX_WEB_URL = 500;
/** Contenu envoyé au modèle (recette structurée ou texte de la page). */
export const MAX_PAGE_CONTENT = 20_000;
/** Texte de la page retenu quand elle ne publie pas de recette structurée. */
export const MAX_PAGE_TEXT = 15_000;
/** En dessous : page vide ou rendue par JavaScript (non lisible sans navigateur). */
export const MIN_PAGE_TEXT = 80;
const MAX_INGREDIENTS = 60;
const MAX_INSTRUCTIONS = 4_000;
const MAX_LD_SCRIPTS = 20;
/** Image de la recette téléchargée par l'acteur (v1.24) : au-delà, ignorée. */
export const MAX_WEB_IMAGE_BYTES = 1_500_000;
const MAX_WEB_IMAGE_B64 = Math.ceil(MAX_WEB_IMAGE_BYTES / 3) * 4;
/** Délai du téléchargement de l'image par l'acteur, en millisecondes. */
const WEB_IMAGE_TIMEOUT_MS = 8_000;

/** Lien d'une page web : canonique (HTTPS, sans fragment ni paramètres de suivi). */
export type WebLink = { kind: 'page'; platform: 'web'; url: string };
/** Lien collé : publication Instagram ou TikTok (`parseReelLink`), sinon page web. */
export type ImportLink = ReelLink | WebLink;

/** Paramètres de suivi retirés du lien canonique (clé du cache et lien de la préparation). */
const TRACKING = /^(utm_[a-z0-9_]+|fbclid|gclid|gclsrc|dclid|gbraid|wbraid|msclkid|yclid|mc_cid|mc_eid|igshid|igsh|_ga|_gl|_hsenc|_hsmi|mkt_tok|xtor)$/i;
/** Domaines de premier niveau réservés ou internes : jamais une page publique. */
const RESERVED_TLDS = new Set(['localhost', 'local', 'internal', 'test', 'example', 'invalid', 'onion', 'arpa', 'lan', 'home', 'corp', 'intranet']);
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
/** Plateformes vidéo : leurs liens non reconnus ne sont pas traités comme des pages web. */
const VIDEO_DOMAINS = ['instagram.com', 'instagr.am', 'tiktok.com'];

function under(host: string, domains: readonly string[]): boolean {
  return domains.some((d) => host === d || host.endsWith(`.${d}`));
}

/** Nom d'hôte public : au moins deux étiquettes, domaine de premier niveau alphabétique (pas d'adresse IP). */
export function isPublicHost(host: string): boolean {
  if (host.length > 253) return false;
  const labels = host.split('.');
  const tld = labels[labels.length - 1]!;
  return labels.length >= 2 && labels.every((l) => LABEL.test(l)) && TLD.test(tld) && !RESERVED_TLDS.has(tld);
}

/** Requête sans paramètres de suivi, encodage d'origine conservé (pas de réécriture par URLSearchParams). */
function stripTracking(search: string): string {
  if (search.length <= 1) return '';
  const kept = search
    .slice(1)
    .split('&')
    .filter((p) => {
      if (p === '') return false;
      const key = p.split('=')[0]!;
      try {
        return !TRACKING.test(decodeURIComponent(key.replace(/\+/g, ' ')));
      } catch {
        return true;
      }
    });
  return kept.length > 0 ? `?${kept.join('&')}` : '';
}

function webLinkOf(raw: string): WebLink | null {
  if (!/^(https?:\/\/|www\.)/i.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  // http : lu en HTTPS (le lien est affiché et ouvert depuis l'app, toujours en HTTPS).
  if (u.protocol === 'http:') u.protocol = 'https:';
  if (u.protocol !== 'https:' || u.username || u.password || u.port !== '') return null;
  const host = u.hostname.toLowerCase();
  if (!isPublicHost(host) || under(host, VIDEO_DOMAINS)) return null;
  const url = `https://${host}${u.pathname}${stripTracking(u.search)}`;
  return url.length <= MAX_WEB_URL ? { kind: 'page', platform: 'web', url } : null;
}

/**
 * Premier lien de page web d'un texte collé (`https://`, `http://` ou `www.`). Liens d'Instagram et de TikTok exclus :
 * ils passent par `parseReelLink`, ou sont refusés.
 */
export function parseWebLink(text: string): WebLink | null {
  for (const word of text.split(/[\s<>"'`()[\]{}]+/)) {
    const link = webLinkOf(word.replace(/[.,;:!?]+$/, ''));
    if (link) return link;
  }
  return null;
}

/** Lien d'import : reel Instagram ou vidéo TikTok d'abord, sinon page web. */
export function parseImportLink(text: string): ImportLink | null {
  return parseReelLink(text) ?? parseWebLink(text);
}

/** Identifiant d'une page web dans le cache : SHA-256 du lien canonique, en hexadécimal. */
export async function webCode(url: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- Acteur Apify ----------

/** Marque des éléments produits par `PAGE_FUNCTION` (un autre acteur configuré doit renvoyer la même forme). */
export const PAGE_FORMAT = 'repeat-page-1';

/**
 * Fonction exécutée par `apify~cheerio-scraper` (Node.js, Cheerio) sur la page : blocs JSON-LD bruts, titres, nom du
 * site, texte lisible (scripts, styles, menus et pieds de page retirés ; plus long bloc d'au moins 200 caractères parmi la
 * recette en microdonnées, `article`, `main`, sinon `body`). Le serveur lit le résultat de façon défensive
 * (`normalizeWebItems`).
 */
export const PAGE_FUNCTION = `async function pageFunction(context) {
  const { $, request, response } = context;
  const status = response && typeof response.status === 'number' ? response.status : null;
  const loadedUrl = request.loadedUrl || request.url;
  if (!$) return { format: '${PAGE_FORMAT}', html: false, status, loadedUrl };
  const ldjson = [];
  $('script[type="application/ld+json"]').each((i, el) => {
    if (ldjson.length < ${MAX_LD_SCRIPTS}) ldjson.push(($(el).html() || '').slice(0, 200000));
  });
  const meta = (name) =>
    ($('meta[property="' + name + '"]').attr('content') || $('meta[name="' + name + '"]').attr('content') || '').trim().slice(0, 300);
  const title = $('title').first().text().trim().slice(0, 300);
  const ogTitle = meta('og:title');
  const siteName = meta('og:site_name');
  $('script, style, noscript, template, svg, iframe, nav, footer, form, button, select').remove();
  $('header').filter((i, el) => $(el).closest('article, main').length === 0).remove();
  $('br').replaceWith('\\n');
  $('td, th').append(' ');
  $('p, li, h1, h2, h3, h4, h5, h6, tr, dt, dd, div, section, article, blockquote, figcaption, pre, ul, ol, table').append('\\n');
  let root = null;
  for (const sel of ['[itemtype*="schema.org/Recipe"]', 'article', 'main', '[role="main"]', 'body']) {
    let best = null;
    let bestLength = 0;
    $(sel).each((i, el) => {
      const length = $(el).text().trim().length;
      if (length > bestLength) {
        best = $(el);
        bestLength = length;
      }
    });
    if (best && bestLength >= 200) {
      root = best;
      break;
    }
  }
  const raw = (root || ($('body').length ? $('body') : $.root())).text();
  const text = raw
    .replace(/\\r/g, '')
    .replace(/[^\\S\\n]+/g, ' ')
    .replace(/ ?\\n ?/g, '\\n')
    .replace(/\\n{2,}/g, '\\n')
    .trim()
    .slice(0, 40000);
  const pickUrl = (v) => {
    if (!v) return null;
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) {
      for (const x of v) {
        const u = pickUrl(x);
        if (u) return u;
      }
      return null;
    }
    return typeof v === 'object' ? pickUrl(v.url || v.contentUrl || null) : null;
  };
  const recipeImage = (node, depth) => {
    if (!node || depth > 6) return null;
    if (Array.isArray(node)) {
      for (const n of node) {
        const u = recipeImage(n, depth + 1);
        if (u) return u;
      }
      return null;
    }
    if (typeof node !== 'object') return null;
    const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
    if (types.includes('Recipe')) {
      const u = pickUrl(node.image);
      if (u) return u;
    }
    for (const key of Object.keys(node)) {
      if (key === 'image') continue;
      const v = node[key];
      if (v && typeof v === 'object') {
        const u = recipeImage(v, depth + 1);
        if (u) return u;
      }
    }
    return null;
  };
  let imageUrl = null;
  for (const raw of ldjson) {
    try {
      imageUrl = recipeImage(JSON.parse(raw), 0);
    } catch (e) {
      imageUrl = null;
    }
    if (imageUrl) break;
  }
  const metaUrl = (name) =>
    ($('meta[property="' + name + '"]').attr('content') || $('meta[name="' + name + '"]').attr('content') || '').trim().slice(0, 2000);
  imageUrl = imageUrl || metaUrl('og:image') || metaUrl('twitter:image') || null;
  let image = null;
  if (imageUrl && typeof context.sendRequest === 'function') {
    try {
      const u = new URL(imageUrl, loadedUrl);
      if (u.protocol === 'https:' && !u.username && !u.password) {
        const res = await context.sendRequest({ url: u.href, method: 'GET', responseType: 'buffer', timeout: { request: ${WEB_IMAGE_TIMEOUT_MS} } });
        const headers = (res && res.headers) || {};
        const type = String(headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        const body = res && res.body;
        if (res.statusCode === 200 && ['image/jpeg', 'image/png', 'image/webp'].includes(type) && body && body.length > 0 && body.length <= ${MAX_WEB_IMAGE_BYTES}) {
          image = { type, data: Buffer.from(body).toString('base64') };
        }
      }
    } catch (e) {
      image = null;
    }
  }
  return { format: '${PAGE_FORMAT}', html: true, status, loadedUrl, title, ogTitle, siteName, ldjson, text, image };
}`;

/**
 * Entrée de `apify~cheerio-scraper` (schéma d'entrée lu dans le dépôt apify/actor-scraper) : une seule page, aucun lien
 * suivi, une nouvelle tentative, proxy d'Apify.
 */
export function webActorInput(url: string): Record<string, unknown> {
  return {
    startUrls: [{ url }],
    pageFunction: PAGE_FUNCTION,
    proxyConfiguration: { useApifyProxy: true },
    linkSelector: '',
    maxPagesPerCrawl: 1,
    maxRequestRetries: 1,
    maxConcurrency: 1,
    pageLoadTimeoutSecs: 25,
    // Image de la recette téléchargée dans la fonction de page (v1.24) : 8 s au plus, en plus de la lecture.
    pageFunctionTimeoutSecs: 25,
  };
}

// ---------- Lecture de la page ----------

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  eacute: 'é',
  egrave: 'è',
  ecirc: 'ê',
  euml: 'ë',
  agrave: 'à',
  acirc: 'â',
  auml: 'ä',
  ccedil: 'ç',
  icirc: 'î',
  iuml: 'ï',
  ocirc: 'ô',
  ouml: 'ö',
  ucirc: 'û',
  ugrave: 'ù',
  uuml: 'ü',
  oelig: 'œ',
  aelig: 'æ',
  Eacute: 'É',
  Egrave: 'È',
  Ecirc: 'Ê',
  Agrave: 'À',
  Ccedil: 'Ç',
  OElig: 'Œ',
  deg: '°',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  hellip: '…',
  ndash: '–',
  mdash: '—',
  times: '×',
  middot: '·',
  euro: '€',
};

/** Entités HTML des textes JSON-LD (certains sites les y laissent) : numériques, et les plus courantes en français. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8}[0-9]{0,2});/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : m;
    }
    return NAMED[e] ?? m;
  });
}

/** Texte d'une valeur JSON-LD : balises retirées, entités décodées, espaces réduits. */
function ldText(v: unknown, max: number): string {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') return '';
  return cleanText(decodeEntities(v.replace(/<[^>]*>/g, ' ')), max);
}

function ldTexts(v: unknown, max: number, limit: number): string[] {
  const values = Array.isArray(v) ? v : [v];
  return values
    .slice(0, limit * 2)
    .map((x) => ldText(x, max))
    .filter(Boolean)
    .slice(0, limit);
}

/** Bloc JSON-LD analysé ; enveloppes de commentaire et caractères de contrôle (JSON invalide fréquent) tolérés. */
function parseJsonLd(s: string): unknown {
  const t = s
    .trim()
    .replace(/^<!--|-->$/g, '')
    .replace(/^<!\[CDATA\[|\]\]>$/g, '')
    .trim();
  try {
    return JSON.parse(t);
  } catch {
    try {
      // eslint-disable-next-line no-control-regex
      return JSON.parse(t.replace(/[\u0000-\u001F]+/g, ' '));
    } catch {
      return null;
    }
  }
}

function isRecipeType(t: unknown): boolean {
  return (Array.isArray(t) ? t : [t]).some((x) => typeof x === 'string' && /(^|[/#:])Recipe$/.test(x));
}

/** Recettes schema.org d'un bloc, en largeur d'abord (`@graph`, `mainEntity` avant les recettes liées imbriquées). */
function recipesIn(root: unknown): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const queue: { v: unknown; depth: number }[] = [{ v: root, depth: 0 }];
  for (let seen = 0; queue.length > 0 && seen < 2_000; seen++) {
    const { v, depth } = queue.shift()!;
    if (depth > 6) continue;
    if (Array.isArray(v)) {
      for (const x of v.slice(0, 200)) queue.push({ v: x, depth: depth + 1 });
      continue;
    }
    const o = record(v);
    if (!o) continue;
    if (isRecipeType(o['@type'])) out.push(o);
    for (const x of Object.values(o)) if (typeof x === 'object' && x !== null) queue.push({ v: x, depth: depth + 1 });
  }
  return out;
}

function steps(v: unknown, out: string[], depth = 0): void {
  if (out.length >= 60 || depth > 4) return;
  if (typeof v === 'string') {
    for (const line of decodeEntities(v.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ' ')).split(/\n+/)) {
      const t = cleanText(line, 1_000);
      if (t) out.push(t);
    }
    return;
  }
  if (Array.isArray(v)) {
    for (const x of v.slice(0, 60)) steps(x, out, depth + 1);
    return;
  }
  const o = record(v);
  if (!o) return;
  if (o.itemListElement !== undefined) {
    const name = ldText(o.name, 120);
    if (name) out.push(`${name} :`);
    steps(o.itemListElement, out, depth + 1);
    return;
  }
  const t = ldText(o.text ?? o.name, 1_000);
  if (t) out.push(t);
}

export type JsonLdRecipe = {
  name: string;
  /** Rendement tel qu'écrit (« 4 personnes ») ; vide si absent. */
  yield: string;
  description: string;
  ingredients: string[];
  instructions: string[];
};

/** Première recette schema.org/Recipe avec des ingrédients parmi les blocs JSON-LD de la page ; null sinon. */
export function recipeFromJsonLd(scripts: readonly string[]): JsonLdRecipe | null {
  for (const s of scripts.slice(0, MAX_LD_SCRIPTS)) {
    for (const r of recipesIn(parseJsonLd(s))) {
      const ingredients = ldTexts(r.recipeIngredient ?? r.ingredients, 200, MAX_INGREDIENTS);
      if (ingredients.length === 0) continue;
      const instructions: string[] = [];
      steps(r.recipeInstructions, instructions);
      return {
        name: ldText(r.name, 120),
        yield: [...new Set(ldTexts(r.recipeYield, 60, 4))].join(' / '),
        description: ldText(r.description, 400),
        ingredients,
        instructions,
      };
    }
  }
  return null;
}

/** Contenu envoyé au modèle pour une recette structurée. */
export function recipeContent(r: JsonLdRecipe): string {
  const parts = ['Recette structurée publiée par la page (schema.org) :'];
  if (r.name) parts.push(`Titre : ${r.name}`);
  if (r.yield) parts.push(`Portions : ${r.yield}`);
  if (r.description) parts.push(`Description : ${r.description}`);
  parts.push('Ingrédients :', ...r.ingredients.map((i) => `- ${i}`));
  if (r.instructions.length > 0) {
    let steps = r.instructions.map((s) => `- ${s}`).join('\n');
    if (steps.length > MAX_INSTRUCTIONS) steps = `${steps.slice(0, MAX_INSTRUCTIONS).trimEnd()}…`;
    parts.push('Préparation :', steps);
  }
  return parts.join('\n').slice(0, MAX_PAGE_CONTENT);
}

/** Contenu envoyé au modèle sans recette structurée : titre et texte de la page ; null si le texte est trop court. */
export function textContent(title: string, text: unknown): string | null {
  const body = cleanText(text, MAX_PAGE_TEXT, true);
  if (body.length < MIN_PAGE_TEXT) return null;
  return [title ? `Titre de la page : ${title}` : '', 'Texte de la page :', body].filter(Boolean).join('\n');
}

export type WebFailure = 'blocked' | 'not_found' | 'not_html' | 'empty' | 'unreachable';
export type WebPage = { ok: true; source: ReelSource } | { ok: false; reason: WebFailure };

function statusFailure(status: number): WebFailure {
  if (status === 404 || status === 410) return 'not_found';
  if (status === 401 || status === 403 || status === 429 || status === 451) return 'blocked';
  return 'unreachable';
}

/** Page en échec chez l'acteur (`#error`) : statut HTTP s'il est connu, sinon messages d'erreur de la requête. */
function failureOf(item: Record<string, unknown>): WebFailure {
  const debug = record(item['#debug']) ?? {};
  if (typeof debug.statusCode === 'number' && debug.statusCode >= 400) return statusFailure(debug.statusCode);
  const messages = (Array.isArray(debug.errorMessages) ? debug.errorMessages : []).filter((m) => typeof m === 'string').join('\n');
  if (/\b(401|403|429|451)\b|blocked|captcha/i.test(messages)) return 'blocked';
  if (/\b(404|410)\b/.test(messages)) return 'not_found';
  return 'unreachable';
}

/** Pages d'attente ou de refus des protections anti-robots (Cloudflare et autres), servies avec un statut 200. */
const CHALLENGE_TITLE = /^(just a moment|un instant|attention required|access denied|accès refusé|vérification|are you a robot|captcha)/i;

/** Nom du site : `og:site_name`, sinon le nom d'hôte sans `www.`. */
function siteOf(siteName: unknown, url: string): string {
  const name = cleanText(decodeEntities(typeof siteName === 'string' ? siteName : ''), 60);
  return name || new URL(url).hostname.replace(/^www\./, '');
}

/**
 * Résultat de l'acteur pour la page `url` (lien canonique collé, gardé comme lien de la préparation). Recette
 * structurée préférée ; sinon texte de la page. Échecs classés pour un message précis (`WebFailure`).
 */
export function normalizeWebItems(data: unknown, url: string): WebPage {
  const items = Array.isArray(data) ? data.map(record).filter((r) => r !== null) : [];
  const page = items.find((i) => i.format === PAGE_FORMAT && i['#error'] !== true);
  if (!page) {
    const failed = items.find((i) => i['#error'] === true);
    return { ok: false, reason: failed ? failureOf(failed) : 'unreachable' };
  }
  if (page.html !== true) return { ok: false, reason: 'not_html' };
  if (typeof page.status === 'number' && page.status >= 400) return { ok: false, reason: statusFailure(page.status) };
  const title = cleanText(decodeEntities(typeof page.title === 'string' ? page.title : ''), 200);
  const scripts = Array.isArray(page.ldjson) ? page.ldjson.filter((s): s is string => typeof s === 'string') : [];
  const recipe = recipeFromJsonLd(scripts);
  if (!recipe && CHALLENGE_TITLE.test(title)) return { ok: false, reason: 'blocked' };
  const ogTitle = cleanText(decodeEntities(typeof page.ogTitle === 'string' ? page.ogTitle : ''), 200);
  const content = recipe ? recipeContent(recipe) : textContent(ogTitle || title, page.text);
  if (!content) return { ok: false, reason: 'empty' };
  const image: ReelCover | null = isCover(page.image, MAX_WEB_IMAGE_B64) ? { type: page.image.type, data: page.image.data } : null;
  return { ok: true, source: { url, caption: content, owner: siteOf(page.siteName, url), video_url: null, image_url: null, image } };
}

/** Message utilisateur : contenu de la page, encadré (balises du contenu neutralisées). */
export function pageMessage(site: string | null, content: string | null): string {
  const from = site ? ` (site ${site})` : '';
  const body = (content ?? '').replace(/<(\/?)(page|legende)>/gi, '‹$1$2›');
  return `Contenu de la page${from}, entre les balises :\n<page>\n${body}\n</page>`;
}
