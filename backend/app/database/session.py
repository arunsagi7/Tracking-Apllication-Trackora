"""Engine, pooled session factory and FastAPI dependency."""

import logging
from collections.abc import Iterator

from sqlalchemy import create_engine, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()

# Engine creation is lazy: no connection is opened until first use.
engine = create_engine(
    settings.DATABASE_URL.get_secret_value(),
    # Pin every connection's session time zone to UTC. Timestamps are written UTC-aware
    # (datetime.now(UTC)) into timestamptz columns; without this, reads come back converted to
    # the server's local zone and serialize with a local offset. UTC in the API/DB layer is the
    # single source of truth; the UI formats local time for display.
    # Avoid psycopg's long default connection wait when the local Docker database is
    # stopped or unreachable. A short timeout also keeps development startup responsive.
    connect_args={"options": "-c timezone=utc", "connect_timeout": 5},
    pool_size=settings.DB_POOL_SIZE,
    max_overflow=settings.DB_MAX_OVERFLOW,
    pool_timeout=settings.DB_POOL_TIMEOUT,
    pool_recycle=settings.DB_POOL_RECYCLE,
    pool_pre_ping=True,
)

SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db() -> Iterator[Session]:
    """FastAPI dependency: one session per request, always closed afterwards."""
    db = SessionLocal()
    try:
        yield db
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def check_database_connection() -> bool:
    """Return True if PostgreSQL answers a trivial query."""
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
        return True
    except SQLAlchemyError:
        return False


def dispose_engine() -> None:
    engine.dispose()
