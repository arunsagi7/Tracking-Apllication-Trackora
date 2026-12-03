import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.room import Room
from app.repositories.pagination import count_rows


class RoomRepository:
    """Every query is scoped to one organization (tenant isolation)."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def add(self, room: Room) -> Room:
        self.db.add(room)
        self.db.flush()
        return room

    def get(self, organization_id: uuid.UUID, room_id: uuid.UUID) -> Room | None:
        return self.db.scalar(
            select(Room).where(Room.organization_id == organization_id, Room.id == room_id)
        )

    def list(self, organization_id: uuid.UUID, offset: int = 0, limit: int = 100) -> tuple[list[Room], int]:
        stmt = select(Room).where(Room.organization_id == organization_id).order_by(Room.created_at.desc())
        total = count_rows(self.db, stmt)
        rows = self.db.execute(stmt.offset(offset).limit(limit)).scalars().all()
        return list(rows), total

    def delete(self, room: Room) -> None:
        self.db.delete(room)
