"""Integration: auth, analysis lifecycle, worker, reports, deletion, privacy, admin."""

from __future__ import annotations

import io
import json
import wave
from datetime import UTC, datetime, timedelta

import numpy as np
import pyotp
import pytest
from PIL import Image

from tests.conftest import drain_queue, models_ready

pytestmark = pytest.mark.db


def wav_bytes(seconds: float = 3.0, kind: str = "tone") -> bytes:
    sr = 16000
    t = np.arange(int(sr * seconds)) / sr
    x = 0.3 * np.sin(2 * np.pi * 220 * t) if kind == "tone" else np.zeros_like(t)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes((x * 32767).astype(np.int16).tobytes())
    return buf.getvalue()


def png_bytes(size: int = 320) -> bytes:
    rng = np.random.default_rng(1)
    img = Image.fromarray((rng.random((size, size, 3)) * 255).astype(np.uint8))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def upload(u, case_id: str, data: bytes, name: str):  # type: ignore[no-untyped-def]
    return u.post(f"/analyses/{case_id}/upload", content=data,
                  headers={"Content-Type": "application/octet-stream", "X-Filename": name})  # fmt: skip


# ── auth ─────────────────────────────────────────────────────────────────────


def test_register_login_me_logout(make_user) -> None:  # type: ignore[no-untyped-def]
    u = make_user("auth")
    me = u.get("/auth/me").json()
    assert me["email"] == u.email and me["roles"] == ["user"]
    assert u.post("/auth/logout").status_code == 204
    assert u.get("/auth/me").status_code == 401


def test_duplicate_email_and_weak_password(make_user, app_client) -> None:  # type: ignore[no-untyped-def]
    u = make_user("dup")
    body = {
        "email": u.email,
        "password": "Another-Strong-1",
        "display_name": "x",
        "accept_terms": True,
        "accept_privacy_notice": True,
    }
    assert app_client.post("/api/v1/auth/register", json=body).status_code == 409
    weak = {**body, "email": "weak@example.com", "password": "short"}
    r = app_client.post("/api/v1/auth/register", json=weak)
    assert r.status_code == 422 and r.json()["error"]["code"] == "weak_password"


def test_terms_must_be_accepted(app_client) -> None:  # type: ignore[no-untyped-def]
    r = app_client.post("/api/v1/auth/register", json={"email": "t@example.com", "password": "Truth-Before-Trust-2026",
                                                         "display_name": "t", "accept_terms": False, "accept_privacy_notice": True})  # fmt: skip
    assert r.status_code == 422


def test_login_lockout_after_failures(make_user, app_client) -> None:  # type: ignore[no-untyped-def]
    u = make_user("lock")
    for _ in range(5):
        r = app_client.post("/api/v1/auth/login", json={"email": u.email, "password": "wrong-password"})
        assert r.status_code == 401 and r.json()["error"]["code"] == "invalid_credentials"
    r = app_client.post("/api/v1/auth/login", json={"email": u.email, "password": u.password})
    assert r.status_code == 423


def test_unknown_and_wrong_password_errors_are_identical(make_user, app_client) -> None:  # type: ignore[no-untyped-def]
    u = make_user("enum")
    a = app_client.post("/api/v1/auth/login", json={"email": u.email, "password": "nope-nope-nope"}).json()["error"]
    b = app_client.post("/api/v1/auth/login", json={"email": "nobody@example.com", "password": "nope-nope-nope"}).json()["error"]
    assert (a["code"], a["message"]) == (b["code"], b["message"])


def test_mobile_bearer_login(make_user, app_client) -> None:  # type: ignore[no-untyped-def]
    u = make_user("mobile")
    r = app_client.post("/api/v1/auth/login", json={"email": u.email, "password": u.password, "client": "mobile"})
    token = r.json()["token"]
    assert token and "bayyinah_session" not in r.cookies
    app_client.cookies.clear()
    h = {"Authorization": f"Bearer {token}"}
    assert app_client.get("/api/v1/auth/me", headers=h).status_code == 200
    # Bearer requests are not subject to CSRF (no ambient credentials)
    r = app_client.post("/api/v1/analyses", json={"kind": "text", "consent_processing": True}, headers=h)
    assert r.status_code == 201


