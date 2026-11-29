"""Builds the data files the posters read (window.* globals, since posters load from file://).

Every number comes from a file produced by the running system or the research lab:
  * assets/data/*_evidence.json  — real API results captured by scripts/capture_app.mjs
  * datasets/results/predictions — research-lab predictions (python -m bayyinah_ai.evaluation.run)
Nothing here is typed in by hand except labels.

    .venv/bin/python competition/misbar2027/scripts/build_data.py
"""

from __future__ import annotations

import json
import statistics
import subprocess
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT))
C = ROOT / "competition" / "misbar2027"
DATA = C / "assets" / "data"
APP = C / "assets" / "app"
PRED = ROOT / "datasets" / "results" / "predictions"

from bayyinah_ai.core.messages import M  # noqa: E402
from bayyinah_ai.evaluation.fusion_report import learned_oof, score_cases  # noqa: E402
from bayyinah_ai.evaluation.metrics import summarize  # noqa: E402


def js(name: str, var: str, obj: object) -> None:
    (DATA / name).write_text(f"window.{var} = {json.dumps(obj, ensure_ascii=False)};\n", encoding="utf-8")


def msg(code: str, detail: dict | None = None) -> dict[str, str]:
    m = M.get(code) or {"ar": code, "en": code}
    out = {}
    for lang in ("ar", "en"):
        s = m[lang]
        for k, v in (detail or {}).items():
            s = s.replace("{" + k + "}", str(v))
        out[lang] = s
    return out


def load(name: str) -> dict:
    return json.loads((DATA / f"{name}_evidence.json").read_text(encoding="utf-8"))


def engine(ev: dict, name: str) -> dict | None:
    for r in ev["evidence"]["results"]:
        if r["result"].get("engine") == name:
            return r["result"]
    return None


def fusion(ev: dict) -> dict:
    s = ev["analysis"]["summary"]
    return {
        "level": s["decision"]["level"], "indicator": s["decision"]["indicator"],
        "thresholds": s["decision"]["thresholds"], "context_factor": s["decision"]["context_factor"],
        "authenticity": {k: s["media_authenticity_risk"].get(k) for k in ("status", "score", "uncertainty", "interval_90", "evidence_mass")},
        "fraud": {k: s["fraud_intent_risk"].get(k) for k in ("status", "score", "uncertainty", "interval_90", "evidence_mass")},
        "identity": s["identity_verification"]["status"], "coverage": s["evidence_coverage"]["score"],
        "uncertainty": s["analysis_uncertainty"]["score"],
        "reasons": [r["text"] for r in s["reasons"]], "actions": [a["text"] for a in s["recommended_actions"]],
    }  # fmt: skip


def evidence_list(res: dict | None) -> list[dict]:
    if not res:
        return []
    return [{"code": e["code"], "severity": e.get("severity"), "score": e.get("score"), "start_ms": e.get("start_ms"),
             "end_ms": e.get("end_ms"), "span": [e.get("span_start"), e.get("span_end")], "kind": e.get("kind"),
             "text": msg(e["code"], e.get("detail"))} for e in res["evidence"]]  # fmt: skip


def signals(res: dict | None) -> list[dict]:
    if not res:
        return []
    return [{"source": s["source"], "status": s["status"], "score": s.get("score"), "quality": s.get("input_quality"),
             "reliability": s.get("reliability"), "reason": s.get("reason")} for s in res["signals"]]  # fmt: skip


