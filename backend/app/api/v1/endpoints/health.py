import logging

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.database.session import get_db
from app.schemas.health import HealthResponse

logger = logging.getLogger(__name__)
router = APIRouter()


@router.get(
    "/health",
    response_model=HealthResponse,
    response_model_exclude_none=True,
    summary="Application and database health check",
    responses={503: {"model": HealthResponse, "description": "Database unavailable"}},
)
def health_check(response: Response, db: Session = Depends(get_db)) -> HealthResponse:
    settings = get_settings()
    try:
        db.execute(text("SELECT 1"))
    except SQLAlchemyError:
        logger.error("Health check: database unavailable")
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return HealthResponse(
            status="unhealthy",
            application=settings.APP_NAME,
            version=settings.APP_VERSION,
            detail="Database unavailable",
        )
    return HealthResponse(status="healthy", application=settings.APP_NAME, version=settings.APP_VERSION)
