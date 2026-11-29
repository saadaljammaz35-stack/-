"""Security primitives: password hashing, opaque tokens, HMAC, IP truncation.

* Passwords: Argon2id (argon2-cffi defaults, RFC 9106 recommended profile).
* Session tokens: 256-bit random, only SHA-256(token) is stored.
* Short codes (invite codes, verification challenges) are low-entropy by
  design, so they are stored as HMAC-SHA256 with a server secret (a stolen
  database alone does not allow offline brute force) and are attempt-limited.
* Comparisons are constant time.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import ipaddress
import secrets
import string

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from .config import get_settings

_ph = PasswordHasher()  # Argon2id
# Pre-computed hash of a random password: verifying against it when the user
# does not exist keeps login timing independent of account existence.
_DUMMY_HASH = _ph.hash(secrets.token_urlsafe(24))

CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # no 0/O/1/I/L: easy to read aloud


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(password_hash: str | None, password: str) -> bool:
    try:
        return _ph.verify(password_hash or _DUMMY_HASH, password) and password_hash is not None
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def needs_rehash(password_hash: str) -> bool:
    return _ph.check_needs_rehash(password_hash)


def new_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def sha256_hex(value: str | bytes) -> str:
    if isinstance(value, str):
        value = value.encode()
    return hashlib.sha256(value).hexdigest()


def hmac_hex(value: str, *, purpose: str) -> str:
    """Domain-separated HMAC so a hash from one purpose is useless for another."""
    key = get_settings().secret_key.encode()
    return hmac.new(key, f"{purpose}\x00{value}".encode(), hashlib.sha256).hexdigest()


def constant_time_equals(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode(), b.encode())


def new_code(length: int = 8, alphabet: str = CODE_ALPHABET) -> str:
    return "".join(secrets.choice(alphabet) for _ in range(length))


def new_numeric_code(length: int = 6) -> str:
    return "".join(secrets.choice(string.digits) for _ in range(length))


def normalize_code(code: str) -> str:
    return "".join(ch for ch in code.upper() if ch.isalnum())


def truncate_ip(ip: str | None) -> str | None:
    """Keep only the network part (/24 for IPv4, /48 for IPv6) - data minimisation."""
    if not ip:
        return None
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return None
    prefix = 24 if addr.version == 4 else 48
    return str(ipaddress.ip_network(f"{addr}/{prefix}", strict=False))


def password_problems(password: str, email: str) -> list[str]:
    """Server-side password policy (NIST SP 800-63B style: length over complexity)."""
    settings = get_settings()
    problems: list[str] = []
    if len(password) < settings.password_min_length:
        problems.append(f"password must be at least {settings.password_min_length} characters")
    if len(password) > 256:
        problems.append("password is too long")
    local = email.split("@", 1)[0].lower()
    if local and len(local) >= 4 and local in password.lower():
        problems.append("password must not contain your email name")
    if len(set(password)) < 4:
        problems.append("password is too repetitive")
    return problems


def b64key(raw: str) -> bytes:
    key = base64.b64decode(raw)
    if len(key) != 32:
        raise ValueError("encryption key must decode to exactly 32 bytes")
    return key
