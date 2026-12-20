/** v1.17 : import d'une recette depuis un reel Instagram (SPEC-v1.17.md §8 ; signatures v1.18). */
import 'fake-indexeddb/auto';
import { FunctionsFetchError, FunctionsHttpError, type SupabaseClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it } from 'vitest';
import {
  captionMessage,
  cleanText,
  isAllowedMediaUrl,
  isFrame,
  MAX_FRAME_B64,
  MAX_LINES,
  normalizeInstagramItems,
  parseReelLink,
  RECIPE_JSON_SCHEMA,
  validateRecipe,
  type ReelLine,
} from '../supabase/functions/reel-recipe/reel';
import { RepeatDB } from '../src/data/db';
import { createDexieRepos } from '../src/data/dexieRepos';
import type { Repos } from '../src/data/repos';
import { restoreDraftExtras, restoreDraftLines } from '../src/domain/drafts';
import { entityError } from '../src/domain/entities';
import { parseNumber } from '../src/domain/format';
import { isSourceUrl, MAX_SOURCE_URL, parseSourceUrl } from '../src/domain/sourceUrl';
import { GENERIC_FOODS } from '../src/generic/foods';
import { askReelAccess, cachedReelAccess } from '../src/reel/access';
import { analyzeReel, fetchReelSource, fetchReelVideo } from '../src/reel/api';
import { fitSize, frameTimes, thumbDiff, thumbStdDev } from '../src/reel/frames';
import {
  buildDraft,
  catalogueIndex,
  fromCiqualFood,
  fromGenericFood,
  mergeCandidates,
  mine,
  quantityFor,
  roundQuantity,
  searchQueries,
  type ReviewedLine,
} from '../src/reel/review';
import { food, T0 } from './helpers';

const CODE = 'DEq_0ZrItcA';
const CDN = 'https://scontent-cdg4-1.cdninstagram.com/v/t51/abc.mp4?oh=1&oe=2';

function reelLine(p: Partial<ReelLine> = {}): ReelLine {
  return {
    text: '200 g de pâtes',
    name: 'pâtes',
    query: 'pâtes alimentaires crues',
    state: 'raw',
    kind: 'main',
    quantity: 200,
    unit: 'g',
    grams: 200,
    source: 'caption',
    ...p,
  };
}

describe('lien collé', () => {
  const codeOf = (text: string) => {
    const l = parseReelLink(text);
    return l?.kind === 'post' ? l.code : null;
  };

  it('reel, reels, publication, IGTV, lien de profil, paramètres de suivi retirés', () => {
    const url = (k: string) => `https://www.instagram.com/${k}/${CODE}/`;
    expect(parseReelLink(`https://www.instagram.com/reel/${CODE}/?igsh=MTc4MmM1YmI2Ng==`)).toEqual({ kind: 'post', platform: 'instagram', code: CODE, url: url('reel') });
    expect(parseReelLink(`https://instagram.com/reels/${CODE}`)?.url).toBe(url('reel'));
    expect(parseReelLink(`https://m.instagram.com/p/${CODE}/?img_index=1`)?.url).toBe(url('p'));
    expect(parseReelLink(`https://www.instagram.com/tv/${CODE}`)?.url).toBe(url('tv'));
    expect(parseReelLink(`https://www.instagram.com/chef.lea/reel/${CODE}/`)?.url).toBe(url('reel'));
    expect(codeOf(`instagram.com/reel/${CODE}`)).toBe(CODE);
  });

  it('lien au milieu d’un message, ponctuation finale ignorée', () => {
    expect(codeOf(`Regarde ça : https://www.instagram.com/reel/${CODE}/?igsh=abc). Trop bon !`)).toBe(CODE);
    expect(codeOf(`(https://www.instagram.com/p/${CODE}).`)).toBe(CODE);
  });

  it('refus : autre site, profil, identifiant trop court ou invalide, texte vide', () => {
    expect(parseReelLink(`https://www.tiktok.com/@a/video/${CODE}`)).toBeNull();
    expect(parseReelLink(`https://evil.example/instagram.com/reel/${CODE}`)).toBeNull();
    expect(parseReelLink(`https://instagram.com.evil.example/reel/${CODE}`)).toBeNull();
    expect(parseReelLink('https://www.instagram.com/chef.lea/')).toBeNull();
    expect(parseReelLink('https://www.instagram.com/reel/abc/')).toBeNull();
    expect(parseReelLink('https://www.instagram.com/reel/abc%2Fdef/')).toBeNull();
    expect(parseReelLink('')).toBeNull();
  });
});

