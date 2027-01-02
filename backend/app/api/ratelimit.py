"""Rate-limit dependencies for specific routes. These enforce the DB-backed limiter (app/services/
rate_limiter.py) without touching RBAC, tenant isolation or business logic.

Keys:
* register           -> client IP (unauthenticated abuse vector)
* activity ingestion -> authenticated employee id, FAIL-OPEN (never lose real activity on a limiter error)
* screen-share admin / employee -> authenticated user id
"""

from datetime import timedelta
from typing import Annotated

from fastapi import Depends, Request

from app.api.deps import DbDep, require_authenticated_user
from app.core.config import get_settings
from app.models.user import User
from app.services.rate_limiter import RateLimiter, RateRule


def client_ip(request: Request) -> str:
    """Client IP for per-IP limits. Mirrors auth._client_ip: never trust arbitrary X-Forwarded-For; only the
    rightmost TRUSTED_PROXY_HOPS entries (appended by our own proxies) are used."""
    peer = request.client.host if request.client else "unknown"
    hops = get_settings().TRUSTED_PROXY_HOPS
    if hops <= 0:
        return peer
    forwarded = [p.strip() for p in request.headers.get("x-forwarded-for", "").split(",") if p.strip()]
    return forwarded[-hops] if len(forwarded) >= hops else peer


def rate_limit_register(request: Request, db: DbDep) -> None:
    s = get_settings()
    RateLimiter(db).enforce(
        RateRule("register", s.RATE_LIMIT_REGISTER_MAX, timedelta(minutes=s.RATE_LIMIT_REGISTER_WINDOW_MINUTES)),
        subject=client_ip(request),
        fail_open=False,
    )


def rate_limit_public_talent_application(request: Request, db: DbDep) -> None:
    """Limit anonymous job application creation and edits by client IP."""
    RateLimiter(db).enforce(
        RateRule("public_talent_application", 30, timedelta(hours=1)),
        subject=client_ip(request),
        fail_open=False,
    )


def rate_limit_activity(user: Annotated[User, Depends(require_authenticated_user)], db: DbDep) -> None:
    s = get_settings()
    RateLimiter(db).enforce(
        RateRule("activity", s.RATE_LIMIT_ACTIVITY_MAX, timedelta(minutes=s.RATE_LIMIT_ACTIVITY_WINDOW_MINUTES)),
        subject=str(user.id),
        fail_open=True,  # employee activity ingestion must never be lost to a limiter DB error
    )


def rate_limit_ss_admin(user: Annotated[User, Depends(require_authenticated_user)], db: DbDep) -> None:
    s = get_settings()
    RateLimiter(db).enforce(
        RateRule("ss_admin", s.RATE_LIMIT_SCREENSHARE_ADMIN_MAX,
                 timedelta(minutes=s.RATE_LIMIT_SCREENSHARE_ADMIN_WINDOW_MINUTES)),
        subject=str(user.id),
        fail_open=False,
    )


def rate_limit_ss_employee(user: Annotated[User, Depends(require_authenticated_user)], db: DbDep) -> None:
    s = get_settings()
    RateLimiter(db).enforce(
        RateRule("ss_employee", s.RATE_LIMIT_SCREENSHARE_EMPLOYEE_MAX,
                 timedelta(minutes=s.RATE_LIMIT_SCREENSHARE_EMPLOYEE_WINDOW_MINUTES)),
        subject=str(user.id),
        fail_open=False,
    )
