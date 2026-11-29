"""BAYYINAH Image Intelligence.

* Safe decoding (pixel-count cap against decompression bombs, verify()).
* Metadata: camera/software tags, generator signatures (e.g. Stable Diffusion
  "parameters" PNG chunk), GPS *presence* only (coordinates are not kept).
* AI-generation detector on the full image and on 3x3 overlapping tiles: the
  tile grid is a real, model-based localisation (each tile is scored by the
  same detector), not a decorative heat map.
* Face-manipulation detector on located faces.
* C2PA provenance (separate engine output).
"""

from __future__ import annotations

import re
import time
from pathlib import Path
from typing import Any

import numpy as np
from PIL import ExifTags, Image, ImageOps

from bayyinah_inference import runtime

from ..core.types import Dimension, EngineOutput, Evidence, Progress, Quality, Signal, Status
from ..provenance.engine import inspect as provenance_inspect
from . import detectors

ENGINE = "image"
ENGINE_VERSION = "image-intelligence-1.0.0"
META_ID = "image.metadata-v1"

GENERATOR_RE = re.compile(
    r"stable[ -]?diffusion|midjourney|dall[-·\s]?e|firefly|imagen|\bflux\b|comfyui|automatic1111|novelai|"
    r"leonardo\.ai|ideogram|playground ?v\d|dreamstudio|nijijourney|\bsdxl\b|chatgpt|gpt-4o|gpt-image|sora",
    re.IGNORECASE,
)
SD_PARAMS_RE = re.compile(r"Steps:\s*\d+.*Sampler:", re.IGNORECASE | re.DOTALL)
EDITOR_RE = re.compile(r"photoshop|lightroom|gimp|snapseed|picsart|facetune|canva|pixelmator|affinity", re.IGNORECASE)

_STD_LUMA = np.array([16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56,
                      14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113,
                      92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99], dtype=float)  # fmt: skip


def open_image(path: Path, max_pixels: int) -> Image.Image:
    Image.MAX_IMAGE_PIXELS = max_pixels  # Pillow raises DecompressionBombError above 2x this
    with Image.open(path) as probe:
        if probe.width * probe.height > max_pixels:
            raise ValueError("image exceeds the pixel limit")
        probe.verify()
    img = Image.open(path)
    img.load()
    return img


def jpeg_quality(img: Image.Image) -> int | None:
    q = getattr(img, "quantization", None)
    if not q or 0 not in q:
        return None
    table = np.array(list(q[0])[:64], dtype=float)
    if table.size != 64:
        return None
    scale = float(np.mean(table / _STD_LUMA) * 100)
    quality = (200 - scale) / 2 if scale <= 100 else 5000 / scale
    return int(np.clip(round(quality), 1, 100))


def metadata(img: Image.Image) -> dict[str, Any]:
    md: dict[str, Any] = {"format": img.format, "mode": img.mode, "width": img.width, "height": img.height}
    exif = img.getexif()
    tags: dict[str, str] = {}
    gps_present = False
    for tag_id, value in exif.items():
        name = ExifTags.TAGS.get(tag_id, str(tag_id))
        if name == "GPSInfo":
            gps_present = True
            continue
        if name in {"Make", "Model", "Software", "DateTime", "DateTimeOriginal", "Artist", "ImageDescription"}:
            if name in {"Artist"}:
                continue  # personal data, not needed
            tags[name] = str(value)[:120]
    try:
        sub = exif.get_ifd(0x8769)
        for tag_id in (0x9003,):  # DateTimeOriginal
            if tag_id in sub:
                tags["DateTimeOriginal"] = str(sub[tag_id])[:40]
    except Exception:  # noqa: S110 - malformed EXIF is common and harmless here
        pass
    md["exif"] = tags
    md["gps_present"] = gps_present
    texts = {}
    for k, v in (img.info or {}).items():
        if isinstance(v, str) and k.lower() in {"parameters", "prompt", "workflow", "software", "comment", "description", "xml:com.adobe.xmp"}:
            texts[k] = v[:2000]
    md["text_chunks"] = sorted(texts)
    blob = " ".join([*tags.values(), *texts.values()])
    gen = GENERATOR_RE.search(blob)
    md["generator"] = gen.group(0) if gen else ("Stable Diffusion (parameters chunk)" if SD_PARAMS_RE.search(blob) else None)
    ed = EDITOR_RE.search(tags.get("Software", ""))
    md["editor"] = ed.group(0) if ed else None
    md["jpeg_quality"] = jpeg_quality(img) if img.format == "JPEG" else None
    md["has_metadata"] = bool(tags or texts)
    return md


