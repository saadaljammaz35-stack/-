"""HTTP middleware: request ids, security headers, access log, request size guard."""

from __future__ import annotations

import re
import time
import uuid

from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.types import ASGIApp

from ..core.audit import ip_prefix_var
from ..core.logging import get_logger, request_id_var, user_id_var
from ..core.security import truncate_ip

log = get_logger("bayyinah.http")
_RID = re.compile(r"^[A-Za-z0-9._-]{8,64}$")

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-site",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    "Cache-Control": "no-store",
}


class RequestContextMiddleware(BaseHTTPMiddleware):
    def __init__(self, app: ASGIApp, *, max_body_bytes: int, trusted_proxy_hops: int = 0) -> None:
        super().__init__(app)
        self.max_body = max_body_bytes
        self.hops = trusted_proxy_hops

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        incoming = request.headers.get("x-request-id", "")
        rid = incoming if _RID.match(incoming) else uuid.uuid4().hex
        request_id_var.set(rid)
        user_id_var.set(None)
        ip = request.client.host if request.client else None
        if self.hops > 0:
            xff = [x.strip() for x in request.headers.get("x-forwarded-for", "").split(",") if x.strip()]
            if len(xff) >= self.hops:
                ip = xff[-self.hops]
        ip_prefix_var.set(truncate_ip(ip))

        length = request.headers.get("content-length")
        if length and length.isdigit() and int(length) > self.max_body:
            resp: Response = JSONResponse(
                {"error": {"code": "payload_too_large", "message": "request body too large", "request_id": rid,
                           "details": []}},
                status_code=413,
            )  # fmt: skip
        else:
            t0 = time.perf_counter()
            try:
                resp = await call_next(request)
            finally:
                route = request.scope.get("route")
                log.info(
                    "http_request",
                    extra={
                        "method": request.method,
                        "route": getattr(route, "path", "unmatched"),  # template, not the raw path
                        "status": getattr(locals().get("resp"), "status_code", 500),
                        "duration_ms": round((time.perf_counter() - t0) * 1000, 1),
                    },
                )
        resp.headers["X-Request-ID"] = rid
        for k, v in SECURITY_HEADERS.items():
            if k == "Cache-Control" and "cache-control" in resp.headers:
                continue
            resp.headers.setdefault(k, v)
        if request.url.scheme == "https":
            resp.headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains"
        return resp
