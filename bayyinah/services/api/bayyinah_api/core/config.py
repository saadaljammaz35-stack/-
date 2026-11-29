"""Central configuration.

All settings come from environment variables (prefix BAYYINAH_) or a .env file.
Production refuses to start with development secrets, permissive CORS, the
in-memory rate limiter, or insecure cookies.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[4]
DEV_MARKER = "dev-only"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="BAYYINAH_",
        env_file=str(REPO_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    env: Literal["development", "test", "production"] = "development"
    app_name: str = "BAYYINAH"
    api_prefix: str = "/api/v1"
    public_base_url: str = "http://localhost:3000"

    # ── database / cache ────────────────────────────────────────────────
    database_url: str = "postgresql+psycopg://bayyinah:bayyinah-dev-only@localhost:5432/bayyinah"
    database_pool_size: int = 10
    database_statement_timeout_ms: int = 15000
    # Serverless hosts (e.g. Vercel functions): no connection pool kept between invocations.
    database_serverless: bool = False
    redis_url: str | None = "redis://localhost:6379/0"
    # "db" keeps fixed-window counters in PostgreSQL (for hosts without Redis).
    rate_limit_backend: Literal["redis", "db"] = "redis"

    # ── secrets ─────────────────────────────────────────────────────────
    # HMAC key for CSRF tokens, verification codes and session-token hashing.
    secret_key: str = Field(default="bayyinah-dev-only-secret-key-change-me-0123456789", min_length=32)
    # 32-byte base64 key that encrypts stored media at rest (local backend).
    storage_encryption_key: str = "ZGV2LW9ubHktc3RvcmFnZS1rZXktMzJieXRlcyEhISE="  # dev-only (32 bytes)

    # ── http ────────────────────────────────────────────────────────────
    cors_origins: list[str] = ["http://localhost:3000", "http://localhost:3001"]
    trusted_proxy_hops: int = 0
    cookie_secure: bool = False
    cookie_domain: str | None = None
    session_ttl_hours: int = 24 * 7
    session_idle_timeout_hours: int = 48
    expose_docs: bool = True

    # ── auth ────────────────────────────────────────────────────────────
    password_min_length: int = 10
    login_max_failures: int = 5
    login_lockout_minutes: int = 15
    admin_require_mfa: bool = True

    # ── storage ─────────────────────────────────────────────────────────
    # "db": AES-256-GCM encrypted objects inside PostgreSQL (small text/link content on serverless hosts).
    storage_backend: Literal["local", "s3", "db"] = "local"
    storage_local_root: Path = REPO_ROOT / "var" / "storage"
    s3_endpoint_url: str | None = None
    s3_bucket: str = "bayyinah-media"
    s3_region: str = "me-central-1"
    s3_access_key_id: str | None = None
    s3_secret_access_key: str | None = None
    s3_sse: Literal["AES256", "aws:kms", "none"] = "AES256"
    signed_url_ttl_seconds: int = 300
    temp_dir: Path = REPO_ROOT / "var" / "tmp"

    # ── upload limits (bytes / seconds / pixels) ────────────────────────
    max_audio_bytes: int = 50 * 1024 * 1024
    max_video_bytes: int = 200 * 1024 * 1024
    max_image_bytes: int = 20 * 1024 * 1024
    max_text_chars: int = 20_000
    max_url_chars: int = 4096
    max_audio_seconds: float = 600.0
    max_video_seconds: float = 300.0
    max_image_pixels: int = 40_000_000
    max_files_per_case: int = 6

    # ── retention / privacy ─────────────────────────────────────────────
    original_retention_hours: int = 24  # originals deleted after processing + this window
    result_retention_days: int = 90
    export_link_ttl_hours: int = 24

    # ── worker / jobs ───────────────────────────────────────────────────
    job_max_attempts: int = 2
    job_timeout_seconds: int = 900
    job_heartbeat_seconds: int = 10
    job_stale_after_seconds: int = 120
    worker_memory_limit_mb: int = 8192
    ffmpeg_timeout_seconds: int = 120
    ffmpeg_path: str = "ffmpeg"
    ffprobe_path: str = "ffprobe"

    # ── inference ───────────────────────────────────────────────────────
    inference_mode: Literal["cpu", "gpu", "remote"] = "cpu"
    # Serverless: run queued analysis jobs inside the API request instead of a separate worker.
    inline_jobs: bool = False
    # False on hosts without ffmpeg/ML models: audio/image/video analyses are refused with a clear error.
    media_analysis_enabled: bool = True
    # Shared secret for scheduled maintenance calls (Vercel Cron sends "Authorization: Bearer <CRON_SECRET>").
    cron_secret: str | None = None
    inference_threads: int = 4
    asr_model_id: str = "asr.whisper-small"
    remote_inference_url: str | None = None
    remote_inference_api_key: str | None = None
    remote_inference_allowed: bool = False  # requires explicit per-analysis user consent too

    # ── link shield ─────────────────────────────────────────────────────
    link_fetch_enabled: bool = False  # active fetching of user links is off by default
    link_external_lookups_enabled: bool = False  # RDAP etc. disclose the domain to third parties
    link_fetch_max_redirects: int = 5
    link_fetch_timeout_seconds: float = 6.0
    link_fetch_max_bytes: int = 512 * 1024
    google_safe_browsing_api_key: str | None = None
    urlhaus_auth_key: str | None = None

    # ── trust circle ────────────────────────────────────────────────────
    invite_code_ttl_hours: int = 72
    verification_ttl_minutes: int = 15
    verification_max_attempts: int = 5
    verification_requests_per_hour: int = 10

    # ── rate limits (requests per window) ───────────────────────────────
    rl_login_per_minute_ip: int = 20
    rl_login_per_15min_account: int = 10
    rl_register_per_hour_ip: int = 10
    rl_analyses_per_hour_user: int = 60
    rl_uploads_per_hour_user: int = 120
    rl_default_per_minute_user: int = 600

    # ── competition mode ────────────────────────────────────────────────
    demo_mode_enabled: bool = True

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, v: object) -> object:
        if isinstance(v, str):
            v = v.strip()
            if v.startswith("["):
                import json

                return json.loads(v)
            return [o.strip() for o in v.split(",") if o.strip()]
        return v

    @field_validator("database_url", mode="after")
    @classmethod
    def _psycopg_driver(cls, v: str) -> str:
        # Hosted PostgreSQL providers hand out postgres:// or postgresql:// URLs; SQLAlchemy must be told the driver.
        for prefix in ("postgres://", "postgresql://"):
            if v.startswith(prefix):
                return "postgresql+psycopg://" + v[len(prefix) :]
        return v

    @model_validator(mode="after")
    def _production_guards(self) -> Settings:
        if self.env != "production":
            return self
        problems: list[str] = []
        if DEV_MARKER in self.secret_key or len(self.secret_key) < 48:
            problems.append("BAYYINAH_SECRET_KEY must be a strong, non-development secret (>=48 chars)")
        if self.storage_backend in ("local", "db") and "ZGV2LW9ubHkt" in self.storage_encryption_key:
            problems.append("BAYYINAH_STORAGE_ENCRYPTION_KEY is the development key")
        if DEV_MARKER in self.database_url:
            problems.append("BAYYINAH_DATABASE_URL uses the development password")
        if not self.redis_url and self.rate_limit_backend == "redis":
            problems.append("BAYYINAH_REDIS_URL is required in production (or BAYYINAH_RATE_LIMIT_BACKEND=db)")
        if any(o == "*" for o in self.cors_origins):
            problems.append("wildcard CORS origin is not allowed in production")
        if not self.cookie_secure:
            problems.append("BAYYINAH_COOKIE_SECURE must be true in production")
        if self.expose_docs:
            problems.append("BAYYINAH_EXPOSE_DOCS must be false in production")
        if problems:
            raise ValueError("unsafe production configuration: " + "; ".join(problems))
        return self

    @property
    def is_test(self) -> bool:
        return self.env == "test"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
