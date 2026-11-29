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


class Checkpoint:
    """Append-only, crash-safe predictions: every finished item is flushed to
    <name>.partial.jsonl immediately; a restart skips items already done. When
    the benchmark completes, rows are written to <name>.jsonl in manifest order."""

    def __init__(self, name: str, order: list[str]) -> None:
        PRED.mkdir(parents=True, exist_ok=True)
        self.name, self.order = name, order
        self.final = PRED / f"{name}.jsonl"
        self.partial = PRED / f"{name}.partial.jsonl"
        self.rows: dict[str, dict[str, Any]] = {}
        self.complete = self.final.exists()
        src = self.final if self.complete else self.partial
        if src.exists():
            for line in src.read_text(encoding="utf-8").splitlines():
                try:
                    r = json.loads(line)
                except json.JSONDecodeError:
                    continue  # a torn last line from a crash is simply redone
                self.rows[r["id"]] = r
        self._fh = None if self.complete else self.partial.open("a", encoding="utf-8")
        if self.rows and not self.complete:
            print(f"[{name}] resuming: {len(self.rows)}/{len(order)} items already done", flush=True)

    def done(self, item_id: str) -> bool:
        return item_id in self.rows

    def add(self, row: dict[str, Any]) -> None:
        assert self._fh is not None
        self.rows[row["id"]] = row
        self._fh.write(json.dumps(row, ensure_ascii=False) + "\n")
        self._fh.flush()
        os.fsync(self._fh.fileno())

    def finish(self) -> list[dict[str, Any]]:
        if self._fh:
            self._fh.close()
        rows = [self.rows[i] for i in self.order if i in self.rows]
        if not self.complete:
            _write(self.name, rows)
            self.partial.unlink(missing_ok=True)
        return rows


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
        ck = Checkpoint(f"audio_{name}", [i["id"] for i in m["items"]])
        if ck.complete:
            print(f"[{name}] already complete", flush=True)
            continue
        t_start = time.time()
        for k, it in enumerate(m["items"]):
            if ck.done(it["id"]):
                continue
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
            ck.add(row)
            if k % 10 == 0:
                print(f"[{name}] {k + 1}/{m['n']} {time.time() - t_start:.0f}s", flush=True)
        ck.finish()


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
        items = _manifest(name)["items"]
        ck = Checkpoint(f"text_{name}", [i["id"] for i in items])
        for it in items:
            if ck.complete or ck.done(it["id"]):
                continue
            t0 = time.perf_counter()
            rr = score_text(normalize(it["text"]))
            rules_ms = (time.perf_counter() - t0) * 1000
            res = nli.analyze(it["text"], sentences(it["text"]))
            ck.add({"id": it["id"], "label": it["label"], "variety": it["variety"], "category": it["category"],
                         "language.rules-v1": round(rr.score, 5), "language.mdeberta-xnli": round(res.score, 5),
                         "rules_categories": sorted(rr.categories), "nli_label_probs": res.label_probs,
                         "language.rules-v1:latency_ms": round(rules_ms, 2), "language.mdeberta-xnli:latency_ms": round(res.latency_ms, 1)})  # fmt: skip
        ck.finish()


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
        url = ("https://huggingface.co/datasets/codesignal/sms-spam-collection/resolve/"
               "93ffab6fa47849295146c709e341d169746582f3/sms-spam-collection.csv")  # pinned revision, CC BY 4.0
        try:
            urllib.request.urlretrieve(url, cache.with_suffix(".csv"))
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

    items = _manifest("faceswap_images")["items"]
    ck = Checkpoint("images_faceswap", [i["id"] for i in items])
    for it in items:
        if ck.complete or ck.done(it["id"]):
            continue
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
        ck.add(row)
    ck.finish()


def run_video() -> None:
    from bayyinah_ai.core.media import ffprobe, summarize_probe
    from bayyinah_ai.video.engine import analyze_video_file

    items = _manifest("faceswap_video_constructed")["items"]
    ck = Checkpoint("video_faceswap_constructed", [i["id"] for i in items])
    for it in items:
        if ck.complete or ck.done(it["id"]):
            continue
        p = ROOT / it["path"]
        t0 = time.perf_counter()
        outs = analyze_video_file(p, sha256=it["sha256"], probe=summarize_probe(ffprobe(p)), max_seconds=60, run_audio=False)
        v = outs[0]
        sig = {s.source: s.score for s in v.signals}
        ck.add({"id": it["id"], "label": it["label"], "frames": v.summary["frames_analyzed"],
                     "vision.deepfake-face-vit": sig.get("vision.deepfake-face-vit"),
                     "image.communityforensics-vit": sig.get("image.communityforensics-vit"),
                     "quality": v.quality.score if v.quality else None,
                     "latency_ms": round((time.perf_counter() - t0) * 1000, 1)})  # fmt: skip
    ck.finish()


# ── multimodal ───────────────────────────────────────────────────────────────


def run_multimodal() -> None:
    """Runs the full engines once per case and stores every signal, so that all
    fusion variants (A, C, D, baselines, ablations, learned) are computed on
    exactly the same engine outputs."""
    from bayyinah_ai.audio.engine import analyze_audio_file
    from bayyinah_ai.link.engine import analyze_links
    from bayyinah_ai.text.engine import analyze_text

    items = _manifest("multimodal_v1")["items"]
    ck = Checkpoint("multimodal_v1_signals", [i["id"] for i in items])
    for k, it in enumerate(items):
        if ck.complete or ck.done(it["id"]):
            continue
        t0 = time.perf_counter()
        voice, transcript = analyze_audio_file(ROOT / it["audio_path"], sha256=it["audio_sha256"], max_seconds=120)
        text = analyze_text(it["text"], correlation_key=it["id"] + "-text", origin="text")
        outs = [voice, transcript, text]
        urls = text.summary.get("urls") or []
        if urls:
            outs.append(analyze_links(list(urls), correlation_key=it["id"] + "-text"))
        indicators = sorted({e.code for o in outs for e in o.evidence})
        row = {"id": it["id"], "label": it["label"], "cell": it["cell"], "degraded": it["degraded"],
               "signals": [s.to_dict() for o in outs for s in o.signals], "indicators": indicators,
               "has_links": bool(urls), "latency_ms": round((time.perf_counter() - t0) * 1000, 1)}  # fmt: skip
        ck.add(row)
        print(f"[multimodal] {k + 1}/{len(items)} {it['cell']} {row['latency_ms'] / 1000:.1f}s", flush=True)
    ck.finish()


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
