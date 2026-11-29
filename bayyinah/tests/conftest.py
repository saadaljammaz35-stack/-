"""Shared test fixtures.

Integration tests run against a real PostgreSQL database (BAYYINAH_TEST_DATABASE_URL,
default: local bayyinah_test). The schema is created with the real Alembic
migration, so the tests also exercise the migration itself.
"""

from __future__ import annotations

import os
import shutil
import tempfile
import time
import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest

_TMP = Path(tempfile.mkdtemp(prefix="bayyinah-test-"))
os.environ.update(
    {
        "BAYYINAH_ENV": "test",
        "BAYYINAH_DATABASE_URL": os.environ.get(
            "BAYYINAH_TEST_DATABASE_URL", "postgresql+psycopg://bayyinah:bayyinah-dev-only@localhost:5432/bayyinah_test"
        ),
        "BAYYINAH_STORAGE_LOCAL_ROOT": str(_TMP / "storage"),
        "BAYYINAH_TEMP_DIR": str(_TMP / "tmp"),
        "BAYYINAH_REDIS_URL": "",
        "BAYYINAH_ADMIN_REQUIRE_MFA": "true",
        "BAYYINAH_JOB_TIMEOUT_SECONDS": "600",
    }
)

ROOT = Path(__file__).resolve().parents[1]
STRONG = "Truth-Before-Trust-2026"


def _db_available() -> bool:
    try:
        import psycopg

        url = os.environ["BAYYINAH_DATABASE_URL"].replace("postgresql+psycopg://", "postgresql://")
        with psycopg.connect(url, connect_timeout=3):
            return True
    except Exception:
        return False


DB_OK = _db_available()


@pytest.fixture(scope="session")
def migrated_db() -> Iterator[None]:
    if not DB_OK:
        pytest.skip("PostgreSQL test database not available")
    import psycopg
    from alembic import command
    from alembic.config import Config

    url = os.environ["BAYYINAH_DATABASE_URL"].replace("postgresql+psycopg://", "postgresql://")
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute("DROP SCHEMA public CASCADE")
        conn.execute("CREATE SCHEMA public")
    cfg = Config(str(ROOT / "alembic.ini"))
    command.upgrade(cfg, "head")
    yield


@pytest.fixture()
def app_client(migrated_db: None):  # type: ignore[no-untyped-def]
    from fastapi.testclient import TestClient

    from bayyinah_api.core.ratelimit import get_rate_limiter
    from bayyinah_api.main import create_app

    get_rate_limiter().reset()
    with TestClient(create_app(), base_url="http://testserver") as c:
        yield c


class UserSession:
    def __init__(self, client, email: str, password: str, data: dict):  # type: ignore[no-untyped-def]
        self.c = client
        self.email = email
        self.password = password
        self.data = data
        self.id = data["user"]["id"]

    @property
    def h(self) -> dict[str, str]:
        return {"X-CSRF-Token": self.c.cookies.get("bayyinah_csrf") or ""}

    def get(self, path: str, **kw):  # type: ignore[no-untyped-def]
        return self.c.get("/api/v1" + path, **kw)

    def post(self, path: str, **kw):  # type: ignore[no-untyped-def]
        kw.setdefault("headers", {}).update(self.h)
        return self.c.post("/api/v1" + path, **kw)

    def patch(self, path: str, **kw):  # type: ignore[no-untyped-def]
        kw.setdefault("headers", {}).update(self.h)
        return self.c.patch("/api/v1" + path, **kw)

    def delete(self, path: str, **kw):  # type: ignore[no-untyped-def]
        kw.setdefault("headers", {}).update(self.h)
        return self.c.delete("/api/v1" + path, **kw)


@pytest.fixture()
def make_user(migrated_db: None):  # type: ignore[no-untyped-def]
    from fastapi.testclient import TestClient

    from bayyinah_api.core.ratelimit import get_rate_limiter
    from bayyinah_api.main import create_app

    get_rate_limiter().reset()
    app = create_app()
    clients: list[TestClient] = []

    def _make(name: str = "user", **extra) -> UserSession:  # type: ignore[no-untyped-def]
        c = TestClient(app, base_url="http://testserver")
        c.__enter__()
        clients.append(c)
        email = f"{name}-{uuid.uuid4().hex[:10]}@example.com"
        body = {"email": email, "password": STRONG, "display_name": name, "accept_terms": True,
                "accept_privacy_notice": True, **extra}  # fmt: skip
        r = c.post("/api/v1/auth/register", json=body)
        assert r.status_code == 201, r.text
        return UserSession(c, email, STRONG, r.json())

    yield _make
    for c in clients:
        c.__exit__(None, None, None)


def drain_queue(max_seconds: float = 600) -> None:
    """Run the real worker in-process until the queue is empty."""
    from bayyinah_worker.main import Worker

    w = Worker()
    w.last_sweep = time.monotonic()  # skip the sweep during tests unless asked
    deadline = time.monotonic() + max_seconds
    try:
        while time.monotonic() < deadline:
            if not w.tick():
                if not w.tick():
                    break
    finally:
        w.executor.kill()


@pytest.fixture(scope="session", autouse=True)
def _cleanup_tmp() -> Iterator[None]:
    yield
    shutil.rmtree(_TMP, ignore_errors=True)


def models_ready(*ids: str) -> bool:
    from bayyinah_inference.catalog import Availability, check_availability, load_catalog

    cat = load_catalog()
    return all(check_availability(cat[i]).availability == Availability.AVAILABLE for i in ids)
