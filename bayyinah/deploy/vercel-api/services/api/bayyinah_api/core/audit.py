"""Audit trail and security events (metadata only, never content)."""

from __future__ import annotations

import uuid
from contextvars import ContextVar
from typing import Any

from sqlalchemy.orm import Session

from .logging import get_logger, request_id_var
from .models import AuditLog, SecurityEvent

ip_prefix_var: ContextVar[str | None] = ContextVar("ip_prefix", default=None)
log = get_logger("bayyinah.audit")


def audit(
    db: Session,
    action: str,
    *,
    actor_id: uuid.UUID | None,
    actor_role: str | None = None,
    target_type: str | None = None,
    target_id: str | uuid.UUID | None = None,
    meta: dict[str, Any] | None = None,
) -> None:
    db.add(
        AuditLog(
            actor_user_id=actor_id,
            actor_role=actor_role,
            action=action,
            target_type=target_type,
            target_id=str(target_id) if target_id else None,
            request_id=request_id_var.get(),
            ip_prefix=ip_prefix_var.get(),
            meta=meta or {},
        )
    )


def security_event(
    db: Session,
    event_type: str,
    *,
    severity: str = "info",
    user_id: uuid.UUID | None = None,
    detail: dict[str, Any] | None = None,
) -> None:
    db.add(
        SecurityEvent(
            user_id=user_id,
            event_type=event_type,
            severity=severity,
            request_id=request_id_var.get(),
            ip_prefix=ip_prefix_var.get(),
            detail=detail or {},
        )
    )
    log.info("security_event", extra={"event_type": event_type, "severity": severity})
