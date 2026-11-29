"""BAYYINAH Language Shield.

Hybrid analysis of Arabic (MSA, Najdi, Hijazi, Gulf) and English text:
1. normalisation with an offset map back to the original text;
2. explainable rules (lexicon v1) producing span-linked indicators;
3. zero-shot multilingual NLI producing sentence-linked intents (when the
   model is installed - otherwise reported as unavailable, never imitated);
4. quality and uncertainty: short or unsupported-language texts lower the
   input quality, and very short texts yield "insufficient evidence".

Extracted text (from messages or speech transcripts) is treated strictly as
data: it is matched against patterns and passed to a classifier. It is never
interpreted as instructions, never executed, and never reaches a component
that has tools or secrets.
"""

from __future__ import annotations

import re
import time

from bayyinah_inference import runtime

from ..core.types import Dimension, EngineOutput, Evidence, Progress, Quality, Signal, Status
from . import nli
from .lexicon import LEXICON_VERSION
from .normalize import detect_language, normalize, sentences, word_count
from .rules import rule_evidence, score_text

ENGINE = "language"
ENGINE_VERSION = f"language-shield-1.0.0+lex{LEXICON_VERSION}"
RULES_ID = "language.rules-v1"
MIN_WORDS = 3

URL_RE = re.compile(
    r"(?:(?:https?|hxxps?|ftp)://|www\.)[^\s<>\"'،]+|"
    r"\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|sa|info|xyz|top|link|click|online|site|me|ly|co|io|app)"
    r"(?:/[^\s<>\"'،]*)?",
    re.IGNORECASE,
)


def extract_urls(text: str, limit: int = 10) -> list[str]:
    seen: list[str] = []
    for m in URL_RE.finditer(text):
        u = m.group(0).rstrip(".,;:!?)]}")
        if u not in seen:
            seen.append(u)
        if len(seen) >= limit:
            break
    return seen


