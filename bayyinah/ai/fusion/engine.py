"""BAYYINAH Fusion Engine v1 - quality-aware, correlation-aware evidence fusion
with explicit uncertainty and abstention.

Notation (per OK signal i):
    w_i   = base_i * q_i * r_i                       (effective weight; availability = 1 for OK signals,
                                                      unavailable signals never enter the sums)
Correlation groups g (e.g. two audio detectors on the same file):
    s_g   = sum_i w_i s_i / sum_i w_i
    W_g   = max_i w_i + rho * (sum_i w_i - max_i w_i)  (correlated evidence is not double counted)
Per dimension d (media_authenticity, fraud_intent):
    S_d   = sum_g W_g s_g / sum_g W_g                (the specification's weighted fusion, at group level)
    N_d   = n0 * sum_g W_g                           (evidence mass in pseudo-observations)
    u_m   = K / (K + N_d)                            (subjective-logic uncertainty from thin evidence)
    D_d   = weighted std of s_i around S_d           (disagreement)
    u_c   = min(1, 2 * D_d)
    U_d   = 1 - (1 - u_m)(1 - u_c)
    CI_d  = 90% interval of Beta(1 + N_d S_d, 1 + N_d (1 - S_d))
Decision indicator (an aid, not a probability unless calibration says so):
    c     = 1 if a request/identity claim was detected, else c0
    R     = 1 - (1 - F)(1 - c A)                    (noisy-OR of fraud intent F and authenticity risk A)
Levels: analysis_unavailable | insufficient_evidence | high_risk | needs_verification | low_risk.

This formulation is an engineering hypothesis under test (see
docs/research/EVALUATION_PROTOCOL.md), not an established result.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml

from ..core.messages import both
from ..core.types import Dimension, Signal, Status

HERE = Path(__file__).resolve().parent
FUSION_VERSION = "fusion-1.0.0"

REQUEST_INDICATORS = {
    "language.money_transfer_request", "language.otp_request", "language.credential_request",
    "language.personal_info_request", "language.remote_access_request", "language.unusual_payment",
    "language.investment_lure", "language.link_lure",
}  # fmt: skip
IDENTITY_INDICATORS = {
    "language.authority_impersonation", "language.new_number_claim", "language.emergency_claim",
    "language.combo_family_impersonation", "language.combo_institution_otp",
}  # fmt: skip


@dataclass(frozen=True)
class FusionConfig:
    base_weights: dict[str, float]
    default_base_weight: float = 0.5
    redundancy: float = 0.25
    evidence_scale: float = 10.0
    prior_weight: float = 2.0
    min_evidence_mass: float = 1.5
    tau_low: float = 0.35
    tau_high: float = 0.65
    max_uncertainty_decisive: float = 0.6
    min_coverage_for_low_risk: float = 0.6
    context_factor_without_request: float = 0.5
    expected: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    thresholds_source: str = "prior_uncalibrated"
    # ablation switches (research lab)
    use_quality: bool = True
    use_reliability: bool = True
    use_correlation: bool = True
    use_abstention: bool = True
    use_context: bool = True

    def ablate(self, **kw: bool) -> FusionConfig:
        return replace(self, **kw)


@lru_cache(maxsize=1)
def load_config() -> FusionConfig:
    raw = yaml.safe_load((HERE / "config.yaml").read_text(encoding="utf-8"))
    cfg = FusionConfig(
        base_weights=raw["base_weights"],
        default_base_weight=raw.get("default_base_weight", 0.5),
        redundancy=raw["redundancy"],
        evidence_scale=raw["evidence_scale"],
        prior_weight=raw["prior_weight"],
        min_evidence_mass=raw["min_evidence_mass"],
        tau_low=raw["tau_low"],
        tau_high=raw["tau_high"],
        max_uncertainty_decisive=raw["max_uncertainty_decisive"],
        min_coverage_for_low_risk=raw["min_coverage_for_low_risk"],
        context_factor_without_request=raw["context_factor_without_request"],
        expected=raw.get("expected", {}),
    )
    th = HERE / "thresholds.json"
    if th.exists():
        t = json.loads(th.read_text(encoding="utf-8"))
        cfg = replace(cfg, tau_low=t["tau_low"], tau_high=t["tau_high"], thresholds_source=t.get("source", "fitted"))
    return cfg


@dataclass
class Context:
    """Facts about the case that are not model scores."""

    kinds: list[dict[str, Any]] = field(default_factory=list)  # [{"kind": "audio", "has_audio": True, ...}]
    indicators: set[str] = field(default_factory=set)  # evidence codes observed across engines
    identity_status: str = "not_requested"


def _beta_interval(n: float, s: float, level: float = 0.9) -> tuple[float, float]:
    try:
        from scipy.stats import beta

        a, b = 1 + n * s, 1 + n * (1 - s)
        lo, hi = beta.ppf((1 - level) / 2, a, b), beta.ppf(1 - (1 - level) / 2, a, b)
        return round(float(lo), 4), round(float(hi), 4)
    except Exception:
        return (0.0, 1.0)


def _effective_weight(sig: Signal, cfg: FusionConfig) -> float:
    base = cfg.base_weights.get(sig.source, cfg.default_base_weight)
    q = sig.input_quality if cfg.use_quality else 1.0
    r = sig.reliability if cfg.use_reliability else 1.0
    return max(0.0, base * q * r)


def _dimension(signals: list[Signal], cfg: FusionConfig) -> dict[str, Any]:
    ok = [s for s in signals if s.status == Status.OK and s.score is not None]
    weighted = [(s, _effective_weight(s, cfg)) for s in ok]
    weighted = [(s, w) for s, w in weighted if w > 0]
    non_ok = [s for s in signals if s.status != Status.OK]
    if not weighted:
        status = "unavailable" if any(s.status in (Status.UNAVAILABLE, Status.ERROR) for s in non_ok) else (
            "insufficient_evidence" if any(s.status == Status.INSUFFICIENT for s in non_ok) or ok else "not_applicable"
        )
        return {"status": status, "score": None, "uncertainty": 1.0, "evidence_mass": 0.0, "groups": [],
                "interval_90": None, "signals_used": 0}  # fmt: skip

    groups: dict[str, list[tuple[Signal, float]]] = {}
    for s, w in weighted:
        key = s.correlation_group if cfg.use_correlation else f"{s.correlation_group}|{s.source}"
        groups.setdefault(key, []).append((s, w))

    group_rows = []
    for key, members in groups.items():
        sw = sum(w for _, w in members)
        sg = sum(w * (s.score or 0.0) for s, w in members) / sw
        wmax = max(w for _, w in members)
        rho = cfg.redundancy if cfg.use_correlation else 1.0
        wg = wmax + rho * (sw - wmax)
        group_rows.append({
            "group": key, "score": round(sg, 4), "weight": round(wg, 4),
            "members": [{"source": s.source, "score": s.score, "weight": round(w, 4), "quality": s.input_quality,
                         "reliability": s.reliability, "calibrated": s.calibrated} for s, w in members],
        })  # fmt: skip

    total_w = sum(g["weight"] for g in group_rows)
    score = sum(g["weight"] * g["score"] for g in group_rows) / total_w
    mass = cfg.evidence_scale * total_w
    u_mass = cfg.prior_weight / (cfg.prior_weight + mass)
    sw_all = sum(w for _, w in weighted)
    disagreement = math.sqrt(sum(w * ((s.score or 0.0) - score) ** 2 for s, w in weighted) / sw_all)
    u_conflict = min(1.0, 2.0 * disagreement)
    uncertainty = 1 - (1 - u_mass) * (1 - u_conflict)
    for g in group_rows:
        g["contribution"] = round(g["weight"] * g["score"] / total_w, 4)
    status = "ok" if (mass >= cfg.min_evidence_mass or not cfg.use_abstention) else "insufficient_evidence"
    return {
        "status": status,
        "score": round(score, 4),
        "uncertainty": round(uncertainty, 4),
        "uncertainty_components": {"evidence_mass": round(u_mass, 4), "conflict": round(u_conflict, 4)},
        "evidence_mass": round(mass, 3),
        "interval_90": _beta_interval(mass, score),
        "groups": sorted(group_rows, key=lambda g: -g["contribution"]),
        "signals_used": len(weighted),
        "calibrated_fraction": round(sum(w for s, w in weighted if s.calibrated) / sw_all, 3),
    }


def _coverage(signals: list[Signal], ctx: Context, cfg: FusionConfig) -> dict[str, Any]:
    expected: list[dict[str, Any]] = []
    for k in ctx.kinds:
        for item in cfg.expected.get(k.get("kind", ""), []):
            cond = item.get("if")
            if cond and not k.get(cond):
                continue
            expected.append({"engine": item["engine"], "dimension": item["dimension"], "importance": item["importance"],
                             "kind": k.get("kind")})  # fmt: skip
    if not expected:
        return {"score": None, "expected": [], "missing": []}
    total = sum(e["importance"] for e in expected)
    got = 0.0
    missing = []
    for e in expected:
        rel = [s for s in signals if s.engine == e["engine"] and s.dimension.value == e["dimension"]]
        if any(s.status == Status.OK for s in rel):
            got += e["importance"]
            e["status"] = "ok"
        else:
            reasons = sorted({s.reason for s in rel if s.reason}) or ["not run"]
            e["status"] = rel[0].status.value if rel else "missing"
            missing.append({"engine": e["engine"], "dimension": e["dimension"], "reasons": reasons})
    return {"score": round(got / total, 4), "expected": expected, "missing": missing}


def fuse(signals: list[Signal], ctx: Context, cfg: FusionConfig | None = None) -> dict[str, Any]:
    cfg = cfg or load_config()
    # duplicate analyses of the same content (same source + same group) count once
    seen: set[tuple[str, str]] = set()
    uniq: list[Signal] = []
    for s in signals:
        key = (s.source, s.correlation_group)
        if key in seen:
            continue
        seen.add(key)
        uniq.append(s)

    auth = _dimension([s for s in uniq if s.dimension == Dimension.MEDIA_AUTHENTICITY], cfg)
    fraud = _dimension([s for s in uniq if s.dimension == Dimension.FRAUD_INTENT], cfg)
    coverage = _coverage(uniq, ctx, cfg)

    request_present = bool(ctx.indicators & REQUEST_INDICATORS)
    identity_claim = bool(ctx.indicators & IDENTITY_INDICATORS)
    c = 1.0 if (request_present or identity_claim or not cfg.use_context) else cfg.context_factor_without_request

    A = auth["score"] if auth["status"] == "ok" else None
    F = fraud["score"] if fraud["status"] == "ok" else None
    reasons: list[dict[str, Any]] = []

    if A is not None and F is not None:
        R = 1 - (1 - F) * (1 - c * A)
        contrib_f, contrib_a = F, c * A
        tot = contrib_f + contrib_a
        U = (fraud["uncertainty"] * contrib_f + auth["uncertainty"] * contrib_a) / tot if tot > 0 else max(
            fraud["uncertainty"], auth["uncertainty"]
        )
    elif F is not None:
        R, U = F, fraud["uncertainty"]
    elif A is not None:
        R, U = c * A, auth["uncertainty"]
    else:
        R, U = None, 1.0

    any_ok = any(s.status == Status.OK for s in uniq)
    cov = coverage["score"]
    identity = ctx.identity_status

    if not any_ok:
        level = "analysis_unavailable"
    elif R is None:
        level = "insufficient_evidence"
    else:
        decisive = (U <= cfg.max_uncertainty_decisive) or not cfg.use_abstention
        enough_cov = cov is None or cov >= cfg.min_coverage_for_low_risk or not cfg.use_abstention
        if R >= cfg.tau_high:
            level = "high_risk" if decisive else "needs_verification"
        elif R <= cfg.tau_low:
            if decisive and enough_cov:
                level = "low_risk"
            elif not enough_cov:
                level = "insufficient_evidence"
            else:
                level = "needs_verification"
        else:
            level = "needs_verification"
        if not decisive and level != "high_risk":
            reasons.append({"code": "fusion.conflicting_evidence", "text": both("fusion.conflicting_evidence")})

    # Trust Circle: an independent channel outranks content analysis when it says "no".
    if identity in ("denied", "challenge_failed"):
        level = "high_risk"
        R = max(R or 0.0, 0.9)
        code = "fusion.identity_denied" if identity == "denied" else "fusion.challenge_failed"
        reasons.insert(0, {"code": code, "text": both(code), "dimension": "identity"})
    elif identity in ("confirmed", "challenge_passed"):
        code = "fusion.identity_confirmed" if identity == "confirmed" else "fusion.challenge_passed"
        reasons.append({"code": code, "text": both(code), "dimension": "identity"})
        if level == "high_risk" and (F is None or F < cfg.tau_high):
            level = "needs_verification"  # identity doubt resolved; the request itself is still not "safe"

    if F is not None and F >= cfg.tau_low:
        reasons.append({"code": "fusion.fraud_intent", "dimension": "fraud_intent", "score": F,
                        "text": both("fusion.fraud_intent")})  # fmt: skip
    if A is not None and A >= cfg.tau_low:
        reasons.append({"code": "fusion.synthetic_media", "dimension": "media_authenticity", "score": A,
                        "text": both("fusion.synthetic_media")})  # fmt: skip
    if coverage["missing"]:
        reasons.append({"code": "fusion.missing_analyses", "text": both("fusion.missing_analyses"),
                        "missing": coverage["missing"]})  # fmt: skip
    if level == "insufficient_evidence":
        reasons.append({"code": "fusion.insufficient_evidence", "text": both("fusion.insufficient_evidence")})

    actions = _actions(level, ctx.indicators)
    calibrated = bool(R is not None and cfg.thresholds_source != "prior_uncalibrated" and all(
        d.get("calibrated_fraction", 0) == 1.0 for d in (auth, fraud) if d["status"] == "ok"))  # fmt: skip
    limitations = ["limit.not_identity_proof", "limit.authenticity_vs_fraud", "limit.new_generators"]
    if not calibrated:
        limitations.append("limit.uncalibrated")

    return {
        "engine_version": FUSION_VERSION,
        "analyzed_at": datetime.now(UTC).isoformat(),
        "decision": {
            "level": level,
            "indicator": None if R is None else round(R, 4),
            "indicator_is_probability": calibrated,
            "thresholds": {"tau_low": cfg.tau_low, "tau_high": cfg.tau_high, "source": cfg.thresholds_source},
            "context_factor": c,
            "request_detected": request_present,
            "identity_claim_detected": identity_claim,
        },
        "media_authenticity_risk": auth,
        "fraud_intent_risk": fraud,
        "identity_verification": {"status": identity},
        "evidence_coverage": coverage,
        "analysis_uncertainty": {"score": round(U, 4)},
        "reasons": reasons,
        "recommended_actions": [{"code": a, "text": both(a)} for a in actions],
        "limitations": [{"code": lim, "text": both(lim)} for lim in limitations],
        "config": {"redundancy": cfg.redundancy, "evidence_scale": cfg.evidence_scale,
                   "ablation": {k: getattr(cfg, k) for k in ("use_quality", "use_reliability", "use_correlation",
                                                             "use_abstention", "use_context")}},
    }  # fmt: skip


def _actions(level: str, indicators: set[str]) -> list[str]:
    acts: list[str] = []
    if level in ("high_risk", "needs_verification"):
        if indicators & {"language.money_transfer_request", "language.unusual_payment", "language.investment_lure"}:
            acts.append("action.do_not_transfer")
        if indicators & {"language.otp_request", "language.credential_request"}:
            acts.append("action.never_share_otp")
        if any(i.startswith("link.") and i not in {"link.official_domain_match", "link.https_not_proof",
                                                    "link.reputation_not_configured", "link.reputation_not_listed"}
               for i in indicators):  # fmt: skip
            acts.append("action.do_not_click")
        acts += ["action.verify_independently", "action.use_trust_circle"]
        if indicators & {"language.authority_impersonation", "language.combo_institution_otp"}:
            acts.append("action.contact_bank")
    if level == "high_risk":
        acts += ["action.keep_evidence", "action.report"]
    if level == "low_risk":
        acts.append("action.low_risk_note")
    if level in ("insufficient_evidence", "analysis_unavailable"):
        acts += ["action.provide_more", "action.verify_independently"]
    return list(dict.fromkeys(acts))


# ── baselines used by the research lab ──────────────────────────────────────


def baseline_mean(signals: list[Signal]) -> float | None:
    ok = [s.score for s in signals if s.status == Status.OK and s.score is not None]
    return sum(ok) / len(ok) if ok else None


def baseline_max(signals: list[Signal]) -> float | None:
    ok = [s.score for s in signals if s.status == Status.OK and s.score is not None]
    return max(ok) if ok else None


def single_source(signals: list[Signal], engines: set[str]) -> float | None:
    ok = [s.score for s in signals if s.status == Status.OK and s.engine in engines and s.score is not None]
    return sum(ok) / len(ok) if ok else None
