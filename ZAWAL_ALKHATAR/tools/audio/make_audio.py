#!/usr/bin/env python3
"""يولّد أصوات اللعبة الأصلية من الصفر (تركيب صوتي بالكامل، بلا تسجيلات ولا مواد محمية).

صافرة الطوارئ خيالية ومختلفة عمدًا عن أي نغمة إنذار وطنية حقيقية.
Usage: python3 tools/audio/make_audio.py      (needs: numpy, scipy, ffmpeg with libvorbis)
"""
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfilt, sosfiltfilt

SR = 44100
OUT = Path(__file__).resolve().parents[2] / "assets/Audio"
rng = np.random.default_rng(24)


def t(sec):
    return np.arange(int(sec * SR)) / SR


def noise(sec):
    return rng.standard_normal(int(sec * SR))


def band(x, lo=None, hi=None, order=2):
    if lo and hi:
        sos = butter(order, [lo, hi], "bandpass", fs=SR, output="sos")
    elif lo:
        sos = butter(order, lo, "highpass", fs=SR, output="sos")
    else:
        sos = butter(order, hi, "lowpass", fs=SR, output="sos")
    return sosfilt(sos, x)


def env(sec, a=0.005, d=None, power=3.0):
    x = t(sec)
    rise = np.clip(x / a, 0, 1)
    return rise * np.exp(-power * x / (d or sec))


def sweep(freq):
    return np.sin(2 * np.pi * np.cumsum(freq) / SR)


def place(total, items):
    out = np.zeros(int(total * SR))
    for at, x in items:
        i = int(at * SR)
        n = min(len(x), len(out) - i)
        if n > 0:
            out[i:i + n] += x[:n]
    return out


def loop(x, fade=0.4):
    """Cross-fades the tail into the head so the file loops without a click."""
    n = int(fade * SR)
    ramp = np.sqrt(np.linspace(0, 1, n))
    head = x[:n] * ramp + x[-n:] * ramp[::-1]
    return np.concatenate([head, x[n:-n]])


def reverb(x, sec=1.2, wet=0.25, hi=5000):
    n = int(sec * SR)
    ir = band(rng.standard_normal(n), hi=hi) * np.exp(-6 * np.arange(n) / n)
    ir /= np.sqrt(np.sum(ir**2))
    size = len(x) + n
    tail = np.fft.irfft(np.fft.rfft(x, size) * np.fft.rfft(ir, size), size)
    dry = np.pad(x, (0, n))
    return dry * (1 - wet) + tail[: len(dry)] * wet


def tone(f, sec, harmonics=(1, 0.4, 0.2), a=0.01, power=4.0):
    x = t(sec)
    return sum(g * np.sin(2 * np.pi * f * (k + 1) * x) for k, g in enumerate(harmonics)) * env(sec, a, power=power)


def alarm_phone():
    notes = [(0, 880), (0.14, 1108.7), (0.28, 1318.5), (0.56, 1318.5), (0.7, 1108.7), (0.84, 1318.5)]
    return place(2.0, [(at, tone(f, 0.3, power=5)) for at, f in notes])


def ringtone():
    # لحن أصلي قصير على مقام قريب من الحجاز.
    scale = [293.66, 311.13, 369.99, 392.0, 440.0, 466.16, 523.25, 587.33]
    line = [4, 5, 4, 3, 2, 3, 4, 2, 1, 2, 3, 1, 0, 1, 2, 0]
    pluck = [(i * 0.2, tone(scale[n] * 2, 0.55, (1, 0.6, 0.35, 0.2, 0.1), 0.003, 6)) for i, n in enumerate(line)]
    drum = [(i * 0.4, tone(110, 0.2, (1, 0.3), 0.002, 9) * 0.7) for i in range(8)]
    return reverb(place(3.4, pluck + drum), 0.5, 0.15)[: int(3.6 * SR)]


