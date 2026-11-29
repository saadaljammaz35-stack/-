"""Link Shield static analysis and SSRF guards."""

from __future__ import annotations

import socket

import pytest

from bayyinah_ai.link import safe_fetch
from bayyinah_ai.link.static import analyze_url, osa_distance, skeleton


def codes(url: str) -> set[str]:
    return {f.code for f in analyze_url(url).findings}


@pytest.mark.parametrize("url", ["https://www.alrajhibank.com.sa/ar", "https://my.gov.sa/wps/portal", "https://google.com"])
def test_official_domains_are_recognised_but_not_called_safe(url: str) -> None:
    a = analyze_url(url)
    assert "link.official_domain_match" in codes(url)
    assert a.score < 0.1


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        ("https://alrajhibank.com.sa.verify-login.top/update", "link.brand_in_subdomain"),
        ("http://alrajhlbank.com/login", "link.typosquat_brand"),
        ("https://xn--pple-43d.com", "link.homoglyph_brand"),
        ("https://аpple.com/verify", "link.mixed_script"),
        ("absher-gov.com/renew", "link.fake_government"),
        ("http://user:pass@evil.com", "link.credentials_in_url"),
        ("javascript:alert(1)", "link.dangerous_scheme"),
        ("data:text/html,<script>alert(1)</script>", "link.dangerous_scheme"),
        ("http://2130706433/admin", "link.ip_host"),
        ("http://0x7f000001/", "link.ip_host"),
        ("bit.ly/3xYz", "link.shortener"),
        ("hxxps://amaz0n[.]com/account", "link.homoglyph_brand"),
        ("https://a.b.c.d.e.example.com", "link.excessive_subdomains"),
        ("https://example.com:8443/", "link.nonstandard_port"),
    ],
)
def test_deception_patterns(url: str, expected: str) -> None:
    assert expected in codes(url)


def test_lure_domain_with_login_page_is_a_phishing_pattern() -> None:
    a = analyze_url("https://secure-account-verify.top/login?session=update")
    found = {f.code for f in a.findings}
    assert {"link.suspicious_tld", "link.bait_words_in_domain", "link.phishing_pattern"} <= found
    assert a.score >= 0.65


@pytest.mark.parametrize(
    "url",
    [
        "https://example.top/",
        "https://secure-shop.com/",
        "https://www.account-team.com/about",
        "https://google.com/accounts/login",
    ],
)
def test_single_weak_cues_do_not_make_a_phishing_pattern(url: str) -> None:
    assert "link.phishing_pattern" not in codes(url)


def test_https_is_not_treated_as_safety() -> None:
    a = analyze_url("https://alrajhibank-secure-login.top/")
    assert a.score > 0.5


def test_ip_hosts_have_no_registrable_domain() -> None:
    assert analyze_url("http://2130706433/").registrable_domain is None


def test_osa_distance_and_skeleton() -> None:
    assert osa_distance("alrajhibank", "alrajhlbank") == 1
    assert osa_distance("paypal", "papyal") == 1  # transposition
    assert skeleton("аpple") == "apple"
    assert skeleton("amaz0n") == "amazon"


# ── SSRF guards ──────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "ip",
    ["127.0.0.1", "10.0.0.5", "172.16.3.4", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0",
     "::1", "fe80::1", "fc00::1", "::ffff:127.0.0.1", "224.0.0.1"],
)  # fmt: skip
def test_non_public_addresses_blocked(ip: str) -> None:
    assert not safe_fetch.is_public_ip(ip)


def test_public_address_allowed() -> None:
    assert safe_fetch.is_public_ip("1.1.1.1")


def test_dns_resolving_to_private_is_blocked(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake(host, port, *a, **k):  # type: ignore[no-untyped-def]
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.1.2.3", port))]

    monkeypatch.setattr(socket, "getaddrinfo", fake)
    res = safe_fetch.fetch("https://innocent-looking.example/")
    assert res.blocked == "non_public_address"


def test_mixed_public_and_private_dns_answer_is_blocked(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake(host, port, *a, **k):  # type: ignore[no-untyped-def]
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("1.1.1.1", port)),
                (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", port))]  # fmt: skip

    monkeypatch.setattr(socket, "getaddrinfo", fake)
    assert safe_fetch.fetch("https://rebind.example/").blocked == "non_public_address"


@pytest.mark.parametrize(
    ("url", "code"),
    [
        ("ftp://example.com/", "scheme_not_allowed"),
        ("file:///etc/passwd", "scheme_not_allowed"),
        ("http://user:pw@example.com/", "credentials_in_url"),
        ("http://example.com:22/", "port_not_allowed"),
        ("http://localhost/", "non_public_address"),
        ("http://metadata.google.internal/", "non_public_address"),
    ],
)
def test_fetch_validation(url: str, code: str) -> None:
    assert safe_fetch.fetch(url).blocked == code
