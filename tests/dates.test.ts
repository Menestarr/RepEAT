import { describe, expect, it } from 'vitest';
import { dayHeadingFr } from '../src/domain/dates';

describe('dayHeadingFr', () => {
  const today = '2026-12-05';

  it('aujourd’hui, hier, demain', () => {
    expect(dayHeadingFr(today, today)).toEqual({ eyebrow: "Aujourd'hui · samedi", title: '5 décembre' });
    expect(dayHeadingFr('2026-12-04', today)).toEqual({ eyebrow: 'Hier · vendredi', title: '4 décembre' });
    expect(dayHeadingFr('2026-12-06', today)).toEqual({ eyebrow: 'Demain · dimanche', title: '6 décembre' });
  });

  it('autre jour de l’année courante : jour de la semaine seul', () => {
    expect(dayHeadingFr('2026-09-30', today)).toEqual({ eyebrow: 'mercredi', title: '30 septembre' });
  });

  it('autre année : année dans le surtitre, y compris pour hier/demain', () => {
    expect(dayHeadingFr('2025-12-31', '2026-01-01')).toEqual({ eyebrow: 'Hier · mercredi · 2025', title: '31 décembre' });
    expect(dayHeadingFr('2025-03-01', today)).toEqual({ eyebrow: 'samedi · 2025', title: '1er mars' });
  });
});
