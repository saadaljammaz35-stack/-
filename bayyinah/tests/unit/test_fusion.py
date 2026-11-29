"""Fusion Engine: weights, correlation, uncertainty, abstention, identity."""

from __future__ import annotations

from dataclasses import replace

import pytest

from bayyinah_ai.core.types import Dimension, Signal, Status
from bayyinah_ai.fusion.engine import Context, baseline_max, baseline_mean, fuse, load_config

A, F = Dimension.MEDIA_AUTHENTICITY, Dimension.FRAUD_INTENT


def sig(source: str, engine: str, dim: Dimension, score: float | None, *, q: float = 1.0, r: float = 0.8,
        group: str = "g", status: Status = Status.OK) -> Signal:  # fmt: skip
    return Signal(source, engine, dim, status, score=score, input_quality=q, reliability=r, correlation_group=group,
                  reason=None if status == Status.OK else "test")  # fmt: skip


CFG = load_config()


def test_effective_weight_formula_matches_specification() -> None:
    # two independent groups: fused score is the weighted mean with w = base * q * r
    s1 = sig("language.rules-v1", "language", F, 0.9, q=1.0, r=0.8, group="a")
    s2 = sig("link.static-v1", "link", F, 0.3, q=0.5, r=0.6, group="b")
    out = fuse([s1, s2], Context(kinds=[{"kind": "text"}]))
    w1 = CFG.base_weights["language.rules-v1"] * 1.0 * 0.8
    w2 = CFG.base_weights["link.static-v1"] * 0.5 * 0.6
    assert out["fraud_intent_risk"]["score"] == pytest.approx((w1 * 0.9 + w2 * 0.3) / (w1 + w2), abs=1e-4)


def test_correlated_signals_are_not_double_counted() -> None:
    same = [sig("voice.xlsr-deepfake", "voice", A, 0.9, group="audio:x"), sig("voice.ast-asvspoof5", "voice", A, 0.9, group="audio:x")]
    indep = [sig("voice.xlsr-deepfake", "voice", A, 0.9, group="audio:x"), sig("voice.ast-asvspoof5", "voice", A, 0.9, group="audio:y")]
    m_same = fuse(same, Context())["media_authenticity_risk"]["evidence_mass"]
    m_indep = fuse(indep, Context())["media_authenticity_risk"]["evidence_mass"]
    assert m_same < m_indep  # correlated evidence carries less mass
    naive = fuse(same, Context(), replace(CFG, use_correlation=False))["media_authenticity_risk"]["evidence_mass"]
    assert naive == pytest.approx(m_indep)


def test_duplicate_analysis_of_same_content_counts_once() -> None:
    s = sig("language.rules-v1", "language", F, 0.9, group="text:abc")
    assert fuse([s, s], Context())["fraud_intent_risk"]["evidence_mass"] == fuse([s], Context())["fraud_intent_risk"]["evidence_mass"]


def test_unavailable_analysis_is_never_treated_as_safe() -> None:
    # audio case: deepfake detectors unavailable, transcript benign
    sigs = [
        sig("voice.xlsr-deepfake", "voice", A, None, status=Status.UNAVAILABLE),
        sig("voice.ast-asvspoof5", "voice", A, None, status=Status.UNAVAILABLE),
        sig("language.rules-v1", "language", F, 0.05, group="transcript:x"),
    ]
    out = fuse(sigs, Context(kinds=[{"kind": "audio"}]))
    assert out["decision"]["level"] != "low_risk"
    assert out["evidence_coverage"]["score"] < 1.0
    assert any(m["engine"] == "voice" for m in out["evidence_coverage"]["missing"])


def test_all_unavailable_gives_analysis_unavailable() -> None:
    sigs = [sig("voice.xlsr-deepfake", "voice", A, None, status=Status.UNAVAILABLE)]
    assert fuse(sigs, Context(kinds=[{"kind": "audio"}]))["decision"]["level"] == "analysis_unavailable"


def test_low_quality_increases_uncertainty() -> None:
    hi = fuse([sig("voice.xlsr-deepfake", "voice", A, 0.8, q=1.0)], Context())["media_authenticity_risk"]["uncertainty"]
    lo = fuse([sig("voice.xlsr-deepfake", "voice", A, 0.8, q=0.2)], Context())["media_authenticity_risk"]["uncertainty"]
    assert lo > hi


def test_very_low_quality_yields_insufficient_evidence() -> None:
    out = fuse([sig("voice.xlsr-deepfake", "voice", A, 0.9, q=0.05, r=0.3)], Context(kinds=[{"kind": "audio"}]))
    assert out["media_authenticity_risk"]["status"] == "insufficient_evidence"
    assert out["decision"]["level"] == "insufficient_evidence"


