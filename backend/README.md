# TRACKORA Backend

FastAPI + PostgreSQL backend for **TRACKORA – Employee Productivity & Workforce Intelligence**.

> Status: Step 6 – authentication (Argon2 + JWT, refresh tokens, login lockout, real logout) and role-based access control on top of the Step 5 employee-management APIs. There is no attendance, monitoring, screenshots, recording or frontend login yet.

## Stack

Python 3.13+, FastAPI, Uvicorn, SQLAlchemy 2, Psycopg 3, Alembic, Pydantic / Pydantic Settings, argon2-cffi (password hashing), PyJWT (tokens), python-dotenv, pytest.

## Quick start

### Fastest: one-command setup (Windows)

With PostgreSQL installed locally (e.g. the one you manage in pgAdmin), run from `backend/`:

```powershell
powershell -ExecutionPolicy Bypass -File .\setup.ps1
```

It creates the virtual environment, installs dependencies, creates the `trackora` role and `trackora_dev` database, writes `.env` with generated secrets (including `JWT_SECRET_KEY`), runs migrations and tests, then starts the API on port 8000. You only need your PostgreSQL admin password (the one you use in pgAdmin).

Upgrading from before Step 6? Your existing `.env` has no `JWT_SECRET_KEY`, and the app refuses to start without one. Run `python scripts/bootstrap_dev.py` once: it leaves everything else alone and appends a generated key.

### Manual setup

### 1. Create a virtual environment and install dependencies

macOS / Linux:
```bash
cd backend
python3.13 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Windows (PowerShell):
```powershell
cd backend
py -3.13 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

### 2. Configure environment

`.env` is git-ignored. If it does not exist, copy the template and set your own values:

```bash
cp .env.example .env        # Windows: copy .env.example .env
```

Generate `SECRET_KEY` and `JWT_SECRET_KEY` (two different values) with: `python -c "import secrets; print(secrets.token_urlsafe(64))"`.
`DATABASE_URL` must match the `POSTGRES_*` values.

### 3. Start PostgreSQL

Using Docker (reads credentials from `.env`):
```bash
docker compose up -d
```
Or point `DATABASE_URL` at any local PostgreSQL 14+ server.

### 4. Run migrations

```bash
alembic upgrade head
```

### 5. Start the API

```bash
uvicorn app.main:app --reload --port 8000
```

| URL | Description |
|-----|-------------|
| http://localhost:8000 | API root |
| http://localhost:8000/api/v1/health | Health check (app + database) |
| http://localhost:8000/docs | Swagger UI (disabled in production) |

`GET /api/v1/health` returns `200` with:
```json
{"status": "healthy", "application": "Trackora API", "version": "1.0.0"}
```
and `503` with `"status": "unhealthy"` when PostgreSQL is unreachable.

## Attendance and work sessions (Step 10)

### Architecture
`endpoints/attendance.py` (HTTP, roles) -> `AttendanceService` (rules, transactions) -> `AttendanceRepository` (queries, every one filtered by organization). `services/attendance_rules.py` holds the pure rules (time zone, lateness, half day, absence cut-off, durations) so they can be tested without a database. `core/clock.py` is the only source of "now".

### Database models
| Table | Purpose | Enforced by the database |
|-------|---------|--------------------------|
| `attendance` | One row per employee per day (`PRESENT`, `LATE`, `HALF_DAY`; `ABSENT`/`ON_LEAVE` exist in the enum for later use) with first clock-in, last clock-out, net work seconds, break seconds | unique (organization, employee, date) |
| `work_sessions` | One clock-in to clock-out period (`ACTIVE`/`COMPLETED`), net work seconds | **at most one `ACTIVE` session per employee** (partial unique index); clock-out never before clock-in |
| `break_sessions` | Breaks inside a work session | **at most one `ACTIVE` break per session**; end never before start |
| `organization_attendance_settings` | Time zone, working days, expected start/end, grace minutes, half-day hours (one row per organization; defaults apply until saved) | one row per organization |

All rows point to the employee, attendance and session of the **same organization** through composite foreign keys. All timestamps are timezone-aware UTC.

