"""Run evaluations and write per-item predictions (ids, labels, scores - no content).

    python -m bayyinah_ai.evaluation.run audio|lfcc|text|external_sms|images|video|multimodal|all

Predictions -> datasets/results/predictions/<benchmark>.jsonl (committed).
"""

from __future__ import annotations

import json
import os
import platform
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
MANIFESTS = ROOT / "datasets" / "manifests"
PRED = ROOT / "datasets" / "results" / "predictions"
MAX_WINDOWS = 3


def _manifest(name: str) -> dict[str, Any]:
    return json.loads((MANIFESTS / f"{name}.json").read_text(encoding="utf-8"))


def _write(name: str, rows: list[dict[str, Any]]) -> None:
    PRED.mkdir(parents=True, exist_ok=True)
    with (PRED / f"{name}.jsonl").open("w", encoding="utf-8") as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"wrote {len(rows)} predictions -> {(PRED / f'{name}.jsonl').relative_to(ROOT)}", flush=True)


def environment() -> dict[str, Any]:
    import torch
    import transformers

    return {"python": platform.python_version(), "torch": torch.__version__, "transformers": transformers.__version__,
            "cpu": platform.processor() or platform.machine(), "threads": torch.get_num_threads(),
            "device": "cpu", "os": platform.platform()}  # fmt: skip


# ── audio ────────────────────────────────────────────────────────────────────


def run_audio(names: tuple[str, ...] = ("aradf_dev_calib", "aradf_t1_test", "aradf_t2_test", "brspeech_test")) -> None:
    from bayyinah_ai.audio.engine import DETECTORS, _vad, make_windows, run_detector
    from bayyinah_ai.audio.features import assess_quality, cepstral_stats
    from bayyinah_ai.core.media import decode_audio

    for name in names:
        m = _manifest(name)
        rows = []
        t_start = time.time()
        for k, it in enumerate(m["items"]):
            audio = decode_audio(ROOT / it["path"], max_seconds=60)
            speech = _vad(audio)
            q = assess_quality(audio, speech, None)
            wins = make_windows(len(audio), speech, MAX_WINDOWS)
            row: dict[str, Any] = {"id": it["id"], "label": it["label"], "quality": round(q.score, 4),
                                   "speech_s": round(q.speech_s, 2), "windows": len(wins),
                                   "lfcc": cepstral_stats(audio).round(5).tolist()}  # fmt: skip
            for mid in DETECTORS:
                if not wins:
                    row[mid] = None
                    continue
                scores, ms = run_detector(mid, audio, wins)
                row[mid] = round(float(np.mean(scores)), 5)
                row[f"{mid}:latency_ms"] = round(ms, 1)
            rows.append(row)
            if k % 20 == 0:
                print(f"[{name}] {k + 1}/{m['n']} {time.time() - t_start:.0f}s", flush=True)
        _write(f"audio_{name}", rows)


def run_lfcc() -> None:
    """Train the in-house LFCC + logistic-regression baseline on ArA-DF train shard 0."""
    from bayyinah_ai.audio.features import cepstral_stats
    from bayyinah_ai.core.media import decode_audio
    from bayyinah_ai.training.lfcc_baseline import train_and_save

    m = _manifest("aradf_train_lfcc")
    X, y = [], []
    for it in m["items"]:
        audio = decode_audio(ROOT / it["path"], max_seconds=60)
        X.append(cepstral_stats(audio))
        y.append(it["label"])
    train_and_save(np.array(X), np.array(y))


# ── text ─────────────────────────────────────────────────────────────────────


def run_text(names: tuple[str, ...] = ("arfraud_v1_dev", "arfraud_v1_test")) -> None:
    from bayyinah_ai.text import nli
    from bayyinah_ai.text.normalize import normalize, sentences
    from bayyinah_ai.text.rules import score_text

    for name in names:
        rows = []
        for it in _manifest(name)["items"]:
            t0 = time.perf_counter()
            rr = score_text(normalize(it["text"]))
            rules_ms = (time.perf_counter() - t0) * 1000
            res = nli.analyze(it["text"], sentences(it["text"]))
            rows.append({"id": it["id"], "label": it["label"], "variety": it["variety"], "category": it["category"],
                         "language.rules-v1": round(rr.score, 5), "language.mdeberta-xnli": round(res.score, 5),
                         "rules_categories": sorted(rr.categories), "nli_label_probs": res.label_probs,
                         "language.rules-v1:latency_ms": round(rules_ms, 2), "language.mdeberta-xnli:latency_ms": round(res.latency_ms, 1)})  # fmt: skip
        _write(f"text_{name}", rows)


