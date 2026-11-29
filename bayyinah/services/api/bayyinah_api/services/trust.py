"""BAYYINAH Trust Circle - independent verification of sensitive requests.

Pairing (before any incident): the owner creates an invite and hands the
one-time code to the person in person (or over a channel they already trust).
The person redeems it from their own BAYYINAH account. A verification request
can only target such a pre-registered, accepted contact - never a phone number
or address taken from the suspicious message.

Verification (during an incident), two complementary checks:
1. Confirm/deny: the contact is notified in their own app and answers
   "I sent this" / "I did not send this".
2. Challenge-response: a 6-digit one-time code is shown ONLY on the contact's
   registered device. The user asks the caller to read it out and enters what
   they hear. An impostor does not have the contact's device, so cannot know it.

Security: codes are never stored (derived via HMAC from a random salt and the
server secret; only an HMAC of the code is kept for comparison), expire after
15 minutes, are single-use, and allow at most 5 attempts. A confirmation is
reported as identity evidence only - never as proof that a transfer is safe.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from ..core.audit import audit, security_event
from ..core.config import get_settings
from ..core.errors import Conflict, Forbidden, NotFound, Unprocessable
from ..core.models import (
    AnalysisCase,
    AnalysisJob,
    TrustContact,
    User,
    VerificationRequest,
    VerificationResponse,
)
from ..core.queue import enqueue
from ..core.security import constant_time_equals, hmac_hex, new_code, normalize_code
from ..http.deps import Principal, rate_limit


def now() -> datetime:
    return datetime.now(UTC)


# ── contacts ─────────────────────────────────────────────────────────────────


def create_invite(db: Session, p: Principal, label: str) -> tuple[TrustContact, str]:
    active = db.execute(select(TrustContact).where(TrustContact.owner_id == p.id,
                                                   TrustContact.status.in_(("invited", "active")))).scalars().all()  # fmt: skip
    if len(active) >= 20:
        raise Conflict("a Trust Circle holds at most 20 contacts")
    code = new_code(10)
    c = TrustContact(owner_id=p.id, label=label, status="invited", invite_code_hash=hmac_hex(code, purpose="invite"),
                     invite_expires_at=now() + timedelta(hours=get_settings().invite_code_ttl_hours))  # fmt: skip
    db.add(c)
    db.flush()
    audit(db, "trust.invite_create", actor_id=p.id, target_type="trust_contact", target_id=c.id)
    return c, code


def redeem_invite(db: Session, p: Principal, code: str) -> TrustContact:
    rate_limit("invite_redeem", f"user:{p.id}")
    h = hmac_hex(normalize_code(code), purpose="invite")
    c = db.execute(select(TrustContact).where(TrustContact.invite_code_hash == h).with_for_update()).scalar_one_or_none()
    if c is None or c.status != "invited" or (c.invite_expires_at and c.invite_expires_at < now()):
        security_event(db, "invite_redeem_failed", user_id=p.id)
        db.commit()
        raise NotFound("invitation code is invalid or expired", code="invalid_invite")
    if c.owner_id == p.id:
        raise Unprocessable("you cannot add yourself to your own Trust Circle", code="self_invite")
    dup = db.execute(select(TrustContact).where(TrustContact.owner_id == c.owner_id, TrustContact.contact_user_id == p.id,
                                                TrustContact.status == "active")).scalar_one_or_none()  # fmt: skip
    if dup:
        raise Conflict("you are already in this person's Trust Circle")
    c.contact_user_id = p.id
    c.status = "active"
    c.accepted_at = now()
    c.invite_code_hash = None  # single use
    audit(db, "trust.invite_accept", actor_id=p.id, target_type="trust_contact", target_id=c.id)
    return c


def revoke_contact(db: Session, p: Principal, contact_id: uuid.UUID) -> None:
    c = db.execute(select(TrustContact).where(TrustContact.id == contact_id,
                                              or_(TrustContact.owner_id == p.id, TrustContact.contact_user_id == p.id))
                   .with_for_update()).scalar_one_or_none()  # fmt: skip
    if c is None:
        raise NotFound("contact not found")
    c.status = "revoked"
    c.revoked_at = now()
    c.invite_code_hash = None
    audit(db, "trust.contact_revoke", actor_id=p.id, target_type="trust_contact", target_id=c.id)


def contact_view(db: Session, c: TrustContact, viewer: uuid.UUID) -> dict[str, Any]:
    other_id = c.contact_user_id if viewer == c.owner_id else c.owner_id
    other_name = None
    if other_id:
        u = db.get(User, other_id)
        other_name = u.profile.display_name if u else None
    return {"id": str(c.id), "label": c.label if viewer == c.owner_id else None, "status": c.status,
            "role": "owner" if viewer == c.owner_id else "trusted_contact", "person_display_name": other_name,
            "invite_expires_at": c.invite_expires_at.isoformat() if c.invite_expires_at and c.status == "invited" else None,
            "accepted_at": c.accepted_at.isoformat() if c.accepted_at else None, "created_at": c.created_at.isoformat()}  # fmt: skip


def list_contacts(db: Session, p: Principal) -> dict[str, Any]:
    mine = db.execute(select(TrustContact).where(TrustContact.owner_id == p.id, TrustContact.status != "revoked")
                      .order_by(TrustContact.created_at)).scalars().all()  # fmt: skip
    for c in mine:
        if c.status == "invited" and c.invite_expires_at and c.invite_expires_at < now():
            c.status = "expired"
            c.invite_code_hash = None
    trusted_by = db.execute(select(TrustContact).where(TrustContact.contact_user_id == p.id,
                                                       TrustContact.status == "active")).scalars().all()  # fmt: skip
    return {"contacts": [contact_view(db, c, p.id) for c in mine],
            "trusted_by": [contact_view(db, c, p.id) for c in trusted_by]}  # fmt: skip


# ── verification requests ────────────────────────────────────────────────────


def _derive_code(req: VerificationRequest) -> str:
    key = get_settings().secret_key.encode()
    digest = hmac.new(key, f"challenge|{req.id}|{req.challenge_salt}".encode(), hashlib.sha256).digest()
    return f"{int.from_bytes(digest[:8], 'big') % 1_000_000:06d}"


def _expire(req: VerificationRequest) -> None:
    if req.status == "pending" and req.expires_at < now():
        req.status = "expired"
        req.resolved_at = now()


def create_request(
    db: Session, p: Principal, contact_id: uuid.UUID, summary: str, case_id: uuid.UUID | None
) -> VerificationRequest:
    rate_limit("verification", f"user:{p.id}")
    c = db.execute(select(TrustContact).where(TrustContact.id == contact_id, TrustContact.owner_id == p.id)).scalar_one_or_none()
    if c is None:
        raise NotFound("contact not found")
    if c.status != "active" or c.contact_user_id is None:
        raise Unprocessable("this contact has not accepted the invitation yet", code="contact_not_active")
    if case_id is not None:
        owned = db.execute(select(AnalysisCase.id).where(AnalysisCase.id == case_id, AnalysisCase.owner_id == p.id)).first()
        if not owned:
            raise NotFound("analysis not found")
    s = get_settings()
    req = VerificationRequest(id=uuid.uuid4(), requester_id=p.id, contact_id=c.id, case_id=case_id, summary=summary,
                              channel="in_app", challenge_salt=secrets.token_hex(16), challenge_hash="pending",
                              max_attempts=s.verification_max_attempts,
                              expires_at=now() + timedelta(minutes=s.verification_ttl_minutes))  # fmt: skip
    req.challenge_hash = hmac_hex(_derive_code(req), purpose=f"challenge:{req.id}")
    db.add(req)
    db.flush()
    audit(db, "trust.request_create", actor_id=p.id, target_type="verification_request", target_id=req.id)
    return req


def _load_for_contact(db: Session, p: Principal, request_id: uuid.UUID) -> tuple[VerificationRequest, TrustContact]:
    row = db.execute(select(VerificationRequest, TrustContact).join(TrustContact, TrustContact.id == VerificationRequest.contact_id)
                     .where(VerificationRequest.id == request_id, TrustContact.contact_user_id == p.id)
                     .with_for_update(of=VerificationRequest)).first()  # fmt: skip
    if row is None:
        raise NotFound("request not found")
    return row[0], row[1]


def _load_for_requester(db: Session, p: Principal, request_id: uuid.UUID) -> VerificationRequest:
    req = db.execute(select(VerificationRequest).where(VerificationRequest.id == request_id,
                                                       VerificationRequest.requester_id == p.id)
                     .with_for_update()).scalar_one_or_none()  # fmt: skip
    if req is None:
        raise NotFound("request not found")
    return req


def _refresh_case(db: Session, req: VerificationRequest) -> None:
    if req.case_id is None:
        return
    case = db.get(AnalysisCase, req.case_id)
    if case and case.status == "completed":
        pending = db.execute(select(AnalysisJob.id).where(AnalysisJob.case_id == case.id, AnalysisJob.job_type == "fuse_case",
                                                          AnalysisJob.status == "queued")).first()  # fmt: skip
        if not pending:
            enqueue(db, case=case, job_type="fuse_case", priority=1)


def respond(db: Session, p: Principal, request_id: uuid.UUID, response: str) -> VerificationRequest:
    req, contact = _load_for_contact(db, p, request_id)
    _expire(req)
    if contact.status != "active":
        raise Forbidden("you are no longer in this Trust Circle")
    if req.status != "pending":
        raise Conflict(f"request is already {req.status}", code="request_closed")
    db.add(VerificationResponse(request_id=req.id, responder_user_id=p.id, response=response, channel="in_app"))
    req.status = "confirmed" if response == "confirm" else "denied"
    req.resolved_at = now()
    audit(db, f"trust.request_{req.status}", actor_id=p.id, target_type="verification_request", target_id=req.id)
    _refresh_case(db, req)
    return req


def check_challenge(db: Session, p: Principal, request_id: uuid.UUID, code: str) -> dict[str, Any]:
    rate_limit("challenge", f"user:{p.id}")
    req = _load_for_requester(db, p, request_id)
    _expire(req)
    if req.status not in ("pending", "confirmed"):
        raise Conflict(f"request is {req.status}", code="request_closed")
    if req.challenge_used:
        raise Conflict("the code was already used", code="challenge_used")
    req.attempts += 1
    ok = constant_time_equals(hmac_hex(normalize_code(code), purpose=f"challenge:{req.id}"), req.challenge_hash)
    if ok:
        req.challenge_used = True
        req.status = "challenge_passed"
        req.resolved_at = now()
    elif req.attempts >= req.max_attempts:
        req.status = "challenge_failed"
        req.resolved_at = now()
        security_event(db, "challenge_locked", severity="warning", user_id=p.id, detail={"request": str(req.id)})
    audit(db, "trust.challenge_check", actor_id=p.id, target_type="verification_request", target_id=req.id,
          meta={"matched": ok})  # fmt: skip
    if req.status in ("challenge_passed", "challenge_failed"):
        _refresh_case(db, req)
    return {"matched": ok, "status": req.status, "attempts_left": max(0, req.max_attempts - req.attempts)}


def mark_failed_challenge(db: Session, p: Principal, request_id: uuid.UUID) -> VerificationRequest:
    """The user reports the caller could not provide any code at all."""
    req = _load_for_requester(db, p, request_id)
    _expire(req)
    if req.status != "pending":
        raise Conflict(f"request is {req.status}", code="request_closed")
    req.status = "challenge_failed"
    req.resolved_at = now()
    audit(db, "trust.challenge_reported_failed", actor_id=p.id, target_type="verification_request", target_id=req.id)
    _refresh_case(db, req)
    return req


def cancel_request(db: Session, p: Principal, request_id: uuid.UUID) -> VerificationRequest:
    req = _load_for_requester(db, p, request_id)
    _expire(req)
    if req.status == "pending":
        req.status = "cancelled"
        req.resolved_at = now()
    return req


def request_view(db: Session, req: VerificationRequest, viewer: uuid.UUID, contact: TrustContact | None = None) -> dict[str, Any]:
    _expire(req)
    contact = contact or db.get(TrustContact, req.contact_id)
    incoming = contact is not None and contact.contact_user_id == viewer
    requester = db.get(User, req.requester_id)
    view = {
        "id": str(req.id), "direction": "incoming" if incoming else "outgoing", "status": req.status,
        "summary": req.summary, "case_id": str(req.case_id) if req.case_id and not incoming else None,
        "contact_label": contact.label if contact and not incoming else None,
        "requester_display_name": requester.profile.display_name if requester and incoming else None,
        "expires_at": req.expires_at.isoformat(), "created_at": req.created_at.isoformat(),
        "resolved_at": req.resolved_at.isoformat() if req.resolved_at else None,
        "attempts_left": max(0, req.max_attempts - req.attempts),
        "note": {"ar": "تأكيد الشخص الموثوق دليل على الهوية فقط، ولا يضمن أن العملية المالية آمنة.",
                 "en": "A confirmation from your contact is identity evidence only; it does not guarantee a transaction is safe."},
    }  # fmt: skip
    # The one-time code is shown ONLY on the trusted contact's own device, only while usable.
    if incoming and req.status in ("pending", "confirmed") and not req.challenge_used and req.expires_at > now():
        view["challenge_code"] = _derive_code(req)
    return view


def list_requests(db: Session, p: Principal) -> dict[str, Any]:
    out_rows = db.execute(select(VerificationRequest).where(VerificationRequest.requester_id == p.id)
                          .order_by(VerificationRequest.created_at.desc()).limit(50)).scalars().all()  # fmt: skip
    in_rows = db.execute(select(VerificationRequest, TrustContact).join(TrustContact, TrustContact.id == VerificationRequest.contact_id)
                         .where(TrustContact.contact_user_id == p.id).order_by(VerificationRequest.created_at.desc())
                         .limit(50)).all()  # fmt: skip
    return {"outgoing": [request_view(db, r, p.id) for r in out_rows],
            "incoming": [request_view(db, r, p.id, c) for r, c in in_rows]}  # fmt: skip


def identity_status_for_case(db: Session, case_id: uuid.UUID) -> str:
    rows = db.execute(select(VerificationRequest).where(VerificationRequest.case_id == case_id)
                      .order_by(VerificationRequest.created_at.desc())).scalars().all()  # fmt: skip
    for r in rows:
        _expire(r)
    order = ("denied", "challenge_failed", "challenge_passed", "confirmed", "pending", "expired")
    statuses = {r.status for r in rows}
    for st in order:
        if st in statuses:
            return st
    return "not_requested"
