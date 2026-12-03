# TRACKORA — Complete End-to-End Technical Audit

**Audit date:** 2026-12-03
**Branch audited:** `phase-c4-mfa-enforcement` (working tree, uncommitted changes included)
**Last commit:** `f8b93b9 feat(tasks): core task reports … (HRMS port, Phase B9)`
**Auditor role:** Senior Software Architect / Principal Engineer / DB Architect / DevOps / Security / QA
**Scope:** Backend (FastAPI/PostgreSQL), Admin+Employee frontend (React/Vite), Windows desktop (WPF/.NET), DB, integration, security, tests, deployment, performance.

---

## 0. How this audit was conducted (verified vs not verified)

This audit **ran code**, it did not only read it. Specifically:

| What was actually executed | Result |
|---|---|
| Fresh PostgreSQL 16 instance + `alembic upgrade head` from an empty database | **PASS** — 30 migrations apply cleanly, head `a2c4e6f8b1d3`, 39 tables |
| Full backend test suite (`pytest`) against that real Postgres | **680 passed, 1 skipped, 0 failed** (266 s) |
| `alembic check` (ORM model vs migrated schema drift) | **FAIL** — real drift detected (see ISSUE-01) |
| Frontend ↔ backend route reconciliation (96 FE calls vs 151 BE routes, programmatic) | **96/96 resolve** to a real route+method |
| Static security scans (raw SQL, secrets, placeholders, TODOs, mock data) | Clean (details below) |

**What could NOT be verified from this environment (and is honestly marked `NOT VERIFIED` throughout):**

