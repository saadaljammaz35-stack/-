"""Request authentication, authorisation, CSRF and rate-limit dependencies.

Authentication
* Web: opaque session token in an httpOnly, SameSite=Lax cookie. Unsafe
  methods also require the X-CSRF-Token header to equal the (non-httpOnly,
  SameSite=Strict) CSRF cookie AND to match the hash stored with the session.
* Mobile: the same opaque token as "Authorization: Bearer". Bearer tokens are
  not sent ambiently by browsers, so CSRF does not apply to them.
Only SHA-256(token) is stored server-side; tokens are revocable.

Authorisation
* Every user-owned query filters by owner_id = current user (object-level
  authorisation, preventing IDOR/BOLA). A foreign id yields 404, not 403, so
  existence of other users' objects is not disclosed.
* Admin plane: role check + MFA-verified session (configurable).
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.audit import security_event
from ..core.config import get_settings
from ..core.db import get_db
from ..core.errors import Forbidden, Unauthorized
from ..core.logging import user_id_var
from ..core.models import Role, User, UserRole
from ..core.models import Session as DbSession
from ..core.ratelimit import get_rate_limiter, limits
from ..core.security import constant_time_equals, sha256_hex

SESSION_COOKIE = "bayyinah_session"
CSRF_COOKIE = "bayyinah_csrf"
CSRF_HEADER = "x-csrf-token"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


@dataclass
class Principal:
    user: User
    session: DbSession
    roles: set[str]
    via: str  # "cookie" | "bearer"

    @property
    def id(self) -> uuid.UUID:
        return self.user.id

    def has(self, role: str) -> bool:
        return role in self.roles


def _extract_token(request: Request) -> tuple[str | None, str]:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip() or None, "bearer"
    return request.cookies.get(SESSION_COOKIE), "cookie"


def roles_of(db: Session, user_id: uuid.UUID) -> set[str]:
    rows = db.execute(select(Role.name).join(UserRole, UserRole.role_id == Role.id).where(UserRole.user_id == user_id))
    return {r for (r,) in rows}


def _resolve(request: Request, db: Session) -> Principal | None:
    token, via = _extract_token(request)
    if not token or len(token) > 200:
        return None
    sess = db.execute(select(DbSession).where(DbSession.token_hash == sha256_hex(token))).scalar_one_or_none()
    now = datetime.now(UTC)
    settings = get_settings()
    if sess is None or sess.revoked_at is not None or sess.expires_at <= now:
        return None
    if sess.last_seen_at < now - timedelta(hours=settings.session_idle_timeout_hours):
        sess.revoked_at = now
        return None
    user = db.get(User, sess.user_id)
    if user is None or user.status != "active":
        return None
    if via == "cookie" and request.method not in SAFE_METHODS:
        header = request.headers.get(CSRF_HEADER, "")
        cookie = request.cookies.get(CSRF_COOKIE, "")
        if (
            not header
            or not cookie
            or not constant_time_equals(header, cookie)
            or not sess.csrf_hash
            or not constant_time_equals(sha256_hex(header), sess.csrf_hash)
        ):
            security_event(db, "csrf_rejected", severity="warning", user_id=user.id)
            db.commit()
            raise Forbidden("missing or invalid CSRF token", code="csrf_failed")
    if sess.last_seen_at < now - timedelta(minutes=5):
        sess.last_seen_at = now
    return Principal(user=user, session=sess, roles=roles_of(db, user.id), via=via)


def optional_principal(request: Request, db: Session = Depends(get_db)) -> Principal | None:
    p = _resolve(request, db)
    if p:
        user_id_var.set(str(p.id))
    return p


def current_principal(request: Request, db: Session = Depends(get_db)) -> Principal:
    p = _resolve(request, db)
    if p is None:
        raise Unauthorized("authentication required")
    user_id_var.set(str(p.id))
    get_rate_limiter().check(limits()["default"], f"user:{p.id}")
    return p


def require_roles(*names: str, mfa: bool = True):  # type: ignore[no-untyped-def]
    def dep(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> Principal:
        if not any(p.has(n) for n in names):
            security_event(db, "forbidden_role", severity="warning", user_id=p.id, detail={"required": list(names)})
            db.commit()
            raise Forbidden("insufficient permissions")
        if mfa and get_settings().admin_require_mfa and p.session.mfa_verified_at is None:
            raise Forbidden("multi-factor authentication required", code="mfa_required")
        return p

    return dep


def client_ip(request: Request) -> str | None:
    hops = get_settings().trusted_proxy_hops
    if hops > 0:
        xff = [x.strip() for x in request.headers.get("x-forwarded-for", "").split(",") if x.strip()]
        if len(xff) >= hops:
            return xff[-hops]
    return request.client.host if request.client else None


def rate_limit(name: str, subject: str) -> None:
    get_rate_limiter().check(limits()[name], subject)
