"""BAYYINAH Voice Intelligence.

Pipeline: decode (sandboxed FFmpeg) -> voice activity detection (Silero) ->
quality assessment -> 4 s windows over speech -> two independently trained
deepfake detectors (XLS-R and AST) per window -> speech-to-text (Whisper) ->
Language Shield on the transcript.

Two separate questions, two separate dimensions:
* "Is this voice synthetic?"      -> media_authenticity signals (detectors)
* "Is this conversation a scam?"  -> fraud_intent signals (transcript)
A real human scammer and a synthetic but harmless voice are both possible.
"""

from __future__ import annotations

import math
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from bayyinah_inference import runtime

from ..core.media import decode_audio
from ..core.types import Cancelled, Dimension, EngineOutput, Evidence, Progress, Quality, Signal, Status
from ..text.engine import analyze_text
from .features import SR, AudioQuality, assess_quality

ENGINE = "voice"
ENGINE_VERSION = "voice-intelligence-1.0.0"
DETECTORS = ("voice.xlsr-deepfake", "voice.ast-asvspoof5")
WINDOW_S = 4.0
HOP_S = 2.0
MIN_SPEECH_S = 1.0
SEGMENT_THRESHOLD = 0.5


@dataclass
class Window:
    start: int
    end: int
    speech_fraction: float


_vad_model: Any = None


def _vad(audio: np.ndarray) -> list[tuple[int, int]]:
    global _vad_model
    import torch
    from silero_vad import get_speech_timestamps, load_silero_vad

    if _vad_model is None:
        _vad_model = load_silero_vad(onnx=True)
    ts = get_speech_timestamps(torch.from_numpy(audio), _vad_model, sampling_rate=SR)
    return [(int(t["start"]), int(t["end"])) for t in ts]


