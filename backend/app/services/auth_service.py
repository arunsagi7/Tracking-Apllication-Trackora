"""Registration, login, token refresh, logout and password changes.

Failures never reveal whether an account exists, and nothing here logs a password or token.
"""

import hashlib
import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.exceptions import BusinessRuleError, ConflictError, TooManyRequestsError, UnauthorizedError
from app.core import mfa, mfa_crypto
from app.core.password_policy import check_password
from app.core.security import (
    TokenClaims,
    create_access_token,
    generate_refresh_token,
    hash_password,
    hash_refresh_token,
    needs_rehash,
    verify_dummy,
    verify_password,
)
from app.models.enums import UserRole
from app.models.organization import Organization
from app.models.user import User
from app.repositories.auth_repository import AuthRepository
from app.repositories.organization_repository import OrganizationRepository
from app.repositories.user_repository import UserRepository
from app.services.rate_limiter import RateLimiter, RateRule
from app.schemas.auth import LoginRequest, RegisterRequest

logger = logging.getLogger(__name__)

INVALID_CREDENTIALS = "Invalid email, password or organization"
INVALID_REFRESH = "Invalid or expired refresh token"


@dataclass(frozen=True)
class TokenPair:
    access_token: str
    expires_in: int
    refresh_token: str
    refresh_expires_in: int


def _now() -> datetime:
    return datetime.now(UTC)


def throttle_key(organization_slug: str, email: str) -> str:
    """Stable hash of the account being attacked. Works for accounts that do not exist."""
    return hashlib.sha256(f"{organization_slug.strip().lower()}:{email.strip().lower()}".encode()).hexdigest()


@dataclass(frozen=True)
class MfaChallenge:
    """Returned by login() when the user has MFA enabled: the client must call /auth/mfa/login."""

    mfa_token: str
    methods: list[str]


