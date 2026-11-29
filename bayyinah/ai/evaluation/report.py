"""Evaluation report from *finished* prediction files only (no partial runs, no invented numbers).

    python -m bayyinah_ai.evaluation.report

Writes datasets/results/summary.json (served at /api/v1/research/summary and shown on the
website) and datasets/results/summary.md (pasted into docs/research/EVALUATION_RESULTS.md).
Benchmarks whose predictions are still running are listed as pending, never estimated.
"""

from __future__ import annotations

import json
import math
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np

from bayyinah_ai.evaluation.metrics import summarize
from bayyinah_ai.training.lfcc_baseline import predict as lfcc_predict

ROOT = Path(__file__).resolve().parents[2]
PRED = ROOT / "datasets" / "results" / "predictions"
OUT = ROOT / "datasets" / "results"

LABELS = {
    "voice.xlsr-deepfake": {"ar": "XLS-R (كشف الصوت المصطنع)", "en": "XLS-R deepfake-audio classifier"},
    "voice.ast-asvspoof5": {"ar": "AST مدرَّب على ASVspoof5", "en": "AST trained on ASVspoof5"},
    "lfcc_lr_v1": {"ar": "خط أساس LFCC + انحدار لوجستي (مدرَّب لدينا)", "en": "LFCC + logistic-regression baseline (trained here)"},
    "language.rules-v1": {"ar": "قواعد درع اللغة v1.1", "en": "Language Shield rules v1.1"},
    "language.mdeberta-xnli": {"ar": "mDeBERTa XNLI (تصنيف صفري)", "en": "mDeBERTa XNLI (zero-shot)"},
    "image.communityforensics-vit": {"ar": "ViT لكشف الصور المولّدة", "en": "Community Forensics ViT"},
    "vision.deepfake-face-vit": {"ar": "ViT لكشف تزييف الوجوه", "en": "Deepfake face ViT"},
}

BENCHMARKS: list[dict[str, Any]] = [
    {
        "id": "audio_aradf_t1_test",
        "license": "ARA-DF terms (research)",
        "systems": ["voice.xlsr-deepfake", "voice.ast-asvspoof5", "lfcc_lr_v1"],
        "title": {"ar": "ARA-DF — اختبار T1 (عربية مصرية)", "en": "ARA-DF — T1 test (Egyptian Arabic)"},
        "task": {"ar": "صوت حقيقي أم مصطنع", "en": "Bona fide vs. synthetic speech"},
    },
    {
        "id": "audio_aradf_t2_test",
        "license": "ARA-DF terms (research)",
        "systems": ["voice.xlsr-deepfake", "voice.ast-asvspoof5", "lfcc_lr_v1"],
        "title": {"ar": "ARA-DF — اختبار T2", "en": "ARA-DF — T2 test"},
        "task": {"ar": "صوت حقيقي أم مصطنع", "en": "Bona fide vs. synthetic speech"},
    },
    {
        "id": "audio_brspeech_test",
        "license": "CC BY-NC 4.0",
        "systems": ["voice.xlsr-deepfake", "voice.ast-asvspoof5", "lfcc_lr_v1"],
        "title": {"ar": "BRSpeech-DF (برتغالية، خارج النطاق)", "en": "BRSpeech-DF (Portuguese, out of domain)"},
        "task": {"ar": "صوت حقيقي أم مصطنع", "en": "Bona fide vs. synthetic speech"},
    },
    {
        "id": "text_arfraud_v1_test",
        "license": "CC BY 4.0 (written by the BAYYINAH team)",
        "systems": ["language.rules-v1", "language.mdeberta-xnli"],
        "title": {
            "ar": "ArFraud v1 — اختبار (رسائل عربية كتبها الفريق)",
            "en": "ArFraud v1 — test (Arabic messages written by the team)",
        },
        "task": {"ar": "رسالة احتيال أم رسالة عادية", "en": "Fraud vs. benign message"},
        "note": {
            "ar": "50 رسالة فقط؛ كتبها الفريق نفسه — مؤشر أولي وليس دليلًا على الأداء الميداني.",
            "en": "Only 50 messages, written by the same team — an early signal, not evidence of field performance.",
        },
    },
    {
        "id": "text_external_sms_spam",
        "license": "CC BY 4.0 (UCI SMS Spam Collection)",
        "systems": ["language.rules-v1", "language.mdeberta-xnli"],
        "title": {"ar": "مجموعة SMS Spam (إنجليزية، خارجية)", "en": "SMS Spam Collection (English, external)"},
        "task": {"ar": "رسائل مزعجة مقابل عادية (بديل تقريبي للاحتيال)", "en": "Spam vs. ham (a rough proxy for fraud)"},
        "note": {
            "ar": "الرسائل المزعجة ليست كلها احتيالًا؛ لم تُستخدم في تطوير القواعد.",
            "en": "Spam is not the same as fraud; not used while developing the rules.",
        },
    },
    {
        "id": "images_faceswap",
        "license": "see datasets/manifests/faceswap_images.json",
        "systems": ["image.communityforensics-vit", "vision.deepfake-face-vit"],
        "title": {"ar": "صور تبديل الوجوه", "en": "Face-swap images"},
        "task": {"ar": "صورة أصلية أم معدّلة", "en": "Original vs. manipulated image"},
    },
    {
        "id": "video_faceswap_constructed",
        "license": "derived from the face-swap image set",
        "systems": ["image.communityforensics-vit", "vision.deepfake-face-vit"],
        "title": {"ar": "مقاطع مُنشأة من صور تبديل الوجوه", "en": "Clips constructed from face-swap images"},
        "task": {"ar": "مقطع أصلي أم معدّل", "en": "Original vs. manipulated clip"},
    },
    # The 50-case multimodal experiment (A audio-only / C language-only / D fusion + ablations) is
    # reported by the fusion comparison once multimodal_v1_signals.jsonl exists.
    {
        "id": "multimodal_v1_signals",
        "license": "constructed (see datasets/manifests/multimodal_v1.json)",
        "systems": [],
        "title": {"ar": "التجربة متعددة الوسائط (50 حالة)", "en": "Multimodal experiment (50 cases)"},
        "task": {"ar": "حالة احتيال أم حالة سليمة", "en": "Fraud case vs. benign case"},
    },
]


