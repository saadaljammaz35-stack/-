"""BAYYINAH API - FastAPI application factory."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware

from .core.config import get_settings
from .core.db import session_scope
from .core.errors import install_error_handlers
from .core.logging import configure_logging, get_logger
from .http.middleware import RequestContextMiddleware
from .http.routes import admin, analyses, auth, demo, system, trust

log = get_logger("bayyinah.api")
VERSION = "1.0.0"


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    try:
        with session_scope() as db:
            admin.sync_registry(db, deep=False)
        log.info("model_registry_synced")
    except Exception as exc:  # the API must still start (e.g. before migrations in CI)
        log.warning("model_registry_sync_skipped", extra={"error_type": type(exc).__name__})
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging()
    app = FastAPI(
        title="BAYYINAH API",
        version=VERSION,
        description=(
            "BAYYINAH - Multimodal AI Fraud & Deepfake Defense System. Truth Before Trust.\n\n"
            "Authentication: web clients use an httpOnly session cookie plus the X-CSRF-Token header on unsafe "
            "methods; mobile clients use `Authorization: Bearer <token>`. All analysis objects are owner-scoped."
        ),
        openapi_url=f"{settings.api_prefix}/openapi.json" if settings.expose_docs else None,
        docs_url="/api/docs" if settings.expose_docs else None,
        redoc_url=None,
        lifespan=lifespan,
    )
    install_error_handlers(app)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["content-type", "authorization", "x-csrf-token", "idempotency-key", "x-filename", "x-request-id"],
        expose_headers=["x-request-id", "retry-after"],
        max_age=600,
    )
    app.add_middleware(
        RequestContextMiddleware,
        max_body_bytes=max(settings.max_video_bytes, settings.max_audio_bytes, settings.max_image_bytes) + 1024 * 1024,
        trusted_proxy_hops=settings.trusted_proxy_hops,
    )
    if settings.inline_jobs:
        # Serverless hosts have no long-running worker: run queued jobs before answering.
        @app.middleware("http")
        async def _run_queued_jobs(request: Request, call_next):  # type: ignore[no-untyped-def]
            response = await call_next(request)
            if request.method in ("POST", "PATCH", "DELETE") and response.status_code < 400:
                from bayyinah_worker.main import process_inline

                try:
                    await run_in_threadpool(process_inline)
                except Exception as exc:  # the request itself already succeeded
                    log.warning("inline_jobs_failed", extra={"error_type": type(exc).__name__})
            return response

    api = APIRouter(prefix=settings.api_prefix)
    for r in (system.router, auth.router, analyses.router, analyses.jobs_router, trust.router, admin.router, demo.router):
        api.include_router(r)
    app.include_router(api)
    return app


app = create_app()
