/** v1.25 : emoji et image du plat des recettes (SPEC-v1.25.md). */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { load } from 'cheerio';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import { isEmptyDraft } from '../src/domain/drafts';
import { EMOJI_CHOICES, firstEmoji, isRecipeEmoji, suggestEmoji } from '../src/domain/emoji';
import { entityError } from '../src/domain/entities';
import { encodeWithinBudget, fitSize, imageSrc, isImageData, MAX_IMAGE_BASE64, MAX_IMAGE_BYTES, MAX_IMAGE_SIDE } from '../src/domain/image';
import type { ImageInput } from '../src/domain/types';
import { recipeEmoji } from '../src/ui/categoryStyle';
import { cleanText, imageTypeOf, isCover } from '../supabase/functions/reel-recipe/reel';
import { MAX_WEB_IMAGE_BYTES, normalizeWebItems, PAGE_FORMAT, PAGE_FUNCTION } from '../supabase/functions/reel-recipe/web';
import { T0, T1 } from './helpers';

const IMG: ImageInput = { type: 'image/webp', data: 'UklGRg==', width: 320, height: 240, source: 'photo' };

describe('emoji (§1)', () => {
  it('un seul emoji, séquences et drapeaux compris', () => {
    for (const ok of ['🍣', '👨‍🍳', '🇫🇷', '❤️', '🫓']) expect(isRecipeEmoji(ok)).toBe(true);
    for (const ko of ['', 'a', '🍣🍕', ' 🍣', '1', 'pâtes', 42, null]) expect(isRecipeEmoji(ko)).toBe(false);
  });

  it('saisie : premier emoji du texte', () => {
    expect(firstEmoji('  🍕🍣')).toBe('🍕');
    expect(firstEmoji('pizza 🍕')).toBe('🍕');
    expect(firstEmoji('pizza')).toBeNull();
  });

  it('suggestion d’après le nom : plat avant ingrédients, fruit avant laitage, accents et ligatures ignorés', () => {
    expect(suggestEmoji('[POKE] Riz - Thon - Avocat')).toBe('🍣');
    expect(suggestEmoji('Pancakes faciles')).toBe('🥞');
    expect(suggestEmoji('Gauffres')).toBe('🧇');
    expect(suggestEmoji('Crêpes')).toBe('🫓');
    expect(suggestEmoji('Overnight oats tiramisu')).toBe('🥣');
    expect(suggestEmoji('Bowl riz crevette')).toBe('🦐');
    expect(suggestEmoji('Skyr avocat')).toBe('🥑');
    expect(suggestEmoji('Fromage Blanc - Fruit Rouge')).toBe('🍓');
    expect(suggestEmoji('Fromage blanc nature')).toBe('🥛');
    expect(suggestEmoji('Œufs brouillés')).toBe('🍳');
    expect(suggestEmoji('Tartines gourmandes')).toBe('🍞');
    expect(suggestEmoji('Truc du dimanche')).toBeNull();
    expect(suggestEmoji('')).toBeNull();
  });

  it('emoji affiché : choisi, sinon suggéré, sinon catégorie', () => {
    expect(recipeEmoji({ name: 'Poke', category: 'plat', emoji: '🌮' })).toBe('🌮');
    expect(recipeEmoji({ name: 'Poke', category: 'plat' })).toBe('🍣');
    expect(recipeEmoji({ name: 'Truc', category: 'gouter' })).toBe('🍪');
  });

  it('choix proposés : emojis valides, sans doublon', () => {
    expect(EMOJI_CHOICES.every(isRecipeEmoji)).toBe(true);
    expect(new Set(EMOJI_CHOICES).size).toBe(EMOJI_CHOICES.length);
  });
});