def _finite(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _r(v: float | None, k: int = 4) -> float | None:
    return None if v is None else round(float(v), k)


def evaluate(bench: dict[str, Any]) -> dict[str, Any] | None:
    if bench["id"] == "multimodal_v1_signals":  # single modalities vs. fusion on the same cases
        from bayyinah_ai.evaluation.fusion_report import compute

        res = compute()
        if res is None:
            return None
        note = {
            "ar": "الوسم = احتيال في النص أو في الكلام أو صوت مصطنع؛ لذلك يتفوق الدمج على الوسائط المنفردة بطبيعة التصميم. "
            "المقارنة المفيدة هي مع خطوط الأساس (المتوسط/الأعلى) والدمج المُتعلَّم والتجارب الاستئصالية.",
            "en": "Label = scam text OR scam speech OR synthetic voice, so fusion is favoured over single modalities by "
            "construction; the informative comparisons are the mean/max baselines, the learned combiner and the ablations.",
        }
        return {k: bench[k] for k in ("id", "title", "task", "license")} | {"note": note, "n": res["n"], "n_pos": res["n_pos"],
                                                                         "systems": res["systems"]}  # fmt: skip
    path = PRED / f"{bench['id']}.jsonl"
    if not path.exists():  # still running (only a .partial.jsonl exists) or not started
        return None
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    systems = []
    for sid in bench["systems"]:
        if sid == "lfcc_lr_v1":
            ok = [r for r in rows if isinstance(r.get("lfcc"), list)]
            scores = lfcc_predict(np.array([r["lfcc"] for r in ok])) if ok else np.array([])
        else:
            ok = [r for r in rows if _finite(r.get(sid))]
            scores = np.array([r[sid] for r in ok], dtype=float)
        if len(ok) < 2 or len({r["label"] for r in ok}) < 2:
            continue
        s = summarize([r["label"] for r in ok], scores)
        systems.append({"system": sid, "label": LABELS.get(sid, {"ar": sid, "en": sid}), "n": s.n, "abstained": len(rows) - len(ok),
                        "auc": _r(s.auc), "auc_ci": [_r(s.auc_ci[0]), _r(s.auc_ci[1])], "eer": _r(s.eer),
                        "eer_ci": [_r(s.eer_ci[0]), _r(s.eer_ci[1])], "ap": _r(s.ap), "brier": _r(s.brier), "ece": _r(s.ece)})  # fmt: skip
    return (
        {k: bench[k] for k in ("id", "title", "task", "license") if k in bench}
        | ({"note": bench["note"]} if "note" in bench else {})
        | {"n": len(rows), "n_pos": int(sum(r["label"] for r in rows)), "systems": systems}
    )


def main() -> int:
    done, pending = [], []
    for b in BENCHMARKS:
        res = evaluate(b)
        (done if res else pending).append(res or b["id"])
    summary = {
        "available": bool(done),
        "generated_at": datetime.now(UTC).isoformat(),
        "status": "complete" if not pending else "partial",
        "pending": pending,
        "benchmarks": done,
        "method": "AUC and EER with 95% bootstrap confidence intervals (1000 resamples, seed 20261129). Raw model scores, "
        "no threshold tuning on test sets. Abstained = items the model could not score.",
        "limitations": [
            {
                "ar": "عينات صغيرة؛ فترات الثقة واسعة ويجب قراءتها قبل أي رقم منفرد.",
                "en": "Small samples; read the confidence intervals before any single number.",
            },
            {
                "ar": "لا تعكس هذه الأرقام الأداء على المكالمات الهاتفية الحقيقية أو المحتوى المضغوط في تطبيقات المراسلة.",
                "en": "These numbers do not reflect performance on real phone calls or messaging-app compressed media.",
            },
        ],
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1), encoding="utf-8")
    lines = [
        f"_Generated {summary['generated_at'][:19]}Z by `python -m bayyinah_ai.evaluation.report` — status: **{summary['status']}**._",
        "",
    ]
    for b in done:
        lines += [
            f"### {b['title']['en']}",
            f"{b['task']['en']} · n = {b['n']} ({b['n_pos']} positive) · licence: {b['license']}",
            "",
        ]
        if "note" in b:
            lines += [f"> {b['note']['en']}", ""]
        lines += ["| System | n | AUC | 95% CI | EER | 95% CI | AP | abstained |", "|---|---|---|---|---|---|---|---|"]
        for s in b["systems"]:
            lines.append(f"| {s['label']['en']} | {s['n']} | {s['auc']} | [{s['auc_ci'][0]}, {s['auc_ci'][1]}] | {s['eer']} | "
                         f"[{s['eer_ci'][0]}, {s['eer_ci'][1]}] | {s['ap']} | {s['abstained']} |")  # fmt: skip
        lines.append("")
    if pending:
        lines += ["**Still running / not yet available (no numbers reported):** " + ", ".join(f"`{p}`" for p in pending), ""]
    (OUT / "summary.md").write_text("\n".join(lines), encoding="utf-8")
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
