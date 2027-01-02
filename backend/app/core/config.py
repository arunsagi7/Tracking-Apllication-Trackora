"""Centralised, environment-based application settings."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, ValidationError, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Settings loaded from environment variables (and backend/.env in development).

    Secrets use ``SecretStr`` so they are masked in reprs, logs and tracebacks.
    """

    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=True,
    )

    # Application
    APP_NAME: str = "Trackora API"
    APP_VERSION: str = "1.0.0"
    API_V1_PREFIX: str = "/api/v1"
    ENVIRONMENT: Literal["development", "testing", "staging", "production"] = "development"
    LOG_LEVEL: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "INFO"

    # Security
    SECRET_KEY: SecretStr

    # Authentication (JWT). The signing secret has no default on purpose: the app refuses to
    # start without one, so a token can never be signed with a published/guessable value.
    JWT_SECRET_KEY: SecretStr
    JWT_ALGORITHM: Literal["HS256", "HS384", "HS512"] = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = Field(default=30, ge=1, le=1440)
    REFRESH_TOKEN_EXPIRE_DAYS: int = Field(default=7, ge=1, le=90)
    # Automatic clock-out when the desktop goes offline (laptop shut down / slept / lost network). Only applies
    # when the organization has automatic clock-in enabled. The session is closed as of the last heartbeat once
    # the desktop has been silent this long. Keep it a little above the desktop heartbeat interval (60s).
    AUTO_CLOCKOUT_GRACE_SECONDS: int = Field(default=180, ge=60, le=3600)
    # Login throttling: failures are counted per account ("organization:email") and per client IP.
    LOGIN_MAX_ATTEMPTS: int = Field(default=5, ge=1, le=100)
    LOGIN_MAX_ATTEMPTS_PER_IP: int = Field(default=50, ge=1, le=10000)
    LOGIN_LOCKOUT_MINUTES: int = Field(default=15, ge=1, le=1440)
    # How many reverse proxies (nginx, a load balancer) sit in front of the API. 0 = none: the client IP is the
    # socket peer. With N > 0 the client IP is the Nth address from the RIGHT of X-Forwarded-For (the part the
    # proxies appended, which a client cannot forge). Without this, every user behind a proxy shares one IP.
    TRUSTED_PROXY_HOPS: int = Field(default=0, ge=0, le=5)
    # Public sign-up creates a brand-new organization. OFF by default so a deployment never exposes
    # unrestricted tenant creation by accident; enable it deliberately (and add email verification +
    # rate limiting, see docs/security/REGISTRATION_AND_MONITORING.md) only when open sign-up is intended.
    ALLOW_PUBLIC_REGISTRATION: bool = False
    JWT_ISSUER: str = "trackora"
    JWT_AUDIENCE: str = "trackora-api"

    # Frontend / CORS
    FRONTEND_URL: str = "http://localhost:5173"

    # Database
    DATABASE_URL: SecretStr
    DB_POOL_SIZE: int = 5
    DB_MAX_OVERFLOW: int = 10
    DB_POOL_TIMEOUT: int = 30
    DB_POOL_RECYCLE: int = 1800

    # Live screen sharing (LiveKit Cloud). All three are optional; the feature is switched off until all are set.
    # The API secret stays on the server: browsers and the desktop app only ever receive short-lived tokens.
    LIVEKIT_URL: str | None = None          # wss://<project>.livekit.cloud
    LIVEKIT_API_KEY: str | None = None
    LIVEKIT_API_SECRET: SecretStr | None = None
    SCREEN_SHARE_REQUEST_TTL_SECONDS: int = Field(default=120, ge=30, le=600)   # time the employee has to answer
    SCREEN_SHARE_TOKEN_TTL_SECONDS: int = Field(default=300, ge=60, le=900)     # LiveKit join-token lifetime
    SCREEN_SHARE_MAX_MINUTES: int = Field(default=60, ge=1, le=480)             # a share never runs longer than this
    SCREEN_SHARE_HEARTBEAT_TIMEOUT_SECONDS: int = Field(default=60, ge=20, le=300)
    SCREEN_SHARE_ONLINE_SECONDS: int = Field(default=45, ge=15, le=300)         # desktop app counts as online if it polled this recently

    # Admin-direct live monitoring (no per-request Allow/Decline). OFF by default. The employee always sees who is
    # viewing and why, and can stop it. In PRODUCTION this switch is not enough on its own: direct monitoring also
    # requires administrator MFA to be actually enforced (ADMIN_MFA_ENFORCED). If the switch is on in production
    # without MFA the app refuses to start (see _direct_monitoring_fails_closed) and the runtime gate
    # direct_monitoring_allowed stays False, so it can never be enabled silently. Set True only for authorized
    # non-production testing. See docs/security/REGISTRATION_AND_MONITORING.md.
    LIVE_MONITORING_DIRECT_ALLOWED: bool = False
    # Whether administrator multi-factor authentication is implemented AND enforced. MFA does not exist yet, so this
    # stays False; it is the safeguard that production direct live monitoring depends on. Do not set True without
    # real, enforced admin MFA: doing so is a deliberate, auditable change, not an accident.
    ADMIN_MFA_ENFORCED: bool = False
    LIVE_MONITORING_NOTICE_DAYS: int = Field(default=7, ge=1, le=90)           # notice before direct mode takes effect
    LIVE_MONITORING_MAX_DIRECT_PER_HOUR: int = Field(default=10, ge=1, le=100)  # per viewer, against misuse
    LIVE_MONITORING_AUDIT_RETENTION_DAYS: int = Field(default=365, ge=30, le=3650)

    # Rate limiting (DB-backed sliding window; see app/services/rate_limiter.py). Counts requests per subject.
    # Multi-replica safe (Postgres is the shared counter). Employee activity ingestion fails open on limiter error.
    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_REGISTER_MAX: int = Field(default=5, ge=1, le=100000)
    RATE_LIMIT_REGISTER_WINDOW_MINUTES: int = Field(default=60, ge=1, le=10080)
    RATE_LIMIT_ACTIVITY_MAX: int = Field(default=60, ge=1, le=1000000)
    RATE_LIMIT_ACTIVITY_WINDOW_MINUTES: int = Field(default=5, ge=1, le=10080)
    RATE_LIMIT_SCREENSHARE_ADMIN_MAX: int = Field(default=10, ge=1, le=100000)
    RATE_LIMIT_SCREENSHARE_ADMIN_WINDOW_MINUTES: int = Field(default=60, ge=1, le=10080)
    RATE_LIMIT_SCREENSHARE_EMPLOYEE_MAX: int = Field(default=240, ge=1, le=1000000)
    RATE_LIMIT_SCREENSHARE_EMPLOYEE_WINDOW_MINUTES: int = Field(default=5, ge=1, le=10080)
    RATE_LIMIT_CLEANUP_PROBABILITY: float = Field(default=0.02, ge=0.0, le=1.0)
    RATE_LIMIT_RETENTION_MINUTES: int = Field(default=120, ge=1, le=10080)
    RATE_LIMIT_CLEANUP_BATCH: int = Field(default=500, ge=1, le=1000000)
    RATE_LIMIT_MFA_MAX: int = Field(default=5, ge=1, le=1000)
    RATE_LIMIT_MFA_WINDOW_MINUTES: int = Field(default=5, ge=1, le=1440)

    # Multi-factor authentication (admin TOTP). MFA_ENCRYPTION_KEY is Base64 of 32 bytes (256-bit) and
    # encrypts TOTP secrets at rest; it is optional until MFA is used (and required by C4 enforcement).
    MFA_ENCRYPTION_KEY: SecretStr | None = None
    MFA_ISSUER: str = "Trackora"
    MFA_PENDING_TOKEN_TTL_SECONDS: int = Field(default=300, ge=60, le=900)
    MFA_RECOVERY_CODE_COUNT: int = Field(default=10, ge=5, le=20)

    # Email verification (Phase C2). Off-by-switch only: when enabled, new accounts must verify their email
    # before login, and the first admin's verification activates the organization. Existing users are
    # backfilled as verified by the migration, so enabling this never locks out current accounts.
    REQUIRE_EMAIL_VERIFICATION: bool = True
    EMAIL_BACKEND: Literal["console", "smtp", "memory"] = "console"
    EMAIL_FROM: str = "no-reply@trackora.local"
    SMTP_HOST: str = "localhost"
    SMTP_PORT: int = Field(default=587, ge=1, le=65535)
    SMTP_USER: str | None = None
    SMTP_PASSWORD: SecretStr | None = None
    SMTP_USE_TLS: bool = True
    EMAIL_VERIFICATION_TTL_HOURS: int = Field(default=24, ge=1, le=168)
    RATE_LIMIT_EMAIL_VERIFY_MAX: int = Field(default=10, ge=1, le=10000)
    RATE_LIMIT_EMAIL_RESEND_MAX: int = Field(default=5, ge=1, le=10000)
    RATE_LIMIT_EMAIL_WINDOW_MINUTES: int = Field(default=60, ge=1, le=1440)

    # Password recovery (Phase C3). Reset tokens are single-use, hashed, and short-lived.
    PASSWORD_RESET_TTL_HOURS: int = Field(default=1, ge=1, le=72)
    RATE_LIMIT_PASSWORD_FORGOT_MAX: int = Field(default=5, ge=1, le=10000)
    RATE_LIMIT_PASSWORD_FORGOT_ACCOUNT_MAX: int = Field(default=3, ge=1, le=10000)
    RATE_LIMIT_PASSWORD_RESET_MAX: int = Field(default=10, ge=1, le=10000)
    RATE_LIMIT_PASSWORD_WINDOW_MINUTES: int = Field(default=60, ge=1, le=1440)

    # Object storage (any S3-compatible service, for example MEGA S4). All five or none.
    S3_ENDPOINT_URL: str | None = None
    S3_REGION: str | None = None
    S3_ACCESS_KEY_ID: str | None = None
    S3_SECRET_ACCESS_KEY: SecretStr | None = None
    S3_SCREENSHOT_BUCKET: str | None = None
    LOCAL_OBJECT_STORAGE_DIR: Path = BACKEND_DIR / ".local-object-storage"

    # Work-session screenshots. OFF unless an organization's slug is listed here (comma separated). Listing one
    # changes that organization's monitoring policy version, so each employee must accept the new wording before
    # anything is recorded. Changing the interval or the retention changes the version again.
    SCREENSHOT_ORG_SLUGS: str = ""
    SCREENSHOT_INTERVAL_MINUTES: int = Field(default=10, ge=1, le=120)
    SCREENSHOT_RETENTION_DAYS: int = Field(default=30, ge=1, le=365)
    # Base64 of 32 random bytes. Pictures are encrypted before they leave this server. Losing it makes them unreadable.
    SCREENSHOT_ENCRYPTION_KEY: SecretStr | None = None

    # Work-session screen recording. OFF unless an organization's slug is listed here (comma separated). Listing one
    # changes that organization's monitoring policy version, so each employee must accept the new wording before
    # anything is recorded; changing the retention changes the version again. Uses the S3_* storage and
    # SCREENSHOT_ENCRYPTION_KEY above. At 300 kbit/s an 8-hour day is roughly 1 GB per employee.
    RECORDING_ORG_SLUGS: str = ""
    RECORDING_RETENTION_DAYS: int = Field(default=7, ge=1, le=365)
    RECORDING_SEGMENT_SECONDS: int = Field(default=300, ge=60, le=900)
    RECORDING_FPS: int = Field(default=5, ge=1, le=15)
    RECORDING_BITRATE_KBPS: int = Field(default=300, ge=100, le=3000)
    RECORDING_MAX_WIDTH: int = Field(default=1280, ge=640, le=1920)
    # New recordings stop while stored recordings exceed this many GB (0 = no limit). Set it below the storage plan.
    RECORDING_MAX_STORAGE_GB: int = Field(default=0, ge=0, le=1_000_000)

    @field_validator("MFA_ENCRYPTION_KEY")
    @classmethod
    def _valid_mfa_key(cls, value: "SecretStr | None") -> "SecretStr | None":
        if value is None:
            return value
        import base64 as _b64
        try:
            raw = _b64.b64decode(value.get_secret_value(), validate=True)
        except Exception as exc:  # noqa: BLE001 - never echo the key
            raise ValueError("MFA_ENCRYPTION_KEY must be valid Base64") from exc
        if len(raw) != 32:
            raise ValueError("MFA_ENCRYPTION_KEY must decode to 32 bytes (256-bit)")
        return value

    @field_validator("JWT_SECRET_KEY")
    @classmethod
    def _strong_jwt_secret(cls, value: SecretStr) -> SecretStr:
        secret = value.get_secret_value()
        if len(secret) < 32:
            raise ValueError("JWT_SECRET_KEY must be at least 32 characters long")
        if secret.lower().startswith("change-me"):
            raise ValueError("JWT_SECRET_KEY is still the .env.example placeholder - generate a real secret")
        return value

    @model_validator(mode="after")
    def _secret_fits_algorithm(self) -> "Settings":
        # RFC 7518 §3.2: an HMAC key should be at least as long as the hash output.
        needed = {"HS256": 32, "HS384": 48, "HS512": 64}[self.JWT_ALGORITHM]
        if len(self.JWT_SECRET_KEY.get_secret_value()) < needed:
            raise ValueError(f"JWT_SECRET_KEY must be at least {needed} characters for {self.JWT_ALGORITHM}")
        return self

    @model_validator(mode="after")
    def _livekit_all_or_nothing(self) -> "Settings":
        values = {"LIVEKIT_URL": self.LIVEKIT_URL, "LIVEKIT_API_KEY": self.LIVEKIT_API_KEY,
                  "LIVEKIT_API_SECRET": self.LIVEKIT_API_SECRET.get_secret_value() if self.LIVEKIT_API_SECRET else None}
        given = {k for k, v in values.items() if v}
        if not given:
            return self
        missing = sorted(set(values) - given)
        if missing:
            raise ValueError(f"LiveKit is partly configured; also set {', '.join(missing)} (or remove the others)")
        url = self.LIVEKIT_URL or ""
        secure = url.startswith("wss://")
        if not secure and not (url.startswith("ws://") and self.ENVIRONMENT in ("development", "testing")):
            raise ValueError("LIVEKIT_URL must start with wss:// (ws:// is allowed only in development)")
        if len(values["LIVEKIT_API_SECRET"] or "") < 32:
            raise ValueError("LIVEKIT_API_SECRET looks too short - copy the full secret from the LiveKit Cloud dashboard")
        return self

    @model_validator(mode="after")
    def _direct_monitoring_fails_closed(self) -> "Settings":
        # Fail closed: production admin-direct live monitoring stays OFF until administrator MFA is actually
        # enforced. If the switch is enabled in production without MFA, refuse to start rather than silently
        # monitoring employees. This is enforcement in code, not an advisory comment.
        if self.is_production and self.LIVE_MONITORING_DIRECT_ALLOWED and not self.ADMIN_MFA_ENFORCED:
            raise ValueError(
                "LIVE_MONITORING_DIRECT_ALLOWED is enabled in production but administrator MFA is not enforced "
                "(ADMIN_MFA_ENFORCED is false). Production direct live monitoring is disabled until MFA is "
                "implemented and enforced. Refusing to start."
            )
        return self

    @model_validator(mode="after")
    def _mfa_enforcement_requires_key(self) -> "Settings":
        # Fail closed: if administrator MFA is enforced in production, the key that encrypts TOTP
        # secrets at rest MUST be present, or no admin could enroll and the gate would lock everyone
        # out. Refuse to start rather than run enforcement that cannot work.
        if self.is_production and self.ADMIN_MFA_ENFORCED and self.MFA_ENCRYPTION_KEY is None:
            raise ValueError(
                "ADMIN_MFA_ENFORCED is enabled in production but MFA_ENCRYPTION_KEY is not set. "
                "Administrator MFA cannot be enforced without the key that encrypts TOTP secrets. "
                "Refusing to start."
            )
        return self

    @model_validator(mode="after")
    def _email_verification_needs_deliverable_backend(self) -> "Settings":
        # Fail closed: if new accounts must verify their email in production, the email backend must
        # actually deliver. 'console' only logs the link and 'memory' drops it, so a verification
        # link would never reach the user and they could never complete sign-in. Refuse to start.
        if self.is_production and self.REQUIRE_EMAIL_VERIFICATION and self.EMAIL_BACKEND != "smtp":
            raise ValueError(
                "REQUIRE_EMAIL_VERIFICATION is enabled in production but EMAIL_BACKEND is "
                f"'{self.EMAIL_BACKEND}', which does not deliver email. New users could never verify "
                "their address and so could never log in. Set EMAIL_BACKEND=smtp (and the SMTP_* "
                "values), or disable REQUIRE_EMAIL_VERIFICATION. Refusing to start."
            )
        return self

    @field_validator("SCREENSHOT_ENCRYPTION_KEY")
    @classmethod
    def _valid_screenshot_key(cls, value: "SecretStr | None") -> "SecretStr | None":
        if value is None or not value.get_secret_value():
            return None
        import base64 as _b64
        try:
            raw = _b64.b64decode(value.get_secret_value(), validate=True)
        except Exception as exc:  # noqa: BLE001 - never echo the key
            raise ValueError("SCREENSHOT_ENCRYPTION_KEY must be valid Base64") from exc
        if len(raw) != 32:
            raise ValueError("SCREENSHOT_ENCRYPTION_KEY must decode to 32 bytes (256-bit)")
        return value

    @model_validator(mode="after")
    def _storage_all_or_nothing(self) -> "Settings":
        values = {
            "S3_ENDPOINT_URL": self.S3_ENDPOINT_URL, "S3_REGION": self.S3_REGION,
            "S3_ACCESS_KEY_ID": self.S3_ACCESS_KEY_ID,
            "S3_SECRET_ACCESS_KEY": self.S3_SECRET_ACCESS_KEY.get_secret_value() if self.S3_SECRET_ACCESS_KEY else None,
            "S3_SCREENSHOT_BUCKET": self.S3_SCREENSHOT_BUCKET,
        }
        given = {k for k, v in values.items() if v}
        if given and given != set(values):
            missing = ", ".join(sorted(set(values) - given))
            raise ValueError(f"Object storage is partly configured; also set {missing} (or remove the others)")
        url = self.S3_ENDPOINT_URL or ""
        if url and not url.startswith("https://") and self.ENVIRONMENT not in ("development", "testing"):
            raise ValueError("S3_ENDPOINT_URL must start with https://")
        if self.screenshot_org_slugs and not (self.storage_configured and self.SCREENSHOT_ENCRYPTION_KEY):
            raise ValueError("SCREENSHOT_ORG_SLUGS is set, but screenshots also need every S3_* value and "
                             "SCREENSHOT_ENCRYPTION_KEY. Refusing to start")
        if (self.recording_org_slugs and self.ENVIRONMENT not in ("development", "testing")
                and not (self.storage_configured and self.SCREENSHOT_ENCRYPTION_KEY)):
            raise ValueError("RECORDING_ORG_SLUGS is set, but recordings also need every S3_* value and "
                             "SCREENSHOT_ENCRYPTION_KEY. Refusing to start")
        return self

    @property
    def storage_configured(self) -> bool:
        return bool(self.S3_ENDPOINT_URL and self.S3_REGION and self.S3_ACCESS_KEY_ID
                    and self.S3_SECRET_ACCESS_KEY and self.S3_SCREENSHOT_BUCKET)

    @property
    def screenshot_org_slugs(self) -> frozenset[str]:
        return frozenset(s.strip().lower() for s in self.SCREENSHOT_ORG_SLUGS.split(",") if s.strip())

    @property
    def recording_org_slugs(self) -> frozenset[str]:
        return frozenset(s.strip().lower() for s in self.RECORDING_ORG_SLUGS.split(",") if s.strip())

    @property
    def livekit_configured(self) -> bool:
        return bool(self.LIVEKIT_URL and self.LIVEKIT_API_KEY and self.LIVEKIT_API_SECRET)

    @field_validator("DATABASE_URL")
    @classmethod
    def _require_postgres(cls, value: SecretStr) -> SecretStr:
        if not value.get_secret_value().startswith("postgresql"):
            raise ValueError("DATABASE_URL must be a PostgreSQL URL (postgresql+psycopg://...)")
        return value

    @property
    def is_production(self) -> bool:
        return self.ENVIRONMENT == "production"

    @property
    def direct_monitoring_allowed(self) -> bool:
        """Effective gate for admin-direct live monitoring. Fail-closed: in production it also requires
        administrator MFA to be enforced, so the raw switch alone can never enable it there."""
        return self.LIVE_MONITORING_DIRECT_ALLOWED and (not self.is_production or self.ADMIN_MFA_ENFORCED)

    @property
    def cors_origins(self) -> list[str]:
        origins = {self.FRONTEND_URL.rstrip("/")}
        if self.ENVIRONMENT in ("development", "testing"):
            origins.add("http://127.0.0.1:5173")
            origins.add("http://localhost:5173")
        return sorted(origins)


@lru_cache
def get_settings() -> Settings:
    try:
        return Settings()  # type: ignore[call-arg]  # values come from the environment
    except ValidationError as exc:
        # Short, value-free message: pydantic's own output would print the rejected values (secrets).
        problems = "; ".join(f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}" for e in exc.errors())
        raise SystemExit(
            f"\nCONFIGURATION ERROR in backend/.env - {problems}\n"
            "Compare your .env with .env.example. To add a missing JWT_SECRET_KEY run:\n"
            "    python scripts/bootstrap_dev.py\n"
        ) from None
