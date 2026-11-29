"""Runs inside the inference child process: payload -> engine outputs.

The payload carries a path to a private, decrypted temp copy of the input (or
the text itself for text/link inputs). Outputs are plain dicts plus binary
artefacts so they cross the process boundary safely.
"""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any

from bayyinah_ai.core.media import ProbeSummary
from bayyinah_ai.core.types import EngineOutput, Progress


def _pack(outputs: list[EngineOutput]) -> list[dict[str, Any]]:
    return [{"output": o.to_dict(), "artifacts": dict(o.artifacts)} for o in outputs]


def run_payload(p: dict[str, Any], progress_fn: Callable[[int, str], None]) -> list[dict[str, Any]]:
    progress = Progress(progress_fn)
    kind = p["kind"]
    if kind == "text":
        from bayyinah_ai.link.engine import analyze_links
        from bayyinah_ai.text.engine import analyze_text

        lang = analyze_text(p["text"], correlation_key=p["sha256"], origin="text", progress=progress)
        outputs = [lang]
        urls = lang.summary.get("urls") or []
        if urls:
            progress(90, "embedded_links")
            outputs.append(analyze_links(list(urls), correlation_key=p["sha256"]))
        return _pack(outputs)
    if kind == "link":
        from bayyinah_ai.link.engine import analyze_links

        progress(30, "link_analysis")
        return _pack([analyze_links([p["text"]], correlation_key=p["sha256"])])
    if kind == "audio":
        from bayyinah_ai.audio.engine import analyze_audio_file

        bitrate = p.get("bit_rate")
        return _pack(analyze_audio_file(Path(p["path"]), sha256=p["sha256"], max_seconds=p["max_seconds"],
                                        bitrate=bitrate, progress=progress))  # fmt: skip
    if kind == "image":
        from bayyinah_ai.image.engine import analyze_image_file

        return _pack(analyze_image_file(Path(p["path"]), sha256=p["sha256"], mime=p["mime"], max_pixels=p["max_pixels"],
                                        progress=progress))  # fmt: skip
    if kind == "video":
        from bayyinah_ai.video.engine import analyze_video_file

        probe = ProbeSummary(**p["probe"])
        return _pack(analyze_video_file(Path(p["path"]), sha256=p["sha256"], probe=probe, max_seconds=p["max_seconds"],
                                        progress=progress))  # fmt: skip
    raise ValueError(f"unsupported kind {kind}")
