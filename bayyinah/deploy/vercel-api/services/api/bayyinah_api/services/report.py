"""Analysis reports (JSON and printable HTML).

Every dynamic value in the HTML is escaped; user content (transcripts, text)
is rendered as text, never as markup. The report states engine versions,
analysis time, the evidence used, missing evidence and limitations.
"""

from __future__ import annotations

import html
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from bayyinah_ai.core.messages import render

from ..core.models import AnalysisCase, MediaFile
from .analyses import results_for_case
from .results import full_result

DISCLAIMER = {
    "ar": "بَيِّنة أداة مساعدة لاتخاذ القرار. لا تثبت هوية أي شخص ولا تقدّم حكمًا قاطعًا بالحقيقة. "
    "المؤشرات ليست احتمالات معايرة ما لم يُذكر ذلك صراحة. تحقّق دائمًا عبر قناة مستقلة قبل أي إجراء مالي.",
    "en": "BAYYINAH is a decision-support tool. It does not prove anyone's identity or establish absolute truth. "
    "Indicators are not calibrated probabilities unless explicitly stated. Always verify through an independent "
    "channel before any financial action.",
}
LEVEL_TEXT = {
    "low_risk": {"ar": "خطر منخفض", "en": "Low risk"},
    "needs_verification": {"ar": "يحتاج تحققًا", "en": "Needs verification"},
    "high_risk": {"ar": "خطر مرتفع", "en": "High risk"},
    "insufficient_evidence": {"ar": "أدلة غير كافية", "en": "Insufficient evidence"},
    "analysis_unavailable": {"ar": "التحليل غير متاح", "en": "Analysis unavailable"},
}


def build_report(db: Session, case: AnalysisCase) -> dict[str, Any]:
    media = db.execute(select(MediaFile).where(MediaFile.case_id == case.id)).scalars().all()
    engines = []
    for r in results_for_case(db, case):
        if r.engine == "fusion":
            continue
        full = full_result(case, r)
        engines.append({"result_id": str(r.id), "media_file_id": str(r.media_file_id) if r.media_file_id else None, **full})
    return {
        "report_version": "1.0",
        "product": "BAYYINAH Multimodal AI Fraud & Deepfake Defense System",
        "generated_at": datetime.now(UTC).isoformat(),
        "analysis": {
            "id": str(case.id), "kind": case.kind, "title": case.title, "status": case.status,
            "risk_level": case.risk_level, "created_at": case.created_at.isoformat(),
            "completed_at": case.completed_at.isoformat() if case.completed_at else None,
        },
        "inputs": [
            {"id": str(m.id), "kind": m.kind, "format": m.detected_format, "size_bytes": m.size_bytes, "sha256": m.sha256,
             "duration_seconds": m.duration_seconds, "width": m.width, "height": m.height,
             "original_filename": m.original_filename, "original_retained": m.storage_state == "stored"}
            for m in media
        ],
        "fusion": case.summary,
        "engines": engines,
        "disclaimer": DISCLAIMER,
    }  # fmt: skip


def _e(v: Any) -> str:
    return html.escape("" if v is None else str(v), quote=True)


