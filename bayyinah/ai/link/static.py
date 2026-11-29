"""Static URL analysis - no network access, ever.

The link is parsed and inspected as data. It is never opened in a browser and
never fetched here (optional, SSRF-hardened fetching lives in safe_fetch.py
and is disabled by default).
"""

from __future__ import annotations

import ipaddress
import math
import re
import unicodedata
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any
from urllib.parse import unquote, urlsplit

import idna
import tldextract
from confusable_homoglyphs import confusables

from .brands import BAIT_TOKENS, BRANDS, GOV_HINTS, LOGIN_WORDS, SUSPICIOUS_TLDS, URL_SHORTENERS, Brand

WEIGHTS: dict[str, float] = {
    "link.dangerous_scheme": 5.0,
    "link.homoglyph_brand": 3.5,
    "link.credentials_in_url": 3.0,
    "link.typosquat_brand": 3.0,
    "link.fake_government": 3.0,
    "link.brand_in_subdomain": 2.8,
    "link.mixed_script": 2.5,
    "link.ip_host": 2.0,
    "link.punycode": 1.5,
    "link.brand_in_path": 1.5,
    "link.shortener": 1.2,
    "link.nonstandard_port": 1.0,
    "link.excessive_subdomains": 1.0,
    "link.phishing_pattern": 1.0,
    "link.bait_words_in_domain": 1.2,
    "link.suspicious_tld": 0.8,
    "link.login_keywords": 0.8,
    "link.insecure_scheme": 0.6,
    "link.many_hyphens": 0.6,
    "link.long_url": 0.4,
    "link.official_domain_match": -2.0,
}
SEVERITY = {
    "link.dangerous_scheme": "high", "link.homoglyph_brand": "high", "link.credentials_in_url": "high",
    "link.typosquat_brand": "high", "link.fake_government": "high", "link.brand_in_subdomain": "high",
    "link.mixed_script": "high", "link.ip_host": "medium", "link.punycode": "medium", "link.brand_in_path": "medium",
    "link.shortener": "medium", "link.nonstandard_port": "low", "link.excessive_subdomains": "low",
    "link.phishing_pattern": "medium", "link.bait_words_in_domain": "medium",
    "link.suspicious_tld": "low", "link.login_keywords": "low", "link.insecure_scheme": "low",
    "link.many_hyphens": "low", "link.long_url": "low", "link.official_domain_match": "info",
}  # fmt: skip
BIAS = -3.0


@lru_cache(maxsize=1)
def _extractor() -> tldextract.TLDExtract:
    # Bundled Public Suffix List snapshot only: no network fetch at runtime.
    return tldextract.TLDExtract(suffix_list_urls=(), cache_dir=None)


@dataclass
class Finding:
    code: str
    params: dict[str, Any] = field(default_factory=dict)

    @property
    def weight(self) -> float:
        return WEIGHTS[self.code]


@dataclass
class UrlAnalysis:
    input: str
    normalized: str | None
    scheme: str | None
    host_ascii: str | None
    host_unicode: str | None
    registrable_domain: str | None
    suffix: str | None
    findings: list[Finding]
    logit: float
    score: float
    parse_error: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "input": self.input[:500],
            "normalized": self.normalized,
            "scheme": self.scheme,
            "host_ascii": self.host_ascii,
            "host_unicode": self.host_unicode,
            "registrable_domain": self.registrable_domain,
            "suffix": self.suffix,
            "findings": [{"code": f.code, "params": f.params, "weight": f.weight} for f in self.findings],
            "logit": round(self.logit, 3),
            "score": round(self.score, 4),
            "parse_error": self.parse_error,
        }


def osa_distance(a: str, b: str) -> int:
    """Optimal string alignment (Damerau-Levenshtein with adjacent transpositions)."""
    la, lb = len(a), len(b)
    d = [[0] * (lb + 1) for _ in range(la + 1)]
    for i in range(la + 1):
        d[i][0] = i
    for j in range(lb + 1):
        d[0][j] = j
    for i in range(1, la + 1):
        for j in range(1, lb + 1):
            cost = 0 if a[i - 1] == b[j - 1] else 1
            d[i][j] = min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
            if i > 1 and j > 1 and a[i - 1] == b[j - 2] and a[i - 2] == b[j - 1]:
                d[i][j] = min(d[i][j], d[i - 2][j - 2] + 1)
    return d[la][lb]


_DIGIT_LOOKALIKE = str.maketrans({"0": "o", "1": "l", "3": "e", "5": "s", "7": "t", "@": "a", "$": "s"})


