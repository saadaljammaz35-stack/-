"""Multimodal experiment: fair comparison of single modalities vs. fusion on the SAME 50 cases.

    python -m bayyinah_ai.evaluation.fusion_report

Input: datasets/results/predictions/multimodal_v1_signals.jsonl (engine signals per case) and the
multimodal_v1 manifest (labels: 1 = should verify = scam text OR scam script OR synthetic voice).

Systems (each gives one score per case; higher = should verify):
  A   audio only      — everything derived from the voice note: spoof detectors + transcript analysis
  A1  voice spoof     — the two synthetic-speech detectors only
  C   text only       — everything derived from the accompanying message: language rules + NLI + links
  D   fusion v1       — BAYYINAH Fusion Engine over all signals with the real case context
  baselines           — plain mean and plain max of all signal scores
  ablations of D      — without quality, reliability, correlation handling, or context
  learned             — logistic regression on per-source scores, 5-fold stratified CV (out-of-fold scores)

Caveat (stated in the manifest): labels are an OR of modality labels, so fusion is favoured by
construction over any single modality; the informative comparisons are against the mean/max
baselines, the ablations and the learned combiner.
"""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path
from typing import Any

import numpy as np

from bayyinah_ai.core.types import Dimension, Signal, Status
from bayyinah_ai.evaluation.metrics import roc_auc, summarize
from bayyinah_ai.fusion.engine import Context, baseline_max, baseline_mean, fuse, load_config

ROOT = Path(__file__).resolve().parents[2]
PRED = ROOT / "datasets" / "results" / "predictions" / "multimodal_v1_signals.jsonl"
OUT = ROOT / "datasets" / "results"
SEED = 20261129

LABELS: dict[str, dict[str, str]] = {
    "A": {"ar": "A — الصوت فقط (كشف التزييف + تحليل النص المنطوق)", "en": "A — audio only (spoof detectors + transcript)"},
    "A1": {"ar": "A1 — كاشفات الصوت المصطنع فقط", "en": "A1 — synthetic-voice detectors only"},
    "C": {"ar": "C — نص الرسالة فقط", "en": "C — message text only"},
    "D": {"ar": "D — محرك الدمج (بيّنة)", "en": "D — BAYYINAH fusion v1"},
    "mean": {"ar": "خط أساس: متوسط كل الإشارات", "en": "Baseline: mean of all signals"},
    "max": {"ar": "خط أساس: أعلى إشارة", "en": "Baseline: max of all signals"},
    "D-no-quality": {"ar": "D بدون وزن الجودة", "en": "D without quality weighting"},
    "D-no-reliability": {"ar": "D بدون وزن الموثوقية", "en": "D without reliability weighting"},
    "D-no-correlation": {"ar": "D بدون معالجة الإشارات المترابطة", "en": "D without correlation handling"},
    "D-no-context": {"ar": "D بدون سياق الطلب", "en": "D without request context"},
    "learned": {"ar": "دمج مُتعلَّم (انحدار لوجستي، تحقق متقاطع)", "en": "Learned fusion (logistic regression, 5-fold CV)"},
}


def _signals(row: dict[str, Any]) -> list[Signal]:
    out = []
    for s in row["signals"]:
        out.append(Signal(source=s["source"], engine=s["engine"], dimension=Dimension(s["dimension"]), status=Status(s["status"]),
                          score=s.get("score"), input_quality=s.get("input_quality", 0.0), reliability=s.get("reliability", 0.0),
                          calibrated=bool(s.get("calibrated")), correlation_group=s.get("correlation_group", ""),
                          reason=s.get("reason")))  # fmt: skip
    return out


def _group(s: Signal) -> str:
    return s.correlation_group.split(":", 1)[0]


def _fused(sig: list[Signal], ctx: Context, **ablate: bool) -> tuple[float | None, str]:
    cfg = load_config().ablate(**ablate) if ablate else load_config()
    d = fuse(sig, ctx, cfg)["decision"]
    return d["indicator"], d["level"]


