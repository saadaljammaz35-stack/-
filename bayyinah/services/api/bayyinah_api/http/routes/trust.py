"""Trust Circle endpoints."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, Header, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ...core.db import get_db
from ...services import trust as svc
from ..deps import Principal, current_principal
from ..idempotency import run_idempotent
from ..schemas import (
    ChallengeCheckIn,
    ContactCreateIn,
    InviteRedeemIn,
    VerificationCreateIn,
    VerificationRespondIn,
)

router = APIRouter(prefix="/trust", tags=["trust-circle"])


class _Out(BaseModel):
    data: dict[str, Any]


@router.get("/contacts")
def contacts(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, Any]:
    out = svc.list_contacts(db, p)
    db.commit()
    return out


@router.post("/contacts", status_code=201)
def create_contact(
    body: ContactCreateIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    c, code = svc.create_invite(db, p, body.label)
    db.commit()
    return {**svc.contact_view(db, c, p.id), "invite_code": code,
            "instructions": {"ar": "سلّم هذا الرمز للشخص بنفسك أو عبر قناة تثق بها مسبقًا. صالح لمرة واحدة.",
                             "en": "Hand this code to the person yourself or over a channel you already trust. Single use."}}  # fmt: skip


@router.post("/contacts/redeem")
def redeem(body: InviteRedeemIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, Any]:
    c = svc.redeem_invite(db, p, body.code)
    db.commit()
    return svc.contact_view(db, c, p.id)


@router.delete("/contacts/{contact_id}", status_code=204)
def revoke(contact_id: uuid.UUID, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> Response:
    svc.revoke_contact(db, p, contact_id)
    db.commit()
    return Response(status_code=204)


@router.get("/requests")
def requests(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, Any]:
    out = svc.list_requests(db, p)
    db.commit()
    return out


@router.post("/requests", status_code=201)
def create_request(body: VerificationCreateIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db),
                   idempotency_key: str | None = Header(default=None, alias="Idempotency-Key")) -> JSONResponse:  # fmt: skip
    def _do() -> _Out:
        req = svc.create_request(db, p, body.contact_id, body.summary, body.case_id)
        return _Out(data=svc.request_view(db, req, p.id))

    data, code = run_idempotent(db, p, idempotency_key, "POST /trust/requests", body.model_dump(mode="json"), _do, 201)
    db.commit()
    return JSONResponse(data["data"], status_code=code)


@router.post("/requests/{request_id}/respond")
def respond(request_id: uuid.UUID, body: VerificationRespondIn, p: Principal = Depends(current_principal),
            db: Session = Depends(get_db)) -> dict[str, Any]:  # fmt: skip
    req = svc.respond(db, p, request_id, body.response)
    db.commit()
    return svc.request_view(db, req, p.id)


@router.post("/requests/{request_id}/challenge")
def challenge(request_id: uuid.UUID, body: ChallengeCheckIn, p: Principal = Depends(current_principal),
              db: Session = Depends(get_db)) -> dict[str, Any]:  # fmt: skip
    out = svc.check_challenge(db, p, request_id, body.code)
    db.commit()
    return out


@router.post("/requests/{request_id}/no-code")
def no_code(request_id: uuid.UUID, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, Any]:
    req = svc.mark_failed_challenge(db, p, request_id)
    db.commit()
    return svc.request_view(db, req, p.id)


@router.post("/requests/{request_id}/cancel")
def cancel(request_id: uuid.UUID, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, Any]:
    req = svc.cancel_request(db, p, request_id)
    db.commit()
    return svc.request_view(db, req, p.id)