describe('médias et publication (Apify)', () => {
  it('CDN d’Instagram seulement, en https, sans identifiants ni port', () => {
    expect(isAllowedMediaUrl(CDN, 'instagram')).toBe(true);
    expect(isAllowedMediaUrl('https://video.xx.fbcdn.net/v/a.mp4', 'instagram')).toBe(true);
    expect(isAllowedMediaUrl('http://scontent.cdninstagram.com/a.mp4', 'instagram')).toBe(false);
    expect(isAllowedMediaUrl('https://cdninstagram.com.evil.example/a.mp4', 'instagram')).toBe(false);
    expect(isAllowedMediaUrl('https://evilcdninstagram.com/a.mp4', 'instagram')).toBe(false);
    expect(isAllowedMediaUrl('https://user:pw@scontent.cdninstagram.com/a.mp4', 'instagram')).toBe(false);
    expect(isAllowedMediaUrl('https://scontent.cdninstagram.com:8443/a.mp4', 'instagram')).toBe(false);
    expect(isAllowedMediaUrl('https://169.254.169.254/latest', 'instagram')).toBe(false);
    expect(isAllowedMediaUrl(42, 'instagram')).toBe(false);
  });

  it('légende nettoyée, vidéo, couverture, compte', () => {
    const r = normalizeInstagramItems(
      [
        {
          shortCode: CODE,
          caption: 'Pâtes\u0000 au  poulet\n\n\n\n200 g de pâtes',
          videoUrl: CDN,
          displayUrl: 'https://scontent.cdninstagram.com/c.jpg',
          ownerUsername: 'chef.lea',
        },
      ],
      CODE,
    );
    expect(r).toEqual({
      caption: 'Pâtes au poulet\n\n200 g de pâtes',
      owner: 'chef.lea',
      video_url: CDN,
      image_url: 'https://scontent.cdninstagram.com/c.jpg',
    });
  });

  it('carrousel : première vidéo des publications enfants ; images[0] en couverture', () => {
    const r = normalizeInstagramItems(
      [
        {
          caption: 'x',
          images: ['https://scontent.cdninstagram.com/i.jpg'],
          childPosts: [{ displayUrl: 'https://x.example/a.jpg' }, { videoUrl: CDN }],
        },
      ],
      CODE,
    );
    expect(r?.video_url).toBe(CDN);
    expect(r?.image_url).toBe('https://scontent.cdninstagram.com/i.jpg');
  });

  it('introuvable : liste vide, élément d’erreur, autre publication, rien d’utile, médias hors CDN écartés', () => {
    expect(normalizeInstagramItems([], CODE)).toBeNull();
    expect(normalizeInstagramItems({ caption: 'x' }, CODE)).toBeNull();
    expect(normalizeInstagramItems([{ error: 'not_found', errorDescription: 'Private' }], CODE)).toBeNull();
    expect(normalizeInstagramItems([{ shortCode: 'AUTRE1', caption: 'x' }], CODE)).toBeNull();
    expect(normalizeInstagramItems([{ shortCode: CODE, videoUrl: 'https://evil.example/v.mp4' }], CODE)).toBeNull();
    expect(normalizeInstagramItems([{ caption: 'x', videoUrl: 'https://evil.example/v.mp4' }], CODE)).toEqual({
      caption: 'x',
      owner: null,
      video_url: null,
      image_url: null,
    });
  });

  it('légende coupée à 5 000 caractères', () => {
    expect(normalizeInstagramItems([{ caption: 'a'.repeat(6000) }], CODE)?.caption).toHaveLength(5000);
    expect(cleanText('  a \t b  ', 10)).toBe('a b');
  });

  it('message de la légende : encadrée, compte cité ; sans légende', () => {
    expect(captionMessage('instagram', '200 g de pâtes', 'chef.lea')).toContain('<legende>\n200 g de pâtes\n</legende>');
    expect(captionMessage('instagram', 'x', 'chef.lea')).toContain('@chef.lea');
    expect(captionMessage('instagram', null, null)).toBe("La publication Instagram n'a pas de légende.");
  });
});

