"""Which monitoring policy applies to an organization, and whether admin-direct live monitoring is available.

Since 23 Nov 2026 admin-direct viewing is available to every organization (see ``direct_state``); the
authorization records below remain only as optional history and no longer gate it.

* An organization WITHOUT an open (not revoked) live-monitoring authorization uses policy v3: live screen sharing
  only after the employee approves each request.
* As soon as a SUPER_ADMIN records an authorization, the organization's employees are shown policy v4 (the notice)
  and must accept it. Direct mode is in force only from ``effective_at`` (at least the notice period later).
* An employee is covered by direct mode only if they accepted v4 AFTER that authorization's notice was published,
  so re-enabling after a revocation always needs a fresh acceptance.
* Revoking the authorization brings the organization back to v3 and consent mode.
"""

import uuid
from datetime import datetime
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import monitoring_policy as policy
from app.core.config import get_settings
from app.models.activity import MonitoringPolicyAcceptance
from app.models.organization import Organization
from app.models.screen_share import LiveMonitoringAuthorization

DirectState = Literal["CONSENT_ONLY", "NOTICE_PERIOD", "DIRECT_ACTIVE", "DISABLED_ON_SERVER"]


def open_authorization(db: Session, organization_id: uuid.UUID) -> LiveMonitoringAuthorization | None:
    """The organization's authorization that has not been revoked (in its notice period or in force)."""
    return db.scalar(select(LiveMonitoringAuthorization).where(
        LiveMonitoringAuthorization.organization_id == organization_id,
        LiveMonitoringAuthorization.revoked_at.is_(None)))


def screenshots_on(db: Session, organization_id: uuid.UUID) -> bool:
    """Screenshots are switched on for this organization (they still need the employee's acceptance)."""
    slugs = get_settings().screenshot_org_slugs
    if not slugs:
        return False
    return db.scalar(select(Organization.slug).where(Organization.id == organization_id)) in slugs


def recordings_on(db: Session, organization_id: uuid.UUID) -> bool:
    """Screen recording is switched on for this organization (it still needs the employee's acceptance)."""
    slugs = get_settings().recording_org_slugs
    if not slugs:
        return False
    return db.scalar(select(Organization.slug).where(Organization.id == organization_id)) in slugs


def _version(db: Session, organization_id: uuid.UUID, auth: LiveMonitoringAuthorization | None) -> str:
    version = auth.policy_version if auth is not None else policy.POLICY_VERSION
    if screenshots_on(db, organization_id):
        s = get_settings()
        version = policy.with_screenshots(version, s.SCREENSHOT_INTERVAL_MINUTES, s.SCREENSHOT_RETENTION_DAYS)
    if recordings_on(db, organization_id):
        version = policy.with_recording(version, get_settings().RECORDING_RETENTION_DAYS)
    return version


def current_policy_version(db: Session, organization_id: uuid.UUID) -> str:
    return _version(db, organization_id, open_authorization(db, organization_id))


def valid_acceptance(db: Session, organization_id: uuid.UUID, employee_id: uuid.UUID) -> MonitoringPolicyAcceptance | None:
    """The employee's acceptance of the policy that currently applies to them, or None.

    For policy v4 an acceptance only counts if it was given after the current authorization's notice was published.
    """
    auth = open_authorization(db, organization_id)
    version = _version(db, organization_id, auth)
    accepted = db.scalar(select(MonitoringPolicyAcceptance).where(
        MonitoringPolicyAcceptance.organization_id == organization_id,
        MonitoringPolicyAcceptance.employee_id == employee_id,
        MonitoringPolicyAcceptance.policy_version == version))
    if accepted is None:
        return None
    if auth is not None and accepted.accepted_at < auth.notice_published_at:
        return None  # accepted under an earlier, revoked authorization: the new notice needs a new acceptance
    return accepted


