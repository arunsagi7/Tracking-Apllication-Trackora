import uuid

from fastapi import APIRouter, Response, status

from app.api.deps import ChatServiceDep, CurrentUserDep, PaginationDep, RoomServiceDep
from app.schemas.common import Page
from app.schemas.chat import MessageCreate, MessageResponse
from app.schemas.room import ModerateInput, RoomCreate, RoomResponse, RoomTokenResponse, RoomUpdate

router = APIRouter()


@router.post("/", response_model=RoomResponse, status_code=status.HTTP_201_CREATED,
             summary="Create a room (permanent rooms require ADMIN/MANAGER; anyone may create a temporary room)")
def create_room(data: RoomCreate, _: CurrentUserDep, service: RoomServiceDep):
    return service.create(data)


@router.get("/", response_model=Page[RoomResponse], summary="List the organization's rooms")
def list_rooms(_: CurrentUserDep, service: RoomServiceDep, pagination: PaginationDep):
    items, total = service.list(pagination.offset, pagination.page_size)
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.get("/{room_id}", response_model=RoomResponse, summary="Get a room")
def get_room(room_id: uuid.UUID, _: CurrentUserDep, service: RoomServiceDep):
    return service.get(room_id)


@router.patch("/{room_id}", response_model=RoomResponse, summary="Edit a room (ADMIN/MANAGER, or the creator)")
def update_room(room_id: uuid.UUID, data: RoomUpdate, _: CurrentUserDep, service: RoomServiceDep):
    return service.update(room_id, data)


@router.delete("/{room_id}", status_code=status.HTTP_204_NO_CONTENT,
               summary="Delete a room (ADMIN/MANAGER any; an employee only their own temporary room)")
def delete_room(room_id: uuid.UUID, _: CurrentUserDep, service: RoomServiceDep) -> Response:
    service.delete(room_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{room_id}/token", response_model=RoomTokenResponse,
             summary="Short-lived LiveKit join token (publish + subscribe) for the room")
def room_token(room_id: uuid.UUID, _: CurrentUserDep, service: RoomServiceDep):
    return service.join_token(room_id)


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
