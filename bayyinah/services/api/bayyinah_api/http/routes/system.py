"""Health, readiness, model status, privacy rights, feedback and contact."""

from __future__ import annotations

import hmac
import uuid
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from bayyinah_inference import runtime
from bayyinah_inference.catalog import check_availability, load_catalog

from ...core.audit import audit, security_event
from ...core.config import get_settings
from ...core.db import get_db
from ...core.errors import NotFound, Unauthorized
from ...core.models import AnalysisCase, ContactMessage, PrivacyRequest, UserFeedback
from ...core.security import verify_password
from ...core.storage import get_storage
from ...services import privacy as psvc
from ..deps import CSRF_COOKIE, SESSION_COOKIE, Principal, client_ip, current_principal, rate_limit
from ..schemas import ContactMessageIn, FeedbackIn, PrivacyDeleteIn

router = APIRouter(tags=["system"])
ENGINE_NAMES = {
    "voice": {"ar": "بَيِّنة للذكاء الصوتي", "en": "BAYYINAH Voice Intelligence"},
    "vision": {"ar": "بَيِّنة للذكاء البصري", "en": "BAYYINAH Vision Intelligence"},
    "image": {"ar": "بَيِّنة لتحليل الصور", "en": "BAYYINAH Image Intelligence"},
    "language": {"ar": "درع بَيِّنة اللغوي", "en": "BAYYINAH Language Shield"},
    "link": {"ar": "درع بَيِّنة للروابط", "en": "BAYYINAH Link Shield"},
    "provenance": {"ar": "بَيِّنة لمصدر المحتوى", "en": "BAYYINAH Provenance"},
}


@router.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "bayyinah-api", "time": datetime.now(UTC).isoformat()}


@router.get("/readiness")
def readiness(db: Session = Depends(get_db)) -> JSONResponse:
    s = get_settings()
    checks: dict[str, Any] = {}
    try:
        db.execute(text("SELECT 1"))
        checks["database"] = "ok"
    except Exception as exc:
        checks["database"] = f"error: {type(exc).__name__}"
    if s.redis_url and s.rate_limit_backend == "redis":  # Redis is only used for rate limits
        try:
            import redis

            redis.Redis.from_url(s.redis_url, socket_timeout=0.5, socket_connect_timeout=0.5).ping()
            checks["redis"] = "ok"
        except Exception as exc:
            checks["redis"] = f"error: {type(exc).__name__}"
    else:
        checks["redis"] = "not_configured"
    try:
        probe = f"health/probe-{uuid.uuid4().hex}"
        st = get_storage()
        st.put_bytes(probe, b"ok")
        st.delete(probe)
        checks["storage"] = "ok"
    except Exception as exc:
        checks["storage"] = f"error: {type(exc).__name__}"
    try:
        db.execute(text("SELECT max(heartbeat_at) FROM analysis_jobs"))
        checks["queue"] = "ok"
    except Exception:
        checks["queue"] = "error"
    ready = (
        checks["database"] == "ok"
        and checks["storage"] == "ok"
        and (checks["redis"] in ("ok", "not_configured") or s.env != "production")
    )
    return JSONResponse({"ready": ready, "checks": checks}, status_code=200 if ready else 503)


@router.get("/models/status")
def models_status() -> dict[str, Any]:
    """Public: what can actually run right now, with licences and limitations."""
    engines: dict[str, Any] = {}
    for spec in load_catalog().values():
        rep = check_availability(spec)
        rel, rel_src = runtime.reliability(spec.id) if spec.kind != "optional" else (0.0, "n/a")
        e = engines.setdefault(spec.engine, {"engine": spec.engine, "name": ENGINE_NAMES.get(spec.engine, {}), "models": []})
        e["models"].append({
            "id": spec.id, "name": spec.name, "task": spec.task, "kind": spec.kind, "version": spec.version,
            "license": spec.license, "source": spec.url, "availability": rep.availability.value, "reason": rep.reason,
            "supported_languages": list(spec.supported_languages), "known_limitations": list(spec.known_limitations),
            "reliability": rel, "reliability_source": rel_src, "upstream_reported": spec.upstream_reported,
        })  # fmt: skip
    for e in engines.values():
        av = [m["availability"] for m in e["models"] if m["kind"] != "optional"]
        e["status"] = (
            "available"
            if av and all(a == "available" for a in av)
            else ("degraded" if any(a == "available" for a in av) else "unavailable")
        )
    return {"inference_mode": runtime.inference_mode(), "device": runtime.device(), "engines": list(engines.values()),
            "checked_at": datetime.now(UTC).isoformat()}  # fmt: skip


@router.get("/research/summary")
def research_summary() -> dict[str, Any]:
    """Public: the latest research-lab results (aggregate metrics only - no content, no ids)."""
    import json

    from ...core.config import REPO_ROOT

    path = REPO_ROOT / "datasets" / "results" / "summary.json"
    if not path.exists():
        return {"available": False}
    return {"available": True, **json.loads(path.read_text(encoding="utf-8"))}


