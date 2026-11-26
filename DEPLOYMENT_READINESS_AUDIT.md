# Trackora — Production Deployment Readiness Audit

**Target:** Public SaaS launch on Railway
**Date:** 2026-11-26
**Scope:** Read-only audit. No source code, database records, or business logic were changed. Nothing was deployed.

---

## 0. How to read this report

- **PASS** — verified by inspection, and by a build/test where noted.
- **UNVERIFIED** — could not be run in the audit environment (a Linux VM with no .NET SDK, no backend venv, and no access to the Postgres container, which runs under Docker on the Windows host). These need running on your own machine/CI.
- **BLOCKER / FIX / NOTE** — severity of each gap.

What was actually executed in this audit:

| Check | Result |
|---|---|
| Frontend TypeScript production typecheck (`tsc -p tsconfig.app.json --noEmit`) | **PASS (exit 0)** |
| Frontend Vite production bundle (`vite build`) | **UNVERIFIED** — fails here only because `node_modules` were installed on Windows (missing `@rolldown/binding-linux-x64-gnu`). Not a code defect. Must be run on Windows or Linux CI. |
| Backend tests (`pytest`) | **UNVERIFIED here** — needs Python 3.13+, backend deps, and a migrated Postgres DB, none available in the audit VM. Your last recorded run had failures; re-run on CI (see §3). |
| Desktop build/tests (`dotnet`) | **UNVERIFIED here** — no .NET SDK in the audit VM. You reported `dotnet test` = 215 passed on your Windows machine on 26 Nov; treat that as your source of truth. |

---

## 1. Current production readiness status

**Overall: NOT READY for public launch. Estimated 60–70% of application code is production-grade; deployment infrastructure is ~0% and there are 3 security/config blockers.**

The application layer is genuinely well built: clean config validation, DB-backed auth (JWT denylist, rotating refresh tokens, token versioning), strict organization scoping, security headers, a real DB health check, and careful LiveKit secret handling. The gaps are not in the core code — they are in deployment packaging, a monitoring-default that violates your own stated rule, a suspicious dependency, and the absence of any Railway/Docker/CI assets.

---

## 2. Critical blockers (must fix before any public deploy)

### BLOCKER 1 — No deployment infrastructure exists
`infrastructure/docker`, `infrastructure/nginx`, `infrastructure/railway`, `infrastructure/monitoring` all contain only `.gitkeep`. There is **no Dockerfile, no `railway.json`/`Procfile`/`nixpacks.toml`, no CI workflow** (`.github` is absent). `backend/docker-compose.yml` is local-dev Postgres only. Nothing can be deployed to Railway as-is. See §4–§6 for exactly what to add.

### BLOCKER 2 — Production admin screen monitoring is ON by default, with no MFA gate
- `LIVE_MONITORING_DIRECT_ALLOWED` defaults to **`True`** (`backend/app/core/config.py`).
- The config comment claims it "Must stay False in production until MFA for administrators exists (enforced below)." **That enforcement does not exist.** There is no MFA anywhere in the backend (the only occurrence of the string "MFA" is that comment).
- `app/services/live_monitoring.py` confirms direct mode is gated **only** by that boolean: *"No organization authorization, notice period or extra policy acceptance is needed."* So with defaults, any ADMIN can start a silent-to-consent, no-approval live view of any employee with just a reason string.
- This directly violates your instruction *"Do not enable production screen monitoring."*

**Fix:** set `LIVE_MONITORING_DIRECT_ALLOWED=False` in the production environment for launch (config-only, no code change). Longer term, implement admin MFA before ever enabling it, and make the code actually refuse direct mode in production without MFA rather than relying on a comment.

### BLOCKER 3 — Suspicious / incorrect HTTP dependency
`backend/requirements.txt` pins **`httpx2==2.16.0`**. The standard package is `httpx`. `httpx2` is **not imported anywhere** in `app/` or `tests/`, yet the test suite uses `fastapi.testclient.TestClient`, which **requires the real `httpx`**. This is at best a wrong/placeholder pin and at worst a supply-chain (typosquat) risk on a public repo.

**Fix (pending your approval):** replace `httpx2==2.16.0` with a known-good `httpx` (e.g. a current 0.27/0.28 line compatible with your FastAPI), and re-run `pytest`. Verify every pin resolves from PyPI before the first Railway build.

