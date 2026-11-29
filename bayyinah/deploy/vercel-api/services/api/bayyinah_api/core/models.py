"""SQLAlchemy ORM models.

Design rules:
* UUID primary keys everywhere (no enumerable integer ids -> harder IDOR).
* Status columns are strings guarded by CHECK constraints (portable, explicit).
* User content (texts, URLs, media) never lives in these tables: it is stored
  encrypted in object storage and referenced by key. Tables hold metadata,
  hashes and structured analysis results only.
* Every row that belongs to a user carries owner_id so authorization can be
  enforced in a single WHERE clause.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, ClassVar

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def _uuid() -> uuid.UUID:
    return uuid.uuid4()


def _in(col: str, values: tuple[str, ...]) -> str:
    quoted = ", ".join(f"'{v}'" for v in values)
    return f"{col} IN ({quoted})"


class Base(DeclarativeBase):
    type_annotation_map: ClassVar[dict[Any, Any]] = {dict[str, Any]: JSONB, list[Any]: JSONB}


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


# ── identity ─────────────────────────────────────────────────────────────────

USER_STATUS = ("active", "disabled", "deleted")


class User(TimestampMixin, Base):
    __tablename__ = "users"
    __table_args__ = (CheckConstraint(_in("status", USER_STATUS), name="ck_users_status"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    email: Mapped[str] = mapped_column(String(320), nullable=False)
    email_normalized: Mapped[str] = mapped_column(String(320), nullable=False, unique=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="active")
    mfa_secret_enc: Mapped[str | None] = mapped_column(Text)
    mfa_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Last accepted TOTP time-step: a code is never accepted twice (RFC 6238 §5.2).
    mfa_last_step: Mapped[int | None] = mapped_column(Integer)
    failed_login_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    profile: Mapped[Profile] = relationship(back_populates="user", uselist=False, cascade="all, delete-orphan")
    roles: Mapped[list[UserRole]] = relationship(
        back_populates="user", cascade="all, delete-orphan", foreign_keys="UserRole.user_id"
    )


class Profile(Base):
    __tablename__ = "profiles"
    __table_args__ = (
        CheckConstraint(_in("locale", ("ar", "en")), name="ck_profiles_locale"),
        CheckConstraint(_in("theme", ("system", "light", "dark")), name="ck_profiles_theme"),
        CheckConstraint("text_scale BETWEEN 0.8 AND 2.0", name="ck_profiles_text_scale"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    display_name: Mapped[str] = mapped_column(String(80), nullable=False)
    locale: Mapped[str] = mapped_column(String(5), nullable=False, default="ar")
    theme: Mapped[str] = mapped_column(String(8), nullable=False, default="system")
    text_scale: Mapped[float] = mapped_column(Float, nullable=False, default=1.0)
    reduced_motion: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Minor-protection: users declare whether they are under 18. Minors need a
    # guardian consent record before analysis features are enabled.
    is_minor: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    guardian_consent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    user: Mapped[User] = relationship(back_populates="profile")


class Role(TimestampMixin, Base):
    __tablename__ = "roles"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(40), nullable=False, unique=True)
    description: Mapped[str] = mapped_column(String(255), nullable=False, default="")


class UserRole(Base):
    __tablename__ = "user_roles"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    role_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("roles.id", ondelete="CASCADE"), primary_key=True)
    granted_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    granted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    user: Mapped[User] = relationship(back_populates="roles", foreign_keys=[user_id])
    role: Mapped[Role] = relationship()


class Session(TimestampMixin, Base):
    __tablename__ = "sessions"
    __table_args__ = (
        CheckConstraint(_in("client_type", ("web", "mobile", "admin")), name="ck_sessions_client"),
        Index("ix_sessions_user_active", "user_id", "revoked_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    csrf_hash: Mapped[str | None] = mapped_column(String(64))
    client_type: Mapped[str] = mapped_column(String(10), nullable=False, default="web")
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    mfa_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ip_prefix: Mapped[str | None] = mapped_column(String(64))  # truncated (/24 or /48), never full IP
    user_agent_hash: Mapped[str | None] = mapped_column(String(64))


class ConsentRecord(TimestampMixin, Base):
    __tablename__ = "consent_records"
    __table_args__ = (Index("ix_consent_user_type", "user_id", "consent_type"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    # terms | privacy_notice | media_processing | research_use | guardian | remote_inference | call_analysis
    consent_type: Mapped[str] = mapped_column(String(40), nullable=False)
    version: Mapped[str] = mapped_column(String(20), nullable=False)
    granted: Mapped[bool] = mapped_column(Boolean, nullable=False)
    context: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


# ── analysis ─────────────────────────────────────────────────────────────────

CASE_KINDS = ("audio", "video", "image", "text", "link", "case")
CASE_STATUS = ("draft", "queued", "processing", "completed", "failed", "cancelled")
RISK_LEVELS = ("low_risk", "needs_verification", "high_risk", "insufficient_evidence", "analysis_unavailable")


class AnalysisCase(TimestampMixin, Base):
    __tablename__ = "analysis_cases"
    __table_args__ = (
        CheckConstraint(_in("kind", CASE_KINDS), name="ck_cases_kind"),
        CheckConstraint(_in("status", CASE_STATUS), name="ck_cases_status"),
        CheckConstraint(f"risk_level IS NULL OR {_in('risk_level', RISK_LEVELS)}", name="ck_cases_risk"),
        Index("ix_cases_owner_created", "owner_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    owner_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    kind: Mapped[str] = mapped_column(String(10), nullable=False)
    title: Mapped[str | None] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="draft")
    risk_level: Mapped[str | None] = mapped_column(String(24))
    summary: Mapped[dict[str, Any] | None] = mapped_column(JSONB)  # Fusion Engine output
    consent_record_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("consent_records.id", ondelete="SET NULL")
    )
    allow_remote_inference: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    retention_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    media: Mapped[list[MediaFile]] = relationship(back_populates="case", cascade="all, delete-orphan")


MEDIA_KINDS = ("audio", "video", "image", "text", "link")
STORAGE_STATE = ("pending", "stored", "deleted")


class MediaFile(TimestampMixin, Base):
    __tablename__ = "media_files"
    __table_args__ = (
        CheckConstraint(_in("kind", MEDIA_KINDS), name="ck_media_kind"),
        CheckConstraint(_in("storage_state", STORAGE_STATE), name="ck_media_storage"),
        CheckConstraint("size_bytes >= 0", name="ck_media_size"),
        Index("ix_media_case", "case_id"),
        Index("ix_media_owner", "owner_id"),
        Index("ix_media_retention", "storage_state", "original_delete_after"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    case_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("analysis_cases.id", ondelete="CASCADE"), nullable=False
    )
    owner_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    kind: Mapped[str] = mapped_column(String(8), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(80), nullable=False)
    detected_format: Mapped[str] = mapped_column(String(20), nullable=False)
    original_filename: Mapped[str | None] = mapped_column(String(255))
    size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    storage_key: Mapped[str | None] = mapped_column(String(255))
    storage_state: Mapped[str] = mapped_column(String(10), nullable=False, default="pending")
    duration_seconds: Mapped[float | None] = mapped_column(Float)
    width: Mapped[int | None] = mapped_column(Integer)
    height: Mapped[int | None] = mapped_column(Integer)
    media_metadata: Mapped[dict[str, Any]] = mapped_column("metadata", JSONB, nullable=False, default=dict)
    original_delete_after: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    original_deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    case: Mapped[AnalysisCase] = relationship(back_populates="media")


JOB_TYPES = ("analyze_media", "fuse_case")
JOB_STATUS = ("queued", "running", "succeeded", "failed", "cancelled")


class AnalysisJob(TimestampMixin, Base):
    __tablename__ = "analysis_jobs"
    __table_args__ = (
        CheckConstraint(_in("job_type", JOB_TYPES), name="ck_jobs_type"),
        CheckConstraint(_in("status", JOB_STATUS), name="ck_jobs_status"),
        CheckConstraint("progress BETWEEN 0 AND 100", name="ck_jobs_progress"),
        CheckConstraint("attempts >= 0 AND attempts <= max_attempts", name="ck_jobs_attempts"),
        Index("ix_jobs_claim", "status", "run_after", "priority", "created_at"),
        Index("ix_jobs_case", "case_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    case_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("analysis_cases.id", ondelete="CASCADE"), nullable=False
    )
    owner_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    media_file_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("media_files.id", ondelete="CASCADE"))
    job_type: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="queued")
    priority: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=5)
    attempts: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=2)
    progress: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=0)
    stage: Mapped[str] = mapped_column(String(40), nullable=False, default="queued")
    cancel_requested: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    run_after: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    timeout_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=900)
    locked_by: Mapped[str | None] = mapped_column(String(80))
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    error_code: Mapped[str | None] = mapped_column(String(60))
    error_message: Mapped[str | None] = mapped_column(String(300))  # sanitized, never user content


ENGINES = ("voice", "vision", "image", "language", "link", "provenance", "fusion")
RESULT_STATUS = ("ok", "unavailable", "insufficient_evidence", "error", "not_applicable")


class AnalysisResult(TimestampMixin, Base):
    __tablename__ = "analysis_results"
    __table_args__ = (
        CheckConstraint(_in("engine", ENGINES), name="ck_results_engine"),
        CheckConstraint(_in("status", RESULT_STATUS), name="ck_results_status"),
        Index("ix_results_case", "case_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    case_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("analysis_cases.id", ondelete="CASCADE"), nullable=False
    )
    owner_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    media_file_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("media_files.id", ondelete="CASCADE"))
    job_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("analysis_jobs.id", ondelete="SET NULL"))
    engine: Mapped[str] = mapped_column(String(12), nullable=False)
    engine_version: Mapped[str] = mapped_column(String(40), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False)
    result: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)


EVIDENCE_SEVERITY = ("info", "low", "medium", "high")


class EvidenceItem(TimestampMixin, Base):
    __tablename__ = "evidence_items"
    __table_args__ = (
        CheckConstraint(_in("severity", EVIDENCE_SEVERITY), name="ck_evidence_severity"),
        CheckConstraint("start_ms IS NULL OR start_ms >= 0", name="ck_evidence_start"),
        CheckConstraint("end_ms IS NULL OR start_ms IS NULL OR end_ms >= start_ms", name="ck_evidence_range"),
        Index("ix_evidence_case", "case_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    result_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("analysis_results.id", ondelete="CASCADE"), nullable=False
    )
    case_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("analysis_cases.id", ondelete="CASCADE"), nullable=False
    )
    owner_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    engine: Mapped[str] = mapped_column(String(12), nullable=False)
    code: Mapped[str] = mapped_column(String(80), nullable=False)  # e.g. language.otp_request
    kind: Mapped[str] = mapped_column(String(20), nullable=False)  # span|segment|frame|metadata|indicator|region
    severity: Mapped[str] = mapped_column(String(8), nullable=False, default="info")
    score: Mapped[float | None] = mapped_column(Float)
    start_ms: Mapped[int | None] = mapped_column(Integer)
    end_ms: Mapped[int | None] = mapped_column(Integer)
    span_start: Mapped[int | None] = mapped_column(Integer)
    span_end: Mapped[int | None] = mapped_column(Integer)
    detail: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)


# ── model registry ───────────────────────────────────────────────────────────


class ModelRegistryEntry(TimestampMixin, Base):
    __tablename__ = "model_registry"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)  # catalog id, e.g. voice.xlsr-deepfake
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    task: Mapped[str] = mapped_column(String(60), nullable=False)
    engine: Mapped[str] = mapped_column(String(12), nullable=False)
    kind: Mapped[str] = mapped_column(String(14), nullable=False)
    license: Mapped[str] = mapped_column(String(60), nullable=False)
    source_url: Mapped[str | None] = mapped_column(String(300))
    spec: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class ModelVersion(TimestampMixin, Base):
    __tablename__ = "model_versions"
    __table_args__ = (
        UniqueConstraint("model_id", "version", name="uq_model_version"),
        CheckConstraint(_in("availability", ("available", "unavailable", "disabled")), name="ck_mv_avail"),
        CheckConstraint("reliability BETWEEN 0 AND 1", name="ck_mv_reliability"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    model_id: Mapped[str] = mapped_column(String(64), ForeignKey("model_registry.id", ondelete="CASCADE"), nullable=False)
    version: Mapped[str] = mapped_column(String(64), nullable=False)
    revision: Mapped[str | None] = mapped_column(String(64))
    checksum_sha256: Mapped[str | None] = mapped_column(String(64))
    availability: Mapped[str] = mapped_column(String(12), nullable=False, default="unavailable")
    unavailable_reason: Mapped[str | None] = mapped_column(String(400))
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    calibrated: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    reliability: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    evaluation: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class InferenceRun(TimestampMixin, Base):
    __tablename__ = "inference_runs"
    __table_args__ = (
        CheckConstraint(_in("status", ("ok", "error", "skipped")), name="ck_ir_status"),
        Index("ix_ir_model_created", "model_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    model_id: Mapped[str] = mapped_column(String(64), nullable=False)
    model_version: Mapped[str] = mapped_column(String(64), nullable=False)
    job_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("analysis_jobs.id", ondelete="SET NULL"))
    case_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("analysis_cases.id", ondelete="SET NULL"))
    device: Mapped[str] = mapped_column(String(16), nullable=False, default="cpu")
    status: Mapped[str] = mapped_column(String(8), nullable=False)
    latency_ms: Mapped[float] = mapped_column(Float, nullable=False)
    input_units: Mapped[float | None] = mapped_column(Float)  # seconds of audio, frames, tokens...
    peak_rss_mb: Mapped[float | None] = mapped_column(Float)
    error_code: Mapped[str | None] = mapped_column(String(60))


# ── trust circle ─────────────────────────────────────────────────────────────

CONTACT_STATUS = ("invited", "active", "revoked", "expired")


class TrustContact(TimestampMixin, Base):
    __tablename__ = "trust_contacts"
    __table_args__ = (
        CheckConstraint(_in("status", CONTACT_STATUS), name="ck_tc_status"),
        CheckConstraint("contact_user_id IS NULL OR contact_user_id <> owner_id", name="ck_tc_not_self"),
        Index("ix_tc_owner", "owner_id"),
        Index("ix_tc_contact", "contact_user_id"),
        Index(
            "uq_tc_owner_contact_active",
            "owner_id",
            "contact_user_id",
            unique=True,
            postgresql_where="status = 'active'",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    owner_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    contact_user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"))
    label: Mapped[str] = mapped_column(String(60), nullable=False)  # owner's nickname, e.g. "Brother"
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="invited")
    invite_code_hash: Mapped[str | None] = mapped_column(String(64), unique=True)
    invite_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


VERIFICATION_STATUS = (
    "pending",
    "confirmed",  # contact says: yes, I made this request
    "denied",  # contact says: no, I did not
    "challenge_passed",  # caller read the one-time code shown on the contact's device
    "challenge_failed",
    "expired",
    "cancelled",
)


class VerificationRequest(TimestampMixin, Base):
    __tablename__ = "verification_requests"
    __table_args__ = (
        CheckConstraint(_in("status", VERIFICATION_STATUS), name="ck_vr_status"),
        CheckConstraint("attempts >= 0", name="ck_vr_attempts"),
        Index("ix_vr_requester", "requester_id", "created_at"),
        Index("ix_vr_contact", "contact_id", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    requester_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    contact_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("trust_contacts.id", ondelete="CASCADE"), nullable=False
    )
    case_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("analysis_cases.id", ondelete="SET NULL"))
    channel: Mapped[str] = mapped_column(String(12), nullable=False, default="in_app")
    summary: Mapped[str] = mapped_column(String(280), nullable=False)
    status: Mapped[str] = mapped_column(String(18), nullable=False, default="pending")
    # The one-time code is never stored: it is derived on demand as
    # HMAC(server secret, request id + salt) for display on the contact's
    # device, and checked against challenge_hash (HMAC of the code).
    challenge_salt: Mapped[str] = mapped_column(String(32), nullable=False)
    challenge_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    challenge_used: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    attempts: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=5)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class VerificationResponse(TimestampMixin, Base):
    __tablename__ = "verification_responses"
    __table_args__ = (
        CheckConstraint(_in("response", ("confirm", "deny")), name="ck_vresp_response"),
        UniqueConstraint("request_id", name="uq_vresp_request"),  # one answer per request
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    request_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("verification_requests.id", ondelete="CASCADE"), nullable=False
    )
    responder_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    response: Mapped[str] = mapped_column(String(8), nullable=False)
    channel: Mapped[str] = mapped_column(String(12), nullable=False, default="in_app")


# ── security, privacy, feedback, audit ──────────────────────────────────────


class SecurityEvent(TimestampMixin, Base):
    __tablename__ = "security_events"
    __table_args__ = (
        CheckConstraint(_in("severity", ("info", "warning", "critical")), name="ck_se_severity"),
        Index("ix_se_type_created", "event_type", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))  # no FK: survives user deletion
    event_type: Mapped[str] = mapped_column(String(60), nullable=False)
    severity: Mapped[str] = mapped_column(String(10), nullable=False, default="info")
    request_id: Mapped[str | None] = mapped_column(String(64))
    ip_prefix: Mapped[str | None] = mapped_column(String(64))
    detail: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)


FEEDBACK_TYPES = ("false_positive", "false_negative", "helpful", "not_helpful", "report_scam", "other")


class UserFeedback(TimestampMixin, Base):
    __tablename__ = "user_feedback"
    __table_args__ = (
        CheckConstraint(_in("feedback_type", FEEDBACK_TYPES), name="ck_fb_type"),
        CheckConstraint(_in("status", ("open", "triaged", "closed")), name="ck_fb_status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    case_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("analysis_cases.id", ondelete="SET NULL"))
    feedback_type: Mapped[str] = mapped_column(String(20), nullable=False)
    comment: Mapped[str | None] = mapped_column(String(1000))
    status: Mapped[str] = mapped_column(String(8), nullable=False, default="open")


class ContactMessage(TimestampMixin, Base):
    __tablename__ = "contact_messages"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    email: Mapped[str] = mapped_column(String(320), nullable=False)
    topic: Mapped[str] = mapped_column(String(40), nullable=False)
    message: Mapped[str] = mapped_column(String(3000), nullable=False)
    status: Mapped[str] = mapped_column(String(8), nullable=False, default="open")


PRIVACY_REQ_TYPES = ("export", "delete_account", "delete_all_analyses")
PRIVACY_REQ_STATUS = ("pending", "processing", "completed", "failed")


class PrivacyRequest(TimestampMixin, Base):
    __tablename__ = "privacy_requests"
    __table_args__ = (
        CheckConstraint(_in("request_type", PRIVACY_REQ_TYPES), name="ck_pr_type"),
        CheckConstraint(_in("status", PRIVACY_REQ_STATUS), name="ck_pr_status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    # Pseudonymous reference, no FK: the record of a completed deletion must
    # outlive the deleted account (accountability), but holds no personal data.
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    request_type: Mapped[str] = mapped_column(String(24), nullable=False)
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="pending")
    export_storage_key: Mapped[str | None] = mapped_column(String(255))
    export_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    detail: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)


class AuditLog(TimestampMixin, Base):
    """Append-only (UPDATE/DELETE blocked by a database trigger, see migration)."""

    __tablename__ = "audit_logs"
    __table_args__ = (Index("ix_audit_created", "created_at"), Index("ix_audit_actor", "actor_user_id"))

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))  # pseudonymous, no FK
    actor_role: Mapped[str | None] = mapped_column(String(40))
    action: Mapped[str] = mapped_column(String(60), nullable=False)
    target_type: Mapped[str | None] = mapped_column(String(40))
    target_id: Mapped[str | None] = mapped_column(String(64))
    request_id: Mapped[str | None] = mapped_column(String(64))
    ip_prefix: Mapped[str | None] = mapped_column(String(64))
    meta: Mapped[dict[str, Any]] = mapped_column("metadata", JSONB, nullable=False, default=dict)


class IdempotencyRecord(TimestampMixin, Base):
    __tablename__ = "idempotency_records"
    __table_args__ = (UniqueConstraint("user_id", "key", "scope", name="uq_idem"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    key: Mapped[str] = mapped_column(String(80), nullable=False)
    scope: Mapped[str] = mapped_column(String(80), nullable=False)  # method + route template
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    status_code: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    response_body: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


# ── research lab ─────────────────────────────────────────────────────────────


class DatasetVersion(TimestampMixin, Base):
    __tablename__ = "dataset_versions"
    __table_args__ = (UniqueConstraint("dataset_key", "version", name="uq_dataset_version"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    dataset_key: Mapped[str] = mapped_column(String(80), nullable=False)
    version: Mapped[str] = mapped_column(String(40), nullable=False)
    source: Mapped[str] = mapped_column(String(300), nullable=False)
    license: Mapped[str] = mapped_column(String(80), nullable=False)
    manifest_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    num_items: Mapped[int] = mapped_column(Integer, nullable=False)
    label_distribution: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    notes: Mapped[str | None] = mapped_column(Text)


class EvaluationRun(TimestampMixin, Base):
    __tablename__ = "evaluation_runs"
    __table_args__ = (CheckConstraint(_in("status", ("running", "completed", "failed")), name="ck_er_status"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    run_key: Mapped[str] = mapped_column(String(120), nullable=False, unique=True)
    dataset_version_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("dataset_versions.id", ondelete="SET NULL")
    )
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="running")
    seed: Mapped[int] = mapped_column(Integer, nullable=False)
    git_commit: Mapped[str | None] = mapped_column(String(40))
    config: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    environment: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class EvaluationMetric(TimestampMixin, Base):
    __tablename__ = "evaluation_metrics"
    __table_args__ = (Index("ix_em_run", "run_id"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    run_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("evaluation_runs.id", ondelete="CASCADE"), nullable=False
    )
    system: Mapped[str] = mapped_column(String(80), nullable=False)
    subset: Mapped[str] = mapped_column(String(80), nullable=False, default="all")
    metric: Mapped[str] = mapped_column(String(40), nullable=False)
    value: Mapped[float | None] = mapped_column(Float)
    ci_low: Mapped[float | None] = mapped_column(Float)
    ci_high: Mapped[float | None] = mapped_column(Float)
    n: Mapped[int] = mapped_column(Integer, nullable=False)


# ── serverless support (storage_backend="db", rate_limit_backend="db") ─────────


class StorageObject(Base):
    """AES-256-GCM encrypted object (same "BYN1" format as file storage); never plaintext."""

    __tablename__ = "storage_objects"

    key: Mapped[str] = mapped_column(String(255), primary_key=True)
    data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class RateLimitCounter(Base):
    __tablename__ = "rate_limit_counters"

    key: Mapped[str] = mapped_column(String(255), primary_key=True)
    window_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    count: Mapped[int] = mapped_column(Integer, nullable=False)
