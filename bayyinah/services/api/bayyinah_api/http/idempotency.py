"""Idempotency-Key support for POST endpoints that create things.

Same key + same body within 24h -> the stored response is replayed.
Same key + different body -> 409 (the client has a bug, refuse to guess).
"""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.errors import Conflict, Unprocessable
from ..core.models import IdempotencyRecord
from ..core.security import sha256_hex
from .deps import Principal


def run_idempotent(
    db: Session,
    principal: Principal,
    key: str | None,
    scope: str,
    body: Any,
    fn: Callable[[], BaseModel],
    status_code: int = 200,
) -> tuple[dict[str, Any], int]:
    if key is None:
        return fn().model_dump(mode="json"), status_code
    if not (8 <= len(key) <= 80) or not key.replace("-", "").replace("_", "").isalnum():
        raise Unprocessable("Idempotency-Key must be 8-80 characters of letters, digits, '-' or '_'")
    body_hash = sha256_hex(json.dumps(body, sort_keys=True, default=str))
    existing = db.execute(
        select(IdempotencyRecord).where(
            IdempotencyRecord.user_id == principal.id, IdempotencyRecord.key == key, IdempotencyRecord.scope == scope
        )
    ).scalar_one_or_none()
    now = datetime.now(UTC)
    if existing and existing.expires_at > now:
        if existing.request_hash != body_hash:
            raise Conflict("Idempotency-Key reused with a different request", code="idempotency_conflict")
        return existing.response_body, existing.status_code
    if existing:
        db.delete(existing)
        db.flush()
    result = fn().model_dump(mode="json")
    db.add(IdempotencyRecord(user_id=principal.id, key=key, scope=scope, request_hash=body_hash, status_code=status_code,
                             response_body=result, expires_at=now + timedelta(hours=24)))  # fmt: skip
    return result, status_code
