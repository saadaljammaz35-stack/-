"""Durable job queue on PostgreSQL (FOR UPDATE SKIP LOCKED).

Why not Redis/Celery: the analysis_jobs table is already the source of truth
for progress, cancellation and auditing. Claiming rows with SKIP LOCKED gives
exactly-one-worker semantics, survives restarts, and needs no second broker to
keep consistent. Redis remains in use for rate limiting.

Retry policy: bounded by max_attempts; stale running jobs (no heartbeat) are
re-queued once and then failed - never retried forever.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, text, update
from sqlalchemy.orm import Session

from .models import AnalysisCase, AnalysisJob

TERMINAL = ("succeeded", "failed", "cancelled")


def now() -> datetime:
    return datetime.now(UTC)


def enqueue(
    db: Session,
    *,
    case: AnalysisCase,
    job_type: str,
    media_file_id: uuid.UUID | None = None,
    priority: int = 5,
    max_attempts: int = 2,
    timeout_seconds: int = 900,
) -> AnalysisJob:
    job = AnalysisJob(
        case_id=case.id,
        owner_id=case.owner_id,
        media_file_id=media_file_id,
        job_type=job_type,
        priority=priority,
        max_attempts=max_attempts,
        timeout_seconds=timeout_seconds,
    )
    db.add(job)
    db.flush()
    return job


def claim_next(db: Session, worker_id: str) -> AnalysisJob | None:
    row = db.execute(
        select(AnalysisJob)
        .where(AnalysisJob.status == "queued", AnalysisJob.run_after <= now())
        .order_by(AnalysisJob.priority, AnalysisJob.created_at)
        .with_for_update(skip_locked=True)
        .limit(1)
    ).scalar_one_or_none()
    if row is None:
        return None
    row.status = "running"
    row.locked_by = worker_id
    row.started_at = now()
    row.heartbeat_at = now()
    row.attempts = row.attempts + 1
    row.stage = "starting"
    db.flush()
    return row


def heartbeat(db: Session, job_id: uuid.UUID, *, progress: int | None = None, stage: str | None = None) -> bool:
    """Update liveness/progress. Returns True if cancellation was requested."""
    values: dict[str, object] = {"heartbeat_at": now()}
    if progress is not None:
        values["progress"] = max(0, min(100, int(progress)))
    if stage is not None:
        values["stage"] = stage[:40]
    db.execute(update(AnalysisJob).where(AnalysisJob.id == job_id).values(**values))
    cancel = db.execute(select(AnalysisJob.cancel_requested).where(AnalysisJob.id == job_id)).scalar_one_or_none()
    return bool(cancel)


def finish(db: Session, job: AnalysisJob, status: str, *, code: str | None = None, message: str | None = None) -> None:
    assert status in TERMINAL
    job.status = status
    job.finished_at = now()
    job.progress = 100 if status == "succeeded" else job.progress
    job.stage = status
    job.error_code = code
    job.error_message = (message or "")[:300] or None
    db.flush()


def recover_stale(db: Session, stale_after_seconds: int) -> int:
    """Re-queue (or fail) jobs whose worker stopped heart-beating."""
    cutoff = now() - timedelta(seconds=stale_after_seconds)
    result = db.execute(
        text(
            """
            UPDATE analysis_jobs
               SET status = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'queued' END,
                   error_code = CASE WHEN attempts >= max_attempts THEN 'worker_lost' ELSE error_code END,
                   error_message = CASE WHEN attempts >= max_attempts
                                        THEN 'processing stopped unexpectedly' ELSE error_message END,
                   finished_at = CASE WHEN attempts >= max_attempts THEN now() ELSE NULL END,
                   locked_by = NULL,
                   stage = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'requeued' END
             WHERE status = 'running' AND heartbeat_at < :cutoff
            """
        ),
        {"cutoff": cutoff},
    )
    return int(getattr(result, "rowcount", 0) or 0)