def make_windows(n: int, speech: list[tuple[int, int]], max_windows: int) -> list[Window]:
    win, hop = int(WINDOW_S * SR), int(HOP_S * SR)
    mask = np.zeros(n, dtype=bool)
    for s, e in speech:
        mask[s:e] = True
    out: list[Window] = []
    if n <= win:
        frac = float(mask.mean()) if n else 0.0
        return [Window(0, n, frac)] if frac > 0 else []
    for start in range(0, n - win + 1, hop):
        frac = float(mask[start : start + win].mean())
        if frac >= 0.5:
            out.append(Window(start, start + win, frac))
    if not out and mask.any():  # speech exists but is sparse: centre one window on it
        first = speech[0][0]
        start = max(0, min(first - win // 4, n - win))
        out.append(Window(start, start + win, float(mask[start : start + win].mean())))
    if len(out) > max_windows:  # bound CPU time: evenly spaced subset
        idx = np.linspace(0, len(out) - 1, max_windows).round().astype(int)
        out = [out[i] for i in sorted(set(idx.tolist()))]
    return out


def _spoof_index(model: Any, model_id: str) -> int:
    label = runtime.spec(model_id).labels.get("spoof")
    for idx, name in model.config.id2label.items():
        if str(name).lower() == str(label).lower():
            return int(idx)
    raise runtime.ModelUnavailable(model_id, "spoof label not found in model config")


def run_detector(model_id: str, audio: np.ndarray, windows: list[Window], batch: int = 4) -> tuple[list[float], float]:
    import torch

    lm = runtime.get(model_id, runtime.load_hf_audio_classifier)
    fe, model = lm.obj
    spoof = _spoof_index(model, model_id)
    scores: list[float] = []
    t0 = time.perf_counter()
    with torch.inference_mode():
        for i in range(0, len(windows), batch):
            chunk = [audio[w.start : w.end] for w in windows[i : i + batch]]
            # pad short chunks to equal length (detectors expect fixed windows)
            L = max(len(c) for c in chunk)
            chunk = [np.pad(c, (0, L - len(c))) if len(c) < L else c for c in chunk]
            inputs = fe(chunk, sampling_rate=SR, return_tensors="pt", padding=True)
            inputs = {k: v.to(lm.device) for k, v in inputs.items()}
            probs = torch.softmax(model(**inputs).logits.float(), dim=-1)[:, spoof]
            scores.extend(float(p) for p in probs)
    return scores, (time.perf_counter() - t0) * 1000


def transcribe(audio: np.ndarray, model_id: str) -> dict[str, Any]:
    lm = runtime.get(model_id, runtime.load_whisper)
    t0 = time.perf_counter()
    segments, info = lm.obj.transcribe(audio, beam_size=1, vad_filter=True, condition_on_previous_text=False)
    segs = []
    text_parts: list[str] = []
    time_map: list[tuple[int, int, int, int]] = []
    cursor = 0
    logprobs, no_speech = [], []
    for s in segments:
        t = s.text.strip()
        if not t:
            continue
        if text_parts:
            cursor += 1  # joining space
        start_c, end_c = cursor, cursor + len(t)
        text_parts.append(t)
        cursor = end_c
        segs.append({"start_ms": int(s.start * 1000), "end_ms": int(s.end * 1000), "text": t,
                     "avg_logprob": round(s.avg_logprob, 3), "no_speech_prob": round(s.no_speech_prob, 3)})  # fmt: skip
        time_map.append((start_c, end_c, int(s.start * 1000), int(s.end * 1000)))
        logprobs.append(s.avg_logprob)
        no_speech.append(s.no_speech_prob)
    conf = float(np.clip(math.exp(float(np.mean(logprobs))) * (1 - float(np.mean(no_speech))), 0.05, 1.0)) if logprobs else 0.0
    return {
        "text": " ".join(text_parts),
        "segments": segs,
        "time_map": time_map,
        "language": info.language,
        "language_probability": round(float(info.language_probability), 3),
        "confidence": round(conf, 3),
        "latency_ms": (time.perf_counter() - t0) * 1000,
        "device": lm.device,
    }


def _segments_from_windows(windows: list[Window], per_model: dict[str, list[float]]) -> list[dict[str, Any]]:
    if not per_model:
        return []
    n = len(windows)
    avg = [float(np.mean([scores[i] for scores in per_model.values()])) for i in range(n)]
    agree = [sum(1 for scores in per_model.values() if scores[i] >= SEGMENT_THRESHOLD) for i in range(n)]
    segs: list[dict[str, Any]] = []
    cur: dict[str, Any] | None = None
    for i, w in enumerate(windows):
        if avg[i] >= SEGMENT_THRESHOLD:
            if cur and w.start <= cur["end_sample"]:
                cur["end_sample"] = w.end
                cur["scores"].append(avg[i])
                cur["agree"] = min(cur["agree"], agree[i])
            else:
                cur = {"start_sample": w.start, "end_sample": w.end, "scores": [avg[i]], "agree": agree[i]}
                segs.append(cur)
        else:
            cur = None
    return [
        {"start_ms": int(s["start_sample"] / SR * 1000), "end_ms": int(s["end_sample"] / SR * 1000),
         "score": round(float(np.mean(s["scores"])), 4), "models_agreeing": s["agree"], "models_total": len(per_model)}
        for s in segs
    ]  # fmt: skip


def analyze_audio_array(
    audio: np.ndarray,
    *,
    sha256: str,
    bitrate: int | None = None,
    origin: str = "audio",
    progress: Progress | None = None,
    check_cancel: Callable[[], bool] | None = None,
    max_windows: int = 30,
    asr_model_id: str = "asr.whisper-small",
    run_asr: bool = True,
    detectors: tuple[str, ...] = DETECTORS,
) -> list[EngineOutput]:
    """Returns [voice_output, language_output(transcript)]."""
    progress = progress or Progress()
    t_start = time.perf_counter()
    timings: dict[str, float] = {}
    group = f"{origin}:{sha256}"

    def cancelled() -> None:
        if check_cancel and check_cancel():
            raise Cancelled()

    progress(5, "voice_activity_detection")
    t0 = time.perf_counter()
    speech = _vad(audio)
    timings["vad_ms"] = (time.perf_counter() - t0) * 1000
    aq: AudioQuality = assess_quality(audio, speech, bitrate)
    quality = Quality(score=round(aq.score, 4), factors=aq.to_dict(), issues=aq.issues)
    evidence: list[Evidence] = [
        Evidence(code=i, kind="indicator", severity="info",
                 detail={"seconds": round(aq.speech_s, 1), "snr": None if aq.snr_db is None else round(aq.snr_db, 1)})
        for i in aq.issues
    ]  # fmt: skip
    cancelled()

    signals: list[Signal] = []
    models: list[dict[str, Any]] = []
    per_model: dict[str, list[float]] = {}
    windows = make_windows(len(audio), speech, max_windows)
    insufficient = aq.speech_s < MIN_SPEECH_S or not windows

    for k, model_id in enumerate(detectors):
        if insufficient:
            signals.append(Signal(model_id, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.INSUFFICIENT,
                                  correlation_group=group, reason=f"only {aq.speech_s:.1f}s of speech"))  # fmt: skip
            continue
        progress(10 + 30 * k, f"deepfake_model_{k + 1}")
        try:
            scores, ms = run_detector(model_id, audio, windows)
        except runtime.ModelUnavailable as exc:
            signals.append(Signal(model_id, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.UNAVAILABLE,
                                  correlation_group=group, reason=exc.reason))  # fmt: skip
            continue
        except Cancelled:
            raise
        except Exception as exc:
            signals.append(Signal(model_id, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.ERROR,
                                  correlation_group=group, reason=f"model error: {type(exc).__name__}"))  # fmt: skip
            continue
        cancelled()
        timings[f"{model_id}_ms"] = ms
        per_model[model_id] = scores
        raw = float(np.mean(scores))
        score, cal = runtime.calibrate(model_id, raw)
        rel, rel_src = runtime.reliability(model_id)
        signals.append(
            Signal(
                source=model_id, engine=ENGINE, dimension=Dimension.MEDIA_AUTHENTICITY, status=Status.OK,
                score=round(score, 4), input_quality=quality.score, reliability=rel, calibrated=cal,
                correlation_group=group,
                detail={"raw_mean": round(raw, 4), "max": round(max(scores), 4), "std": round(float(np.std(scores)), 4),
                        "windows": len(scores), "reliability_source": rel_src,
                        "window_scores": [round(s, 4) for s in scores]},
            )
        )  # fmt: skip
        models.append({"id": model_id, "version": runtime.spec(model_id).version, "calibrated": cal,
                       "device": runtime.device(), "latency_ms": round(ms, 1), "windows": len(scores)})  # fmt: skip

    segments = _segments_from_windows(windows, per_model)
    for seg in segments:
        sev = "high" if seg["models_agreeing"] == seg["models_total"] and seg["models_total"] > 1 else "medium"
        evidence.append(Evidence(code="voice.synthetic_segment", kind="segment", severity=sev, score=seg["score"],
                                 start_ms=seg["start_ms"], end_ms=seg["end_ms"],
                                 detail={"models_agreeing": seg["models_agreeing"], "models_total": seg["models_total"],
                                         "start": round(seg["start_ms"] / 1000, 1), "end": round(seg["end_ms"] / 1000, 1)}))  # fmt: skip
    if per_model:
        means = {m: float(np.mean(s)) for m, s in per_model.items()}
        if len(means) > 1 and max(means.values()) - min(means.values()) > 0.5:
            evidence.append(Evidence(code="voice.models_disagree", kind="indicator", severity="info",
                                     detail={m: round(v, 3) for m, v in means.items()}))  # fmt: skip
        stds = [float(np.std(s)) for s in per_model.values() if len(s) > 2]
        if stds and max(stds) > 0.3:
            evidence.append(Evidence(code="voice.score_unstable", kind="indicator", severity="low"))
        overall = [float(np.mean([s[i] for s in per_model.values()])) for i in range(len(windows))]
        if len(overall) >= 3 and np.mean(np.array(overall) >= SEGMENT_THRESHOLD) >= 0.8:
            evidence.append(Evidence(code="voice.synthetic_overall", kind="indicator", severity="high"))

    timeline = [{"start_ms": int(w.start / SR * 1000), "end_ms": int(w.end / SR * 1000),
                 "scores": {m: round(s[i], 4) for m, s in per_model.items()}} for i, w in enumerate(windows)]  # fmt: skip

    # ── transcript -> Language Shield ───────────────────────────────────────
    lang_out: EngineOutput | None = None
    asr_summary: dict[str, Any] = {"status": "not_run"}
    if run_asr and aq.speech_s >= MIN_SPEECH_S:
        progress(72, "speech_to_text")
        try:
            tr = transcribe(audio, asr_model_id)
            timings["asr_ms"] = tr["latency_ms"]
            asr_summary = {"status": "ok", "language": tr["language"], "language_probability": tr["language_probability"],
                           "confidence": tr["confidence"], "model": asr_model_id, "device": tr["device"]}  # fmt: skip
            models.append({"id": asr_model_id, "version": runtime.spec(asr_model_id).version,
                           "latency_ms": round(tr["latency_ms"], 1)})  # fmt: skip
            cancelled()
            progress(88, "transcript_analysis")
            if tr["text"].strip():
                lang_out = analyze_text(tr["text"], correlation_key=sha256, origin="transcript",
                                        upstream_quality=tr["confidence"], time_map=tr["time_map"])  # fmt: skip
                lang_out.summary["transcript"] = tr["text"]
                lang_out.summary["segments"] = tr["segments"]
                lang_out.summary["asr"] = asr_summary
                evidence.append(Evidence(code="voice.transcript_analyzed", kind="indicator", severity="info"))
        except runtime.ModelUnavailable as exc:
            asr_summary = {"status": "unavailable", "reason": exc.reason}
        except Cancelled:
            raise
        except Exception as exc:
            asr_summary = {"status": "error", "reason": type(exc).__name__}
    if lang_out is None:
        reason = asr_summary.get("reason") or ("no speech" if aq.speech_s < MIN_SPEECH_S else "transcription unavailable")
        st = Status.INSUFFICIENT if aq.speech_s < MIN_SPEECH_S else Status.UNAVAILABLE
        lang_out = EngineOutput(
            engine="language", engine_version="language-shield", status=st,
            signals=[Signal("language.rules-v1", "language", Dimension.FRAUD_INTENT, st,
                            correlation_group=f"transcript:{sha256}", reason=str(reason))],
            summary={"origin": "transcript", "asr": asr_summary},
        )  # fmt: skip

    status = Status.OK if any(s.status == Status.OK for s in signals) else (
        Status.INSUFFICIENT if insufficient else Status.UNAVAILABLE
    )
    progress(98, "voice_done")
    timings["total_ms"] = (time.perf_counter() - t_start) * 1000
    voice_out = EngineOutput(
        engine=ENGINE,
        engine_version=ENGINE_VERSION,
        status=status,
        signals=signals,
        evidence=evidence,
        quality=quality,
        summary={"duration_s": round(aq.duration_s, 2), "speech_s": round(aq.speech_s, 2),
                 "speech_segments_ms": [[int(s / SR * 1000), int(e / SR * 1000)] for s, e in speech[:200]],
                 "timeline": timeline, "suspicious_segments": segments, "asr": asr_summary},
        limitations=["limit.authenticity_vs_fraud", "limit.new_generators", "limit.dialect_coverage"],
        timings_ms={k: round(v, 1) for k, v in timings.items()},
        models=models,
    )  # fmt: skip
    return [voice_out, lang_out]


def analyze_audio_file(path: Path, *, sha256: str, max_seconds: float, bitrate: int | None = None, **kw: Any) -> list[EngineOutput]:
    audio = decode_audio(path, max_seconds=max_seconds)
    return analyze_audio_array(audio, sha256=sha256, bitrate=bitrate, **kw)
