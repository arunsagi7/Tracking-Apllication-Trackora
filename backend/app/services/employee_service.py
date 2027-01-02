import uuid
import base64
import binascii
from collections.abc import Sequence
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core import clock
from app.core.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.core.security import hash_password
from app.models.department import Department
from app.models.employee import Employee
from app.models.employee_document import EmployeeDocument
from app.models.enums import EmploymentStatus, UserRole
from app.models.user import User
from app.repositories.department_repository import DepartmentRepository
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.user_repository import UserRepository
from app.schemas.employee import (
    EmployeeBulkRequest,
    EmployeeBulkResponse,
    EmployeeBulkRowResult,
    EmployeeCreate,
    EmployeeUpdate,
    EmployeeAdminProfileResponse,
    EmployeeDocumentResponse,
    EmployeeProfileData,
)
from app.integrations import storage


class EmployeeService:
    """Business rules for employees. Every operation is scoped to one organization."""

    def __init__(self, db: Session, organization_id: uuid.UUID) -> None:
        self.db = db
        self.organization_id = organization_id
        self.employees = EmployeeRepository(db)
        self.departments = DepartmentRepository(db)
        self.users = UserRepository(db)

    # -- helpers -----------------------------------------------------------------
    def _ensure_department(self, department_id: uuid.UUID | None) -> None:
        if department_id is not None and self.departments.get(self.organization_id, department_id) is None:
            raise BusinessRuleError("department_id does not exist in this organization")

    def _ensure_code_free(self, employee_code: str) -> None:
        if self.employees.get_by_code(self.organization_id, employee_code):
            raise ConflictError(f"Employee code '{employee_code}' already exists in this organization")

    def _ensure_reports_to(
        self,
        reports_to_user_id: uuid.UUID | None,
        target_role: UserRole,
        target_user_id: uuid.UUID | None = None,
    ) -> None:
        if reports_to_user_id is None:
            return
        if target_user_id is not None and reports_to_user_id == target_user_id:
            raise BusinessRuleError("An employee cannot report to themselves")
        reporter = self.users.get_in_org(self.organization_id, reports_to_user_id)
        if reporter is None:
            raise BusinessRuleError("reports_to_user_id does not exist in this organization")
        if reporter.role not in (UserRole.ADMIN, UserRole.MANAGER, UserRole.TEAM_LEAD, UserRole.SUPER_ADMIN, UserRole.ACCOUNTANT):
            raise BusinessRuleError("Reporting lead must be an ADMIN, MANAGER, TEAM_LEAD or ACCOUNTANT")
        if target_role in (UserRole.MANAGER, UserRole.TEAM_LEAD) and reporter.role in (UserRole.MANAGER, UserRole.TEAM_LEAD):
            raise BusinessRuleError("Managers and team leads must report to an ADMIN")

    def _ensure_team_lead_order(
        self,
        department_id: uuid.UUID | None,
        role: UserRole,
        team_lead_order: int | None,
        exclude_employee_id: uuid.UUID | None = None,
    ) -> None:
        if role is not UserRole.TEAM_LEAD:
            if team_lead_order is not None:
                raise BusinessRuleError("Only team leads can have a team lead order")
            return
        if department_id is None:
            raise BusinessRuleError("A department is required for a team lead")
        if team_lead_order not in (1, 2, 3):
            raise BusinessRuleError("Select TL-1, TL-2, or TL-3 for this department")
        query = self.db.query(Employee.id).filter(
            Employee.organization_id == self.organization_id,
            Employee.department_id == department_id,
            Employee.team_lead_order == team_lead_order,
        )
        if exclude_employee_id is not None:
            query = query.filter(Employee.id != exclude_employee_id)
        if query.first() is not None:
            raise ConflictError(f"TL-{team_lead_order} is already assigned in this department")

    def _create_in_session(self, data: EmployeeCreate) -> Employee:
        self._ensure_department(data.department_id)
        self._ensure_code_free(data.employee_code)
        self._ensure_reports_to(data.reports_to_user_id, data.role)
        self._ensure_team_lead_order(data.department_id, data.role, data.team_lead_order)
        if self.users.get_by_email(self.organization_id, data.email):
            raise ConflictError(f"A user with email '{data.email}' already exists in this organization")

        user = User(
            organization_id=self.organization_id,
            email=data.email,
            password_hash=hash_password(data.password.get_secret_value()) if data.password else None,
            role=data.role,
            # Created by an administrator, who vouches for the address (as on the Admins page).
            email_verified_at=clock.utcnow(),
        )
        profile_data = self._profile_data(data.profile_data, data.date_of_joining)
        fields = data.model_dump(exclude={"email", "role", "password", "profile_data", "aadhar_document", "pan_document"})
        self.users.add(user)
        return self.employees.add(
            Employee(organization_id=self.organization_id, user_id=user.id, profile_data=profile_data, **fields)
        )

    @staticmethod
    def _profile_data(profile: EmployeeProfileData, joining_date) -> dict[str, object]:
        data = profile.model_dump(mode="json")
        days = profile.probation_period_days
        data["probation_end_date"] = (
            (joining_date + timedelta(days=days)).isoformat()
            if joining_date is not None and days is not None else None
        )
        return data

    def _upload_document(self, employee: Employee, document_type: str, upload) -> tuple[str, str | None]:
        try:
            content = base64.b64decode(upload.content_base64, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise BusinessRuleError("The uploaded document could not be decoded.") from exc
        if not content or len(content) > 5 * 1024 * 1024:
            raise BusinessRuleError("Employee documents must be smaller than 5 MB.")
        key = f"employee-documents/{self.organization_id}/{employee.id}/{document_type}/{uuid.uuid4()}"
        storage.put(key, content)
        document = EmployeeDocument(
            organization_id=self.organization_id, employee_id=employee.id,
            document_type=document_type, filename=upload.filename,
            content_type=upload.content_type, size_bytes=len(content), object_key=key,
        )
        self.db.add(document)
        return key, None

    @staticmethod
    def _delete_storage_keys(keys: Sequence[str]) -> None:
        for key in keys:
            try:
                storage.delete(key)
            except Exception:  # object cleanup is best-effort after the database outcome is known
                pass

    def admin_profile(self, employee_id: uuid.UUID) -> EmployeeAdminProfileResponse:
        employee = self.get(employee_id)
        documents = self.db.scalars(select(EmployeeDocument).where(
            EmployeeDocument.organization_id == self.organization_id,
            EmployeeDocument.employee_id == employee.id,
        )).all()
        return EmployeeAdminProfileResponse(
            employee_id=employee.id,
            profile_data=EmployeeProfileData.model_validate(employee.profile_data or {}),
            documents=[EmployeeDocumentResponse.model_validate(document) for document in documents],
        )

    def upload_document(self, employee_id: uuid.UUID, document_type: str, upload) -> EmployeeDocumentResponse:
        employee = self.get(employee_id)
        new_key, old_key = self._upload_document(employee, document_type, upload)
        try:
            self.db.commit()
        except Exception:
            self.db.rollback()
            self._delete_storage_keys([new_key])
            raise
        if old_key:
            self._delete_storage_keys([old_key])
        document = self.db.scalar(select(EmployeeDocument).where(
            EmployeeDocument.organization_id == self.organization_id,
            EmployeeDocument.employee_id == employee.id,
            EmployeeDocument.document_type == document_type,
        ))
        return EmployeeDocumentResponse.model_validate(document)

    def download_document(self, employee_id: uuid.UUID, document_id: uuid.UUID) -> tuple[EmployeeDocument, bytes]:
        self.get(employee_id)
        document = self.db.scalar(select(EmployeeDocument).where(
            EmployeeDocument.id == document_id,
            EmployeeDocument.organization_id == self.organization_id,
            EmployeeDocument.employee_id == employee_id,
        ))
        if document is None:
            raise NotFoundError("Employee document not found")
        return document, storage.get(document.object_key)

    # -- operations --------------------------------------------------------------
    def create(self, data: EmployeeCreate) -> Employee:
        uploaded_keys: list[str] = []
        try:
            employee = self._create_in_session(data)
            for document_type, upload in (("AADHAR", data.aadhar_document), ("PAN", data.pan_document)):
                if upload is not None:
                    new_key, _ = self._upload_document(employee, document_type, upload)
                    uploaded_keys.append(new_key)
            self.db.commit()
        except IntegrityError as exc:  # lost a race against another request
            self.db.rollback()
            self._delete_storage_keys(uploaded_keys)
            raise ConflictError("Employee code or email already exists in this organization") from exc
        except Exception:
            self.db.rollback()
            self._delete_storage_keys(uploaded_keys)
            raise
        return self.get(employee.id)

    def bulk_create(self, data: EmployeeBulkRequest) -> EmployeeBulkResponse:
        results: list[EmployeeBulkRowResult] = []
        created_count = 0
        failed_count = 0

        for idx, item in enumerate(data.employees):
            try:
                with self.db.begin_nested():
                    dept_id = item.department_id
                    if dept_id is None and item.department_name and item.department_name.strip():
                        clean_dept = item.department_name.strip()
                        existing_dept = self.departments.get_by_name(self.organization_id, clean_dept)
                        if existing_dept is not None:
                            dept_id = existing_dept.id
                        elif data.create_missing_departments:
                            new_dept = self.departments.add(
                                Department(organization_id=self.organization_id, name=clean_dept, description=None)
                            )
                            dept_id = new_dept.id
                        else:
                            raise BusinessRuleError(f"Department '{clean_dept}' does not exist")

                    create_payload = EmployeeCreate(
                        email=item.email,
                        employee_code=item.employee_code,
                        first_name=item.first_name,
                        last_name=item.last_name,
                        department_id=dept_id,
                        reports_to_user_id=item.reports_to_user_id,
                        team_lead_order=item.team_lead_order,
                        designation=item.designation,
                        phone=item.phone,
                        date_of_joining=item.date_of_joining,
                        employment_status=item.employment_status,
                        role=item.role,
                        password=item.password,
                    )
                    emp = self._create_in_session(create_payload)
                created_count += 1
                results.append(
                    EmployeeBulkRowResult(
                        index=idx,
                        employee_code=item.employee_code,
                        email=item.email,
                        status="created",
                        employee_id=emp.id,
                    )
                )
            except (ConflictError, BusinessRuleError) as exc:
                failed_count += 1
                results.append(
                    EmployeeBulkRowResult(
                        index=idx,
                        employee_code=item.employee_code,
                        email=item.email,
                        status="failed",
                        error=str(exc),
                    )
                )
            except IntegrityError:
                failed_count += 1
                results.append(
                    EmployeeBulkRowResult(
                        index=idx,
                        employee_code=item.employee_code,
                        email=item.email,
                        status="failed",
                        error="Employee code or email already exists in this organization",
                    )
                )

        if created_count > 0:
            self.db.commit()
        return EmployeeBulkResponse(
            created_count=created_count,
            failed_count=failed_count,
            results=results,
        )

    def get(self, employee_id: uuid.UUID) -> Employee:
        employee = self.employees.get(self.organization_id, employee_id)
        if employee is None:
            raise NotFoundError("Employee not found")
        return employee

    def list(
        self,
        offset: int,
        limit: int,
        department_id: uuid.UUID | None = None,
        employment_status: EmploymentStatus | None = None,
        search: str | None = None,
        reports_to_user_id: uuid.UUID | None = None,
    ) -> tuple[Sequence[Employee], int]:
        return self.employees.list(
            self.organization_id, offset, limit, department_id, employment_status, search, reports_to_user_id
        )

    def update(self, employee_id: uuid.UUID, data: EmployeeUpdate) -> Employee:
        employee = self.get(employee_id)
        changes = data.model_dump(exclude_unset=True)
        uploads = {key: changes.pop(key, None) for key in ("aadhar_document", "pan_document")}
        profile = changes.pop("profile_data", None)
        if profile is not None:
            changes["profile_data"] = self._profile_data(
                EmployeeProfileData.model_validate(profile),
                changes.get("date_of_joining", employee.date_of_joining),
            )
        new_role = changes.pop("role", None)
        effective_role = new_role if new_role is not None else employee.user.role

        if "department_id" in changes:
            self._ensure_department(changes["department_id"])

        new_code = changes.get("employee_code")
        if new_code and new_code != employee.employee_code:
            self._ensure_code_free(new_code)

        if "reports_to_user_id" in changes or new_role is not None:
            effective_reporter = (
                changes["reports_to_user_id"]
                if "reports_to_user_id" in changes
                else employee.reports_to_user_id
            )
            self._ensure_reports_to(effective_reporter, effective_role, employee.user_id)

        effective_department = changes.get("department_id", employee.department_id)
        effective_team_lead_order = changes.get("team_lead_order", employee.team_lead_order)
        if new_role is not None and new_role is not UserRole.TEAM_LEAD:
            effective_team_lead_order = None
            changes["team_lead_order"] = None
        self._ensure_team_lead_order(
            effective_department, effective_role, effective_team_lead_order, employee.id
        )

        if new_role is not None:
            employee.user.role = new_role

        for field, value in changes.items():
            setattr(employee, field, value)
        new_keys: list[str] = []
        old_keys: list[str] = []
        try:
            for document_type, upload in (("AADHAR", uploads["aadhar_document"]), ("PAN", uploads["pan_document"])):
                if upload is not None:
                    new_key, old_key = self._upload_document(employee, document_type, upload)
                    new_keys.append(new_key)
                    if old_key:
                        old_keys.append(old_key)
            self.db.commit()
        except IntegrityError as exc:
            self.db.rollback()
            self._delete_storage_keys(new_keys)
            raise ConflictError("Employee code or TL order is already in use in this organization/department") from exc
        except Exception:
            self.db.rollback()
            self._delete_storage_keys(new_keys)
            raise
        self._delete_storage_keys(old_keys)
        self.db.expire(employee)  # reload relationships (department / reporter may have changed)
        return self.get(employee_id)

    def delete(self, employee_id: uuid.UUID) -> None:
        """Deletes the employee profile and the login identity that was created with it."""
        employee = self.get(employee_id)
        user = employee.user
        document_keys = list(self.db.scalars(select(EmployeeDocument.object_key).where(
            EmployeeDocument.organization_id == self.organization_id,
            EmployeeDocument.employee_id == employee.id,
        )).all())
        try:
            self.employees.clear_reports_to(self.organization_id, user.id)
            self.employees.delete(employee)
            if user.role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT, UserRole.MANAGER, UserRole.TEAM_LEAD):
                self.users.delete(user)
            self.db.commit()
            self._delete_storage_keys(document_keys)
        except IntegrityError:
            # Attendance history references the employee: keep the records, deactivate instead.
            self.db.rollback()
            raise ConflictError(
                "This employee has attendance records and cannot be deleted. "
                "Set the employee to Inactive instead."
            ) from None
