"""BAYYINAH Competition Mode.

* GET  /demo/cases              documented demo cases (source, licence, ground truth)
* POST /demo/cases/{id}/run     LIVE: creates a real analysis from the demo files,
                                through the same validation and engines as user uploads
* GET  /demo/recorded/{id}      a previously recorded result for offline presentation,
                                always returned with recorded=true and its timestamp

Recorded results are never presented as live inference.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ...core.config import REPO_ROOT, get_settings
from ...core.db import get_db
from ...core.errors import NotFound
from ...services import analyses as svc
from ..deps import Principal, current_principal, rate_limit
from .analyses import case_out

router = APIRouter(prefix="/demo", tags=["competition-mode"])
DEMO_DIR = REPO_ROOT / "datasets" / "samples" / "demo"


def _manifest() -> dict[str, Any]:
    path = DEMO_DIR / "manifest.json"
    if not path.exists():
        return {"cases": []}
    return json.loads(path.read_text(encoding="utf-8"))


def _case(case_id: str) -> dict[str, Any]:
    for c in _manifest().get("cases", []):
        if c["id"] == case_id:
            return c
    raise NotFound("demo case not found")


@router.get("/cases")
def cases() -> dict[str, Any]:
    if not get_settings().demo_mode_enabled:
        return {"enabled": False, "cases": []}
    out = []
    for c in _manifest().get("cases", []):
        files_ok = all((DEMO_DIR / i["file"]).exists() for i in c.get("inputs", []) if "file" in i)
        out.append({**c, "available": files_ok, "recorded_available": (DEMO_DIR / "recorded" / f"{c['id']}.json").exists()})
    return {"enabled": True, "cases": out}


@router.post("/cases/{case_id}/run", status_code=201)
def run(case_id: str, p: Principal = Depends(current_principal), db: Session = Depends(get_db)) -> dict[str, Any]:
    if not get_settings().demo_mode_enabled:
        raise NotFound("competition mode is disabled")
    rate_limit("analyses", f"user:{p.id}")
    spec = _case(case_id)
    title = f"[DEMO] {spec['title']['en']}"
    case = svc.create_case(db, p, spec["kind"], title[:120], False)
    case.is_demo = True
    for inp in spec.get("inputs", []):
        if inp["type"] in ("text", "link"):
            svc.add_content(db, p, case, inp["type"], inp["value"])
        else:
            path = DEMO_DIR / inp["file"]
            if not path.exists():
                raise NotFound(f"demo sample missing: {inp['file']}")
            with path.open("rb") as fh:
                svc.ingest_upload(db, p, case, fh, Path(inp["file"]).name)
    svc.start_case(db, p, case)
    db.commit()
    return {"live": True, "analysis": case_out(db, case).model_dump(mode="json")}


@router.get("/recorded/{case_id}")
def recorded(case_id: str) -> dict[str, Any]:
    _case(case_id)
    path = DEMO_DIR / "recorded" / f"{case_id}.json"
    if not path.exists():
        raise NotFound("no recorded result for this case")
    data = json.loads(path.read_text(encoding="utf-8"))
    return {"recorded": True, "notice": {"ar": "نتيجة مسجلة مسبقًا وليست تحليلًا حيًا.",
                                         "en": "Pre-recorded result - not live inference."}, **data}  # fmt: skip
