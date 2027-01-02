from sqlalchemy import text

from app.database.base import Base
from app.database.init_db import init_db
from app.database.session import SessionLocal, check_database_connection, engine, get_db


def test_database_connection_is_valid() -> None:
    assert check_database_connection() is True


def test_session_executes_query_and_closes() -> None:
    with SessionLocal() as session:
        assert session.execute(text("SELECT 1")).scalar_one() == 1


def test_get_db_dependency_yields_and_cleans_up() -> None:
    generator = get_db()
    session = next(generator)
    assert session.execute(text("SELECT 1")).scalar_one() == 1
    generator.close()


def test_engine_is_pooled_postgresql() -> None:
    assert engine.dialect.name == "postgresql"
    assert engine.pool.size() == 5  # type: ignore[attr-defined]


def test_init_db_validates_connection() -> None:
    assert init_db() is True


def test_metadata_contains_exactly_the_expected_tables() -> None:
    assert set(Base.metadata.tables) == {
        "organizations", "users", "departments", "employees",  # Step 5
        "login_attempts", "refresh_tokens", "revoked_access_tokens",  # Step 6 follow-up: sessions
        "attendance", "work_sessions", "break_sessions", "organization_attendance_settings",  # Step 10
        "monitoring_policy_acceptances", "application_usage_events", "activity_state_events",  # Step 12
        "activity_reclassification_events",  # Employee idle-time reclassification audit
        "application_categories", "analytics_settings",  # Step 13
        "screen_share_requests", "screen_share_audit_events", "desktop_presence",  # Live screen sharing
        "application_icons",  # Application icons and product names
        "live_monitoring_authorizations",  # Admin-direct live monitoring (organization authorization)
        "rate_limit_events",  # DB-backed rate limiting (Phase A2)
        "mfa_recovery_codes",  # Admin MFA recovery codes (Phase C1)
        "email_verification_tokens",  # Email verification (Phase C2)
        "password_reset_tokens",  # Password recovery (Phase C3)
        "mfa_reset_audit_events",  # Admin MFA reset audit (Phase C4)
        "leave_requests",  # Leave / permission requests
        "tasks", "timer_sessions", "task_pause_logs", "task_attachments",  # Tasks (HRMS port, Phases B1-B3)
        "recurring_task_definitions",  # Task recurrence rules; generated occurrences live in tasks
        "tasks_taskproject", "tasks_taskrequest", "tasks_taskrequestround",  # HRMS projects + task requests
        "tasks_taskrequestattachment",
        "task_assignments", "inter_team_workflows",  # HRMS multi-assignee tasks and inter-team workflows
        "weekly_kpi_overrides", "recurring_kpi_targets",  # HRMS task KPI
        "adops_flows", "inter_team_counters", "task_work_schedules",  # HRMS AdOps flows and work schedule
        "task_activity_logs", "task_corrections",  # Task audit + corrections (HRMS port, Phases B5/B7)
        "notifications", "rooms", "chat_messages", "presence",  # In-app notifications (HRMS port, Phase B10)
        "room_locks", "room_knock_requests",  # Virtual office: lock a room, knock to enter
        "guest_access_grants", "guest_room_access_requests",  # Virtual office: guest access + requests
        "room_allowed_members", "room_join_requests",  # Virtual office: restricted-room members + join requests
        "sso_handoff_codes",  # Desktop -> web single sign-on
        "idle_time_requests",  # employee asks to count idle time as work; admin decides
        "recordings", "recording_access_events",  # screen recordings: video in object storage, details and access log here
        "organization_structure_options", "employee_documents", "employee_ctc",  # HR profile, documents and CTC
        "talent_profiles", "talent_profile_attachments",  # candidate profiles
        "screenshots", "screenshot_access_events",  # pictures are in object storage; details and access log here
    }
