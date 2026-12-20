import time
import hmac
import hashlib
import ipaddress
import threading
from typing import Dict
from fastapi import Request, status
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware
from app.config import settings

MAX_TIMESTAMP_SKEW_SECONDS = 45
REPLAY_TTL_SECONDS = 90
MAX_REPLAY_CACHE_SIZE = 10000


def compute_hmac_signature(
    secret: str,
    method: str,
    path: str,
    timestamp_str: str,
    query: str = "",
    request_id: str = "",
) -> str:
    """
    Canonical HMAC-SHA256 binding:
    METHOD:PATH:QUERY:TIMESTAMP:REQUEST_ID
    Prevents endpoint tampering, query-parameter tampering, and replay attacks.
    """
    canonical_payload = f"{method.upper()}:{path}:{query}:{timestamp_str}:{request_id}"
    return hmac.new(
        secret.encode("utf-8"),
        canonical_payload.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def is_allowed_internal_ip(client_ip: str) -> bool:
    if not client_ip:
        return False
    if client_ip in ("localhost", "testclient"):
        return True
    try:
        ip_obj = ipaddress.ip_address(client_ip)
        return bool(ip_obj.is_private or ip_obj.is_loopback)
    except ValueError:
        return False


class _ReplayNonceCache:
    """Thread-safe bounded TTL cache for x-internal-request-id replay protection."""

    def __init__(self, ttl_seconds: int = REPLAY_TTL_SECONDS, max_size: int = MAX_REPLAY_CACHE_SIZE):
        self._ttl = ttl_seconds
        self._max_size = max_size
        self._seen: Dict[str, float] = {}
        self._lock = threading.Lock()

    def check_and_record(self, nonce: str) -> bool:
        """Returns True if nonce is fresh and recorded; False if replayed."""
        now = time.time()
        with self._lock:
            if len(self._seen) >= self._max_size:
                cutoff = now - self._ttl
                self._seen = {k: ts for k, ts in self._seen.items() if ts > cutoff}
                if len(self._seen) >= self._max_size:
                    # Evict oldest 25% if still full
                    oldest = sorted(self._seen.items(), key=lambda kv: kv[1])[: self._max_size // 4]
                    for k, _ in oldest:
                        self._seen.pop(k, None)

            prev = self._seen.get(nonce)
            if prev is not None and (now - prev) <= self._ttl:
                return False
            self._seen[nonce] = now
            return True

    def clear(self):
        with self._lock:
            self._seen.clear()


replay_nonce_cache = _ReplayNonceCache()


class HmacInternalAuthMiddleware(BaseHTTPMiddleware):
    """
    Strict service-to-service HMAC-SHA256 middleware (Node.js Core <-> Python Face AI).
    - No client-controlled Sec-Fetch-Site / Referer / Origin bypasses.
    - No legacy timestamp-only fallback.
    - Enforces RFC 1918 / loopback source IP via ipaddress.
    - Enforces timestamp skew <= 45s and unique x-internal-request-id replay cache.
    """

    async def dispatch(self, request: Request, call_next):
        path = request.url.path

        if path == "/health" or not settings.REQUIRE_HMAC_AUTH:
            return await call_next(request)

        if settings.DEBUG and path in ("/", "/docs", "/openapi.json", "/redoc"):
            return await call_next(request)

        if not (path.startswith("/v1/") or path.startswith("/api/")):
            if not settings.DEBUG and path in ("/", "/docs", "/openapi.json", "/redoc"):
                return JSONResponse(
                    status_code=status.HTTP_404_NOT_FOUND,
                    content={"success": False, "detail": "Not found"},
                )
            return await call_next(request)

        client_ip = request.client.host if request.client else None
        if client_ip and not is_allowed_internal_ip(client_ip):
            return JSONResponse(
                status_code=status.HTTP_403_FORBIDDEN,
                content={
                    "success": False,
                    "code": "EXTERNAL_ACCESS_DENIED",
                    "detail": "Face AI only allows access from localhost or private internal networks.",
                },
            )

        timestamp_header = request.headers.get("x-internal-timestamp")
        signature_header = request.headers.get("x-internal-signature")
        request_id_header = request.headers.get("x-internal-request-id")

        if not timestamp_header or not signature_header or not request_id_header:
            return JSONResponse(
                status_code=status.HTTP_401_UNAUTHORIZED,
                content={
                    "success": False,
                    "code": "HMAC_AUTH_REQUIRED",
                    "detail": "Missing required internal HMAC headers (x-internal-timestamp, x-internal-request-id, x-internal-signature).",
                },
            )

        if len(request_id_header) > 128:
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"success": False, "code": "INVALID_REQUEST_ID", "detail": "Invalid request ID."},
            )

        try:
            req_time = int(timestamp_header)
            current_time = int(time.time())
            time_diff = abs(current_time - req_time)
            if time_diff > MAX_TIMESTAMP_SKEW_SECONDS:
                return JSONResponse(
                    status_code=status.HTTP_403_FORBIDDEN,
                    content={
                        "success": False,
                        "code": "HMAC_TIMESTAMP_EXPIRED",
                        "detail": "Signature timestamp expired.",
                    },
                )
        except ValueError:
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={
                    "success": False,
                    "code": "INVALID_TIMESTAMP_FORMAT",
                    "detail": "Invalid timestamp format.",
                },
            )

        expected_sig = compute_hmac_signature(
            secret=settings.INTERNAL_AI_SECRET,
            method=request.method,
            path=path,
            timestamp_str=timestamp_header,
            query=request.url.query or "",
            request_id=request_id_header,
        )

        if not hmac.compare_digest(expected_sig.lower(), signature_header.lower()):
            return JSONResponse(
                status_code=status.HTTP_403_FORBIDDEN,
                content={
                    "success": False,
                    "code": "HMAC_SIGNATURE_MISMATCH",
                    "detail": "Internal HMAC signature verification failed.",
                },
            )

        if not replay_nonce_cache.check_and_record(request_id_header):
            return JSONResponse(
                status_code=status.HTTP_403_FORBIDDEN,
                content={
                    "success": False,
                    "code": "HMAC_REPLAY_DETECTED",
                    "detail": "Duplicate internal request ID detected.",
                },
            )

        return await call_next(request)