def test_password_change_revokes_other_sessions(make_user, app_client) -> None:  # type: ignore[no-untyped-def]
    u = make_user("pw")
    other = app_client.post("/api/v1/auth/login", json={"email": u.email, "password": u.password, "client": "mobile"}).json()[
        "token"
    ]
    assert (
        u.post("/auth/password", json={"current_password": u.password, "new_password": "Brand-New-Passphrase-77"}).status_code
        == 204
    )
    assert app_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {other}"}).status_code == 401
    assert u.get("/auth/me").status_code == 200


def test_mfa_enrolment_and_verification(make_user) -> None:  # type: ignore[no-untyped-def]
    u = make_user("mfa")
    setup = u.post("/auth/mfa/setup").json()
    assert setup["otpauth_uri"].startswith("otpauth://totp/")
    assert u.post("/auth/mfa/enable", json={"code": "000000"}).status_code == 401
    code = pyotp.TOTP(setup["secret"]).now()
    assert u.post("/auth/mfa/enable", json={"code": code}).json()["mfa_enabled"] is True


def test_totp_codes_cannot_be_replayed(make_user, app_client) -> None:  # type: ignore[no-untyped-def]
    """RFC 6238 §5.2: a verifier must not accept the same one-time code twice."""
    u = make_user("mfa-replay")
    secret = u.post("/auth/mfa/setup").json()["secret"]
    code = pyotp.TOTP(secret).now()
    assert u.post("/auth/mfa/enable", json={"code": code}).status_code == 200

    def fresh_session() -> dict[str, str]:
        r = app_client.post("/api/v1/auth/login", json={"email": u.email, "password": u.password, "client": "mobile"}).json()
        assert r["mfa_required"] is True
        return {"Authorization": f"Bearer {r['token']}"}

    h = fresh_session()
    assert app_client.post("/api/v1/auth/mfa/verify", json={"code": code}, headers=h).status_code == 401
    nxt = pyotp.TOTP(secret).at(datetime.now(UTC) + timedelta(seconds=30))
    assert app_client.post("/api/v1/auth/mfa/verify", json={"code": nxt}, headers=h).status_code == 200
    # …and the newer code is consumed as well.
    assert app_client.post("/api/v1/auth/mfa/verify", json={"code": nxt}, headers=fresh_session()).status_code == 401


def test_minor_needs_guardian_consent(make_user) -> None:  # type: ignore[no-untyped-def]
    u = make_user("minor", is_minor=True)
    r = u.post("/analyses", json={"kind": "text", "consent_processing": True})
    assert r.status_code == 403 and r.json()["error"]["code"] == "guardian_consent_required"
    u.post("/auth/guardian-consent", json={"guardian_name": "Parent Name", "relationship": "parent", "confirm": True})
    assert u.post("/analyses", json={"kind": "text", "consent_processing": True}).status_code == 201


def test_processing_consent_required(make_user) -> None:  # type: ignore[no-untyped-def]
    u = make_user("consent")
    assert u.post("/analyses", json={"kind": "text", "consent_processing": False}).status_code == 422


# ── analysis lifecycle ──────────────────────────────────────────────────────


def test_text_analysis_end_to_end(make_user) -> None:  # type: ignore[no-untyped-def]
    u = make_user("text")
    case = u.post("/analyses", json={"kind": "text", "consent_processing": True}).json()
    msg = "عميلنا العزيز سيتم إيقاف حسابك خلال ساعة، أرسل لي رمز التحقق اللي وصلك https://alrajhi-verify.top/x"
    assert u.post(f"/analyses/{case['id']}/content", json={"kind": "text", "value": msg}).status_code == 201
    assert u.post(f"/analyses/{case['id']}/start").status_code == 202
    drain_queue()
    d = u.get(f"/analyses/{case['id']}").json()
    assert d["status"] == "completed"
    assert d["risk_level"] == "high_risk"
    s = d["summary"]
    assert s["fraud_intent_risk"]["status"] == "ok"
    assert s["media_authenticity_risk"]["status"] == "not_applicable"
    ev = u.get(f"/analyses/{case['id']}/evidence").json()
    engines = {r["engine"] for r in ev["results"]}
    assert {"language", "link", "fusion"} <= engines
    otp = [
        e
        for r in ev["results"]
        if r["engine"] == "language"
        for e in r["result"]["evidence"]
        if e["code"] == "language.otp_request"
    ]
    assert otp and msg[otp[0]["span_start"] : otp[0]["span_end"]] == otp[0]["detail"]["matched"]


