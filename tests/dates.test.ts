import { describe, expect, it } from 'vitest';
import { dayHeadingFr } from '../src/domain/dates';

describe('dayHeadingFr', () => {
  const today = '2026-12-05';

  it('aujourd’hui, hier, demain', () => {
    expect(dayHeadingFr(today, today)).toEqual({ relative: "Aujourd'hui", title: '5 déc. 2026' });
    expect(dayHeadingFr('2026-12-04', today)).toEqual({ relative: 'Hier', title: '4 déc. 2026' });
    expect(dayHeadingFr('2026-12-06', today)).toEqual({ relative: 'Demain', title: '6 déc. 2026' });
    expect(dayHeadingFr('2025-12-31', '2026-01-01')).toEqual({ relative: 'Hier', title: '31 déc. 2025' });
  });

  it('autre jour : pas de relatif, abréviation CLDR, « 1er »', () => {
    expect(dayHeadingFr('2025-09-30', today)).toEqual({ relative: null, title: '30 sept. 2025' });
    expect(dayHeadingFr('2025-03-01', today)).toEqual({ relative: null, title: '1er mars 2025' });
    expect(dayHeadingFr('2026-07-14', today)).toEqual({ relative: null, title: '14 juil. 2026' });
  });
});
