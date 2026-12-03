from sqlalchemy.orm import Session

from app.models.presence import Presence
from app.models.user import User
from app.repositories.presence_repository import PresenceRepository
from app.schemas.presence import PresenceResponse, PresenceUpdate


def _name(first: str | None, last: str | None, email: str) -> str:
    full = f"{first or ''} {last or ''}".strip()
    return full or email


class PresenceService:
    """Live office presence (Cosmos port). Organization is always the signed-in user's."""

    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.organization_id = user.organization_id
        self.repo = PresenceRepository(db)

    def _to_response(self, row) -> PresenceResponse:
        pres, first, last, email, role = row
        return PresenceResponse(
            user_id=pres.user_id, user_name=_name(first, last, email), user_email=email, user_role=role,
            status=pres.status, current_desk=pres.current_desk, x=pres.x, y=pres.y,
            is_camera_on=pres.is_camera_on, is_muted=pres.is_muted, updated_at=pres.updated_at,
        )

    def _ensure_own(self) -> Presence:
        pres = self.repo.get_for_user(self.organization_id, self.user.id)
        if pres is None:
            pres = self.repo.add(Presence(organization_id=self.organization_id, user_id=self.user.id))
        return pres

    def list(self) -> list[PresenceResponse]:
        # Make sure the caller has a presence row, so they appear on the map immediately.
        self._ensure_own()
        return [self._to_response(r) for r in self.repo.list_with_user(self.organization_id)]

    def update(self, data: PresenceUpdate) -> PresenceResponse:
        pres = self._ensure_own()
        if data.status is not None:
            pres.status = data.status
        if data.x is not None:
            pres.x = data.x
        if data.y is not None:
            pres.y = data.y
        if data.desk is not None:
            pres.current_desk = data.desk
        if data.is_camera_on is not None:
            pres.is_camera_on = data.is_camera_on
        if data.is_muted is not None:
            pres.is_muted = data.is_muted
        self.db.flush()
        row = self.repo.row_for_user(self.organization_id, self.user.id)
        return self._to_response(row)
