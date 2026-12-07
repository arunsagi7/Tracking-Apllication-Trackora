from fastapi import APIRouter

from app.api.deps import CurrentUserDep, PresenceServiceDep
from app.schemas.presence import PresenceResponse, PresenceUpdate, VisitRequest, VisitResult

router = APIRouter()


@router.get("/", response_model=list[PresenceResponse], summary="Everyone's live presence in the office")
def list_presence(_: CurrentUserDep, service: PresenceServiceDep):
    return service.list()


@router.post("/update", response_model=PresenceResponse, summary="Update your own presence (position, status, camera/mic)")
def update_presence(data: PresenceUpdate, _: CurrentUserDep, service: PresenceServiceDep):
    return service.update(data)


@router.post("/visit", response_model=VisitResult,
             summary="Tell colleagues you are walking over to them (in-app notification, rate-limited)")
def visit(data: VisitRequest, _: CurrentUserDep, service: PresenceServiceDep):
    return service.visit(data.user_ids)
