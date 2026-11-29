"""External reputation providers.

Each provider runs only when (a) its key is configured and (b) external
lookups are enabled (they disclose the URL to a third party - a privacy
decision the operator must make explicitly). Otherwise the provider reports
"not_configured". Results are never invented or cached from fake data.
"""

from __future__ import annotations

import json
import os
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any


@dataclass
class ProviderResult:
    provider: str
    status: str  # listed | not_listed | not_configured | error
    detail: dict[str, Any]


def _enabled() -> bool:
    return os.environ.get("BAYYINAH_LINK_EXTERNAL_LOOKUPS_ENABLED", "false").lower() == "true"


def google_safe_browsing(url: str) -> ProviderResult:
    key = os.environ.get("BAYYINAH_GOOGLE_SAFE_BROWSING_API_KEY")
    if not key or not _enabled():
        return ProviderResult("google_safe_browsing", "not_configured", {})
    body = {
        "client": {"clientId": "bayyinah", "clientVersion": "1.0"},
        "threatInfo": {
            "threatTypes": ["MALWARE", "SOCIAL_ENGINEERING", "UNWANTED_SOFTWARE", "POTENTIALLY_HARMFUL_APPLICATION"],
            "platformTypes": ["ANY_PLATFORM"],
            "threatEntryTypes": ["URL"],
            "threatEntries": [{"url": url}],
        },
    }
    req = urllib.request.Request(
        "https://safebrowsing.googleapis.com/v4/threatMatches:find?key=" + urllib.parse.quote(key),
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:  # noqa: S310 - fixed https endpoint
            data = json.loads(resp.read(256 * 1024) or b"{}")
    except Exception as exc:
        return ProviderResult("google_safe_browsing", "error", {"error": type(exc).__name__})
    matches = data.get("matches") or []
    if matches:
        return ProviderResult("google_safe_browsing", "listed", {"threat_types": sorted({m.get("threatType") for m in matches})})
    return ProviderResult("google_safe_browsing", "not_listed", {})


def urlhaus(url: str) -> ProviderResult:
    key = os.environ.get("BAYYINAH_URLHAUS_AUTH_KEY")
    if not key or not _enabled():
        return ProviderResult("urlhaus", "not_configured", {})
    req = urllib.request.Request(
        "https://urlhaus-api.abuse.ch/v1/url/",
        data=urllib.parse.urlencode({"url": url}).encode(),
        headers={"Auth-Key": key},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:  # noqa: S310 - fixed https endpoint
            data = json.loads(resp.read(256 * 1024) or b"{}")
    except Exception as exc:
        return ProviderResult("urlhaus", "error", {"error": type(exc).__name__})
    if data.get("query_status") == "ok":
        return ProviderResult("urlhaus", "listed", {"threat": data.get("threat"), "url_status": data.get("url_status")})
    return ProviderResult("urlhaus", "not_listed", {})


PROVIDERS = (google_safe_browsing, urlhaus)
