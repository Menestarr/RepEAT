/** v1.18 : import d'une recette depuis une vidéo TikTok (SPEC-v1.18.md §7). */
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  captionMessage,
  isAlias,
  isAllowedMediaUrl,
  isApifyRedirectTarget,
  isApifyStorageUrl,
  isCode,
  normalizeTiktokItems,
  parseReelLink,
  refOf,
} from '../supabase/functions/reel-recipe/reel';
import { analyzeReel, fetchReelSource, fetchReelVideo } from '../src/reel/api';

const ID = '7301234567890123456';
const VIDEO_URL = `https://www.tiktok.com/@chef.lea/video/${ID}`;
const KV = 'https://api.apify.com/v2/key-value-stores/AbCdEf123/records/video-chef-lea-7301234567890123456';
const COVER = 'https://p16-sign-va.tiktokcdn.com/obj/tos-maliva-p-0068/abc~tplv-photomode-zoomcover.jpeg?x-expires=1';

describe('lien TikTok', () => {
  it('vidéo, diaporama, domaine mobile : identifiant et lien canonique sans paramètres', () => {
    expect(parseReelLink(`https://www.tiktok.com/@chef.lea/video/${ID}?is_from_webapp=1&sender_device=pc`)).toEqual({
      kind: 'post',
      platform: 'tiktok',
      code: ID,
      url: VIDEO_URL,
    });
    expect(parseReelLink(`https://m.tiktok.com/@chef.lea/video/${ID}/`)?.url).toBe(VIDEO_URL);
    expect(parseReelLink(`tiktok.com/@chef_lea/photo/${ID}`)?.url).toBe(`https://www.tiktok.com/@chef_lea/photo/${ID}`);
  });

  it('liens courts : vm., vt., /t/ ; clé de correspondance par forme', () => {
    expect(parseReelLink('https://vm.tiktok.com/ZMabc123/')).toEqual({
      kind: 'short',
      platform: 'tiktok',
      alias: 'vm:ZMabc123',
      url: 'https://vm.tiktok.com/ZMabc123/',
    });
    expect(parseReelLink('https://vt.tiktok.com/ZSxyz789')).toMatchObject({ alias: 'vt:ZSxyz789', url: 'https://vt.tiktok.com/ZSxyz789/' });
    expect(parseReelLink('https://www.tiktok.com/t/ZTRkq9aB/?k=1')).toMatchObject({
      alias: 't:ZTRkq9aB',
      url: 'https://www.tiktok.com/t/ZTRkq9aB/',
    });
  });

  it('lien au milieu du message de partage', () => {
    expect(parseReelLink('Regarde cette recette sur TikTok ! https://vm.tiktok.com/ZMabc123/ 🍝')).toMatchObject({ alias: 'vm:ZMabc123' });
    expect(parseReelLink(`(${VIDEO_URL}).`)).toMatchObject({ code: ID });
  });

  it('refus : identifiant non numérique, sans compte, profil, hôtes piégés, chemins en trop, identifiants dans l’URL', () => {
    expect(parseReelLink('https://www.tiktok.com/@chef.lea/video/DEq_0ZrItcA')).toBeNull();
    expect(parseReelLink(`https://www.tiktok.com/video/${ID}`)).toBeNull();
    expect(parseReelLink(`https://www.tiktok.com/chef.lea/video/${ID}`)).toBeNull();
    expect(parseReelLink('https://www.tiktok.com/@chef.lea')).toBeNull();
    expect(parseReelLink(`https://www.tiktok.com/@chef.lea/video/${ID}/comments`)).toBeNull();
    expect(parseReelLink(`https://tiktok.com.evil.example/@a/video/${ID}`)).toBeNull();
    expect(parseReelLink(`https://evil.example/tiktok.com/@a/video/${ID}`)).toBeNull();
    expect(parseReelLink('https://vm.tiktok.com/ZMabc123/extra')).toBeNull();
    expect(parseReelLink('https://vm.tiktok.com/ab/')).toBeNull();
    expect(parseReelLink('https://xx.tiktok.com/ZMabc123/')).toBeNull();
    expect(parseReelLink('https://www.tiktok.com/t/')).toBeNull();
    expect(parseReelLink('https://user:pw@vm.tiktok.com/ZMabc123/')).toBeNull();
    expect(parseReelLink('https://vm.tiktok.com:8443/ZMabc123/')).toBeNull();
  });
});

