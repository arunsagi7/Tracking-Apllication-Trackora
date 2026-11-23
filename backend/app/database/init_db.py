"""Startup database validation.

Schema changes are owned by Alembic migrations; this module never creates tables.
"""

import logging

from app.core.config import get_settings
from app.core.logging import mask_database_url
from app.database.session import check_database_connection

logger = logging.getLogger(__name__)


def init_db() -> bool:
    """Validate connectivity at startup.

    In production an unreachable database is fatal; elsewhere the API still starts
    so /api/v1/health can report the problem with a 503.
    """
    settings = get_settings()
    target = mask_database_url(settings.DATABASE_URL.get_secret_value())
    if check_database_connection():
        logger.info("Database connection verified", extra={"database": target})
        return True
    logger.error("Database connection failed", extra={"database": target})
    if settings.is_production:
        raise RuntimeError("Database is unreachable; refusing to start in production")
    return False