### Calculation rules
* Gross = clock-out minus clock-in. Break = break end minus break start. **Net work = gross minus completed breaks.** Everything is stored in whole seconds and is never negative.
* Every number comes from the server clock. The browser's clock and any client-sent employee id or timestamp are ignored (the endpoints accept none).
* A session belongs to the day it **started**. A session still open at the organization's **local midnight** is closed at that midnight (`services/session_maintenance.py`; a running break ends there too), so a forgotten clock-out never counts more than the rest of its first day and "today" never exceeds 24 hours. The employee clocks in again on the new day. The check runs whenever attendance, status, tracking-status or analytics are read or changed, so no background worker is needed.
* Day totals are recomputed from the completed sessions and breaks each time a session or break ends, so every API returns the same figures. Running sessions are reported separately (`live_work_seconds`, `my-status`).
* Completed sessions are never edited; there is no endpoint that changes them.

### Time zone and statuses
* The **attendance date** is the date in the organization's time zone (default `UTC`; set it, for example `Asia/Kolkata`, with `PUT /attendance/settings`).
* **LATE**: first clock-in of a working day is after expected start + grace period (local time). **HALF_DAY**: no open session and net work below the half-day minimum. Otherwise **PRESENT**.
* **ABSENT** is never stored. It is derived for a working day without a record, only once the day is over or today's **expected end time** (the attendance cut-off) has passed in the organization's time zone. Inactive employees, days before the joining date, non-working days and future days are never absent. Employees whose status is *On leave* appear as `ON_LEAVE`. There is no leave workflow.
* Windows needs the `tzdata` package for time zones (it is in `requirements.txt`).

### Run
```bash
pip install -r requirements.txt   # adds tzdata
alembic upgrade head              # creates the attendance tables
pytest tests/test_attendance.py   # attendance tests only
```

## Live screen sharing (consent based)

Control plane only: video goes employee -> LiveKit Cloud -> admin browser, never through this API.
An ADMIN/SUPER_ADMIN (whole organization) or MANAGER (own department) asks; the employee must approve **each** request
in the desktop app. Requests end on employee stop, admin stop, clock-out, break, logout, account disabled, a missed
heartbeat (e.g. the access token expired) or after `SCREEN_SHARE_MAX_MINUTES`. Nothing is recorded; every step is in
`screen_share_audit_events` (`GET /api/v1/screen-share/audit`, ADMIN only). Without the three `LIVEKIT_*` settings the
feature reports "not configured" (HTTP 503 on request). Endpoints: `/api/v1/screen-share/...`.

## Security headers
Every response carries `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and a restrictive `Permissions-Policy`; `/api/` responses are `Cache-Control: no-store`; in production `Strict-Transport-Security` is added (serve the API over HTTPS only).

## Tests

```bash
pytest
```
Tests force `ENVIRONMENT=testing` and a throwaway `SECRET_KEY`. They need a reachable PostgreSQL; set `TEST_DATABASE_URL` to use a dedicated test database, otherwise `DATABASE_URL` from `.env` is used.

## Migrations

```bash
alembic revision --autogenerate -m "describe change"   # create
alembic upgrade head                                    # apply
alembic downgrade -1                                    # roll back one step
```
Import new models in `app/models/__init__.py` so autogenerate sees them.

## Configuration

| Variable | Description |
|----------|-------------|
| `ENVIRONMENT` | `development`, `testing`, `staging`, `production` |
| `SECRET_KEY` | Application secret (never committed) |
| `JWT_SECRET_KEY` | **Required.** Secret that signs access tokens; min 32 characters (48 for HS384, 64 for HS512); the `.env.example` placeholder is rejected |
| `JWT_ALGORITHM` | `HS256` (default), `HS384` or `HS512`. This is the **only** algorithm accepted when verifying a token |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | Access token lifetime, 1–1440 (default `30`) |
| `REFRESH_TOKEN_EXPIRE_DAYS` | Refresh token lifetime, 1–90 (default `7`) |
| `LOGIN_MAX_ATTEMPTS` | Failed logins per account before it is locked (default `5`) |
| `LOGIN_MAX_ATTEMPTS_PER_IP` | Failed logins per client IP before it is blocked (default `50`) |
| `LOGIN_LOCKOUT_MINUTES` | Lock duration and counting window (default `15`) |
| `DATABASE_URL` | `postgresql+psycopg://user:password@host:5432/dbname` |
| `FRONTEND_URL` | Allowed CORS origin (default `http://localhost:5173`) |
| `TRUSTED_PROXY_HOPS` | Number of reverse proxies in front of the API (default `0`). With N > 0 the client IP for login throttling is the Nth address from the right of `X-Forwarded-For` |
| `ALLOW_PUBLIC_REGISTRATION` | `true` (default) lets anyone create a new organization with `POST /auth/register`. Set `false` on a deployed server once your own organization exists |
| `LOG_LEVEL` | `DEBUG`–`CRITICAL` (default `INFO`) |
| `DB_POOL_SIZE`, `DB_MAX_OVERFLOW`, `DB_POOL_TIMEOUT`, `DB_POOL_RECYCLE` | Optional pool tuning |

