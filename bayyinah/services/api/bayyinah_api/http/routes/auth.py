"""Authentication: register, login, logout, session, MFA (TOTP), profile."""

from __future__ import annotations

import base64
import hmac
from datetime import UTC, datetime, timedelta

import pyotp
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...core.audit import audit, security_event
from ...core.config import get_settings
from ...core.db import get_db
from ...core.errors import AppError, Conflict, Forbidden, Unauthorized, Unprocessable
from ...core.models import ConsentRecord, Profile, Role, User, UserRole
from ...core.models import Session as DbSession
from ...core.security import (
    hash_password,
    needs_rehash,
    new_token,
    password_problems,
    sha256_hex,
    truncate_ip,
    verify_password,
)
from ..deps import CSRF_COOKIE, SESSION_COOKIE, Principal, client_ip, current_principal, optional_principal, rate_limit, roles_of
from ..schemas import (
    GuardianConsentIn,
    LoginIn,
    MfaVerifyIn,
    PasswordChangeIn,
    ProfileUpdateIn,
    RegisterIn,
    SessionOut,
    UserOut,
)

router = APIRouter(prefix="/auth", tags=["auth"])
CONSENT_VERSION = "2026-11"


def user_out(db: Session, user: User) -> UserOut:
    prof = user.profile
    return UserOut(
        id=user.id,
        email=user.email,
        display_name=prof.display_name,
        locale=prof.locale,
        theme=prof.theme,
        text_scale=prof.text_scale,
        reduced_motion=prof.reduced_motion,
        roles=sorted(roles_of(db, user.id)),
        mfa_enabled=user.mfa_enabled,
        is_minor=prof.is_minor,
        guardian_consent=prof.guardian_consent_at is not None,
        created_at=user.created_at,
    )


def _mfa_key() -> bytes:
    import hashlib

    # 256-bit key, domain-separated from every other use of the secret key
    return hashlib.sha256(b"bayyinah-mfa-secret-wrap\x00" + get_settings().secret_key.encode()).digest()


def _encrypt_secret(secret: str) -> str:
    import os

    nonce = os.urandom(12)
    return base64.b64encode(nonce + AESGCM(_mfa_key()).encrypt(nonce, secret.encode(), b"mfa")).decode()


def _decrypt_secret(blob: str) -> str:
    raw = base64.b64decode(blob)
    return AESGCM(_mfa_key()).decrypt(raw[:12], raw[12:], b"mfa").decode()


def _issue_session(
    db: Session, request: Request, response: Response, user: User, client: str, *, mfa_verified: bool
) -> SessionOut:
    s = get_settings()
    token = new_token()
    csrf = new_token(24)
    sess = DbSession(
        user_id=user.id,
        token_hash=sha256_hex(token),
        csrf_hash=sha256_hex(csrf) if client != "mobile" else None,
        client_type=client,
        expires_at=datetime.now(UTC) + timedelta(hours=s.session_ttl_hours),
        mfa_verified_at=datetime.now(UTC) if mfa_verified else None,
        ip_prefix=truncate_ip(client_ip(request)),
        user_agent_hash=sha256_hex(request.headers.get("user-agent", ""))[:64],
    )
    db.add(sess)
    db.flush()
    if client == "mobile":
        return SessionOut(user=user_out(db, user), token=token, mfa_required=user.mfa_enabled and not mfa_verified)
    max_age = s.session_ttl_hours * 3600
    response.set_cookie(SESSION_COOKIE, token, max_age=max_age, httponly=True, secure=s.cookie_secure, samesite="lax",
                        domain=s.cookie_domain, path="/")  # fmt: skip
    response.set_cookie(CSRF_COOKIE, csrf, max_age=max_age, httponly=False, secure=s.cookie_secure, samesite="strict",
                        domain=s.cookie_domain, path="/")  # fmt: skip
    return SessionOut(user=user_out(db, user), csrf_token=csrf, mfa_required=user.mfa_enabled and not mfa_verified)