def score_cases(rows: list[dict[str, Any]]) -> tuple[dict[str, list[float | None]], list[str]]:
    scores: dict[str, list[float | None]] = {k: [] for k in LABELS if k != "learned"}
    levels: list[str] = []
    for row in rows:
        sig = _signals(row)
        audio = [s for s in sig if _group(s) in ("audio", "transcript")]
        spoof = [s for s in sig if _group(s) == "audio"]
        text = [s for s in sig if _group(s) in ("text", "links")]
        no_ctx = {"use_context": False}  # single modalities get no cross-modal context (no leakage)
        scores["A"].append(_fused(audio, Context(kinds=[{"kind": "audio"}]), **no_ctx)[0])
        scores["A1"].append(_fused(spoof, Context(kinds=[{"kind": "audio"}]), **no_ctx)[0])
        scores["C"].append(_fused(text, Context(kinds=[{"kind": "text", "has_links": row.get("has_links", False)}]), **no_ctx)[0])
        ctx = Context(kinds=[{"kind": "audio"}, {"kind": "text", "has_links": row.get("has_links", False)}],
                      indicators=set(row.get("indicators", [])))  # fmt: skip
        r, level = _fused(sig, ctx)
        scores["D"].append(r)
        levels.append(level)
        scores["mean"].append(baseline_mean(sig))
        scores["max"].append(baseline_max(sig))
        scores["D-no-quality"].append(_fused(sig, ctx, use_quality=False)[0])
        scores["D-no-reliability"].append(_fused(sig, ctx, use_reliability=False)[0])
        scores["D-no-correlation"].append(_fused(sig, ctx, use_correlation=False)[0])
        scores["D-no-context"].append(_fused(sig, ctx, use_context=False)[0])
    return scores, levels


def learned_oof(rows: list[dict[str, Any]], y: np.ndarray) -> list[float]:
    """Out-of-fold probabilities from a logistic regression on per-source scores (no test leakage)."""
    from sklearn.linear_model import LogisticRegression
    from sklearn.model_selection import StratifiedKFold

    feats = [("audio", "voice.xlsr-deepfake"), ("audio", "voice.ast-asvspoof5"), ("transcript", "language.rules-v1"),
             ("transcript", "language.mdeberta-xnli"), ("text", "language.rules-v1"), ("text", "language.mdeberta-xnli"),
             ("links", "link.static-v1")]  # fmt: skip
    X = np.zeros((len(rows), len(feats)))
    for i, row in enumerate(rows):
        for s in _signals(row):
            if s.status == Status.OK and (_group(s), s.source) in feats:
                X[i, feats.index((_group(s), s.source))] = s.score or 0.0
    oof = np.zeros(len(rows))
    for tr, te in StratifiedKFold(n_splits=5, shuffle=True, random_state=SEED).split(X, y):
        m = LogisticRegression(C=1.0, max_iter=1000).fit(X[tr], y[tr])
        oof[te] = m.predict_proba(X[te])[:, 1]
    return [float(v) for v in oof]


def paired_auc_diff(y: np.ndarray, a: np.ndarray, b: np.ndarray, n: int = 2000) -> tuple[float, float, float]:
    """AUC(a) − AUC(b) on the same cases with a paired bootstrap 95% CI."""
    rng = np.random.default_rng(SEED)
    base = (roc_auc(y, a) or 0.0) - (roc_auc(y, b) or 0.0)
    diffs = []
    for _ in range(n):
        idx = rng.integers(0, len(y), len(y))
        if len(set(y[idx])) < 2:
            continue
        diffs.append((roc_auc(y[idx], a[idx]) or 0.0) - (roc_auc(y[idx], b[idx]) or 0.0))
    lo, hi = np.percentile(diffs, [2.5, 97.5])
    return round(base, 4), round(float(lo), 4), round(float(hi), 4)


def _r(v: float | None) -> float | None:
    return None if v is None else round(float(v), 4)