- **Frontend browser runtime** — pages rendering, button/form/modal behaviour, console errors. (Requires a real browser; the project's own CI runs typecheck + lint + unit tests + production build, which is the next best evidence.)
- **Windows desktop app** — `.NET 10` build and `dotnet test`. (Requires Windows/.NET; CI runs this on `windows-latest`.)
- **Live deployment** — no staging/production deploy was performed, so deployment is assessed by configuration + a dry migration run, never claimed as "deploys successfully".
- **LiveKit real-time media** (virtual office / screen share) — requires live LiveKit Cloud + two browsers; only the token-issuing/authorization backend was verified.

---

## 1. Executive Summary

Trackora is a **mature, security-first, well-architected** application. The backend in particular is of a standard well above typical pre-production projects: clean layering (API → service → repository → model), centrally-enforced multi-tenant isolation, fail-closed production safety gates, and a large, genuinely-passing automated test suite (680 tests) that exercises real request→route→service→database→response paths.

The audit found **no CRITICAL and no HIGH-severity code defects.** It did find **two issues that must be resolved before a production deploy is meaningful**, both of process/operational nature rather than broken logic:

1. **ISSUE-01 (MEDIUM):** ORM model ↔ migration **schema drift** — `alembic check` fails. Functionally harmless today (uniqueness and the relevant indexes exist under other names), but it breaks drift detection and `--autogenerate`, and CI does not currently run `alembic check` so it is uncaught.
2. **ISSUE-02 (MEDIUM / release-blocking by state):** The **entire virtual-office + notifications feature set** (20 backend modules) and the frontend for it, plus MFA-C4 changes, are **uncommitted** in the working tree (34 modified, 66 untracked). CI and any deploy only see committed code; what was audited exists only on disk.

The remaining findings are LOW/informational (env-example completeness, a stale README section, a non-standard `httpx2` dependency, an email-verification foot-gun).

**Overall classification: `PARTIALLY READY`** — the committed backend core is production-grade, but the audited feature work is uncommitted and the full browser/desktop/deployment legs remain unverified. See §18.

---

## 2. Overall Architecture Assessment

**Verdict: Strong.**

- Clean, conventional separation: `api/` (routing + dependency wiring) → `services/` (business logic, organization-scoped) → `repositories/` (data access) → `models/` (SQLAlchemy 2 typed mappings) → `schemas/` (Pydantic contracts). No business logic found inside route handlers or UI components.
- Cross-cutting concerns isolated in `core/` (config, security, middleware, exceptions, logging, MFA, password policy, clock).
- Multi-tenancy is a first-class architectural invariant, not an afterthought: the acting organization is **always** `current_user.organization_id`; no data endpoint accepts an org id from the client (verified in `app/api/deps.py` and by `test_isolation.py`).
- Integrations (`livekit`, `email`) are thin, swappable adapters. Email has three backends (console/smtp/memory) behind one interface.

---

## 3. Project Structure Assessment

**Verdict: PASS (with minor housekeeping).**

| Check | Result |
|---|---|
| Clean/maintainable layout | PASS — 144 backend modules, 210 frontend `src` modules, 61 desktop C# files, cleanly foldered |
| Separation of responsibilities | PASS |
| Duplicate/dead/misplaced files | Minor — `_recovery_backup_20261119/` snapshot on disk (git-ignored, not committed; safe to delete) |
| Circular imports | None observed; dependency wiring in `deps.py` is acyclic |
| Broken imports / missing exports | None (the app imports and the full suite runs) |
| Naming conventions | Consistent; one cosmetic inconsistency — early migrations quote revisions with `'…'`, later ones with `"…"` (no functional effect) |
| Missing essential files | None for backend/frontend; `desktop/macos/*` and `shared/api-contracts`, `shared/event-schemas` are `.gitkeep`-only placeholders (see ISSUE-08) |

---

## 4. Frontend Audit Results

**Verdict: PASS on static evidence; browser runtime NOT VERIFIED here.**

- **API layer:** single shared Axios client (`services/apiClient.ts`); UI never calls Axios directly. Base URL from `VITE_API_BASE_URL` (dev fallback `http://127.0.0.1:8000/api/v1`). **No hardcoded production URLs or credentials** in `src/` (only a dev fallback and URL-normalisation helpers).
- **Auth/session:** access+refresh tokens held **in memory only** (`tokenStore.ts`) — deliberately never written to localStorage/sessionStorage/cookies (strong XSS posture). 401 triggers exactly one silent refresh + replay, then session-expired; auth endpoints are excluded from the refresh loop.
- **Routing/guards:** layered — `PublicRoute` → `ProtectedRoute` → `EmployeeRoute` (employees → `/me/*`), `StaffRoute` (admin), `SuperAdminRoute` (platform). Virtual-office routes exist on **both** employee (`/me/rooms`) and admin sides.
- **Mock data:** every `mock/fake` hit is confined to `src/test/` (vitest). **No mock/placeholder data in production components.**
- **"Not collected" pages** (`/screenshots`, `/recordings`) render an intentional `EmptyState` explaining the privacy policy — not broken/placeholder UI.
- **NOT VERIFIED here:** actual page loads, button/form/modal/pagination behaviour, console warnings, broken assets. CI covers typecheck + ESLint + vitest + `vite build`.

---

## 5. Backend Audit Results

**Verdict: PASS (high quality).**

- All 17 endpoint routers implemented and registered (`api/v1/api.py`); 151 routes total.
- Request validation via Pydantic schemas throughout; response models declared on endpoints.
- Consistent exception model: `UnauthorizedError→401`, `ForbiddenError→403`, `NotFoundError→404`, `ConflictError→409`, `BusinessRuleError→422` (see §9/§10 handlers).
- **No fake/hardcoded success responses.** Grep across `app/` found **zero** `return {"success": True}`-style stubs, **zero** `pass`/`...` stub bodies in services/endpoints, and **zero** `TODO/FIXME`. The only `NotImplementedError` is the abstract `EmailSender.send` base method (correct OOP), and the only "placeholder" string is a config validation message.
- Background/scheduled logic (session maintenance, idle reclassification, rate-limit cleanup, backup runner) present and tested.

---

## 6. Frontend ↔ Backend Integration Results

**Verdict: PASS at the routing-contract level (96/96).** Field-level request/response contracts are exercised by the backend TestClient suite; the browser leg is NOT VERIFIED here.

A programmatic reconciliation extracted every `apiClient.<method>(path)` call from `src/services/*.ts` (96 calls) and every `@router.<method>("path")` route (151 routes), normalised path params, and matched method+path.

**Result: 96/96 frontend calls resolve to an existing backend route with the matching HTTP method.** The single initially-flagged call, `POST /attendance/${action}`, is a runtime-built segment where `action: ClockAction = 'clock-in' | 'clock-out' | 'break-start' | 'break-end'` — all four are real routes. No orphaned or broken calls.

### API integration matrix (representative; full surface = 96 calls, all PASS)

| Module | Frontend component/service | Endpoint | Method | Backend route | Service → DB | Status |
|---|---|---|---|---|---|---|
| Auth | `authService` | `/auth/login` | POST | `auth.py` | `AuthService` → users/refresh_tokens | PASS |
| Auth | `apiClient` refresh | `/auth/refresh` | POST | `auth.py` | token rotation (revoke-replayed) | PASS |
| Employees | `employeeService` | `/employees/` `/employees/{id}` | GET/POST/PUT/DELETE | `employees.py` | `EmployeeService` (org-scoped) | PASS |
| Attendance | `attendanceService` | `/attendance/{action}` | POST | `attendance.py` | `AttendanceService` | PASS |
| Tasks | `taskService` | `/tasks/*` (40+ calls: CRUD, start/pause/submit/review, comments, attachments, corrections) | GET/POST/PATCH/DELETE | `tasks.py` | `TaskService` | PASS |
| Analytics | `analyticsService` | `/analytics/*` | GET/PUT | `analytics.py` | `AnalyticsService` | PASS |
| Leave | `leaveService` | `/leave-requests/*` | GET/POST | `leave_requests.py` | `LeaveRequestService` | PASS |
| Notifications | `meService`/others | `/notifications/*` | GET/POST | `notifications.py` | `NotificationService` | PASS |
| Virtual office — rooms | `roomService` | `/rooms/*` (create/list/get/patch/delete/token/end/messages/participants) | all | `rooms.py` | `RoomService` → LiveKit token | PASS (media NOT VERIFIED) |
| Virtual office — chat | `roomService` | `/chat/contacts`,`/chat/direct/{id}` | GET/POST | `chat.py` | `ChatService` | PASS |
| Virtual office — presence | `presenceService` | `/presence/`,`/presence/update` | GET/POST | `presence.py` | `PresenceService` | PASS |
| Screen share | `screenShareService` | `/screen-share/*` | GET/POST | `screen_share.py` | `ScreenShareService` → LiveKit | PASS (media NOT VERIFIED) |
| Platform | `platformService` | `/platform/*` | GET/POST/PATCH | `platform_organizations.py` | super-admin only | PASS |

---

## 7. Database Audit Results

**Verdict: PASS, with ISSUE-01 (drift).**

- **Migrations:** 30 revisions in a **single, strictly linear chain** (no branches, no duplicate `down_revision`, single head `a2c4e6f8b1d3`). Verified to **apply from empty to head with exit 0**, producing **39 tables**.
- **Models match tables:** confirmed for all functional purposes — the full suite exercises every model against the migrated schema and passes.
- **Relationships/constraints:** FKs with explicit `ondelete` (CASCADE/SET NULL), partial unique indexes (e.g. "one open screen-share per employee", "one active work session") implemented via `postgresql_where`.
- **Pooling:** `create_engine(pool_size=5, max_overflow=10, pool_timeout=30, pool_recycle=1800, pool_pre_ping=True)`; sessions pinned to UTC; one session per request, closed with rollback-on-exception.
- **Connection-failure handling:** health endpoint + `check_database_connection()` do a real `SELECT 1`; `pool_pre_ping` recovers dropped connections.
- **N+1:** no N+1 in hot paths — analytics/attendance aggregations use SQL `GROUP BY` / `IN (…)` batching; eager-loading (`selectinload`/`joinedload`) used where relationships are traversed. A couple of result-set loops exist only in low-frequency platform-super-admin reporting.

**Drift (ISSUE-01):** `alembic check` reports pending operations because three auth-token models declare `user_id` **both** with `index=True` **and** an explicit `Index("ix_*_user", "user_id")` in `__table_args__`. The migrations created only the explicit named index, so SQLAlchemy metadata expects an extra implicit index (`ix_<table>_user_id`) that does not exist in the DB, plus a unique-constraint naming difference on `token_hash`.

---

## 8. End-to-End Data Flow Results

**Verdict: Backend E2E PASS (verified by tests); browser-origin leg NOT VERIFIED here.**

The path *HTTP request → route → middleware → service (org-scoped) → repository → PostgreSQL → response schema* is **exercised end-to-end by the 680 TestClient tests against real Postgres**, including create/read/update/delete and invalid/unauthorised cases across auth, employees, departments, attendance, leave, tasks (+timers/attachments/activity/corrections/reports), analytics, notifications, rooms, chat, presence, screen share, platform orgs, MFA, email verification, password recovery, rate limiting, isolation and backup/restore.

**No module uses disconnected/fake/isolated data.** Cross-module relationships (employee↔user↔org↔department, task↔timer↔activity, attendance↔analytics) are consistent and covered. The only leg not executed here is the **browser → API** origin (requires a live browser) and **LiveKit media**.

---

## 9. Security Assessment

**Verdict: Strong. No CRITICAL/HIGH findings.**

| Area | Finding |
|---|---|
| Password hashing | **Argon2id** (RFC 9106 low-memory profile) via `argon2-cffi`; `needs_rehash` supported |
| User-enumeration resistance | Timing-equaliser dummy-hash verify on unknown accounts |
| JWT | Explicit algorithm **allow-list** (blocks `alg=none`/alg-swap), required claims (`sub/exp/iat/nbf/iss/aud/jti/typ/ver`), `typ` check, UUID subject validation |
| Token revocation | Role/org **not** in token (read from DB each request → instant demotion/disable); `token_version` bump on password change invalidates all old tokens; logout revokes access-token `jti` |
| Refresh tokens | Opaque `secrets.token_urlsafe(48)`; **only SHA-256 hash stored**; rotation revokes replayed tokens |
| Multi-tenant isolation | Org always from authenticated user; no endpoint takes org id from client for data access; covered by `test_isolation.py` |
| RBAC | `require_roles(...)` choke-point; SUPER_ADMIN/ADMIN/MANAGER/EMPLOYEE groups; MFA-enforceable admin gate |
| MFA | TOTP (pyotp), secrets encrypted at rest (AES-256-GCM); **fail-closed**: prod + `ADMIN_MFA_ENFORCED` without key → refuses to start |
| Direct monitoring | **Fail-closed**: prod + enabled without enforced admin MFA → refuses to start; employees always notified and can stop |
| SQL injection | **No string-built SQL anywhere** — only constant `text("SELECT 1")` and parameterised SQLAlchemy Core/ORM |
| CORS | Restricted to `FRONTEND_URL` (+ localhost only in dev/testing); `allow_credentials=True` with explicit origins (not `*`) |
| Security headers | `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`; `Cache-Control: no-store` on API; **HSTS in production** |
| Rate limiting | DB-backed sliding window (multi-replica safe); login throttling per-account **and** per-IP; dedicated tests pass |
| Secrets management | `SecretStr` masks secrets in logs/reprs; `backend/.env` is git-ignored (`backend/.gitignore`); `.env.example` uses `change-me…` placeholders the config validator **actively rejects** |
| API docs | `/docs`, `/redoc`, `/openapi.json` disabled in production |
| Sensitive logging | Email bodies (verification tokens) never logged by SMTP/memory backends; config errors never echo secret values |

No evidence a user can reach another user's or another department's restricted data (enforced centrally + covered by `test_permissions.py` / `test_isolation.py`).

---

## 10. Error Handling & Application Stability

**Verdict: PASS.**

- Central exception handlers map domain errors to stable HTTP codes with a consistent error envelope; unexpected exceptions are logged (with request id) and returned without leaking internals.
- Request-context middleware adds a request id, timing, and security headers to **every** response including errors.
- DB: `get_db` rolls back on exception and always closes; `pool_pre_ping` + `pool_recycle` handle dropped/stale connections; health endpoint returns 503 when the DB is unavailable.
- Frontend: single refresh-in-flight guard prevents 401 stampedes; session-expired handler centralised. (Frontend error boundaries NOT VERIFIED in-browser here.)

---

## 11. Testing Results (EXECUTED)

**Verdict: PASS (backend). Frontend/desktop test execution NOT performed here — covered by CI.**

- **Backend:** `pytest` → **680 passed, 1 skipped, 0 failed** in 266 s against **real PostgreSQL 16** (not SQLite, not mocks). 57 test files; 586 test functions expanding to 680 collected cases.
- **The 1 skip** is `test_backup_restore_integration.py` — opt-in, requires `BACKUP_TEST_DATABASE_URL` to a disposable server (correctly skipped by design, not a gap).
- Tests use a real DB with **per-test transaction rollback** (DB left pristine); they are **not** mock-only — they exercise real routes, services and SQL.
- **`alembic check`: FAIL** (ISSUE-01).
- **CI (`.github/workflows/ci.yml`)** independently runs: backend pytest against a `postgres:16` service, frontend typecheck+lint+vitest+build (Node 20), desktop `.NET 10` build+test on `windows-latest`. **Note:** CI does **not** run `alembic check`, which is why the drift is uncaught.

---

## 12. Deployment Readiness

**Verdict: PARTIALLY READY — config is strong; a real deploy was not performed and ISSUE-02 (uncommitted code) applies.**

| Check | Result |
|---|---|
| Backend prod start | Dockerfile `CMD exec uvicorn … --host 0.0.0.0 --port ${PORT:-8000}` (PID 1, graceful SIGTERM); non-root `appuser`; multi-stage; pinned `python:3.13-slim` |
| Migrations runnable in deploy | PASS (dry-run to head succeeded); Railway `preDeploy: alembic upgrade head` is **staging-only** (production never auto-migrates from IaC) |
| Env vars documented | PASS at deployment level — `infrastructure/railway/ENVIRONMENT.md` + `staging.env.template` document LiveKit/SMTP/MFA/screen-share/email vars. `backend/.env.example` is a minimal subset (ISSUE-03) |
| No localhost in prod config | PASS — prod URLs come from env; only dev fallbacks reference localhost |
| CORS origins | PASS — restricted to `FRONTEND_URL` in non-dev |
| Secrets not committed | PASS — `backend/.env` git-ignored; `.dockerignore` excludes `.env*`, tests, docs, caches |
| Health check | PASS — `/api/v1/health` does a real DB `SELECT 1` → 503 on failure; Railway healthcheck wired for backend; nginx `/healthz` for frontend SPA |
| Docker (frontend) | PASS — `frontend/admin-dashboard/Dockerfile` + `nginx.conf` (SPA `try_files` fallback, `/healthz`) |
| CI/CD | PASS — CI on every push/PR; staging deploy is manual, gated behind a reviewer-approved GitHub Environment |
| Railway IaC | Present and uses the new supported format — **but** `source: github("GITHUB_OWNER/REPO")` is a **placeholder slug** that must be set before deploy (ISSUE-07) |
| Actual deployment performed | **NO — NOT VERIFIED.** Deployment success is not claimed |

---

## 13. Performance Assessment

**Verdict: PASS (no blocking concerns).**

- No N+1 in hot paths (aggregations use SQL `GROUP BY`/`IN`; eager-loading where needed).
- Pagination capped (`page_size ≤ 100`) at the dependency layer.
- Connection pooling tuned with `pool_pre_ping`.
- API responses marked `no-store` (correct for per-user data).
- **NOT VERIFIED here:** frontend bundle size, render performance, and real concurrent-load behaviour (require a browser / load test). Low-frequency platform-super-admin reports contain result-set loops that are acceptable at expected org counts but worth revisiting if tenant counts grow large.

---

## 14–16. Issues (Critical / Major / Minor / Missing)

**CRITICAL: none. HIGH: none.**

| ID | Severity | File / area | Root cause | Impact | Recommended fix | Verification |
|---|---|---|---|---|---|---|
| **ISSUE-01** | MEDIUM | `app/models/security.py` (`email_verification_tokens`, `password_reset_tokens`, `mfa_recovery_codes`) vs their migrations | `user_id` declared with both `index=True` **and** an explicit `Index("ix_*_user", …)`; migrations created only the named index. ORM metadata also expects a differently-named unique constraint on `token_hash` | `alembic check` fails; `--autogenerate` would emit a spurious migration; drift between models and real schema. **Functionally harmless** (uniqueness + a user_id index both exist) | Remove the redundant `index=True` on those three `user_id` columns (keep the explicit `Index`), **or** add the implicit indexes in a new migration; then add `alembic check` as a CI step | Re-run `alembic check` → "No new upgrade operations detected"; CI green |
| **ISSUE-02** | MEDIUM (release-blocking by state) | Working tree on `phase-c4-mfa-enforcement` | Virtual-office (rooms/chat/presence), notifications, and MFA-C4 code is **uncommitted** — 34 modified + 66 untracked (20 backend modules + frontend pages/services/components) | CI, code review, and any deploy only see committed code; the audited functionality is not in version control or any built artifact | Commit the working tree in reviewed chunks and merge the branch; ensure CI passes on the committed result **before** deploy | `git status` clean; CI green on the merge commit |
| **ISSUE-03** | LOW | `backend/.env.example` | Minimal subset — omits `LIVEKIT_*`, `EMAIL_*`/`SMTP_*`, `MFA_ENCRYPTION_KEY`, `SCREEN_SHARE_*`, `REQUIRE_EMAIL_VERIFICATION`, `DB_POOL_*` | A dev enabling LiveKit/email from `.env.example` alone would miss required keys (full reference exists in `ENVIRONMENT.md`) | Add the feature keys as commented entries + a pointer to `infrastructure/railway/ENVIRONMENT.md` | New dev can enable each feature from `.env.example` alone |
| **ISSUE-04** | LOW | `app/core/config.py` + `integrations/email.py` | `REQUIRE_EMAIL_VERIFICATION=True` default with `EMAIL_BACKEND="console"` default | A production deploy that forgets SMTP delivers verification links only to server logs → new users cannot self-verify → cannot log in | Add a fail-closed validator: refuse to start when `is_production and REQUIRE_EMAIL_VERIFICATION and EMAIL_BACKEND=="console"` | App refuses to start in that misconfiguration |
| **ISSUE-05** | LOW | `README.md` ("Not built yet") | Doc drift — claims Docker/nginx/CI/infrastructure are empty | Misleads readers; Docker (backend+frontend), nginx.conf, CI workflows, Railway IaC and backup units now exist (macOS stubs remain accurately "empty") | Update the README status table | README matches tree |
| **ISSUE-06** | LOW (info) | `backend/requirements.txt` | Pins `httpx2==2.16.0` (an obscure fork) instead of canonical `httpx`; works only via an import shim that satisfies Starlette's `TestClient` | Non-standard supply-chain dependency; could break on a future Starlette/httpx change | Replace with canonical `httpx` (pinned) unless `httpx2` is deliberately required; document the reason if kept | `pip install -r requirements.txt` + full suite still green |
| **ISSUE-07** | LOW | `.railway/railway.ts` | `source: github("GITHUB_OWNER/REPO")` placeholder | IaC not deploy-ready as-is | Set the real repo slug before `railway config apply` | `railway config plan` resolves the repo |
| **ISSUE-08** | LOW (info) | `shared/api-contracts/`, `shared/event-schemas/` | Empty (`.gitkeep` only) | Implies an enforced shared-contract layer that does not exist | Populate with real contracts or remove the dirs | Dirs either contain contracts or are gone |
| **OBS-09** | INFO | `services/tokenStore.ts` | Tokens in memory only (deliberate XSS hardening) | Every full page reload / tab close forces re-login | Accept as a security trade-off, or add HttpOnly-cookie auth later if UX requires persistence | N/A (by design) |

---

## 17. Recommended Fixes (priority order)

1. **Commit & merge the working tree** (ISSUE-02), then confirm CI is green on the merge commit — nothing else is real until this is done.
2. **Resolve the schema drift** (ISSUE-01): drop the duplicate `index=True` on the three `user_id` columns (or add the implicit indexes via a new migration) and **add `alembic check` to CI** so drift can never regress silently.
3. **Harden email-verification config** (ISSUE-04) with a production fail-closed validator.
4. **Round out `.env.example`** (ISSUE-03), **update the README** (ISSUE-05), **set the Railway repo slug** (ISSUE-07).
5. **Decide on `httpx2`** (ISSUE-06) and **tidy `shared/`** (ISSUE-08).
6. **Then perform the legs this audit could not:** a real **staging deploy**, **browser E2E** of admin + employee flows (including LiveKit rooms/screen share with two clients), and a **desktop `dotnet test`/build** run.

---

## 18. Production Readiness Decision

**FINAL STATUS: `PARTIALLY READY`.**

Rationale, stated honestly against the evidence:

- The **committed backend core is production-grade**: strong security, clean architecture, a genuinely-passing 680-test suite against real PostgreSQL, clean linear migrations that build a 39-table schema from scratch, fully-connected FE↔BE routing (96/96), and solid deployment scaffolding (Dockerfiles, CI, Railway IaC, health checks). On its own that core would be `READY WITH MINOR ISSUES`.
- It is **not** `PRODUCTION READY` overall because: (a) the **audited feature set is uncommitted** (ISSUE-02) — so no built/deployed artifact contains it; (b) there is **real schema drift** that breaks `alembic check` (ISSUE-01); and (c) three legs the audit rules require for a "ready" call — a **real deployment**, **in-browser E2E**, and the **Windows desktop build/test** — were **not performed in this environment** and therefore cannot be claimed.

**Path to `PRODUCTION READY`:** complete fixes 1–4 above, then execute a staging deploy + browser E2E + desktop build/test. None of the outstanding items is a deep architectural problem; they are commit/merge, a small drift fix, and the runtime verifications that require Windows/a browser/a live environment.

---

*Prepared without modifying any source file. Backend results above were produced by executing migrations and the test suite against a real PostgreSQL 16 instance; all items that could not be executed in this environment are explicitly marked NOT VERIFIED rather than assumed.*
