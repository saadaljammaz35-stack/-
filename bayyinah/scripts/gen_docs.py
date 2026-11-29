#!/usr/bin/env python3
"""Regenerate reference docs from the code itself (re-runnable, nothing hand-copied):
API_REFERENCE.md + openapi.json (FastAPI), DATABASE_SCHEMA.md (SQLAlchemy metadata),
MODEL_CARDS.md (ai/models.yaml), DATASET_CARDS.md (datasets/manifests/*.json)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import yaml  # noqa: E402

from bayyinah_api.core.models import Base  # noqa: E402
from bayyinah_api.main import app  # noqa: E402

ARCH, RES = ROOT / "docs" / "architecture", ROOT / "docs" / "research"
ARCH.mkdir(parents=True, exist_ok=True)
RES.mkdir(parents=True, exist_ok=True)

# ── API ──
spec = app.openapi()
(ARCH / "openapi.json").write_text(json.dumps(spec, ensure_ascii=False, indent=1), encoding="utf-8")
out = [
    "# API Reference",
    "",
    f"Generated from the running FastAPI app by `scripts/gen_docs.py` — {len(spec['paths'])} paths. "
    "Machine-readable spec: [`openapi.json`](openapi.json). Base path `/api/v1`.",
    "",
    "**Auth:** web uses an httpOnly session cookie + double-submit CSRF (`X-CSRF-Token`); mobile uses `Authorization: Bearer`. "
    'Every error is `{"error": {"code", "message", "request_id", "details"}}`. Unsafe creates accept `Idempotency-Key`. '
    "Other users' resources always answer 404 (no existence oracle).",
    "",
]
by_tag: dict[str, list[str]] = {}
for path, ops in spec["paths"].items():
    for method, op in ops.items():
        tag = (op.get("tags") or ["system"])[0]
        summary = (op.get("summary") or "").strip()
        by_tag.setdefault(tag, []).append(f"| `{method.upper()}` | `{path}` | {summary} |")
for tag in sorted(by_tag):
    out += [f"## {tag}", "", "| Method | Path | Summary |", "|---|---|---|", *by_tag[tag], ""]
(ARCH / "API_REFERENCE.md").write_text("\n".join(out), encoding="utf-8")

# ── DB ──
out = [
    "# Database Schema",
    "",
    f"PostgreSQL 16, {len(Base.metadata.tables)} tables, managed by Alembic "
    "(`infrastructure/migrations`). Generated from SQLAlchemy metadata by `scripts/gen_docs.py`.",
    "",
    "User content (message text, transcripts, URLs, frames) is **never** stored in these tables: it lives in "
    "AES-256-GCM encrypted sidecar objects; result rows hold a redacted copy. `audit_logs` is append-only "
    "(UPDATE/DELETE blocked by the `bayyinah_audit_immutable` trigger).",
    "",
]
for name, t in sorted(Base.metadata.tables.items()):
    out += [f"## `{name}`", "", "| Column | Type | Null | Notes |", "|---|---|---|---|"]
    for c in t.columns:
        notes = []
        if c.primary_key:
            notes.append("PK")
        for fk in c.foreign_keys:
            notes.append(f"→ {fk.target_fullname}")
        if c.unique:
            notes.append("unique")
        out.append(f"| {c.name} | {c.type} | {'yes' if c.nullable else 'no'} | {', '.join(notes)} |")
    out.append("")
(ARCH / "DATABASE_SCHEMA.md").write_text("\n".join(out), encoding="utf-8")

# ── Models ──
cat = yaml.safe_load((ROOT / "ai" / "models.yaml").read_text(encoding="utf-8"))
items = cat["models"] if isinstance(cat, dict) and "models" in cat else cat
items = items if isinstance(items, list) else [dict(id=k, **v) for k, v in items.items()]
out = [
    "# Model Cards",
    "",
    "Every model is open, run locally, pinned to an exact revision and verified by SHA-256 "
    "(`python scripts/models.py verify`). Generated from `ai/models.yaml`. Reliability priors are design "
    "hypotheses used by fusion until replaced by measured values (`ai/fusion/reliability.json`).",
    "",
]
for m in items:
    src = m.get("source") or {}
    out += [
        f"## `{m['id']}` — {m.get('name', '')}",
        "",
        f"- **Task:** {m.get('task')} · **engine:** {m.get('engine')} · **dimension:** {m.get('dimension')}",
        f"- **Source:** {src.get('url', '—')} @ `{src.get('revision', '—')}`"
        + (f" · paper: {src['paper']}" if src.get("paper") else ""),
        f"- **Licence:** {m.get('license')} · **framework:** {m.get('framework')} · **architecture:** {m.get('architecture')}",
        f"- **Labels:** `{m.get('labels')}` · **languages:** {m.get('supported_languages')}",
        f"- **Input:** {m.get('input_requirements')}",
        f"- **Resources:** {m.get('resource_requirements')}",
        f"- **Upstream-reported results (not verified by us):** {m.get('upstream_reported')}",
        f"- **Known limitations:** {m.get('known_limitations')}",
        f"- **Reliability prior (hypothesis):** {m.get('reliability_prior')}",
        "",
    ]
(RES / "MODEL_CARDS.md").write_text("\n".join(out), encoding="utf-8")

# ── Datasets ──
out = [
    "# Dataset Cards",
    "",
    "Manifests are committed (ids, labels, licences, hashes); media is **not**. "
    "Fetch with `python scripts/datasets.py fetch <name>` (some require `--accept-terms`). No minors' data; "
    "no cloned voices of real people (synthetic speech comes from MMS-TTS voices).",
    "",
]
for p in sorted((ROOT / "datasets" / "manifests").glob("*.json")):
    d = json.loads(p.read_text(encoding="utf-8"))
    its = d.get("items", [])
    labels = {}
    for i in its:
        labels[i.get("label")] = labels.get(i.get("label"), 0) + 1
    meta = {k: v for k, v in d.items() if k != "items" and not isinstance(v, (list, dict))}
    out += [f"## `{p.stem}`", "", f"- **Items:** {len(its)} · **labels:** {labels}"]
    out += [f"- **{k}:** {v}" for k, v in meta.items()]
    out.append("")
(RES / "DATASET_CARDS.md").write_text("\n".join(out), encoding="utf-8")
print("docs regenerated")