---

## 3. Issues that must be fixed before launch (high priority, not full blockers)

1. **No general rate limiting.** Only login is throttled (per-account + per-IP, DB-backed, 429 + lockout — good). `POST /auth/register`, `POST /activity/events`, and `POST /screen-share/direct` have no rate limit. With public registration on, `/register` allows unlimited tenant creation. Add IP-based limits (e.g. `slowapi`/Redis, or Railway edge limits) on register and other unauthenticated/abusable routes.
2. **`ALLOW_PUBLIC_REGISTRATION` defaults to `True`.** Every public sign-up creates a brand-new organization + ADMIN. For a controlled public launch, decide deliberately: keep on (and rate-limit + add email verification + a CAPTCHA) or set `False` and onboard tenants yourself. There is currently **no email verification** on registration.
3. **`TRUSTED_PROXY_HOPS` must be set for Railway.** It defaults to `0`, meaning per-IP login throttling keys on the socket peer. Behind Railway's proxy, that is the edge, so **all users would share one IP** and hit shared lockouts. Set it to the correct hop count (typically `1`) in production, or per-IP throttling is both ineffective and self-DoSing.
4. **`init_db()` never creates tables** (by design — Alembic owns schema) and **refuses to start in production if the DB is unreachable.** Therefore migrations must run *before* the API boots, and the DB must be reachable at boot. Your release process must guarantee ordering (see §7–§8).
5. **Git hygiene for a public repo.** Tracked in git: `_recovery_backup_20261119/` (a full second copy of source, including an old `LiveMonitoringPage.tsx`), a binary `desktop/windows/Trackora.Desktop/native/livekit_ffi.dll`, and `_recovery_backup_.../SHA256SUMS.txt`. No real secrets are committed (`.env.example` only, and `.gitignore` correctly excludes `.env.*`), but the backup folder and tracked binaries should be removed from the repo (and history) before it goes public.
6. **Desktop installer & updater do not exist.** `Trackora.Updater` is an empty folder (`.gitkeep`); there is no `.iss`/`.wixproj`/`.msix`/ClickOnce config; the README states "no installer yet." This does not block the **web** SaaS launch, but employees cannot be given a real installer or auto-updates yet (see §13–§14).

---

## 4. Recommended Railway service architecture

Four Railway services in one project/environment:

1. **Postgres** — Railway's managed PostgreSQL plugin (provides `DATABASE_URL`). Enable automated backups.
2. **backend** (FastAPI) — Dockerfile build; runs migrations then Uvicorn; health check at `/api/v1/health`; publicly exposed (gets a `*.up.railway.app` URL).
3. **frontend** (React/Vite static) — built with `VITE_API_BASE_URL` pointing at the backend's Railway URL, served as static files (Caddy/nginx or Railway static). Vite bakes env **at build time**, so this is a build-time variable, not runtime.
4. **(Later) migration job** — optional one-off/release command if you prefer migrations as a separate step rather than in the backend start command.

LiveKit Cloud stays external (not a Railway service); the backend holds its secret and mints short-lived tokens. A Redis service is recommended if you adopt `slowapi`-style distributed rate limiting across multiple backend replicas.

```
Internet → Railway edge (TLS)
   ├── frontend (static)  ──calls──►  backend (FastAPI)  ──►  Postgres (managed)
   └── admin browser / desktop app ──►  backend  ──mints tokens──►  LiveKit Cloud (wss)
```

---

## 5. Required environment variables

**Backend (set in Railway → backend service):**

