"""Persistence for login throttling, refresh tokens and revoked access tokens."""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from app.models.security import EmailVerificationToken, LoginAttempt, MfaRecoveryCode, MfaResetAuditEvent, PasswordResetToken, RefreshToken, RevokedAccessToken, SsoHandoffCode


def _now() -> datetime:
    return datetime.now(UTC)


class AuthRepository:
    def __init__(self, db: Session) -> None:
        self.db = db

    # ---- login throttling ----------------------------------------------------------
    def failure_count_for_key(self, key_hash: str, since: datetime) -> tuple[int, datetime | None]:
        """Failures for this account since ``since`` and the time of the oldest one."""
        row = self.db.execute(
            select(func.count(), func.min(LoginAttempt.attempted_at)).where(
                LoginAttempt.key_hash == key_hash, LoginAttempt.attempted_at >= since
            )
        ).one()
        return row[0], row[1]

    def failure_count_for_ip(self, ip: str, since: datetime) -> tuple[int, datetime | None]:
        row = self.db.execute(
            select(func.count(), func.min(LoginAttempt.attempted_at)).where(
                LoginAttempt.ip == ip, LoginAttempt.attempted_at >= since
            )
        ).one()
        return row[0], row[1]

    def record_failure(self, key_hash: str, ip: str, keep_since: datetime) -> None:
        self.db.add(LoginAttempt(key_hash=key_hash, ip=ip))
        # housekeeping: attempts older than the counting window can never matter again
        self.db.execute(delete(LoginAttempt).where(LoginAttempt.attempted_at < keep_since))
        self.db.flush()

    def clear_failures(self, key_hash: str) -> None:
        self.db.execute(delete(LoginAttempt).where(LoginAttempt.key_hash == key_hash))
        self.db.flush()

    # ---- refresh tokens ------------------------------------------------------------
    def add_refresh_token(
        self, user_id: uuid.UUID, family_id: uuid.UUID, token_hash: str, expires_at: datetime
    ) -> RefreshToken:
        token = RefreshToken(user_id=user_id, family_id=family_id, token_hash=token_hash, expires_at=expires_at)
        self.db.add(token)
        self.db.flush()
        return token

    def get_refresh_token_for_update(self, token_hash: str) -> RefreshToken | None:
        """Row-locked so two simultaneous refreshes of one token cannot both succeed."""
        return self.db.scalar(
            select(RefreshToken).where(RefreshToken.token_hash == token_hash).with_for_update()
        )

    def revoke_refresh_token(self, token: RefreshToken) -> None:
        token.revoked_at = _now()
        self.db.flush()

    def revoke_family(self, family_id: uuid.UUID) -> None:
        self.db.execute(
            update(RefreshToken)
            .where(RefreshToken.family_id == family_id, RefreshToken.revoked_at.is_(None))
            .values(revoked_at=_now())
        )

    def revoke_all_for_user(self, user_id: uuid.UUID) -> None:
        self.db.execute(
            update(RefreshToken)
            .where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None))
            .values(revoked_at=_now())
        )

    # ---- revoked access tokens -----------------------------------------------------
    def revoke_access_token(self, jti: str, user_id: uuid.UUID, expires_at: datetime) -> None:
        if self.db.get(RevokedAccessToken, jti) is None:
            self.db.add(RevokedAccessToken(jti=jti, user_id=user_id, expires_at=expires_at))
        # an expired token is rejected anyway, so its denylist row can go
        self.db.execute(delete(RevokedAccessToken).where(RevokedAccessToken.expires_at < _now() - timedelta(minutes=1)))
        self.db.flush()

    def is_access_token_revoked(self, jti: str) -> bool:
        return self.db.get(RevokedAccessToken, jti) is not None

    # ---- MFA recovery codes --------------------------------------------------------
    def add_recovery_codes(self, user_id: uuid.UUID, code_hashes: list[str]) -> None:
        self.db.add_all([MfaRecoveryCode(user_id=user_id, code_hash=h) for h in code_hashes])
        self.db.flush()

    def unused_recovery_codes(self, user_id: uuid.UUID) -> list[MfaRecoveryCode]:
        return list(self.db.scalars(
            select(MfaRecoveryCode).where(
                MfaRecoveryCode.user_id == user_id, MfaRecoveryCode.used_at.is_(None))))

    def delete_recovery_codes(self, user_id: uuid.UUID) -> None:
        self.db.execute(delete(MfaRecoveryCode).where(MfaRecoveryCode.user_id == user_id))
        self.db.flush()

    # ---- email verification tokens -------------------------------------------------
    def add_verification_token(self, user_id: uuid.UUID, token_hash: str, expires_at: datetime) -> None:
        self.db.add(EmailVerificationToken(user_id=user_id, token_hash=token_hash, expires_at=expires_at))
        self.db.flush()

    def get_verification_for_update(self, token_hash: str) -> "EmailVerificationToken | None":
        """Row-locked lookup so a token can never be consumed twice (atomic single-use)."""
        return self.db.scalar(
            select(EmailVerificationToken).where(EmailVerificationToken.token_hash == token_hash).with_for_update())

    def invalidate_verification_tokens(self, user_id: uuid.UUID, now: datetime) -> None:
        """Mark every unused token for this user as used, so a resend supersedes earlier links."""
        self.db.execute(
            update(EmailVerificationToken)
            .where(EmailVerificationToken.user_id == user_id, EmailVerificationToken.used_at.is_(None))
            .values(used_at=now))
        self.db.flush()

    # ---- password reset tokens -----------------------------------------------------
    def add_reset_token(self, user_id: uuid.UUID, token_hash: str, expires_at: datetime) -> None:
        self.db.add(PasswordResetToken(user_id=user_id, token_hash=token_hash, expires_at=expires_at))
        self.db.flush()

    def get_reset_for_update(self, token_hash: str) -> "PasswordResetToken | None":
        """Row-locked lookup so a reset token can never be consumed twice (atomic single-use)."""
        return self.db.scalar(
            select(PasswordResetToken).where(PasswordResetToken.token_hash == token_hash).with_for_update())

    def invalidate_reset_tokens(self, user_id: uuid.UUID, now: datetime) -> None:
        """Mark every unused reset token for this user as used (resend / successful reset supersedes them)."""
        self.db.execute(
            update(PasswordResetToken)
            .where(PasswordResetToken.user_id == user_id, PasswordResetToken.used_at.is_(None))
            .values(used_at=now))
        self.db.flush()

    # ---- MFA reset audit (Phase C4) ---------------------------------------------------
    def add_mfa_reset_audit(self, *, actor_user_id: "uuid.UUID | None", target_user_id: uuid.UUID,
                            organization_id: uuid.UUID, reason: str, outcome: str,
                            detail: str | None = None) -> None:
        """Record one MFA-reset attempt. ``actor_user_id`` is None for the CLI break-glass tool.
        Never pass a secret or recovery code here - only actor/target/org/reason/outcome/detail."""
        self.db.add(MfaResetAuditEvent(
            actor_user_id=actor_user_id, target_user_id=target_user_id, organization_id=organization_id,
            reason=reason[:500], outcome=outcome, detail=(detail[:120] if detail else None)))
        self.db.flush()

    def mfa_reset_audits_for_target(self, target_user_id: uuid.UUID) -> "list[MfaResetAuditEvent]":
        """Audit rows for one target, newest first (used by tests and support tooling)."""
        return list(self.db.scalars(
            select(MfaResetAuditEvent)
            .where(MfaResetAuditEvent.target_user_id == target_user_id)
            .order_by(MfaResetAuditEvent.created_at.desc())))

    # ---- SSO handoff codes (desktop -> web dashboard) ------------------------------
    def add_sso_handoff_code(self, user_id: uuid.UUID, code_hash: str, expires_at: datetime) -> None:
        self.db.add(SsoHandoffCode(user_id=user_id, code_hash=code_hash, expires_at=expires_at))

    def get_sso_handoff_for_update(self, code_hash: str) -> "SsoHandoffCode | None":
        return self.db.scalar(
            select(SsoHandoffCode).where(SsoHandoffCode.code_hash == code_hash).with_for_update()
        )
