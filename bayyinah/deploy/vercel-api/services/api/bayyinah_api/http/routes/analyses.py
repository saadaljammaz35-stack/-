"""Analysis endpoints (owner-scoped; foreign ids return 404)."""

from __future__ import annotations

import base64
import os
import tempfile
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal
from urllib.parse import unquote

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import HTMLResponse, JSONResponse
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from ...core.audit import audit
from ...core.config import get_settings
from ...core.db import get_db
from ...core.errors import NotFound, PayloadTooLarge, Unprocessable
from ...core.models import AnalysisCase, AnalysisJob, AnalysisResult, MediaFile
from ...core.storage import get_storage
from ...services import analyses as svc
from ...services.report import build_report, render_html
from ...services.results import artifact_key, evidence_rows, full_result
from ..deps import Principal, current_principal, rate_limit
from ..idempotency import run_idempotent
from ..schemas import AnalysisCreateIn, AnalysisOut, ContentIn, JobOut, MediaOut

router = APIRouter(prefix="/analyses", tags=["analyses"])
jobs_router = APIRouter(prefix="/jobs", tags=["jobs"])


def media_out(m: MediaFile) -> MediaOut:
    return MediaOut(id=m.id, kind=m.kind, mime_type=m.mime_type, detected_format=m.detected_format,
                    original_filename=m.original_filename, size_bytes=m.size_bytes, sha256=m.sha256,
                    duration_seconds=m.duration_seconds, width=m.width, height=m.height, storage_state=m.storage_state,
                    created_at=m.created_at, original_deleted_at=m.original_deleted_at)  # fmt: skip


def job_out(j: AnalysisJob) -> JobOut:
    return JobOut(id=j.id, case_id=j.case_id, media_file_id=j.media_file_id, job_type=j.job_type, status=j.status,
                  progress=j.progress, stage=j.stage, attempts=j.attempts, cancel_requested=j.cancel_requested,
                  error_code=j.error_code, error_message=j.error_message, created_at=j.created_at,
                  started_at=j.started_at, finished_at=j.finished_at)  # fmt: skip


def case_out(db: Session, c: AnalysisCase, *, detail: bool = True) -> AnalysisOut:
    media = (
        db.execute(select(MediaFile).where(MediaFile.case_id == c.id).order_by(MediaFile.created_at)).scalars().all()
        if detail
        else []
    )
    jobs = (
        db.execute(select(AnalysisJob).where(AnalysisJob.case_id == c.id).order_by(AnalysisJob.created_at)).scalars().all()
        if detail
        else []
    )
    return AnalysisOut(id=c.id, kind=c.kind, title=c.title, status=c.status, risk_level=c.risk_level,
                       created_at=c.created_at, started_at=c.started_at, completed_at=c.completed_at,
                       retention_until=c.retention_until, is_demo=c.is_demo, media=[media_out(m) for m in media],
                       jobs=[job_out(j) for j in jobs], summary=c.summary if detail else None)  # fmt: skip


def _require_media_enabled(kind: str) -> None:
    if kind in ("audio", "video", "image", "case") and not get_settings().media_analysis_enabled:
        raise Unprocessable("audio, image and video analysis is not available on this deployment", code="media_unavailable")


