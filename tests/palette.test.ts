import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ACCENTS, THEME_COLOR } from '../src/ui/appearance';

/** Palettes de app.css (SPEC v1.13.1 §1) : contrastes WCAG AA par accent et par thème, fonds alignés sur THEME_COLOR. */
const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');

function block(accent: string): Record<string, string> {
  const re = new RegExp(`:root\\[data-accent='${accent}'\\]\\s*\\{([^}]*)\\}`);
  const body = re.exec(css)?.[1];
  if (!body) throw new Error(`bloc ${accent} absent`);
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
}

function luminance(hex: string): number {
  const lin = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5);
}

function contrast(a: string, b: string): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe('palettes', () => {
  for (const { id } of ACCENTS) {
    for (const v of ['l', 'd'] as const) {
      it(`${id} (${v === 'l' ? 'clair' : 'sombre'})`, () => {
        const p = block(id);
        const c = (k: string): string => {
          const val = p[`${k}-${v}`];
          if (!val) throw new Error(`--${k}-${v} absent (${id})`);
          return val;
        };
        const accentText = v === 'l' ? c('surface') : c('bg');
        const pairs: [string, string, string, string][] = [
          ['text', c('text'), 'bg', c('bg')],
          ['text', c('text'), 'surface', c('surface')],
          ['text', c('text'), 'surface-2', c('surface-2')],
          ['text', c('text'), 'accent-soft', c('accent-soft')],
          ['muted', c('muted'), 'bg', c('bg')],
          ['muted', c('muted'), 'surface', c('surface')],
          ['muted', c('muted'), 'surface-2', c('surface-2')],
          ['accent', c('accent'), 'bg', c('bg')],
          ['accent', c('accent'), 'surface', c('surface')],
          ['accent', c('accent'), 'surface-2', c('surface-2')],
          ['accent', c('accent'), 'accent-soft', c('accent-soft')],
          ['accent-text', accentText, 'accent', c('accent')],
        ];
        for (const [fn, f, bn, b] of pairs) expect(contrast(f, b), `${fn} sur ${bn}`).toBeGreaterThanOrEqual(4.5);
        expect(THEME_COLOR[id][v === 'l' ? 'light' : 'dark']).toBe(c('bg'));
      });
    }
  }

  it('palettes distinctes', () => {
    const bgs = ACCENTS.flatMap(({ id }) => [block(id)['bg-l'], block(id)['bg-d']]);
    expect(bgs.every(Boolean)).toBe(true);
    expect(new Set(bgs).size).toBe(bgs.length);
  });
});
