/**
 * Confettis (SPEC v1.13 §5) : journée réussie, succès débloqué. Canvas temporaire, sans bibliothèque,
 * jamais bloquant (pointer-events: none) ; rien si l'utilisateur a réduit les animations.
 */

const DURATION_MS = 1800;
const COUNT = 90;
const GRAVITY = 0.0009; // px / ms²

type Piece = { x: number; y: number; vx: number; vy: number; rot: number; vr: number; w: number; h: number; color: string };

let running = false;

export function confetti(): void {
  if (running || typeof window === 'undefined') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  running = true;

  const css = getComputedStyle(document.documentElement);
  const colors = ['--accent', '--c-prot', '--c-carb', '--c-fat', '--ok'].map((v) => css.getPropertyValue(v).trim() || '#a8551b');

  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: '50' });
  document.body.append(canvas);
  const dpr = window.devicePixelRatio || 1;
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    running = false;
    return;
  }
  ctx.scale(dpr, dpr);

  const pieces: Piece[] = Array.from({ length: COUNT }, (_, i) => {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
    const speed = 0.55 + Math.random() * 0.6; // px / ms
    return {
      x: w / 2 + (Math.random() - 0.5) * 60,
      y: h * 0.35,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.02,
      w: 6 + Math.random() * 5,
      h: 8 + Math.random() * 6,
      color: colors[i % colors.length]!,
    };
  });

  const start = performance.now();
  let last = start;
  const frame = (now: number) => {
    const dt = Math.min(32, now - last);
    last = now;
    const t = now - start;
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = t > DURATION_MS - 400 ? Math.max(0, (DURATION_MS - t) / 400) : 1;
    for (const p of pieces) {
      p.vy += GRAVITY * dt;
      p.vx *= 0.995;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.rot)));
      ctx.restore();
    }
    if (t < DURATION_MS) requestAnimationFrame(frame);
    else {
      canvas.remove();
      running = false;
    }
  };
  requestAnimationFrame(frame);
}
