"""Hardened wrappers around FFmpeg/ffprobe.

Media decoders are the largest attack surface in this system, so every call:
* passes an argument list (never a shell string),
* restricts FFmpeg to local file/pipe protocols (no http, rtmp, concat
  playlists or other network/side-channel protocols),
* runs under `prlimit` (address-space, CPU-seconds, output-file-size and
  open-file limits) and a wall-clock timeout,
* reads untrusted input only from a path BAYYINAH generated itself.
In production the worker container additionally has no network egress except
to the database and object storage (see infrastructure/docker).
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

FFMPEG = os.environ.get("BAYYINAH_FFMPEG_PATH", "ffmpeg")
FFPROBE = os.environ.get("BAYYINAH_FFPROBE_PATH", "ffprobe")
PROTOCOLS = "file,pipe"

AUDIO_CODECS = {
    "mp3", "mp3float", "aac", "opus", "vorbis", "flac", "alac", "amr_nb", "amr_wb",
    "pcm_s16le", "pcm_s24le", "pcm_s32le", "pcm_f32le", "pcm_u8", "pcm_s16be", "pcm_mulaw", "pcm_alaw",
}  # fmt: skip
VIDEO_CODECS = {"h264", "hevc", "vp8", "vp9", "av1", "mpeg4", "mjpeg", "h263", "prores", "theora"}


class MediaError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class Limits:
    memory_mb: int = 2048
    cpu_seconds: int = 180
    max_output_mb: int = 1024
    timeout_seconds: int = 120


def _wrap(cmd: list[str], limits: Limits) -> list[str]:
    prlimit = shutil.which("prlimit")
    if not prlimit:
        return cmd
    return [
        prlimit,
        f"--as={limits.memory_mb * 1024 * 1024}",
        f"--cpu={limits.cpu_seconds}",
        f"--fsize={limits.max_output_mb * 1024 * 1024}",
        "--nofile=64",
        "--",
        *cmd,
    ]


def run_limited(cmd: list[str], limits: Limits, *, stdout_limit: int | None = None) -> subprocess.CompletedProcess[bytes]:
    try:
        proc = subprocess.run(
            _wrap(cmd, limits),
            stdin=subprocess.DEVNULL,
            capture_output=True,
            timeout=limits.timeout_seconds,
            check=False,
            env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "LC_ALL": "C"},
        )
    except subprocess.TimeoutExpired as exc:
        raise MediaError("media_timeout", "media processing exceeded the time limit") from exc
    if stdout_limit is not None and len(proc.stdout) > stdout_limit:
        raise MediaError("media_too_large", "decoded media exceeds the processing limit")
    return proc


def ffprobe(path: Path, limits: Limits | None = None) -> dict[str, Any]:
    limits = limits or Limits(memory_mb=1024, cpu_seconds=30, timeout_seconds=30)
    proc = run_limited(
        [
            FFPROBE, "-v", "error", "-protocol_whitelist", PROTOCOLS,
            "-print_format", "json", "-show_format", "-show_streams", "-i", str(path),
        ],
        limits,
    )  # fmt: skip
    if proc.returncode != 0:
        raise MediaError("media_unreadable", "the file could not be parsed as media")
    try:
        return json.loads(proc.stdout.decode("utf-8", errors="replace"))
    except json.JSONDecodeError as exc:
        raise MediaError("media_unreadable", "media metadata could not be parsed") from exc


@dataclass(frozen=True)
class ProbeSummary:
    format_name: str
    duration: float | None
    bit_rate: int | None
    audio_streams: list[dict[str, Any]]
    video_streams: list[dict[str, Any]]
    other_streams: int
    tags: dict[str, str]

    @property
    def has_audio(self) -> bool:
        return bool(self.audio_streams)

    @property
    def has_video(self) -> bool:
        return bool(self.video_streams)


# Tags that can carry location or personal data are not retained.
_DROP_TAG_PARTS = ("location", "gps", "xyz", "latitude", "longitude", "author", "artist", "comment", "description")


def summarize_probe(info: dict[str, Any]) -> ProbeSummary:
    fmt = info.get("format") or {}
    audio, video, other = [], [], 0
    for st in info.get("streams") or []:
        kind = st.get("codec_type")
        if kind == "audio":
            audio.append(
                {
                    "codec": st.get("codec_name"),
                    "sample_rate": int(st.get("sample_rate") or 0) or None,
                    "channels": st.get("channels"),
                    "bit_rate": int(st.get("bit_rate")) if str(st.get("bit_rate", "")).isdigit() else None,
                }
            )
        elif kind == "video":
            if (st.get("disposition") or {}).get("attached_pic"):
                other += 1  # cover art is not video content
                continue
            rate = st.get("avg_frame_rate") or "0/1"
            try:
                num, den = (int(x) for x in rate.split("/"))
                fps = num / den if den else None
            except ValueError:
                fps = None
            rotation = None
            for sd in st.get("side_data_list") or []:
                if "rotation" in sd:
                    rotation = sd.get("rotation")
            video.append(
                {
                    "codec": st.get("codec_name"),
                    "width": st.get("width"),
                    "height": st.get("height"),
                    "fps": round(fps, 3) if fps else None,
                    "rotation": rotation,
                    "pix_fmt": st.get("pix_fmt"),
                }
            )
        else:
            other += 1
    tags = {
        str(k)[:60]: str(v)[:120]
        for k, v in (fmt.get("tags") or {}).items()
        if not any(p in str(k).lower() for p in _DROP_TAG_PARTS)
    }
    duration = fmt.get("duration")
    br = fmt.get("bit_rate")
    return ProbeSummary(
        format_name=str(fmt.get("format_name", "")),
        duration=float(duration) if duration not in (None, "N/A") else None,
        bit_rate=int(br) if str(br or "").isdigit() else None,
        audio_streams=audio,
        video_streams=video,
        other_streams=other,
        tags=tags,
    )


def count_packets(path: Path, stream: str, seconds: float = 5.0, limits: Limits | None = None) -> int:
    """Demux (no decode) the first seconds of a stream and count packets.

    Headers can claim any duration; a truncated or forged file has headers but
    no media packets. This catches it cheaply.
    """
    limits = limits or Limits(memory_mb=1024, cpu_seconds=30, timeout_seconds=30)
    proc = run_limited(
        [
            FFPROBE, "-v", "error", "-protocol_whitelist", PROTOCOLS, "-select_streams", stream,
            "-read_intervals", f"%+{seconds}", "-count_packets", "-show_entries", "stream=nb_read_packets",
            "-of", "json", "-i", str(path),
        ],
        limits,
    )  # fmt: skip
    if proc.returncode != 0:
        return 0
    try:
        streams = json.loads(proc.stdout.decode("utf-8", errors="replace")).get("streams") or []
        return int(streams[0].get("nb_read_packets") or 0) if streams else 0
    except (json.JSONDecodeError, ValueError):
        return 0


def validate_streams(summary: ProbeSummary, kind: str, max_seconds: float) -> None:
    if kind == "audio":
        if not summary.has_audio:
            raise MediaError("no_audio_stream", "the file contains no audio stream")
        if summary.has_video:
            raise MediaError("unexpected_video", "this file contains video; use video analysis instead")
        codecs = {a["codec"] for a in summary.audio_streams}
        if not codecs <= AUDIO_CODECS:
            raise MediaError("codec_not_allowed", "the audio codec is not supported")
    elif kind == "video":
        if not summary.has_video:
            raise MediaError("no_video_stream", "the file contains no video stream")
        vcodecs = {v["codec"] for v in summary.video_streams}
        acodecs = {a["codec"] for a in summary.audio_streams}
        if not vcodecs <= VIDEO_CODECS or not acodecs <= AUDIO_CODECS:
            raise MediaError("codec_not_allowed", "the video or audio codec is not supported")
        for v in summary.video_streams:
            if (v.get("width") or 0) * (v.get("height") or 0) > 3840 * 2160:
                raise MediaError("resolution_too_high", "video resolution exceeds 4K")
    if summary.duration is None or summary.duration <= 0:
        # Streamed containers (e.g. browser MediaRecorder WebM) often omit the
        # duration. Audio is then measured by decoding (see the upload check);
        # video without a duration is refused.
        if kind == "audio":
            return
        raise MediaError("no_duration", "media duration could not be determined")
    if summary.duration > max_seconds:
        raise MediaError("duration_exceeded", f"media is longer than the {int(max_seconds)}s limit")


def decode_audio(
    path: Path,
    *,
    sample_rate: int = 16000,
    max_seconds: float = 600.0,
    limits: Limits | None = None,
) -> np.ndarray:
    """Decode the first audio stream to mono float32 PCM in [-1, 1]."""
    limits = limits or Limits()
    max_bytes = int(max_seconds * sample_rate * 4) + 4096
    proc = run_limited(
        [
            FFMPEG, "-nostdin", "-hide_banner", "-loglevel", "error",
            "-protocol_whitelist", PROTOCOLS, "-i", str(path),
            "-map", "0:a:0", "-vn", "-sn", "-dn", "-t", str(max_seconds),
            "-ac", "1", "-ar", str(sample_rate), "-f", "f32le", "-acodec", "pcm_f32le", "pipe:1",
        ],
        limits,
        stdout_limit=max_bytes,
    )  # fmt: skip
    if proc.returncode != 0 or not proc.stdout:
        raise MediaError("audio_decode_failed", "audio could not be decoded")
    audio = np.frombuffer(proc.stdout, dtype=np.float32).copy()
    np.clip(audio, -1.0, 1.0, out=audio)
    return audio


def extract_frames(
    path: Path,
    *,
    timestamps: list[float],
    max_side: int = 720,
    limits: Limits | None = None,
) -> list[tuple[float, np.ndarray]]:
    """Extract RGB frames at the given timestamps (seconds)."""
    limits = limits or Limits()
    frames: list[tuple[float, np.ndarray]] = []
    for ts in timestamps:
        proc = run_limited(
            [
                FFMPEG, "-nostdin", "-hide_banner", "-loglevel", "error",
                "-protocol_whitelist", PROTOCOLS, "-ss", f"{ts:.3f}", "-i", str(path),
                "-map", "0:v:0", "-frames:v", "1", "-an", "-sn", "-dn",
                "-vf", f"scale='min({max_side},iw)':'min({max_side},ih)':force_original_aspect_ratio=decrease",
                "-f", "image2pipe", "-vcodec", "png", "pipe:1",
            ],
            limits,
            stdout_limit=max_side * max_side * 4 + 1024 * 1024,
        )  # fmt: skip
        if proc.returncode != 0 or not proc.stdout:
            continue
        import cv2

        buf = np.frombuffer(proc.stdout, dtype=np.uint8)
        img = cv2.imdecode(buf, cv2.IMREAD_COLOR)
        if img is not None:
            frames.append((ts, cv2.cvtColor(img, cv2.COLOR_BGR2RGB)))
    return frames
