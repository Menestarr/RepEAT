"""Bande son d'un tutoriel : fond musical calme synthétisé (92 BPM, ré majeur) et bruitages calés sur les événements
du rendu (build/out/<slug>.events.json : touchers, frappes, glissements, intro, fin).

Usage : python3 tutos/audio.py <slug>   →  tutos/build/out/<slug>.wav
"""
import json
import os
import sys

import numpy as np
from scipy import signal
from scipy.io import wavfile

SR = 48000
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'build', 'out')

slug = sys.argv[1]
ev = json.load(open(os.path.join(OUT, f'{slug}.events.json')))
DUR = ev['duration'] + 0.2
N = int(SR * DUR)
# Graine tirée du nom : chaque tutoriel a ses petites variations, toujours les mêmes.
rng = np.random.default_rng(sum(map(ord, slug)))
BEAT = 60 / 92


def mtof(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def buf():
    return np.zeros((N, 2))


def tvec(d):
    return np.arange(int(d * SR)) / SR


def place(bus, x, t, gain=1.0, pan=0.0):
    i = int(round(t * SR))
    if i >= N or len(x) == 0:
        return
    if x.ndim == 1:
        l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
        x = np.stack([x * l * 1.414, x * r * 1.414], 1)
    if i < 0:
        x, i = x[-i:], 0
    j = min(N, i + len(x))
    bus[i:j] += x[: j - i] * gain


def lp(x, f, order=2):
    return signal.sosfilt(signal.butter(order, min(f, SR * 0.45), 'low', fs=SR, output='sos'), x, axis=0)


def hp(x, f, order=2):
    return signal.sosfilt(signal.butter(order, f, 'high', fs=SR, output='sos'), x, axis=0)


def bp(x, f1, f2, order=2):
    return signal.sosfilt(signal.butter(order, [f1, f2], 'band', fs=SR, output='sos'), x, axis=0)


# ---------- Instruments ----------
def epiano(m, d, g=0.3):
    """Piano électrique en synthèse FM : attaque douce, cloche légère qui s'éteint, trémolo lent."""
    t = tvec(d + 1.2)
    f = mtof(m) * (1 + (rng.random() - 0.5) * 0.0015)
    idx = 1.6 * np.exp(-t * 5) + 0.25
    x = np.sin(2 * np.pi * f * t + idx * np.sin(2 * np.pi * f * t))
    x += 0.18 * np.sin(2 * np.pi * f * 14 * t) * np.exp(-t * 30)
    e = np.minimum(1, t / 0.006) * np.exp(-t * 1.1)
    e *= np.where(t > d, np.exp(-(t - d) * 5), 1)
    trem = 1 + 0.12 * np.sin(2 * np.pi * 4.6 * t)
    return x * e * trem * g


def pad(notes, d, g=0.12):
    t = tvec(d)
    x = np.zeros((len(t), 2))
    for m in notes:
        for c, det in enumerate((-0.07, 0.07)):
            ph = rng.random()
            f = mtof(m) * 2 ** (det / 12)
            x[:, c] += 2 * ((f * t + ph) % 1.0) - 1
    x = lp(x, 1400, 2)
    a = np.minimum(1, t / 0.8) * np.minimum(1, (d - t) / 0.8)
    return x * a[:, None] * g / len(notes)


def bass(m, d, g=0.5):
    t = tvec(d)
    f = mtof(m)
    x = np.sin(2 * np.pi * f * t) + 0.15 * np.sin(4 * np.pi * f * t)
    e = np.minimum(1, t / 0.02) * np.exp(-t * 1.6)
    e[-400:] *= np.linspace(1, 0, 400)
    return x * e * g


def kick(g=0.6):
    t = tvec(0.35)
    f = 48 + 70 * np.exp(-t * 35)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 9) * g


def snap(g=0.18):
    t = tvec(0.18)
    n = bp(rng.standard_normal(len(t)), 1800, 6500) * np.exp(-t * 38)
    return n * g


def shaker(g=0.06):
    t = tvec(0.09)
    return hp(rng.standard_normal(len(t)), 6500) * np.sin(np.pi * t / 0.09) ** 2 * g


def tap_sfx():
    """Toucher : petit « tic » boisé, discret."""
    t = tvec(0.07)
    f = 1500 + 900 * np.exp(-t * 90)
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 75)
    x += 0.25 * bp(rng.standard_normal(len(t)), 2500, 7000) * np.exp(-t * 260)
    return x * 0.45


def key_sfx():
    t = tvec(0.04)
    x = bp(rng.standard_normal(len(t)), 2000, 6000) * np.exp(-t * 180)
    return x * 0.18


def whoosh(d=0.5, g=0.18, f0=400, f1=3500):
    t = tvec(d)
    n = rng.standard_normal((len(t), 2))
    out = np.zeros_like(n)
    edges = np.linspace(0, len(t), 33).astype(int)
    zi = None
    for k in range(32):
        f = f0 * (f1 / f0) ** (k / 31)
        sos = signal.butter(2, [f * 0.6, min(f * 1.6, SR * 0.45)], 'band', fs=SR, output='sos')
        if zi is None:
            zi = np.zeros((sos.shape[0], 2, 2))
        seg, zi = signal.sosfilt(sos, n[edges[k]:edges[k + 1]], axis=0, zi=zi)
        out[edges[k]:edges[k + 1]] = seg
    return out * (np.sin(np.pi * t / d) ** 2)[:, None] * g


