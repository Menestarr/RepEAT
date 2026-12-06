import { describe, expect, it } from 'vitest';
import { applyAppearance, DEFAULT_APPEARANCE, parseAppearance, readAppearance, saveAppearance, THEME_COLOR } from '../src/ui/appearance';

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

function fakeDoc() {
  const attrs = new Map<string, string>();
  const metas = [
    { media: '(prefers-color-scheme: light)', content: '' },
    { media: '(prefers-color-scheme: dark)', content: '' },
  ];
  const doc = {
    documentElement: {
      setAttribute: (k: string, v: string) => void attrs.set(k, v),
      removeAttribute: (k: string) => void attrs.delete(k),
    },
    querySelectorAll: () => metas,
  } as unknown as Document;
  return { doc, attrs, metas };
}

describe('apparence', () => {
  it('lecture tolérante', () => {
    expect(parseAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance('pas du json')).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance('"dark"')).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance('{"theme":"dark","accent":"inconnu"}')).toEqual({ theme: 'dark', accent: 'caramel' });
    expect(parseAppearance('{"theme":"light","accent":"myrtille"}')).toEqual({ theme: 'light', accent: 'myrtille' });
  });

  it('aller-retour, stockage inaccessible sans erreur', () => {
    const s = memoryStorage();
    saveAppearance({ theme: 'dark', accent: 'framboise' }, () => s);
    expect(readAppearance(() => s)).toEqual({ theme: 'dark', accent: 'framboise' });
    const broken = () => {
      throw new Error('SecurityError');
    };
    expect(readAppearance(broken)).toEqual(DEFAULT_APPEARANCE);
    expect(() => saveAppearance(DEFAULT_APPEARANCE, broken)).not.toThrow();
  });

  it('attributs de <html> et theme-color', () => {
    const { doc, attrs, metas } = fakeDoc();
    applyAppearance({ theme: 'dark', accent: 'pistache' }, doc);
    expect(attrs.get('data-theme')).toBe('dark');
    expect(attrs.get('data-accent')).toBe('pistache');
    expect(metas.map((m) => m.content)).toEqual([THEME_COLOR.pistache.dark, THEME_COLOR.pistache.dark]);

    applyAppearance(DEFAULT_APPEARANCE, doc);
    expect(attrs.size).toBe(0);
    expect(metas.map((m) => m.content)).toEqual([THEME_COLOR.caramel.light, THEME_COLOR.caramel.dark]);
  });
});