def test_conflicting_evidence_abstains_from_decisive_class() -> None:
    sigs = [sig("voice.xlsr-deepfake", "voice", A, 0.98, group="a"), sig("voice.ast-asvspoof5", "voice", A, 0.02, group="b"),
            sig("vision.deepfake-face-vit", "vision", A, 0.97, group="c"), sig("image.communityforensics-vit", "vision", A, 0.03, group="d")]
    out = fuse(sigs, Context(indicators={"language.money_transfer_request"}))
    assert out["media_authenticity_risk"]["uncertainty_components"]["conflict"] > 0.5
    assert out["decision"]["level"] in ("needs_verification",)


def test_abstention_can_be_ablated() -> None:
    out = fuse([sig("voice.xlsr-deepfake", "voice", A, 0.9, q=0.05, r=0.3)], Context(kinds=[{"kind": "audio"}]),
               replace(CFG, use_abstention=False))  # fmt: skip
    assert out["decision"]["level"] != "insufficient_evidence"


def test_strong_fraud_text_is_high_risk() -> None:
    sigs = [sig("language.rules-v1", "language", F, 0.98, group="t"), sig("language.mdeberta-xnli", "language", F, 0.95, group="t")]
    out = fuse(sigs, Context(kinds=[{"kind": "text"}], indicators={"language.otp_request"}))
    assert out["decision"]["level"] == "high_risk"
    codes = [a["code"] for a in out["recommended_actions"]]
    assert "action.never_share_otp" in codes


def test_benign_text_is_low_risk_with_actions_note() -> None:
    sigs = [sig("language.rules-v1", "language", F, 0.03, group="t"), sig("language.mdeberta-xnli", "language", F, 0.05, group="t")]
    out = fuse(sigs, Context(kinds=[{"kind": "text"}]))
    assert out["decision"]["level"] == "low_risk"
    assert any(a["code"] == "action.low_risk_note" for a in out["recommended_actions"])


def test_synthetic_media_without_request_is_downweighted() -> None:
    s = [sig("image.communityforensics-vit", "image", A, 0.95, group="i")]
    no_req = fuse(s, Context(kinds=[{"kind": "image"}]))["decision"]["indicator"]
    with_req = fuse(s, Context(kinds=[{"kind": "image"}], indicators={"language.money_transfer_request"}))["decision"]["indicator"]
    assert with_req > no_req


def test_noisy_or_combines_dimensions() -> None:
    sigs = [sig("language.rules-v1", "language", F, 0.5, group="t"), sig("voice.xlsr-deepfake", "voice", A, 0.5, group="v")]
    out = fuse(sigs, Context(indicators={"language.money_transfer_request"}))
    f, a = out["fraud_intent_risk"]["score"], out["media_authenticity_risk"]["score"]
    assert out["decision"]["indicator"] == pytest.approx(1 - (1 - f) * (1 - a), abs=1e-3)


def test_identity_denied_escalates_to_high_risk() -> None:
    sigs = [sig("language.rules-v1", "language", F, 0.1, group="t")]
    out = fuse(sigs, Context(kinds=[{"kind": "text"}], identity_status="denied"))
    assert out["decision"]["level"] == "high_risk"
    assert out["reasons"][0]["code"] == "fusion.identity_denied"


def test_identity_confirmation_does_not_make_a_fraudulent_request_safe() -> None:
    sigs = [sig("language.rules-v1", "language", F, 0.97, group="t"), sig("language.mdeberta-xnli", "language", F, 0.97, group="t")]
    out = fuse(sigs, Context(kinds=[{"kind": "text"}], indicators={"language.otp_request"}, identity_status="confirmed"))
    assert out["decision"]["level"] == "high_risk"
    assert any(r["code"] == "fusion.identity_confirmed" for r in out["reasons"])


def test_indicator_is_not_called_a_probability_without_calibration() -> None:
    out = fuse([sig("language.rules-v1", "language", F, 0.9, group="t")], Context())
    assert out["decision"]["indicator_is_probability"] is False
    assert any(lim["code"] == "limit.uncalibrated" for lim in out["limitations"])


def test_interval_contains_score() -> None:
    d = fuse([sig("language.rules-v1", "language", F, 0.7, group="t")], Context())["fraud_intent_risk"]
    lo, hi = d["interval_90"]
    assert lo <= d["score"] <= hi


def test_baselines() -> None:
    s = [sig("a", "voice", A, 0.2), sig("b", "voice", A, 0.8), sig("c", "voice", A, None, status=Status.UNAVAILABLE)]
    assert baseline_mean(s) == pytest.approx(0.5)
    assert baseline_max(s) == pytest.approx(0.8)


def test_non_ok_signal_cannot_carry_score() -> None:
    s = Signal("x", "voice", A, Status.UNAVAILABLE, score=0.9)
    assert s.score is None
    with pytest.raises(ValueError):
        Signal("x", "voice", A, Status.OK, score=None)
