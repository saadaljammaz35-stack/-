"""Persisting and reading engine results with content separation.

User content inside results (speech transcripts, matched message text, the
links themselves, file metadata, evidence frames) is written ONLY to an
encrypted sidecar object in storage. The database keeps a redacted copy
(scores, codes, offsets, timings) so that database access - including by
administrators - never exposes what users submitted. The owner's API calls
merge the sidecar back in.
"""

from __future__ import annotations

import json
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from bayyinah_ai.core.types import EngineOutput

from ..core.models import AnalysisCase, AnalysisJob, AnalysisResult, EvidenceItem, InferenceRun, MediaFile
from ..core.storage import get_storage

CONTENT_KEYS = {
    "transcript", "segments", "urls", "input_text", "matched", "url", "display", "ascii", "input", "normalized", "final_url",
    "metadata", "hops", "host_unicode", "host_ascii", "registrable_domain", "final_analysis", "fetch", "tags",
    "claim_generator", "signer", "tool",
}  # fmt: skip


def redact(obj: Any) -> Any:
    if isinstance(obj, dict):
        return {k: ("[content]" if k in CONTENT_KEYS else redact(v)) for k, v in obj.items()}
    if isinstance(obj, list):
        return [redact(v) for v in obj]
    return obj


def _sidecar_key(case: AnalysisCase, result_id: uuid.UUID) -> str:
    return f"results/{case.owner_id}/{case.id}/{result_id}.json"


def artifact_key(case: AnalysisCase, result_id: uuid.UUID, name: str) -> str:
    return f"results/{case.owner_id}/{case.id}/artifacts/{result_id}/{name}"


def persist_output(
    db: Session, case: AnalysisCase, media: MediaFile | None, job: AnalysisJob | None, out: EngineOutput
) -> AnalysisResult:
    return persist_dict(db, case, media, job, out.to_dict(), dict(out.artifacts))


def persist_dict(
    db: Session,
    case: AnalysisCase,
    media: MediaFile | None,
    job: AnalysisJob | None,
    full: dict[str, Any],
    artifacts: dict[str, bytes] | None = None,
) -> AnalysisResult:
    res = AnalysisResult(
        case_id=case.id,
        owner_id=case.owner_id,
        media_file_id=media.id if media else None,
        job_id=job.id if job else None,
        engine=full["engine"],
        engine_version=str(full["engine_version"])[:40],
        status=full["status"],
        result=redact(full),
    )
    db.add(res)
    db.flush()
    storage = get_storage()
    storage.put_bytes(_sidecar_key(case, res.id), json.dumps(full, ensure_ascii=False).encode("utf-8"))
    for name, data in (artifacts or {}).items():
        storage.put_bytes(artifact_key(case, res.id, name), data)
    for ev in full.get("evidence", []):
        sev = ev.get("severity", "info")
        db.add(
            EvidenceItem(
                result_id=res.id, case_id=case.id, owner_id=case.owner_id, engine=full["engine"], code=str(ev["code"])[:80],
                kind=str(ev.get("kind", "indicator"))[:20], severity=sev if sev in ("info", "low", "medium", "high") else "info",
                score=ev.get("score"), start_ms=ev.get("start_ms"), end_ms=ev.get("end_ms"), span_start=ev.get("span_start"),
                span_end=ev.get("span_end"), detail=redact(ev.get("detail") or {}),
            )
        )  # fmt: skip
    for m in full.get("models", []):
        if "latency_ms" in m:
            db.add(InferenceRun(model_id=m["id"], model_version=str(m.get("version", ""))[:64], job_id=job.id if job else None,
                                case_id=case.id, device=str(m.get("device", "cpu")), status="ok",
                                latency_ms=float(m["latency_ms"]), input_units=m.get("windows")))  # fmt: skip
    return res


def full_result(case: AnalysisCase, res: AnalysisResult) -> dict[str, Any]:
    """Owner-only: the complete result including content (decrypted sidecar)."""
    try:
        return json.loads(get_storage().read_bytes(_sidecar_key(case, res.id)).decode("utf-8"))
    except Exception:
        return res.result  # sidecar missing (e.g. deleted): fall back to the redacted copy


def evidence_rows(db: Session, case: AnalysisCase) -> list[EvidenceItem]:
    return list(db.execute(select(EvidenceItem).where(EvidenceItem.case_id == case.id)
                           .order_by(EvidenceItem.created_at)).scalars())  # fmt: skip
