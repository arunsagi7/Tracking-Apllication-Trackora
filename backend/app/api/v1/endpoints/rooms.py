import uuid

from fastapi import APIRouter, Response, status

from app.api.deps import ChatServiceDep, CurrentUserDep, DbDep, PaginationDep, RoomServiceDep
from app.schemas.common import Page
from app.schemas.chat import MessageCreate, MessageResponse
from app.schemas.room import (
    GuestAccessRequestInput,
    GuestAccessRespondInput,
    GuestAccessRespondResponse,
    GuestAccessStatusResponse,
    GuestInviteCreateInput,
    GuestInviteCreateResponse,
    GuestInviteJoinInput,
    GuestInviteJoinResponse,
    GuestInviteValidateResponse,
    GuestRoomAccessRequestResponse,
    ModerateInput,
    RoomCreate,
    RoomJoinRequestResponse,
    RoomJoinRespondInput,
    RoomJoinStatusResponse,
    RoomKnockCreateInput,
    RoomKnockRespondInput,
    RoomKnockResponse,
    RoomLockState,
    RoomLocksSnapshot,
    RoomLockToggleInput,
    RoomResponse,
    RoomTokenResponse,
    RoomUpdate,
)
from app.services.room_guest_service import RoomGuestService
from app.services.room_lock_service import RoomLockService

router = APIRouter()


@router.get("/locks", response_model=RoomLocksSnapshot,
            summary="Current room locks plus owner-only incoming knocks and caller's recent knocks")
def list_room_locks(user: CurrentUserDep, db: DbDep):
    return RoomLockService(db, user).get_snapshot()


@router.post("/locks/toggle", response_model=RoomLockState,
             summary="Lock or unlock a cabin/meeting room (Admin / Manager / Team Lead inside the room; only lock owner can unlock)")
def toggle_room_lock(data: RoomLockToggleInput, user: CurrentUserDep, db: DbDep):
    return RoomLockService(db, user).toggle_lock(data.room_name, data.is_locked)


@router.post("/knocks", response_model=RoomKnockResponse, status_code=status.HTTP_201_CREATED,
             summary="Knock on a locked cabin/meeting room")
def create_room_knock(data: RoomKnockCreateInput, user: CurrentUserDep, db: DbDep):
    return RoomLockService(db, user).create_knock(data.room_name)


@router.post("/knocks/{knock_id}/respond", response_model=RoomKnockResponse,
             summary="Approve or decline a knock request (strictly Admin / Manager / Team Lead lock owner only)")
def respond_room_knock(knock_id: uuid.UUID, data: RoomKnockRespondInput, user: CurrentUserDep, db: DbDep):
    return RoomLockService(db, user).respond_knock(knock_id, data.action)


@router.post("/guest-invite", response_model=GuestInviteCreateResponse,
             summary="Create a fixed-room guest invite link (Admin / Manager / Team Lead)")
def create_guest_invite(data: GuestInviteCreateInput, user: CurrentUserDep, db: DbDep):
    return RoomGuestService.create_invite(db, user, data.room_id)


@router.get("/guest-invite/validate", response_model=GuestInviteValidateResponse,
            summary="Validate a guest invite token before joining")
def validate_guest_invite(token: str, db: DbDep):
    return RoomGuestService.validate_invite(db, token)


@router.post("/guest-invite/join", response_model=GuestInviteJoinResponse,
             summary="Join the organization Virtual Office as a restricted GUEST in the invited room")
def join_guest_invite(data: GuestInviteJoinInput, db: DbDep):
    return RoomGuestService.join_via_invite(db, data.token, data.guest_name)


@router.get("/guest-access/status", response_model=GuestAccessStatusResponse,
            summary="Guest room restriction status and latest permission request")
def guest_access_status(user: CurrentUserDep, db: DbDep):
    return RoomGuestService.get_status(db, user)


@router.post("/guest-access/request", response_model=GuestRoomAccessRequestResponse,
             summary="Guest requests permission from Admin / Manager / Team Lead to enter another room")
def request_guest_access(data: GuestAccessRequestInput, user: CurrentUserDep, db: DbDep):
    return RoomGuestService.request_room_access(db, user, data.room_id, data.room_name)


@router.get("/guest-access/pending", response_model=list[GuestRoomAccessRequestResponse],
            summary="List pending guest room access requests (Admin / Manager / Team Lead only)")
def pending_guest_access(user: CurrentUserDep, db: DbDep):
    return RoomGuestService.list_pending(db, user)