# ── privacy rights ──────────────────────────────────────────────────────────


@router.post("/privacy/export", status_code=201)
def privacy_export(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, Any]:
    rate_limit("contact_form", f"export:{p.id}")
    req = psvc.export_data(db, p.user)
    db.commit()
    return {"id": str(req.id), "status": req.status, "expires_at": req.export_expires_at.isoformat() if req.export_expires_at else None,
            "download": f"/api/v1/privacy/export/{req.id}/download"}  # fmt: skip


@router.get("/privacy/export/{req_id}/download")
def privacy_export_download(
    req_id: uuid.UUID, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> Response:
    req = db.execute(select(PrivacyRequest).where(PrivacyRequest.id == req_id, PrivacyRequest.user_id == p.id,
                                                  PrivacyRequest.request_type == "export")).scalar_one_or_none()  # fmt: skip
    if req is None or not req.export_storage_key or (req.export_expires_at and req.export_expires_at < datetime.now(UTC)):
        raise NotFound("export not found or expired")
    data = get_storage().read_bytes(req.export_storage_key)
    return Response(data, media_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="bayyinah-export-{str(req.id)[:8]}.json"'})  # fmt: skip


@router.get("/privacy/requests")
def privacy_requests(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, Any]:
    rows = db.execute(
        select(PrivacyRequest).where(PrivacyRequest.user_id == p.id).order_by(PrivacyRequest.created_at.desc())
    ).scalars()
    return {"items": [{"id": str(r.id), "type": r.request_type, "status": r.status, "created_at": r.created_at.isoformat(),
                       "completed_at": r.completed_at.isoformat() if r.completed_at else None} for r in rows]}  # fmt: skip


@router.post("/privacy/delete")
def privacy_delete(body: PrivacyDeleteIn, response: Response, p: Principal = Depends(current_principal),
                   db: Session = Depends(get_db)) -> dict[str, Any]:  # fmt: skip
    if body.scope == "analyses":
        req = PrivacyRequest(user_id=p.id, request_type="delete_all_analyses", status="processing")
        db.add(req)
        n = psvc.delete_all_analyses(db, p.user)
        req.status, req.completed_at, req.detail = "completed", datetime.now(UTC), {"analyses_deleted": n}
        audit(db, "privacy.delete_analyses", actor_id=p.id, meta={"count": n})
        db.commit()
        return {"status": "completed", "analyses_deleted": n}
    if not body.password or not verify_password(p.user.password_hash, body.password):
        security_event(db, "account_delete_reauth_failed", severity="warning", user_id=p.id)
        db.commit()
        raise Unauthorized("password confirmation is required to delete the account", code="reauth_required")
    rid = psvc.delete_account(db, p.user)
    db.commit()
    response.delete_cookie(SESSION_COOKIE, path="/")
    response.delete_cookie(CSRF_COOKIE, path="/")
    return {"status": "completed", "request_id": str(rid)}


# ── feedback & contact ──────────────────────────────────────────────────────


@router.post("/feedback", status_code=201)
def feedback(body: FeedbackIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, str]:
    if body.case_id is not None:
        owned = db.execute(select(AnalysisCase.id).where(AnalysisCase.id == body.case_id, AnalysisCase.owner_id == p.id)).first()
        if not owned:
            raise NotFound("analysis not found")
    fb = UserFeedback(user_id=p.id, case_id=body.case_id, feedback_type=body.feedback_type, comment=body.comment)
    db.add(fb)
    db.commit()
    return {"id": str(fb.id), "status": "received"}


@router.post("/contact", status_code=202)
def contact(body: ContactMessageIn, request: Request, db: Session = Depends(get_db)) -> dict[str, str]:
    rate_limit("contact_form", f"ip:{client_ip(request)}")
    if body.website:  # honeypot field filled -> bot; accept silently, store nothing
        return {"status": "received"}
    db.add(ContactMessage(name=body.name, email=body.email, topic=body.topic, message=body.message))
    db.commit()
    return {"status": "received"}


@router.get("/internal/sweep", include_in_schema=False)
def internal_sweep(request: Request) -> dict[str, Any]:
    """Scheduled maintenance for serverless hosts (Vercel Cron): retention deletion + counter cleanup.

    Answers 404 unless the caller presents the configured cron secret.
    """
    s = get_settings()
    presented = request.headers.get("authorization", "").encode()
    if not s.cron_secret or not hmac.compare_digest(presented, f"Bearer {s.cron_secret}".encode()):
        raise NotFound("not found")
    from bayyinah_worker.main import Worker

    from ...core.ratelimit import purge_expired_counters

    counts = Worker().sweep()
    return {"status": "ok", **counts, "rate_counters_purged": purge_expired_counters()}