describe('vignette (§2)', () => {
  it('bornes : 320 px, 24 Ko, base64 correspondant', () => {
    expect(MAX_IMAGE_SIDE).toBe(320);
    expect(MAX_IMAGE_BASE64).toBe(32_000);
    expect(isImageData('A'.repeat(MAX_IMAGE_BASE64))).toBe(true);
    expect(isImageData('A'.repeat(MAX_IMAGE_BASE64 + 4))).toBe(false);
    expect(isImageData('abc')).toBe(false);
    expect(isImageData('ab$=')).toBe(false);
  });

  it('dimensions réduites, proportions gardées', () => {
    expect(fitSize(1080, 1920)).toEqual({ width: 180, height: 320 });
    expect(fitSize(100, 50)).toEqual({ width: 100, height: 50 });
    expect(fitSize(5000, 1)).toEqual({ width: 320, height: 1 });
  });

  it('adresse data: seulement pour un type autorisé', () => {
    expect(imageSrc(IMG)).toBe('data:image/webp;base64,UklGRg==');
    expect(imageSrc({ type: 'image/svg+xml' as 'image/webp', data: 'UklGRg==' })).toBeNull();
    expect(imageSrc(undefined)).toBeNull();
  });

  it('encodage sous le budget : qualité décroissante puis côté décroissant ; null si impossible', async () => {
    const calls: string[] = [];
    const out = await encodeWithinBudget(async (side, q) => {
      calls.push(`${side}@${q}`);
      const size = side === 256 && q === 0.6 ? MAX_IMAGE_BYTES : MAX_IMAGE_BYTES + 1;
      return { type: 'image/webp', bytes: new Uint8Array(size), width: side, height: side };
    });
    expect(out?.width).toBe(256);
    expect(calls).toEqual(['320@0.82', '320@0.7', '320@0.6', '320@0.5', '256@0.82', '256@0.7', '256@0.6']);
    expect(await encodeWithinBudget(async () => ({ type: 'image/jpeg', bytes: new Uint8Array(MAX_IMAGE_BYTES + 1), width: 1, height: 1 }))).toBeNull();
  });
});

describe('validation à la réception (§2)', () => {
  const base = { id: 'r1', created_at: T0, updated_at: T0 };
  it('recette : emoji facultatif, un seul', () => {
    expect(entityError('recipes', { ...base, name: 'Poke', category: 'plat', archived: false, emoji: '🍣' })).toBeNull();
    expect(entityError('recipes', { ...base, name: 'Poke', category: 'plat', archived: false, emoji: '🍣🍣' })).toMatch(/emoji/);
  });

  it('image : type et source autorisés, données bornées ; tombstone sans données', () => {
    expect(entityError('recipeImages', { ...base, ...IMG })).toBeNull();
    expect(entityError('recipeImages', { ...base, ...IMG, data: '', deleted_at: T1 })).toBeNull();
    expect(entityError('recipeImages', { ...base, ...IMG, data: '' })).toMatch(/data/);
    expect(entityError('recipeImages', { ...base, ...IMG, type: 'image/png' })).toMatch(/type/);
    expect(entityError('recipeImages', { ...base, ...IMG, source: 'autre' })).toMatch(/source/);
    expect(entityError('recipeImages', { ...base, ...IMG, width: 4000 })).toMatch(/width/);
  });
});

