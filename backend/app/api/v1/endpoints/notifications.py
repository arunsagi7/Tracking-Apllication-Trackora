import uuid
from typing import Annotated

from fastapi import APIRouter, Query, Response, status

from app.api.deps import CurrentUserDep, NotificationServiceDep
from app.schemas.notification import NotificationResponse, UnreadCount

router = APIRouter()


@router.get("/", response_model=list[NotificationResponse], summary="My notifications (latest 40)")
def list_notifications(
    _: CurrentUserDep,
    service: NotificationServiceDep,
    unread_only: Annotated[bool, Query()] = False,
):
    return service.list(unread_only=unread_only)


@router.get("/unread-count", response_model=UnreadCount, summary="My unread notification count")
def unread_count(_: CurrentUserDep, service: NotificationServiceDep):
    return service.unread_count()


@router.post("/read-all", status_code=status.HTTP_204_NO_CONTENT, summary="Mark all my notifications read")
def mark_all_read(_: CurrentUserDep, service: NotificationServiceDep):
    service.mark_all_read()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{notification_id}/read", status_code=status.HTTP_204_NO_CONTENT, summary="Mark one notification read")
def mark_read(notification_id: uuid.UUID, _: CurrentUserDep, service: NotificationServiceDep):
    service.mark_read(notification_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
