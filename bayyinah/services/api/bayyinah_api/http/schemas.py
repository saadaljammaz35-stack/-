"""Request/response schemas. Unknown fields are rejected (extra='forbid')."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


# ── auth ─────────────────────────────────────────────────────────────────────


class RegisterIn(Strict):
    email: EmailStr
    password: str = Field(min_length=1, max_length=256)
    display_name: str = Field(min_length=1, max_length=80)
    locale: Literal["ar", "en"] = "ar"
    accept_terms: bool
    accept_privacy_notice: bool
    is_minor: bool = False
    client: Literal["web", "mobile"] = "web"
    consent_version: str = Field(default="2026-11", max_length=20)

    @field_validator("accept_terms", "accept_privacy_notice")
    @classmethod
    def _must_accept(cls, v: bool) -> bool:
        if not v:
            raise ValueError("must be accepted")
        return v


class LoginIn(Strict):
    email: EmailStr
    password: str = Field(min_length=1, max_length=256)
    client: Literal["web", "mobile", "admin"] = "web"


class MfaVerifyIn(Strict):
    code: str = Field(min_length=6, max_length=8)


class PasswordChangeIn(Strict):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=1, max_length=256)


class ProfileUpdateIn(Strict):
    display_name: str | None = Field(default=None, min_length=1, max_length=80)
    locale: Literal["ar", "en"] | None = None
    theme: Literal["system", "light", "dark"] | None = None
    text_scale: float | None = Field(default=None, ge=0.8, le=2.0)
    reduced_motion: bool | None = None


class UserOut(BaseModel):
    id: uuid.UUID
    email: str
    display_name: str
    locale: str
    theme: str
    text_scale: float
    reduced_motion: bool
    roles: list[str]
    mfa_enabled: bool
    is_minor: bool
    guardian_consent: bool
    created_at: datetime


class SessionOut(BaseModel):
    user: UserOut
    token: str | None = None  # only for mobile clients
    csrf_token: str | None = None
    mfa_required: bool = False


# ── analyses ─────────────────────────────────────────────────────────────────


class AnalysisCreateIn(Strict):
    kind: Literal["audio", "video", "image", "text", "link", "case"]
    title: str | None = Field(default=None, max_length=120)
    consent_processing: bool
    allow_remote_inference: bool = False

    @field_validator("consent_processing")
    @classmethod
    def _consent(cls, v: bool) -> bool:
        if not v:
            raise ValueError("processing consent is required to analyse content")
        return v


class ContentIn(Strict):
    kind: Literal["text", "link"]
    value: str = Field(min_length=1, max_length=20_000)


class MediaOut(BaseModel):
    id: uuid.UUID
    kind: str
    mime_type: str
    detected_format: str
    original_filename: str | None
    size_bytes: int
    sha256: str
    duration_seconds: float | None
    width: int | None
    height: int | None
    storage_state: str
    created_at: datetime
    original_deleted_at: datetime | None


class JobOut(BaseModel):
    id: uuid.UUID
    case_id: uuid.UUID
    media_file_id: uuid.UUID | None
    job_type: str
    status: str
    progress: int
    stage: str
    attempts: int
    cancel_requested: bool
    error_code: str | None
    error_message: str | None
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None


class AnalysisOut(BaseModel):
    id: uuid.UUID
    kind: str
    title: str | None
    status: str
    risk_level: str | None
    created_at: datetime
    started_at: datetime | None
    completed_at: datetime | None
    retention_until: datetime | None
    is_demo: bool
    media: list[MediaOut] = []
    jobs: list[JobOut] = []
    summary: dict[str, Any] | None = None


class Page(BaseModel):
    items: list[Any]
    next_cursor: str | None


# ── trust circle ─────────────────────────────────────────────────────────────


class ContactCreateIn(Strict):
    label: str = Field(min_length=1, max_length=60)


class InviteRedeemIn(Strict):
    code: str = Field(min_length=6, max_length=20)


class VerificationCreateIn(Strict):
    contact_id: uuid.UUID
    summary: str = Field(min_length=3, max_length=280)
    case_id: uuid.UUID | None = None


class VerificationRespondIn(Strict):
    response: Literal["confirm", "deny"]


class ChallengeCheckIn(Strict):
    code: str = Field(min_length=4, max_length=12)


# ── privacy / feedback / contact ─────────────────────────────────────────────


class PrivacyDeleteIn(Strict):
    scope: Literal["analyses", "account"]
    confirm: Literal["DELETE"]
    password: str | None = Field(default=None, max_length=256)


class FeedbackIn(Strict):
    case_id: uuid.UUID | None = None
    feedback_type: Literal["false_positive", "false_negative", "helpful", "not_helpful", "report_scam", "other"]
    comment: str | None = Field(default=None, max_length=1000)


class ContactMessageIn(Strict):
    name: str = Field(min_length=1, max_length=80)
    email: EmailStr
    topic: Literal["general", "research", "partnership", "privacy", "security", "media"]
    message: str = Field(min_length=10, max_length=3000)
    website: str | None = Field(default=None, max_length=200)  # honeypot: must stay empty


class GuardianConsentIn(Strict):
    guardian_name: str = Field(min_length=2, max_length=80)
    relationship: Literal["parent", "legal_guardian"]
    confirm: bool


class RoleChangeIn(Strict):
    role: Literal["admin", "researcher", "privacy_officer"]
    action: Literal["grant", "revoke"]


class StatusChangeIn(Strict):
    status: Literal["open", "triaged", "closed"]