describe('identifiants', () => {
  it('code par plateforme, clé de lien court', () => {
    expect(isCode('tiktok', ID)).toBe(true);
    expect(isCode('tiktok', 'DEq_0ZrItcA')).toBe(false);
    expect(isCode('tiktok', Number(ID))).toBe(false);
    expect(isCode('instagram', 'DEq_0ZrItcA')).toBe(true);
    expect(isAlias('vm:ZMabc123')).toBe(true);
    expect(isAlias('t:ZTRkq9aB')).toBe(true);
    expect(isAlias('xx:ZMabc123')).toBe(false);
    expect(isAlias('vm:ab')).toBe(false);
  });

  it('corps de requête : {platform, code}, ou {shortcode} des clients v1.17 (Instagram)', () => {
    expect(refOf({ platform: 'tiktok', code: ID })).toEqual({ platform: 'tiktok', code: ID });
    expect(refOf({ shortcode: 'DEq_0ZrItcA' })).toEqual({ platform: 'instagram', code: 'DEq_0ZrItcA' });
    expect(refOf({ platform: 'tiktok', code: 'DEq_0ZrItcA' })).toBeNull();
    expect(refOf({ platform: 'youtube', code: ID })).toBeNull();
    expect(refOf({ platform: 'tiktok', shortcode: ID })).toBeNull();
    expect(refOf({ shortcode: 'a/b' })).toBeNull();
    expect(refOf({})).toBeNull();
  });
});

describe('médias TikTok', () => {
  it('stockage Apify : hôte exact, chemin du stockage, HTTPS', () => {
    expect(isApifyStorageUrl(KV)).toBe(true);
    expect(isApifyStorageUrl('https://api.apify.com/v2/acts/x/runs')).toBe(false);
    expect(isApifyStorageUrl('http://api.apify.com/v2/key-value-stores/a/records/b')).toBe(false);
    expect(isApifyStorageUrl('https://api.apify.com.evil.example/v2/key-value-stores/a/records/b')).toBe(false);
    expect(isApifyStorageUrl('https://x.api.apify.com/v2/key-value-stores/a/records/b')).toBe(false);
    expect(isApifyStorageUrl('https://u:p@api.apify.com/v2/key-value-stores/a/records/b')).toBe(false);
  });

  it('autorisés : stockage Apify et CDN TikTok pour TikTok ; jamais d’une plateforme à l’autre', () => {
    expect(isAllowedMediaUrl(KV, 'tiktok')).toBe(true);
    expect(isAllowedMediaUrl(COVER, 'tiktok')).toBe(true);
    expect(isAllowedMediaUrl('https://p19.tiktokcdn-us.com/a.jpeg', 'tiktok')).toBe(true);
    expect(isAllowedMediaUrl(KV, 'instagram')).toBe(false);
    expect(isAllowedMediaUrl('https://scontent.cdninstagram.com/a.jpg', 'tiktok')).toBe(false);
    expect(isAllowedMediaUrl('https://eviltiktokcdn.com/a.jpg', 'tiktok')).toBe(false);
    expect(isAllowedMediaUrl('http://p16.tiktokcdn.com/a.jpg', 'tiktok')).toBe(false);
  });

  it('redirection du stockage Apify : HTTPS, domaines d’Apify ou S3 seulement', () => {
    expect(isApifyRedirectTarget('https://apify-storage.s3.amazonaws.com/a?X-Amz-Signature=1')).toBe(true);
    expect(isApifyRedirectTarget('https://files.apifyusercontent.com/a')).toBe(true);
    expect(isApifyRedirectTarget('http://apify-storage.s3.amazonaws.com/a')).toBe(false);
    expect(isApifyRedirectTarget('https://169.254.169.254/latest')).toBe(false);
    expect(isApifyRedirectTarget('https://amazonaws.com.evil.example/a')).toBe(false);
  });
});