@router.post("/register", response_model=SessionOut, status_code=201)
def register(body: RegisterIn, request: Request, response: Response, db: Session = Depends(get_db)) -> SessionOut:
    rate_limit("register_ip", f"ip:{client_ip(request)}")
    problems = password_problems(body.password, body.email)
    if problems:
        raise Unprocessable("password does not meet the policy", code="weak_password",
                            details=[{"field": "password", "issue": p} for p in problems])  # fmt: skip
    norm = body.email.lower()
    if db.execute(select(User.id).where(User.email_normalized == norm)).first():
        # Do not reveal more than necessary; registration is the only place
        # where existence leaks, which is unavoidable for a unique email.
        raise Conflict("an account with this email already exists", code="email_taken")
    user = User(email=body.email, email_normalized=norm, password_hash=hash_password(body.password))
    user.profile = Profile(display_name=body.display_name, locale=body.locale, is_minor=body.is_minor)
    db.add(user)
    db.flush()
    role = db.execute(select(Role).where(Role.name == "user")).scalar_one()
    db.add(UserRole(user_id=user.id, role_id=role.id))
    for ctype in ("terms", "privacy_notice"):
        db.add(ConsentRecord(user_id=user.id, consent_type=ctype, version=body.consent_version, granted=True,
                             context={"channel": body.client}))  # fmt: skip
    audit(db, "user.register", actor_id=user.id, target_type="user", target_id=user.id)
    return _issue_session(db, request, response, user, body.client, mfa_verified=False)


@router.post("/login", response_model=SessionOut)
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)) -> SessionOut:
    ip = client_ip(request)
    rate_limit("login_ip", f"ip:{ip}")
    norm = body.email.lower()
    rate_limit("login_account", f"acct:{sha256_hex(norm)[:24]}")
    s = get_settings()
    user = db.execute(select(User).where(User.email_normalized == norm)).scalar_one_or_none()
    now = datetime.now(UTC)
    generic = Unauthorized("invalid email or password", code="invalid_credentials")
    if user is None:
        verify_password(None, body.password)  # equalise timing
        security_event(db, "login_failed", detail={"reason": "unknown_account"})
        db.commit()
        raise generic
    if user.locked_until and user.locked_until > now:
        security_event(db, "login_locked", severity="warning", user_id=user.id)
        db.commit()
        raise AppError("account temporarily locked, try again later", code="account_locked", status_code=423)
    if user.status != "active" or not verify_password(user.password_hash, body.password):
        user.failed_login_count += 1
        if user.failed_login_count >= s.login_max_failures:
            user.locked_until = now + timedelta(minutes=s.login_lockout_minutes)
            user.failed_login_count = 0
            security_event(db, "account_locked", severity="warning", user_id=user.id)
        security_event(db, "login_failed", user_id=user.id, detail={"reason": "bad_password"})
        db.commit()
        raise generic
    if (
        body.client == "admin"
        and "admin" not in roles_of(db, user.id)
        and not (roles_of(db, user.id) & {"researcher", "privacy_officer"})
    ):
        security_event(db, "admin_login_denied", severity="warning", user_id=user.id)
        db.commit()
        raise Forbidden("this account has no access to the admin console")
    user.failed_login_count = 0
    user.locked_until = None
    user.last_login_at = now
    if needs_rehash(user.password_hash):
        user.password_hash = hash_password(body.password)
    audit(db, "user.login", actor_id=user.id, meta={"client": body.client})
    return _issue_session(db, request, response, user, body.client, mfa_verified=False)


