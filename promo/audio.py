"""Bande son du film RepEAT : musique house synthétisée (120 BPM, fa majeur) et bruitages calés sur l'image."""
import os

import numpy as np
from scipy import signal
from scipy.io import wavfile

SR = 48000
DUR = 40.0
N = int(SR * DUR)
rng = np.random.default_rng(11)
BEAT = 0.5


def mtof(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def buf():
    return np.zeros((N, 2))


def place(bus, x, t, gain=1.0, pan=0.0):
    """Ajoute un signal mono ou stéréo à l'instant t (s)."""
    i = int(round(t * SR))
    if i >= N:
        return
    if x.ndim == 1:
        l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
        x = np.stack([x * l * 1.414, x * r * 1.414], 1)
    j = min(N, i + len(x))
    if i < 0:
        x = x[-i:]
        i = 0
        j = min(N, len(x))
    bus[i:j] += x[: j - i] * gain


def tvec(d):
    return np.arange(int(d * SR)) / SR


def env_adsr(n, a, d, s, r, hold):
    t = np.arange(n) / SR
    e = np.where(t < a, t / max(a, 1e-4), 1.0)
    e = np.where((t >= a) & (t < a + d), 1 - (1 - s) * (t - a) / max(d, 1e-4), e)
    e = np.where((t >= a + d) & (t < hold), s, e)
    e = np.where(t >= hold, s * np.exp(-(t - hold) / max(r, 1e-4)), e)
    return e


def lp(x, f, order=2):
    sos = signal.butter(order, min(f, SR * 0.45), 'low', fs=SR, output='sos')
    return signal.sosfilt(sos, x, axis=0)


def hp(x, f, order=2):
    sos = signal.butter(order, f, 'high', fs=SR, output='sos')
    return signal.sosfilt(sos, x, axis=0)


def bp(x, f1, f2, order=2):
    sos = signal.butter(order, [f1, f2], 'band', fs=SR, output='sos')
    return signal.sosfilt(sos, x, axis=0)


def saw(f, t, phase=0.0):
    return 2 * ((f * t + phase) % 1.0) - 1


def sweep_lp(x, f0, f1, blocks=64):
    """Filtre passe-bas dont la coupure glisse de f0 à f1 (par blocs)."""
    out = np.zeros_like(x)
    n = len(x)
    edges = np.linspace(0, n, blocks + 1).astype(int)
    zi = None
    for k in range(blocks):
        f = f0 * (f1 / f0) ** (k / max(1, blocks - 1))
        sos = signal.butter(2, min(f, SR * 0.45), 'low', fs=SR, output='sos')
        if zi is None:
            zi = np.zeros((sos.shape[0], 2) + x.shape[1:])
        seg, zi = signal.sosfilt(sos, x[edges[k]:edges[k + 1]], axis=0, zi=zi)
        out[edges[k]:edges[k + 1]] = seg
    return out


# ---------- Instruments ----------
def kick(g=1.0):
    t = tvec(0.45)
    f = 45 + 110 * np.exp(-t * 28)
    ph = 2 * np.pi * np.cumsum(f) / SR
    x = np.sin(ph) * np.exp(-t * 7.5)
    x += 0.35 * np.exp(-t * 300) * rng.standard_normal(len(t)) * (t < 0.01)
    return np.tanh(x * 1.6) * g


def clap():
    t = tvec(0.35)
    n = rng.standard_normal(len(t))
    e = np.zeros_like(t)
    for k, o in enumerate([0, 0.011, 0.022]):
        e += np.where(t >= o, np.exp(-(t - o) * (180 if k < 2 else 22)), 0)
    return bp(n * e, 900, 5000) * 0.9


def hat(open_=False):
    t = tvec(0.25 if open_ else 0.06)
    x = hp(rng.standard_normal(len(t)), 7000) * np.exp(-t * (14 if open_ else 70))
    return x * (0.5 if open_ else 0.45)


def crash():
    t = tvec(2.5)
    x = hp(rng.standard_normal((len(t), 2)), 5000) * np.exp(-t * 2.2)[:, None]
    return x * 0.38


def boom():
    t = tvec(1.4)
    f = 32 + 70 * np.exp(-t * 9)
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 2.6)
    n = lp(rng.standard_normal(len(t)), 900) * np.exp(-t * 18) * 0.6
    return np.tanh((x + n) * 1.8)


