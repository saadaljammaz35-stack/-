"""Explainable rule scoring for the Language Shield.

score = sigmoid(BIAS + sum(category weights present) + sum(combo bonuses) + protective)

Each category counts once (repetition of the same tactic is not extra
evidence), and every contribution is reported so the UI can show exactly which
phrase moved the score and by how much.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

from ..core.types import Evidence
from .lexicon import BIAS, CATEGORIES, COMBOS, LEXICON_VERSION, PROTECTIVE, PROTECTIVE_WEIGHT
from .normalize import NormalizedText


@dataclass
class RuleMatch:
    code: str
    severity: str
    weight: float
    variety: str
    span: tuple[int, int]  # in ORIGINAL text
    matched_text: str


@dataclass
class RuleResult:
    score: float
    logit: float
    matches: list[RuleMatch] = field(default_factory=list)
    combos: list[tuple[str, float]] = field(default_factory=list)
    protective_spans: list[tuple[int, int]] = field(default_factory=list)
    contributions: dict[str, float] = field(default_factory=dict)
    version: str = LEXICON_VERSION

    @property
    def categories(self) -> set[str]:
        return {m.code for m in self.matches}


def _sigmoid(x: float) -> float:
    return 1.0 / (1.0 + math.exp(-x))


def score_text(nt: NormalizedText) -> RuleResult:
    text = nt.text
    matches: list[RuleMatch] = []
    for cat in CATEGORIES:
        for rx, variety in cat.compiled:
            for m in rx.finditer(text):
                if m.end() <= m.start():
                    continue
                o_start, o_end = nt.to_original_span(m.start(), m.end())
                matches.append(
                    RuleMatch(
                        code=cat.code,
                        severity=cat.severity,
                        weight=cat.weight,
                        variety=variety,
                        span=(o_start, o_end),
                        matched_text=nt.original[o_start:o_end],
                    )
                )
    # de-duplicate overlapping matches of the same category (keep the longest)
    matches.sort(key=lambda r: (r.code, r.span[0], -(r.span[1] - r.span[0])))
    deduped: list[RuleMatch] = []
    for r in matches:
        if deduped and deduped[-1].code == r.code and r.span[0] < deduped[-1].span[1]:
            continue
        deduped.append(r)

    contributions: dict[str, float] = {}
    present = {r.code: r.weight for r in deduped}
    for code, weight in present.items():
        contributions[code] = weight

    combos: list[tuple[str, float]] = []
    seen_combo: set[str] = set()
    for code, need_all, need_any, bonus in COMBOS:
        if need_all <= present.keys() and need_any & present.keys() and code not in seen_combo:
            combos.append((code, bonus))
            seen_combo.add(code)
            contributions[code] = contributions.get(code, 0.0) + bonus

    protective = [nt.to_original_span(m.start(), m.end()) for m in PROTECTIVE.finditer(text)]
    if protective:
        contributions["language.protective_notice"] = PROTECTIVE_WEIGHT

    logit = BIAS + sum(contributions.values())
    return RuleResult(
        score=_sigmoid(logit),
        logit=logit,
        matches=sorted(deduped, key=lambda r: r.span[0]),
        combos=combos,
        protective_spans=protective,
        contributions=contributions,
    )


def rule_evidence(result: RuleResult, *, time_map: list[tuple[int, int, int, int]] | None = None) -> list[Evidence]:
    """Evidence items for each match. time_map links transcript character
    ranges to audio time (start_char, end_char, start_ms, end_ms)."""
    items: list[Evidence] = []
    for m in result.matches:
        start_ms = end_ms = None
        if time_map:
            for c0, c1, t0, t1 in time_map:
                if c0 <= m.span[0] < c1:
                    start_ms, end_ms = t0, t1
                    break
        items.append(
            Evidence(
                code=m.code,
                kind="span",
                severity=m.severity,
                score=None,
                span_start=m.span[0],
                span_end=m.span[1],
                start_ms=start_ms,
                end_ms=end_ms,
                detail={"matched": m.matched_text, "weight": m.weight, "variety": m.variety, "method": "rules"},
            )
        )
    for code, bonus in result.combos:
        items.append(Evidence(code=code, kind="indicator", severity="high", detail={"weight": bonus, "method": "rules"}))
    for s, e in result.protective_spans:
        items.append(
            Evidence(
                code="language.protective_notice",
                kind="span",
                severity="info",
                span_start=s,
                span_end=e,
                detail={"weight": PROTECTIVE_WEIGHT, "method": "rules"},
            )
        )
    return items