class AuthService:
    def __init__(self, db: Session) -> None:
        self.db = db
        self.settings = get_settings()
        self.organizations = OrganizationRepository(db)
        self.users = UserRepository(db)
        self.tokens = AuthRepository(db)

    # ---- registration -----------------------------------------------------------------
    def register(self, data: RegisterRequest) -> tuple[Organization, User]:
        """Creates a new organization and its first ADMIN in ONE transaction.

        The role is fixed here - it is never taken from the request - so public sign-up
        cannot produce a SUPER_ADMIN, nor attach a user to an existing organization.
        """
        slug_taken = ConflictError(f"An organization with slug '{data.organization_slug}' already exists")
        if self.organizations.get_by_slug(data.organization_slug):
            raise slug_taken
        password_hash = hash_password(data.password.get_secret_value())
        try:
            organization = self.organizations.add(
                Organization(name=data.organization_name, slug=data.organization_slug)
            )
            user = self.users.add(
                User(
                    organization_id=organization.id,
                    email=data.email,
                    password_hash=password_hash,
                    role=UserRole.ADMIN,
                )
            )
            self.db.commit()
        except IntegrityError as exc:  # lost a race for the slug: nothing was saved
            self.db.rollback()
            raise slug_taken from exc
        except Exception:
            self.db.rollback()
            raise
        return organization, user

    # ---- throttling -------------------------------------------------------------------
    def _window(self) -> timedelta:
        return timedelta(minutes=self.settings.LOGIN_LOCKOUT_MINUTES)

    def _enforce_throttle(self, key: str, ip: str) -> None:
        """Raises 429 while the account (or the client IP) has too many recent failures."""
        since = _now() - self._window()
        for count, oldest, limit in (
            (*self.tokens.failure_count_for_key(key, since), self.settings.LOGIN_MAX_ATTEMPTS),
            (*self.tokens.failure_count_for_ip(ip, since), self.settings.LOGIN_MAX_ATTEMPTS_PER_IP),
        ):
            if count >= limit and oldest is not None:
                wait = int((oldest + self._window() - _now()).total_seconds())
                minutes = max(1, -(-wait // 60))
                raise TooManyRequestsError(
                    f"Too many failed login attempts. Try again in {minutes} minute(s).", wait
                )

    def _fail(self, key: str, ip: str) -> UnauthorizedError:
        """Records a failed attempt (persisted even though the request then errors out)."""
        self.tokens.record_failure(key, ip, keep_since=_now() - self._window())
        self.db.commit()
        return UnauthorizedError(INVALID_CREDENTIALS)

    # ---- tokens -----------------------------------------------------------------------
    def _issue_tokens(self, user: User, family_id: uuid.UUID | None = None) -> TokenPair:
        access = create_access_token(user.id, user.token_version)
        refresh_plain, refresh_hash = generate_refresh_token()
        lifetime = timedelta(days=self.settings.REFRESH_TOKEN_EXPIRE_DAYS)
        self.tokens.add_refresh_token(user.id, family_id or uuid.uuid4(), refresh_hash, _now() + lifetime)
        return TokenPair(
            access_token=access.token,
            expires_in=access.expires_in,
            refresh_token=refresh_plain,
            refresh_expires_in=int(lifetime.total_seconds()),
        )

    # ---- login ------------------------------------------------------------------------
    def login(self, data: LoginRequest, ip: str) -> "TokenPair | MfaChallenge":
        password = data.password.get_secret_value()
        key = throttle_key(data.organization_slug, data.email)
        self._enforce_throttle(key, ip)

        organization = self.organizations.get_by_slug(data.organization_slug)
        user = self.users.get_by_email(organization.id, data.email) if organization else None

        if user is None:
            verify_dummy(password)  # same cost as a real check
            raise self._fail(key, ip)
        if not verify_password(password, user.password_hash):
            raise self._fail(key, ip)
        if not user.is_active or not organization.is_active:
            raise self._fail(key, ip)

        if user.password_hash and needs_rehash(user.password_hash):  # hashing parameters were strengthened
            user.password_hash = hash_password(password)
        self.tokens.clear_failures(key)
        if user.mfa_enabled:
            token, _ttl = mfa.create_mfa_pending_token(user.id, user.token_version)
            self.db.commit()
            logger.info("MFA challenge issued", extra={"user_id": str(user.id)})
            return MfaChallenge(mfa_token=token, methods=["totp", "recovery_code"])
        pair = self._issue_tokens(user)
        self.db.commit()
        logger.info("User logged in", extra={"user_id": str(user.id)})
        return pair

    # ---- refresh ----------------------------------------------------------------------
    def refresh(self, refresh_token: str) -> TokenPair:
        """Rotates: the presented token is retired and a new pair is issued.

        Presenting a token that was already used (or revoked) means it may have been stolen, so
        the whole family of tokens from that login is revoked.
        """
        stored = self.tokens.get_refresh_token_for_update(hash_refresh_token(refresh_token))
        if stored is None:
            raise UnauthorizedError(INVALID_REFRESH)
        if stored.revoked_at is not None:
            self.tokens.revoke_family(stored.family_id)
            self.db.commit()
            logger.warning("Refresh token reuse detected", extra={"user_id": str(stored.user_id)})
            raise UnauthorizedError(INVALID_REFRESH)
        if stored.expires_at <= _now():
            raise UnauthorizedError(INVALID_REFRESH)
        user = self.users.get(stored.user_id)
        if user is None or not user.is_active or not user.organization.is_active:
            raise UnauthorizedError(INVALID_REFRESH)

        self.tokens.revoke_refresh_token(stored)
        pair = self._issue_tokens(user, family_id=stored.family_id)
        self.db.commit()
        return pair

    # ---- logout -----------------------------------------------------------------------
    def logout(self, user: User, claims: TokenClaims, refresh_token: str | None) -> None:
        """Really ends the session: the access token goes on the denylist and, if given, the
        refresh token's whole family is revoked. Another user's token is silently ignored."""
        self.tokens.revoke_access_token(claims.token_id, user.id, claims.expires_at)
        if user.employee is not None:  # a live screen share ends with the session
            from app.services.screen_share_service import ScreenShareService

            ScreenShareService(self.db, user).end_open_for_employee(user.employee.id, "LOGOUT")
        if refresh_token:
            stored = self.tokens.get_refresh_token_for_update(hash_refresh_token(refresh_token))
            if stored is not None and stored.user_id == user.id:
                self.tokens.revoke_family(stored.family_id)
        self.db.commit()

    # ---- passwords --------------------------------------------------------------------
    def _set_password(self, user: User, new_password: str) -> None:
        try:
            check_password(new_password, user.email)
        except ValueError as exc:
            raise BusinessRuleError(str(exc)) from exc
        user.password_hash = hash_password(new_password)
        user.token_version += 1  # every access token issued so far stops working
        self.tokens.revoke_all_for_user(user.id)  # ...and so does every refresh token
        self.tokens.clear_failures(throttle_key(user.organization.slug, user.email))

    def change_password(self, user: User, current_password: str, new_password: str, ip: str) -> TokenPair:
        """Self-service change. All other sessions end; this one continues with a fresh pair."""
        key = throttle_key(user.organization.slug, user.email)
        self._enforce_throttle(key, ip)  # a stolen token must not allow guessing the password
        if not verify_password(current_password, user.password_hash):
            self.tokens.record_failure(key, ip, keep_since=_now() - self._window())
            self.db.commit()
            raise BusinessRuleError("Current password is incorrect")
        if current_password == new_password:
            raise BusinessRuleError("The new password must be different from the current one")
        self._set_password(user, new_password)
        pair = self._issue_tokens(user)
        self.db.commit()
        return pair

    def admin_set_password(self, target: User, new_password: str) -> None:
        """An ADMIN sets a new password for a member of their organization (no e-mail reset exists yet)."""
        self._set_password(target, new_password)
        self.db.commit()

    # ---- MFA (Phase C1) ---------------------------------------------------------------
    def _mfa_label(self, user: User) -> str:
        slug = user.organization.slug if user.organization else "trackora"
        return f"{user.email} ({slug})"

    def _rate_limit_mfa(self, user_id: uuid.UUID) -> None:
        """Throttle MFA code attempts per user. The attempt is committed so FAILED attempts still count."""
        RateLimiter(self.db).enforce(
            RateRule("mfa", self.settings.RATE_LIMIT_MFA_MAX,
                     timedelta(minutes=self.settings.RATE_LIMIT_MFA_WINDOW_MINUTES)),
            subject=str(user_id), fail_open=False)
        self.db.commit()

    def mfa_setup(self, user: User, current_password: str) -> tuple[str, str]:
        """Begin enrollment: store an encrypted secret (not yet enabled), return it + the otpauth URI.
        Password confirmation is required so a stolen session cannot enroll an attacker's device."""
        if user.mfa_enabled:
            raise BusinessRuleError("MFA is already enabled. Disable it first to re-enroll.")
        if not verify_password(current_password, user.password_hash):
            raise UnauthorizedError("Password confirmation failed")
        secret = mfa.new_totp_secret()
        user.mfa_secret = mfa_crypto.encrypt_secret(secret, user.id)
        self.db.commit()
        return secret, mfa.provisioning_uri(secret, self._mfa_label(user))

    def mfa_activate(self, user: User, current_password: str, code: str) -> list[str]:
        """Finish enrollment: verify a TOTP code, enable MFA, and return 10 single-use recovery codes once."""
        if user.mfa_enabled:
            raise BusinessRuleError("MFA is already enabled.")
        if not verify_password(current_password, user.password_hash):
            raise UnauthorizedError("Password confirmation failed")
        if not user.mfa_secret:
            raise BusinessRuleError("Start MFA setup before activating.")
        self._rate_limit_mfa(user.id)
        secret = mfa_crypto.decrypt_secret(user.mfa_secret, user.id)
        if not mfa.verify_totp(secret, code):
            raise UnauthorizedError("Invalid authentication code")
        user.mfa_enabled = True
        user.mfa_enrolled_at = _now()
        codes = mfa.generate_recovery_codes(self.settings.MFA_RECOVERY_CODE_COUNT)
        self.tokens.delete_recovery_codes(user.id)
        self.tokens.add_recovery_codes(user.id, [hash_password(c) for c in codes])
        self.db.commit()
        logger.info("MFA enabled", extra={"user_id": str(user.id)})
        return codes

    def mfa_complete_login(self, mfa_token: str, code: str | None, recovery_code: str | None) -> TokenPair:
        """Exchange a valid MFA-pending token + TOTP/recovery code for the real token pair."""
        try:
            user_id, version = mfa.decode_mfa_pending_token(mfa_token)
        except mfa.MfaPendingTokenError as exc:
            raise UnauthorizedError("Invalid or expired MFA token") from exc
        user = self.users.get(user_id)
        if user is None or not user.is_active or not user.organization.is_active or not user.mfa_enabled:
            raise UnauthorizedError(INVALID_CREDENTIALS)
        if version != user.token_version:
            raise UnauthorizedError("Invalid or expired MFA token")
        self._rate_limit_mfa(user.id)
        ok = False
        if code:
            secret = mfa_crypto.decrypt_secret(user.mfa_secret, user.id) if user.mfa_secret else None
            ok = bool(secret) and mfa.verify_totp(secret, code)
        if not ok and recovery_code:
            ok = self._consume_recovery_code(user, recovery_code)
        if not ok:
            raise UnauthorizedError("Invalid authentication code")
        pair = self._issue_tokens(user)
        self.db.commit()
        logger.info("MFA login completed", extra={"user_id": str(user.id)})
        return pair

    def _consume_recovery_code(self, user: User, supplied: str) -> bool:
        supplied = (supplied or "").strip()
        if not supplied:
            return False
        for rc in self.tokens.unused_recovery_codes(user.id):
            if verify_password(supplied, rc.code_hash):
                rc.used_at = _now()
                self.db.flush()
                return True
        return False
