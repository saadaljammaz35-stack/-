"""BAYYINAH Vision Intelligence (video).

Adaptive frame sampling -> face localisation -> per-frame face-manipulation
and AI-generation detectors -> temporal statistics of those model outputs ->
audio track through Voice Intelligence (authenticity + transcript).

What it deliberately does NOT do:
* treat blinking, eye movement or lighting changes alone as deepfake proof;
* identify people or search for faces anywhere;
* estimate lip-sync without a validated model (reported as unavailable);
* draw heat maps that no model produced: frame boxes come from the face
  detector and scores from the classifiers, nothing else.
"""

from __future__ import annotations

import io
import itertools
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from bayyinah_inference import runtime

from ..audio.engine import analyze_audio_array
from ..core.media import ProbeSummary, decode_audio, extract_frames
from ..core.types import Cancelled, Dimension, EngineOutput, Evidence, Progress, Quality, Signal, Status
from ..image import detectors

ENGINE = "vision"
ENGINE_VERSION = "vision-intelligence-1.0.0"
LIPSYNC_ID = "vision.lipsync"


def frame_times(duration: float, min_frames: int = 8, max_frames: int = 24) -> list[float]:
    n = int(np.clip(round(duration), min_frames, max_frames))
    lo, hi = min(0.2, duration * 0.05), max(duration - 0.2, duration * 0.95)
    return [round(float(t), 3) for t in np.linspace(lo, hi, n)]


def _thumb(rgb: np.ndarray, box: dict[str, Any] | None) -> bytes:
    img = Image.fromarray(rgb)
    if box:
        from PIL import ImageDraw

        d = ImageDraw.Draw(img)
        d.rectangle([box["x"], box["y"], box["x"] + box["w"], box["y"] + box["h"]], outline=(18, 220, 178), width=3)
    img.thumbnail((360, 360))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=80)
    return buf.getvalue()


