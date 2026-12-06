import type { Attachment } from 'svelte/attachments';

/** Distance horizontale minimale d'un glissement (px). */
export const SWIPE_PX = 70;

/**
 * Sens d'un geste tactile : -1 vers la gauche, 1 vers la droite, 0 sinon. Le geste doit être surtout horizontal :
 * un défilement vertical un peu oblique ne compte pas.
 */
export function swipeDirection(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) < SWIPE_PX || Math.abs(dy) > Math.abs(dx) * 0.6) return 0;
  return dx < 0 ? -1 : 1;
}

/**
 * Glissement horizontal sur un élément (SPEC v1.12 §4). Raccourci tactile seulement : l'action reste accessible
 * par des boutons. Écouteurs passifs, le défilement n'est jamais bloqué.
 */
export function swipe(on: (dir: -1 | 1) => void): Attachment<HTMLElement> {
  return (el) => {
    let start: { x: number; y: number } | null = null;
    const down = (e: TouchEvent) => {
      const t = e.touches[0];
      start = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : null;
    };
    const up = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      const s = start;
      start = null;
      if (!s || !t) return;
      const dir = swipeDirection(t.clientX - s.x, t.clientY - s.y);
      if (dir !== 0) on(dir);
    };
    const cancel = () => (start = null);
    el.addEventListener('touchstart', down, { passive: true });
    el.addEventListener('touchend', up, { passive: true });
    el.addEventListener('touchcancel', cancel, { passive: true });
    return () => {
      el.removeEventListener('touchstart', down);
      el.removeEventListener('touchend', up);
      el.removeEventListener('touchcancel', cancel);
    };
  };
}
