"""Break-glass: reset one administrator's MFA when they are locked out.

Use this ONLY when an administrator (typically the last SUPER_ADMIN) has lost both their
authenticator and their recovery codes, so the in-app SUPER_ADMIN reset at
POST /api/v1/auth/mfa/reset cannot be used (that path needs a second, MFA-enrolled SUPER_ADMIN).

    python scripts/reset_admin_mfa.py --org-slug platform --email you@example.com --reason "lost device"

Safeguards:
  * Resets exactly ONE user, identified by BOTH --org-slug and --email (no wildcards, no bulk).
  * Requires an explicit interactive confirmation: you must retype the target email.
    Add --yes ONLY for an automated runbook; it still resets a single named user.
  * A --reason is mandatory and is written to the mfa_reset_audit_events table (actor = NULL,
    detail = "cli break-glass"). No password, TOTP secret or recovery code is read, printed or logged.

What it does (same core as the API path): clears mfa_enabled / mfa_secret / enrollment, deletes the
user's recovery codes, bumps token_version and revokes all refresh tokens (every existing session
ends), and does NOT log the user in. The user must enroll again at next login.
"""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.database.session import SessionLocal  # noqa: E402
from app.repositories.organization_repository import OrganizationRepository  # noqa: E402
from app.repositories.user_repository import UserRepository  # noqa: E402
from app.services.auth_service import AuthService  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--org-slug", required=True, help="exact slug of the target's organization")
    parser.add_argument("--email", required=True, help="exact email of the single user to reset")
    parser.add_argument("--reason", required=True, help="why this emergency reset is happening (audited)")
    parser.add_argument("--yes", action="store_true", help="skip the interactive confirmation (runbook use)")
    args = parser.parse_args()

    email = args.email.strip().lower()
    reason = args.reason.strip()
    if not reason:
        print("ERROR: --reason must not be empty.")
        return 1

    with SessionLocal() as db:
        organization = OrganizationRepository(db).get_by_slug(args.org_slug)
        if organization is None:
            print(f"ERROR: no organization with slug '{args.org_slug}'.")
            return 1
        user = UserRepository(db).get_by_email(organization.id, email)
        if user is None:
            print(f"ERROR: no user {email} in organization '{args.org_slug}'.")
            return 1

        print(f"About to reset MFA for: {email}  (organization '{args.org_slug}', role {user.role}).")
        print("This ends all their sessions and forces fresh MFA enrollment. It cannot be undone.")
        if not args.yes:
            typed = input("Retype the target email to confirm: ").strip().lower()
            if typed != email:
                print("Confirmation did not match - nothing changed.")
                return 1

        try:
            AuthService(db).reset_mfa(None, user.id, reason, actor_is_system=True)
        except Exception as exc:  # noqa: BLE001 - surface a clean message, never a traceback with context
            print(f"ERROR: reset failed: {exc}")
            return 1

    print(f"MFA reset for {email}. They must enroll again at next login. Recorded in the audit log.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
