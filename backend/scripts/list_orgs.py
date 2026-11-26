"""List every organization with its status and user/employee counts.

Usage (from backend/):  python scripts/list_orgs.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import func, select  # noqa: E402

from app.database.session import SessionLocal  # noqa: E402
from app.models.employee import Employee  # noqa: E402
from app.models.organization import Organization  # noqa: E402
from app.models.user import User  # noqa: E402


def main() -> None:
    with SessionLocal() as db:
        users = dict(db.execute(select(User.organization_id, func.count()).group_by(User.organization_id)).all())
        emps = dict(db.execute(select(Employee.organization_id, func.count()).group_by(Employee.organization_id)).all())
        orgs = db.scalars(select(Organization).order_by(Organization.created_at)).all()
        print(f"{'Name':<28}{'Slug':<22}{'Status':<12}{'Users':>6}{'Employees':>11}")
        print("-" * 79)
        for o in orgs:
            print(f"{o.name[:27]:<28}{o.slug[:21]:<22}{str(o.status):<12}{users.get(o.id, 0):>6}{emps.get(o.id, 0):>11}")
        print("-" * 79)
        print(f"Total organizations: {len(orgs)} (this includes the super admin's own platform org)")


if __name__ == "__main__":
    main()
