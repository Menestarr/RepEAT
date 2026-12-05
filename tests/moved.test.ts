import { describe, expect, it } from 'vitest';
import { movedFiles, parseAppUrl } from '../scripts/moved';

describe('parseAppUrl', () => {
  it('accepte https et normalise', () => {
    expect(parseAppUrl('https://repeat.pages.dev')).toBe('https://repeat.pages.dev/');
    expect(parseAppUrl(' https://repeat.pages.dev/ ')).toBe('https://repeat.pages.dev/');
  });
  it('refuse le reste', () => {
    const bad = ['', undefined, 'http://repeat.pages.dev', 'javascript:alert(1)', 'https://u:p@x.dev', 'https://x.dev/?a=1', 'https://x.dev/#a', 'repeat.pages.dev'];
    for (const b of bad) expect(() => parseAppUrl(b)).toThrow();
  });
});

describe('movedFiles', () => {
  const f = movedFiles('https://repeat.pages.dev');
  it('page sans script en ligne, avec lien et consignes iOS', () => {
    expect(f['index.html']).toContain('href="https://repeat.pages.dev/"');
    expect(f['index.html']).toContain("Partager &gt; Sur l'écran d'accueil");
    expect(f['index.html']).toContain('connecte-toi de nouveau');
    expect(f['index.html']).not.toMatch(/<script(?![^>]*\ssrc=)/);
  });
  it('redirige en gardant le fragment', () => {
    expect(f['moved.js']).toContain('location.replace("https://repeat.pages.dev/" + location.hash)');
  });
  it('service worker : vide les caches, se désinscrit', () => {
    expect(f['sw.js']).toContain('skipWaiting');
    expect(f['sw.js']).toContain('caches.delete');
    expect(f['sw.js']).toContain('unregister()');
    expect(f['sw.js']).toContain('navigate');
  });
});
