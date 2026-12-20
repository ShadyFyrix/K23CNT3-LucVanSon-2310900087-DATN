import hashlib
import hmac
import os
import time
from typing import Optional
from flask import jsonify, request
from .config import SurveillanceConfig

MAX_SKEW_SEC = 60


def compute_flask_hmac(secret: str, method: str, path: str, timestamp_str: str) -> str:
    canonical = f"{method.upper()}:{path}:{timestamp_str}"
    return hmac.new(
        secret.encode("utf-8"),
        canonical.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def verify_flask_request() -> Optional[tuple]:
    """
    Verifies internal HMAC-SHA256 headers (x-internal-timestamp, x-internal-signature)
    using constant-time comparison. Never accepts secrets in URL query parameters.
    """
    if request.method == "OPTIONS":
        return None

    secret = SurveillanceConfig.INTERNAL_AI_SECRET
    ts_header = request.headers.get("x-internal-timestamp")
    sig_header = request.headers.get("x-internal-signature")

    if ts_header and sig_header:
        try:
            req_time = int(ts_header)
        except ValueError:
            return jsonify({"success": False, "message": "Invalid timestamp format"}), 400

        if abs(int(time.time()) - req_time) > MAX_SKEW_SEC:
            return jsonify({"success": False, "message": "Forbidden: Signature timestamp expired"}), 403

        expected = compute_flask_hmac(secret, request.method, request.path, ts_header)
        if hmac.compare_digest(expected.lower(), sig_header.lower()):
            return None
        return jsonify({"success": False, "message": "Forbidden: Invalid internal HMAC signature"}), 403

    # Non-production header fallback (constant-time, never from URL query args)
    is_prod = (
        os.getenv("FLASK_ENV", "").strip().lower() == "production"
        or os.getenv("NODE_ENV", "").strip().lower() == "production"
    )
    if not is_prod:
        static_key = request.headers.get("x-internal-ai-key")
        if static_key and hmac.compare_digest(static_key, secret):
            return None

    return jsonify({"success": False, "message": "Forbidden: Internal authentication required"}), 403
