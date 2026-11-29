"""Model runtime: lazy loading, caching, device selection, calibration lookup.

Operating modes (BAYYINAH_INFERENCE_MODE):
* cpu    - default. All catalog models run locally on CPU.
* gpu    - same models on CUDA when torch reports a usable device; falls back
           to CPU (and says so in the result) when no GPU is present.
* remote - delegates to an external inference endpoint ONLY when configured
           (URL + key) AND the user consented for that analysis. Never used
           silently; without configuration it behaves like "unavailable".
"""

from __future__ import annotations

import json
import os
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from .catalog import REPO_ROOT, Availability, ModelSpec, check_availability, load_catalog

RELIABILITY_PATH = REPO_ROOT / "ai" / "fusion" / "reliability.json"
CALIBRATION_PATH = REPO_ROOT / "ai" / "fusion" / "calibration.json"

_lock = threading.Lock()
_cache: dict[str, Any] = {}


class ModelUnavailable(Exception):
    def __init__(self, model_id: str, reason: str) -> None:
        super().__init__(f"{model_id}: {reason}")
        self.model_id = model_id
        self.reason = reason


@dataclass(frozen=True)
class LoadedModel:
    spec: ModelSpec
    obj: Any
    device: str
    load_ms: float


def inference_mode() -> str:
    return os.environ.get("BAYYINAH_INFERENCE_MODE", "cpu")


@lru_cache(maxsize=1)
def device() -> str:
    if inference_mode() == "gpu":
        try:
            import torch

            if torch.cuda.is_available():
                return "cuda"
        except ImportError:
            pass
    return "cpu"


def configure_threads() -> None:
    n = int(os.environ.get("BAYYINAH_INFERENCE_THREADS", "4"))
    try:
        import torch

        torch.set_num_threads(max(1, n))
    except ImportError:
        pass


def spec(model_id: str) -> ModelSpec:
    return load_catalog()[model_id]


def ensure_available(model_id: str) -> ModelSpec:
    s = spec(model_id)
    rep = check_availability(s)
    if rep.availability != Availability.AVAILABLE:
        raise ModelUnavailable(model_id, rep.reason or "unavailable")
    return s


def get(model_id: str, loader: Callable[[ModelSpec, str], Any]) -> LoadedModel:
    """Load once per process (thread-safe), then reuse."""
    with _lock:
        if model_id in _cache:
            return _cache[model_id]
        s = ensure_available(model_id)
        t0 = time.perf_counter()
        obj = loader(s, device())
        lm = LoadedModel(spec=s, obj=obj, device=device(), load_ms=(time.perf_counter() - t0) * 1000)
        _cache[model_id] = lm
        return lm


def unload_all() -> None:
    with _lock:
        _cache.clear()


def _json(path: Path) -> dict[str, Any]:
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return {}


def reliability(model_id: str) -> tuple[float, str]:
    """Reliability weight in [0, 1] and where it came from."""
    measured = _json(RELIABILITY_PATH).get("models", {}).get(model_id)
    if measured and "reliability" in measured:
        return float(measured["reliability"]), f"measured:{measured.get('run', 'unknown')}"
    return spec(model_id).reliability_prior, "prior"


def calibrate(model_id: str, raw: float) -> tuple[float, bool]:
    """Apply Platt scaling fitted by the research lab, if any.

    Returns (score, calibrated). Without fitted parameters the raw score is
    returned unchanged and flagged as uncalibrated.
    """
    import math

    params = _json(CALIBRATION_PATH).get("models", {}).get(model_id)
    if not params:
        return raw, False
    eps = 1e-6
    p = min(max(raw, eps), 1 - eps)
    logit = math.log(p / (1 - p))
    z = params["a"] * logit + params["b"]
    return 1.0 / (1.0 + math.exp(-z)), True


def peak_rss_mb() -> float | None:
    try:
        import resource

        return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0
    except Exception:
        return None


# ── loaders for each framework ───────────────────────────────────────────────


def load_hf_audio_classifier(s: ModelSpec, dev: str) -> tuple[Any, Any]:
    from transformers import AutoFeatureExtractor, AutoModelForAudioClassification

    path = str(s.local_dir)
    fe = AutoFeatureExtractor.from_pretrained(path, local_files_only=True)
    model = AutoModelForAudioClassification.from_pretrained(path, local_files_only=True).to(dev).eval()
    return fe, model


def load_hf_image_classifier(s: ModelSpec, dev: str) -> tuple[Any, Any]:
    from transformers import AutoImageProcessor, AutoModelForImageClassification

    path = str(s.local_dir)
    if s.config_assertions:
        cfg = json.loads((s.local_dir / "config.json").read_text())
        for key, expected in s.config_assertions.items():
            if cfg.get(key) != expected:
                raise ModelUnavailable(s.id, f"config assertion failed: {key}={cfg.get(key)!r}, expected {expected!r}")
    proc = AutoImageProcessor.from_pretrained(path, local_files_only=True)
    model = AutoModelForImageClassification.from_pretrained(path, local_files_only=True).to(dev).eval()
    return proc, model


def load_hf_nli(s: ModelSpec, dev: str) -> tuple[Any, Any]:
    from transformers import AutoModelForSequenceClassification, AutoTokenizer

    path = str(s.local_dir)
    tok = AutoTokenizer.from_pretrained(path, local_files_only=True)
    model = AutoModelForSequenceClassification.from_pretrained(path, local_files_only=True).to(dev).eval()
    return tok, model


def load_whisper(s: ModelSpec, dev: str) -> Any:
    from faster_whisper import WhisperModel

    threads = int(os.environ.get("BAYYINAH_INFERENCE_THREADS", "4"))
    return WhisperModel(
        str(s.local_dir),
        device="cuda" if dev == "cuda" else "cpu",
        compute_type="float16" if dev == "cuda" else "int8",
        cpu_threads=threads,
        local_files_only=True,
    )


def load_yunet(s: ModelSpec, _dev: str) -> Any:
    import cv2

    return cv2.FaceDetectorYN.create(
        str(s.local_dir / "face_detection_yunet_2023mar.onnx"), "", (320, 320), 0.7, 0.3, 50
    )