describe('réponse de l’acteur TikTok', () => {
  const item = {
    id: ID,
    text: 'One pot pasta\u0000  🍝\n200 g de pâtes',
    webVideoUrl: `${VIDEO_URL}?lang=fr`,
    authorMeta: { name: 'chef.lea', nickName: 'Léa' },
    mediaUrls: [KV],
    videoMeta: { coverUrl: COVER, duration: 42 },
  };

  it('lien complet : légende nettoyée, vidéo du stockage, couverture, compte, lien canonique', () => {
    expect(normalizeTiktokItems([item], ID)).toEqual({
      code: ID,
      source: { url: VIDEO_URL, caption: 'One pot pasta 🍝\n200 g de pâtes', owner: 'chef.lea', video_url: KV, image_url: COVER },
    });
  });

  it('lien court : identifiant lu dans la réponse ; à défaut de texte, dans webVideoUrl', () => {
    expect(normalizeTiktokItems([item], null)?.code).toBe(ID);
    // Nombre JSON de 19 chiffres : arrondi, donc ignoré au profit du lien.
    expect(normalizeTiktokItems([{ ...item, id: Number(ID) }], null)?.code).toBe(ID);
    expect(normalizeTiktokItems([{ ...item, id: undefined, webVideoUrl: undefined }], null)).toBeNull();
  });

  it('lien reconstruit depuis le compte, sinon absent', () => {
    expect(normalizeTiktokItems([{ ...item, webVideoUrl: undefined }], ID)?.source.url).toBe(VIDEO_URL);
    expect(normalizeTiktokItems([{ ...item, webVideoUrl: 'https://evil.example/x', authorMeta: {} }], ID)?.source).toMatchObject({
      url: null,
      owner: null,
    });
    expect(normalizeTiktokItems([{ ...item, webVideoUrl: undefined, authorMeta: { name: 'a/b' } }], ID)?.source.url).toBeNull();
  });

  it('autre vidéo, élément d’erreur, rien d’utile : null ; vidéo du CDN TikTok et médias inconnus écartés', () => {
    expect(normalizeTiktokItems([item], '7301234567890123999')).toBeNull();
    expect(normalizeTiktokItems([{ ...item, webVideoUrl: undefined, id: '7301234567890123999' }], ID)).toBeNull();
    expect(normalizeTiktokItems([{ error: 'Post not found', url: VIDEO_URL }], ID)).toBeNull();
    expect(normalizeTiktokItems({ id: ID, text: 'x' }, ID)).toBeNull();
    expect(normalizeTiktokItems([{ id: ID, mediaUrls: ['https://evil.example/v.mp4'] }], ID)).toBeNull();
    const r = normalizeTiktokItems(
      [{ ...item, mediaUrls: ['https://v16-webapp.tiktokcdn.com/v.mp4', 'https://evil.example/v.mp4'], videoMeta: { coverUrl: 'https://evil.example/c.jpg' } }],
      ID,
    );
    expect(r?.source).toMatchObject({ video_url: null, image_url: null, caption: 'One pot pasta 🍝\n200 g de pâtes' });
  });

  it('couverture d’origine si la copie manque ; description en repli de text', () => {
    const r = normalizeTiktokItems([{ id: ID, desc: 'Recette', videoMeta: { originalCoverUrl: COVER } }], ID);
    expect(r?.source).toMatchObject({ caption: 'Recette', image_url: COVER, video_url: null });
  });

  it('message de la légende : plateforme et compte cités', () => {
    expect(captionMessage('tiktok', 'x', 'chef.lea')).toContain('compte TikTok @chef.lea');
    expect(captionMessage('tiktok', null, null)).toBe("La publication TikTok n'a pas de légende.");
  });
});

describe('appels à la fonction (TikTok)', () => {
  const client = (data: unknown, seen: unknown[] = []) =>
    ({
      functions: {
        invoke: async (name: string, opts: unknown) => {
          seen.push({ name, opts });
          return { data, error: null };
        },
      },
    }) as unknown as SupabaseClient;
  const info = { platform: 'tiktok', code: ID, url: VIDEO_URL, caption: 'x', owner: 'chef.lea', has_video: true, has_image: true };
  const REF = { platform: 'tiktok', code: ID } as const;

  it('réponse de la source : plateforme, identifiant, lien de la même plateforme', async () => {
    await expect(fetchReelSource('https://vm.tiktok.com/ZMabc123/', client(info), true)).resolves.toEqual(info);
    await expect(fetchReelSource('x', client({ ...info, url: null }), true)).resolves.toMatchObject({ url: null });
    await expect(fetchReelSource('x', client({ ...info, url: 'https://www.instagram.com/reel/DEq_0ZrItcA/' }), true)).rejects.toThrow('impossible');
    await expect(fetchReelSource('x', client({ ...info, url: 'https://evil.example/' }), true)).rejects.toThrow('impossible');
    await expect(fetchReelSource('x', client({ ...info, code: 'DEq_0ZrItcA' }), true)).rejects.toThrow('impossible');
    await expect(fetchReelSource('x', client({ ...info, platform: 'youtube' }), true)).rejects.toThrow('impossible');
    // Serveur v1.17 : ni plateforme ni lien.
    await expect(fetchReelSource('x', client({ shortcode: 'DEq_0ZrItcA', caption: 'x', owner: null, has_video: false, has_image: false }), true)).rejects.toThrow(
      'impossible',
    );
  });

  it('vidéo et analyse : plateforme et identifiant envoyés', async () => {
    const seen: { opts: { body: unknown } }[] = [];
    await fetchReelVideo(REF, client(new Blob([new Uint8Array([1])]), seen), true);
    const recipe = { is_recipe: false, title: '', category: 'plat', servings: null, lines: [], notes: '' };
    await analyzeReel(REF, [], client({ ...REF, recipe }, seen), true);
    expect(seen.map((s) => s.opts.body)).toEqual([
      { action: 'video', platform: 'tiktok', code: ID },
      { action: 'analyze', platform: 'tiktok', code: ID, frames: [] },
    ]);
  });
});
