import { describe, expect, it } from 'vitest';
import { SWIPE_PX, swipeDirection } from '../src/ui/swipe';

describe('glissement', () => {
  it('horizontal au-delà du seuil', () => {
    expect(swipeDirection(-SWIPE_PX, 0)).toBe(-1);
    expect(swipeDirection(SWIPE_PX + 30, 10)).toBe(1);
  });
  it('trop court ou trop vertical : rien', () => {
    expect(swipeDirection(SWIPE_PX - 1, 0)).toBe(0);
    expect(swipeDirection(-100, 70)).toBe(0);
    expect(swipeDirection(0, 300)).toBe(0);
  });
});
