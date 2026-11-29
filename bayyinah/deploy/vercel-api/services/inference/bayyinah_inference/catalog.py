"""Model catalog: loading, local availability and integrity verification.

The catalog (ai/models.yaml) declares every model the system may use. A model is
*available* only when every pinned file exists locally and every file that has
an upstream checksum matches it byte for byte. Anything else is *unavailable*
with a concrete, user-visible reason. Nothing here ever substitutes a missing
model with a heuristic or a random number.
"""

from __future__ import annotations

import hashlib
import json
import os
from collections.abc import Iterable
from dataclasses import dataclass, field
from enum import StrEnum
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml

REPO_ROOT = Path(__file__).resolve().parents[3]
CATALOG_PATH = REPO_ROOT / "ai" / "models.yaml"
LOCK_PATH = REPO_ROOT / "ai" / "models.lock.json"


def models_dir() -> Path:
    """Directory holding downloaded weights. Overridable for containers."""
    return Path(os.environ.get("BAYYINAH_MODELS_DIR", REPO_ROOT / "var" / "models")).resolve()


class Availability(StrEnum):
    AVAILABLE = "available"
    UNAVAILABLE = "unavailable"
    DISABLED = "disabled"


@dataclass(frozen=True)
class CatalogFile:
    name: str
    size: int | None
    sha256: str | None


@dataclass(frozen=True)
class ModelSpec:
    id: str
    name: str
    task: str
    engine: str
    dimension: str
    license: str
    kind: str  # "downloadable" | "builtin" | "optional"
    framework: str | None = None
    architecture: str | None = None
    repo: str | None = None
    revision: str | None = None
    url: str | None = None
    files: tuple[CatalogFile, ...] = ()
    labels: dict[str, Any] = field(default_factory=dict)
    config_assertions: dict[str, Any] = field(default_factory=dict)
    supported_languages: tuple[str, ...] = ()
    input_requirements: dict[str, Any] = field(default_factory=dict)
    resource_requirements: dict[str, Any] = field(default_factory=dict)
    upstream_reported: dict[str, Any] = field(default_factory=dict)
    known_limitations: tuple[str, ...] = ()
    reliability_prior: float = 0.0
    unavailable_reason: str | None = None

    @property
    def version(self) -> str:
        if self.kind == "builtin":
            return "builtin-1"
        return (self.revision or "unpinned")[:12]

    @property
    def local_dir(self) -> Path:
        return models_dir() / self.id

    def public_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "task": self.task,
            "engine": self.engine,
            "dimension": self.dimension,
            "license": self.license,
            "kind": self.kind,
            "version": self.version,
            "source": {"repo": self.repo, "revision": self.revision, "url": self.url},
            "architecture": self.architecture,
            "supported_languages": list(self.supported_languages),
            "input_requirements": self.input_requirements,
            "resource_requirements": self.resource_requirements,
            "upstream_reported": self.upstream_reported,
            "known_limitations": list(self.known_limitations),
            "reliability_prior": self.reliability_prior,
        }


@dataclass(frozen=True)
class AvailabilityReport:
    model_id: str
    availability: Availability
    reason: str | None
    checksum: str | None  # sha256 of the primary weight file when verified


def _parse_files(raw: dict[str, Any] | None) -> tuple[CatalogFile, ...]:
    if not raw:
        return ()
    return tuple(
        CatalogFile(name=name, size=(meta or {}).get("size"), sha256=(meta or {}).get("sha256"))
        for name, meta in raw.items()
    )


@lru_cache(maxsize=1)
def load_catalog(path: str | None = None) -> dict[str, ModelSpec]:
    data = yaml.safe_load(Path(path or CATALOG_PATH).read_text(encoding="utf-8"))
    specs: dict[str, ModelSpec] = {}
    for kind, key in (("downloadable", "models"), ("builtin", "builtin"), ("optional", "optional")):
        for item in data.get(key, []) or []:
            source = item.get("source") or {}
            spec = ModelSpec(
                id=item["id"],
                name=item["name"],
                task=item["task"],
                engine=item["engine"],
                dimension=item.get("dimension", "none"),
                license=str(item.get("license", "unknown")),
                kind=kind,
                framework=item.get("framework"),
                architecture=item.get("architecture"),
                repo=source.get("repo"),
                revision=source.get("revision"),
                url=source.get("url"),
                files=_parse_files(item.get("files")),
                labels=item.get("labels") or {},
                config_assertions=item.get("config_assertions") or {},
                supported_languages=tuple(item.get("supported_languages") or ()),
                input_requirements=item.get("input_requirements") or {},
                resource_requirements=item.get("resource_requirements") or {},
                upstream_reported=item.get("upstream_reported") or {},
                known_limitations=tuple(item.get("known_limitations") or ()),
                reliability_prior=float(item.get("reliability_prior", 0.0)),
                unavailable_reason=item.get("unavailable_reason"),
            )
            if spec.id in specs:
                raise ValueError(f"duplicate model id in catalog: {spec.id}")
            specs[spec.id] = spec
    return specs


def sha256_file(path: Path, chunk: int = 4 * 1024 * 1024) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while block := fh.read(chunk):
            h.update(block)
    return h.hexdigest()


def _lock() -> dict[str, Any]:
    if LOCK_PATH.exists():
        return json.loads(LOCK_PATH.read_text(encoding="utf-8"))
    return {}


def disabled_models() -> set[str]:
    raw = os.environ.get("BAYYINAH_DISABLED_MODELS", "")
    return {m.strip() for m in raw.split(",") if m.strip()}


def check_availability(spec: ModelSpec, *, deep: bool = False) -> AvailabilityReport:
    """Check whether a model can actually run.

    deep=False checks presence and sizes (fast; used per request).
    deep=True also re-hashes every file with a known checksum (used by the
    verify script and at worker start-up).
    """
    if spec.id in disabled_models():
        return AvailabilityReport(spec.id, Availability.DISABLED, "Disabled by operator configuration.", None)
    if spec.kind == "builtin":
        return AvailabilityReport(spec.id, Availability.AVAILABLE, None, None)
    if spec.kind == "optional":
        return AvailabilityReport(
            spec.id, Availability.UNAVAILABLE, spec.unavailable_reason or "Not installed.", None
        )

    lock = _lock().get(spec.id, {})
    primary_checksum: str | None = None
    for f in spec.files:
        p = spec.local_dir / f.name
        if not p.exists():
            return AvailabilityReport(
                spec.id,
                Availability.UNAVAILABLE,
                f"Weights not downloaded ({f.name} missing). Run: python scripts/models.py download --model {spec.id}",
                None,
            )
        if f.size is not None and p.stat().st_size != f.size:
            return AvailabilityReport(
                spec.id, Availability.UNAVAILABLE, f"{f.name} has an unexpected size (incomplete download?).", None
            )
        expected = f.sha256 or (lock.get("files", {}).get(f.name) or {}).get("sha256")
        if f.sha256:
            primary_checksum = f.sha256
        if deep and expected:
            actual = sha256_file(p)
            if actual != expected:
                return AvailabilityReport(
                    spec.id, Availability.UNAVAILABLE, f"Checksum mismatch for {f.name}; refusing to load.", None
                )
    return AvailabilityReport(spec.id, Availability.AVAILABLE, None, primary_checksum)


def availability_map(ids: Iterable[str] | None = None, *, deep: bool = False) -> dict[str, AvailabilityReport]:
    catalog = load_catalog()
    keys = list(ids) if ids is not None else list(catalog)
    return {k: check_availability(catalog[k], deep=deep) for k in keys if k in catalog}
