"""Admin plane. Roles: admin (all), researcher (models/research), privacy_officer (privacy requests).

Administrators see operational metadata only: counts, statuses, timings,
model availability, audit records. No endpoint here returns user content
(media, texts, transcripts, links) - results in the database are redacted and
the decryption path for sidecars exists only on owner-scoped endpoints.
"""

from __future__ import annotations

import os
import shutil
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from bayyinah_inference import runtime
from bayyinah_inference.catalog import Availability, check_availability, load_catalog

from ...core.audit import audit
from ...core.config import get_settings
from ...core.db import get_db
from ...core.errors import Conflict, NotFound
from ...core.models import (
    AnalysisCase,
    AnalysisJob,
    AuditLog,
    ContactMessage,
    EvaluationMetric,
    EvaluationRun,
    InferenceRun,
    ModelRegistryEntry,
    ModelVersion,
    PrivacyRequest,
    Role,
    SecurityEvent,
    User,
    UserFeedback,
    UserRole,
)
from ...core.models import (
    Session as DbSession,
)
from ..deps import Principal, require_roles, roles_of
from ..schemas import RoleChangeIn, StatusChangeIn

router = APIRouter(prefix="/admin", tags=["admin"])
ADMIN = require_roles("admin")
RESEARCH = require_roles("admin", "researcher")
PRIVACY = require_roles("admin", "privacy_officer")


def _counts(db: Session, col: Any, where: Any = None) -> dict[str, int]:
    q = select(col, func.count()).group_by(col)
    if where is not None:
        q = q.where(where)
    return {str(k): int(v) for k, v in db.execute(q).all() if k is not None}


@router.get("/overview")
def overview(_: Principal = Depends(RESEARCH), db: Session = Depends(get_db)) -> dict[str, Any]:
    now = datetime.now(UTC)
    day, week = now - timedelta(days=1), now - timedelta(days=7)
    jobs_done = db.execute(select(func.count()).select_from(AnalysisJob).where(AnalysisJob.status == "succeeded")).scalar_one()
    jobs_failed = db.execute(select(func.count()).select_from(AnalysisJob).where(AnalysisJob.status == "failed")).scalar_one()
    durations = (
        db.execute(
            select(func.extract("epoch", AnalysisJob.finished_at - AnalysisJob.started_at)).where(
                AnalysisJob.status == "succeeded", AnalysisJob.job_type == "analyze_media", AnalysisJob.finished_at >= week
            )
        )
        .scalars()
        .all()
    )
    durations = sorted(float(d) for d in durations if d is not None)

    def pct(p: float) -> float | None:
        if not durations:
            return None
        return round(durations[min(len(durations) - 1, int(p * len(durations)))], 2)

    last_hb = db.execute(select(func.max(AnalysisJob.heartbeat_at))).scalar_one()
    queued = db.execute(select(func.count()).select_from(AnalysisJob).where(AnalysisJob.status == "queued")).scalar_one()
    running = db.execute(select(func.count()).select_from(AnalysisJob).where(AnalysisJob.status == "running")).scalar_one()
    total_jobs = jobs_done + jobs_failed
    storage_root = get_settings().storage_local_root
    disk = shutil.disk_usage(storage_root if storage_root.exists() else "/")
    try:
        import psutil

        res = {"cpu_percent": psutil.cpu_percent(interval=0.2), "memory_percent": psutil.virtual_memory().percent,
               "process_rss_mb": round(psutil.Process(os.getpid()).memory_info().rss / 1e6, 1)}  # fmt: skip
    except Exception:
        res = {}
    res["disk_free_gb"] = round(disk.free / 1e9, 2)
    models = [
        {"id": s.id, "availability": check_availability(s).availability.value}
        for s in load_catalog().values()
        if s.kind != "optional"
    ]
    return {
        "generated_at": now.isoformat(),
        "users": {
            "total": db.execute(select(func.count()).select_from(User)).scalar_one(),
            "active": db.execute(select(func.count()).select_from(User).where(User.status == "active")).scalar_one(),
            "new_7d": db.execute(select(func.count()).select_from(User).where(User.created_at >= week)).scalar_one(),
        },
        "analyses": {
            "total": db.execute(select(func.count()).select_from(AnalysisCase).where(AnalysisCase.is_demo.is_(False))).scalar_one(),
            "demo": db.execute(select(func.count()).select_from(AnalysisCase).where(AnalysisCase.is_demo.is_(True))).scalar_one(),
            "last_24h": db.execute(select(func.count()).select_from(AnalysisCase).where(AnalysisCase.created_at >= day)).scalar_one(),
            "by_kind": _counts(db, AnalysisCase.kind),
            "by_status": _counts(db, AnalysisCase.status),
            "by_risk_level": _counts(db, AnalysisCase.risk_level),
        },
        "jobs": {
            "succeeded": jobs_done, "failed": jobs_failed, "queued": queued, "running": running,
            "error_rate": round(jobs_failed / total_jobs, 4) if total_jobs else None,
            "errors_by_code": _counts(db, AnalysisJob.error_code, AnalysisJob.status == "failed"),
            "processing_seconds_7d": {"n": len(durations), "p50": pct(0.5), "p95": pct(0.95)},
            "last_worker_heartbeat": last_hb.isoformat() if last_hb else None,
        },
        "models": models,
        "resources": res,
    }  # fmt: skip


