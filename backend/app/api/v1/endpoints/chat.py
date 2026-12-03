import uuid

from fastapi import APIRouter, status

from app.api.deps import ChatServiceDep, CurrentUserDep
from app.schemas.chat import ContactResponse, MessageCreate, MessageResponse

router = APIRouter()


@router.get("/contacts", response_model=list[ContactResponse], summary="Teammates you can direct-message")
def contacts(_: CurrentUserDep, chat: ChatServiceDep):
    return chat.contacts()


@router.get("/direct/{user_id}", response_model=list[MessageResponse], summary="Direct-message history with one teammate")
def direct_messages(user_id: uuid.UUID, _: CurrentUserDep, chat: ChatServiceDep):
    return chat.list_direct_messages(user_id)


@router.post("/direct/{user_id}", response_model=MessageResponse, status_code=status.HTTP_201_CREATED,
             summary="Send a direct message to a teammate")
def send_direct(user_id: uuid.UUID, data: MessageCreate, _: CurrentUserDep, chat: ChatServiceDep):
    return chat.send_direct_message(user_id, data.text)
