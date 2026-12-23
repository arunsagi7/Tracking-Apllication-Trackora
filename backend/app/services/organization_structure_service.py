import uuid

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.exceptions import ConflictError, NotFoundError
from app.models.organization_structure_option import OrganizationStructureOption
from app.schemas.organization_structure import OrganizationStructureOptionCreate, OrganizationStructureOptionUpdate


class OrganizationStructureService:
    def __init__(self, db: Session, organization_id: uuid.UUID) -> None:
        self.db = db
        self.organization_id = organization_id

    def list(self, category: str) -> list[OrganizationStructureOption]:
        return list(self.db.scalars(select(OrganizationStructureOption).where(
            OrganizationStructureOption.organization_id == self.organization_id,
            OrganizationStructureOption.category == category,
        ).order_by(func.lower(OrganizationStructureOption.name), OrganizationStructureOption.id)).all())

    def create(self, category: str, data: OrganizationStructureOptionCreate) -> OrganizationStructureOption:
        duplicate = self.db.scalar(select(OrganizationStructureOption.id).where(
            OrganizationStructureOption.organization_id == self.organization_id,
            OrganizationStructureOption.category == category,
            func.lower(OrganizationStructureOption.name) == data.name.lower(),
        ))
        if duplicate:
            raise ConflictError(f"A {category.lower().replace('_', ' ')} named '{data.name}' already exists")
        option = OrganizationStructureOption(organization_id=self.organization_id, category=category, **data.model_dump())
        self.db.add(option)
        try:
            self.db.commit()
        except IntegrityError as exc:
            self.db.rollback()
            raise ConflictError(f"A {category.lower().replace('_', ' ')} named '{data.name}' already exists") from exc
        self.db.refresh(option)
        return option

    def update(self, category: str, option_id: uuid.UUID, data: OrganizationStructureOptionUpdate) -> OrganizationStructureOption:
        option = self._get(category, option_id)
        changes = data.model_dump(exclude_unset=True)
        if "name" in changes and changes["name"] is not None:
            duplicate = self.db.scalar(select(OrganizationStructureOption.id).where(
                OrganizationStructureOption.organization_id == self.organization_id,
                OrganizationStructureOption.category == category,
                func.lower(OrganizationStructureOption.name) == changes["name"].lower(),
                OrganizationStructureOption.id != option_id,
            ))
            if duplicate:
                raise ConflictError(f"A {category.lower().replace('_', ' ')} named '{changes['name']}' already exists")
        for field, value in changes.items():
            setattr(option, field, value)
        try:
            self.db.commit()
        except IntegrityError as exc:
            self.db.rollback()
            raise ConflictError("That organization structure value already exists") from exc
        self.db.refresh(option)
        return option

    def delete(self, category: str, option_id: uuid.UUID) -> None:
        option = self._get(category, option_id)
        self.db.delete(option)
        self.db.commit()

    def _get(self, category: str, option_id: uuid.UUID) -> OrganizationStructureOption:
        option = self.db.scalar(select(OrganizationStructureOption).where(
            OrganizationStructureOption.organization_id == self.organization_id,
            OrganizationStructureOption.category == category,
            OrganizationStructureOption.id == option_id,
        ))
        if option is None:
            raise NotFoundError("Organization structure value not found")
        return option