def impact():
    t = tvec(0.6)
    f = 70 + 160 * np.exp(-t * 30)
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 8)
    n = bp(rng.standard_normal(len(t)), 1500, 6000) * np.exp(-t * 40)
    return np.tanh((x * 1.2 + n * 0.7) * 1.5)


def tick(f=1900, g=0.4):
    t = tvec(0.05)
    return (np.sin(2 * np.pi * f * t) * np.exp(-t * 120) + 0.3 * rng.standard_normal(len(t)) * np.exp(-t * 400)) * g


def pop(f0=900, f1=420, g=0.6):
    t = tvec(0.12)
    f = f1 + (f0 - f1) * np.exp(-t * 45)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 30) * g


def bell(m, d=1.6, g=0.5):
    t = tvec(d)
    f = mtof(m)
    mod = np.sin(2 * np.pi * f * 3.5 * t) * 2.2 * np.exp(-t * 6)
    x = np.sin(2 * np.pi * f * t + mod) * np.exp(-t * 3.2) + 0.25 * np.sin(2 * np.pi * f * 2 * t) * np.exp(-t * 5)
    return x * g * np.minimum(1, t / 0.003)


def pluck(m, d=0.35, g=0.5, bright=4000):
    t = tvec(d)
    f = mtof(m)
    x = saw(f, t) + saw(f * 1.004, t, .3)
    x = lp(x, bright) * np.exp(-t * 11)
    return x * g * 0.5 * np.minimum(1, t / 0.002)


def bass_note(m, d=0.22, g=0.8):
    t = tvec(d)
    f = mtof(m)
    x = 0.7 * np.sin(2 * np.pi * f * t) + 0.5 * lp(saw(f, t), 700)
    e = np.minimum(1, t / 0.004) * np.exp(-t * 6)
    e[-200:] *= np.linspace(1, 0, 200)
    return np.tanh(x * e * 1.4) * g


def supersaw(notes, d, cutoff=2400, g=0.25, attack=0.02, release=0.3):
    t = tvec(d + release)
    x = np.zeros((len(t), 2))
    for m in notes:
        f = mtof(m)
        for k, det in enumerate([-0.11, -0.06, -0.02, 0.02, 0.06, 0.11]):
            v = saw(f * 2 ** (det / 12), t, rng.random())
            x[:, k % 2] += v
    x = lp(x, cutoff)
    e = env_adsr(len(t), attack, 0.2, 0.8, release / 3, d)
    return x * e[:, None] * g / len(notes)


def whoosh(d=0.45, up=True, g=0.5):
    t = tvec(d)
    n = rng.standard_normal((len(t), 2))
    x = sweep_lp(n, 300 if up else 6000, 6000 if up else 300, 48)
    e = np.sin(np.pi * np.clip(t / d, 0, 1)) ** 1.5
    return x * e[:, None] * g


def riser(d):
    t = tvec(d)
    n = rng.standard_normal((len(t), 2))
    x = sweep_lp(n, 250, 9000, 80) * (t / d)[:, None] ** 2
    tone = saw(mtof(60) * 2 ** (t / d * 1.0), t) * (t / d) ** 2 * 0.15
    return x * 0.5 + lp(tone, 3000)[:, None]


def sparkle(d=0.8, g=0.3):
    t = tvec(d)
    x = np.zeros((len(t), 2))
    for _ in range(40):
        i = int(rng.random() * len(t) * 0.7)
        f = 3000 + rng.random() * 6000
        k = np.arange(len(t) - i) / SR
        x[i:, int(rng.random() * 2)] += np.sin(2 * np.pi * f * k) * np.exp(-k * 60) * 0.25
    return x * np.exp(-t * 2.5)[:, None] * g


