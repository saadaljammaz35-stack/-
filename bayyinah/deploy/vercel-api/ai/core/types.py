"""The contract between analysis engines and the Fusion Engine.

An engine never returns a single verdict. It returns:
* Signals   - one per model/method, each with its own status, score, input
              quality, reliability and correlation group;
* Evidence  - concrete, inspectable items (a text span, a time segment, a
              frame, a metadata field) that justify the signals;
* Quality   - how usable the input was, with named issues.

Scores are risk-oriented: 0 = no indication, 1 = strong indication. A score is
never fabricated: when a model cannot run, the signal is UNAVAILABLE with a
reason and score=None.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from enum import StrEnum
from typing import Any


class Dimension(StrEnum):
    MEDIA_AUTHENTICITY = "media_authenticity"
    FRAUD_INTENT = "fraud_intent"


class Status(StrEnum):
    OK = "ok"
    UNAVAILABLE = "unavailable"
    INSUFFICIENT = "insufficient_evidence"
    ERROR = "error"
    NOT_APPLICABLE = "not_applicable"


SEVERITIES = ("info", "low", "medium", "high")


@dataclass
class Evidence:
    code: str
    kind: str  # span | segment | frame | metadata | indicator | region
    severity: str = "info"
    score: float | None = None
    start_ms: int | None = None
    end_ms: int | None = None
    span_start: int | None = None
    span_end: int | None = None
    detail: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class Signal:
    source: str  # model or method id from the catalog, e.g. "voice.xlsr-deepfake"
    engine: str
    dimension: Dimension
    status: Status
    score: float | None = None
    input_quality: float = 0.0
    reliability: float = 0.0
    calibrated: bool = False
    correlation_group: str = ""
    reason: str | None = None
    detail: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.status == Status.OK:
            if self.score is None or not (0.0 <= self.score <= 1.0):
                raise ValueError(f"OK signal {self.source} needs a score in [0, 1]")
        else:
            self.score = None  # non-OK signals can never carry a score
        self.input_quality = min(max(float(self.input_quality), 0.0), 1.0)
        self.reliability = min(max(float(self.reliability), 0.0), 1.0)

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["dimension"] = self.dimension.value
        d["status"] = self.status.value
        return d


@dataclass
class Quality:
    score: float
    factors: dict[str, Any] = field(default_factory=dict)
    issues: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class EngineOutput:
    engine: str
    engine_version: str
    status: Status
    signals: list[Signal] = field(default_factory=list)
    evidence: list[Evidence] = field(default_factory=list)
    quality: Quality | None = None
    summary: dict[str, Any] = field(default_factory=dict)
    limitations: list[str] = field(default_factory=list)
    timings_ms: dict[str, float] = field(default_factory=dict)
    models: list[dict[str, Any]] = field(default_factory=list)
    # Binary derived artefacts (e.g. evidence-frame thumbnails). They are user
    # content: the worker stores them encrypted under the case and they are
    # deleted with it. Never serialised into result JSON.
    artifacts: dict[str, bytes] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "engine": self.engine,
            "engine_version": self.engine_version,
            "status": self.status.value,
            "signals": [s.to_dict() for s in self.signals],
            "evidence": [e.to_dict() for e in self.evidence],
            "quality": self.quality.to_dict() if self.quality else None,
            "summary": self.summary,
            "limitations": self.limitations,
            "timings_ms": self.timings_ms,
            "models": self.models,
        }

    @staticmethod
    def signal_from_dict(d: dict[str, Any]) -> Signal:
        return Signal(
            source=d["source"],
            engine=d["engine"],
            dimension=Dimension(d["dimension"]),
            status=Status(d["status"]),
            score=d.get("score"),
            input_quality=d.get("input_quality", 0.0),
            reliability=d.get("reliability", 0.0),
            calibrated=d.get("calibrated", False),
            correlation_group=d.get("correlation_group", ""),
            reason=d.get("reason"),
            detail=d.get("detail") or {},
        )


class Progress:
    """Callback wrapper engines use to report real progress (0-100)."""

    def __init__(self, fn: Any = None) -> None:
        self._fn = fn

    def __call__(self, percent: float, stage: str) -> None:
        if self._fn is not None:
            self._fn(int(max(0, min(100, percent))), stage)


class Cancelled(Exception):
    """Raised by engines when the job was cancelled between stages."""