Secrets are held as `SecretStr`, and database URLs are masked in logs. Error responses never include internal details.

## Database schema (Step 5)

| Table | Purpose | Key constraints |
|-------|---------|-----------------|
| `organizations` | Tenants | `slug` unique |
| `users` | Login identities (no passwords yet) | unique `(organization_id, email)`; role enum `SUPER_ADMIN/ADMIN/MANAGER/TEAM_LEAD/EMPLOYEE` |
| `departments` | Org departments | unique `(organization_id, name)` |
| `employees` | Employee profiles | unique `(organization_id, employee_code)`, unique `user_id`; status enum `ACTIVE/INACTIVE/ON_LEAVE` |

Organization ownership is enforced by the database itself: `employees` has composite foreign keys `(user_id, organization_id)` and `(department_id, organization_id)`, so an employee can never point at a user or department of another organization. Every repository query is also filtered by `organization_id`.

Setup: configure `.env`, start PostgreSQL, then `alembic upgrade head` (see above).

## Migrations

```bash
alembic upgrade head                                    # apply all migrations
alembic downgrade -1                                    # roll back the last migration
alembic current                                         # show current revision
alembic revision --autogenerate -m "describe change"    # create a new migration
alembic check                                           # fail if models and database differ
```
Migrations only add tables; they never delete existing data. New models must be imported in `app/models/__init__.py`.

## Authentication

Passwords are hashed with **Argon2id** (RFC 9106 low-memory profile: 3 passes, 64 MiB, 4 lanes; hashes are upgraded automatically when parameters are strengthened). Plaintext passwords are never stored, returned or logged. Access tokens are signed **JWTs** (`sub`, `iss`, `aud`, `iat`, `nbf`, `exp`, `jti`, `typ`, `ver` – no email, role or other personal data). The user's role and organization are read from the database on **every** request, so demoting or disabling an account takes effect immediately.

### Register (creates a new organization + its first ADMIN)

`POST /api/v1/auth/register`
```json
{
  "organization_name": "Acme Corp",
  "organization_slug": "acme-corp",
  "email": "boss@acme.com",
  "password": "Str0ng!Passphrase-2026"
}
```
Returns `201` with the safe `user` and `organization`. Public registration can only create a **new** organization with an **ADMIN**: sending `role`, `organization_id` or any other unknown field returns `422`, and an existing slug returns `409`. SUPER_ADMIN accounts cannot be registered (see below).

Password rules: 12–128 characters with an uppercase letter, a lowercase letter, a digit and a symbol; must not contain common words (e.g. "password") or the name part of your email.

### Log in

`POST /api/v1/auth/login`
```json
{"email": "boss@acme.com", "password": "Str0ng!Passphrase-2026", "organization_slug": "acme-corp"}
```
Returns:
```json
{"access_token": "...", "token_type": "bearer", "expires_in": 1800,
 "refresh_token": "...", "refresh_expires_in": 604800}
```
Wrong password, unknown email, unknown organization and disabled accounts all return the same generic `401`.

**Lockout.** After `LOGIN_MAX_ATTEMPTS` (5) failed logins for the same organization + email, further attempts return **`429`** with a `Retry-After` header for `LOGIN_LOCKOUT_MINUTES` (15) – even with the correct password. Failures are counted for accounts that do not exist too, so the lockout reveals nothing, and a successful login resets the count. A separate per-IP limit (`LOGIN_MAX_ATTEMPTS_PER_IP`) stops one address from trying many accounts. Only hashes of the account key are stored. Behind a reverse proxy every client appears to have the proxy's IP address unless you set `TRUSTED_PROXY_HOPS` to the number of proxies in front of the API; `X-Forwarded-For` is then read from the right, because the left-hand entries can be forged by the client.

