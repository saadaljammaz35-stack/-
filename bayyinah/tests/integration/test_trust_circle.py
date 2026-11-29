"""Trust Circle: pairing, confirm/deny, challenge-response, expiry, limits, fusion refresh."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from tests.conftest import drain_queue

pytestmark = pytest.mark.db


def paired(make_user):  # type: ignore[no-untyped-def]
    owner, contact = make_user("owner"), make_user("brother")
    inv = owner.post("/trust/contacts", json={"label": "أخي"}).json()
    assert len(inv["invite_code"]) == 10 and inv["status"] == "invited"
    r = contact.post("/trust/contacts/redeem", json={"code": inv["invite_code"].lower()})
    assert r.status_code == 200 and r.json()["status"] == "active"
    return owner, contact, inv["id"]


def test_invite_is_single_use_and_not_self(make_user) -> None:  # type: ignore[no-untyped-def]
    owner = make_user("o")
    inv = owner.post("/trust/contacts", json={"label": "x"}).json()
    assert owner.post("/trust/contacts/redeem", json={"code": inv["invite_code"]}).status_code == 422
    a, b = make_user("a"), make_user("b")
    assert a.post("/trust/contacts/redeem", json={"code": inv["invite_code"]}).status_code == 200
    assert b.post("/trust/contacts/redeem", json={"code": inv["invite_code"]}).status_code == 404


def test_request_only_to_active_contacts(make_user) -> None:  # type: ignore[no-untyped-def]
    owner = make_user("o2")
    inv = owner.post("/trust/contacts", json={"label": "pending"}).json()
    r = owner.post("/trust/requests", json={"contact_id": inv["id"], "summary": "طلب تحويل 5000 ريال"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "contact_not_active"


def test_code_is_visible_only_to_the_contact(make_user) -> None:  # type: ignore[no-untyped-def]
    owner, contact, cid = paired(make_user)
    req = owner.post("/trust/requests", json={"contact_id": cid, "summary": "اتصال يطلب تحويل 5000 ريال"}).json()
    assert "challenge_code" not in req
    out = owner.get("/trust/requests").json()["outgoing"][0]
    assert "challenge_code" not in out
    incoming = contact.get("/trust/requests").json()["incoming"][0]
    assert len(incoming["challenge_code"]) == 6 and incoming["summary"].startswith("اتصال")


def test_challenge_response_passes_with_correct_code(make_user) -> None:  # type: ignore[no-untyped-def]
    owner, contact, cid = paired(make_user)
    req = owner.post("/trust/requests", json={"contact_id": cid, "summary": "طلب تحويل"}).json()
    code = contact.get("/trust/requests").json()["incoming"][0]["challenge_code"]
    assert owner.post(f"/trust/requests/{req['id']}/challenge", json={"code": "000000" if code != "000000" else "111111"}).json()["matched"] is False
    ok = owner.post(f"/trust/requests/{req['id']}/challenge", json={"code": code}).json()
    assert ok["matched"] is True and ok["status"] == "challenge_passed"
    # single use
    assert owner.post(f"/trust/requests/{req['id']}/challenge", json={"code": code}).status_code == 409
    assert "challenge_code" not in contact.get("/trust/requests").json()["incoming"][0]


def test_attempt_limit_locks_challenge(make_user) -> None:  # type: ignore[no-untyped-def]
    owner, contact, cid = paired(make_user)
    req = owner.post("/trust/requests", json={"contact_id": cid, "summary": "طلب تحويل"}).json()
    code = contact.get("/trust/requests").json()["incoming"][0]["challenge_code"]
    wrong = "999999" if code != "999999" else "888888"
    for _i in range(5):
        r = owner.post(f"/trust/requests/{req['id']}/challenge", json={"code": wrong}).json()
    assert r["status"] == "challenge_failed" and r["attempts_left"] == 0
    assert owner.post(f"/trust/requests/{req['id']}/challenge", json={"code": code}).status_code == 409


def test_expired_request_cannot_be_used(make_user) -> None:  # type: ignore[no-untyped-def]
    from bayyinah_api.core.db import session_scope
    from bayyinah_api.core.models import VerificationRequest

    owner, contact, cid = paired(make_user)
    req = owner.post("/trust/requests", json={"contact_id": cid, "summary": "طلب تحويل"}).json()
    code = contact.get("/trust/requests").json()["incoming"][0]["challenge_code"]
    with session_scope() as db:
        db.get(VerificationRequest, req["id"]).expires_at = datetime.now(UTC) - timedelta(seconds=1)
    assert owner.post(f"/trust/requests/{req['id']}/challenge", json={"code": code}).status_code == 409
    assert contact.post(f"/trust/requests/{req['id']}/respond", json={"response": "confirm"}).status_code == 409
    assert contact.get("/trust/requests").json()["incoming"][0]["status"] == "expired"


def test_only_the_contact_can_respond(make_user) -> None:  # type: ignore[no-untyped-def]
    owner, _contact, cid = paired(make_user)
    stranger = make_user("stranger")
    req = owner.post("/trust/requests", json={"contact_id": cid, "summary": "طلب تحويل"}).json()
    assert stranger.post(f"/trust/requests/{req['id']}/respond", json={"response": "confirm"}).status_code == 404
    assert owner.post(f"/trust/requests/{req['id']}/respond", json={"response": "confirm"}).status_code == 404
    assert stranger.post(f"/trust/requests/{req['id']}/challenge", json={"code": "123456"}).status_code == 404


def test_denial_escalates_linked_analysis(make_user) -> None:  # type: ignore[no-untyped-def]
    owner, contact, cid = paired(make_user)
    case = owner.post("/analyses", json={"kind": "text", "consent_processing": True}).json()
    owner.post(f"/analyses/{case['id']}/content", json={"kind": "text", "value": "كيف حالك؟ أبي أكلمك بموضوع بسيط بعدين"})
    owner.post(f"/analyses/{case['id']}/start")
    drain_queue()
    before = owner.get(f"/analyses/{case['id']}").json()["risk_level"]
    req = owner.post("/trust/requests", json={"contact_id": cid, "summary": "رسالة تدعي أنها منه", "case_id": case["id"]}).json()
    contact.post(f"/trust/requests/{req['id']}/respond", json={"response": "deny"})
    drain_queue()  # the denial enqueues a fusion refresh
    after = owner.get(f"/analyses/{case['id']}").json()
    assert before != "high_risk"
    assert after["risk_level"] == "high_risk"
    assert after["summary"]["identity_verification"]["status"] == "denied"
    assert after["summary"]["reasons"][0]["code"] == "fusion.identity_denied"


def test_revoked_contact_loses_access(make_user) -> None:  # type: ignore[no-untyped-def]
    owner, contact, cid = paired(make_user)
    assert contact.delete(f"/trust/contacts/{cid}").status_code == 204
    r = owner.post("/trust/requests", json={"contact_id": cid, "summary": "طلب تحويل"})
    assert r.status_code == 422