def reverb(x, d=2.2, wet=0.3):
    t = tvec(d)
    ir = rng.standard_normal((len(t), 2)) * np.exp(-t * 3.2)[:, None]
    ir = lp(ir, 5000)
    ir /= np.sqrt((ir ** 2).sum(0))
    y = np.stack([signal.fftconvolve(x[:, c], ir[:, c])[:N] for c in range(2)], 1)
    return y * wet


def delay(x, dt, fb=0.35, wet=0.3, n=6):
    y = np.zeros_like(x)
    d = int(dt * SR)
    for k in range(1, n):
        s = d * k
        if s >= N:
            break
        ch = k % 2
        y[s:, ch] += x[:-s, (ch + 1) % 2] * (fb ** (k - 1))
    return y * wet


# ---------- Bus ----------
drums, bass, pads, arps, sfx, fx_rev = buf(), buf(), buf(), buf(), buf(), buf()

# A. Problème (0 - 3,85)
t = tvec(3.9)
drone = 0.5 * saw(mtof(29), t) + 0.5 * saw(mtof(36) * 1.003, t) + 0.25 * saw(mtof(42), t)
drone = sweep_lp(drone, 150, 700, 40) * np.minimum(1, t / 0.4) * np.where(t > 3.6, np.maximum(0, (3.9 - t) / 0.3), 1)
place(pads, drone * 0.55, 0.0)
for k in range(16):
    tt = k * 0.25
    if tt < 3.75:
        place(sfx, tick(1700 if k % 2 else 2300, 0.18 + 0.02 * k), tt, pan=0.3 if k % 2 else -0.3)
for k in range(10):
    place(sfx, tick(2600, 0.22), 2.5 + k * 0.125, pan=-0.2)
for i, tt in enumerate([0, .5, 1, 1.5, 2.0]):
    place(sfx, impact(), tt, 0.75 + 0.05 * i)
place(sfx, boom() * 0.6, 2.62)
place(sfx, whoosh(0.5, True, 0.45), 3.45)

# B. Question (3,85 - 6)
place(sfx, whoosh(0.35, False, 0.4), 3.85)
pad_q = supersaw([65, 69, 72, 76, 79], 2.0, cutoff=1800, g=0.5, attack=0.4, release=0.4)
place(pads, pad_q, 3.95)
place(sfx, riser(1.95) * 0.9, 4.0)
place(sfx, pop(700, 350, 0.5), 4.5)
for k in range(12):
    place(sfx, tick(1200 + k * 90, 0.12), 4.85 + k * 0.06, pan=0.2)
beep = np.sign(np.sin(2 * np.pi * 2093 * tvec(0.12))) * np.exp(-tvec(0.12) * 8) * 0.12
place(sfx, lp(beep, 6000), 5.6)
roll = [5.0, 5.25, 5.5, 5.625, 5.75, 5.8125, 5.875]
for k, tt in enumerate(roll):
    place(drums, clap() * (0.25 + k * 0.08), tt)

