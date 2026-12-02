/**
 * Recherche textuelle commune (SPEC v1.2 §4) : table Ciqual, aliments génériques,
 * aliments perso et recettes passent tous par ce module.
 *
 * - Pluriels : chaque mot est réduit à une forme simple des deux côtés
 *   (« courgettes » → « courgette », « chevaux » → « cheval »).
 * - Préfixe : chaque mot de la requête doit être le début d'un mot du nom.
 * - Faute de frappe : à partir de 5 lettres, une erreur (lettre en trop, en moins,
 *   remplacée ou deux lettres inversées) est tolérée, avec un score plus faible.
 * - Synonymes : une requête est aussi cherchée sous des formes équivalentes
 *   (« lait d'avoine » → « boisson avoine »).
 * - Mots outils : « de », « d' », « la »… sont ignorés dans la requête.
 */
import { normalize } from './format';

export type Searchable = { norm: string };

/** tokens : formes réduites (stem) ; raw : mots tels qu'écrits, pour départager. */
type Indexed<T> = { item: T; tokens: string[]; raw: string[]; chars: number };

/** Mot de requête : forme réduite et forme tapée (« pates » → « pate », « pates »). */
type QueryToken = { s: string; raw: string };

export type SearchIndex<T> = { entries: Indexed<T>[] };

/** Longueur minimale d'un mot de requête pour tolérer une faute de frappe. */
export const FUZZY_MIN_LENGTH = 5;

const STOPWORDS = new Set(['de', 'd', 'du', 'des', 'la', 'le', 'les', 'l', 'a', 'au', 'aux', 'en', 'et', 'un', 'une']);

/**
 * Forme simple d'un mot normalisé : pluriels en -s, -x, -aux.
 * Appliquée à l'index et à la requête : une approximation suffit tant qu'elle est
 * la même des deux côtés (« noix » → « noi » partout).
 */
export function stem(t: string): string {
  if (t.length <= 3) return t;
  if (t.endsWith('aux')) return `${t.slice(0, -3)}al`;
  if (t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
  if (t.endsWith('x')) return t.slice(0, -1);
  return t;
}

function parseQuery(query: string): QueryToken[] {
  const all = normalize(query).split(' ').filter(Boolean);
  const kept = all.filter((t) => !STOPWORDS.has(t));
  return (kept.length > 0 ? kept : all).map((raw) => ({ s: stem(raw), raw }));
}

/** Mots d'une requête : normalisés, réduits, sans mots outils (sauf s'il ne reste qu'eux). */
export function queryTokens(query: string): string[] {
  return parseQuery(query).map((t) => t.s);
}

type Synonym = { from: string[]; to: string[] };

/**
 * Formes équivalentes d'une requête. `from` : mots réduits (stem) qui doivent tous
 * être présents dans la requête ; ils sont remplacés par `to` dans une requête
 * supplémentaire. La requête d'origine est toujours cherchée aussi.
 */
const SYNONYMS: readonly Synonym[] = [
  // Ciqual nomme les « laits » végétaux « Boisson à l'avoine », « Boisson au soja »…
  ...['avoine', 'amande', 'soja', 'riz', 'coco', 'chataigne'].map((x) => ({ from: ['lait', x], to: ['boisson', x] })),
  { from: ['lait', 'vegetal'], to: ['boisson'] },
  { from: ['pdt'], to: ['pomme', 'terre'] },
  { from: ['patate'], to: ['pomme', 'terre'] },
  { from: ['blanc', 'poulet'], to: ['poulet', 'filet'] },
  { from: ['blanc', 'dinde'], to: ['dinde', 'escalope'] },
  { from: ['peanut', 'butter'], to: ['beurre', 'cacahuete'] },
  { from: ['beurre', 'arachide'], to: ['beurre', 'cacahuete'] },
  { from: ['knackebrod'], to: ['wasa'] },
  { from: ['pain', 'croquant'], to: ['wasa'] },
  { from: ['fromage', 'grain'], to: ['cottage'] },
  { from: ['proteine', 'poudre'], to: ['whey'] },
  { from: ['lactoserum'], to: ['whey'] },
  { from: ['puree', 'cacahuete'], to: ['beurre', 'cacahuete'] },
].map((s) => ({ from: s.from.map(stem), to: s.to.map(stem) }));

/** Requêtes à chercher : l'originale, puis une par synonyme applicable. */
function variantsOf(tokens: QueryToken[]): QueryToken[][] {
  const stems = tokens.map((t) => t.s);
  const out = [tokens];
  for (const s of SYNONYMS) {
    if (!s.from.every((f) => stems.includes(f))) continue;
    const rest = tokens.filter((t) => !s.from.includes(t.s));
    out.push([...s.to.map((x) => ({ s: x, raw: x })), ...rest]);
  }
  return out;
}

/** Variantes d'une requête (formes réduites), pour les tests et le débogage. */
export function queryVariants(query: string): string[][] {
  return variantsOf(parseQuery(query)).map((v) => v.map((t) => t.s));
}

/**
 * Distance de Damerau-Levenshtein (transpositions adjacentes), bornée :
 * renvoie max + 1 dès que la distance dépasse max.
 */
export function editDistance(a: string, b: string, max = 1): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const n = b.length;
  let prev2: number[] = [];
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1);
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[n]!;
}

