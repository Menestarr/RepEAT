/**
 * Emoji d'une recette (SPEC v1.24 §1) : choisi par l'utilisateur (`Recipe.emoji`), sinon suggéré d'après le nom, sinon
 * celui de la catégorie (couche UI).
 */

/** Borne large : un emoji avec modificateurs et liaisons (ZWJ) tient en moins de 32 unités UTF-16. */
export const MAX_EMOJI_LENGTH = 32;

const PICTOGRAPHIC = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;
const segmenter = new Intl.Segmenter('fr', { granularity: 'grapheme' });

/** Un seul emoji (un graphème pictographique), sans espace autour. */
export function isRecipeEmoji(value: unknown): value is string {
  if (typeof value !== 'string' || value === '' || value.length > MAX_EMOJI_LENGTH || value !== value.trim()) return false;
  const graphemes = [...segmenter.segment(value)];
  return graphemes.length === 1 && PICTOGRAPHIC.test(value);
}

/** Saisie : premier emoji du texte (le clavier emoji peut en insérer plusieurs), ou null. */
export function firstEmoji(text: string): string | null {
  for (const { segment } of segmenter.segment(text.trim())) {
    if (isRecipeEmoji(segment)) return segment;
  }
  return null;
}

/**
 * Mots-clés (sans accents, minuscules) et emoji, du plus précis au plus général : le plat (« poke », « pancakes »)
 * passe avant ses ingrédients (« riz », « avocat »), un fruit ou un légume avant un laitage (« skyr avocat » : 🥑).
 * Un mot-clé correspond au début d'un mot du nom (« crepes », « crevettes », « tomates »).
 */
const KEYWORDS: readonly (readonly [readonly string[], string])[] = [
  [['poke', 'sushi', 'maki', 'chirashi', 'california'], '🍣'],
  [['ramen', 'pho', 'udon', 'nouille', 'noodle'], '🍜'],
  [['pizza'], '🍕'],
  [['burger', 'cheeseburger'], '🍔'],
  [['hot dog', 'hotdog'], '🌭'],
  [['tacos', 'taco', 'fajita', 'quesadilla', 'burrito', 'wrap'], '🌯'],
  [['sandwich', 'croque', 'panini', 'bagel', 'club'], '🥪'],
  [['pancake', 'blini'], '🥞'],
  [['gaufre', 'gauffre', 'waffle'], '🧇'],
  [['crepe', 'galette'], '🫓'],
  [['overnight', 'porridge', 'flocon', 'avoine', 'granola', 'muesli', 'bowl cake'], '🥣'],
  [['tiramisu', 'gateau', 'cake', 'fondant', 'brownie', 'cheesecake', 'muffin', 'cupcake'], '🍰'],
  [['cookie', 'biscuit', 'sable'], '🍪'],
  [['tarte', 'quiche', 'crumble'], '🥧'],
  [['smoothie', 'milkshake', 'shake'], '🥤'],
  [['salade', 'buddha', 'taboule'], '🥗'],
  [['soupe', 'veloute', 'potage', 'bouillon', 'gaspacho'], '🍲'],
  [['curry', 'dahl', 'dal', 'tikka', 'massala', 'masala'], '🍛'],
  [['paella', 'risotto'], '🥘'],
  [['pates', 'spaghetti', 'tagliatelle', 'penne', 'lasagne', 'carbonara', 'bolognaise', 'gnocchi', 'macaroni', 'coquillette'], '🍝'],
  [['omelette', 'oeuf', 'oeufs', 'shakshuka', 'frittata'], '🍳'],
  [['tartine', 'toast', 'pain', 'brioche'], '🍞'],
  [['crevette', 'gambas', 'scampi'], '🦐'],
  [['saumon', 'thon', 'cabillaud', 'poisson', 'colin', 'merlu', 'truite', 'sardine', 'maquereau'], '🐟'],
  [['poulet', 'dinde', 'volaille', 'aiguillette'], '🍗'],
  [['boeuf', 'steak', 'bavette', 'entrecote', 'hache', 'veau', 'agneau', 'porc', 'jambon', 'lardon'], '🥩'],
  [['frite', 'potatoe', 'pomme de terre', 'patate'], '🍟'],
  [['riz'], '🍚'],
  [['avocat', 'guacamole'], '🥑'],
  [['fruit rouge', 'fraise', 'framboise', 'myrtille'], '🍓'],
  [['banane'], '🍌'],
  [['pomme'], '🍎'],
  [['chocolat', 'cacao'], '🍫'],
  [['skyr', 'yaourt', 'yogourt', 'fromage blanc', 'faisselle'], '🥛'],
  [['fromage', 'raclette', 'fondue', 'mozzarella', 'feta', 'chevre'], '🧀'],
  [['legume', 'courgette', 'brocoli', 'haricot', 'epinard', 'poivron', 'ratatouille'], '🥦'],
  [['tomate'], '🍅'],
  [['carotte'], '🥕'],
];

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const PATTERNS = KEYWORDS.map(([words, emoji]) => ({
  emoji,
  re: new RegExp(`(?:^| )(?:${words.join('|')})`),
}));

/** Emoji suggéré d'après le nom de la recette ; null si aucun mot-clé ne correspond. */
export function suggestEmoji(name: string): string | null {
  const n = normalize(name);
  if (n === '') return null;
  return PATTERNS.find((p) => p.re.test(n))?.emoji ?? null;
}

/** Emojis proposés dans le sélecteur : ceux des mots-clés, puis quelques autres. */
export const EMOJI_CHOICES: readonly string[] = [
  ...new Set([...KEYWORDS.map(([, e]) => e), '🥐', '🥯', '🥙', '🍱', '🍙', '🍢', '🥟', '🫕', '🍖', '🥓', '🌮', '🥬', '🍆', '🌽', '🍄', '🥜', '🍯', '🍮', '🍦', '🍩', '🍑', '🍍', '🥝', '🍋', '🍇', '🥥', '☕', '🍵']),
];