| Variable | Required | Notes |
|---|---|---|
| `ENVIRONMENT` | yes | `production` |
| `SECRET_KEY` | yes | long random |
| `JWT_SECRET_KEY` | yes | ≥32 chars (≥64 for HS512); app refuses `change-me*` and short keys |
| `JWT_ALGORITHM` | no | default `HS256` |
| `DATABASE_URL` | yes | must start `postgresql`; use `postgresql+psycopg://…`. Map from Railway's provided URL. |
| `FRONTEND_URL` | yes | the frontend's Railway URL (drives CORS allow-list) |
| `TRUSTED_PROXY_HOPS` | yes | set to Railway's proxy hop count (likely `1`) |
| `ALLOW_PUBLIC_REGISTRATION` | yes | `true`/`false` — decide per §3.2 |
| `LIVE_MONITORING_DIRECT_ALLOWED` | yes | **`false`** for launch (BLOCKER 2) |
| `LOG_LEVEL` | no | default `INFO` |
| `ACCESS_TOKEN_EXPIRE_MINUTES` / `REFRESH_TOKEN_EXPIRE_DAYS` | no | sensible defaults exist |
| `LOGIN_MAX_ATTEMPTS*`, `LOGIN_LOCKOUT_MINUTES` | no | defaults fine |
| `DB_POOL_SIZE` / `DB_MAX_OVERFLOW` / `DB_POOL_TIMEOUT` / `DB_POOL_RECYCLE` | no | tune per §10 |
| `LIVEKIT_URL` / `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` | if using live view | all-or-nothing; `wss://` required outside dev; secret ≥32 chars |

**Frontend (build-time, set before `vite build`):**

| Variable | Notes |
|---|---|
| `VITE_API_BASE_URL` | e.g. `https://trackora-backend.up.railway.app/api/v1` |
| `VITE_WS_BASE_URL` | `wss://…/ws` if websockets are used |
| `VITE_APP_NAME`, `VITE_APP_VERSION` | optional |

No secrets belong in any `VITE_*` variable (confirmed none are in the source today).

---

## 6. Dockerfiles and build/start commands needed

None exist yet. Suggested shapes (to create after approval — not written during this audit):