def skeleton(label: str) -> str:
    """Map confusable characters to Latin look-alikes (UTS #39 data) and
    common digit substitutions, then lower-case."""
    out = []
    for ch in label:
        if ord(ch) < 128:
            out.append(ch)
            continue
        found = confusables.is_confusable(ch, greedy=True, preferred_aliases=["latin"])
        repl = None
        if found:
            for h in found[0].get("homoglyphs", []):
                c = h.get("c", "")
                if c and all(ord(x) < 128 for x in c):
                    repl = c
                    break
        out.append(repl or ch)
    s = "".join(out).lower()
    return s.translate(_DIGIT_LOOKALIKE).replace("rn", "m").replace("vv", "w")


def _scripts(label: str) -> set[str]:
    scripts = set()
    for ch in label:
        if ch.isalpha():
            name = unicodedata.name(ch, "")
            scripts.add(name.split(" ")[0] if name else "UNKNOWN")
    return scripts


def _brand_labels(b: Brand) -> list[str]:
    return [d.split(".")[0] for d in b.domains]


def _prepare(raw: str) -> str:
    u = raw.strip()
    u = re.sub(r"^hxxp", "http", u, flags=re.IGNORECASE)  # defanged
    u = u.replace("[.]", ".").replace("(.)", ".")
    if not re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", u):
        u = "http://" + u
    return u


def analyze_url(raw: str) -> UrlAnalysis:
    findings: list[Finding] = []
    candidate = _prepare(raw)[:4096]
    try:
        parts = urlsplit(candidate)
    except ValueError as exc:
        return UrlAnalysis(raw, None, None, None, None, None, None, [], BIAS, _sig(BIAS), parse_error=str(exc)[:100])

    scheme = (parts.scheme or "").lower()
    if scheme in {"javascript", "data", "vbscript", "file", "blob"}:
        findings.append(Finding("link.dangerous_scheme", {"scheme": scheme}))
        return _finish(raw, candidate, scheme, None, None, None, None, findings)
    if scheme not in {"http", "https"}:
        findings.append(Finding("link.dangerous_scheme", {"scheme": scheme or "unknown"}))
        return _finish(raw, candidate, scheme, None, None, None, None, findings)

    netloc = parts.netloc
    if "@" in netloc:
        findings.append(Finding("link.credentials_in_url"))
    host = (parts.hostname or "").rstrip(".")
    if not host:
        return UrlAnalysis(raw, None, scheme, None, None, None, None, [], BIAS, _sig(BIAS), parse_error="no host")

    # IP literal hosts (including integer/hex forms that browsers accept)
    ip_like = _as_ip(host)
    if ip_like is not None:
        findings.append(Finding("link.ip_host", {"ip": str(ip_like)}))

    try:
        port = parts.port
    except ValueError:
        port = None
    if port not in (None, 80, 443):
        findings.append(Finding("link.nonstandard_port", {"port": port}))

    # IDN handling: show both the ASCII (punycode) and Unicode forms
    host_unicode = host
    host_ascii = host
    try:
        if any(lbl.startswith("xn--") for lbl in host.split(".")):
            host_unicode = idna.decode(host)
        else:
            host_ascii = idna.encode(host, uts46=True).decode("ascii")
    except idna.IDNAError:
        pass
    if host_ascii != host_unicode or "xn--" in host_ascii:
        findings.append(Finding("link.punycode", {"display": host_unicode, "ascii": host_ascii}))

    ext = _extractor()(host_ascii)
    suffix = ext.suffix or None
    reg = f"{ext.domain}.{ext.suffix}" if ext.domain and ext.suffix else None
    if ip_like is not None:
        reg, suffix = None, None
    reg_unicode_label = host_unicode.split(".")[-(len((suffix or "").split(".")) + 1)] if suffix else host_unicode
    sub = ext.subdomain or ""

    if ip_like is None:
        if any(len(_scripts(lbl) - {"COMMON"}) > 1 for lbl in host_unicode.split(".")) or confusables.is_mixed_script(
            reg_unicode_label
        ):
            findings.append(Finding("link.mixed_script"))
        if sub.count(".") >= 3:
            findings.append(Finding("link.excessive_subdomains", {"depth": sub.count(".") + 1}))
        if reg_unicode_label.count("-") >= 3:
            findings.append(Finding("link.many_hyphens"))
        tld = (suffix or "").split(".")[-1]
        if tld in SUSPICIOUS_TLDS:
            findings.append(Finding("link.suspicious_tld", {"tld": "." + tld}))
        # Bait words inside the registrable name itself ("secure-account-verify.top"): the
        # attacker chose this name; two or more distinct bait words is a deliberate lure.
        label_tokens = {t for t in re.split(r"[^a-z]+", (ext.domain or "").lower()) if t}
        bait = sorted(label_tokens & BAIT_TOKENS)
        if len(bait) >= 2:
            findings.append(Finding("link.bait_words_in_domain", {"words": ", ".join(bait)}))
        if reg in URL_SHORTENERS or host_ascii in URL_SHORTENERS:
            findings.append(Finding("link.shortener", {"service": reg}))

        _brand_checks(findings, reg, reg_unicode_label, ext.domain or "", sub, parts.path or "", host_ascii)

        # Government impersonation: anything that presents itself as government
        # must be under the registry-controlled gov.sa suffix.
        tokens = re.split(r"[.\-_/]", (sub + "." + (ext.domain or "")).lower())
        if suffix != "gov.sa" and any(t in GOV_HINTS for t in tokens if t):
            if not any(f.code == "link.official_domain_match" for f in findings):
                findings.append(Finding("link.fake_government"))

    if scheme == "http":
        findings.append(Finding("link.insecure_scheme"))
    path_q = unquote((parts.path or "") + "?" + (parts.query or "")).lower()
    if any(w in path_q or w in sub.lower() for w in LOGIN_WORDS):
        findings.append(Finding("link.login_keywords"))
    if len(candidate) > 200:
        findings.append(Finding("link.long_url", {"length": len(candidate)}))

    # Classic credential-phishing shape: a throw-away or lure domain combined with login/verify wording.
    # Each part alone is weak; together they are a pattern (never applied to recognised official domains).
    found = {f.code for f in findings}
    if "link.official_domain_match" not in found and (
        ("link.suspicious_tld" in found and found & {"link.login_keywords", "link.bait_words_in_domain"})
        or {"link.bait_words_in_domain", "link.login_keywords"} <= found
    ):
        findings.append(Finding("link.phishing_pattern"))

    return _finish(raw, candidate, scheme, host_ascii, host_unicode, reg, suffix, findings)