def siren():
    # تموج ثلاثي بطيء + نبض منخفض: خيالية ولا تشبه نغمة إنذار حقيقية.
    x = t(9.0)
    f = 330 + 130 * (0.5 - 0.5 * np.cos(2 * np.pi * x / 3)) + 25 * np.sin(2 * np.pi * x / 1.5)
    voice = sweep(f) + 0.45 * sweep(f * 1.5) + 0.25 * sweep(f * 2.01)
    voice = np.tanh(1.6 * voice) * (0.75 + 0.25 * np.sin(2 * np.pi * 4 * x))
    return loop(reverb(band(voice, 180, 3200), 2.0, 0.35)[: int(9 * SR)], 0.5)


def all_clear():
    chord = [(0, 392.0), (0.45, 493.88), (0.9, 587.33), (1.35, 783.99)]
    parts = [(at, tone(f, 3.2, (1, 0.5, 0.25, 0.12), 0.03, 3)) for at, f in chord]
    return reverb(place(5, parts), 2.2, 0.4)


def door():
    creak = band(noise(0.35), 300, 1400) * env(0.35, 0.05) * 0.25 * (1 + np.sin(2 * np.pi * 38 * t(0.35)))
    thud = tone(82, 0.3, (1, 0.5, 0.2), 0.002, 9) + band(noise(0.3), hi=900) * env(0.3, 0.002, power=16) * 0.8
    latch = band(noise(0.05), 1800, 6000) * env(0.05, 0.001, power=8) * 0.5
    return reverb(place(0.8, [(0, latch), (0.05, creak), (0.38, thud), (0.42, latch * 0.8)]), 0.4, 0.15)


def garage():
    x = t(3.6)
    motor = sum(np.sin(2 * np.pi * 58 * k * x + k) / k for k in range(1, 9)) * 0.35
    rattle = np.zeros_like(x)
    for at in np.arange(0.1, 3.4, 0.115):
        c = band(noise(0.07), 700, 4200) * env(0.07, 0.001, power=9)
        i = int(at * SR)
        rattle[i:i + len(c)] += c * rng.uniform(0.5, 1)
    shape = np.clip(x / 0.2, 0, 1) * np.clip((3.6 - x) / 0.25, 0, 1)
    end = tone(60, 0.4, (1, 0.6), 0.002, 8) * 1.2
    return reverb(place(4.0, [(0, (motor + rattle * 0.7) * shape), (3.4, end)]), 0.7, 0.2)


def engine_loop():
    x = t(4.0)
    base = 50.0  # عدد صحيح من الدورات في الملف حتى تكون الحلقة نظيفة
    wave = sum(np.sin(2 * np.pi * base * k * x + k * k) * g for k, g in enumerate([0, 1, 0.8, 0.35, 0.5, 0.2, 0.25, 0.1, 0.12]))
    wave *= 1 + 0.18 * np.sin(2 * np.pi * 12.5 * x)
    return loop(np.tanh(wave * 0.8) + band(noise(4.0), 90, 700) * 0.12, 0.3)


def horn():
    x = t(1.5)
    wave = np.tanh(2.2 * (np.sin(2 * np.pi * 420 * x) + 0.9 * np.sin(2 * np.pi * 510 * x) + 0.3 * np.sin(2 * np.pi * 840 * x)))
    return loop(band(wave, 250, 4500), 0.1)


def indicator():
    click = band(noise(0.03), 1500, 7000) * env(0.03, 0.0008, power=9)
    low = tone(900, 0.03, (1,), 0.001, 9) * 0.4
    return place(0.12, [(0, click + low)])


def wind_loop():
    x = t(14)
    gust = 0.55 + 0.3 * np.sin(2 * np.pi * x / 7) + 0.15 * np.sin(2 * np.pi * x / 3.5 + 1)
    return loop(band(noise(14), 90, 520) * gust + band(noise(14), 600, 1500) * gust**3 * 0.25, 1.5)


def rain_loop():
    n = 10
    bed = band(noise(n), 900, 9000) * 0.35 + band(noise(n), 200, 900) * 0.2
    drops = np.zeros(n * SR)
    for at in rng.uniform(0, n - 0.05, 900):
        d = tone(rng.uniform(1400, 4200), 0.03, (1,), 0.001, 8) * rng.uniform(0.1, 0.5)
        i = int(at * SR)
        drops[i:i + len(d)] += d
    return loop(bed + drops * 0.6, 1.0)


