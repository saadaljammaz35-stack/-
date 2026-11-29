"""Analysis case lifecycle: create -> add inputs -> start -> (worker) -> report -> delete."""

from __future__ import annotations

import os
import tempfile
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, BinaryIO
from urllib.parse import urlsplit

from sqlalchemy import select
from sqlalchemy.orm import Session

from bayyinah_ai.core.media import (
    Limits,
    MediaError,
    ProbeSummary,
    count_packets,
    decode_audio,
    ffprobe,
    summarize_probe,
    validate_streams,
)

from ..core.audit import audit, security_event
from ..core.config import get_settings
from ..core.errors import Conflict, Forbidden, NotFound, PayloadTooLarge, Unprocessable, UnsupportedMedia
from ..core.files import FileRejected, accepts, detect, sanitize_filename
from ..core.models import AnalysisCase, AnalysisJob, AnalysisResult, ConsentRecord, MediaFile
from ..core.queue import enqueue
from ..core.storage import copy_stream_limited, get_storage
from ..http.deps import Principal

CONSENT_VERSION = "2026-11"


def get_owned_case(db: Session, principal: Principal, case_id: uuid.UUID, *, lock: bool = False) -> AnalysisCase:
    """Object-level authorisation: a case is visible only to its owner (404 otherwise)."""
    q = select(AnalysisCase).where(AnalysisCase.id == case_id, AnalysisCase.owner_id == principal.id)
    if lock:
        q = q.with_for_update()
    case = db.execute(q).scalar_one_or_none()
    if case is None:
        raise NotFound("analysis not found")
    return case


def create_case(db: Session, principal: Principal, kind: str, title: str | None, allow_remote: bool) -> AnalysisCase:
    prof = principal.user.profile
    if prof.is_minor and prof.guardian_consent_at is None:
        raise Forbidden("guardian consent is required before analysing content", code="guardian_consent_required")
    settings = get_settings()
    if allow_remote and not (settings.remote_inference_allowed and settings.remote_inference_url):
        raise Unprocessable("remote inference is not configured on this server", code="remote_not_configured")
    consent = ConsentRecord(user_id=principal.id, consent_type="media_processing", version=CONSENT_VERSION, granted=True,
                            context={"kind": kind, "remote_inference": allow_remote})  # fmt: skip
    db.add(consent)
    db.flush()
    case = AnalysisCase(owner_id=principal.id, kind=kind, title=(title or None), consent_record_id=consent.id,
                        allow_remote_inference=allow_remote)  # fmt: skip
    db.add(case)
    db.flush()
    audit(db, "analysis.create", actor_id=principal.id, target_type="analysis", target_id=case.id, meta={"kind": kind})
    return case


def _require_draft(case: AnalysisCase) -> None:
    if case.status != "draft":
        raise Conflict("inputs can only be added before the analysis starts", code="analysis_not_draft")


def _media_count(db: Session, case: AnalysisCase) -> int:
    return len(db.execute(select(MediaFile.id).where(MediaFile.case_id == case.id)).all())


def _check_not_truncated(path: Path, kind: str, probe: ProbeSummary) -> float | None:
    """Headers can claim any duration. Compare the claim with what can actually be read.

    Returns the measured duration for audio whose container carries none."""
    claimed = probe.duration or 0.0
    if kind == "audio":
        s = get_settings()
        if claimed <= 0:  # no duration in the header: measure the whole file, enforcing the limit
            audio = decode_audio(
                path, max_seconds=s.max_audio_seconds + 1, limits=Limits(memory_mb=1536, cpu_seconds=60, timeout_seconds=60)
            )
            readable = len(audio) / 16000
            if readable < 0.25:
                raise MediaError("media_truncated", "the file is truncated or contains too little audio")
            if readable > s.max_audio_seconds:
                raise MediaError("duration_exceeded", f"media is longer than the {int(s.max_audio_seconds)}s limit")
            return readable
        window = min(claimed, 30.0)
        audio = decode_audio(path, max_seconds=30.0, limits=Limits(memory_mb=1024, cpu_seconds=30, timeout_seconds=30))
        readable = len(audio) / 16000
        if readable < 0.25 or readable < 0.9 * window:
            raise MediaError("media_truncated", "the file is truncated or contains too little audio")
        return None
    else:
        fps = (probe.video_streams[0].get("fps") or 0) if probe.video_streams else 0
        packets = count_packets(path, "v:0", seconds=5.0)
        expected = fps * min(claimed, 5.0)
        if packets < 2 or (expected >= 4 and packets < 0.5 * expected):
            raise MediaError("media_truncated", "the video is truncated or contains too few frames")
    return None


