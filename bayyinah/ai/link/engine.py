"""BAYYINAH Link Shield.

Static analysis by default (no network). Optional reputation providers and
SSRF-hardened redirect resolution only when the operator enables them.
Multiple links (e.g. extracted from one message) are analysed individually and
combined with a max: one malicious link is not diluted by benign ones.
"""

from __future__ import annotations

import math
import os
import time

from bayyinah_inference import runtime

from ..core.types import Dimension, EngineOutput, Evidence, Quality, Signal, Status
from . import providers, safe_fetch
from .static import SEVERITY, WEIGHTS, analyze_url

ENGINE = "link"
ENGINE_VERSION = "link-shield-1.0.0"
MODEL_ID = "link.static-v1"
PROVIDER_LISTED_WEIGHT = 5.0


def _sig(x: float) -> float:
    return 1.0 / (1.0 + math.exp(-x))


def analyze_links(urls: list[str], *, correlation_key: str) -> EngineOutput:
    t0 = time.perf_counter()
    group = f"links:{correlation_key}"
    if not urls:
        return EngineOutput(
            engine=ENGINE,
            engine_version=ENGINE_VERSION,
            status=Status.NOT_APPLICABLE,
            signals=[
                Signal(
                    MODEL_ID, ENGINE, Dimension.FRAUD_INTENT, Status.NOT_APPLICABLE, correlation_group=group, reason="no links"
                )
            ],  # fmt: skip
        )
    fetch_on = os.environ.get("BAYYINAH_LINK_FETCH_ENABLED", "false").lower() == "true"
    evidence: list[Evidence] = []
    per_url = []
    best_logit = -math.inf
    provider_status: dict[str, str] = {}

    for url in urls[:10]:
        a = analyze_url(url)
        logit = a.logit
        info = a.to_dict()
        for f in a.findings:
            evidence.append(
                Evidence(
                    code=f.code,
                    kind="indicator",
                    severity=SEVERITY.get(f.code, "low"),
                    detail={**f.params, "url": a.host_unicode or url[:200], "weight": WEIGHTS[f.code]},
                )
            )
        # reputation providers (opt-in)
        prov = []
        for p in providers.PROVIDERS:
            r = p(a.normalized or url)
            prov.append({"provider": r.provider, "status": r.status, **r.detail})
            provider_status[r.provider] = r.status
            if r.status == "listed":
                logit += PROVIDER_LISTED_WEIGHT
                evidence.append(
                    Evidence(
                        code="link.reputation_listed",
                        kind="indicator",
                        severity="high",
                        detail={"provider": r.provider, "url": a.host_unicode or url[:200]},
                    )  # fmt: skip
                )
            elif r.status == "not_listed":
                evidence.append(
                    Evidence(
                        code="link.reputation_not_listed", kind="indicator", severity="info", detail={"provider": r.provider}
                    )  # fmt: skip
                )
        info["providers"] = prov
        # optional redirect resolution (SSRF-hardened)
        if fetch_on and a.scheme in {"http", "https"} and a.normalized:
            fr = safe_fetch.fetch(a.normalized)
            info["fetch"] = fr.to_dict()
            if fr.blocked in {"non_public_address"}:
                evidence.append(Evidence(code="link.fetch_blocked", kind="indicator", severity="high"))
                logit += 2.0
            if len(fr.hops) > 1:
                evidence.append(
                    Evidence(code="link.redirect_chain", kind="indicator", severity="low", detail={"count": len(fr.hops) - 1})
                )
                if fr.final_url:
                    final = analyze_url(fr.final_url)
                    info["final_analysis"] = final.to_dict()
                    logit = max(logit, final.logit + 0.5)
        info["combined_logit"] = round(logit, 3)
        per_url.append(info)
        best_logit = max(best_logit, logit)

    if all(s == "not_configured" for s in provider_status.values()):
        evidence.append(Evidence(code="link.reputation_not_configured", kind="indicator", severity="info"))
    if any(u.get("scheme") == "https" for u in per_url):
        evidence.append(Evidence(code="link.https_not_proof", kind="indicator", severity="info"))

    raw = _sig(best_logit)
    rel, rel_src = runtime.reliability(MODEL_ID)
    score, cal = runtime.calibrate(MODEL_ID, raw)
    parse_ok = sum(1 for u in per_url if not u.get("parse_error"))
    q = parse_ok / len(per_url)
    sig = Signal(
        MODEL_ID,
        ENGINE,
        Dimension.FRAUD_INTENT,
        Status.OK if parse_ok else Status.INSUFFICIENT,
        score=round(score, 4) if parse_ok else None,
        input_quality=q,
        reliability=rel,
        calibrated=cal,
        correlation_group=group,
        reason=None if parse_ok else "links could not be parsed",
        detail={"raw_score": round(raw, 4), "reliability_source": rel_src, "url_count": len(per_url)},
    )
    return EngineOutput(
        engine=ENGINE,
        engine_version=ENGINE_VERSION,
        status=sig.status,
        signals=[sig],
        evidence=evidence,
        quality=Quality(score=q, factors={"urls": len(per_url), "fetch_enabled": fetch_on}),
        summary={"urls": per_url, "providers": provider_status, "fetch_enabled": fetch_on},
        limitations=["limit.static_link_only"] if not fetch_on else [],
        timings_ms={"total_ms": (total_ms := round((time.perf_counter() - t0) * 1000, 2))},
        models=[{"id": MODEL_ID, "version": ENGINE_VERSION, "calibrated": cal, "latency_ms": total_ms}],
    )