describe('enregistrement (§3)', () => {
  const mk = async () => {
    const db = new RepeatDB(`v125-${crypto.randomUUID()}`);
    const repos = createDexieRepos(db);
    const riz = await repos.foods.create({ name: 'Riz', kcal_100g: 350, prot_100g: 7, carb_100g: 77, fat_100g: 1 });
    const lines = [{ food_id: riz.id, quantity: 100, unit: 'g' as const }];
    return { db, repos, lines };
  };

  it('création : emoji et image dans la même transaction, file d’envoi comprise', async () => {
    const { db, repos, lines } = await mk();
    const { recipe } = await repos.recipes.save({ name: 'Poke', category: 'plat', lines, emoji: '🍣', image: IMG });
    expect(recipe.emoji).toBe('🍣');
    const img = await repos.recipes.image(recipe.id);
    expect(img).toMatchObject({ id: recipe.id, ...IMG });
    expect((await repos.recipes.images()).has(recipe.id)).toBe(true);
    expect(await db.outbox.get(`recipeImages:${recipe.id}`)).toBeDefined();
  });

  it('modification : absent inchangé, null retire (tombstone sans données), emoji null = automatique', async () => {
    const { db, repos, lines } = await mk();
    const { recipe } = await repos.recipes.save({ name: 'Poke', category: 'plat', lines, emoji: '🍣', image: IMG });
    await repos.recipes.save({ recipeId: recipe.id, name: 'Poke', category: 'plat', lines });
    expect((await repos.recipes.get(recipe.id))?.emoji).toBe('🍣');
    expect(await repos.recipes.image(recipe.id)).toBeDefined();

    await repos.recipes.save({ recipeId: recipe.id, name: 'Poke', category: 'plat', lines, emoji: null, image: null });
    expect((await repos.recipes.get(recipe.id))?.emoji).toBeUndefined();
    expect(await repos.recipes.image(recipe.id)).toBeUndefined();
    const row = await db.recipeImages.get(recipe.id);
    expect(row?.data).toBe('');
    expect(row?.deleted_at).toBeDefined();
    expect(entityError('recipeImages', row)).toBeNull();

    await repos.recipes.save({ recipeId: recipe.id, name: 'Poke', category: 'plat', lines, image: { ...IMG, source: 'web' } });
    expect((await repos.recipes.image(recipe.id))?.source).toBe('web');
    expect((await db.recipeImages.get(recipe.id))?.deleted_at).toBeUndefined();
  });

  it('refus : emoji multiple, image invalide', async () => {
    const { repos, lines } = await mk();
    await expect(async () => repos.recipes.save({ name: 'X', category: 'plat', lines, emoji: '🍣🍕' })).rejects.toThrow('emoji');
    await expect(async () => repos.recipes.save({ name: 'X', category: 'plat', lines, image: { ...IMG, data: 'x' } })).rejects.toThrow('Image');
  });

  it('brouillon : emoji ou image suffisent à le garder', () => {
    const empty = { name: '', lines: [] };
    expect(isEmptyDraft(empty)).toBe(true);
    expect(isEmptyDraft({ ...empty, emoji: null, image: null })).toBe(true);
    expect(isEmptyDraft({ ...empty, emoji: '🍣' })).toBe(false);
    expect(isEmptyDraft({ ...empty, image: IMG })).toBe(false);
  });
});

// ---------- Image d'une page web (§4) ----------

type PageFn = (context: unknown) => Promise<Record<string, unknown>>;
const pageFunction = new Function(`return (${PAGE_FUNCTION})`)() as PageFn;
const URL_PAGE = 'https://www.marmiton.org/recettes/gratin.aspx';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

type Sent = { url: string; responseType?: string };
function run(head: string, send?: (o: Sent) => Promise<unknown>) {
  const html = `<html><head>${head}</head><body><main>${'<p>Texte de la recette.</p>'.repeat(20)}</main></body></html>`;
  return pageFunction({
    $: load(html),
    request: { url: URL_PAGE, loadedUrl: URL_PAGE },
    response: { status: 200, headers: {} },
    ...(send ? { sendRequest: send } : {}),
  });
}
const ld = (o: unknown) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
const ok = (type = 'image/jpeg', body: Buffer = JPEG) => async () => ({ statusCode: 200, headers: { 'content-type': type }, body });