### Use the token

Send it on every request:
```
Authorization: Bearer <access_token>
```
* `GET /api/v1/auth/me` – the current user's profile (organization, employee id, department).

Missing, malformed, wrongly-signed, expired, revoked or incomplete tokens all return `401` with `WWW-Authenticate: Bearer`. A valid token for a disabled user or organization returns `403`.

### Refresh tokens (stay logged in without keeping a long-lived access token)

`POST /api/v1/auth/refresh` with `{"refresh_token": "..."}` returns a **new pair**. Refresh tokens are **single use** (rotation): the old one stops working at once. If a token that was already used is presented again – which means it may have been copied – the **whole session** (every token from that login) is revoked and the user must log in again. Refresh tokens are random strings stored only as SHA-256 hashes; other logins (other devices) are not affected.

### Log out (server-side)

`POST /api/v1/auth/logout` (with the access token). The token goes on a server-side denylist and stops working **immediately**, even though it has not expired. Add `{"refresh_token": "..."}` to the body to end the whole session; without it, the refresh token stays usable until it expires. Clients should also delete their stored tokens.

### Change or reset a password

* `POST /api/v1/auth/change-password` – `{"current_password": "...", "new_password": "..."}`. The new password must meet the policy and differ from the old one. **Every other session of that user ends** (all older access and refresh tokens are invalidated); the response contains a fresh token pair so the current device stays logged in. Wrong current-password guesses count towards the login lockout, so a stolen access token cannot be used to guess the password.
* `POST /api/v1/employees/{id}/set-password` – an **ADMIN** sets a new password for a member of their own organization (`{"new_password": "..."}`). Their sessions end immediately and any lockout is cleared. This is the reset path until e-mail delivery exists – tell the person the new password privately.

### Create a SUPER_ADMIN (command line only)

```bash
python scripts/create_super_admin.py --email you@example.com
```
Asks for the password at a hidden prompt (or reads `TRACKORA_SUPERADMIN_PASSWORD`). The account lives in a `platform` organization; log in with `organization_slug` = `platform`.

## Authorization

The organization of every request is **`current_user.organization_id`**, taken from the authenticated user. No endpoint accepts an organization id from the client, and every query is filtered by it, so guessing another organization's ids returns `404` (never their data). The temporary `X-Organization-ID` header from Step 5 no longer exists.

### Role permission matrix

| Action | SUPER_ADMIN | ADMIN | MANAGER | EMPLOYEE |
|--------|:-----------:|:-----:|:-------:|:--------:|
| Register / log in / refresh | public | public | public | public |
| `GET /auth/me`, log out, change own password | yes | yes | yes | yes |
| Set another person's password (`/employees/{id}/set-password`) | yes | yes (own org) | – | – |
| List **all** organizations (`GET /organizations/`) | yes | – | – | – |
| Read any organization by id | yes | own only | – | – |
| Read own organization (`GET /organizations/me`) | yes | yes | yes | – |
| Update own organization name/email/phone (`PUT /organizations/me`) | yes | yes | – | – |
| Create / update / delete departments | yes | yes | – | – |
| List / read departments | all | all | **own department** | – |
| Create / delete employees | yes | yes | – | – |
| List employees | all | all | **own department** | – |
| Read an employee | any (own org) | any (own org) | own department + self | **self only** |
| Update an employee | all fields | all fields | `designation`, `phone`, `employment_status` in own department | – |
| Own profile (`GET /employees/me`) | if it has one | if it has one | yes | yes |
| Clock in/out, breaks, own attendance (`/attendance/clock-in` ... `/my-*`) | needs an employee profile | needs an employee profile | yes | yes |
| Organization attendance: list, detail, summary, one employee's history | all | all | **own department** | – |
| Read attendance rules (`GET /attendance/settings`) | yes | yes | yes | – |
| Change attendance rules (`PUT /attendance/settings`) | yes | yes | – | – |