def ingest_upload(db: Session, principal: Principal, case: AnalysisCase, stream: BinaryIO, filename: str | None) -> MediaFile:
    _require_draft(case)
    s = get_settings()
    if _media_count(db, case) >= s.max_files_per_case:
        raise Conflict(f"a case holds at most {s.max_files_per_case} inputs", code="too_many_inputs")
    if case.kind in ("text", "link"):
        raise Unprocessable("this analysis type takes text or a link, not a file", code="wrong_input_type")

    head = stream.read(64)
    try:
        detected = detect(head)
    except FileRejected as exc:
        security_event(db, "upload_rejected", severity="warning", user_id=principal.id, detail={"reason": exc.code})
        db.commit()
        raise UnsupportedMedia(str(exc), code=exc.code) from exc
    if detected is None:
        security_event(db, "upload_rejected", user_id=principal.id, detail={"reason": "unknown_signature"})
        db.commit()
        raise UnsupportedMedia("unsupported or unrecognised file format", code="unsupported_format")

    if case.kind == "case":
        kind = "image" if detected.family == "image" else ("audio" if detected.family == "audio" else "video")
    else:
        kind = case.kind
    if not accepts(detected, kind):
        if detected.family == "audio_or_video" and case.kind == "case":
            kind = "video"
        else:
            raise UnsupportedMedia(f"a {detected.fmt} file cannot be used for {kind} analysis", code="kind_mismatch")
    limit = {"audio": s.max_audio_bytes, "video": s.max_video_bytes, "image": s.max_image_bytes}[kind]

    s.temp_dir.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=s.temp_dir, prefix="up-")
    tmp = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as out:
            out.write(head)
            try:
                size, _ = copy_stream_limited(stream, out, limit - len(head))
            except ValueError as exc:
                security_event(db, "upload_too_large", user_id=principal.id, detail={"kind": kind})
                db.commit()
                raise PayloadTooLarge(f"file exceeds the {limit // (1024 * 1024)} MB limit for {kind}") from exc
        size += len(head)
        import hashlib

        hasher = hashlib.sha256()
        with tmp.open("rb") as fh:  # streamed: bounded memory for large videos
            while chunk := fh.read(1024 * 1024):
                hasher.update(chunk)
        sha = hasher.hexdigest()
        meta: dict[str, Any] = {}
        duration = width = height = None
        if kind in ("audio", "video"):
            try:
                probe = summarize_probe(ffprobe(tmp, Limits(memory_mb=1024, cpu_seconds=30, timeout_seconds=30)))
                # an audio-or-video container (mp4/ogg/webm) may be either: decide from streams
                if case.kind == "case" and detected.family == "audio_or_video":
                    kind = "video" if probe.has_video else "audio"
                max_s = s.max_audio_seconds if kind == "audio" else s.max_video_seconds
                validate_streams(probe, kind, max_s)
                measured = _check_not_truncated(tmp, kind, probe)
            except MediaError as exc:
                security_event(db, "upload_rejected", user_id=principal.id, detail={"reason": exc.code})
                db.commit()
                raise UnsupportedMedia(str(exc), code=exc.code) from exc
            duration = probe.duration or measured
            meta = {"format": probe.format_name, "bit_rate": probe.bit_rate, "audio": probe.audio_streams,
                    "video": probe.video_streams, "tags": probe.tags}  # fmt: skip
            if probe.video_streams:
                width, height = probe.video_streams[0].get("width"), probe.video_streams[0].get("height")
        else:
            from PIL import Image

            Image.MAX_IMAGE_PIXELS = s.max_image_pixels
            try:
                with Image.open(tmp) as im:
                    width, height = im.size
                    if width * height > s.max_image_pixels:
                        raise UnsupportedMedia("image dimensions exceed the limit", code="image_too_large")
                    im.verify()
                    fmt_ok = (im.format or "").lower() in {"jpeg", "png", "webp"}
            except UnsupportedMedia:
                raise
            except Exception as exc:
                raise UnsupportedMedia("the image could not be decoded", code="image_unreadable") from exc
            if not fmt_ok:
                raise UnsupportedMedia("unsupported image format", code="unsupported_format")
            meta = {"format": detected.fmt}

        media = MediaFile(case_id=case.id, owner_id=principal.id, kind=kind, mime_type=detected.mime,
                          detected_format=detected.fmt, original_filename=sanitize_filename(filename),
                          size_bytes=size, sha256=sha, duration_seconds=duration, width=width, height=height,
                          media_metadata=meta)  # fmt: skip
        db.add(media)
        db.flush()
        key = f"media/{principal.id}/{media.id}/original"
        get_storage().put_file(key, tmp)
        media.storage_key = key
        media.storage_state = "stored"
        audit(db, "analysis.upload", actor_id=principal.id, target_type="media", target_id=media.id,
              meta={"kind": kind, "format": detected.fmt, "size": size})  # fmt: skip
        return media
    finally:
        tmp.unlink(missing_ok=True)