describe('images de la vidéo', () => {
  const jpeg = '/9j/' + 'A'.repeat(200);

  it('isFrame : JPEG base64, taille bornée', () => {
    expect(isFrame(jpeg)).toBe(true);
    expect(isFrame('iVBORw0KGgo' + 'A'.repeat(200))).toBe(false);
    expect(isFrame('/9j/' + 'A'.repeat(MAX_FRAME_B64))).toBe(false);
    expect(isFrame('/9j/' + 'A'.repeat(200) + '<script>')).toBe(false);
    expect(isFrame('/9j/AA')).toBe(false);
  });

  it('instants : une image toutes les 2,5 s, 12 au plus, au milieu des intervalles', () => {
    expect(frameTimes(10)).toEqual([1.25, 3.75, 6.25, 8.75]);
    expect(frameTimes(1)).toEqual([0.5]);
    expect(frameTimes(90)).toHaveLength(12);
    expect(frameTimes(90)[0]).toBe(3.75);
    expect(frameTimes(NaN)).toEqual([0]);
    expect(frameTimes(Infinity)).toEqual([0]);
  });

  it('comparaison des vignettes, image unie, taille réduite', () => {
    const a = new Uint8Array([0, 10, 20, 30]);
    expect(thumbDiff(a, a)).toBe(0);
    expect(thumbDiff(a, new Uint8Array([10, 20, 30, 40]))).toBe(10);
    expect(thumbDiff(a, new Uint8Array(3))).toBe(Infinity);
    // Texte qui change dans un coin : un seul bloc 8 × 8 sur 4 diffère, de 40 ; la moyenne de l'image ne varie que de 10.
    const base = new Uint8Array(16 * 16).fill(100);
    const text = base.map((v, i) => (i % 16 < 8 && Math.floor(i / 16) < 8 ? v + 40 : v));
    expect(thumbDiff(base, text)).toBe(40);
    expect(thumbStdDev(new Uint8Array(16).fill(3))).toBe(0);
    expect(thumbStdDev(new Uint8Array([0, 255]))).toBe(127.5);
    expect(fitSize(1080, 1920)).toEqual({ width: 432, height: 768 });
    expect(fitSize(400, 300)).toEqual({ width: 400, height: 300 });
  });
});

