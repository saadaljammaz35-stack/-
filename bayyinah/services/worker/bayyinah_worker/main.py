"""BAYYINAH worker: claims jobs from PostgreSQL and runs the analysis pipeline.

python -m bayyinah_worker.main          # run forever
python -m bayyinah_worker.main --once   # drain the queue once (tests, CI)
"""

from __future__ import annotations

import argparse
import os
import signal
import socket
import time
import uuid
from contextlib import ExitStack
from dataclasses import asdict
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select

from bayyinah_ai.core.media import Limits, ffprobe, summarize_probe
from bayyinah_ai.core.types import EngineOutput, Status
from bayyinah_ai.fusion.engine import Context, fuse
from bayyinah_api.core import queue
from bayyinah_api.core.config import get_settings
from bayyinah_api.core.db import session_scope
from bayyinah_api.core.logging import configure_logging, get_logger
from bayyinah_api.core.models import (
    AnalysisCase,
    AnalysisJob,
    AnalysisResult,
    EvidenceItem,
    IdempotencyRecord,
    MediaFile,
    PrivacyRequest,
)
from bayyinah_api.core.storage import get_storage
from bayyinah_api.services.analyses import delete_case_data
from bayyinah_api.services.results import persist_dict
from bayyinah_api.services.trust import identity_status_for_case

from .executor import Executor, InlineExecutor

log = get_logger("bayyinah.worker")
_stop = False


def _handle_stop(*_: Any) -> None:
    global _stop
    _stop = True


def _now() -> datetime:
    return datetime.now(UTC)


