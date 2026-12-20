import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  TUTORIAL_GROUPS,
  TUTORIALS,
  TUTORIALS_TAG,
  availableGroups,
  findTutorial,
  formatDuration,
  tutorialFile,
} from '../src/ui/tutorials';

type ReleaseFile = { name: string; bytes: number; sha256: string; seconds?: number };
const root = join(import.meta.dirname, '..');
const release = JSON.parse(readFileSync(join(root, 'tutos', 'release.json'), 'utf8')) as {
  tag: string;
  repo: string;
  files: ReleaseFile[];
};

describe('tutoriels (SPEC v1.23)', () => {
  it('slugs uniques, chacun produit par un scénario de tutos/', () => {
    const slugs = TUTORIALS.map((t) => t.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const s of slugs) expect(existsSync(join(root, 'tutos', 'scenarios', `${s}.mjs`)), s).toBe(true);
  });

  it('release.json : même tag, une vidéo et une affiche par tutoriel, rien de plus', () => {
    expect(release.tag).toBe(TUTORIALS_TAG);
    expect(release.files.map((f) => f.name).sort()).toEqual(TUTORIALS.flatMap((t) => [`${t.slug}.jpg`, `${t.slug}.mp4`]).sort());
    for (const f of release.files) {
      expect(f.sha256, f.name).toMatch(/^[0-9a-f]{64}$/);
      expect(f.bytes, f.name).toBeGreaterThan(0);
    }
  });

  it('durées affichées : celles des vidéos publiées, à la seconde', () => {
    for (const t of TUTORIALS) {
      const mp4 = release.files.find((f) => f.name === `${t.slug}.mp4`);
      expect(t.seconds, t.slug).toBe(Math.round(mp4?.seconds ?? NaN));
    }
  });

  it('fonctionnalités absentes : tutoriels masqués, groupes vides retirés', () => {
    const all = availableGroups({ cloud: true, reel: true, reminder: true });
    expect(all.flatMap((g) => g.items)).toHaveLength(TUTORIALS.length);
    const local = availableGroups({ cloud: false, reel: false, reminder: false }).flatMap((g) => g.items.map((t) => t.slug));
    expect(local).not.toContain('01-demarrer');
    expect(local).not.toContain('10-importer-depuis-un-lien');
    expect(local).not.toContain('17-foyer');
    expect(local).not.toContain('18-rappel');
    expect(local).toContain('02-composer-sa-journee');
    expect(TUTORIAL_GROUPS.every((g) => g.items.length > 0)).toBe(true);
  });

  it('fichiers sous la base, dans le dossier du tag', () => {
    expect(tutorialFile('02-composer-sa-journee', 'mp4', '/RepEAT/')).toBe(`/RepEAT/tutos/${TUTORIALS_TAG}/02-composer-sa-journee.mp4`);
    expect(tutorialFile('02-composer-sa-journee', 'jpg', '/')).toBe(`/tutos/${TUTORIALS_TAG}/02-composer-sa-journee.jpg`);
  });

  it('recherche et durée', () => {
    expect(findTutorial('05-scanner-un-code-barres')?.title).toBe('Scanner un code-barres');
    expect(findTutorial('inconnu')).toBeUndefined();
    expect(formatDuration(35)).toBe('0:35');
    expect(formatDuration(48.4)).toBe('0:48');
    expect(formatDuration(65)).toBe('1:05');
  });
});