def add_content(db: Session, principal: Principal, case: AnalysisCase, kind: str, value: str) -> MediaFile:
    _require_draft(case)
    s = get_settings()
    if case.kind not in (kind, "case"):
        raise Unprocessable(f"this analysis does not accept {kind} input", code="wrong_input_type")
    if _media_count(db, case) >= s.max_files_per_case:
        raise Conflict(f"a case holds at most {s.max_files_per_case} inputs", code="too_many_inputs")
    value = value.strip()
    if kind == "text" and len(value) > s.max_text_chars:
        raise PayloadTooLarge(f"text longer than {s.max_text_chars} characters")
    if kind == "link":
        if len(value) > s.max_url_chars or any(c.isspace() for c in value):
            raise Unprocessable("provide a single link without spaces", code="invalid_link")
        try:
            urlsplit(value if "://" in value or value.startswith(("javascript:", "data:")) else "http://" + value)
        except ValueError as exc:
            raise Unprocessable("the link could not be parsed", code="invalid_link") from exc
    data = value.encode("utf-8")
    import hashlib

    media = MediaFile(case_id=case.id, owner_id=principal.id, kind=kind, mime_type="text/plain; charset=utf-8",
                      detected_format=kind, size_bytes=len(data), sha256=hashlib.sha256(data).hexdigest(),
                      media_metadata={"characters": len(value)})  # fmt: skip
    db.add(media)
    db.flush()
    key = f"media/{principal.id}/{media.id}/content"
    get_storage().put_bytes(key, data)
    media.storage_key = key
    media.storage_state = "stored"
    audit(db, "analysis.content", actor_id=principal.id, target_type="media", target_id=media.id, meta={"kind": kind})
    return media


def start_case(db: Session, principal: Principal, case: AnalysisCase) -> list[AnalysisJob]:
    s = get_settings()
    if case.status != "draft":
        raise Conflict("analysis already started", code="analysis_not_draft")
    media = db.execute(select(MediaFile).where(MediaFile.case_id == case.id)).scalars().all()
    if not media:
        raise Unprocessable("add at least one input before starting", code="no_inputs")
    jobs = [
        enqueue(db, case=case, job_type="analyze_media", media_file_id=m.id, max_attempts=s.job_max_attempts,
                timeout_seconds=s.job_timeout_seconds)
        for m in media
    ]  # fmt: skip
    now = datetime.now(UTC)
    case.status = "queued"
    case.started_at = now
    case.retention_until = now + timedelta(days=s.result_retention_days)
    audit(db, "analysis.start", actor_id=principal.id, target_type="analysis", target_id=case.id, meta={"inputs": len(media)})
    return jobs


def cancel_case(db: Session, principal: Principal, case: AnalysisCase) -> None:
    if case.status not in ("queued", "processing"):
        raise Conflict("only queued or running analyses can be cancelled", code="not_cancellable")
    jobs = db.execute(select(AnalysisJob).where(AnalysisJob.case_id == case.id).with_for_update()).scalars().all()
    now = datetime.now(UTC)
    running = False
    for j in jobs:
        if j.status == "queued":
            j.status, j.stage, j.finished_at = "cancelled", "cancelled", now
        elif j.status == "running":
            j.cancel_requested = True
            running = True
    if not running:
        case.status = "cancelled"
    audit(db, "analysis.cancel", actor_id=principal.id, target_type="analysis", target_id=case.id)


def delete_case_data(db: Session, case: AnalysisCase) -> None:
    """Remove every stored object for the case, then the rows (cascade)."""
    storage = get_storage()
    for m in db.execute(select(MediaFile).where(MediaFile.case_id == case.id)).scalars():
        storage.delete_prefix(f"media/{case.owner_id}/{m.id}")
    storage.delete_prefix(f"results/{case.owner_id}/{case.id}")
    db.delete(case)


def delete_case(db: Session, principal: Principal, case: AnalysisCase) -> None:
    running = (
        db.execute(select(AnalysisJob).where(AnalysisJob.case_id == case.id, AnalysisJob.status == "running").with_for_update())
        .scalars()
        .all()
    )
    for j in running:  # worker sees the flag and stops; its writes then target a deleted case and are discarded
        j.cancel_requested = True
    audit(db, "analysis.delete", actor_id=principal.id, target_type="analysis", target_id=case.id)
    delete_case_data(db, case)


def results_for_case(db: Session, case: AnalysisCase) -> list[AnalysisResult]:
    return list(db.execute(select(AnalysisResult).where(AnalysisResult.case_id == case.id)
                           .order_by(AnalysisResult.created_at)).scalars())  # fmt: skip
