"""Password hashing (Argon2id) and JWT access tokens.

Nothing in this module logs, and nothing returns, a password or a token. Failures raise
``InvalidTokenError`` / return ``False`` so callers can respond with a generic message.
"""

import hashlib
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2 import profiles as argon2_profiles
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from app.core.config import get_settings

# --------------------------------------------------------------------------------------
# Passwords
# --------------------------------------------------------------------------------------
# Argon2id with the RFC 9106 "low memory" profile (t=3, m=64 MiB, p=4): the profile the
# RFC recommends when 2 GiB per hash is not available, and the library's maintained default.
_hasher = PasswordHasher.from_parameters(argon2_profiles.RFC_9106_LOW_MEMORY)

# Used to spend the same time on unknown accounts as on real ones (no user enumeration by timing).
_DUMMY_HASH = _hasher.hash("trackora-timing-equaliser-not-a-real-password")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    """True only for a matching password. Accepts ``None`` (no password set) and returns False."""
    if not password_hash:
        _burn_time(password)
        return False
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError, VerificationError):
        return False


def _burn_time(password: str) -> None:
    try:
        _hasher.verify(_DUMMY_HASH, password)
    except (VerifyMismatchError, InvalidHashError, VerificationError):
        pass


def verify_dummy(password: str) -> None:
    """Call when the account does not exist so the response time matches a real failure."""
    _burn_time(password)


def needs_rehash(password_hash: str) -> bool:
    return _hasher.check_needs_rehash(password_hash)


# --------------------------------------------------------------------------------------
# JWT access tokens
# --------------------------------------------------------------------------------------
class InvalidTokenError(Exception):
    """The token is malformed, wrongly signed, expired or missing required claims."""


class TokenExpiredError(InvalidTokenError):
    pass


@dataclass(frozen=True)
class AccessToken:
    token: str
    expires_in: int  # seconds


@dataclass(frozen=True)
class TokenClaims:
    user_id: uuid.UUID
    token_id: str
    token_version: int
    expires_at: datetime


_REQUIRED_CLAIMS = ["sub", "exp", "iat", "nbf", "iss", "aud", "jti", "typ", "ver"]


def create_access_token(
    user_id: uuid.UUID, token_version: int = 0, expires_delta: timedelta | None = None
) -> AccessToken:
    """Signs a short-lived access token. The payload holds only identifiers - no personal data.

    The user's role and organization are deliberately NOT in the token: they are read from
    the database on every request, so a demotion or deactivation applies immediately. ``ver`` is
    the user's ``token_version``; a password change bumps it and so invalidates older tokens.
    """
    settings = get_settings()
    lifetime = expires_delta if expires_delta is not None else timedelta(
        minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES
    )
    now = datetime.now(UTC)
    payload = {
        "sub": str(user_id),
        "iss": settings.JWT_ISSUER,
        "aud": settings.JWT_AUDIENCE,
        "iat": now,
        "nbf": now,
        "exp": now + lifetime,
        "jti": uuid.uuid4().hex,
        "typ": "access",
        "ver": token_version,
    }
    token = jwt.encode(payload, settings.JWT_SECRET_KEY.get_secret_value(), algorithm=settings.JWT_ALGORITHM)
    return AccessToken(token=token, expires_in=int(lifetime.total_seconds()))


def decode_access_token(token: str) -> TokenClaims:
    """Validates signature (only the configured algorithm), expiry, issuer, audience and claims."""
    settings = get_settings()
    try:
        payload = jwt.decode(
            token,
            settings.JWT_SECRET_KEY.get_secret_value(),
            algorithms=[settings.JWT_ALGORITHM],  # explicit allow-list: blocks alg=none / alg swaps
            audience=settings.JWT_AUDIENCE,
            issuer=settings.JWT_ISSUER,
            options={"require": _REQUIRED_CLAIMS},
        )
    except jwt.ExpiredSignatureError as exc:
        raise TokenExpiredError("Token has expired") from exc
    except jwt.PyJWTError as exc:
        raise InvalidTokenError("Invalid token") from exc

    if payload.get("typ") != "access":
        raise InvalidTokenError("Invalid token type")
    try:
        user_id = uuid.UUID(str(payload["sub"]))
    except ValueError as exc:
        raise InvalidTokenError("Invalid subject") from exc
    version = payload["ver"]
    if not isinstance(version, int) or isinstance(version, bool) or version < 0:
        raise InvalidTokenError("Invalid token version")
    return TokenClaims(
        user_id=user_id,
        token_id=str(payload["jti"]),
        token_version=version,
        expires_at=datetime.fromtimestamp(payload["exp"], UTC),
    )


# --------------------------------------------------------------------------------------
# Refresh tokens: opaque random strings; only their SHA-256 hash is ever stored
# --------------------------------------------------------------------------------------
def generate_refresh_token() -> tuple[str, str]:
    """Returns ``(token, token_hash)``. Give the token to the client; store only the hash."""
    token = secrets.token_urlsafe(48)
    return token, hash_refresh_token(token)


def hash_refresh_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()
