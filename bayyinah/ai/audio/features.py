"""Audio features and quality measurements (numpy/scipy, no extra deps).

* Mel / linear filter banks, MFCC and LFCC (LFCC is the classic ASVspoof
  front-end; the research lab trains an LFCC baseline on it).
* Quality: speech duration, SNR estimate, clipping, effective bandwidth.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.fft import dct
from scipy.signal import stft, welch

SR = 16000


def frame_energy(x: np.ndarray, frame: int = 400, hop: int = 160) -> np.ndarray:
    if len(x) < frame:
        return np.array([float(np.mean(x**2))]) if len(x) else np.array([0.0])
    n = 1 + (len(x) - frame) // hop
    idx = np.arange(frame)[None, :] + hop * np.arange(n)[:, None]
    return np.mean(x[idx] ** 2, axis=1)


def _hz_to_mel(f: np.ndarray) -> np.ndarray:
    return 2595.0 * np.log10(1.0 + f / 700.0)


def _mel_to_hz(m: np.ndarray) -> np.ndarray:
    return 700.0 * (10 ** (m / 2595.0) - 1.0)


def filterbank(n_filters: int, n_fft: int, sr: int = SR, scale: str = "mel") -> np.ndarray:
    lo, hi = 0.0, sr / 2
    if scale == "mel":
        pts = _mel_to_hz(np.linspace(_hz_to_mel(np.array(lo)), _hz_to_mel(np.array(hi)), n_filters + 2))
    else:
        pts = np.linspace(lo, hi, n_filters + 2)
    bins = np.floor((n_fft + 1) * pts / sr).astype(int)
    fb = np.zeros((n_filters, n_fft // 2 + 1))
    for i in range(1, n_filters + 1):
        left, center, right = bins[i - 1], bins[i], bins[i + 1]
        center = max(center, left + 1)
        right = max(right, center + 1)
        fb[i - 1, left:center] = (np.arange(left, center) - left) / (center - left)
        fb[i - 1, center:right] = (right - np.arange(center, right)) / (right - center)
    return fb


def power_spectrogram(x: np.ndarray, n_fft: int = 512, hop: int = 160, win: int = 400) -> np.ndarray:
    _, _, z = stft(x, fs=SR, nperseg=win, noverlap=win - hop, nfft=n_fft, boundary=None, padded=False)
    return (np.abs(z) ** 2).T  # (frames, bins)


def cepstral(x: np.ndarray, n_ceps: int = 20, n_filters: int = 40, scale: str = "linear") -> np.ndarray:
    """LFCC (scale='linear') or MFCC (scale='mel'), shape (frames, n_ceps)."""
    p = power_spectrogram(x)
    fb = filterbank(n_filters, 512, scale=scale)
    e = np.log(np.maximum(p @ fb.T, 1e-10))
    return dct(e, type=2, axis=1, norm="ortho")[:, :n_ceps]


def cepstral_stats(x: np.ndarray, scale: str = "linear", n_ceps: int = 20) -> np.ndarray:
    """Utterance-level vector: mean and std of cepstra and their deltas (4 * n_ceps)."""
    c = cepstral(x, n_ceps=n_ceps, scale=scale)
    if len(c) < 3:
        return np.zeros(4 * n_ceps)
    d = np.diff(c, axis=0)
    return np.concatenate([c.mean(0), c.std(0), d.mean(0), d.std(0)])


@dataclass
class AudioQuality:
    duration_s: float
    speech_s: float
    snr_db: float | None
    clipping_ratio: float
    bandwidth_hz: float | None
    rms_dbfs: float
    score: float
    issues: list[str]

    def to_dict(self) -> dict[str, object]:
        return {k: (round(v, 4) if isinstance(v, float) else v) for k, v in self.__dict__.items()}


def speech_mask(n_samples: int, segments: list[tuple[int, int]]) -> np.ndarray:
    m = np.zeros(n_samples, dtype=bool)
    for s, e in segments:
        m[max(0, s) : min(n_samples, e)] = True
    return m


def assess_quality(x: np.ndarray, speech_segments: list[tuple[int, int]], bitrate: int | None) -> AudioQuality:
    duration = len(x) / SR
    mask = speech_mask(len(x), speech_segments)
    speech_s = float(mask.sum()) / SR
    issues: list[str] = []

    clip_ratio = float(np.mean(np.abs(x) >= 0.999)) if len(x) else 0.0
    rms = float(np.sqrt(np.mean(x**2))) if len(x) else 0.0
    rms_dbfs = 20 * np.log10(max(rms, 1e-9))

    snr_db: float | None = None
    if speech_s > 0.3:
        e = frame_energy(x)
        fmask = mask[np.minimum(np.arange(len(e)) * 160 + 200, len(x) - 1)]
        sp = e[fmask]
        ns = e[~fmask]
        noise = float(np.mean(ns)) if len(ns) >= 10 else float(np.percentile(e, 10))
        sig = float(np.mean(sp)) if len(sp) else float(np.mean(e))
        snr_db = float(np.clip(10 * np.log10(max(sig, 1e-12) / max(noise, 1e-12)), -5, 60))

    bandwidth: float | None = None
    voiced = x[mask] if speech_s > 0.5 else x
    if len(voiced) >= 2048:
        f, pxx = welch(voiced, fs=SR, nperseg=1024)
        total = float(np.sum(pxx))
        if total > 1e-12:  # digital silence has no meaningful bandwidth
            cum = np.cumsum(pxx) / total
            bandwidth = float(f[min(int(np.searchsorted(cum, 0.99)), len(f) - 1)])

    f_dur = min(1.0, speech_s / 4.0)
    f_snr = 1.0 if snr_db is None else float(np.clip((snr_db - 5.0) / 20.0, 0.2, 1.0))
    f_clip = 1.0 - min(0.5, clip_ratio * 50)
    f_band = 0.6 if (bandwidth is not None and bandwidth < 4000) else 1.0
    f_rate = 0.7 if (bitrate is not None and bitrate < 48000) else 1.0
    score = max(0.05, f_dur * f_snr * f_clip * f_band * f_rate)

    if speech_s < 1.0:
        issues.append("quality.no_speech" if speech_s < 0.2 else "quality.short_speech")
    elif speech_s < 3.0:
        issues.append("quality.short_speech")
    if snr_db is not None and snr_db < 12:
        issues.append("quality.low_snr")
    if clip_ratio > 0.002:
        issues.append("quality.clipping")
    if bandwidth is not None and bandwidth < 4000:
        issues.append("quality.narrowband")
    if bitrate is not None and bitrate < 48000:
        issues.append("quality.low_bitrate")
    return AudioQuality(duration, speech_s, snr_db, clip_ratio, bandwidth, rms_dbfs, score, issues)
