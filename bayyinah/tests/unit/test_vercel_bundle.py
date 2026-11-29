"""The Vercel "lite" bundle (deploy/vercel-api) must be an exact, current copy of the sources."""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

from bayyinah_api.core.config import Settings

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "build_vercel_api.py"


def _builder():  # type: ignore[no-untyped-def]
    spec = importlib.util.spec_from_file_location("build_vercel_api", SCRIPT)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_bundle_is_current(tmp_path: Path) -> None:
    b = _builder()
    fresh = tmp_path / "vercel-api"
    b.build(fresh)
    stale = b.differences(fresh, b.OUT)
    assert not stale, f"deploy/vercel-api is stale, run scripts/build_vercel_api.py: {stale[:10]}"


def test_lite_profile_disables_every_model_it_cannot_run() -> None:
    b = _builder()
    profile = b.lite_profile()
    disabled = set(profile["BAYYINAH_DISABLED_MODELS"].split(","))
    assert not disabled & set(b.LITE_MODELS)
    assert {"voice.xlsr-deepfake", "language.mdeberta-xnli", "provenance.c2pa"} <= disabled
    assert profile["BAYYINAH_MEDIA_ANALYSIS_ENABLED"] == "false"
    assert profile["BAYYINAH_ENV"] == "production"
    # Secrets are never baked into the bundle.
    assert not {"BAYYINAH_SECRET_KEY", "BAYYINAH_STORAGE_ENCRYPTION_KEY", "BAYYINAH_DATABASE_URL"} & set(profile)


@pytest.mark.parametrize(
    ("given", "expected"),
    [
        ("postgres://u:p@h/db?sslmode=require", "postgresql+psycopg://u:p@h/db?sslmode=require"),
        ("postgresql://u:p@h/db", "postgresql+psycopg://u:p@h/db"),
        ("postgresql+psycopg://u:p@h/db", "postgresql+psycopg://u:p@h/db"),
    ],
)
def test_database_url_gets_the_psycopg_driver(given: str, expected: str) -> None:
    assert Settings(database_url=given).database_url == expected