# C. Groove (6 - 30) + D. rafale (30 - 34)
prog = {
    'F': ([53, 57, 60, 64, 67], 41),
    'C': ([52, 55, 60, 62, 67], 36),
    'Dm': ([53, 57, 62, 64, 69], 38),
    'Bb': ([53, 58, 62, 65, 69], 34),
}
order = ['F', 'C', 'Dm', 'Bb']
kicks = []
for bar in range(12):  # 6 -> 30
    b0 = 6 + bar * 2
    ch, root = prog[order[bar % 4]]
    for b in range(4):
        tb = b0 + b * BEAT
        place(drums, kick(), tb, 0.95)
        kicks.append(tb)
        if b in (1, 3):
            place(drums, clap(), tb, 0.55)
        for s in range(4):
            ts = tb + s * BEAT / 4
            acc = 1.0 if s == 2 else (0.55 if s % 2 else 0.4)
            place(drums, hat(), ts, 0.5 * acc, pan=0.25)
        place(drums, hat(True), tb + BEAT / 2, 0.22, pan=-0.2)
        place(bass, bass_note(root + 12 if b % 2 else root, 0.22), tb + BEAT / 2, 0.7)
    cut = 1400 if bar < 1 else (2600 if bar < 9 else 3400)
    place(pads, supersaw(ch, 2.0, cutoff=cut, g=0.55, attack=0.03, release=0.25), b0)
    tones = sorted(ch) + [ch[1] + 12, ch[2] + 12]
    patt = [0, 2, 4, 6, 5, 3, 4, 2]
    if bar >= 1:
        for s in range(16):
            m = tones[patt[s % 8] % len(tones)] + 12
            place(arps, pluck(m, 0.3, 0.32, 3500 if bar < 9 else 5000), b0 + s * 0.125, pan=(-0.35 if s % 2 else 0.35))
place(drums, crash(), 6.0, 0.9)
place(sfx, boom() * 0.8, 6.0)
place(drums, crash(), 14.0, 0.45)
place(drums, crash(), 24.0, 0.5)
place(drums, crash(), 30.0, 0.7)

hits = ['F', 'C', 'Dm', 'Bb', 'F', 'C', 'Bb', 'C']
for i, h in enumerate(hits):
    th = 30 + i * 0.5
    ch, root = prog[h]
    place(drums, kick(), th, 1.0)
    kicks.append(th)
    place(drums, clap(), th + 0.25, 0.35)
    for s in range(4):
        place(drums, hat(), th + s * 0.125, 0.3, pan=0.25)
    place(pads, supersaw([m + 12 for m in ch], 0.28, cutoff=4500, g=0.75, attack=0.005, release=0.12), th)
    place(bass, bass_note(root, 0.4, 0.8), th)
    place(sfx, whoosh(0.22, True, 0.22), th - 0.12)
place(sfx, riser(1.0) * 0.45, 33.0)

# E. Fin (34 - 40)
place(drums, kick(1.1), 34.0)
kicks.append(34.0)
place(drums, crash(), 34.0, 0.9)
place(sfx, boom(), 34.0, 0.8)
place(pads, supersaw([53, 60, 65, 67, 69, 72], 4.6, cutoff=2600, g=0.7, attack=0.01, release=1.2), 34.0)
place(bass, bass_note(29 + 12, 3.0, 0.7), 34.0)
for i, m in enumerate([77, 81, 84, 89]):
    place(sfx, bell(m, 2.5, 0.28), 34.9 + i * 0.16, pan=(-0.4 + 0.27 * i))

# ---------- Bruitages calés sur l'image ----------
# S3 logo
place(sfx, whoosh(0.8, True, 0.35), 6.05)
place(sfx, pop(1100, 500, 0.6), 6.35)
for i in range(6):
    place(sfx, pop(700 + i * 90, 400 + i * 50, 0.28), 6.8 + i * 0.055, pan=-0.5 + i * 0.2)
place(sfx, whoosh(0.35, True, 0.4), 7.95)
# S4 taps et lignes
for tp in [8.75, 9.25, 9.75, 10.25, 12.0, 12.5]:
    place(sfx, pop(950, 520, 0.7), tp - 0.01, pan=0.3)
    place(sfx, tick(3200, 0.12), tp - 0.01, pan=0.3)
for i, tt in enumerate([10.65, 10.82, 10.99]):
    place(sfx, bell([72, 76, 79][i], 1.0, 0.22), tt, pan=-0.2 + 0.2 * i)
place(sfx, whoosh(0.4, True, 0.5), 13.85)
# S5
for i, tt in enumerate([14.6, 15.1, 15.6, 16.1]):
    place(sfx, pop(500, 260, 0.6), tt)
    place(sfx, bell([65, 69, 72, 77][i], 1.2, 0.2), tt + 0.03)
