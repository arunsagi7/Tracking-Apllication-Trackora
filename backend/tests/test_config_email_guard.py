"""ISSUE-04 hardening: in production, email verification requires a deliverable email backend."""
import pytest
from pydantic import ValidationError

from app.core.config import Settings

_BASE = dict(
    SECRET_KEY="audit-config-secret-key-value-0123456789",
    JWT_SECRET_KEY="audit-config-jwt-signing-secret-0123456789abcdef",
    DATABASE_URL="postgresql+psycopg://u:p@localhost:5432/db",
)


def test_production_console_backend_with_verification_refuses_to_start():
    with pytest.raises(ValidationError):
        Settings(ENVIRONMENT="production", REQUIRE_EMAIL_VERIFICATION=True,
                 EMAIL_BACKEND="console", **_BASE)


def test_production_memory_backend_with_verification_refuses_to_start():
    with pytest.raises(ValidationError):
        Settings(ENVIRONMENT="production", REQUIRE_EMAIL_VERIFICATION=True,
                 EMAIL_BACKEND="memory", **_BASE)


def test_production_smtp_backend_with_verification_ok():
    s = Settings(ENVIRONMENT="production", REQUIRE_EMAIL_VERIFICATION=True,
                 EMAIL_BACKEND="smtp", **_BASE)
    assert s.EMAIL_BACKEND == "smtp"


def test_production_console_ok_when_verification_disabled():
    s = Settings(ENVIRONMENT="production", REQUIRE_EMAIL_VERIFICATION=False,
                 EMAIL_BACKEND="console", **_BASE)
    assert s.is_production


def test_development_console_backend_ok():
    s = Settings(ENVIRONMENT="development", REQUIRE_EMAIL_VERIFICATION=True,
                 EMAIL_BACKEND="console", **_BASE)
    assert not s.is_production