def compute() -> dict[str, Any] | None:
    if not PRED.exists():
        return None
    rows = [json.loads(line) for line in PRED.read_text(encoding="utf-8").splitlines() if line.strip()]
    y = np.array([int(r["label"]) for r in rows])
    scores, levels = score_cases(rows)
    scores["learned"] = learned_oof(rows, y)

    systems = []
    for key, vals in scores.items():
        ok = [(int(t), float(v)) for t, v in zip(y, vals, strict=True) if v is not None]
        s = summarize([t for t, _ in ok], [v for _, v in ok])
        systems.append({"system": key, "label": LABELS[key], "n": s.n, "abstained": len(vals) - len(ok), "auc": _r(s.auc),
                        "auc_ci": [_r(s.auc_ci[0]), _r(s.auc_ci[1])], "eer": _r(s.eer),
                        "eer_ci": [_r(s.eer_ci[0]), _r(s.eer_ci[1])], "ap": _r(s.ap)})  # fmt: skip

    def arr(k: str) -> np.ndarray:
        return np.array([0.0 if v is None else v for v in scores[k]])

    comparisons = {f"D_minus_{k}": paired_auc_diff(y, arr("D"), arr(k)) for k in ("A", "A1", "C", "mean", "max", "learned")}
    by_level = Counter((lvl, int(t)) for lvl, t in zip(levels, y, strict=True))
    flagged = {"high_risk", "needs_verification"}
    pos, neg = int(y.sum()), int(len(y) - y.sum())
    decided_neg = sum(v for (lvl, t), v in by_level.items() if t == 0 and lvl in flagged | {"low_risk"})
    return {
        "id": "multimodal_v1",
        "n": len(rows),
        "n_pos": pos,
        "systems": systems,
        "paired_auc_differences": {k: {"diff": d, "ci95": [lo, hi]} for k, (d, lo, hi) in comparisons.items()},
        "fusion_decisions": {
            "levels_by_label": {f"{lvl}|label={t}": v for (lvl, t), v in sorted(by_level.items())},
            "positives_flagged": sum(v for (lvl, t), v in by_level.items() if t == 1 and lvl in flagged),
            "negatives_cleared_low_risk": sum(v for (lvl, t), v in by_level.items() if t == 0 and lvl == "low_risk"),
            "negatives_flagged": sum(v for (lvl, t), v in by_level.items() if t == 0 and lvl in flagged),
            "abstained": sum(v for (lvl, _t), v in by_level.items() if lvl in ("insufficient_evidence", "analysis_unavailable")),
            "positives": pos,
            "negatives": neg,
            "negatives_decided": decided_neg,
            "thresholds": "tau_low 0.35 / tau_high 0.65 (prior, uncalibrated)",
        },
        "caveat": "Labels are an OR of modality labels, so fusion is favoured by construction over single modalities.",
    }


def main() -> int:
    res = compute()
    if res is None:
        print("multimodal predictions not available yet")
        return 1
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "fusion_comparison.json").write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    lines = [f"### Multimodal experiment — {res['n']} cases ({res['n_pos']} should-verify)", "",
             f"> {res['caveat']}", "",
             "| System | n | AUC | 95% CI | EER | AP | abstained |", "|---|---|---|---|---|---|---|"]  # fmt: skip
    for s in res["systems"]:
        lines.append(
            f"| {s['label']['en']} | {s['n']} | {s['auc']} | [{s['auc_ci'][0]}, {s['auc_ci'][1]}] | {s['eer']} | {s['ap']} | {s['abstained']} |"
        )
    lines += [
        "",
        "**Paired AUC differences (D − other, 95% bootstrap CI):** "
        + "; ".join(f"{k[8:]}: {v['diff']} [{v['ci95'][0]}, {v['ci95'][1]}]" for k, v in res["paired_auc_differences"].items()),
        "",
    ]
    fd = res["fusion_decisions"]
    lines += [f"**Fusion decisions (uncalibrated prior thresholds):** {fd['positives_flagged']}/{fd['positives']} should-verify cases "
              f"flagged (high risk or needs verification); {fd['negatives_cleared_low_risk']}/{fd['negatives']} benign cases cleared as "
              f"low risk; {fd['negatives_flagged']} benign cases flagged; {fd['abstained']} abstentions.", ""]  # fmt: skip
    (OUT / "fusion_comparison.md").write_text("\n".join(lines), encoding="utf-8")
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