def bell(m, d=1.6, g=0.2):
    t = tvec(d)
    f = mtof(m)
    x = np.sin(2 * np.pi * f * t + 1.4 * np.exp(-t * 7) * np.sin(2 * np.pi * f * 3.5 * t)) * np.exp(-t * 3)
    return x * g * np.minimum(1, t / 0.003)


def reverb(x, d=2.0, wet=0.25):
    t = tvec(d)
    ir = lp(rng.standard_normal((len(t), 2)) * np.exp(-t * 3.4)[:, None], 4500)
    ir /= np.sqrt((ir ** 2).sum(0))
    return np.stack([signal.fftconvolve(x[:, c], ir[:, c])[:N] for c in range(2)], 1) * wet


# ---------- Musique ----------
events = ev['events']
intro_end = next((e['t'] for e in events if e['type'] == 'caption'), 2.6)
outro = next((e['t'] for e in events if e['type'] == 'outro'), DUR - 2.8)
# Accords : Dmaj9, Bm9, Gmaj9, A6/9 (voicings serrés, médium).
CHORDS = [
    (38, [62, 66, 69, 73, 76]),
    (35, [62, 66, 69, 71, 73]),
    (31, [62, 66, 67, 71, 74]),
    (33, [61, 64, 66, 69, 71]),
]
music, perc, sfx = buf(), buf(), buf()
bar = 4 * BEAT
start = max(0.0, intro_end - 2 * BEAT)  # la pulsation entre juste avant le premier sous-titre
place(music, pad(CHORDS[0][1], intro_end + 0.6, 0.16), 0.0)
place(music, pad([m + 12 for m in CHORDS[0][1][:3]], intro_end + 0.6, 0.06), 0.0, pan=0.2)
nbars = int(np.ceil((outro - start) / bar))
for b in range(nbars):
    t0 = start + b * bar
    root, ch = CHORDS[b % 4]
    # Piano : accord sur le 1, rappel syncopé sur le 3-et.
    for k, m in enumerate(ch):
        place(music, epiano(m, 1.4, 0.075), t0 + k * 0.012, pan=-0.3 + 0.15 * k)
    for k, m in enumerate(ch[1:4]):
        place(music, epiano(m + (12 if b % 2 else 0), 0.5, 0.05), t0 + 2.5 * BEAT + k * 0.01, pan=0.25 - 0.2 * k)
    place(music, pad(ch[:3], bar + 0.4, 0.07), t0)
    place(music, bass(root, 1.6 * BEAT), t0)
    place(music, bass(root + (7 if b % 2 else 12), 1.2 * BEAT, 0.35), t0 + 2.5 * BEAT)
    for q in range(4):
        tb = t0 + q * BEAT
        if q in (0, 2):
            place(perc, kick(0.5 if q == 0 else 0.38), tb)
        if q in (1, 3):
            place(perc, snap(), tb, pan=0.1)
        for s in range(2):
            place(perc, shaker(0.05 if s else 0.035), tb + s * BEAT / 2 + 0.008 * rng.standard_normal(), pan=0.35)
# Fin : accord tenu qui s'éteint avec la carte de fin.
root, ch = CHORDS[0]
place(music, pad(ch, DUR - outro + 0.2, 0.15), outro - 0.1)
for k, m in enumerate(ch + [ch[2] + 12]):
    place(music, epiano(m, 2.4, 0.08), outro + 0.05 + k * 0.03, pan=-0.4 + 0.15 * k)
place(music, bass(root, 2.5, 0.45), outro + 0.05)

# ---------- Bruitages ----------
for e in events:
    t, ty = e['t'], e['type']
    if ty == 'tap':
        place(sfx, tap_sfx(), t, pan=0.1)
    elif ty == 'key':
        place(sfx, key_sfx(), t, pan=0.05 * rng.standard_normal())
    elif ty == 'swipe':
        place(sfx, whoosh(0.45, 0.08, 600, 2600), t)
    elif ty == 'intro':
        place(sfx, whoosh(1.0, 0.12, 300, 3000), 0.1)
        for i, m in enumerate([74, 78, 81]):
            place(sfx, bell(m, 1.6, 0.11), 0.45 + i * 0.09, pan=-0.3 + 0.3 * i)
        place(sfx, whoosh(0.7, 0.1, 500, 4000), max(0, intro_end - 0.9))
    elif ty == 'success':
        for i, m in enumerate([74, 78, 81, 86, 90]):
            place(sfx, bell(m, 1.8, 0.16), t + i * 0.06, pan=-0.4 + 0.2 * i)
    elif ty == 'outro':
        place(sfx, whoosh(0.8, 0.1, 400, 3500), t)
        for i, m in enumerate([81, 86, 90]):
            place(sfx, bell(m, 2.0, 0.12), t + 0.55 + i * 0.08, pan=-0.3 + 0.3 * i)

# ---------- Mixage ----------
tt = np.arange(N) / SR
music_bus = hp(music + perc * 0.9, 35)
# Fond plus bas pendant les gestes : les bruitages restent lisibles.
mix = music_bus * 0.55 + sfx * 0.9 + reverb(music * 0.4 + sfx * 0.3, 2.2, 0.3)
fade = np.clip((DUR - 0.1 - tt) / 1.2, 0, 1) * np.clip(tt / 0.05, 0, 1)
mix *= fade[:, None]
mix /= np.abs(mix).max() + 1e-9
mix = np.tanh(mix * 1.3) / np.tanh(1.3) * 0.95
wavfile.write(os.path.join(OUT, f'{slug}.wav'), SR, (mix * 32767).astype(np.int16))
print(f'{slug}.wav', f'{DUR:.1f} s')