def in_force(auth: LiveMonitoringAuthorization | None, now: datetime) -> bool:
    return (auth is not None and auth.revoked_at is None and auth.effective_at <= now
            and auth.policy_version == policy.DIRECT_POLICY_VERSION)


def active_authorization(db: Session, organization_id: uuid.UUID, now: datetime) -> LiveMonitoringAuthorization | None:
    """The authorization that makes direct mode usable right now, or None."""
    auth = open_authorization(db, organization_id)
    return auth if in_force(auth, now) else None


def direct_state(db: Session, organization_id: uuid.UUID, now: datetime) -> DirectState:
    """Admin-direct viewing of the organization's own employees is on unless switched off on the server.

    No organization authorization, notice period or extra policy acceptance is needed (product decision,
    23 Nov 2026). The employee is still shown who is viewing and why, and can stop it, every time.
    """
    if not get_settings().direct_monitoring_allowed:
        return "DISABLED_ON_SERVER"
    return "DIRECT_ACTIVE"


def policy_texts(version: str) -> dict:
    """The wording of a policy version, as shown to employees."""
    s = get_settings()
    if policy.covers_recording(version):
        texts = policy_texts(policy.without_recording(version))
        return {
            **texts,
            "summary": texts["summary"] + policy.RECORDING_SUMMARY,
            "collected": [policy.RECORDING_COLLECTED, *(c for c in texts["collected"] if "not stored" not in c)],
            "not_collected": policy.RECORDING_NOT_COLLECTED,
            "screen_sharing": [*(c for c in texts["screen_sharing"] if "not recorded" not in c),
                               policy.RECORDING_LIVE_VIEW_LINE],
            "audit_and_retention": [*policy.recording_retention(s.RECORDING_RETENTION_DAYS),
                                    *texts["audit_and_retention"]],
            "sensitive_information": [*policy.RECORDING_SENSITIVE, *texts["sensitive_information"]],
        }
    if policy.covers_screenshots(version):
        texts = policy_texts(policy.base_version(version))
        return {
            **texts,
            "summary": texts["summary"] + policy.screenshot_summary(s.SCREENSHOT_INTERVAL_MINUTES),
            "collected": [policy.screenshot_collected(s.SCREENSHOT_INTERVAL_MINUTES), *texts["collected"]],
            "not_collected": policy.SCREENSHOT_NOT_COLLECTED,
            "audit_and_retention": [*policy.screenshot_retention(s.SCREENSHOT_RETENTION_DAYS),
                                    *texts["audit_and_retention"]],
            "sensitive_information": [*policy.SCREENSHOT_SENSITIVE, *texts["sensitive_information"]],
        }
    if version == policy.DIRECT_POLICY_VERSION:
        return dict(
            title=policy.DIRECT_POLICY_TITLE, summary=policy.DIRECT_POLICY_SUMMARY,
            collected=policy.DIRECT_POLICY_COLLECTED, not_collected=policy.DIRECT_POLICY_NOT_COLLECTED,
            purposes=policy.DIRECT_POLICY_PURPOSES,
            screen_sharing=policy.direct_policy_live_monitoring(s.LIVE_MONITORING_NOTICE_DAYS),
            audit_and_retention=policy.direct_policy_audit(s.LIVE_MONITORING_AUDIT_RETENTION_DAYS),
            employee_rights=policy.DIRECT_POLICY_RIGHTS, sensitive_information=policy.DIRECT_POLICY_SENSITIVE,
            direct_monitoring=True,
        )
    return dict(
        title=policy.POLICY_TITLE, summary=policy.POLICY_SUMMARY, collected=policy.POLICY_COLLECTED,
        not_collected=policy.POLICY_NOT_COLLECTED, purposes=policy.POLICY_PURPOSES,
        screen_sharing=policy.POLICY_SCREEN_SHARING, audit_and_retention=[], employee_rights=[],
        sensitive_information=[], direct_monitoring=True,  # admins can view live without asking (red notice, Stop)
    )