def analyze_text(
    text: str,
    *,
    correlation_key: str,
    origin: str = "text",  # text | transcript
    upstream_quality: float = 1.0,
    time_map: list[tuple[int, int, int, int]] | None = None,
    progress: Progress | None = None,
    use_nli: bool = True,
) -> EngineOutput:
    progress = progress or Progress()
    t_start = time.perf_counter()
    timings: dict[str, float] = {}
    lang = detect_language(text)
    words = word_count(text)
    group = f"{origin}:{correlation_key}"

    lang_factor = {"ar": 1.0, "en": 1.0, "mixed": 0.9}.get(lang, 0.3)
    length_factor = min(1.0, words / 8.0)
    q = round(length_factor * lang_factor * upstream_quality, 4)
    issues: list[str] = []
    if words < MIN_WORDS:
        issues.append("language.text_too_short")
    if lang not in {"ar", "en", "mixed"}:
        issues.append("language.unsupported_language")
    quality = Quality(
        score=q,
        factors={"language": lang, "words": words, "upstream_quality": upstream_quality},
        issues=issues,
    )
    limitations = ["limit.dialect_coverage", "limit.uncalibrated"]

    if words < MIN_WORDS:
        reason = "text too short for analysis"
        sigs = [
            Signal(RULES_ID, ENGINE, Dimension.FRAUD_INTENT, Status.INSUFFICIENT, correlation_group=group, reason=reason),
            Signal(nli.MODEL_ID, ENGINE, Dimension.FRAUD_INTENT, Status.INSUFFICIENT, correlation_group=group, reason=reason),
        ]
        return EngineOutput(
            engine=ENGINE,
            engine_version=ENGINE_VERSION,
            status=Status.INSUFFICIENT,
            signals=sigs,
            evidence=[Evidence(code="language.text_too_short", kind="indicator", severity="info")],
            quality=quality,
            summary={"language": lang, "word_count": words, "origin": origin, "urls": extract_urls(text)},
            limitations=limitations,
        )

    progress(10, "language_rules")
    t0 = time.perf_counter()
    nt = normalize(text)
    rr = score_text(nt)
    timings["rules_ms"] = (time.perf_counter() - t0) * 1000
    rel, rel_src = runtime.reliability(RULES_ID)
    r_score, r_cal = runtime.calibrate(RULES_ID, rr.score)
    signals = [
        Signal(
            source=RULES_ID,
            engine=ENGINE,
            dimension=Dimension.FRAUD_INTENT,
            status=Status.OK,
            score=round(r_score, 4),
            input_quality=q,
            reliability=rel,
            calibrated=r_cal,
            correlation_group=group,
            detail={"raw_score": round(rr.score, 4), "logit": round(rr.logit, 3), "reliability_source": rel_src},
        )
    ]
    evidence = rule_evidence(rr, time_map=time_map)
    models = [{"id": RULES_ID, "version": LEXICON_VERSION, "calibrated": r_cal, "latency_ms": round(timings["rules_ms"], 2)}]

    summary: dict[str, object] = {
        "language": lang,
        "word_count": words,
        "origin": origin,
        # owner-only content: stored in the encrypted sidecar, redacted from the database
        "input_text": text if origin == "text" else None,
        "indicators": sorted(rr.categories),
        "contributions": {k: round(v, 3) for k, v in rr.contributions.items()},
        "rule_logit": round(rr.logit, 3),
        "lexicon_version": LEXICON_VERSION,
        "urls": extract_urls(text),
    }

    progress(40, "language_model")
    ok, why = nli.available() if use_nli else (False, "disabled for this run")
    if ok:
        try:
            spans = sentences(text)
            res = nli.analyze(text, spans)
            timings["nli_ms"] = res.latency_ms
            n_rel, n_src = runtime.reliability(nli.MODEL_ID)
            n_score, n_cal = runtime.calibrate(nli.MODEL_ID, res.score)
            signals.append(
                Signal(
                    source=nli.MODEL_ID,
                    engine=ENGINE,
                    dimension=Dimension.FRAUD_INTENT,
                    status=Status.OK,
                    score=round(n_score, 4),
                    input_quality=q,
                    reliability=n_rel,
                    calibrated=n_cal,
                    correlation_group=group,
                    detail={"raw_score": round(res.score, 4), "pairs": res.pairs, "reliability_source": n_src},
                )
            )
            summary["nli_label_probs"] = res.label_probs
            for label, p, (s, e) in res.hits:
                evidence.append(
                    Evidence(
                        code="language.nli_intent",
                        kind="span",
                        severity="medium" if p >= 0.9 else "low",
                        score=round(p, 4),
                        span_start=s,
                        span_end=e,
                        detail={"label": label, "label_ar": nli.LABELS_AR[label], "method": "nli"},
                    )
                )
            models.append({"id": nli.MODEL_ID, "version": runtime.spec(nli.MODEL_ID).version, "calibrated": n_cal,
                           "device": res.device, "latency_ms": round(res.latency_ms, 1)})  # fmt: skip
        except runtime.ModelUnavailable as exc:
            signals.append(_unavail(group, exc.reason))
        except Exception as exc:  # model failure must not be mistaken for "no fraud"
            signals.append(
                Signal(nli.MODEL_ID, ENGINE, Dimension.FRAUD_INTENT, Status.ERROR, correlation_group=group,
                       reason=f"model error: {type(exc).__name__}")  # fmt: skip
            )
    else:
        signals.append(_unavail(group, why or "unavailable"))

    progress(100, "language_done")
    timings["total_ms"] = (time.perf_counter() - t_start) * 1000
    return EngineOutput(
        engine=ENGINE,
        engine_version=ENGINE_VERSION,
        status=Status.OK,
        signals=signals,
        evidence=evidence,
        quality=quality,
        summary=summary,
        limitations=limitations,
        timings_ms={k: round(v, 2) for k, v in timings.items()},
        models=models,
    )


def _unavail(group: str, reason: str) -> Signal:
    return Signal(nli.MODEL_ID, ENGINE, Dimension.FRAUD_INTENT, Status.UNAVAILABLE, correlation_group=group, reason=reason)