def _brand_checks(
    findings: list[Finding], reg: str | None, reg_unicode_label: str, label: str, sub: str, path: str, host: str
) -> None:
    if not reg:
        return
    sk = skeleton(reg_unicode_label)
    for b in BRANDS:
        if reg in b.domains or any(host == d or host.endswith("." + d) for d in b.domains):
            findings.append(Finding("link.official_domain_match", {"brand": b.name_en, "brand_ar": b.name_ar}))
            return
    for b in BRANDS:
        labels = _brand_labels(b)
        for bl in labels:
            # 1) homograph: renders like the brand but is not the brand
            if sk == bl and reg_unicode_label.lower() != bl:
                findings.append(Finding("link.homoglyph_brand", {"brand": b.name_en, "brand_ar": b.name_ar}))
                return
            # 2) typosquatting: one or two edits away from a brand label
            if len(bl) >= 5 and label != bl and osa_distance(sk, bl) <= (1 if len(bl) < 8 else 2):
                findings.append(Finding("link.typosquat_brand", {"brand": b.name_en, "brand_ar": b.name_ar}))
                return
        # 3) brand keyword embedded in the registrable label (alrajhi-online.com)
        if any(k in label.lower() for k in b.keywords) and len(label) > max(len(k) for k in b.keywords):
            findings.append(
                Finding("link.typosquat_brand", {"brand": b.name_en, "brand_ar": b.name_ar, "kind": "contains_brand"})
            )
            return
        # 4) brand keyword or official domain inside a subdomain (alrajhibank.com.sa.evil.top)
        sub_l = sub.lower()
        if sub_l and (any(k in sub_l for k in b.keywords) or any(d in sub_l for d in b.domains)):
            findings.append(Finding("link.brand_in_subdomain", {"brand": b.name_en, "brand_ar": b.name_ar, "domain": reg}))
            return
        if any(k in path.lower() for k in b.keywords if len(k) >= 4):
            findings.append(Finding("link.brand_in_path", {"brand": b.name_en, "brand_ar": b.name_ar}))
            return


def _as_ip(host: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    h = host.strip("[]")
    try:
        return ipaddress.ip_address(h)
    except ValueError:
        pass
    try:  # integer / hex host forms, e.g. http://2130706433/ or http://0x7f000001/
        if re.fullmatch(r"0x[0-9a-f]+|\d+", h, re.IGNORECASE):
            n = int(h, 16) if h.lower().startswith("0x") else int(h)
            if 0 <= n <= 0xFFFFFFFF:
                return ipaddress.IPv4Address(n)
    except ValueError:
        pass
    return None


def _sig(x: float) -> float:
    return 1.0 / (1.0 + math.exp(-x))


def _finish(
    raw: str,
    normalized: str,
    scheme: str | None,
    host_ascii: str | None,
    host_unicode: str | None,
    reg: str | None,
    suffix: str | None,
    findings: list[Finding],
) -> UrlAnalysis:
    # each code counts once
    uniq: dict[str, Finding] = {}
    for f in findings:
        uniq.setdefault(f.code, f)
    logit = BIAS + sum(f.weight for f in uniq.values())
    return UrlAnalysis(raw, normalized, scheme, host_ascii, host_unicode, reg, suffix, list(uniq.values()), logit, _sig(logit))
