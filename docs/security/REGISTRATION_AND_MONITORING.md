# Registration & Direct Monitoring — Security Notes (Phase A)

## Public registration
- `ALLOW_PUBLIC_REGISTRATION` defaults to **`false`**. A deployment never exposes unrestricted
  tenant creation by accident; it must be turned on deliberately.
- Each successful registration creates a **new organization + one ADMIN**. The role cannot be chosen
  and an existing organization cannot be joined.

### Known gap — email verification (NOT yet implemented)
Registration does **not** verify the email address. `AuthService.register` creates the organization and
ADMIN immediately; there is no confirmation email, no token, and no "pending verification" state.

Impact if `ALLOW_PUBLIC_REGISTRATION=true` without this gap closed:
- Anyone can create tenants with addresses they do not control.
- No rate limit currently applies to `POST /auth/register` (see the audit, §3.1), so automated mass
  sign-up is possible.

Recommended before enabling public sign-up in production:
1. Email verification (send a signed token; activate the org/user only after confirmation).
2. Rate limiting + CAPTCHA on `/auth/register`.
3. Optional domain allow-list or manual approval for the first ADMIN.

## Admin-direct live monitoring — fail-closed design
- `LIVE_MONITORING_DIRECT_ALLOWED` defaults to **`false`**.
- `ADMIN_MFA_ENFORCED` defaults to **`false`** (administrator MFA does not exist yet).
- **Production fail-closed:** if `LIVE_MONITORING_DIRECT_ALLOWED` is `true` in production while
  `ADMIN_MFA_ENFORCED` is `false`, the application **refuses to start**
  (`Settings._direct_monitoring_fails_closed`). It cannot be silently enabled.
- **Runtime gate:** every enforcement point uses `Settings.direct_monitoring_allowed`, which is
  `LIVE_MONITORING_DIRECT_ALLOWED and (not production or ADMIN_MFA_ENFORCED)`. In production without
  enforced MFA this is always `False`.
- **Non-production testing is preserved:** in development/testing/staging, setting the switch `true`
  enables direct monitoring for authorized testing.
- Consent-based screen sharing (policy v3: employee approves each request) is a separate path and is
  unaffected by the switch.

### To enable production direct monitoring later (not in Phase A)
1. Implement and **enforce** administrator MFA.
2. Set `ADMIN_MFA_ENFORCED=true` only once that enforcement is real.
3. Then `LIVE_MONITORING_DIRECT_ALLOWED=true` becomes permissible in production.

Tests: `backend/tests/test_direct_monitoring_safeguards.py` and
`test_live_monitoring.py::test_direct_monitoring_is_off_by_default_and_fails_closed_in_production`.

## Email verification (Phase C2)

`REQUIRE_EMAIL_VERIFICATION` (default **true**) gates login on a verified email and makes the first admin's
verification activate the organization (`PENDING` → `ACTIVE`).

- **Existing accounts are safe:** the migration backfills every pre-existing user to verified
  (`email_verified_at = created_at`), so enabling the flag never locks out current users.
- **New sign-ups** are created unverified with a `PENDING`, inactive organization and emailed a single-use,
  SHA-256-hashed, expiring token (`EMAIL_VERIFICATION_TTL_HOURS`, default 24h). Token consumption is atomic
  (row-locked `FOR UPDATE`) so a link can never be used twice. Resending invalidates earlier unused tokens.
- **No enumeration:** `/auth/resend-verification` always returns success and `/auth/verify-email` returns a
  generic failure for any bad/expired/used token. Login returns 403 only after a correct password.

### Required production configuration
- `REQUIRE_EMAIL_VERIFICATION=true`
- `EMAIL_BACKEND=smtp` (the `console` backend logs the link and is for local dev only; `memory` is for tests)
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_USE_TLS=true`, `EMAIL_FROM`
- `FRONTEND_URL` set to the real dashboard origin (used to build the verification link)
- SMTP delivery failures are logged and never roll back a sign-up; users can resend. Verification tokens and
  full verification URLs are never logged by the `smtp` or `memory` backends.