def test_link_analysis(make_user) -> None:  # type: ignore[no-untyped-def]
    u = make_user("link")
    case = u.post("/analyses", json={"kind": "link", "consent_processing": True}).json()
    u.post(f"/analyses/{case['id']}/content", json={"kind": "link", "value": "https://аpple.com/verify-account"})
    u.post(f"/analyses/{case['id']}/start")
    drain_queue()
    d = u.get(f"/analyses/{case['id']}").json()
    assert d["status"] == "completed" and d["risk_level"] in ("high_risk", "needs_verification")


def test_silent_audio_gives_insufficient_evidence_not_safe(make_user) -> None:  # type: ignore[no-untyped-def]
    u = make_user("silence")
    case = u.post("/analyses", json={"kind": "audio", "consent_processing": True}).json()
    r = upload(u, case["id"], wav_bytes(3, "silence"), "silence.wav")
    assert r.status_code == 201, r.text
    assert r.json()["detected_format"] == "wav"
    u.post(f"/analyses/{case['id']}/start")
    drain_queue()
    d = u.get(f"/analyses/{case['id']}").json()
    assert d["status"] == "completed"
    assert d["risk_level"] in ("insufficient_evidence", "analysis_unavailable")


@pytest.mark.models
@pytest.mark.skipif(not models_ready("image.communityforensics-vit", "vision.yunet-face"), reason="image models not downloaded")
def test_image_analysis_runs_real_model(make_user) -> None:  # type: ignore[no-untyped-def]
    u = make_user("image")
    case = u.post("/analyses", json={"kind": "image", "consent_processing": True}).json()
    assert upload(u, case["id"], png_bytes(), "noise.png").status_code == 201
    u.post(f"/analyses/{case['id']}/start")
    drain_queue()
    ev = u.get(f"/analyses/{case['id']}/evidence").json()
    img = next(r for r in ev["results"] if r["engine"] == "image")["result"]
    synth = next(s for s in img["signals"] if s["source"] == "image.communityforensics-vit")
    assert synth["status"] == "ok" and 0.0 <= synth["score"] <= 1.0
    assert len(img["summary"]["tiles"]) == 0 or all(0 <= t["score"] <= 1 for t in img["summary"]["tiles"])
    prov = next(r for r in ev["results"] if r["engine"] == "provenance")["result"]
    assert prov["summary"]["state"] == "absent"  # absence is reported, never penalised
    assert all(s["status"] != "ok" for s in prov["signals"])


def test_report_export_json_and_html(make_user) -> None:  # type: ignore[no-untyped-def]
    u = make_user("report")
    case = u.post("/analyses", json={"kind": "text", "consent_processing": True}).json()
    u.post(
        f"/analyses/{case['id']}/content", json={"kind": "text", "value": "<script>alert('x')</script> أرسل لي رمز التحقق فورًا"}
    )
    u.post(f"/analyses/{case['id']}/start")
    drain_queue()
    rj = u.get(f"/analyses/{case['id']}/report").json()
    assert rj["inputs"][0]["sha256"] and rj["fusion"]["engine_version"] and rj["disclaimer"]["ar"]
    rh = u.get(f"/analyses/{case['id']}/report", params={"format": "html", "lang": "en"})
    assert rh.status_code == 200 and "<script>alert" not in rh.text and "&lt;script&gt;" in rh.text


def test_cancel_queued_analysis(make_user) -> None:  # type: ignore[no-untyped-def]
    u = make_user("cancel")
    case = u.post("/analyses", json={"kind": "text", "consent_processing": True}).json()
    u.post(f"/analyses/{case['id']}/content", json={"kind": "text", "value": "رسالة عادية للتجربة فقط"})
    u.post(f"/analyses/{case['id']}/start")
    d = u.post(f"/analyses/{case['id']}/cancel").json()
    assert d["status"] == "cancelled" and all(j["status"] == "cancelled" for j in d["jobs"])


def test_inputs_cannot_change_after_start(make_user) -> None:  # type: ignore[no-untyped-def]
    u = make_user("frozen")
    case = u.post("/analyses", json={"kind": "text", "consent_processing": True}).json()
    u.post(f"/analyses/{case['id']}/content", json={"kind": "text", "value": "رسالة عادية للتجربة"})
    u.post(f"/analyses/{case['id']}/start")
    r = u.post(f"/analyses/{case['id']}/content", json={"kind": "text", "value": "إضافة متأخرة"})
    assert r.status_code == 409