@router.post("/guest-access/{request_id}/respond", response_model=GuestAccessRespondResponse,
             summary="Approve one room, approve all rooms, or reject a guest access request")
def respond_guest_access(request_id: uuid.UUID, data: GuestAccessRespondInput, user: CurrentUserDep, db: DbDep):
    return RoomGuestService.respond(db, user, request_id, data.action)


@router.get("/join-requests/incoming", response_model=list[RoomJoinRequestResponse],
            summary="Pending ask-to-join requests for restricted rooms created by the caller")
def incoming_room_join_requests(_: CurrentUserDep, service: RoomServiceDep):
    return service.list_incoming_join_requests()


@router.post("/join-requests/{request_id}/respond", response_model=RoomJoinRequestResponse,
             summary="Approve or decline an unassigned user's request to join a restricted meeting room")
def respond_room_join_request(
    request_id: uuid.UUID, data: RoomJoinRespondInput, _: CurrentUserDep, service: RoomServiceDep
):
    return service.respond_join_request(request_id, data.action)


@router.post("/", response_model=RoomResponse, status_code=status.HTTP_201_CREATED,
             summary="Create a meeting room (Admin / Manager / Team Lead only)")
def create_room(data: RoomCreate, _: CurrentUserDep, service: RoomServiceDep):
    return service.create(data)


@router.get("/", response_model=Page[RoomResponse],
            summary="List meeting rooms (Employees see only their created or allocated rooms)")
def list_rooms(_: CurrentUserDep, service: RoomServiceDep, pagination: PaginationDep):
    items, total = service.list(pagination.offset, pagination.page_size)
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.get("/{room_id}", response_model=RoomResponse, summary="Get a room")
def get_room(room_id: uuid.UUID, _: CurrentUserDep, service: RoomServiceDep):
    return service.get(room_id)


@router.patch("/{room_id}", response_model=RoomResponse, summary="Edit a room (ADMIN or the creator)")
def update_room(room_id: uuid.UUID, data: RoomUpdate, _: CurrentUserDep, service: RoomServiceDep):
    return service.update(room_id, data)


@router.delete("/{room_id}", status_code=status.HTTP_204_NO_CONTENT,
               summary="Delete a room (Admin any; Team Lead / Manager only their own)")
def delete_room(room_id: uuid.UUID, _: CurrentUserDep, service: RoomServiceDep) -> Response:
    service.delete(room_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{room_id}/token", response_model=RoomTokenResponse,
             summary="Short-lived LiveKit join token (publish + subscribe) for the room")
def room_token(room_id: uuid.UUID, _: CurrentUserDep, service: RoomServiceDep):
    return service.join_token(room_id)


@router.get("/{room_id}/join-requests/status", response_model=RoomJoinStatusResponse,
            summary="Check whether the caller can enter a meeting room directly or has an active join request")
def room_join_status(room_id: uuid.UUID, _: CurrentUserDep, service: RoomServiceDep):
    return service.join_status(room_id)


@router.post("/{room_id}/join-requests", response_model=RoomJoinRequestResponse, status_code=status.HTTP_201_CREATED,
             summary="Ask the room creator for permission to enter a restricted meeting room")
def request_room_join(room_id: uuid.UUID, _: CurrentUserDep, service: RoomServiceDep):
    return service.request_join(room_id)


@router.post("/{room_id}/end", summary="End the room / disconnect everyone (ADMIN/MANAGER or the creator)")
def end_room(room_id: uuid.UUID, _: CurrentUserDep, service: RoomServiceDep):
    service.end_room(room_id)
    return {"ended": True}


@router.get("/{room_id}/messages", response_model=list[MessageResponse], summary="In-room chat history")
def room_messages(room_id: uuid.UUID, _: CurrentUserDep, chat: ChatServiceDep):
    return chat.list_room_messages(room_id)


@router.post("/{room_id}/messages", response_model=MessageResponse, status_code=status.HTTP_201_CREATED,
             summary="Send an in-room chat message")
def send_room_message(room_id: uuid.UUID, data: MessageCreate, _: CurrentUserDep, chat: ChatServiceDep):
    return chat.send_room_message(room_id, data.text)


@router.post("/{room_id}/participants/{identity}/{action}",
             summary="Moderate a participant: action = mute | remove (ADMIN/MANAGER or the creator)")
def moderate_participant(room_id: uuid.UUID, identity: str, action: str, _: CurrentUserDep,
                         service: RoomServiceDep, data: ModerateInput | None = None):
    return service.moderate(room_id, identity, action, data.track_sid if data else None)