def analyze_video_file(
    path: Path,
    *,
    sha256: str,
    probe: ProbeSummary,
    max_seconds: float,
    progress: Progress | None = None,
    check_cancel: Callable[[], bool] | None = None,
    run_audio: bool = True,
) -> list[EngineOutput]:
    progress = progress or Progress()
    t_start = time.perf_counter()
    timings: dict[str, float] = {}
    group = f"video:{sha256}"
    duration = min(probe.duration or 0.0, max_seconds)
    v = probe.video_streams[0]
    W, H = v.get("width") or 0, v.get("height") or 0

    def cancelled() -> None:
        if check_cancel and check_cancel():
            raise Cancelled()

    progress(5, "frame_extraction")
    t0 = time.perf_counter()
    frames = extract_frames(path, timestamps=frame_times(duration))
    timings["frames_ms"] = (time.perf_counter() - t0) * 1000
    cancelled()

    issues: list[str] = []
    f_res = float(np.clip(min(W, H) / 360.0, 0.25, 1.0)) if W and H else 0.5
    if W and H and min(W, H) < 360:
        issues.append("quality.low_resolution")
    if probe.bit_rate and probe.bit_rate < 300_000:
        issues.append("quality.low_bitrate")
    f_rate = 0.7 if "quality.low_bitrate" in issues else 1.0
    f_frames = min(1.0, len(frames) / 8.0)
    q = round(f_res * f_rate * f_frames, 4)

    signals: list[Signal] = []
    evidence: list[Evidence] = [Evidence(code=i, kind="indicator", severity="info") for i in issues]
    models: list[dict[str, Any]] = []
    artifacts: dict[str, bytes] = {}
    timeline: list[dict[str, Any]] = [{"t": ts} for ts, _ in frames]

    if not frames:
        for mid in (detectors.FACE_ID, detectors.SYNTH_ID):
            signals.append(Signal(mid, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.INSUFFICIENT, correlation_group=group,
                                  reason="no frames could be decoded"))  # fmt: skip
    else:
        # AI-generation detector on full frames
        progress(25, "synthetic_frame_model")
        try:
            synth, ms = detectors.synthetic_scores([Image.fromarray(f) for _, f in frames])
            timings["synthetic_ms"] = ms
            for row, s in zip(timeline, synth, strict=True):
                row["synthetic"] = round(s, 4)
            raw = float(np.mean(synth))
            score, cal = runtime.calibrate(detectors.SYNTH_ID, raw)
            rel, src = runtime.reliability(detectors.SYNTH_ID)
            signals.append(Signal(detectors.SYNTH_ID, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.OK, score=round(score, 4),
                                  input_quality=q, reliability=rel, calibrated=cal, correlation_group=group,
                                  detail={"raw_mean": round(raw, 4), "max": round(max(synth), 4),
                                          "std": round(float(np.std(synth)), 4), "frames": len(synth), "reliability_source": src}))  # fmt: skip
            models.append({"id": detectors.SYNTH_ID, "version": runtime.spec(detectors.SYNTH_ID).version, "calibrated": cal,
                           "latency_ms": round(timings["synthetic_ms"], 1), "windows": len(synth)})  # fmt: skip
        except runtime.ModelUnavailable as exc:
            signals.append(Signal(detectors.SYNTH_ID, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.UNAVAILABLE,
                                  correlation_group=group, reason=exc.reason))  # fmt: skip
        cancelled()

        # faces -> manipulation detector
        progress(50, "face_analysis")
        try:
            face_rows = []
            for i, (_ts, rgb) in enumerate(frames):
                boxes = detectors.detect_faces(rgb)
                if boxes:
                    face_rows.append((i, boxes[0]))
            timeline_faces = 0
            if face_rows:
                crops = [detectors.crop_face(Image.fromarray(frames[i][1]), b) for i, b in face_rows]
                fs, ms = detectors.face_scores(crops)
                timings["face_ms"] = ms
                for (i, b), s in zip(face_rows, fs, strict=True):
                    timeline[i]["face"] = round(s, 4)
                    timeline[i]["box"] = [b["x"], b["y"], b["w"], b["h"]]
                timeline_faces = len(face_rows)
                raw = float(np.mean(fs))
                score, cal = runtime.calibrate(detectors.FACE_ID, raw)
                rel, src = runtime.reliability(detectors.FACE_ID)
                face_frac = timeline_faces / len(frames)
                face_px = float(np.median([b["w"] for _, b in face_rows]))
                fq = round(q * float(np.clip(face_px / 128.0, 0.3, 1.0)) * float(np.clip(face_frac * 1.5, 0.3, 1.0)), 4)
                signals.append(Signal(detectors.FACE_ID, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.OK, score=round(score, 4),
                                      input_quality=fq, reliability=rel, calibrated=cal, correlation_group=group,
                                      detail={"raw_mean": round(raw, 4), "max": round(max(fs), 4), "std": round(float(np.std(fs)), 4),
                                              "frames_with_faces": timeline_faces, "median_face_px": face_px,
                                              "reliability_source": src}))  # fmt: skip
                models.append({"id": detectors.FACE_ID, "version": runtime.spec(detectors.FACE_ID).version, "calibrated": cal,
                               "latency_ms": round(timings["face_ms"], 1), "windows": len(fs)})  # fmt: skip
                jumps = sum(1 for a, b in itertools.pairwise(fs) if abs(a - b) > 0.5)
                if len(fs) >= 4 and jumps >= max(2, len(fs) // 4):
                    evidence.append(Evidence(code="vision.temporal_instability", kind="indicator", severity="low",
                                             detail={"jumps": jumps, "frames": len(fs)}))  # fmt: skip
                # evidence frames: up to three most suspicious
                ranked = sorted(zip(face_rows, fs, strict=True), key=lambda r: -r[1])[:3]
                for (i, b), s in ranked:
                    if s < 0.5:
                        continue
                    key = f"frame_{i:03d}.jpg"
                    artifacts[key] = _thumb(frames[i][1], b)
                    evidence.append(Evidence(code="vision.face_manipulation_frame", kind="frame", severity="medium" if s < 0.8 else "high",
                                             score=round(s, 4), start_ms=int(frames[i][0] * 1000),
                                             detail={"time": round(frames[i][0], 1), "box": [b["x"], b["y"], b["w"], b["h"]],
                                                     "artifact": key}))  # fmt: skip
            else:
                signals.append(Signal(detectors.FACE_ID, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.NOT_APPLICABLE,
                                      correlation_group=group, reason="no faces detected"))  # fmt: skip
                evidence.append(Evidence(code="vision.no_faces", kind="indicator", severity="info"))
        except runtime.ModelUnavailable as exc:
            signals.append(Signal(detectors.FACE_ID, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.UNAVAILABLE,
                                  correlation_group=group, reason=exc.reason))  # fmt: skip

        synth_rows = [(i, r.get("synthetic", 0.0)) for i, r in enumerate(timeline)]
        for i, s in sorted(synth_rows, key=lambda r: -r[1])[:2]:
            if s >= 0.6:
                key = f"frame_{i:03d}_full.jpg"
                artifacts.setdefault(key, _thumb(frames[i][1], None))
                evidence.append(Evidence(code="vision.synthetic_frame", kind="frame", severity="medium", score=round(s, 4),
                                         start_ms=int(frames[i][0] * 1000), detail={"time": round(frames[i][0], 1), "artifact": key}))  # fmt: skip

    rep = runtime.check_availability(runtime.spec(LIPSYNC_ID))
    signals.append(Signal(LIPSYNC_ID, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.UNAVAILABLE, correlation_group=group,
                          reason=rep.reason))  # fmt: skip
    evidence.append(Evidence(code="vision.lipsync_unavailable", kind="indicator", severity="info"))
    cancelled()

    outputs: list[EngineOutput] = []
    audio_summary: dict[str, Any] = {"has_audio": probe.has_audio}
    if run_audio and probe.has_audio:
        progress(70, "audio_track")
        try:
            audio = decode_audio(path, max_seconds=max_seconds)
            sub = Progress(lambda p, s: progress(70 + p * 0.28, f"audio:{s}"))
            outputs = analyze_audio_array(audio, sha256=sha256, origin="video-audio", progress=sub, check_cancel=check_cancel)
            audio_summary["status"] = "analyzed"
        except Cancelled:
            raise
        except Exception as exc:
            audio_summary["status"] = f"failed: {type(exc).__name__}"

    timings["total_ms"] = (time.perf_counter() - t_start) * 1000
    status = Status.OK if any(s.status == Status.OK for s in signals) else Status.INSUFFICIENT
    vision = EngineOutput(
        engine=ENGINE, engine_version=ENGINE_VERSION, status=status, signals=signals, evidence=evidence,
        quality=Quality(score=q, factors={"width": W, "height": H, "frames": len(frames), "duration_s": duration,
                                          "bit_rate": probe.bit_rate}, issues=issues),
        summary={"timeline": timeline, "frames_analyzed": len(frames), "audio": audio_summary,
                 "video": {"codec": v.get("codec"), "fps": v.get("fps"), "width": W, "height": H}},
        limitations=["limit.not_identity_proof", "limit.new_generators"],
        timings_ms={k: round(x, 1) for k, x in timings.items()}, models=models, artifacts=artifacts,
    )  # fmt: skip
    progress(100, "vision_done")
    return [vision, *outputs]
