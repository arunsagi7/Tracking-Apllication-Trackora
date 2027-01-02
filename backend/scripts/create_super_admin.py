"""Create a platform SUPER_ADMIN (public registration can never create one).

    python scripts/create_super_admin.py --email you@example.com

The password is read from the TRACKORA_SUPERADMIN_PASSWORD environment variable if set,
otherwise typed at a hidden prompt. It is never printed or logged. The account belongs to a
"platform" organization that is created on first use. Safe to re-run: an existing account
is never modified.
"""

import argparse
import getpass
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core import clock  # noqa: E402
from app.core.password_policy import check_password  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.database.session import SessionLocal  # noqa: E402
from app.models.enums import UserRole  # noqa: E402
from app.models.organization import Organization  # noqa: E402
from app.models.user import User  # noqa: E402
from app.repositories.organization_repository import OrganizationRepository  # noqa: E402
from app.repositories.user_repository import UserRepository  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--email", required=True)
    parser.add_argument("--org-slug", default="platform", help="slug of the platform organization")
    parser.add_argument("--org-name", default="Trackora Platform")
    args = parser.parse_args()
    email = args.email.strip().lower()

    password = os.environ.get("TRACKORA_SUPERADMIN_PASSWORD")
    if not password:
        password = getpass.getpass("Password for the new SUPER_ADMIN (typing is hidden): ")
        if password != getpass.getpass("Repeat the password: "):
            print("ERROR: the two passwords differ.")
            return 1
    try:
        check_password(password, email)
    except ValueError as exc:
        print(f"ERROR: {exc}")
        return 1

    with SessionLocal() as db:
        organizations = OrganizationRepository(db)
        organization = organizations.get_by_slug(args.org_slug)
        if organization is None:
            organization = organizations.add(Organization(name=args.org_name, slug=args.org_slug))
        if UserRepository(db).get_by_email(organization.id, email):
            print(f"A user {email} already exists in '{args.org_slug}' - nothing changed.")
            return 0
        db.add(
            User(
                organization_id=organization.id,
                email=email,
                password_hash=hash_password(password),
                role=UserRole.SUPER_ADMIN,
                email_verified_at=clock.utcnow(),
            )
        )
        db.commit()
    print(f"SUPER_ADMIN {email} created in organization '{args.org_slug}'.")
    print(f"Log in with organization_slug = {args.org_slug}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