describe('image de la page (§4)', () => {
  it('image de la recette JSON-LD (imbriquée, ImageObject), adresse relative résolue, téléchargée en buffer', async () => {
    const seen: Sent[] = [];
    const item = await run(
      ld({ '@graph': [{ '@type': 'WebPage', mainEntity: { '@type': 'Recipe', name: 'Gratin', image: [{ '@type': 'ImageObject', url: '/img/gratin.jpg' }] } }] }) +
        '<meta property="og:image" content="https://cdn.example.org/og.jpg">',
      async (o) => {
        seen.push(o);
        return ok()();
      },
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: 'https://www.marmiton.org/img/gratin.jpg', responseType: 'buffer' });
    expect(item.image).toEqual({ type: 'image/jpeg', data: JPEG.toString('base64') });
  });

  it('sans recette structurée : og:image', async () => {
    const seen: Sent[] = [];
    await run('<meta property="og:image" content="https://cdn.example.org/og.webp">', async (o) => {
      seen.push(o);
      return ok('image/webp')();
    });
    expect(seen[0]?.url).toBe('https://cdn.example.org/og.webp');
  });

  it('ignorée : http, autre type, trop lourde, erreur, sendRequest absent ; la page reste lue', async () => {
    const og = (u: string) => `<meta property="og:image" content="${u}">`;
    expect((await run(og('http://cdn.example.org/a.jpg'), ok())).image).toBeNull();
    expect((await run(og('https://cdn.example.org/a.svg'), ok('image/svg+xml'))).image).toBeNull();
    expect((await run(og('https://cdn.example.org/a.jpg'), ok('image/jpeg', Buffer.alloc(MAX_WEB_IMAGE_BYTES + 1)))).image).toBeNull();
    const failed = await run(og('https://cdn.example.org/a.jpg'), async () => {
      throw new Error('timeout');
    });
    expect(failed.image).toBeNull();
    expect(failed.text).toContain('Texte de la recette.');
    expect((await run(og('https://cdn.example.org/a.jpg'))).image).toBeNull();
  });

  it('lecture du résultat : image valide gardée dans la source, invalide écartée', () => {
    const page = (image: unknown) => [
      { format: PAGE_FORMAT, html: true, status: 200, title: 'Gratin', text: 'Texte de la recette. '.repeat(10), ldjson: [], image },
    ];
    const good = normalizeWebItems(page({ type: 'image/png', data: 'iVBORw==' }), URL_PAGE);
    expect(good.ok && good.source.image).toEqual({ type: 'image/png', data: 'iVBORw==' });
    const bad = normalizeWebItems(page({ type: 'text/html', data: 'iVBORw==' }), URL_PAGE);
    expect(bad.ok && bad.source.image).toBeNull();
  });

  it('couverture renvoyée au client : type d’image et base64 bornés', () => {
    expect(isCover({ type: 'image/jpeg', data: '/9j/' })).toBe(true);
    expect(isCover({ type: 'image/gif', data: '/9j/' })).toBe(false);
    expect(isCover({ type: 'image/jpeg', data: '/9j' })).toBe(false);
    expect(isCover({ type: 'image/jpeg', data: 'AAAA' }, 3)).toBe(false);
    expect(isCover(null)).toBe(false);
  });
});

describe('type réel de la couverture', () => {
  const ascii = (t: string) => new TextEncoder().encode(t);
  it('lit la signature, pas le Content-Type', () => {
    expect(imageTypeOf(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(imageTypeOf(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(imageTypeOf(ascii('RIFF0000WEBPVP8 '))).toBe('image/webp');
  });
  it('refuse les autres formats et les contenus tronqués', () => {
    expect(imageTypeOf(ascii('0000ftypheic'))).toBeNull();
    expect(imageTypeOf(ascii('RIFF0000WAVE'))).toBeNull();
    expect(imageTypeOf(ascii('<!doctype html>'))).toBeNull();
    expect(imageTypeOf(new Uint8Array([0xff, 0xd8]))).toBeNull();
    expect(imageTypeOf(new Uint8Array())).toBeNull();
  });
});

describe('texte coupé', () => {
  it('ne laisse jamais une moitié d’emoji', () => {
    expect(cleanText('a'.repeat(9) + '😀', 10)).toBe('a'.repeat(9));
    expect(cleanText('a'.repeat(8) + '😀', 10)).toBe('a'.repeat(8) + '😀');
    expect(cleanText('ok \ud83d fin \ude00', 50, true)).toBe('ok  fin');
  });
});
