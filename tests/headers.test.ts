import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from '../src/cloud/configParse';
import { formatHeadersFile, securityHeaders } from '../src/cloud/headers';

const cloud = { url: 'https://example.supabase.co', publishableKey: 'sb_publishable_x', turnstileSiteKey: null };

describe('securityHeaders', () => {
  const rules = securityHeaders(cloud, '/');
  const all = Object.fromEntries(rules[0]!.headers);

  it('pose les en-têtes de sécurité sur /*', () => {
    expect(rules[0]!.path).toBe('/*');
    expect(all['X-Content-Type-Options']).toBe('nosniff');
    expect(all['X-Frame-Options']).toBe('DENY');
    expect(all['Referrer-Policy']).toBe('no-referrer');
    expect(all['Strict-Transport-Security']).toContain('max-age=31536000');
    expect(all['Cross-Origin-Opener-Policy']).toBe('same-origin');
    expect(all['Cross-Origin-Resource-Policy']).toBe('same-origin');
    expect(all['Permissions-Policy']).toMatch(/^camera=\(self\), microphone=\(\)/);
  });

  it('la CSP vient de configParse, avec frame-ancestors', () => {
    expect(all['Content-Security-Policy']).toBe(contentSecurityPolicy(cloud, { header: true }));
    expect(all['Content-Security-Policy']).toContain("frame-ancestors 'none'");
    expect(all['Content-Security-Policy']).toContain('https://example.supabase.co');
    expect(contentSecurityPolicy(cloud)).not.toContain('frame-ancestors');
  });

  it("service worker et page d'entrée : no-cache, selon base", () => {
    const paths = (b: string) =>
      securityHeaders(cloud, b)
        .filter((r) => r.headers.some(([k, v]) => k === 'Cache-Control' && v === 'no-cache'))
        .map((r) => r.path);
    expect(paths('/')).toEqual(['/sw.js', '/push-sw.js', '/index.html', '/']);
    expect(paths('/RepEAT/')).toEqual(['/RepEAT/sw.js', '/RepEAT/push-sw.js', '/RepEAT/index.html', '/RepEAT/']);
  });

  it('tutoriels vidéo : cache long, chemin versionné, selon base', () => {
    const tutos = securityHeaders(cloud, '/RepEAT/').find((r) => r.path === '/RepEAT/tutos/*');
    expect(tutos?.headers).toEqual([['Cache-Control', 'public, max-age=31536000, immutable']]);
  });

  it("la CSP autorise les vidéos de l'app (même origine), pas d'autre origine", () => {
    expect(contentSecurityPolicy(cloud)).toContain("media-src 'self' blob:;");
    expect(contentSecurityPolicy(null)).toContain("media-src 'self' blob:;");
  });

  it('refuse une base mal formée', () => {
    expect(() => securityHeaders(cloud, 'RepEAT')).toThrow();
    expect(() => securityHeaders(cloud, '/RepEAT')).toThrow();
  });

  it('format _headers', () => {
    const txt = formatHeadersFile(rules);
    expect(txt.startsWith('/*\n  Content-Security-Policy: ')).toBe(true);
    expect(txt).toContain('\n\n/sw.js\n  Cache-Control: no-cache\n');
    expect(txt.endsWith('\n')).toBe(true);
  });
});
