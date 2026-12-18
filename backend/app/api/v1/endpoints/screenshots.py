import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status

from app.api.deps import AdminDep, CurrentUserDep, DbDep, PaginationDep
from app.schemas.common import Page
from app.schemas.screenshot import ScreenshotResponse, ScreenshotSettings, ScreenshotStatus, ScreenshotUpload
from app.services.screenshot_service import ScreenshotService

router = APIRouter()


def get_service(db: DbDep, user: CurrentUserDep) -> ScreenshotService:
    return ScreenshotService(db, user)


ServiceDep = Annotated[ScreenshotService, Depends(get_service)]


@router.get("/settings", response_model=ScreenshotSettings, summary="Whether screenshots are on, how often, how long kept")
def screenshot_settings(service: ServiceDep):
    return service.settings()


@router.get("/my-status", response_model=ScreenshotStatus, summary="Desktop app: may a screenshot be taken now?")
def my_status(service: ServiceDep):
    return service.status()


@router.post("/", status_code=status.HTTP_204_NO_CONTENT, summary="Desktop app: upload one screenshot (JPEG)")
def upload_screenshot(data: ScreenshotUpload, service: ServiceDep) -> Response:
    """Refused unless screenshots are on, the employee accepted a policy that covers them, is clocked in and is not on
    a break. The time is the server's."""
    service.upload(data.jpeg_base64)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/", response_model=Page[ScreenshotResponse], summary="Screenshots of the organization (ADMIN)")
def list_screenshots(
    _: AdminDep, service: ServiceDep, pagination: PaginationDep,
    day: Annotated[date | None, Query(description="Day in the organization's time zone")] = None,
    employee_id: Annotated[uuid.UUID | None, Query()] = None,
):
    items, total = service.list(day, employee_id, pagination.offset, pagination.page_size)
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.get("/{screenshot_id}/image", summary="Open one screenshot (ADMIN; every opening is logged)")
def screenshot_image(screenshot_id: uuid.UUID, _: AdminDep, service: ServiceDep) -> Response:
    return Response(content=service.image(screenshot_id), media_type="image/jpeg")


@router.delete("/{screenshot_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete one screenshot (ADMIN)")
def delete_screenshot(screenshot_id: uuid.UUID, _: AdminDep, service: ServiceDep) -> Response:
    service.delete(screenshot_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