def test_pagination(make_user) -> None:  # type: ignore[no-untyped-def]
    u = make_user("page")
    for _ in range(5):
        u.post("/analyses", json={"kind": "text", "consent_processing": True})
    p1 = u.get("/analyses", params={"limit": 2}).json()
    p2 = u.get("/analyses", params={"limit": 2, "cursor": p1["next_cursor"]}).json()
    ids = {i["id"] for i in p1["items"]} | {i["id"] for i in p2["items"]}
    assert len(ids) == 4 and p2["next_cursor"]


def test_delete_media_original_keeps_results(make_user) -> None:  # type: ignore[no-untyped-def]
    u = make_user("delmedia")
    case = u.post("/analyses", json={"kind": "audio", "consent_processing": True}).json()
    m = upload(u, case["id"], wav_bytes(2, "silence"), "a.wav").json()
    u.post(f"/analyses/{case['id']}/start")
    drain_queue()
    assert u.delete(f"/analyses/{case['id']}/media/{m['id']}").status_code == 204
    d = u.get(f"/analyses/{case['id']}").json()
    assert d["media"][0]["storage_state"] == "deleted" and d["summary"] is not None


def test_retention_sweep_deletes_originals(make_user) -> None:  # type: ignore[no-untyped-def]

    from bayyinah_api.core.db import session_scope
    from bayyinah_api.core.models import MediaFile
    from bayyinah_worker.main import Worker

    u = make_user("retention")
    case = u.post("/analyses", json={"kind": "audio", "consent_processing": True}).json()
    m = upload(u, case["id"], wav_bytes(2, "silence"), "a.wav").json()
    u.post(f"/analyses/{case['id']}/start")
    drain_queue()
    with session_scope() as db:
        row = db.get(MediaFile, m["id"])
        assert row.original_delete_after is not None  # scheduled by policy after processing
        row.original_delete_after = datetime.now(UTC) - timedelta(seconds=1)
    counts = Worker().sweep()
    assert counts["originals"] >= 1
    assert u.get(f"/analyses/{case['id']}").json()["media"][0]["storage_state"] == "deleted"


# ── privacy ──────────────────────────────────────────────────────────────────


def test_export_and_account_deletion(make_user, app_client) -> None:  # type: ignore[no-untyped-def]
    u = make_user("privacy")
    case = u.post("/analyses", json={"kind": "text", "consent_processing": True}).json()
    u.post(f"/analyses/{case['id']}/content", json={"kind": "text", "value": "رسالة للتجربة فقط لا غير"})
    u.post(f"/analyses/{case['id']}/start")
    drain_queue()
    exp = u.post("/privacy/export").json()
    data = json.loads(u.get(exp["download"].removeprefix("/api/v1")).content)
    assert data["account"]["email"] == u.email and len(data["analyses"]) == 1
    r = u.post("/privacy/delete", json={"scope": "account", "confirm": "DELETE", "password": "wrong"})
    assert r.status_code == 401
    r = u.post("/privacy/delete", json={"scope": "account", "confirm": "DELETE", "password": u.password})
    assert r.status_code == 200
    assert app_client.post("/api/v1/auth/login", json={"email": u.email, "password": u.password}).status_code == 401


# ── admin ────────────────────────────────────────────────────────────────────


def _make_admin(u) -> None:  # type: ignore[no-untyped-def]
    from sqlalchemy import select

    from bayyinah_api.core.db import session_scope
    from bayyinah_api.core.models import Role, UserRole

    with session_scope() as db:
        role = db.execute(select(Role).where(Role.name == "admin")).scalar_one()
        db.add(UserRole(user_id=u.id, role_id=role.id))


def test_admin_requires_role_and_mfa_and_shows_real_counts(make_user) -> None:  # type: ignore[no-untyped-def]
    normal = make_user("normal")
    assert normal.get("/admin/overview").status_code == 403
    admin = make_user("admin")
    _make_admin(admin)
    r = admin.get("/admin/overview")
    assert r.status_code == 403 and r.json()["error"]["code"] == "mfa_required"
    secret = admin.post("/auth/mfa/setup").json()["secret"]
    admin.post("/auth/mfa/enable", json={"code": pyotp.TOTP(secret).now()})
    ov = admin.get("/admin/overview").json()
    from sqlalchemy import func, select

    from bayyinah_api.core.db import session_scope
    from bayyinah_api.core.models import User

    with session_scope() as db:
        assert ov["users"]["total"] == db.execute(select(func.count()).select_from(User)).scalar_one()
    users = admin.get("/admin/users").json()
    blob = json.dumps(users)
    assert "transcript" not in blob and "value" not in blob
    assert admin.get("/admin/models").status_code == 200
