"""TOTP (RFC 6238, via PyOTP), MFA-pending login tokens, and recovery-code generation.

No custom cryptography: TOTP comes from PyOTP; the pending token is a short-lived single-purpose JWT
that the access-token decoder rejects (typ != "access"), so it can never reach a protected API. Nothing
here logs or returns a secret except the explicit enrollment/return paths that the service controls.
"""

import secrets
import uuid
from datetime import UTC, datetime, timedelta

import jwt
import pyotp

from app.core.config import get_settings

MFA_PENDING_TYPE = "mfa_pending"
_PENDING_REQUIRED = ["sub", "exp", "iat", "nbf", "iss", "aud", "jti", "typ", "ver"]


class MfaPendingTokenError(Exception):
    """The MFA-pending token is malformed, wrongly typed, expired or wrongly signed."""


# ---- TOTP ---------------------------------------------------------------------------------
def new_totp_secret() -> str:
    """A fresh Base32 TOTP secret (PyOTP)."""
    return pyotp.random_base32()


def provisioning_uri(secret: str, account_label: str) -> str:
    """otpauth:// URI for authenticator apps / QR rendering (the frontend draws the QR)."""
    return pyotp.TOTP(secret).provisioning_uri(name=account_label, issuer_name=get_settings().MFA_ISSUER)


def verify_totp(secret: str, code: str) -> bool:
    """True if ``code`` is valid now (±1 step for clock drift)."""
    code = (code or "").strip()
    if not code.isdigit():
        return False
    return pyotp.TOTP(secret).verify(code, valid_window=1)


# ---- MFA-pending token (second-step login) --------------------------------------------------
def create_mfa_pending_token(user_id: uuid.UUID, token_version: int) -> tuple[str, int]:
    """Returns (token, ttl_seconds). Single purpose: exchange it at /auth/mfa/login with a code."""
    settings = get_settings()
    ttl = settings.MFA_PENDING_TOKEN_TTL_SECONDS
    now = datetime.now(UTC)
    payload = {
        "sub": str(user_id),
        "iss": settings.JWT_ISSUER,
        "aud": settings.JWT_AUDIENCE,
        "iat": now,
        "nbf": now,
        "exp": now + timedelta(seconds=ttl),
        "jti": uuid.uuid4().hex,
        "typ": MFA_PENDING_TYPE,
        "ver": token_version,
    }
    token = jwt.encode(payload, settings.JWT_SECRET_KEY.get_secret_value(), algorithm=settings.JWT_ALGORITHM)
    return token, ttl


def decode_mfa_pending_token(token: str) -> tuple[uuid.UUID, int]:
    """Validate a pending token and return (user_id, token_version). Raises MfaPendingTokenError."""
    settings = get_settings()
    try:
        payload = jwt.decode(
            token,
            settings.JWT_SECRET_KEY.get_secret_value(),
            algorithms=[settings.JWT_ALGORITHM],
            audience=settings.JWT_AUDIENCE,
            issuer=settings.JWT_ISSUER,
            options={"require": _PENDING_REQUIRED},
        )
    except jwt.PyJWTError as exc:
        raise MfaPendingTokenError("Invalid or expired MFA token") from exc
    if payload.get("typ") != MFA_PENDING_TYPE:
        raise MfaPendingTokenError("Invalid token type")
    version = payload["ver"]
    if not isinstance(version, int) or isinstance(version, bool) or version < 0:
        raise MfaPendingTokenError("Invalid token version")
    try:
        return uuid.UUID(str(payload["sub"])), version
    except ValueError as exc:
        raise MfaPendingTokenError("Invalid subject") from exc


# ---- Recovery codes -----------------------------------------------------------------------
def generate_recovery_codes(count: int) -> list[str]:
    """Human-friendly, high-entropy single-use codes, e.g. 'a1b2-c3d4-e5f6'. Hashed by the caller."""
    return ["-".join(secrets.token_hex(2) for _ in range(3)) for _ in range(count)]