def app_data() -> dict:
    out: dict = {"captured": json.loads((DATA / "capture_ids.json").read_text())["captured_at"]}
    v = load("voice")
    voice, lang = engine(v, "voice"), engine(v, "language")
    out["voice"] = {
        "fusion": fusion(v), "signals": signals(voice), "evidence": evidence_list(voice), "quality": voice["quality"],
        "timeline": voice["summary"]["timeline"], "duration_s": voice["summary"]["duration_s"], "speech_s": voice["summary"]["speech_s"],
        "asr": voice["summary"]["asr"], "models": voice["models"], "timings_ms": voice["timings_ms"],
        "language": {"signals": signals(lang), "evidence": evidence_list(lang), "transcript": lang["summary"].get("transcript"),
                     "indicators": lang["summary"].get("indicators")},
        "waveform": json.loads((DATA / "voice_waveform.json").read_text()),
    }  # fmt: skip
    vd = load("video")
    vision, vvoice, vlang = engine(vd, "vision"), engine(vd, "voice"), engine(vd, "language")
    out["video"] = {
        "fusion": fusion(vd), "signals": signals(vision), "evidence": evidence_list(vision), "quality": vision["quality"],
        "timeline": vision["summary"]["timeline"], "frames_analyzed": vision["summary"]["frames_analyzed"],
        "video": vision["summary"]["video"], "audio_signals": signals(vvoice), "audio_evidence": evidence_list(vvoice),
        "language_signals": signals(vlang), "transcript": (vlang or {}).get("summary", {}).get("transcript"),
        "models": vision["models"], "timings_ms": vision["timings_ms"],
        "provenance": signals(engine(vd, "provenance")),
    }  # fmt: skip
    t = load("text")
    out["text"] = {
        "fusion": fusion(t),
        "evidence": evidence_list(engine(t, "language")),
        "signals": signals(engine(t, "language")),
    }
    lk = load("link")
    out["link"] = {"fusion": fusion(lk), "evidence": evidence_list(engine(lk, "link"))}
    im = load("image")
    img = engine(im, "image")
    out["image"] = {"fusion": fusion(im), "signals": signals(img), "evidence": evidence_list(img),
                    "regions": (img or {}).get("summary", {}).get("regions") or (img or {}).get("summary", {}).get("tiles")}  # fmt: skip
    # frames at the exact timestamps the vision engine analysed
    frames = []
    for i, row in enumerate(out["video"]["timeline"]):
        dst = APP / f"video_frame_{i:02d}.jpg"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(row["t"]), "-i", str(ROOT / "var/misbar/test_video.mp4"),
                        "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "3", str(dst)], check=True)  # fmt: skip
        frames.append({"file": dst.name, "t": row["t"], **{k: v for k, v in row.items() if k != "t"}})
    out["video"]["frames"] = frames
    return out


def at_threshold(y: np.ndarray, s: np.ndarray, t: float = 0.5) -> dict:
    p = s >= t
    tp, fp = int((p & (y == 1)).sum()), int((p & (y == 0)).sum())
    fn, tn = int((~p & (y == 1)).sum()), int((~p & (y == 0)).sum())
    prec = tp / (tp + fp) if tp + fp else None
    rec = tp / (tp + fn) if tp + fn else None
    f1 = 2 * prec * rec / (prec + rec) if prec and rec else 0.0
    return {"threshold": t, "tp": tp, "fp": fp, "fn": fn, "tn": tn, "accuracy": round((tp + tn) / len(y), 4),
            "precision": None if prec is None else round(prec, 4), "recall": None if rec is None else round(rec, 4),
            "f1": round(f1, 4), "fpr": round(fp / (fp + tn), 4) if fp + tn else None}  # fmt: skip


def summary_row(key: str, y: list[int], s: list[float], latency_ms: list[float] | None, n_cases: str) -> dict:
    yy, ss = np.array(y), np.array(s, dtype=float)
    sm = summarize(yy, ss)

    def r(v: float | None) -> float | None:
        return None if v is None else round(float(v), 3)

    return {"system": key, "cases": n_cases, "n": sm.n, "auc": r(sm.auc), "auc_ci": [r(sm.auc_ci[0]), r(sm.auc_ci[1])],
            "eer": r(sm.eer), **at_threshold(yy, ss),
            "latency_ms_median": None if not latency_ms else round(statistics.median(latency_ms), 1)}  # fmt: skip


def rows(name: str) -> list[dict]:
    return [json.loads(line) for line in (PRED / f"{name}.jsonl").read_text(encoding="utf-8").splitlines() if line.strip()]