for i, m in enumerate([77, 81, 84, 89, 93]):
    place(sfx, bell(m, 1.8, 0.3), 16.6 + i * 0.045, pan=(-0.5 + 0.25 * i))
place(sfx, sparkle(1.0, 0.35), 16.6)
place(sfx, whoosh(0.45, True, 0.5), 19.9)
# S6
place(sfx, whoosh(0.9, False, 0.25), 20.2)
place(sfx, pop(800, 500, 0.35), 21.3)
place(sfx, whoosh(0.4, True, 0.45), 23.85)
# S7
for k in range(12):
    place(sfx, tick(1500 + k * 120, 0.09), 24.25 + k * 0.05, pan=-0.6 + k * 0.1)
for i, m in enumerate([72, 77, 81, 84, 89]):
    place(sfx, bell(m, 2.0, 0.32), 25.0 + i * 0.035, pan=(-0.4 + 0.2 * i))
place(sfx, sparkle(1.6, 0.5), 25.0)
place(sfx, impact() * 0.5, 25.0)
for i, tt in enumerate([25.85, 26.25, 26.65, 27.05]):
    place(sfx, pop(800 + i * 150, 450 + i * 80, 0.55), tt, pan=-0.45 + 0.3 * i)
# S9
place(sfx, whoosh(0.8, True, 0.3), 34.1)
place(sfx, pop(1100, 500, 0.55), 34.4)
for i in range(6):
    place(sfx, pop(700 + i * 90, 400 + i * 50, 0.25), 34.85 + i * 0.055, pan=-0.5 + i * 0.2)
place(sfx, pop(700, 450, 0.4), 35.75)

# ---------- Mixage ----------
tt = np.arange(N) / SR
side = np.ones(N)
for k in kicks:
    m = tt >= k
    seg = tt[m] - k
    side[m] = np.minimum(side[m], 1 - 0.7 * np.exp(-seg / 0.11) * (seg < 0.5))
side = side[:, None]

arps_wet = arps + delay(arps, 0.375, 0.4, 0.35)
music = drums * 0.55 + bass * side * 1.7 + pads * side * 0.75 + arps_wet * side * 1.6
music = hp(music, 30)
rev_in = pads * 0.35 + arps * 0.5 + sfx * 0.35
mix = music + sfx * 0.85 + reverb(rev_in, 2.4, 0.5)
fade = np.ones(N)
fade[tt > 38.8] = np.clip((40 - tt[tt > 38.8]) / 1.2, 0, 1)
mix *= fade[:, None]
def rms(x, a, b):
    i, j = int(a * SR), int(b * SR)
    return 20 * np.log10(np.sqrt((x[i:j] ** 2).mean()) + 1e-9)
for name, x in [('drums', drums * 0.55), ('bass', bass * side * 1.7), ('pads', pads * side * 0.75), ('arps', arps_wet * side * 1.6), ('sfx', sfx * 0.85)]:
    print(f"{name:6s}", ' '.join(f"{rms(x, a, b):6.1f}" for a, b in [(0, 3.8), (4, 5.9), (8, 14), (14, 20), (24, 30), (30, 34), (34, 39)]))
mix /= np.abs(mix).max()
mix = np.tanh(mix * 1.5) / np.tanh(1.5)
mix /= np.abs(mix).max() / 0.95
from numpy.fft import rfft, rfftfreq
seg = mix[int(14*SR):int(20*SR), 0]
sp = np.abs(rfft(seg)) ** 2; fr = rfftfreq(len(seg), 1 / SR)
tot = sp.sum()
for a, b in [(20, 60), (60, 250), (250, 2000), (2000, 8000), (8000, 20000)]:
    print(f"{a}-{b} Hz: {10*np.log10(sp[(fr>=a)&(fr<b)].sum()/tot):6.1f} dB")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'build')
os.makedirs(OUT, exist_ok=True)
wavfile.write(os.path.join(OUT, 'audio.wav'), SR, (mix * 32767).astype(np.int16))
print('ok', mix.shape, float(np.sqrt((mix ** 2).mean())))