class Worker:
    def __init__(self) -> None:
        self.settings = get_settings()
        self.id = f"{socket.gethostname()}:{os.getpid()}:{uuid.uuid4().hex[:6]}"
        self.executor: Executor | InlineExecutor = (
            InlineExecutor() if self.settings.inline_jobs else Executor(self.settings.worker_memory_limit_mb)
        )
        self.last_sweep = 0.0

    # ── media analysis ──────────────────────────────────────────────────
    def _payload(self, stack: ExitStack, media: MediaFile) -> dict[str, Any]:
        s = self.settings
        base: dict[str, Any] = {"kind": media.kind, "sha256": media.sha256, "mime": media.mime_type}
        storage = get_storage()
        if media.kind in ("text", "link"):
            base["text"] = storage.read_bytes(media.storage_key or "").decode("utf-8")
            return base
        path = stack.enter_context(storage.open_local(media.storage_key or ""))
        base["path"] = str(path)
        base["max_pixels"] = s.max_image_pixels
        base["max_seconds"] = s.max_audio_seconds if media.kind == "audio" else s.max_video_seconds
        base["bit_rate"] = (media.media_metadata or {}).get("bit_rate")
        if media.kind == "video":
            base["probe"] = asdict(summarize_probe(ffprobe(path, Limits(memory_mb=1024, cpu_seconds=30, timeout_seconds=30))))
        return base

    def run_media_job(self, job_id: uuid.UUID) -> None:
        with session_scope() as db:
            job = db.get(AnalysisJob, job_id)
            media = db.get(MediaFile, job.media_file_id) if job and job.media_file_id else None
            case = db.get(AnalysisCase, job.case_id) if job else None
            if job is None or case is None or media is None:
                return
            if case.status == "queued":
                case.status = "processing"
            timeout = job.timeout_seconds
            if media.storage_state != "stored":
                queue.finish(db, job, "failed", code="input_deleted", message="the input was deleted before analysis")
                self._maybe_fuse(db, case)
                return
        with ExitStack() as stack:
            try:
                with session_scope() as db:
                    payload = self._payload(stack, db.get(MediaFile, media.id))
            except Exception as exc:
                with session_scope() as db:
                    job = db.get(AnalysisJob, job_id)
                    queue.finish(db, job, "failed", code="input_unreadable", message=type(exc).__name__)
                    self._maybe_fuse(db, db.get(AnalysisCase, job.case_id))
                return

            def on_progress(pct: int, stage: str) -> bool:
                with session_scope() as db:
                    return queue.heartbeat(db, job_id, progress=min(pct, 99), stage=stage)

            result = self.executor.run(payload, timeout_s=timeout, on_progress=on_progress,
                                       heartbeat_s=self.settings.job_heartbeat_seconds)  # fmt: skip

        with session_scope() as db:
            job = db.get(AnalysisJob, job_id)
            case = db.get(AnalysisCase, job.case_id) if job else None
            media = db.get(MediaFile, job.media_file_id) if job else None
            if job is None or case is None:  # deleted while running: discard outputs
                return
            if result.status == "ok":
                for item in result.outputs or []:
                    persist_dict(db, case, media, job, item["output"], item["artifacts"])
                queue.finish(db, job, "succeeded")
            elif result.status == "cancelled":
                queue.finish(db, job, "cancelled")
            else:
                retry = job.attempts < job.max_attempts and result.status in ("crashed",)
                if retry:
                    job.status, job.stage, job.locked_by = "queued", "requeued", None
                    job.run_after = _now() + timedelta(seconds=10)
                else:
                    queue.finish(db, job, "failed", code=result.error_code, message=result.error_message)
            log.info("job_finished", extra={"job_id": str(job.id), "status": job.status, "kind": media.kind if media else None})
            self._maybe_fuse(db, case)

    # ── fusion ──────────────────────────────────────────────────────────
    def _maybe_fuse(self, db: Any, case: AnalysisCase | None) -> None:
        if case is None:
            return
        db.refresh(case, with_for_update=True)
        jobs = db.execute(select(AnalysisJob).where(AnalysisJob.case_id == case.id)).scalars().all()
        media_jobs = [j for j in jobs if j.job_type == "analyze_media"]
        if any(j.status in ("queued", "running") for j in media_jobs):
            return
        if all(j.status == "cancelled" for j in media_jobs):
            case.status = "cancelled"
            return
        if not any(j.job_type == "fuse_case" and j.status in ("queued", "running") for j in jobs):
            queue.enqueue(db, case=case, job_type="fuse_case", priority=1)

    def run_fuse_job(self, job_id: uuid.UUID) -> None:
        with session_scope() as db:
            job = db.get(AnalysisJob, job_id)
            case = db.get(AnalysisCase, job.case_id) if job else None
            if job is None or case is None:
                return
            results = db.execute(select(AnalysisResult).where(AnalysisResult.case_id == case.id,
                                                              AnalysisResult.engine != "fusion")).scalars().all()  # fmt: skip
            signals = [EngineOutput.signal_from_dict(s) for r in results for s in (r.result or {}).get("signals", [])]
            codes = {c for (c,) in db.execute(select(EvidenceItem.code).where(EvidenceItem.case_id == case.id,
                                                                             EvidenceItem.engine != "fusion"))}  # fmt: skip
            media = db.execute(select(MediaFile).where(MediaFile.case_id == case.id)).scalars().all()
            kinds = []
            for m in media:
                has_links = any(r.engine == "link" and r.media_file_id == m.id and r.status != Status.NOT_APPLICABLE.value
                                for r in results)  # fmt: skip
                has_audio = bool((m.media_metadata or {}).get("audio"))
                kinds.append({"kind": m.kind, "has_audio": has_audio, "has_links": has_links})
            ctx = Context(kinds=kinds, indicators=codes, identity_status=identity_status_for_case(db, case.id))
            summary = fuse(signals, ctx)
            for old in db.execute(select(AnalysisResult).where(AnalysisResult.case_id == case.id,
                                                               AnalysisResult.engine == "fusion")).scalars():  # fmt: skip
                db.delete(old)
            db.add(AnalysisResult(case_id=case.id, owner_id=case.owner_id, job_id=job.id, engine="fusion",
                                  engine_version=summary["engine_version"], status="ok", result=summary))  # fmt: skip
            media_jobs = db.execute(select(AnalysisJob).where(AnalysisJob.case_id == case.id,
                                                              AnalysisJob.job_type == "analyze_media")).scalars().all()  # fmt: skip
            all_failed = media_jobs and all(j.status == "failed" for j in media_jobs)
            case.summary = summary
            case.risk_level = summary["decision"]["level"]
            case.status = "failed" if all_failed else "completed"
            case.completed_at = case.completed_at or _now()
            delete_after = _now() + timedelta(hours=self.settings.original_retention_hours)
            for m in media:
                if m.storage_state == "stored" and m.original_delete_after is None:
                    m.original_delete_after = delete_after
            queue.finish(db, job, "succeeded")
            log.info("case_fused", extra={"case_id": str(case.id), "level": case.risk_level})

    # ── retention ───────────────────────────────────────────────────────
    def sweep(self) -> dict[str, int]:
        counts = {"originals": 0, "cases": 0, "exports": 0, "idempotency": 0}
        now = _now()
        storage = get_storage()
        with session_scope() as db:
            for m in db.execute(select(MediaFile).where(MediaFile.storage_state == "stored",
                                                        MediaFile.original_delete_after < now).limit(500)).scalars():  # fmt: skip
                if m.storage_key:
                    storage.delete(m.storage_key)
                m.storage_state = "deleted"
                m.original_deleted_at = now
                counts["originals"] += 1
            for c in db.execute(select(AnalysisCase).where(AnalysisCase.retention_until < now).limit(200)).scalars():
                delete_case_data(db, c)
                counts["cases"] += 1
            for r in db.execute(select(PrivacyRequest).where(PrivacyRequest.export_expires_at < now,
                                                             PrivacyRequest.export_storage_key.is_not(None))).scalars():  # fmt: skip
                storage.delete(r.export_storage_key)
                r.export_storage_key = None
                counts["exports"] += 1
            for i in db.execute(select(IdempotencyRecord).where(IdempotencyRecord.expires_at < now).limit(1000)).scalars():
                db.delete(i)
                counts["idempotency"] += 1
        if any(counts.values()):
            log.info("retention_sweep", extra=counts)
        return counts

    # ── loop ────────────────────────────────────────────────────────────
    def tick(self) -> bool:
        if time.monotonic() - self.last_sweep > 300:
            self.last_sweep = time.monotonic()
            with session_scope() as db:
                n = queue.recover_stale(db, self.settings.job_stale_after_seconds)
                if n:
                    log.warning("stale_jobs_recovered", extra={"count": n})
            self.sweep()
        with session_scope() as db:
            job = queue.claim_next(db, self.id)
            claimed = (job.id, job.job_type) if job else None
        if not claimed:
            return False
        job_id, job_type = claimed
        try:
            if job_type == "analyze_media":
                self.run_media_job(job_id)
            else:
                self.run_fuse_job(job_id)
        except Exception as exc:
            log.error("job_crashed", extra={"job_id": str(job_id), "error_type": type(exc).__name__})
            with session_scope() as db:
                job = db.get(AnalysisJob, job_id)
                if job and job.status == "running":
                    queue.finish(db, job, "failed", code="internal_error", message=type(exc).__name__)
                    self._maybe_fuse(db, db.get(AnalysisCase, job.case_id))
        return True


def process_inline(max_seconds: float = 25.0) -> int:
    """Serverless mode: drain queued jobs inside the current request, bounded in time.

    Maintenance (retention sweep) runs from the scheduled /internal/sweep call, not per request.
    """
    w = Worker()
    w.last_sweep = time.monotonic()
    deadline = time.monotonic() + max_seconds
    done = 0
    while time.monotonic() < deadline and w.tick():
        done += 1
    return done


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--once", action="store_true", help="process until the queue is empty, then exit")
    args = parser.parse_args()
    configure_logging()
    signal.signal(signal.SIGTERM, _handle_stop)
    signal.signal(signal.SIGINT, _handle_stop)
    w = Worker()
    log.info("worker_started", extra={"worker_id": w.id})
    idle = 0
    while not _stop:
        worked = w.tick()
        if args.once and not worked:
            idle += 1
            if idle >= 2:
                break
            continue
        if not worked:
            time.sleep(1.0)
    w.executor.kill()
    log.info("worker_stopped")


if __name__ == "__main__":
    main()
