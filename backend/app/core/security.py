"""Password hashing (PBKDF2-SHA256) and signed JWT helpers + RBAC matrix."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from typing import Any

from app.core.errors import BizLensError

JWT_SECRET = os.getenv("BIZLENS_JWT_SECRET", "bizlens-dev-secret-change-in-prod")
JWT_TTL_SECONDS = int(os.getenv("BIZLENS_JWT_TTL_SECONDS", "86400"))

ROLE_PERMISSIONS: dict[str, set[str]] = {
    "viewer": {"read"},
    "analyst": {"read", "write_products", "import_append", "write_transactions"},
    "admin": {
        "read",
        "write_products",
        "import_append",
        "import_replace",
        "write_transactions",
        "delete_transactions",
        "manage_members",
    },
    "owner": {
        "read",
        "write_products",
        "import_append",
        "import_replace",
        "write_transactions",
        "delete_transactions",
        "manage_members",
    },
}


def hash_password(password: str) -> str:
    if len(password) < 8:
        raise BizLensError("WEAK_PASSWORD", "Password must be at least 8 characters.", 400)
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return f"pbkdf2_sha256$120000${salt}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        alg, iters_s, salt, hex_hash = stored.split("$", 3)
        if alg != "pbkdf2_sha256":
            return False
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), int(iters_s))
        return hmac.compare_digest(dk.hex(), hex_hash)
    except Exception:
        return False


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    pad = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + pad)


def create_access_token(*, user_id: str, email: str, ttl_seconds: int = JWT_TTL_SECONDS) -> str:
    now = int(time.time())
    header = _b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8"))
    payload = _b64url_encode(
        json.dumps({"sub": user_id, "email": email, "iat": now, "exp": now + ttl_seconds}, separators=(",", ":")).encode("utf-8")
    )
    signing_input = f"{header}.{payload}".encode("ascii")
    sig = hmac.new(JWT_SECRET.encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{header}.{payload}.{_b64url_encode(sig)}"


def decode_access_token(token: str) -> dict[str, Any]:
    try:
        header_b64, payload_b64, sig_b64 = token.split(".", 2)
        signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
        expected_sig = hmac.new(JWT_SECRET.encode("utf-8"), signing_input, hashlib.sha256).digest()
        if not hmac.compare_digest(_b64url_decode(sig_b64), expected_sig):
            raise ValueError("Invalid signature")
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            raise ValueError("Token expired")
        return payload
    except Exception as exc:
        raise BizLensError("UNAUTHORIZED", "Invalid or expired authentication token.", 401) from exc
