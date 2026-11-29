"""Fixed-window rate limiting backed by Redis (in-memory fallback outside production)."""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass

from .config import get_settings
from .errors import RateLimited
from .logging import get_logger

log = get_logger(__name__)


@dataclass(frozen=True)
class Limit:
    name: str
    max_requests: int
    window_seconds: int


class _MemoryBackend:
    def __init__(self) -> None:
        self._data: dict[str, tuple[int, float]] = {}
        self._lock = threading.Lock()

    def hit(self, key: str, window: int) -> int:
        now = time.time()
        with self._lock:
            count, expires = self._data.get(key, (0, now + window))
            if now >= expires:
                count, expires = 0, now + window
            count += 1
            self._data[key] = (count, expires)
            if len(self._data) > 100_000:  # bound memory
                self._data = {k: v for k, v in self._data.items() if v[1] > now}
            return count

    def reset(self) -> None:
        with self._lock:
            self._data.clear()


class _RedisBackend:
    def __init__(self, url: str) -> None:
        import redis

        self._r = redis.Redis.from_url(url, socket_timeout=0.5, socket_connect_timeout=0.5)

    def hit(self, key: str, window: int) -> int:
        pipe = self._r.pipeline()
        pipe.incr(key)
        pipe.expire(key, window, nx=True)
        count, _ = pipe.execute()
        return int(count)

    def reset(self) -> None:  # used by tests only
        for k in self._r.scan_iter("rl:*"):
            self._r.delete(k)


class RateLimiter:
    def __init__(self) -> None:
        settings = get_settings()
        self._memory = _MemoryBackend()
        self._backend: _MemoryBackend | _RedisBackend = self._memory
        if settings.redis_url and not settings.is_test:
            try:
                backend = _RedisBackend(settings.redis_url)
                backend.hit("rl:probe", 1)
                self._backend = backend
            except Exception:
                if settings.env == "production":
                    raise
                log.warning("rate_limiter_redis_unavailable_using_memory")

    def check(self, limit: Limit, subject: str) -> None:
        window_start = int(time.time()) // limit.window_seconds
        key = f"rl:{limit.name}:{subject}:{window_start}"
        try:
            count = self._backend.hit(key, limit.window_seconds)
        except Exception:
            # Redis failure must not disable protection: fall back to local memory.
            log.warning("rate_limiter_backend_error")
            count = self._memory.hit(key, limit.window_seconds)
        if count > limit.max_requests:
            retry = limit.window_seconds - (int(time.time()) % limit.window_seconds)
            raise RateLimited(
                "too many requests, try again later",
                headers={"Retry-After": str(max(retry, 1))},
            )

    def reset(self) -> None:
        self._memory.reset()
        self._backend.reset()


_limiter: RateLimiter | None = None


def get_rate_limiter() -> RateLimiter:
    global _limiter
    if _limiter is None:
        _limiter = RateLimiter()
    return _limiter


def limits() -> dict[str, Limit]:
    s = get_settings()
    return {
        "login_ip": Limit("login_ip", s.rl_login_per_minute_ip, 60),
        "login_account": Limit("login_acct", s.rl_login_per_15min_account, 900),
        "register_ip": Limit("register_ip", s.rl_register_per_hour_ip, 3600),
        "analyses": Limit("analyses", s.rl_analyses_per_hour_user, 3600),
        "uploads": Limit("uploads", s.rl_uploads_per_hour_user, 3600),
        "verification": Limit("verification", s.verification_requests_per_hour, 3600),
        "challenge": Limit("challenge", 20, 3600),
        "invite_redeem": Limit("invite_redeem", 10, 3600),
        "contact_form": Limit("contact_form", 5, 3600),
        "default": Limit("default", s.rl_default_per_minute_user, 60),
    }