* A SUPER_ADMIN is a user of the `platform` organization: it gets the ADMIN powers inside that organization plus the platform-wide organization list. It cannot act inside customer organizations by sending their ids.
* A MANAGER's department is the department on their own employee profile. A manager with no department sees nothing.
* A TEAM_LEAD is an employee with a login and a reporting chain. In task workflows, a team lead can create, assign, edit and review tasks in their own department; a task for another department waits for that department's team lead to approve it. They do not inherit MANAGER access to attendance, leave, or organization-wide features.
* Roles can only be granted by an ADMIN creating or updating an employee, and only `EMPLOYEE`, `TEAM_LEAD` or `MANAGER`. `ADMIN`/`SUPER_ADMIN` are refused.
* Out-of-scope records return `404` (not `403`) so ids cannot be probed.

## API (all under `/api/v1`)

| Method | Path | Who | Notes |
|--------|------|-----|-------|
| GET | `/health` | public | App + database check (200 / 503) |
| POST | `/auth/register` | public | New organization + first ADMIN, one transaction (201) |
| POST | `/auth/login` | public | Returns access + refresh tokens; 429 when locked |
| POST | `/auth/refresh` | public (needs a refresh token) | Rotates the pair; replay revokes the session |
| GET | `/auth/me` | any user | Current profile |
| POST | `/auth/logout` | any user | Revokes the access token (and the session if the refresh token is sent) |
| POST | `/auth/change-password` | any user | Ends the user's other sessions |
| POST | `/employees/{id}/set-password` | ADMIN | Admin-initiated reset (own organization only) |
| GET | `/organizations/me` | ADMIN, MANAGER, SUPER_ADMIN | Plain EMPLOYEE accounts get 403 |
| PUT | `/organizations/me` | ADMIN, SUPER_ADMIN | Body: `name`, `email`, `phone` only. `slug`, `id`, `organization_id`, `is_active` are rejected with 422. The organization is always the caller's own |
| GET | `/organizations/` | SUPER_ADMIN | Paginated, all organizations |
| GET | `/organizations/{id}` | ADMIN (own), SUPER_ADMIN | |
| POST | `/departments/` | ADMIN | 201 |
| GET | `/departments/`, `/departments/{id}` | ADMIN, MANAGER | Managers: own department. List supports `search` (name or description). Every department includes `employee_count` |
| PUT, DELETE | `/departments/{id}` | ADMIN | DELETE is **refused with 409 while employees are assigned**. Add `?unassign_employees=true` to confirm explicitly: the department is deleted, employees are kept and become unassigned (never deleted). Department names are unique per organization, case-insensitively |
| POST | `/employees/` | ADMIN | Creates the employee **and** its user. Optional `role` (`EMPLOYEE`/`TEAM_LEAD`/`MANAGER`) and `password` (so they can log in) |
| GET | `/employees/` | ADMIN, MANAGER, TEAM_LEAD | `page`, `page_size`, `department_id`, `employment_status`, `search`; team leads see the organization's names for cross-department tasks, with phone numbers only for direct reports |
| GET | `/employees/me` | any user with a profile | |
| GET | `/employees/{id}` | per matrix | |
| PUT | `/employees/{id}` | ADMIN, MANAGER (limited) | Only sent fields change |
| DELETE | `/employees/{id}` | ADMIN | 204; also removes the user. **409 once the employee has attendance records** (set them to Inactive instead) |
| POST | `/attendance/clock-in`, `/clock-out`, `/break-start`, `/break-end` | any user with an employee profile | Always the caller's own record; time is the server's. Returns the new `my-status` |
| GET | `/attendance/my-status` | same | State, running totals and `allowed_actions` |
| GET | `/attendance/my-attendance`, `/my-sessions` | same | Own history, `date_from`/`date_to` (max 92 days), paginated |
| GET | `/attendance/` | ADMIN, MANAGER | Filters: `date_from`, `date_to` (max 31 days), `status`, `department_id`, `search`; paginated |
| GET | `/attendance/summary` | ADMIN, MANAGER | Counts for one `date` (present, late, absent, on leave, working now, on break, total hours) |
| GET | `/attendance/{id}` | ADMIN, MANAGER | One day with its sessions and breaks |
| GET | `/attendance/employee/{employee_id}` | ADMIN, MANAGER | One employee's history |
| GET, PUT | `/attendance/settings` | GET: ADMIN, MANAGER. PUT: ADMIN | Time zone, working days, expected hours, grace period, half-day minimum |