def eval_data() -> dict:
    mm = rows("multimodal_v1_signals")
    y = [int(r["label"]) for r in mm]
    scores, levels = score_cases(mm)
    scores["learned"] = learned_oof(mm, np.array(y))
    lat = [float(r["latency_ms"]) for r in mm if r.get("latency_ms")]
    multimodal = {}
    for k in (
        "A",
        "C",
        "mean",
        "D",
        "learned",
        "D-no-context",
        "D-no-quality",
        "D-no-reliability",
        "D-no-correlation",
        "max",
        "A1",
    ):
        vals = scores[k]
        ok = [(t, v) for t, v in zip(y, vals, strict=True) if v is not None]
        multimodal[k] = summary_row(
            k, [t for t, _ in ok], [v for _, v in ok], lat if k in ("D", "A", "C") else None, "multimodal_v1 (50)"
        )
    flagged = {"high_risk", "needs_verification"}
    decision = {"positives_flagged": sum(1 for lv, t in zip(levels, y, strict=True) if t == 1 and lv in flagged),
                "negatives_low_risk": sum(1 for lv, t in zip(levels, y, strict=True) if t == 0 and lv == "low_risk"),
                "negatives_flagged": sum(1 for lv, t in zip(levels, y, strict=True) if t == 0 and lv in flagged),
                "positives": sum(y), "negatives": len(y) - sum(y)}  # fmt: skip
    vid = rows("video_faceswap_constructed")
    vision = summary_row("vision", [int(r["label"]) for r in vid], [r["image.communityforensics-vit"] for r in vid],
                         [float(r["latency_ms"]) for r in vid if r.get("latency_ms")], "video_faceswap_constructed (50)")  # fmt: skip
    datasets = []
    for name, modality in (("audio_aradf_t1_test", "audio"), ("audio_aradf_t2_test", "audio"), ("audio_brspeech_test", "audio"),
                           ("text_arfraud_v1_test", "text"), ("text_external_sms_spam", "text"), ("images_faceswap", "image"),
                           ("video_faceswap_constructed", "video"), ("multimodal_v1_signals", "multimodal")):  # fmt: skip
        rr = rows(name)
        datasets.append({"name": name, "modality": modality, "n": len(rr), "positives": sum(int(r["label"]) for r in rr)})

    def med(name: str, *keys: str) -> float:
        vals = [sum(float(r[k]) for k in keys) for r in rows(name) if all(r.get(k) is not None for k in keys)]
        return round(statistics.median(vals), 1)

    latency = {  # medians on this CPU-only machine (first item includes model loading; the median is robust to it)
        "text_rules_ms": med("text_arfraud_v1_test", "language.rules-v1:latency_ms"),
        "text_nli_ms": med("text_arfraud_v1_test", "language.mdeberta-xnli:latency_ms"),
        "voice_two_detectors_ms": med("audio_aradf_t1_test", "voice.xlsr-deepfake:latency_ms", "voice.ast-asvspoof5:latency_ms"),
        "image_cfvit_ms": med("images_faceswap", "image.communityforensics-vit:latency_ms"),
        "video_clip_ms": med("video_faceswap_constructed", "latency_ms"),
        "multimodal_case_ms": med("multimodal_v1_signals", "latency_ms"),
    }
    summ = json.loads((ROOT / "datasets/results/summary.json").read_text(encoding="utf-8"))
    paired = json.loads((ROOT / "datasets/results/fusion_comparison.json").read_text(encoding="utf-8"))["paired_auc_differences"]
    return {"multimodal": multimodal, "decision": decision, "vision": vision, "datasets": datasets, "latency": latency, "paired": paired,
            "benchmarks": summ["benchmarks"], "generated_at": summ["generated_at"]}  # fmt: skip


def crop_shots() -> None:
    """Content-area crops of the real result pages (drops the app sidebar and empty margins)."""
    from PIL import Image

    for name in ("voice", "video", "text"):
        src = APP / f"desktop_{name}_result.png"
        if src.exists():
            Image.open(src).crop((230, 170, 2460, 1880)).save(APP / f"{name}_result_crop.png", optimize=True)


def main() -> int:
    crop_shots()
    js("app.js", "APP", app_data())
    js("eval.js", "EVAL", eval_data())
    js("icons.js", "ICONS", json.loads((DATA / "icons.json").read_text()))
    print("data written:", sorted(p.name for p in DATA.glob("*.js")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