def run_external_sms(n_per_class: int = 150) -> None:
    """UCI SMS Spam Collection (CC BY 4.0) - English spam as an external proxy (spam != fraud)."""
    import random
    import urllib.request

    from bayyinah_ai.text import nli
    from bayyinah_ai.text.normalize import normalize, sentences
    from bayyinah_ai.text.rules import score_text

    cache = ROOT / "var" / "datasets" / "sms-spam" / "train.parquet"
    if not cache.exists():
        cache.parent.mkdir(parents=True, exist_ok=True)
        url = "https://huggingface.co/datasets/codesignal/sms-spam-collection/resolve/main/sms-spam.csv"
        try:
            urllib.request.urlretrieve(url, cache.with_suffix(".csv"))  # noqa: S310 - fixed https host
        except Exception as exc:
            print("external SMS dataset unavailable:", exc)
            return
    import csv

    with cache.with_suffix(".csv").open(encoding="utf-8", errors="replace") as fh:
        rows_raw = list(csv.DictReader(fh))
    label_key = next(k for k in rows_raw[0] if k.lower() in ("label", "v1", "class"))
    text_key = next(k for k in rows_raw[0] if k.lower() in ("text", "message", "v2", "sms"))
    data = [(r[text_key], 1 if str(r[label_key]).strip().lower() in ("spam", "1") else 0) for r in rows_raw]
    rng = random.Random(20261129)
    rng.shuffle(data)
    pos = [d for d in data if d[1] == 1][:n_per_class]
    neg = [d for d in data if d[1] == 0][:n_per_class]
    out = []
    for i, (text, y) in enumerate(pos + neg):
        rr = score_text(normalize(text))
        res = nli.analyze(text, sentences(text))
        out.append({"id": f"sms{i:04d}", "label": y, "language.rules-v1": round(rr.score, 5),
                    "language.mdeberta-xnli": round(res.score, 5)})  # fmt: skip
    _write("text_external_sms_spam", out)


# ── images & video ───────────────────────────────────────────────────────────


def run_images() -> None:
    from PIL import Image

    from bayyinah_ai.image import detectors

    rows = []
    for it in _manifest("faceswap_images")["items"]:
        img = Image.open(ROOT / it["path"]).convert("RGB")
        faces = detectors.detect_faces(np.asarray(img))
        synth, s_ms = detectors.synthetic_scores([img])
        row: dict[str, Any] = {"id": it["id"], "label": it["label"], "faces": len(faces),
                               "image.communityforensics-vit": round(synth[0], 5), "image.communityforensics-vit:latency_ms": round(s_ms, 1)}  # fmt: skip
        if faces:
            fs, f_ms = detectors.face_scores([detectors.crop_face(img, faces[0])])
            row["vision.deepfake-face-vit"] = round(fs[0], 5)
            row["vision.deepfake-face-vit:latency_ms"] = round(f_ms, 1)
        else:
            row["vision.deepfake-face-vit"] = None
        rows.append(row)
    _write("images_faceswap", rows)


def run_video() -> None:
    from bayyinah_ai.core.media import ffprobe, summarize_probe
    from bayyinah_ai.video.engine import analyze_video_file

    rows = []
    for it in _manifest("faceswap_video_constructed")["items"]:
        p = ROOT / it["path"]
        t0 = time.perf_counter()
        outs = analyze_video_file(p, sha256=it["sha256"], probe=summarize_probe(ffprobe(p)), max_seconds=60, run_audio=False)
        v = outs[0]
        sig = {s.source: s.score for s in v.signals}
        rows.append({"id": it["id"], "label": it["label"], "frames": v.summary["frames_analyzed"],
                     "vision.deepfake-face-vit": sig.get("vision.deepfake-face-vit"),
                     "image.communityforensics-vit": sig.get("image.communityforensics-vit"),
                     "quality": v.quality.score if v.quality else None,
                     "latency_ms": round((time.perf_counter() - t0) * 1000, 1)})  # fmt: skip
    _write("video_faceswap_constructed", rows)


# ── multimodal ───────────────────────────────────────────────────────────────


def run_multimodal() -> None:
    """Runs the full engines once per case and stores every signal, so that all
    fusion variants (A, C, D, baselines, ablations, learned) are computed on
    exactly the same engine outputs."""
    from bayyinah_ai.audio.engine import analyze_audio_file
    from bayyinah_ai.link.engine import analyze_links
    from bayyinah_ai.text.engine import analyze_text

    rows = []
    for k, it in enumerate(_manifest("multimodal_v1")["items"]):
        t0 = time.perf_counter()
        voice, transcript = analyze_audio_file(ROOT / it["audio_path"], sha256=it["audio_sha256"], max_seconds=120)
        text = analyze_text(it["text"], correlation_key=it["id"] + "-text", origin="text")
        outs = [voice, transcript, text]
        urls = text.summary.get("urls") or []
        if urls:
            outs.append(analyze_links(list(urls), correlation_key=it["id"] + "-text"))
        indicators = sorted({e.code for o in outs for e in o.evidence})
        rows.append({"id": it["id"], "label": it["label"], "cell": it["cell"], "degraded": it["degraded"],
                     "signals": [s.to_dict() for o in outs for s in o.signals], "indicators": indicators,
                     "has_links": bool(urls), "latency_ms": round((time.perf_counter() - t0) * 1000, 1)})  # fmt: skip
        print(f"[multimodal] {k + 1}/50 {it['cell']} {rows[-1]['latency_ms'] / 1000:.1f}s", flush=True)
    _write("multimodal_v1_signals", rows)


def main() -> None:
    os.environ.setdefault("BAYYINAH_INFERENCE_THREADS", "3")
    from bayyinah_inference.runtime import configure_threads

    configure_threads()
    what = sys.argv[1] if len(sys.argv) > 1 else "all"
    steps = {"audio": run_audio, "lfcc": run_lfcc, "text": run_text, "external_sms": run_external_sms,
             "images": run_images, "video": run_video, "multimodal": run_multimodal}  # fmt: skip
    for name, fn in steps.items():
        if what in ("all", name):
            t0 = time.time()
            fn()
            print(f"== {name} done in {time.time() - t0:.0f}s", flush=True)
    (PRED / "environment.json").write_text(json.dumps(environment(), indent=1))


if __name__ == "__main__":
    main()