describe('réponse du modèle', () => {
  it('schéma compatible avec les sorties structurées : objets fermés, tous les champs requis', () => {
    const walk = (s: unknown): void => {
      if (typeof s !== 'object' || s === null) return;
      const o = s as Record<string, unknown>;
      if (o.type === 'object') {
        expect(o.additionalProperties).toBe(false);
        expect([...(o.required as string[])].sort()).toEqual(Object.keys(o.properties as object).sort());
      }
      for (const k of ['minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'pattern']) expect(o).not.toHaveProperty(k);
      Object.values(o).forEach(walk);
    };
    walk(RECIPE_JSON_SCHEMA);
  });

  const valid = {
    is_recipe: true,
    title: 'Pâtes poulet légumes',
    category: 'plat',
    servings: 2,
    lines: [
      reelLine(),
      reelLine({
        text: '1 c. à soupe d’huile',
        name: 'huile d’olive',
        query: 'huile d’olive',
        state: 'na',
        kind: 'extra',
        quantity: 1,
        unit: 'cas',
        grams: 13,
      }),
    ],
    notes: '',
  };

  it('réponse conforme gardée telle quelle', () => {
    expect(validateRecipe(valid)).toEqual(valid);
  });

  it('valeurs hors bornes ou inconnues : remplacées, jamais rejetées en bloc', () => {
    const r = validateRecipe({
      ...valid,
      category: 'dessert',
      servings: 2.5,
      title: 'x'.repeat(200),
      lines: [
        reelLine({ quantity: -3 }),
        reelLine({ unit: 'tasse' as never }),
        reelLine({ unit: null }),
        reelLine({ quantity: Infinity, grams: 1e9 }),
        { ...reelLine(), state: 'tiède', kind: 'garniture', source: 'audio' },
        reelLine({ name: '   ' }),
        'pas un objet',
      ],
    });
    expect(r?.category).toBe('plat');
    expect(r?.servings).toBeNull();
    expect(r?.title).toHaveLength(80);
    expect(r?.lines).toHaveLength(5);
    expect(r?.lines.slice(0, 4).map((l) => [l.quantity, l.unit])).toEqual([
      [null, null],
      [null, null],
      [null, null],
      [null, null],
    ]);
    expect(r?.lines[3]!.grams).toBeNull();
    expect(r?.lines[4]).toMatchObject({
      state: 'na',
      kind: 'main',
      source: 'estimate',
    });
  });

  it('40 lignes au plus ; recette sans ligne = pas une recette ; forme inutilisable = null', () => {
    expect(
      validateRecipe({
        ...valid,
        lines: Array.from({ length: 60 }, () => reelLine()),
      })?.lines,
    ).toHaveLength(MAX_LINES);
    expect(validateRecipe({ ...valid, lines: [] })?.is_recipe).toBe(false);
    expect(validateRecipe({ ...valid, is_recipe: 'oui' })).toBeNull();
    expect(validateRecipe({ ...valid, lines: 'x' })).toBeNull();
    expect(validateRecipe(null)).toBeNull();
  });
});

describe('aliments proposés', () => {
  it('requêtes : mots de recherche, nom et état, nom seul, sans doublon', () => {
    expect(searchQueries(reelLine())).toEqual(['pâtes alimentaires crues', 'pâtes cru', 'pâtes']);
    expect(searchQueries(reelLine({ state: 'cooked', query: 'riz blanc cuit', name: 'riz' }))).toEqual([
      'riz blanc cuit',
      'riz cuit',
      'riz',
    ]);
    expect(searchQueries(reelLine({ state: 'na', query: 'Sel', name: 'sel' }))).toEqual(['Sel']);
  });

  it('fusion : ordre gardé, doublons retirés, aliments déjà copiés proposés depuis le catalogue', () => {
    const copied = food({
      id: 'm1',
      name: 'Pâtes crues',
      source: 'ciqual',
      ciqual_code: '9811',
    });
    const ciqual = (code: string) =>
      fromCiqualFood({
        code,
        name: `C${code}`,
        norm: '',
        kcal: 350,
        prot: 12,
        carb: 70,
        fat: 1.5,
        flags: 0,
        ssgrp: '',
      });
    const skyr = GENERIC_FOODS[0]!;
    const merged = mergeCandidates(
      [
        [mine(copied), ciqual('9811'), ciqual('9810')],
        [ciqual('9810'), fromGenericFood(skyr)],
      ],
      [copied],
    );
    expect(merged.map((c) => c.key)).toEqual(['mine:m1', 'ciqual:9810', `generic:${skyr.code}`]);
    expect(mergeCandidates([[ciqual('1'), ciqual('2'), ciqual('3')]], [], 2)).toHaveLength(2);
  });

  it('index du catalogue : aliments archivés et supprimés exclus', () => {
    const idx = catalogueIndex([food({ id: 'a' }), food({ id: 'b', archived: true }), food({ id: 'c', deleted_at: T0 })]);
    expect(idx.entries.map((e) => e.item.id)).toEqual(['a']);
  });
});

describe('quantités', () => {
  const riz = food();
  const oeuf = food({ name: 'Œuf', unit_weight_g: 50, unit_step: 1 });

  it('quantité indiquée : unité gardée, ligne principale pour toute la recette', () => {
    expect(quantityFor(reelLine(), 'main', riz, 4)).toEqual({
      quantity: '200',
      unit: 'g',
      estimated: false,
    });
    expect(quantityFor(reelLine({ quantity: 2, unit: 'u', source: 'screen' }), 'main', oeuf, null)).toEqual({
      quantity: '2',
      unit: 'u',
      estimated: false,
    });
  });

  it('cuisson et assaisonnement : par portion', () => {
    expect(quantityFor(reelLine({ quantity: 2, unit: 'cas' }), 'extra', riz, 4)).toEqual({
      quantity: '0,5',
      unit: 'cas',
      estimated: false,
    });
    expect(quantityFor(reelLine({ quantity: 2, unit: 'cas' }), 'extra', riz, null)).toEqual({
      quantity: '2',
      unit: 'cas',
      estimated: false,
    });
  });

  it('pièces sans poids unitaire : grammes estimés ; rien d’indiqué : grammes estimés ou à saisir', () => {
    expect(quantityFor(reelLine({ quantity: 2, unit: 'u', grams: 240 }), 'main', riz, null)).toEqual({
      quantity: '240',
      unit: 'g',
      estimated: true,
    });
    expect(
      quantityFor(
        reelLine({
          quantity: null,
          unit: null,
          grams: 152.4,
          source: 'estimate',
        }),
        'main',
        riz,
        null,
      ),
    ).toEqual({ quantity: '152', unit: 'g', estimated: true });
    expect(
      quantityFor(
        reelLine({
          quantity: null,
          unit: null,
          grams: null,
          source: 'estimate',
        }),
        'main',
        oeuf,
        null,
      ),
    ).toEqual({ quantity: '', unit: 'u', estimated: true });
    expect(quantityFor(reelLine({ source: 'estimate' }), 'main', riz, null).estimated).toBe(true);
  });

  it('arrondis : g au gramme (dixième sous 10), cuillères au quart, pièces au pas de l’aliment', () => {
    expect(roundQuantity(152.6, 'g', riz)).toBe(153);
    expect(roundQuantity(3.33, 'ml', riz)).toBe(3.3);
    expect(roundQuantity(0.01, 'g', riz)).toBe(0.1);
    expect(roundQuantity(0.33, 'cas', riz)).toBe(0.25);
    expect(roundQuantity(0.1, 'cac', riz)).toBe(0.25);
    expect(roundQuantity(1.3, 'u', food({ unit_step: 0.5 }))).toBe(1.5);
    expect(roundQuantity(0.2, 'u', oeuf)).toBe(1);
  });
});

describe('brouillon', () => {
  const pates = food({ id: 'pates', name: 'Pâtes crues' });
  const huile = food({ id: 'huile', name: 'Huile d’olive' });
  const ql = (quantity: string, unit: ReviewedLine['quantity']['unit'] = 'g') => ({ quantity, unit, estimated: false });

  it('lignes principales, assaisonnement par portion, aucune cuisson, fusion d’un même aliment', () => {
    const r = buildDraft({
      id: 'd1',
      now: T0,
      title: '  Pâtes poulet  ',
      category: 'plat',
      lines: [
        {
          food: pates,
          kind: 'main',
          quantity: ql('200'),
          text: '200 g de pâtes',
        },
        {
          food: huile,
          kind: 'extra',
          quantity: ql('0,5', 'cas'),
          text: 'huile',
        },
        {
          food: pates,
          kind: 'main',
          quantity: ql('50,5'),
          text: '50 g de pâtes',
        },
        {
          food: pates,
          kind: 'main',
          quantity: ql('1', 'cas'),
          text: 'pâtes en cuillère',
        },
        {
          food: pates,
          kind: 'extra',
          quantity: ql('10'),
          text: 'pâtes en extra',
        },
      ],
    });
    expect(r.draft).toEqual({
      id: 'd1',
      name: 'Pâtes poulet',
      category: 'plat',
      lines: [{ food_id: 'pates', quantity: '250,5', unit: 'g' }],
      cooking_mode_id: null,
      extras: [
        { food_id: 'huile', quantity: '0,5', unit: 'cas' },
        { food_id: 'pates', quantity: '10', unit: 'g' },
      ],
      created_at: T0,
      updated_at: T0,
    });
    expect(r.merged).toEqual(['50 g de pâtes']);
    expect(r.dropped).toEqual(['pâtes en cuillère']);
  });

  it('quantité à saisir : jamais additionnée', () => {
    const r = buildDraft({
      id: 'd2',
      now: T0,
      title: 'x',
      category: 'plat',
      lines: [
        { food: pates, kind: 'main', quantity: ql(''), text: 'a' },
        { food: pates, kind: 'main', quantity: ql('50'), text: 'b' },
      ],
    });
    expect(r.draft.lines).toEqual([{ food_id: 'pates', quantity: '', unit: 'g' }]);
    expect(r.dropped).toEqual(['b']);
  });
});

describe('du brouillon à la recette (repositories)', () => {
  let db: RepeatDB;
  let repos: Repos;
  afterEach(async () => {
    db?.close();
    await db?.delete();
  });

  it('aliments génériques copiés, brouillon relu par l’écran Recette, recette enregistrée', async () => {
    db = new RepeatDB(`reel-${crypto.randomUUID()}`);
    repos = createDexieRepos(db);
    const skyr = await repos.foods.fromGeneric(GENERIC_FOODS[0]!);
    const extra = await repos.foods.create({
      name: 'Huile d’olive',
      kcal_100g: 900,
      prot_100g: 0,
      carb_100g: 0,
      fat_100g: 100,
    });
    const { draft } = buildDraft({
      id: crypto.randomUUID(),
      now: T0,
      title: 'Bol skyr',
      category: 'petit-dejeuner',
      sourceUrl: `https://www.instagram.com/reel/${CODE}/`,
      lines: [
        {
          food: skyr,
          kind: 'main',
          quantity: quantityFor(reelLine({ quantity: 150 }), 'main', skyr, 2),
          text: 'skyr',
        },
        {
          food: extra,
          kind: 'extra',
          quantity: quantityFor(reelLine({ quantity: 1, unit: 'cas' }), 'extra', extra, 2),
          text: 'huile',
        },
      ],
    });
    await repos.drafts.put(draft);
    const stored = await repos.drafts.get(draft.id);
    const foods = await repos.foods.getMany([skyr.id, extra.id]);
    const lines = restoreDraftLines(stored!.lines, foods);
    const extras = restoreDraftExtras(stored!.extras!, foods);
    expect(lines.removed).toEqual([]);
    expect(lines.lines.map((l) => [l.food.id, l.quantity, l.unit])).toEqual([[skyr.id, '150', 'g']]);
    expect(extras.lines.map((l) => [l.food.id, l.quantity, l.unit])).toEqual([[extra.id, '0,5', 'cas']]);

    const saved = await repos.recipes.save({
      name: stored!.name,
      category: stored!.category,
      lines: lines.lines.map((l) => ({
        food_id: l.food.id,
        quantity: parseNumber(l.quantity)!,
        unit: l.unit,
      })),
      extras: extras.lines.map((l) => ({
        food_id: l.food.id,
        quantity: parseNumber(l.quantity)!,
        unit: l.unit,
      })),
      cookingModeId: null,
      draftId: draft.id,
      sourceUrl: stored!.source_url,
    });
    expect(saved.recipe.source_url).toBe(`https://www.instagram.com/reel/${CODE}/`);
    expect(saved.version.lines).toHaveLength(1);
    expect(saved.version.extras).toHaveLength(1);
    expect(await repos.drafts.get(draft.id)).toBeUndefined();
  });
});

describe('appels à la fonction (erreurs lisibles)', () => {
  const client = (result: { data: unknown; error: unknown }, seen: unknown[] = []) =>
    ({
      functions: {
        invoke: async (name: string, opts: unknown) => {
          seen.push({ name, opts });
          return result;
        },
      },
    }) as unknown as SupabaseClient;
  const http = (status: number, body: unknown = {}) =>
    new FunctionsHttpError(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  const REF = { platform: 'instagram', code: CODE } as const;
  const info = {
    platform: 'instagram',
    code: CODE,
    url: `https://www.instagram.com/reel/${CODE}/`,
    caption: 'x',
    owner: null,
    has_video: true,
    has_image: false,
  };

  it('action et corps envoyés ; réponses valides transmises', async () => {
    const seen: unknown[] = [];
    await expect(fetchReelSource('https://www.instagram.com/reel/x', client({ data: info, error: null }, seen), true)).resolves.toEqual(
      info,
    );
    expect(seen[0]).toMatchObject({
      name: 'reel-recipe',
      opts: {
        body: { action: 'source', url: 'https://www.instagram.com/reel/x' },
      },
    });
    const blob = new Blob([new Uint8Array([1, 2, 3])]);
    await expect(fetchReelVideo(REF, client({ data: blob, error: null }), true)).resolves.toBe(blob);
    const recipe = {
      is_recipe: true,
      title: 't',
      category: 'plat',
      servings: null,
      lines: [reelLine()],
      notes: '',
    };
    await expect(analyzeReel(REF, [], client({ data: { ...REF, recipe }, error: null }), true)).resolves.toEqual({ recipe, cover: null });
  });

  it('hors ligne, 401, message du serveur, délai, réseau, réponses inattendues', async () => {
    const call = (c: SupabaseClient, online = true) => fetchReelSource('x', c, online);
    await expect(call(client({ data: null, error: null }), false)).rejects.toThrow('Hors ligne');
    await expect(call(client({ data: null, error: http(401) }))).rejects.toThrow('reconnectez-vous');
    await expect(
      call(
        client({
          data: null,
          error: http(429, {
            error: 'rate_limited',
            message: 'Limite atteinte : 20.',
          }),
        }),
      ),
    ).rejects.toMatchObject({
      message: 'Limite atteinte : 20.',
      code: 'rate_limited',
    });
    await expect(call(client({ data: null, error: http(504, 'pas du json') }))).rejects.toThrow('ne répond pas');
    await expect(call(client({ data: null, error: http(500) }))).rejects.toThrow('impossible');
    await expect(
      call(
        client({
          data: null,
          error: new FunctionsFetchError(new DOMException('aborted', 'AbortError')),
        }),
      ),
    ).rejects.toThrow('ne répond pas');
    await expect(
      call(
        client({
          data: null,
          error: new FunctionsFetchError(new TypeError('Failed to fetch')),
        }),
      ),
    ).rejects.toThrow('injoignable');
    await expect(call(client({ data: { ...info, code: 'a/b' }, error: null }))).rejects.toThrow('impossible');
    await expect(call(null as unknown as SupabaseClient)).rejects.toThrow('reconnectez-vous');
    await expect(fetchReelVideo(REF, client({ data: new Blob([]), error: null }), true)).rejects.toThrow('impossible');
    await expect(analyzeReel(REF, [], client({ data: { recipe: { lines: [] } }, error: null }), true)).rejects.toThrow('impossible');
  });
});

describe('lien de la préparation (v1.17.1)', () => {
  let db: RepeatDB;
  afterEach(async () => {
    db?.close();
    await db?.delete();
  });

  it('https seulement, sans identifiants, longueur bornée', () => {
    expect(isSourceUrl('https://www.instagram.com/reel/DEq_0ZrItcA/')).toBe(true);
    expect(isSourceUrl('https://cuisine.example/recette?id=3#etapes')).toBe(true);
    for (const bad of [
      'http://cuisine.example/',
      'javascript:alert(1)',
      'data:text/html,x',
      'https://user:pw@cuisine.example/',
      ' https://cuisine.example/',
      'cuisine.example',
      '',
      42,
      null,
      `https://cuisine.example/${'a'.repeat(MAX_SOURCE_URL)}`,
    ]) {
      expect(isSourceUrl(bad), String(bad)).toBe(false);
    }
    expect(parseSourceUrl('  ')).toBeNull();
    expect(parseSourceUrl(' https://cuisine.example/ ')).toBe('https://cuisine.example/');
    expect(parseSourceUrl('javascript:alert(1)')).toBeUndefined();
  });

  it('brouillon importé : lien du reel', () => {
    const { draft } = buildDraft({ id: 'd', now: T0, title: 'x', category: 'plat', lines: [], sourceUrl: 'https://www.instagram.com/p/ABCDE/' });
    expect(draft.source_url).toBe('https://www.instagram.com/p/ABCDE/');
    expect('source_url' in buildDraft({ id: 'd', now: T0, title: 'x', category: 'plat', lines: [] }).draft).toBe(false);
  });

  it('réception : lien facultatif, https exigé', () => {
    const recipe = { id: 'r1', name: 'Pâtes', category: 'plat', archived: false, created_at: T0, updated_at: T0 };
    expect(entityError('recipes', recipe)).toBeNull();
    expect(entityError('recipes', { ...recipe, source_url: 'https://www.instagram.com/reel/ABCDE/' })).toBeNull();
    expect(entityError('recipes', { ...recipe, source_url: 'javascript:alert(1)' })).toMatch(/source_url/);
    expect(entityError('recipes', { ...recipe, source_url: 3 })).toMatch(/source_url/);
  });

  it('enregistrement : ajouté, gardé, remplacé, retiré ; lien invalide refusé', async () => {
    db = new RepeatDB(`source-${crypto.randomUUID()}`);
    const repos = createDexieRepos(db);
    const f = await repos.foods.create({ name: 'Pâtes', kcal_100g: 350, prot_100g: 12, carb_100g: 70, fat_100g: 2 });
    const lines = [{ food_id: f.id, quantity: 100, unit: 'g' as const }];
    const a = 'https://www.instagram.com/reel/ABCDE/';
    const { recipe } = await repos.recipes.save({ name: 'Pâtes', category: 'plat', lines, sourceUrl: a });
    expect(recipe.source_url).toBe(a);
    // Absent : inchangé (y compris par updateMeta).
    await repos.recipes.save({ recipeId: recipe.id, name: 'Pâtes au four', category: 'plat', lines });
    await repos.recipes.updateMeta(recipe.id, { category: 'gouter' });
    expect((await repos.recipes.get(recipe.id))?.source_url).toBe(a);
    const b = 'https://cuisine.example/pates';
    const before = (await repos.recipes.get(recipe.id))!.updated_at;
    await repos.recipes.save({ recipeId: recipe.id, name: 'Pâtes au four', category: 'plat', lines, sourceUrl: b });
    const changed = (await repos.recipes.get(recipe.id))!;
    expect(changed.source_url).toBe(b);
    expect(changed.updated_at >= before).toBe(true);
    await repos.recipes.save({ recipeId: recipe.id, name: 'Pâtes au four', category: 'plat', lines, sourceUrl: null });
    expect('source_url' in (await repos.recipes.get(recipe.id))!).toBe(false);
    expect(() => repos.recipes.save({ name: 'Autre', category: 'plat', lines, sourceUrl: 'http://x.example/' })).toThrow(/https/);
  });
});

describe('liste des comptes autorisés (v1.20.1)', () => {
  it('réponse gardée : seulement pour le même compte et si autorisé', () => {
    expect(cachedReelAccess(JSON.stringify({ userId: 'u1', allowed: true }), 'u1')).toBe(true);
    expect(cachedReelAccess(JSON.stringify({ userId: 'u1', allowed: true }), 'u2')).toBe(false);
    expect(cachedReelAccess(JSON.stringify({ userId: 'u1', allowed: false }), 'u1')).toBe(false);
    expect(cachedReelAccess(JSON.stringify({ userId: 'u1', allowed: 'true' }), 'u1')).toBe(false);
    expect(cachedReelAccess('{pas du json', 'u1')).toBe(false);
    expect(cachedReelAccess(null, 'u1')).toBe(false);
  });

  it('question au serveur : oui, non, fonction absente, erreur réseau', async () => {
    const client = (r: unknown) => ({ rpc: (name: string) => (name === 'reel_import_allowed' ? r : null) }) as unknown as Pick<SupabaseClient, 'rpc'>;
    expect(await askReelAccess(client(Promise.resolve({ data: true, error: null })))).toBe(true);
    expect(await askReelAccess(client(Promise.resolve({ data: false, error: null })))).toBe(false);
    expect(await askReelAccess(client(Promise.resolve({ data: null, error: { code: 'PGRST202' } })))).toBe(false);
    expect(await askReelAccess(client(Promise.resolve({ data: null, error: { code: '' } })))).toBeNull();
    expect(await askReelAccess(client(Promise.reject(new TypeError('Failed to fetch'))))).toBeNull();
  });
});
