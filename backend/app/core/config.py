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
    # Login throttling: failures are counted per account ("organization:email") and per client IP.
    LOGIN_MAX_ATTEMPTS: int = Field(default=5, ge=1, le=100)
    LOGIN_MAX_ATTEMPTS_PER_IP: int = Field(default=50, ge=1, le=10000)
    LOGIN_LOCKOUT_MINUTES: int = Field(default=15, ge=1, le=1440)
    # How many reverse proxies (nginx, a load balancer) sit in front of the API. 0 = none: the client IP is the
    # socket peer. With N > 0 the client IP is the Nth address from the RIGHT of X-Forwarded-For (the part the
    # proxies appended, which a client cannot forge). Without this, every user behind a proxy shares one IP.
    TRUSTED_PROXY_HOPS: int = Field(default=0, ge=0, le=5)
    # Public sign-up creates a brand-new organization. Turn it off on a deployed server once your own
    # organization exists, so strangers cannot create tenants.
    ALLOW_PUBLIC_REGISTRATION: bool = True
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

    # Admin-direct live monitoring (no per-request Allow/Decline). Off unless ALL of these hold: this switch is on,
    # a SUPER_ADMIN recorded an organization authorization (legal review reference, policy v4), its notice period
    # has passed, and the employee accepted policy v4 after the notice was published.
    # Must stay False in production until MFA for administrators exists (enforced below).
    # Admin-direct live viewing of the organization's own employees. On by default; set False to switch it off
    # server-wide (every open direct view ends at the next check). The employee always sees who is viewing and why.
    LIVE_MONITORING_DIRECT_ALLOWED: bool = True
    LIVE_MONITORING_NOTICE_DAYS: int = Field(default=7, ge=1, le=90)           # notice before direct mode takes effect
    LIVE_MONITORING_MAX_DIRECT_PER_HOUR: int = Field(default=10, ge=1, le=100)  # per viewer, against misuse
    LIVE_MONITORING_AUDIT_RETENTION_DAYS: int = Field(default=365, ge=30, le=3650)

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
