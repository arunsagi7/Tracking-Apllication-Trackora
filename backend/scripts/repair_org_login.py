"""Repair an organization whose admin cannot sign in after it was created as PENDING (bug fixed 23 Nov 2026).

    python scripts/repair_org_login.py --org-slug arun
    python scripts/repair_org_login.py --org-slug arun --reset-password arun2@agi.com

* Activates the organization if it is still PENDING (a SUSPENDED one is left alone).
* Enables every disabled user and inactive employee of that organization.
* --reset-password sets a new password for that user (typed at a hidden prompt, never printed) and signs out
  their old sessions.
"""

import argparse
import getpass
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import select  # noqa: E402

from app.core.password_policy import check_password  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.database.session import SessionLocal  # noqa: E402
from app.models.employee import Employee  # noqa: E402
from app.models.enums import EmploymentStatus  # noqa: E402
from app.models.organization import Organization  # noqa: E402
from app.models.user import User  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--org-slug", required=True)
    parser.add_argument("--reset-password", metavar="EMAIL", help="also set a new password for this user")
    args = parser.parse_args()
    slug = args.org_slug.strip().lower()

    with SessionLocal() as db:
        org = db.scalar(select(Organization).where(Organization.slug == slug))
        if org is None:
            print(f"No organization with slug '{slug}'.")
            return 1
        print(f"Organization '{org.name}' ({slug}): status={org.status}, active={org.is_active}")

        if org.status == "SUSPENDED":
            print("It is SUSPENDED: activate it from Platform > Organizations first. Nothing changed.")
            return 1
        if org.status == "PENDING" or not org.is_active:
            org.status, org.is_active = "ACTIVE", True
            print("  -> organization activated")

        for user in db.scalars(select(User).where(User.organization_id == org.id)):
            if not user.is_active:
                user.is_active = True
                print(f"  -> user {user.email} enabled")
        for emp in db.scalars(select(Employee).where(
                Employee.organization_id == org.id, Employee.employment_status == EmploymentStatus.INACTIVE)):
            emp.employment_status = EmploymentStatus.ACTIVE
            print(f"  -> employee {emp.first_name} {emp.last_name} set to ACTIVE")

        if args.reset_password:
            email = args.reset_password.strip().lower()
            user = db.scalar(select(User).where(User.organization_id == org.id, User.email == email))
            if user is None:
                print(f"No user {email} in this organization. Nothing saved.")
                db.rollback()
                return 1
            password = getpass.getpass(f"New password for {email} (typing is hidden): ")
            if password != getpass.getpass("Repeat the password: "):
                print("Passwords do not match. Nothing saved.")
                db.rollback()
                return 1
            try:
                check_password(password, email)
            except Exception as exc:  # noqa: BLE001 - show the rule, never the password
                print(f"Password rejected: {exc}. Nothing saved.")
                db.rollback()
                return 1
            user.password_hash = hash_password(password)
            user.token_version += 1
            print(f"  -> new password set for {email}")

        db.commit()
        print("Done. Sign in with this organization slug now.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