@router.get("/users")
def users(_: Principal = Depends(ADMIN), db: Session = Depends(get_db), limit: int = Query(50, ge=1, le=200),
          offset: int = Query(0, ge=0)) -> dict[str, Any]:  # fmt: skip
    rows = db.execute(select(User).order_by(User.created_at.desc()).limit(limit).offset(offset)).scalars().all()
    items = []
    for u in rows:
        n = db.execute(select(func.count()).select_from(AnalysisCase).where(AnalysisCase.owner_id == u.id)).scalar_one()
        items.append({"id": str(u.id), "email": u.email, "display_name": u.profile.display_name if u.profile else None,
                      "status": u.status, "roles": sorted(roles_of(db, u.id)), "mfa_enabled": u.mfa_enabled,
                      "analyses": n, "created_at": u.created_at.isoformat(),
                      "last_login_at": u.last_login_at.isoformat() if u.last_login_at else None})  # fmt: skip
    return {"items": items, "total": db.execute(select(func.count()).select_from(User)).scalar_one()}


@router.post("/users/{user_id}/roles")
def change_role(
    user_id: uuid.UUID, body: RoleChangeIn, p: Principal = Depends(ADMIN), db: Session = Depends(get_db)
) -> dict[str, Any]:
    u = db.get(User, user_id)
    if u is None:
        raise NotFound("user not found")
    if u.id == p.id and body.role == "admin" and body.action == "revoke":
        raise Conflict("administrators cannot remove their own admin role")
    role = db.execute(select(Role).where(Role.name == body.role)).scalar_one()
    link = db.get(UserRole, (u.id, role.id))
    if body.action == "grant" and link is None:
        db.add(UserRole(user_id=u.id, role_id=role.id, granted_by=p.id))
    elif body.action == "revoke" and link is not None:
        db.delete(link)
    audit(db, f"admin.role_{body.action}", actor_id=p.id, actor_role="admin", target_type="user", target_id=u.id,
          meta={"role": body.role})  # fmt: skip
    db.commit()
    return {"id": str(u.id), "roles": sorted(roles_of(db, u.id))}


@router.post("/users/{user_id}/status")
def change_status(
    user_id: uuid.UUID, body: dict[str, str], p: Principal = Depends(ADMIN), db: Session = Depends(get_db)
) -> dict[str, str]:
    status = body.get("status")
    if status not in ("active", "disabled"):
        raise Conflict("status must be active or disabled")
    u = db.get(User, user_id)
    if u is None:
        raise NotFound("user not found")
    if u.id == p.id:
        raise Conflict("administrators cannot disable themselves")
    u.status = status
    if status == "disabled":
        now = datetime.now(UTC)
        for s in db.execute(select(DbSession).where(DbSession.user_id == u.id, DbSession.revoked_at.is_(None))).scalars():
            s.revoked_at = now
    audit(db, "admin.user_status", actor_id=p.id, actor_role="admin", target_type="user", target_id=u.id, meta={"status": status})
    db.commit()
    return {"id": str(u.id), "status": u.status}