/** Le mot de requête correspond-il, à une faute près, au début du mot du nom ? */
function fuzzyPrefix(q: string, t: string): boolean {
  // Filtre exact : une seule modification laisse forcément l'un de ces couples égal
  // (substitution, ajout, suppression ou inversion sur les deux premières lettres).
  if (q[0] !== t[0] && q[1] !== t[1] && q[0] !== t[1] && q[1] !== t[0]) return false;
  for (const k of [q.length - 1, q.length, q.length + 1]) {
    if (k < 1 || k > t.length) continue;
    if (editDistance(q, t.slice(0, k)) <= 1) return true;
  }
  return false;
}

const SCORE_PREFIX = 10;
const SCORE_FUZZY = 4;
const BONUS_FIRST_WORD = 20;
const BONUS_EXACT_WORD = 3;
/** Mot du nom écrit exactement comme dans la requête (« pates » préfère « Pâtes » à « Pâté »). */
const BONUS_SAME_FORM = 2;
/** Une requête issue d'un synonyme passe après la requête telle que tapée. */
const PENALTY_SYNONYM = 1;

/** Score d'un nom pour une requête, ou null si un mot ne correspond pas. */
function scoreTokens(e: Pick<Indexed<unknown>, 'tokens' | 'raw'>, q: QueryToken[]): number | null {
  const { tokens, raw } = e;
  let score = 0;
  for (const [qi, { s: qt, raw: qraw }] of q.entries()) {
    const pos = tokens.findIndex((t) => t.startsWith(qt));
    if (pos >= 0) {
      score += SCORE_PREFIX;
      if (qi === 0 && pos === 0) score += BONUS_FIRST_WORD;
      if (tokens[pos] === qt) score += BONUS_EXACT_WORD;
      if (raw.includes(qraw)) score += BONUS_SAME_FORM;
      continue;
    }
    if (qt.length >= FUZZY_MIN_LENGTH) {
      const fpos = tokens.findIndex((t) => fuzzyPrefix(qt, t));
      if (fpos >= 0) {
        score += SCORE_FUZZY;
        if (qi === 0 && fpos === 0) score += BONUS_FIRST_WORD / 2;
        continue;
      }
    }
    return null;
  }
  return score;
}

function entryOf<T>(item: T, norm: string): Indexed<T> {
  const raw = norm.split(' ').filter(Boolean);
  return { item, tokens: raw.map(stem), raw, chars: norm.length };
}

export function buildIndex<T extends Searchable>(items: T[]): SearchIndex<T> {
  return { entries: items.map((item) => entryOf(item, item.norm)) };
}

/** Index d'une liste quelconque à partir d'un nom (recettes, aliments perso). */
export function buildNamedIndex<T>(items: T[], nameOf: (x: T) => string): SearchIndex<T> {
  return {
    entries: items.map((item) => entryOf(item, normalize(nameOf(item)))),
  };
}

type Scored<T> = { item: T; score: number; len: number; chars: number; order: number };

function scoreAll<T>(index: SearchIndex<T>, query: string): Scored<T>[] {
  const q = parseQuery(query);
  if (q.length === 0) return [];
  const variants = variantsOf(q);
  const out: Scored<T>[] = [];
  index.entries.forEach((e, order) => {
    let best: number | null = null;
    variants.forEach((v, vi) => {
      const s = scoreTokens(e, v);
      if (s === null) return;
      const adj = vi === 0 ? s : s - PENALTY_SYNONYM;
      if (best === null || adj > best) best = adj;
    });
    if (best !== null) out.push({ item: e.item, score: best, len: e.tokens.length, chars: e.chars, order });
  });
  return out;
}

/**
 * Recherche classée : score (premier mot, mots exacts, sans faute), puis noms courts.
 */
export function search<T>(index: SearchIndex<T>, query: string, limit = 50): T[] {
  const scored = scoreAll(index, query);
  scored.sort((a, b) => b.score - a.score || a.len - b.len || a.chars - b.chars);
  return scored.slice(0, limit).map((s) => s.item);
}

/**
 * Filtre une liste en gardant son ordre (listes déjà triées ou groupées à l'écran).
 * Requête vide : la liste entière.
 */
export function filterByQuery<T>(items: T[], nameOf: (x: T) => string, query: string): T[] {
  if (queryTokens(query).length === 0) return items;
  const hits = new Set(scoreAll(buildNamedIndex(items, nameOf), query).map((s) => s.item));
  return items.filter((x) => hits.has(x));
}
