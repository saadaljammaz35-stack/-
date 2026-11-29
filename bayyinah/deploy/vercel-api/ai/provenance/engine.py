"""BAYYINAH Provenance - C2PA Content Credentials and file integrity.

States (never collapsed into "real"/"fake"):
    verified           manifest valid AND signer chains to a configured trust anchor
    present_untrusted  manifest structurally valid, signer not in our trust list
    invalid            manifest corrupted or inconsistent with the file bytes
    absent             no manifest (the normal case for most files)
    unavailable        format not supported by the C2PA library / reader error

Only "invalid" and an explicit AI-generation declaration produce an
authenticity-risk signal; "verified" produces a low-risk signal. "absent" and
"present_untrusted" produce no score at all - absence of Content Credentials
is not evidence of manipulation.

SHA-256 of the original upload is recorded to prove the file was not changed
during processing; it says nothing about whether the content is genuine.
"""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any

from ..core.types import Dimension, EngineOutput, Evidence, Signal, Status

ENGINE = "provenance"
ENGINE_VERSION = "provenance-1.0.0"
MODEL_ID = "provenance.c2pa"
AI_SOURCE_TYPES = ("trainedalgorithmicmedia", "compositewithtrainedalgorithmicmedia", "algorithmicmedia")


def _ai_declared(manifest: dict[str, Any] | None) -> bool:
    if not manifest:
        return False
    for a in manifest.get("assertions") or []:
        label = str(a.get("label", ""))
        if label.startswith("c2pa.actions"):
            for act in (a.get("data") or {}).get("actions") or []:
                dst = str(act.get("digitalSourceType", "")).lower()
                if any(dst.endswith(t) for t in AI_SOURCE_TYPES):
                    return True
    return False


def inspect(path: Path, mime: str, *, sha256: str) -> EngineOutput:
    t0 = time.perf_counter()
    group = f"provenance:{sha256}"
    state = "unavailable"
    detail: dict[str, Any] = {"sha256": sha256}
    try:
        import c2pa

        supported = {m.lower() for m in c2pa.Reader.get_supported_mime_types()}
        if mime.lower() not in supported:
            state = "unavailable"
            detail["reason"] = f"{mime} is not supported by the C2PA reader"
        else:
            with path.open("rb") as fh:
                try:
                    reader = c2pa.Reader.try_create(mime, fh)
                except Exception as exc:
                    reader = None
                    if "notfound" in type(exc).__name__.lower() or "no jumbf" in str(exc).lower():
                        state = "absent"
                    else:
                        state = "invalid"
                        detail["error"] = type(exc).__name__
                if reader is not None:
                    vstate = (reader.get_validation_state() or "").lower()
                    manifest = reader.get_active_manifest()
                    detail["validation_state"] = vstate or None
                    if manifest:
                        sig = manifest.get("signature_info") or {}
                        detail["claim_generator"] = str(manifest.get("claim_generator", ""))[:120] or None
                        detail["signer"] = str(sig.get("issuer", ""))[:120] or None
                        detail["signed_at"] = sig.get("time")
                    detail["ai_declared"] = _ai_declared(manifest)
                    state = {"trusted": "verified", "valid": "present_untrusted"}.get(vstate, "invalid")
                    reader.close()
                elif state == "unavailable":
                    state = "absent"
    except ImportError:
        detail["reason"] = "c2pa library not installed"

    evidence = [Evidence(code=f"provenance.{state}", kind="metadata", severity="info" if state != "invalid" else "medium",
                         detail={k: v for k, v in detail.items() if k != "sha256"})]  # fmt: skip
    signals: list[Signal] = []
    if detail.get("ai_declared"):
        evidence.append(Evidence(code="provenance.ai_declared", kind="metadata", severity="high"))
        signals.append(Signal(MODEL_ID, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.OK, score=0.95, input_quality=1.0,
                              reliability=0.8, calibrated=False, correlation_group=group,
                              detail={"basis": "manifest declares AI generation"}))  # fmt: skip
    elif state == "invalid":
        signals.append(Signal(MODEL_ID, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.OK, score=0.8, input_quality=1.0,
                              reliability=0.7, calibrated=False, correlation_group=group,
                              detail={"basis": "manifest invalid or inconsistent with file"}))  # fmt: skip
    elif state == "verified":
        signals.append(Signal(MODEL_ID, ENGINE, Dimension.MEDIA_AUTHENTICITY, Status.OK, score=0.1, input_quality=1.0,
                              reliability=0.7, calibrated=False, correlation_group=group,
                              detail={"basis": "manifest verified against trust anchors"}))  # fmt: skip
    else:
        signals.append(Signal(MODEL_ID, ENGINE, Dimension.MEDIA_AUTHENTICITY,
                              Status.UNAVAILABLE if state == "unavailable" else Status.NOT_APPLICABLE,
                              correlation_group=group, reason=f"provenance {state}"))  # fmt: skip
    return EngineOutput(
        engine=ENGINE,
        engine_version=ENGINE_VERSION,
        status=Status.OK if state not in {"unavailable"} else Status.UNAVAILABLE,
        signals=signals,
        evidence=evidence,
        summary={"state": state, **detail},
        timings_ms={"total_ms": round((time.perf_counter() - t0) * 1000, 2)},
        models=[{"id": MODEL_ID, "version": "c2pa-python"}],
    )
