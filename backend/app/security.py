"""Security middleware, rate limiting, Fetch Metadata isolation, and cookie/CSRF helpers."""

from __future__ import annotations

from collections import deque
import hashlib
import hmac
import json
import base64
import secrets
import threading
import time
from typing import Any

from fastapi import Request, Response
from starlette.middleware.base import BaseHTTPMiddleware

from .config import Settings


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter keyed by client IP and bucket."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: dict[tuple[str, str], deque[float]] = {}

    def allow(self, client_key: str, bucket: str, limit_per_minute: int) -> tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - 60.0
        key = (client_key, bucket)
        with self._lock:
            entries = self._buckets.setdefault(key, deque())
            while entries and entries[0] < cutoff:
                entries.popleft()
            if len(entries) >= limit_per_minute:
                retry_after = max(1, int(60.0 - (now - entries[0])) + 1)
                return False, retry_after
            entries.append(now)
            # Periodic cleanup to prevent unbounded memory growth
            if len(self._buckets) > 4096:
                stale = [k for k, dq in self._buckets.items() if not dq or dq[-1] < cutoff]
                for k in stale:
                    del self._buckets[k]
            return True, 0


def get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "").strip()
    if forwarded:
        return forwarded.split(",")[0].strip()
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def is_https_request(request: Request) -> bool:
    proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    if proto:
        return proto == "https"
    return request.url.scheme == "https"


def cookie_name(base: str, https: bool) -> str:
    """Use __Host- prefix over HTTPS (requires Secure, Path=/, no Domain)."""
    return f"__Host-{base}" if https else base


def sign_payload(payload: dict[str, Any], secret: str) -> str:
    """Produce a compact, post-quantum-safe HMAC-SHA256 authenticated token."""
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    encoded = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig = hmac.new(secret.encode("utf-8"), encoded.encode("ascii"), hashlib.sha256).digest()
    encoded_sig = base64.urlsafe_b64encode(sig).decode("ascii").rstrip("=")
    return f"{encoded}.{encoded_sig}"


def verify_signed_payload(token: str, secret: str) -> dict[str, Any] | None:
    if not token or "." not in token:
        return None
    parts = token.split(".", 1)
    if len(parts) != 2:
        return None
    encoded, provided_sig = parts
    expected_sig_bytes = hmac.new(secret.encode("utf-8"), encoded.encode("ascii"), hashlib.sha256).digest()
    expected_sig = base64.urlsafe_b64encode(expected_sig_bytes).decode("ascii").rstrip("=")
    if not hmac.compare_digest(provided_sig, expected_sig):
        return None
    try:
        padded = encoded + "=" * (-len(encoded) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))
        if not isinstance(data, dict):
            return None
        exp = data.get("exp")
        if exp is not None and time.time() > float(exp):
            return None
        return data
    except Exception:
        return None


def generate_csrf_token() -> str:
    return secrets.token_urlsafe(32)


def validate_csrf(request: Request, https: bool) -> bool:
    """Validate Double Submit Cookie CSRF token."""
    cookie_token = request.cookies.get(cookie_name("soulscript_csrf", https))
    header_token = request.headers.get("x-csrf-token", "")
    if not cookie_token or not header_token:
        return False
    return hmac.compare_digest(cookie_token, header_token)


def mask_email(email: str | None) -> str | None:
    """Mask PII email addresses before sending to UI labels."""
    if not email or "@" not in email:
        return None
    local, domain = email.split("@", 1)
    if len(local) <= 2:
        masked_local = local[0] + "*" * max(1, len(local) - 1)
    else:
        masked_local = local[0] + "***" + local[-1]
    return f"{masked_local}@{domain}"


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Apply strict web security headers, Fetch Metadata resource isolation, and rate limits."""

    def __init__(self, app, settings: Settings, limiter: SlidingWindowRateLimiter) -> None:
        super().__init__(app)
        self.settings = settings
        self.limiter = limiter

    async def dispatch(self, request: Request, call_next) -> Response:
        # 1. Fetch Metadata isolation (reject suspicious cross-site non-navigational API calls)
        site = request.headers.get("sec-fetch-site", "").lower()
        mode = request.headers.get("sec-fetch-mode", "").lower()
        dest = request.headers.get("sec-fetch-dest", "").lower()

        if site and site not in {"same-origin", "same-site", "none"}:
            is_safe_navigation = (
                site == "cross-site"
                and mode == "navigate"
                and request.method == "GET"
                and dest not in {"object", "embed"}
            )
            if not is_safe_navigation:
                return Response(
                    content=json.dumps({"detail": "Cross-site request blocked by resource isolation policy."}),
                    status_code=403,
                    media_type="application/json",
                    headers={"Vary": "Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site"},
                )

        # 2. Rate limiting on API endpoints
        path = request.url.path
        if self.settings.rate_limit_enabled and (
            path.startswith("/api/") or path == "/generar-fuente"
        ):
            client_ip = get_client_ip(request)
            if path in {"/generar-fuente", "/api/fonts/compile"}:
                bucket, limit = "compile", self.settings.rate_limit_compile_rpm
            elif path == "/api/sheet/scan":
                bucket, limit = "scan", self.settings.rate_limit_scan_rpm
            else:
                bucket, limit = "api", self.settings.rate_limit_api_rpm

            allowed, retry_after = self.limiter.allow(client_ip, bucket, limit)
            if not allowed:
                return Response(
                    content=json.dumps({"detail": "Demasiadas solicitudes. Intenta de nuevo en unos segundos."}),
                    status_code=429,
                    media_type="application/json",
                    headers={"Retry-After": str(retry_after)},
                )

        response = await call_next(request)

        # 3. Companion & Core Security Headers
        response.headers.setdefault("Vary", "Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site")
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "camera=(), geolocation=(), microphone=()"
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin-allow-popups"
        response.headers["Cross-Origin-Resource-Policy"] = "same-origin"

        csp = "; ".join(
            [
                "default-src 'self'",
                "script-src 'self'",
                "style-src 'self'",
                "img-src 'self' data: blob: https://avatars.githubusercontent.com https://lh3.googleusercontent.com",
                "font-src 'self' data: blob:",
                "connect-src 'self'",
                "object-src 'none'",
                "base-uri 'none'",
                "frame-ancestors 'none'",
                "form-action 'self'",
            ]
        )
        response.headers["Content-Security-Policy"] = csp

        if is_https_request(request):
            response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"

        if path.startswith("/api/auth/") or path.startswith("/api/preferences"):
            response.headers["Cache-Control"] = "no-store"

        return response
