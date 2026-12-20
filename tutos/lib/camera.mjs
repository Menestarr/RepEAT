// Caméra simulée pour le tuto du scan : getUserMedia rend le flux d'un canvas animé en temps virtuel (un pot fictif
// approché de l'objectif, code-barres EAN-13 réel), et BarcodeDetector lit le code une fois le pot cadré.

/** Code EAN-13 valide à partir de 12 chiffres. */
export function ean13(body) {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += (body.charCodeAt(11 - i) - 48) * (i % 2 === 0 ? 3 : 1);
  return body + ((10 - (sum % 10)) % 10);
}

/**
 * Script injecté dans l'app (addInitScript). `o.code` : code lu ; `o.label` : texte du pot ; `o.alignAt` : instant (s,
 * depuis l'ouverture de la caméra) où le pot est cadré ; `o.detectAt` : instant de la lecture.
 */
export const cameraScript = (o) => {
  if (!location.pathname.startsWith('/RepEAT/')) return;
  const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
  const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
  const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
  const PAR = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
  const d = o.code.split('').map(Number);
  let bits = '101';
  for (let i = 1; i <= 6; i++) bits += (PAR[d[0]][i - 1] === 'L' ? L : G)[d[i]];
  bits += '01010';
  for (let i = 7; i <= 12; i++) bits += R[d[i]];
  bits += '101';

  let t0 = null;
  const since = () => (t0 === null ? 0 : (performance.now() - t0) / 1000);
  const ease = (p) => (p < 0 ? 0 : p > 1 ? 1 : 1 - Math.pow(1 - p, 3));

  function drawBarcode(c, x, y, w, h) {
    const m = w / 103; // 95 modules + marges
    c.fillStyle = '#fff';
    c.fillRect(x, y, w, h);
    c.fillStyle = '#111';
    const bx = x + 4 * m;
    const guard = (i) => i < 3 || (i >= 45 && i < 50) || i >= 92;
    for (let i = 0; i < 95; i++) if (bits[i] === '1') c.fillRect(bx + i * m, y + 8, m + 0.4, h - (guard(i) ? 22 : 34));
    c.font = `600 ${Math.round(m * 9)}px ui-monospace, monospace`;
    c.textAlign = 'center';
    c.fillText(o.code[0], x + 2 * m, y + h - 8);
    c.fillText(o.code.slice(1, 7), bx + 24 * m, y + h - 8);
    c.fillText(o.code.slice(7), bx + 70 * m, y + h - 8);
  }

  function draw(c, W, H) {
    const t = since();
    // Plan de travail et lumière de cuisine, floutés.
    const bg = c.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#5b4233');
    bg.addColorStop(0.55, '#8a6a52');
    bg.addColorStop(1, '#3b281d');
    c.fillStyle = bg;
    c.fillRect(0, 0, W, H);
    for (const [x, y, r, a] of [[90, 80, 90, 0.35], [520, 60, 120, 0.25], [600, 300, 80, 0.18], [60, 380, 110, 0.2]]) {
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255,226,180,${a})`);
      g.addColorStop(1, 'rgba(255,226,180,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
    }
    // Le pot arrive vers l'objectif puis reste tenu en main (léger tremblement).
    const p = ease(t / o.alignAt);
    const sx = (1 - p) * 230 + Math.sin(t * 2.1) * 3 + Math.sin(t * 5.3) * 1.2;
    const sy = (1 - p) * 150 + Math.cos(t * 1.7) * 2.5 + Math.sin(t * 4.1) * 1;
    const rot = (1 - p) * 0.16 + Math.sin(t * 1.3) * 0.006;
    const sc = 0.62 + 0.38 * p;
    c.save();
    c.translate(W / 2 + sx, H / 2 + sy);
    c.rotate(rot);
    c.scale(sc, sc);
    // Ombre, pot, étiquette.
    c.fillStyle = 'rgba(0,0,0,0.28)';
    c.beginPath();
    c.roundRect(-262, -300, 540, 640, 46);
    c.fill();
    const pot = c.createLinearGradient(-270, 0, 270, 0);
    pot.addColorStop(0, '#d9d2c8');
    pot.addColorStop(0.18, '#f7f3ec');
    pot.addColorStop(0.6, '#fbf8f3');
    pot.addColorStop(1, '#cfc6ba');
    c.fillStyle = pot;
    c.beginPath();
    c.roundRect(-270, -310, 540, 640, 46);
    c.fill();
    c.fillStyle = '#2f5d7c';
    c.fillRect(-270, -250, 540, 118);
    c.fillStyle = '#fff';
    c.textAlign = 'center';
    c.font = '800 64px Nunito, system-ui, sans-serif';
    c.fillText(o.label[0], 0, -176);
    c.font = '600 28px Nunito, system-ui, sans-serif';
    c.fillText(o.label[1], 0, -142);
    c.fillStyle = '#7a6a58';
    c.font = '600 20px Nunito, system-ui, sans-serif';
    c.fillText(o.label[2], 0, -100);
    drawBarcode(c, -165, -70, 330, 150);
    c.restore();
    // Vignettage et léger grain de capteur.
    const v = c.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.85);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.35)');
    c.fillStyle = v;
    c.fillRect(0, 0, W, H);
  }

  const fake = {
    async getUserMedia() {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 480;
      const c = canvas.getContext('2d');
      t0 = performance.now();
      const loop = () => {
        draw(c, canvas.width, canvas.height);
        requestAnimationFrame(loop);
      };
      loop();
      const stream = canvas.captureStream(60);
      return stream;
    },
    async enumerateDevices() {
      return [{ kind: 'videoinput', deviceId: 'demo', label: 'Caméra arrière', groupId: 'demo' }];
    },
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(navigator, 'mediaDevices', { value: fake, configurable: true });

  class DemoDetector {
    static async getSupportedFormats() {
      return ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
    }
    async detect() {
      return since() >= o.detectAt ? [{ rawValue: o.code, format: 'ean_13' }] : [];
    }
  }
  globalThis.BarcodeDetector = DemoDetector;
};