def analyze_image_file(path: Path, *, sha256: str, mime: str, max_pixels: int, progress: Progress | None = None) -> list[EngineOutput]:
    progress = progress or Progress()
    t_start = time.perf_counter()
    timings: dict[str, float] = {}
    group = f"image:{sha256}"
    img = open_image(path, max_pixels)
    md = metadata(img)
    img = ImageOps.exif_transpose(img).convert("RGB")
    W, H = img.size

    # ── quality ─────────────────────────────────────────────────────────
    issues: list[str] = []
    f_res = float(np.clip(min(W, H) / 256.0, 0.2, 1.0))
    if min(W, H) < 256:
        issues.append("quality.low_resolution")
    jq = md.get("jpeg_quality")
    f_jpeg = 1.0 if jq is None else float(np.clip((jq - 30) / 50.0, 0.3, 1.0))
    if jq is not None and jq < 70:
        issues.append("image.recompressed")
    q = round(f_res * f_jpeg, 4)
    quality = Quality(score=q, factors={"width": W, "height": H, "jpeg_quality": jq}, issues=issues)

    evidence: list[Evidence] = [Evidence(code=i, kind="indicator", severity="info", detail={"quality": jq}) for i in issues]
    signals: list[Signal] = []
    models: list[dict[str, Any]] = []

    # ── metadata signal (only when a generator is named) ────────────────
    if md["generator"]:
        evidence.append(Evidence(code="image.generator_metadata", kind="metadata", severity="high", detail={"tool": md["generator"]}))
        signals.append(Signal(META_ID, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.OK, score=0.9, input_quality=1.0,
                              reliability=runtime.reliability(META_ID)[0], correlation_group=f"imagemeta:{sha256}",
                              detail={"basis": "generator named in metadata"}))  # fmt: skip
    else:
        signals.append(Signal(META_ID, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.NOT_APPLICABLE,
                              correlation_group=f"imagemeta:{sha256}", reason="no generator metadata"))  # fmt: skip
        if not md["has_metadata"]:
            evidence.append(Evidence(code="image.metadata_absent", kind="metadata", severity="info"))
    if md["editor"]:
        evidence.append(Evidence(code="image.editing_software", kind="metadata", severity="info", detail={"tool": md["editor"]}))

    # ── AI-generation detector: full image + tiles ──────────────────────
    progress(20, "synthetic_image_model")
    tile_rows: list[dict[str, Any]] = []
    try:
        use_tiles = min(W, H) >= 384
        tl = detectors.tiles(img) if use_tiles else []
        scores, ms = detectors.synthetic_scores([img] + [t for _, t in tl])
        timings["synthetic_ms"] = ms
        full = scores[0]
        for (box, _), s in zip(tl, scores[1:], strict=True):
            tile_rows.append({"box": list(box), "score": round(s, 4)})
        raw = full
        score, cal = runtime.calibrate(detectors.SYNTH_ID, raw)
        rel, src = runtime.reliability(detectors.SYNTH_ID)
        signals.append(Signal(detectors.SYNTH_ID, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.OK, score=round(score, 4),
                              input_quality=q, reliability=rel, calibrated=cal, correlation_group=group,
                              detail={"raw": round(raw, 4), "reliability_source": src}))  # fmt: skip
        if score >= 0.5:
            evidence.append(Evidence(code="image.synthetic", kind="indicator", severity="high" if score >= 0.8 else "medium",
                                     score=round(score, 4)))  # fmt: skip
        if tile_rows:
            ts = [t["score"] for t in tile_rows]
            if max(ts) - min(ts) >= 0.5:
                top = max(tile_rows, key=lambda t: t["score"])
                evidence.append(Evidence(code="image.region_inconsistency", kind="region", severity="medium",
                                         score=top["score"], detail={"box": top["box"], "spread": round(max(ts) - min(ts), 3)}))  # fmt: skip
        models.append({"id": detectors.SYNTH_ID, "version": runtime.spec(detectors.SYNTH_ID).version, "calibrated": cal,
                       "latency_ms": round(ms, 1)})  # fmt: skip
    except runtime.ModelUnavailable as exc:
        signals.append(Signal(detectors.SYNTH_ID, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.UNAVAILABLE,
                              correlation_group=group, reason=exc.reason))  # fmt: skip

    # ── faces -> manipulation detector ───────────────────────────────────
    progress(60, "face_analysis")
    faces: list[dict[str, Any]] = []
    try:
        faces = detectors.detect_faces(np.asarray(img))
        if faces:
            crops = [detectors.crop_face(img, b) for b in faces]
            fs, ms = detectors.face_scores(crops)
            timings["face_ms"] = ms
            for b, s in zip(faces, fs, strict=True):
                b["score"] = round(s, 4)
            raw = max(fs)
            score, cal = runtime.calibrate(detectors.FACE_ID, raw)
            rel, src = runtime.reliability(detectors.FACE_ID)
            fq = float(np.clip(min(faces[0]["w"], faces[0]["h"]) / 128.0, 0.3, 1.0)) * q
            signals.append(Signal(detectors.FACE_ID, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.OK, score=round(score, 4),
                                  input_quality=round(fq, 4), reliability=rel, calibrated=cal, correlation_group=group,
                                  detail={"faces": len(faces), "raw_max": round(raw, 4), "reliability_source": src}))  # fmt: skip
            for b in faces:
                if b["score"] >= 0.5:
                    evidence.append(Evidence(code="image.face_manipulation", kind="region", severity="medium", score=b["score"],
                                             detail={"box": [b["x"], b["y"], b["w"], b["h"]]}))  # fmt: skip
            models.append({"id": detectors.FACE_ID, "version": runtime.spec(detectors.FACE_ID).version, "calibrated": cal,
                           "latency_ms": round(timings["face_ms"], 1)})  # fmt: skip
        else:
            signals.append(Signal(detectors.FACE_ID, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.NOT_APPLICABLE,
                                  correlation_group=group, reason="no faces detected"))  # fmt: skip
    except runtime.ModelUnavailable as exc:
        signals.append(Signal(detectors.FACE_ID, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.UNAVAILABLE,
                              correlation_group=group, reason=exc.reason))  # fmt: skip

    progress(85, "provenance")
    prov = provenance_inspect(path, mime, sha256=sha256)
    timings["total_ms"] = (time.perf_counter() - t_start) * 1000
    status = Status.OK if any(s.status == Status.OK for s in signals) else Status.UNAVAILABLE
    out = EngineOutput(
        engine=ENGINE, engine_version=ENGINE_VERSION, status=status, signals=signals, evidence=evidence, quality=quality,
        summary={"metadata": md, "tiles": tile_rows, "faces": faces, "width": W, "height": H},
        limitations=["limit.new_generators", "limit.not_identity_proof"],
        timings_ms={k: round(v, 1) for k, v in timings.items()}, models=models,
    )  # fmt: skip
    progress(100, "image_done")
    return [out, prov]