def rumble(sec, hi, crack):
    body = band(noise(sec), hi=hi, order=3) * env(sec, 0.03, power=4)
    body *= 1 + 0.6 * band(noise(sec), hi=5) / 0.02 * 0.02
    hit = band(noise(0.5), 300, 5000) * env(0.5, 0.002, power=7) * crack
    return place(sec, [(0, body / np.max(np.abs(body))), (0, hit)])


def thunder():
    return reverb(rumble(5.0, 160, 0.35), 2.5, 0.3)


def sky_burst():
    # انفجار بعيد في السماء: مكتوم وواسع.
    return reverb(rumble(2.6, 260, 0.12), 2.5, 0.45, 1800)


def shield_hum():
    x = t(8.0)
    wave = sum(np.sin(2 * np.pi * f * x + p) * g for f, p, g in [(110, 0, 1), (110.5, 1, 0.8), (165, 2, 0.5), (220.25, 0, 0.35), (330, 1, 0.2), (660, 0, 0.06)])
    return loop(wave * (0.8 + 0.2 * np.sin(2 * np.pi * x / 4)), 0.5)


def footstep():
    grit = band(noise(0.14), 900, 5000) * env(0.14, 0.004, power=7) * 0.6
    heel = tone(95, 0.12, (1, 0.3), 0.002, 9)
    return place(0.2, [(0, heel), (0.015, grit)])


def breath():
    inhale = band(noise(0.9), 700, 3200) * np.sin(np.pi * t(0.9) / 0.9) ** 2 * 0.6
    exhale = band(noise(1.1), 300, 1800) * np.sin(np.pi * t(1.1) / 1.1) ** 1.5
    return place(2.2, [(0, inhale), (1.05, exhale)])


def puzzle_good():
    return reverb(place(0.7, [(0, tone(659.25, 0.35)), (0.11, tone(987.77, 0.5))]), 0.5, 0.2)


def puzzle_bad():
    return reverb(place(0.7, [(0, tone(233.08, 0.3, (1, 0.7, 0.5))), (0.16, tone(174.61, 0.45, (1, 0.7, 0.5)))]), 0.4, 0.15)


def brass(f, sec):
    x = t(sec)
    bright = np.clip(x / 0.09, 0, 1)
    wave = sum(np.sin(2 * np.pi * f * k * x * (1 + 0.0007 * np.sin(2 * np.pi * 5 * x))) / k ** (2.1 - 0.9 * bright) for k in range(1, 11))
    return wave * np.clip(x / 0.04, 0, 1) * np.clip((sec - x) / 0.08, 0, 1)


def snare():
    return band(noise(0.16), 900, 8000) * env(0.16, 0.001, power=7) + tone(185, 0.16, (1,), 0.001, 9) * 0.6


def parade():
    # مارش أصلي قصير لحفل التخرج (لا يقتبس نشيدًا وطنيًا ولا لحنًا معروفًا).
    beat = 0.5
    tune = [(0, 392, 1), (1, 523.25, 1), (2, 659.25, 1.5), (3.5, 587.33, 0.5), (4, 523.25, 1), (5, 587.33, 1), (6, 783.99, 2),
            (8, 880, 1), (9, 783.99, 1), (10, 659.25, 1.5), (11.5, 523.25, 0.5), (12, 587.33, 1), (13, 493.88, 1), (14, 523.25, 2)]
    harmony = [(0, 261.63, 4), (4, 293.66, 2), (6, 392 / 2, 2), (8, 349.23, 2), (10, 261.63, 2), (12, 392 / 2, 2), (14, 261.63, 2)]
    items = [(b * beat, brass(f, d * beat * 0.95) * 0.5) for b, f, d in tune]
    items += [(b * beat, brass(f, d * beat * 0.98) * 0.28 + brass(f * 1.5, d * beat * 0.98) * 0.2) for b, f, d in harmony]
    for b in range(16):
        items.append((b * beat, tone(66, 0.35, (1, 0.4), 0.002, 8) * 1.3))
        items += [((b + 0.5) * beat, snare() * 0.5), ((b + 0.75) * beat, snare() * 0.3)]
    return reverb(place(16 * beat + 0.6, items), 1.6, 0.28)


