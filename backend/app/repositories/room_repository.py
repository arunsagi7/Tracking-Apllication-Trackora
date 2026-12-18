from collections.abc import Sequence
import uuid

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.models.room import Room, RoomAllowedMember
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

    def list(
        self,
        organization_id: uuid.UUID,
        offset: int = 0,
        limit: int = 100,
        *,
        visible_for_user_id: uuid.UUID | None = None,
        internal_descriptions: Sequence[str] = (),
    ) -> tuple[list[Room], int]:
        stmt = select(Room).where(Room.organization_id == organization_id)
        if visible_for_user_id is not None:
            allocated_exists = (
                select(RoomAllowedMember.id)
                .where(
                    RoomAllowedMember.organization_id == organization_id,
                    RoomAllowedMember.room_id == Room.id,
                    RoomAllowedMember.user_id == visible_for_user_id,
                )
                .exists()
            )
            stmt = stmt.where(
                or_(
                    Room.description.in_(internal_descriptions),
                    Room.created_by_user_id == visible_for_user_id,
                    allocated_exists,
                )
            )
        stmt = stmt.order_by(Room.created_at.desc())
        total = count_rows(self.db, stmt)
        rows = self.db.execute(stmt.offset(offset).limit(limit)).scalars().all()
        return list(rows), total

    def delete(self, room: Room) -> None:
        self.db.delete(room)
