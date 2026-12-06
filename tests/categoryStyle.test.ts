import { describe, expect, it } from 'vitest';
import { phaseEmoji } from '../src/ui/categoryStyle';

describe('emoji de phase', () => {
  it('d’après le nom, sans accents ni casse', () => {
    expect(phaseEmoji('Sèche')).toBe('🔥');
    expect(phaseEmoji('SECHE été')).toBe('🔥');
    expect(phaseEmoji('Prise de masse')).toBe('💪');
    expect(phaseEmoji('Bulk 2027')).toBe('💪');
    expect(phaseEmoji('Maintien')).toBe('⚖️');
    expect(phaseEmoji('Vacances')).toBe('🎯');
    expect(phaseEmoji('')).toBe('🎯');
  });
  it('mot entier en tête : pas de faux positif au milieu d’un mot', () => {
    expect(phaseEmoji('Compromis')).toBe('🎯');
  });
});