def pluck(f, sec, damp=0.996):
    """Karplus-Strong: وتر قريب من العود."""
    n = int(SR / f)
    buf = band(rng.uniform(-1, 1, n * 4), hi=3800)[-n:]
    total = int(sec * SR)
    out = np.empty(total)
    for start in range(0, total, n):
        size = min(n, total - start)
        out[start:start + size] = buf[:size]
        buf = damp * 0.5 * (buf + np.roll(buf, 1))
    return out * env(sec, 0.002, power=2)


def theme_calm():
    # تقسيم هادئ أصلي على مقام نهاوند: وتر فوق طبقة دافئة.
    n = {"C": 130.81, "D": 146.83, "Eb": 155.56, "F": 174.61, "G": 196.0, "Ab": 207.65, "Bb": 233.08}
    phrase = [(0, "C", 2), (1.5, "Eb", 2), (2.25, "D", 2), (3, "C", 2), (5, "G", 2), (6.5, "F", 2), (7.25, "Eb", 2), (8, "D", 2),
              (10, "Eb", 2), (11, "F", 2), (12, "G", 2), (13.5, "Ab", 2), (14.25, "G", 2), (15, "F", 2), (16.5, "Eb", 2), (17.25, "D", 2), (18, "C", 2),
              (20, "C", 4), (21.5, "Bb", 2), (22.25, "Ab", 2), (23, "G", 2), (25, "F", 2), (26, "G", 2), (27, "Eb", 2), (28.5, "D", 2), (30, "C", 2)]
    items = [(at, pluck(n[k] * m, 3.0) * 0.8) for at, k, m in phrase]
    total = 36
    x = t(total)
    pad = np.zeros_like(x)
    for start, chord in [(0, "C Eb G"), (9, "F Ab C"), (18, "C Eb G"), (27, "G Bb D")]:
        shape = np.clip((x - start) / 3, 0, 1) * np.clip((start + 10.5 - x) / 3, 0, 1)
        for name in chord.split():
            pad += (np.sin(2 * np.pi * n[name] * x) + 0.4 * np.sin(2 * np.pi * n[name] * 1.003 * x)) * shape * 0.11
    return loop(reverb(place(total, items) + pad, 2.6, 0.35)[: total * SR], 1.5)


SOUNDS = [alarm_phone, ringtone, siren, all_clear, door, garage, engine_loop, horn, indicator, wind_loop, rain_loop, thunder,
          sky_burst, shield_hum, footstep, breath, puzzle_good, puzzle_bad, parade, theme_calm]
LOOPS = {"siren", "engine_loop", "horn", "wind_loop", "rain_loop", "shield_hum", "theme_calm"}


def write(name, x):
    sos = butter(2, 28, "highpass", fs=SR, output="sos")
    if name in LOOPS:
        n = len(x)
        x = sosfiltfilt(sos, np.tile(x, 3))[n:2 * n]  # يبقى آخر الملف متصلًا بأوله
    else:
        x = sosfiltfilt(sos, x)
        fade = min(len(x), int(0.02 * SR))
        x[-fade:] *= np.linspace(1, 0, fade)
    x = x / np.max(np.abs(x)) * 0.89
    raw = (x * 32767).astype("<i2").tobytes()
    subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-y", "-f", "s16le", "-ar", str(SR), "-ac", "1", "-i", "-",
         "-c:a", "libvorbis", "-q:a", "5", "-map_metadata", "-1", str(OUT / f"{name}.ogg")],
        input=raw, check=True)
    return f"{name:14s} {len(x) / SR:5.2f}s"


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    made = [(fn.__name__, fn()) for fn in SOUNDS]
    with ThreadPoolExecutor(4) as pool:
        for line in pool.map(lambda item: write(*item), made):
            print(line)