**Backend `Dockerfile` (Python 3.13):**
- base `python:3.13-slim`
- install `requirements.txt` (after fixing BLOCKER 3)
- start command: run migrations, then serve, e.g.
  `alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- For multiple replicas, front Uvicorn with Gunicorn/Uvicorn workers; note `requirements.txt` pins plain `uvicorn` (no `[standard]`) — add `uvicorn[standard]` or `gunicorn` for production serving.
- Railway health check path: `/api/v1/health` (returns 503 when DB is down — correct behaviour).

**Frontend `Dockerfile` (multi-stage):**
- stage 1 `node:22` → `npm ci && npm run build` with `VITE_*` build args
- stage 2 static server (Caddy/nginx) serving `dist/`, SPA fallback to `index.html`

**`.dockerignore`** for both (exclude `node_modules`, `.venv`, `__pycache__`, `_recovery_backup_*`, `*.dll`).

---

## 7. PostgreSQL migration strategy

- Alembic is healthy: **12 migrations, a single linear chain, single head `f1a2b3c4d5e6`, single base** (`down_revision=None` appears exactly once). No multiple heads.
- `init_db()` deliberately never creates tables; schema is Alembic-only. So **`alembic upgrade head` must run before the API serves traffic.**
- **Recommendation:** run `alembic upgrade head` as part of the backend release/start sequence (release command or the start command shown in §6), against Railway's `DATABASE_URL`. Keep migrations forward-only in production; test each on a staging copy first.
- Caution: three of the newest migration files were untracked in git in earlier states — confirm all 12 are committed before building the image, or the deployed container will migrate to the wrong head.

---

## 8. Deployment sequence

1. Fix BLOCKER 3 (`httpx`) and commit; remove `_recovery_backup_*` and tracked binaries from the repo.
2. Add Dockerfiles, `.dockerignore`, and Railway config (§6); add CI to run `pytest` + `npm run build` on every push.
3. Create Railway project → add **Postgres** → enable backups.
4. Deploy **backend**: set all env vars (§5), `LIVE_MONITORING_DIRECT_ALLOWED=false`, `TRUSTED_PROXY_HOPS=1`. First deploy runs `alembic upgrade head` then boots. Confirm `/api/v1/health` = healthy.
5. Create the first tenant/SUPER_ADMIN (via `scripts/create_super_admin.py` run against the prod DB, or a controlled registration), then decide `ALLOW_PUBLIC_REGISTRATION`.
6. Deploy **frontend** with `VITE_API_BASE_URL` = backend URL. Verify login, dashboards, and that CORS (driven by `FRONTEND_URL`) matches the real frontend origin.
7. Configure LiveKit env only if/when you intend to use consent-based live sharing; keep direct monitoring disabled.
8. Smoke-test: register/login, RBAC per role, org isolation (two tenants cannot see each other), activity upload from the desktop app pointed at the prod URL.

---

## 9. Backup and rollback strategy

**Backups**
- Use Railway's managed Postgres automated backups; additionally schedule a periodic `pg_dump` to off-platform storage (Railway backups live with the provider). Test a restore before launch.
- There is no app-level backup tooling in the repo; do not rely on the `_recovery_backup_*` folder — it is stale source, not data.

**Rollback**
- **Code:** Railway keeps previous deploys — roll back the backend/frontend to the prior image.
- **Database:** migrations are the risk. Before a release with a destructive migration, snapshot the DB. Prefer expand/contract (backward-compatible) migrations so a code rollback doesn't strand the schema. Most Alembic `downgrade` paths exist but should be tested on staging; treat downgrades as a last resort behind a fresh backup.
- Keep access/refresh token secrets stable across rollbacks, or every user is logged out.

---

## 10. Estimated infrastructure for the initial public launch

For a small early launch (low hundreds of active employees, light concurrency):

- **Backend:** 1 service, ~0.5–1 vCPU / 512 MB–1 GB to start. `DB_POOL_SIZE=5` + `MAX_OVERFLOW=10` per replica is fine for 1–2 replicas. If you run 2+ replicas, make sure anything stateful stays DB-backed (it does today — auth throttling/denylist/refresh tokens are all in Postgres) and move rate limiting to Redis if you add it.
- **Postgres:** start at ~1 GB RAM / 1 vCPU, 10–20 GB storage. Activity events are the growth driver — watch `activity_*` table growth and add retention/rollups before it balloons.
- **Frontend:** static hosting is negligible.
- **LiveKit Cloud:** billed separately by participant-minutes; only relevant once live viewing is enabled.
- **Redis (optional):** small instance if/when you add distributed rate limiting.
- Scale trigger: watch DB connections (pool exhaustion), p95 latency on `/activity/*` and `/analytics/*`, and health-check flaps.

---

## Appendix A — What is already solid (verified by inspection)

- **Config validation** (`config.py`): refuses weak/placeholder `JWT_SECRET_KEY`, enforces key length per algorithm, requires a `postgresql` `DATABASE_URL`, LiveKit all-or-nothing with `wss://` enforcement, secrets as `SecretStr` (masked in logs).
- **Auth** (`deps.py`, `security.py`, `models/security.py`): bearer JWT with issuer/audience; **DB-backed access-token denylist** (`revoked_access_tokens`), **rotating refresh tokens** with family revocation on replay, `token_version` invalidation on password change/reset. Multi-replica safe.
- **RBAC**: `require_roles` factory; `SUPER_ADMIN/ADMIN/MANAGER/EMPLOYEE` groups; disabled user/org rejected at `require_authenticated_user`.
- **Organization isolation**: the acting org is **always** `current_user.organization_id`; no endpoint takes an org id from the client for data access. Services are constructed with the user's org.
- **Security headers** (`middleware.py`): `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, HSTS in production, `Cache-Control: no-store` on API responses, request IDs + structured request logging.
- **CORS**: origins derived from `FRONTEND_URL` (plus localhost only in dev); `allow_credentials` with an explicit origin list (not `*`).
- **Docs**: `/docs`, `/redoc`, `/openapi.json` disabled in production.
- **Health**: `/api/v1/health` executes `SELECT 1` and returns 503 on DB failure — suitable for Railway health checks.
- **LiveKit** (`integrations/livekit.py`): API secret never leaves the server; short-lived, narrowly-scoped join tokens (publisher = screen-share publish only; viewer = subscribe only); room-delete kill switch.
- **Logging**: JSON logs outside development; DB URL masking; no secrets or token bodies logged.
- **Frontend**: no secrets in client code; API base URL fully env-driven; TS production typecheck passes.

## Appendix B — Untested / unverified areas (run these on your own machine or CI)

- Backend `pytest` suite against a migrated Postgres (and after the `httpx` fix). Re-check your previously reported failures.
- Frontend `npm run build` (Vite bundle) on Windows or Linux CI with native deps installed.
- Desktop `dotnet build`/`dotnet test` (you reported 215 passing on Windows on 26 Nov).
- End-to-end CORS, websocket, and LiveKit flows against real Railway URLs.
- A real migrate-then-boot cycle and a restore-from-backup drill.