def sync_registry(db: Session, deep: bool = False) -> None:
    for spec in load_catalog().values():
        rep = check_availability(spec, deep=deep)
        entry = db.get(ModelRegistryEntry, spec.id)
        if entry is None:
            entry = ModelRegistryEntry(id=spec.id, name=spec.name, task=spec.task, engine=spec.engine, kind=spec.kind,
                                       license=spec.license, source_url=spec.url, spec=spec.public_dict())  # fmt: skip
            db.add(entry)
        else:
            entry.spec = spec.public_dict()
        db.flush()
        mv = db.execute(
            select(ModelVersion).where(ModelVersion.model_id == spec.id, ModelVersion.version == spec.version)
        ).scalar_one_or_none()
        rel = runtime.reliability(spec.id)[0] if spec.kind != "optional" else 0.0
        if mv is None:
            mv = ModelVersion(model_id=spec.id, version=spec.version, revision=spec.revision)
            db.add(mv)
        mv.availability = rep.availability.value
        mv.unavailable_reason = rep.reason
        mv.checksum_sha256 = rep.checksum
        mv.reliability = rel
        mv.calibrated = runtime.calibrate(spec.id, 0.5)[1] if spec.kind != "optional" else False
        mv.checked_at = datetime.now(UTC)


@router.get("/models")
def models(_: Principal = Depends(RESEARCH), db: Session = Depends(get_db)) -> dict[str, Any]:
    out = []
    week = datetime.now(UTC) - timedelta(days=7)
    for spec in load_catalog().values():
        rep = check_availability(spec)
        lat = (
            db.execute(select(InferenceRun.latency_ms).where(InferenceRun.model_id == spec.id, InferenceRun.created_at >= week))
            .scalars()
            .all()
        )
        lat = sorted(lat)
        mv = (
            db.execute(select(ModelVersion).where(ModelVersion.model_id == spec.id).order_by(ModelVersion.created_at.desc()))
            .scalars()
            .first()
        )
        out.append({**spec.public_dict(), "availability": rep.availability.value, "reason": rep.reason,
                    "checksum": mv.checksum_sha256 if mv else None, "last_checked": mv.checked_at.isoformat() if mv and mv.checked_at else None,
                    "is_active": mv.is_active if mv else True,
                    "latency_ms_7d": {"n": len(lat), "p50": round(lat[len(lat) // 2], 1) if lat else None,
                                      "p95": round(lat[min(len(lat) - 1, int(0.95 * len(lat)))], 1) if lat else None},
                    "reliability_used": runtime.reliability(spec.id) if spec.kind != "optional" else None})  # fmt: skip
    return {"items": out}


@router.post("/models/sync")
def models_sync(p: Principal = Depends(ADMIN), db: Session = Depends(get_db)) -> dict[str, Any]:
    sync_registry(db, deep=True)
    audit(db, "admin.models_sync", actor_id=p.id, actor_role="admin")
    db.commit()
    av = sum(1 for s in load_catalog().values() if check_availability(s).availability == Availability.AVAILABLE)
    return {"status": "synced", "available": av}


@router.get("/privacy-requests")
def privacy_requests(_: Principal = Depends(PRIVACY), db: Session = Depends(get_db)) -> dict[str, Any]:
    rows = db.execute(select(PrivacyRequest).order_by(PrivacyRequest.created_at.desc()).limit(200)).scalars()
    return {"items": [{"id": str(r.id), "user_id": str(r.user_id), "type": r.request_type, "status": r.status,
                       "created_at": r.created_at.isoformat(), "completed_at": r.completed_at.isoformat() if r.completed_at else None,
                       "detail": r.detail} for r in rows]}  # fmt: skip


@router.get("/feedback")
def list_feedback(_: Principal = Depends(ADMIN), db: Session = Depends(get_db)) -> dict[str, Any]:
    rows = db.execute(select(UserFeedback).order_by(UserFeedback.created_at.desc()).limit(200)).scalars()
    return {"items": [{"id": str(f.id), "type": f.feedback_type, "comment": f.comment, "status": f.status,
                       "case_id": str(f.case_id) if f.case_id else None, "created_at": f.created_at.isoformat()} for f in rows]}  # fmt: skip


@router.patch("/feedback/{fb_id}")
def update_feedback(
    fb_id: uuid.UUID, body: StatusChangeIn, p: Principal = Depends(ADMIN), db: Session = Depends(get_db)
) -> dict[str, str]:
    fb = db.get(UserFeedback, fb_id)
    if fb is None:
        raise NotFound("feedback not found")
    fb.status = body.status
    audit(db, "admin.feedback_status", actor_id=p.id, actor_role="admin", target_type="feedback", target_id=fb.id)
    db.commit()
    return {"id": str(fb.id), "status": fb.status}


@router.get("/contact-messages")
def contact_messages(_: Principal = Depends(ADMIN), db: Session = Depends(get_db)) -> dict[str, Any]:
    rows = db.execute(select(ContactMessage).order_by(ContactMessage.created_at.desc()).limit(200)).scalars()
    return {"items": [{"id": str(m.id), "name": m.name, "email": m.email, "topic": m.topic, "message": m.message,
                       "status": m.status, "created_at": m.created_at.isoformat()} for m in rows]}  # fmt: skip


@router.patch("/contact-messages/{msg_id}")
def update_contact(
    msg_id: uuid.UUID, body: StatusChangeIn, p: Principal = Depends(ADMIN), db: Session = Depends(get_db)
) -> dict[str, str]:
    m = db.get(ContactMessage, msg_id)
    if m is None:
        raise NotFound("message not found")
    m.status = body.status
    audit(db, "admin.contact_status", actor_id=p.id, actor_role="admin", target_type="contact_message", target_id=m.id)
    db.commit()
    return {"id": str(m.id), "status": m.status}


@router.get("/audit-logs")
def audit_logs(_: Principal = Depends(ADMIN), db: Session = Depends(get_db), limit: int = Query(100, ge=1, le=500),
               offset: int = Query(0, ge=0)) -> dict[str, Any]:  # fmt: skip
    rows = db.execute(select(AuditLog).order_by(AuditLog.created_at.desc()).limit(limit).offset(offset)).scalars()
    return {"items": [{"id": str(a.id), "at": a.created_at.isoformat(), "actor": str(a.actor_user_id) if a.actor_user_id else None,
                       "role": a.actor_role, "action": a.action, "target_type": a.target_type, "target_id": a.target_id,
                       "request_id": a.request_id, "ip_prefix": a.ip_prefix, "meta": a.meta} for a in rows]}  # fmt: skip


@router.get("/security-events")
def security_events(
    _: Principal = Depends(ADMIN), db: Session = Depends(get_db), limit: int = Query(100, ge=1, le=500)
) -> dict[str, Any]:
    rows = db.execute(select(SecurityEvent).order_by(SecurityEvent.created_at.desc()).limit(limit)).scalars()
    day = datetime.now(UTC) - timedelta(days=1)
    return {"by_type_24h": _counts(db, SecurityEvent.event_type, SecurityEvent.created_at >= day),
            "items": [{"id": str(e.id), "at": e.created_at.isoformat(), "type": e.event_type, "severity": e.severity,
                       "user_id": str(e.user_id) if e.user_id else None, "ip_prefix": e.ip_prefix, "detail": e.detail} for e in rows]}  # fmt: skip


@router.get("/research")
def research(_: Principal = Depends(RESEARCH), db: Session = Depends(get_db)) -> dict[str, Any]:
    runs = db.execute(select(EvaluationRun).order_by(EvaluationRun.created_at.desc()).limit(20)).scalars().all()
    out = []
    for r in runs:
        ms = db.execute(select(EvaluationMetric).where(EvaluationMetric.run_id == r.id)).scalars().all()
        out.append({"id": str(r.id), "run_key": r.run_key, "status": r.status, "seed": r.seed, "git_commit": r.git_commit,
                    "created_at": r.created_at.isoformat(), "config": r.config,
                    "metrics": [{"system": m.system, "subset": m.subset, "metric": m.metric, "value": m.value,
                                 "ci_low": m.ci_low, "ci_high": m.ci_high, "n": m.n} for m in ms]})  # fmt: skip
    return {"runs": out}
