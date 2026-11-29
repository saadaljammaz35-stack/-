"""SSRF-hardened URL fetching (disabled unless BAYYINAH_LINK_FETCH_ENABLED=true).

Controls:
* only http/https, only ports 80/443, no credentials in the URL;
* every resolved address must be globally routable: loopback, private
  (RFC 1918), link-local (incl. cloud metadata 169.254.169.254), CGNAT,
  multicast, reserved, unspecified, ULA/site-local IPv6 and IPv4-mapped forms
  of those are refused - if ANY resolved address is non-public the hop fails;
* the TCP connection is pinned to the validated IP (no second DNS lookup, so
  DNS rebinding cannot swap the target), while TLS still verifies the
  certificate against the real hostname (SNI + hostname check);
* redirects are followed manually, each hop re-validated, at most N hops;
* bounded response size, connect/read timeouts, no cookies, no auth headers.
"""

from __future__ import annotations

import http.client
import ipaddress
import socket
import ssl
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urljoin, urlsplit

USER_AGENT = "BAYYINAH-LinkShield/1.0 (+security analysis; no tracking)"


class FetchBlocked(Exception):
    def __init__(self, code: str, detail: str) -> None:
        super().__init__(detail)
        self.code = code


@dataclass
class Hop:
    url: str
    status: int | None
    ip: str | None


@dataclass
class FetchResult:
    hops: list[Hop] = field(default_factory=list)
    final_url: str | None = None
    blocked: str | None = None
    error: str | None = None
    content_type: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "hops": [h.__dict__ for h in self.hops],
            "final_url": self.final_url,
            "blocked": self.blocked,
            "error": self.error,
            "content_type": self.content_type,
        }


def is_public_ip(ip: str) -> bool:
    addr = ipaddress.ip_address(ip)
    if isinstance(addr, ipaddress.IPv6Address):
        if addr.ipv4_mapped is not None:
            return is_public_ip(str(addr.ipv4_mapped))
        if addr.sixtofour is not None or addr.teredo is not None:
            return False
    if (
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_reserved
        or addr.is_unspecified
        or (isinstance(addr, ipaddress.IPv6Address) and addr.is_site_local)
    ):
        return False
    if isinstance(addr, ipaddress.IPv4Address) and addr in ipaddress.ip_network("100.64.0.0/10"):
        return False  # carrier-grade NAT
    return addr.is_global


def resolve_public(host: str, port: int) -> str:
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise FetchBlocked("dns_failure", "host could not be resolved") from exc
    addrs = sorted({info[4][0] for info in infos})
    if not addrs:
        raise FetchBlocked("dns_failure", "no addresses")
    for a in addrs:
        if not is_public_ip(a):
            raise FetchBlocked("non_public_address", "host resolves to a non-public address")
    return addrs[0]


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, ip: str, hostname: str, port: int, timeout: float) -> None:
        super().__init__(ip, port, timeout=timeout, context=ssl.create_default_context())
        self._sni = hostname

    def connect(self) -> None:
        sock = socket.create_connection((self.host, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self._sni)


def _validate(url: str) -> tuple[str, str, int, str]:
    parts = urlsplit(url)
    scheme = (parts.scheme or "").lower()
    if scheme not in {"http", "https"}:
        raise FetchBlocked("scheme_not_allowed", "only http and https are fetched")
    if parts.username or parts.password or "@" in parts.netloc:
        raise FetchBlocked("credentials_in_url", "URLs with credentials are not fetched")
    host = parts.hostname
    if not host:
        raise FetchBlocked("no_host", "missing host")
    port = parts.port or (443 if scheme == "https" else 80)
    if port not in (80, 443):
        raise FetchBlocked("port_not_allowed", "only ports 80 and 443 are fetched")
    if host.lower() in {"localhost", "localhost.localdomain"} or host.lower().endswith((".local", ".internal", ".localhost")):
        raise FetchBlocked("non_public_address", "internal host names are not fetched")
    path = (parts.path or "/") + (f"?{parts.query}" if parts.query else "")
    return scheme, host, port, path


def fetch(url: str, *, max_redirects: int = 5, timeout: float = 6.0, max_bytes: int = 512 * 1024) -> FetchResult:
    result = FetchResult()
    current = url
    for _ in range(max_redirects + 1):
        try:
            scheme, host, port, path = _validate(current)
            ip = resolve_public(host, port)
        except FetchBlocked as exc:
            result.blocked = exc.code
            result.hops.append(Hop(current, None, None))
            return result
        conn: http.client.HTTPConnection
        if scheme == "https":
            conn = _PinnedHTTPSConnection(ip, host, port, timeout)
        else:
            conn = http.client.HTTPConnection(ip, port, timeout=timeout)
        try:
            conn.request("GET", path, headers={"Host": host, "User-Agent": USER_AGENT, "Accept": "*/*"})
            resp = conn.getresponse()
            resp.read(max_bytes)  # bounded; body is never stored or rendered
            result.hops.append(Hop(current, resp.status, ip))
            result.content_type = resp.getheader("Content-Type")
            location = resp.getheader("Location")
            if 300 <= resp.status < 400 and location:
                current = urljoin(current, location)
                continue
            result.final_url = current
            return result
        except (OSError, http.client.HTTPException, ssl.SSLError) as exc:
            result.error = type(exc).__name__
            result.hops.append(Hop(current, None, ip))
            return result
        finally:
            conn.close()
    result.blocked = "too_many_redirects"
    return result