Status codes: `201` created, `204` deleted, `401` not authenticated / bad or revoked token, `403` authenticated but not allowed, `429` too many failed logins, `404` not found (including other organizations' records), `409` duplicate (slug, department name, employee code, email), `422` validation errors.

### How to test authenticated endpoints

**Swagger** (http://localhost:8000/docs):
1. `POST /auth/register`, then `POST /auth/login`; copy the `access_token` (select it by hand, without the quotes).
2. Click **Authorize** (top right), paste the token (without the word `Bearer`), click Authorize.
3. Every padlocked endpoint now sends it. Try `GET /auth/me`, then create a department and an employee.
4. To test another role: as ADMIN create an employee with `"role": "MANAGER"` and a `"password"`, log in as that person, and authorize with their token.

**PowerShell**:
```powershell
$base = 'http://localhost:8000/api/v1'
$body = '{"organization_name":"Acme Corp","organization_slug":"acme-corp","email":"boss@acme.com","password":"Str0ng!Passphrase-2026"}'
Invoke-RestMethod -Method Post -Uri "$base/auth/register" -ContentType 'application/json' -Body $body

$login = '{"email":"boss@acme.com","password":"Str0ng!Passphrase-2026","organization_slug":"acme-corp"}'
$token = (Invoke-RestMethod -Method Post -Uri "$base/auth/login" -ContentType 'application/json' -Body $login).access_token
$h = @{ Authorization = "Bearer $token" }

Invoke-RestMethod -Uri "$base/auth/me" -Headers $h
Invoke-RestMethod -Method Post -Uri "$base/departments/" -Headers $h -ContentType 'application/json' -Body '{"name":"Engineering"}'
```

**curl**:
```bash
TOKEN=$(curl -s -X POST http://localhost:8000/api/v1/auth/login -H "Content-Type: application/json" \
  -d '{"email":"boss@acme.com","password":"Str0ng!Passphrase-2026","organization_slug":"acme-corp"}' | python -c "import sys,json;print(json.load(sys.stdin)['access_token'])")
curl http://localhost:8000/api/v1/auth/me -H "Authorization: Bearer $TOKEN"
```

### Known limits (planned for later steps)
* **No self-service "forgot password" e-mail yet.** It needs an e-mail delivery service, which the project does not have. Until then an ADMIN resets passwords with `set-password`. Likewise there is no e-mail verification.
* Stateless access tokens stay valid until they expire (30 minutes by default) unless the user logs out, changes their password, or is disabled – those are all enforced immediately (a revoked-token list and a per-user token version are checked on every request).
* Login throttling is stored in PostgreSQL, so it is shared by all API instances, but a very large attack should still be filtered by a proxy/WAF.

## Testing notes

Database tests run inside a transaction that is always rolled back, so **running `pytest` never changes or deletes data in your development database**. Every test organization gets a random slug, so tests never collide with organizations you created by hand (such as `acme-corp`). The suite (about 200 tests) takes roughly 45–90 seconds because it really hashes passwords with Argon2, with the same settings as production. The tables must exist first (`alembic upgrade head`); otherwise pytest stops with a clear message. Set `TEST_DATABASE_URL` to run against a separate database instead.

## Layout

```
app/
├── main.py            application factory, CORS, lifespan
├── api/v1/            versioned routes (api.py, endpoints/: auth, organizations, departments, employees, health)
├── core/              config, logging, exceptions, middleware, security (Argon2 + JWT), password_policy
├── database/          base.py (metadata), session.py (pool + get_db), init_db.py
├── api/deps.py        dependencies: get_current_user, require_authenticated_user, require_roles, pagination
├── models/            SQLAlchemy models + enums
├── schemas/           Pydantic request/response schemas
├── repositories/      organization-scoped database queries
├── services/          business rules (auth, access_policy, validation, duplicates, transactions)
├── websocket/ workers/   (reserved)
migrations/            Alembic environment + versions
scripts/               bootstrap_dev.py, create_super_admin.py
tests/                 pytest suite
```

Railway deployment configuration is intentionally deferred to a later step.