@router.post("/logout", status_code=204)
def logout(response: Response, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> Response:
    p.session.revoked_at = datetime.now(UTC)
    audit(db, "user.logout", actor_id=p.id)
    response.status_code = 204
    response.delete_cookie(SESSION_COOKIE, path="/")
    response.delete_cookie(CSRF_COOKIE, path="/")
    return response


@router.post("/logout-all", status_code=204)
def logout_all(response: Response, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> Response:
    now = datetime.now(UTC)
    for sess in db.execute(select(DbSession).where(DbSession.user_id == p.id, DbSession.revoked_at.is_(None))).scalars():
        sess.revoked_at = now
    audit(db, "user.logout_all", actor_id=p.id)
    response.status_code = 204
    response.delete_cookie(SESSION_COOKIE, path="/")
    response.delete_cookie(CSRF_COOKIE, path="/")
    return response


@router.get("/session")
def session_info(p: Principal | None = Depends(optional_principal), db: Session = Depends(get_db)) -> dict[str, object]:
    """Anonymous-friendly probe: 200 with user=null when signed out (no console 401 noise)."""
    return {"user": user_out(db, p.user).model_dump(mode="json") if p else None}


@router.get("/me", response_model=UserOut)
def me(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> UserOut:
    return user_out(db, p.user)


@router.patch("/me", response_model=UserOut)
def update_me(body: ProfileUpdateIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> UserOut:
    prof = p.user.profile
    for field in ("display_name", "locale", "theme", "text_scale", "reduced_motion"):
        val = getattr(body, field)
        if val is not None:
            setattr(prof, field, val)
    audit(db, "user.profile_update", actor_id=p.id)
    return user_out(db, p.user)


@router.post("/password", status_code=204)
def change_password(body: PasswordChangeIn, response: Response, p: Principal = Depends(current_principal),
                    db: Session = Depends(get_db)) -> Response:  # fmt: skip
    if not verify_password(p.user.password_hash, body.current_password):
        security_event(db, "password_change_failed", user_id=p.id)
        db.commit()
        raise Unauthorized("current password is incorrect", code="invalid_credentials")
    problems = password_problems(body.new_password, p.user.email)
    if problems:
        raise Unprocessable("password does not meet the policy", code="weak_password",
                            details=[{"field": "new_password", "issue": x} for x in problems])  # fmt: skip
    p.user.password_hash = hash_password(body.new_password)
    now = datetime.now(UTC)
    for sess in db.execute(select(DbSession).where(DbSession.user_id == p.id, DbSession.id != p.session.id,
                                                   DbSession.revoked_at.is_(None))).scalars():  # fmt: skip
        sess.revoked_at = now  # other sessions end on password change
    audit(db, "user.password_change", actor_id=p.id)
    response.status_code = 204
    return response


@router.post("/guardian-consent", response_model=UserOut)
def guardian_consent(
    body: GuardianConsentIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)
) -> UserOut:
    if not body.confirm:
        raise Unprocessable("guardian confirmation required")
    prof = p.user.profile
    prof.guardian_consent_at = datetime.now(UTC)
    db.add(ConsentRecord(user_id=p.id, consent_type="guardian", version=CONSENT_VERSION, granted=True,
                         context={"relationship": body.relationship}))  # fmt: skip
    audit(db, "user.guardian_consent", actor_id=p.id)
    return user_out(db, p.user)


# ── MFA (TOTP, RFC 6238) ─────────────────────────────────────────────────────


def _accept_totp(user: User, code: str) -> bool:
    """Verify a TOTP code with ±1 step tolerance and reject replays.

    The matched time-step must be strictly newer than the last accepted one, so
    an observed code cannot be reused inside its validity window.
    """
    if not user.mfa_secret_enc or not (len(code) == 6 and code.isdigit()):
        return False
    totp = pyotp.TOTP(_decrypt_secret(user.mfa_secret_enc))
    base = totp.timecode(datetime.now(UTC))
    for step in (base - 1, base, base + 1):
        if user.mfa_last_step is not None and step <= user.mfa_last_step:
            continue
        if hmac.compare_digest(totp.generate_otp(step), code):
            user.mfa_last_step = step
            return True
    return False


@router.post("/mfa/setup")
def mfa_setup(p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, str]:
    if p.user.mfa_enabled:
        raise Conflict("MFA is already enabled")
    secret = pyotp.random_base32()
    p.user.mfa_secret_enc = _encrypt_secret(secret)
    p.user.mfa_last_step = None
    uri = pyotp.TOTP(secret).provisioning_uri(name=p.user.email, issuer_name="BAYYINAH")
    audit(db, "user.mfa_setup_started", actor_id=p.id)
    return {"secret": secret, "otpauth_uri": uri}


@router.post("/mfa/enable", response_model=UserOut)
def mfa_enable(body: MfaVerifyIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> UserOut:
    if not p.user.mfa_secret_enc:
        raise Unprocessable("start MFA setup first")
    if not _accept_totp(p.user, body.code):
        security_event(db, "mfa_enable_failed", user_id=p.id)
        db.commit()
        raise Unauthorized("invalid code", code="invalid_mfa_code")
    p.user.mfa_enabled = True
    p.session.mfa_verified_at = datetime.now(UTC)
    audit(db, "user.mfa_enabled", actor_id=p.id)
    return user_out(db, p.user)


@router.post("/mfa/verify", response_model=UserOut)
def mfa_verify(body: MfaVerifyIn, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> UserOut:
    rate_limit("challenge", f"mfa:{p.id}")
    if not p.user.mfa_enabled or not p.user.mfa_secret_enc:
        raise Unprocessable("MFA is not enabled for this account")
    if not _accept_totp(p.user, body.code):
        security_event(db, "mfa_failed", severity="warning", user_id=p.id)
        db.commit()
        raise Unauthorized("invalid code", code="invalid_mfa_code")
    p.session.mfa_verified_at = datetime.now(UTC)
    audit(db, "user.mfa_verified", actor_id=p.id)
    return user_out(db, p.user)