def render_html(report: dict[str, Any], lang: str = "ar") -> str:
    lang = "ar" if lang == "ar" else "en"
    rtl = lang == "ar"
    t = lambda ar, en: ar if rtl else en  # noqa: E731
    fusion = report.get("fusion") or {}
    decision = fusion.get("decision") or {}
    level = decision.get("level") or report["analysis"].get("risk_level") or "analysis_unavailable"
    color = {"high_risk": "#DC4545", "needs_verification": "#F59E0B", "low_risk": "#0E8F75",
             "insufficient_evidence": "#5B6B75", "analysis_unavailable": "#5B6B75"}.get(level, "#5B6B75")  # fmt: skip
    ind = decision.get("indicator")
    rows: list[str] = []

    def dim_row(key: str, label_ar: str, label_en: str) -> None:
        d = fusion.get(key) or {}
        score = "—" if d.get("score") is None else f"{round(d['score'] * 100)}"
        unc = "—" if d.get("uncertainty") is None else f"{round(d['uncertainty'] * 100)}"
        rows.append(f"<tr><th>{_e(t(label_ar, label_en))}</th><td>{_e(score)}</td><td>{_e(d.get('status', '—'))}</td>"
                    f"<td>{_e(unc)}</td></tr>")  # fmt: skip

    dim_row("media_authenticity_risk", "خطر التلاعب بالمحتوى", "Media authenticity risk")
    dim_row("fraud_intent_risk", "مؤشرات النية الاحتيالية", "Fraud intent risk")
    cov = (fusion.get("evidence_coverage") or {}).get("score")
    reasons = "".join(f"<li>{_e((r.get('text') or {}).get(lang) or r.get('code'))}</li>" for r in fusion.get("reasons", []))
    actions = "".join(f"<li>{_e((a.get('text') or {}).get(lang))}</li>" for a in fusion.get("recommended_actions", []))
    limits = "".join(f"<li>{_e((x.get('text') or {}).get(lang))}</li>" for x in fusion.get("limitations", []))
    missing = "".join(
        f"<li>{_e(m['engine'])} / {_e(m['dimension'])}: {_e(', '.join(m.get('reasons', [])))}</li>"
        for m in (fusion.get("evidence_coverage") or {}).get("missing", [])
    )
    inputs = "".join(
        f"<tr><td>{_e(i['kind'])}</td><td>{_e(i['format'])}</td><td>{_e(i['size_bytes'])}</td>"
        f"<td class='mono'>{_e(i['sha256'])}</td></tr>" for i in report["inputs"]
    )  # fmt: skip
    engine_blocks: list[str] = []
    for eng in report["engines"]:
        sigs = "".join(
            f"<tr><td>{_e(s['source'])}</td><td>{_e(s['status'])}</td><td>{_e('' if s.get('score') is None else round(s['score'] * 100))}</td>"
            f"<td>{_e(round(s.get('input_quality', 0) * 100))}</td><td>{_e(round(s.get('reliability', 0) * 100))}</td>"
            f"<td>{_e(s.get('reason') or '')}</td></tr>" for s in eng.get("signals", [])
        )  # fmt: skip
        ev = "".join(
            f"<li>{_e(render(e['code'], lang, **{k: v for k, v in (e.get('detail') or {}).items() if isinstance(v, (str, int, float))}))}"
            + (f" — «{_e((e.get('detail') or {}).get('matched'))}»" if (e.get("detail") or {}).get("matched") else "")
            + (f" [{_e(round(e['start_ms'] / 1000, 1))}s]" if e.get("start_ms") is not None else "")
            + "</li>"
            for e in eng.get("evidence", [])
        )  # fmt: skip
        transcript = (eng.get("summary") or {}).get("transcript")
        input_text = (eng.get("summary") or {}).get("input_text")
        tr_html = f"<h4>{_e(t('النص المستخرج', 'Transcript'))}</h4><p class='quote'>{_e(transcript)}</p>" if transcript else ""
        if input_text:
            tr_html += f"<h4>{_e(t('النص الذي تم تحليله', 'Analysed text'))}</h4><p class='quote'>{_e(input_text)}</p>"
        engine_blocks.append(
            f"<section class='card'><h3>{_e(eng.get('engine'))} <small>{_e(eng.get('engine_version'))}</small> — "
            f"{_e(eng.get('status'))}</h3><table><tr><th>{_e(t('النموذج', 'Model'))}</th><th>{_e(t('الحالة', 'Status'))}</th>"
            f"<th>{_e(t('المؤشر', 'Score'))}</th><th>{_e(t('الجودة', 'Quality'))}</th><th>{_e(t('الموثوقية', 'Reliability'))}</th>"
            f"<th>{_e(t('ملاحظة', 'Note'))}</th></tr>{sigs}</table><ul>{ev}</ul>{tr_html}</section>"
        )  # fmt: skip
    title = t("تقرير تحليل بَيِّنة", "BAYYINAH Analysis Report")
    return f"""<!doctype html>
<html lang="{lang}" dir="{"rtl" if rtl else "ltr"}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>{_e(title)}</title>
<style>
:root{{--navy:#073344;--deep:#041C28;--mint:#12DCB2;--bg:#F6F8FA}}
body{{font-family:"IBM Plex Sans Arabic","IBM Plex Sans",system-ui,sans-serif;background:var(--bg);color:var(--deep);margin:0;padding:24px;line-height:1.6}}
header{{border-bottom:3px solid var(--mint);padding-bottom:12px;margin-bottom:20px}}
h1{{color:var(--navy);margin:0}} .muted{{color:#5B6B75}} .mono{{font-family:ui-monospace,monospace;font-size:11px;word-break:break-all}}
.level{{display:inline-block;padding:6px 14px;border-radius:999px;color:#fff;background:{color};font-weight:600}}
.card{{background:#fff;border:1px solid #E3E8EC;border-radius:14px;padding:16px;margin:14px 0}}
table{{width:100%;border-collapse:collapse;font-size:13px}} th,td{{text-align:start;padding:6px;border-bottom:1px solid #EEF1F3;vertical-align:top}}
.quote{{background:var(--bg);padding:10px;border-radius:8px;white-space:pre-wrap}}
@media print{{body{{background:#fff}} .card{{break-inside:avoid}}}}
</style></head><body>
<header><h1>{_e(title)}</h1><div class="muted">{_e(t("الحقيقة قبل الثقة", "Truth Before Trust"))} · {
        _e(report["generated_at"])
    }</div></header>
<section class="card"><span class="level">{_e(LEVEL_TEXT.get(level, {}).get(lang, level))}</span>
<p>{_e(t("المؤشر الإجمالي المساعد", "Aggregate decision indicator"))}: <b>{_e("—" if ind is None else round(ind * 100))}</b>/100
({
        _e(
            t(
                "ليس احتمالًا معايرًا" if not decision.get("indicator_is_probability") else "احتمال معاير",
                "not a calibrated probability" if not decision.get("indicator_is_probability") else "calibrated probability",
            )
        )
    })
· {_e(t("تغطية الأدلة", "Evidence coverage"))}: {_e("—" if cov is None else round(cov * 100))}%
· {_e(t("حالة التحقق المستقل", "Independent verification"))}: {
        _e((fusion.get("identity_verification") or {}).get("status", "not_requested"))
    }</p>
<table><tr><th>{_e(t("المقياس", "Measure"))}</th><th>{_e(t("القيمة", "Value"))}</th><th>{_e(t("الحالة", "Status"))}</th><th>{
        _e(t("عدم اليقين", "Uncertainty"))
    }</th></tr>{"".join(rows)}</table></section>
<section class="card"><h3>{_e(t("أسباب النتيجة", "Reasons"))}</h3><ul>{reasons or "<li>—</li>"}</ul>
<h3>{_e(t("الإجراءات المقترحة", "Recommended actions"))}</h3><ul>{actions}</ul>
<h3>{_e(t("أدلة غير متوفرة", "Missing evidence"))}</h3><ul>{missing or "<li>—</li>"}</ul></section>
<section class="card"><h3>{
        _e(
            t(
                "المدخلات (بصمة SHA-256 لسلامة الملف أثناء المعالجة)",
                "Inputs (SHA-256 proves integrity during processing, not authenticity)",
            )
        )
    }</h3>
<table><tr><th>{_e(t("النوع", "Kind"))}</th><th>{_e(t("الصيغة", "Format"))}</th><th>{
        _e(t("الحجم", "Bytes"))
    }</th><th>SHA-256</th></tr>{inputs}</table></section>
{"".join(engine_blocks)}
<section class="card"><h3>{_e(t("حدود التحليل", "Limitations"))}</h3><ul>{limits}</ul>
<p class="muted">{_e(report["disclaimer"][lang])}</p>
<p class="muted">{_e(t("إصدار محرك الدمج", "Fusion engine"))}: {_e(fusion.get("engine_version"))} · {
        _e(t("وقت التحليل", "Analysed at"))
    }: {_e(fusion.get("analyzed_at"))}</p></section>
</body></html>"""
