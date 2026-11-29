"""Data-subject rights: export and deletion (PDPL-oriented, pending legal review)."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.audit import audit
from ..core.config import get_settings
from ..core.models import (
    AnalysisCase,
    ConsentRecord,
    MediaFile,
    PrivacyRequest,
    TrustContact,
    User,
    UserFeedback,
    VerificationRequest,
)
from ..core.models import (
    Session as DbSession,
)
from ..core.storage import get_storage
from .analyses import delete_case_data, results_for_case
from .results import full_result


def export_data(db: Session, user: User) -> PrivacyRequest:
    req = PrivacyRequest(user_id=user.id, request_type="export", status="processing")
    db.add(req)
    db.flush()
    cases = db.execute(select(AnalysisCase).where(AnalysisCase.owner_id == user.id)).scalars().all()
    analyses: list[dict[str, Any]] = []
    for c in cases:
        media = db.execute(select(MediaFile).where(MediaFile.case_id == c.id)).scalars().all()
        analyses.append({
            "id": str(c.id), "kind": c.kind, "title": c.title, "status": c.status, "risk_level": c.risk_level,
            "created_at": c.created_at.isoformat(), "fusion": c.summary,
            "inputs": [{"kind": m.kind, "format": m.detected_format, "sha256": m.sha256, "size_bytes": m.size_bytes,
                        "original_filename": m.original_filename} for m in media],
            "results": [{"engine": r.engine, "result": full_result(c, r)} for r in results_for_case(db, c)],
        })  # fmt: skip
    prof = user.profile
    payload = {
        "export_version": "1.0",
        "generated_at": datetime.now(UTC).isoformat(),
        "account": {"id": str(user.id), "email": user.email, "created_at": user.created_at.isoformat(),
                    "display_name": prof.display_name, "locale": prof.locale, "is_minor": prof.is_minor},
        "consents": [{"type": c.consent_type, "version": c.version, "granted": c.granted, "at": c.created_at.isoformat(),
                      "revoked_at": c.revoked_at.isoformat() if c.revoked_at else None}
                     for c in db.execute(select(ConsentRecord).where(ConsentRecord.user_id == user.id)).scalars()],
        "analyses": analyses,
        "trust_contacts": [{"id": str(t.id), "label": t.label, "status": t.status, "created_at": t.created_at.isoformat()}
                           for t in db.execute(select(TrustContact).where(TrustContact.owner_id == user.id)).scalars()],
        "verification_requests": [{"id": str(v.id), "summary": v.summary, "status": v.status, "created_at": v.created_at.isoformat()}
                                  for v in db.execute(select(VerificationRequest).where(VerificationRequest.requester_id == user.id)).scalars()],
        "feedback": [{"type": f.feedback_type, "comment": f.comment, "at": f.created_at.isoformat()}
                     for f in db.execute(select(UserFeedback).where(UserFeedback.user_id == user.id)).scalars()],
        "note": "Original media files are not included: they are deleted automatically after processing per the retention policy.",
    }  # fmt: skip
    key = f"exports/{user.id}/{req.id}.json"
    get_storage().put_bytes(key, json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8"))
    req.export_storage_key = key
    req.export_expires_at = datetime.now(UTC) + timedelta(hours=get_settings().export_link_ttl_hours)
    req.status = "completed"
    req.completed_at = datetime.now(UTC)
    audit(db, "privacy.export", actor_id=user.id, target_type="privacy_request", target_id=req.id)
    return req


def delete_all_analyses(db: Session, user: User) -> int:
    cases = db.execute(select(AnalysisCase).where(AnalysisCase.owner_id == user.id)).scalars().all()
    for c in cases:
        delete_case_data(db, c)
    return len(cases)


def delete_account(db: Session, user: User) -> uuid.UUID:
    uid = user.id
    req = PrivacyRequest(user_id=uid, request_type="delete_account", status="processing")
    db.add(req)
    db.flush()
    n = delete_all_analyses(db, user)
    storage = get_storage()
    storage.delete_prefix(f"exports/{uid}")
    storage.delete_prefix(f"media/{uid}")
    storage.delete_prefix(f"results/{uid}")
    for s in db.execute(select(DbSession).where(DbSession.user_id == uid)).scalars():
        db.delete(s)
    db.delete(user)  # cascades: profile, roles, consents, contacts, requests, feedback
    req.status = "completed"
    req.completed_at = datetime.now(UTC)
    req.detail = {"analyses_deleted": n}
    audit(db, "privacy.account_deleted", actor_id=uid, target_type="user", target_id=uid, meta={"analyses_deleted": n})
    return req.id