@router.post("", status_code=201)
def create_analysis(
    body: AnalysisCreateIn,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> JSONResponse:
    rate_limit("analyses", f"user:{p.id}")
    _require_media_enabled(body.kind)
    data, code = run_idempotent(
        db, p, idempotency_key, "POST /analyses", body.model_dump(),
        lambda: case_out(db, svc.create_case(db, p, body.kind, body.title, body.allow_remote_inference)), 201,
    )  # fmt: skip
    db.commit()
    return JSONResponse(data, status_code=code)


@router.get("")
def list_analyses(
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
    limit: int = Query(default=20, ge=1, le=100),
    cursor: str | None = Query(default=None, max_length=200),
    status: Literal["draft", "queued", "processing", "completed", "failed", "cancelled"] | None = None,
    kind: Literal["audio", "video", "image", "text", "link", "case"] | None = None,
) -> dict[str, Any]:
    q = select(AnalysisCase).where(AnalysisCase.owner_id == p.id)
    if status:
        q = q.where(AnalysisCase.status == status)
    if kind:
        q = q.where(AnalysisCase.kind == kind)
    if cursor:
        try:
            ts_s, id_s = base64.urlsafe_b64decode(cursor.encode()).decode().split("|")
            ts, cid = datetime.fromisoformat(ts_s), uuid.UUID(id_s)
        except Exception as exc:
            raise Unprocessable("invalid cursor") from exc
        q = q.where(or_(AnalysisCase.created_at < ts, and_(AnalysisCase.created_at == ts, AnalysisCase.id < cid)))
    rows = db.execute(q.order_by(AnalysisCase.created_at.desc(), AnalysisCase.id.desc()).limit(limit + 1)).scalars().all()
    nxt = None
    if len(rows) > limit:
        last = rows[limit - 1]
        nxt = base64.urlsafe_b64encode(f"{last.created_at.isoformat()}|{last.id}".encode()).decode()
        rows = rows[:limit]
    items = []
    for c in rows:
        o = case_out(db, c, detail=False).model_dump(mode="json")
        dec = (c.summary or {}).get("decision") or {}
        o["indicator"] = dec.get("indicator")
        o["media_count"] = len(db.execute(select(MediaFile.id).where(MediaFile.case_id == c.id)).all())
        items.append(o)
    return {"items": items, "next_cursor": nxt}


@router.get("/{case_id}", response_model=AnalysisOut)
def get_analysis(case_id: uuid.UUID, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> AnalysisOut:
    return case_out(db, svc.get_owned_case(db, p, case_id))


@router.delete("/{case_id}", status_code=204)
def delete_analysis(case_id: uuid.UUID, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> Response:
    case = svc.get_owned_case(db, p, case_id, lock=True)
    svc.delete_case(db, p, case)
    db.commit()
    return Response(status_code=204)


@router.post("/{case_id}/upload", status_code=201, response_model=MediaOut)
async def upload(
    case_id: uuid.UUID,
    request: Request,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
    x_filename: str | None = Header(default=None, alias="X-Filename", max_length=400),
) -> MediaOut:
    """Upload one file as the raw request body (Content-Type: application/octet-stream).

    The body is streamed to a private temp file with a hard byte limit, so a
    missing or false Content-Length cannot exhaust memory or disk.
    """
    if not get_settings().media_analysis_enabled:
        _require_media_enabled("audio")
    await run_in_threadpool(rate_limit, "uploads", f"user:{p.id}")
    s = get_settings()
    hard_limit = max(s.max_audio_bytes, s.max_video_bytes, s.max_image_bytes)
    s.temp_dir.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(dir=s.temp_dir, prefix="raw-")
    tmp = Path(name)
    total = 0
    try:
        with os.fdopen(fd, "wb") as out:
            async for chunk in request.stream():
                total += len(chunk)
                if total > hard_limit:
                    raise PayloadTooLarge("file too large")
                out.write(chunk)
        if total == 0:
            raise Unprocessable("empty upload", code="empty_upload")

        def _ingest() -> MediaOut:
            case = svc.get_owned_case(db, p, case_id, lock=True)
            with tmp.open("rb") as fh:
                m = svc.ingest_upload(db, p, case, fh, unquote(x_filename) if x_filename else None)
            db.commit()
            return media_out(m)

        return await run_in_threadpool(_ingest)
    finally:
        tmp.unlink(missing_ok=True)


@router.post("/{case_id}/content", status_code=201, response_model=MediaOut)
def add_content(
    case_id: uuid.UUID, body: ContentIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> MediaOut:
    rate_limit("uploads", f"user:{p.id}")
    case = svc.get_owned_case(db, p, case_id, lock=True)
    m = svc.add_content(db, p, case, body.kind, body.value)
    db.commit()
    return media_out(m)


@router.delete("/{case_id}/media/{media_id}", status_code=204)
def delete_media_original(case_id: uuid.UUID, media_id: uuid.UUID, p: Principal = Depends(current_principal),
                          db: Session = Depends(get_db)) -> Response:  # fmt: skip
    """Delete the stored original of one input immediately (results are kept)."""
    case = svc.get_owned_case(db, p, case_id, lock=True)
    m = db.execute(select(MediaFile).where(MediaFile.id == media_id, MediaFile.case_id == case.id)).scalar_one_or_none()
    if m is None:
        raise NotFound("input not found")
    if case.status == "draft":
        get_storage().delete_prefix(f"media/{p.id}/{m.id}")
        db.delete(m)
    elif m.storage_state == "stored" and m.storage_key:
        get_storage().delete(m.storage_key)
        m.storage_state = "deleted"
        m.original_deleted_at = datetime.now(UTC)
    audit(db, "analysis.media_delete", actor_id=p.id, target_type="media", target_id=media_id)
    db.commit()
    return Response(status_code=204)


@router.post("/{case_id}/start")
def start(case_id: uuid.UUID, p: Principal = Depends(current_principal), db: Session = Depends(get_db),
          idempotency_key: str | None = Header(default=None, alias="Idempotency-Key")) -> JSONResponse:  # fmt: skip
    def _do() -> AnalysisOut:
        case = svc.get_owned_case(db, p, case_id, lock=True)
        svc.start_case(db, p, case)
        db.flush()
        return case_out(db, case)

    data, code = run_idempotent(db, p, idempotency_key, f"POST /analyses/{case_id}/start", {}, _do, 202)
    db.commit()
    return JSONResponse(data, status_code=code)


@router.post("/{case_id}/cancel", response_model=AnalysisOut)
def cancel(case_id: uuid.UUID, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> AnalysisOut:
    case = svc.get_owned_case(db, p, case_id, lock=True)
    svc.cancel_case(db, p, case)
    db.commit()
    return case_out(db, case)


@router.get("/{case_id}/evidence")
def evidence(case_id: uuid.UUID, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, Any]:
    case = svc.get_owned_case(db, p, case_id)
    results: list[dict[str, Any]] = []
    for r in svc.results_for_case(db, case):
        full = full_result(case, r)
        results.append({"id": str(r.id), "engine": r.engine, "media_file_id": str(r.media_file_id) if r.media_file_id else None,
                        "status": r.status, "created_at": r.created_at.isoformat(), "result": full})  # fmt: skip
    timeline = [
        {"engine": e.engine, "code": e.code, "kind": e.kind, "severity": e.severity, "score": e.score,
         "start_ms": e.start_ms, "end_ms": e.end_ms, "span_start": e.span_start, "span_end": e.span_end,
         "result_id": str(e.result_id)}
        for e in evidence_rows(db, case)
    ]  # fmt: skip
    return {"analysis_id": str(case.id), "fusion": case.summary, "results": results, "evidence": timeline}


@router.get("/{case_id}/report")
def report(
    case_id: uuid.UUID,
    p: Principal = Depends(current_principal),
    db: Session = Depends(get_db),
    fmt: Literal["json", "html"] = Query(default="json", alias="format"),
    lang: Literal["ar", "en"] = "ar",
) -> Response:
    case = svc.get_owned_case(db, p, case_id)
    rep = build_report(db, case)
    audit(db, "analysis.report_export", actor_id=p.id, target_type="analysis", target_id=case.id, meta={"format": fmt})
    db.commit()
    fname = f"bayyinah-report-{str(case.id)[:8]}"
    if fmt == "html":
        return HTMLResponse(render_html(rep, lang), headers={
            "Content-Disposition": f'attachment; filename="{fname}.html"',
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
        })  # fmt: skip
    return JSONResponse(rep, headers={"Content-Disposition": f'attachment; filename="{fname}.json"'})


@router.get("/{case_id}/artifacts/{result_id}/{name}")
def artifact(case_id: uuid.UUID, result_id: uuid.UUID, name: str, p: Principal = Depends(current_principal),
             db: Session = Depends(get_db)) -> Response:  # fmt: skip
    case = svc.get_owned_case(db, p, case_id)
    res = db.execute(
        select(AnalysisResult).where(AnalysisResult.id == result_id, AnalysisResult.case_id == case.id)
    ).scalar_one_or_none()
    if res is None or not name.replace("_", "").replace(".", "").isalnum() or not name.endswith(".jpg"):
        raise NotFound("artifact not found")
    try:
        data = get_storage().read_bytes(artifact_key(case, res.id, name))
    except Exception as exc:
        raise NotFound("artifact not found") from exc
    return Response(data, media_type="image/jpeg", headers={"Cache-Control": "private, no-store"})


@jobs_router.get("/{job_id}", response_model=JobOut)
def get_job(job_id: uuid.UUID, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> JobOut:
    j = db.execute(select(AnalysisJob).where(AnalysisJob.id == job_id, AnalysisJob.owner_id == p.id)).scalar_one_or_none()
    if j is None:
        raise NotFound("job not found")
    return job_out(j)
