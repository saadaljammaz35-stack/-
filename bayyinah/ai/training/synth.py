"""Synthetic speech for research and demonstration (never voice cloning).

Uses Meta's MMS-TTS VITS voices (facebook/mms-tts-ara, facebook/mms-tts-eng,
CC-BY-NC-4.0). These are generic single-speaker voices: no real person's voice
is imitated. Generated audio is for non-commercial research and competition
demonstration only, and is labelled as synthetic wherever it is used.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
TTS_DIR = ROOT / "var" / "research-models"
LICENSE_NOTE = "Synthetic speech generated with facebook/mms-tts (CC-BY-NC-4.0). Non-commercial research/demo use only."

_models: dict[str, tuple[object, object]] = {}

_DIGITS_AR = {"0": "صفر", "1": "واحد", "2": "اثنين", "3": "ثلاثة", "4": "أربعة", "5": "خمسة", "6": "ستة", "7": "سبعة",
              "8": "ثمانية", "9": "تسعة"}  # fmt: skip


def _load(lang: str) -> tuple[object, object]:
    if lang not in _models:
        from transformers import AutoTokenizer, VitsModel

        path = TTS_DIR / ("mms-tts-ara" if lang == "ar" else "mms-tts-eng")
        if not path.exists():
            raise FileNotFoundError(f"TTS model not found at {path}; see docs/research/DATASET_CARDS.md")
        _models[lang] = (AutoTokenizer.from_pretrained(str(path)), VitsModel.from_pretrained(str(path)).eval())
    return _models[lang]


def synthesize(text: str, lang: str = "ar", seed: int = 0, speaking_rate: float = 1.0) -> tuple[np.ndarray, int]:
    import torch

    if lang == "ar":  # the Arabic vocabulary has no digits: spell them out
        text = "".join(_DIGITS_AR.get(ch, ch) for ch in text)
    tok, model = _load(lang)
    model.speaking_rate = speaking_rate  # type: ignore[attr-defined]
    torch.manual_seed(seed)
    with torch.inference_mode():
        wav = model(**tok(text, return_tensors="pt")).waveform[0].numpy()  # type: ignore[operator]
    sr = int(model.config.sampling_rate)  # type: ignore[attr-defined]
    peak = float(np.max(np.abs(wav))) or 1.0
    return (wav / peak * 0.8).astype(np.float32), sr


def write_audio(wav: np.ndarray, sr: int, out: Path, codec: str = "wav") -> Path:
    """Write PCM, then optionally transcode with FFmpeg (e.g. opus voice-note style)."""
    import wave

    out.parent.mkdir(parents=True, exist_ok=True)
    pcm = out.with_suffix(".tmp.wav")
    with wave.open(str(pcm), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes((np.clip(wav, -1, 1) * 32767).astype(np.int16).tobytes())
    if codec == "wav":
        pcm.replace(out)
        return out
    args = {"opus": ["-c:a", "libopus", "-b:a", "24k"], "mp3": ["-c:a", "libmp3lame", "-b:a", "64k"],
            "aac": ["-c:a", "aac", "-b:a", "64k"]}[codec]  # fmt: skip
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(pcm), *args, str(out)], check=True)
    pcm.unlink(missing_ok=True)
    return out
