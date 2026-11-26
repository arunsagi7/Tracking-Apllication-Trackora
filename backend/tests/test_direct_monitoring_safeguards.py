"""Phase A safeguard tests.

Proves that production admin-direct live monitoring cannot start without the required safeguards
(administrator MFA enforced), that direct monitoring and public registration are OFF by default, and
that the gate fails closed rather than silently enabling monitoring.

These build Settings objects directly (no HTTP, no database), so they run without a database.
"""

import pytest
from pydantic import ValidationError

from app.core.config import Settings


def make_settings(**over):
    base = dict(
        SECRET_KEY="x" * 40,
        JWT_SECRET_KEY="j" * 48,
        DATABASE_URL="postgresql+psycopg://u:p@localhost/db",
        ENVIRONMENT="production",
    )
    base.update(over)
    return Settings(_env_file=None, **base)


def test_dangerous_features_are_off_by_default():
    # Assert the DECLARED code defaults, independent of process env. (The test suite sets
    # ALLOW_PUBLIC_REGISTRATION=true in the environment so fixtures can register orgs, which would
    # otherwise mask the default here.)
    assert Settings.model_fields["LIVE_MONITORING_DIRECT_ALLOWED"].default is False
    assert Settings.model_fields["ALLOW_PUBLIC_REGISTRATION"].default is False
    assert Settings.model_fields["ADMIN_MFA_ENFORCED"].default is False
    # With no dangerous flags set, the effective gate is closed in development too.
    assert make_settings(ENVIRONMENT="development", LIVE_MONITORING_DIRECT_ALLOWED=False).direct_monitoring_allowed is False


def test_production_direct_monitoring_refuses_to_start_without_mfa():
    # Switch on, MFA not enforced, production -> fail closed at construction (app refuses to boot).
    with pytest.raises(ValidationError):
        make_settings(LIVE_MONITORING_DIRECT_ALLOWED=True)


def test_production_direct_monitoring_allowed_only_with_mfa_enforced():
    s = make_settings(LIVE_MONITORING_DIRECT_ALLOWED=True, ADMIN_MFA_ENFORCED=True)
    assert s.direct_monitoring_allowed is True


def test_runtime_gate_is_false_in_production_when_switch_off():
    assert make_settings(LIVE_MONITORING_DIRECT_ALLOWED=False).direct_monitoring_allowed is False


def test_non_production_testing_is_preserved():
    dev = make_settings(ENVIRONMENT="development", LIVE_MONITORING_DIRECT_ALLOWED=True)
    assert dev.direct_monitoring_allowed is True


@pytest.mark.parametrize("env", ["development", "testing", "staging", "production"])
def test_switch_off_is_never_allowed_in_any_environment(env):
    assert make_settings(ENVIRONMENT=env, LIVE_MONITORING_DIRECT_ALLOWED=False).direct_monitoring_allowed is False
