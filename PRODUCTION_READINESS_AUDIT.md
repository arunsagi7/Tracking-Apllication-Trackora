# Trackora — Production Readiness Audit

**Scope:** Full independent audit for a public, multi-tenant SaaS launch on Railway.
**Date:** 2026-11-26
**Method:** Read-only inspection of the actual implementation plus real test execution. No source files, migrations, configs, or records were modified. Previously "completed" phases were re-verified, not assumed correct.

> **Honesty note:** results below separate what was *actually executed* from what was *inspected only* or *not testable in this environment*. A working demo is not a production-ready SaaS; this report reflects that.

---

## 1. Overall verdict

**NOT READY** for public launch. The *application core is genuinely strong and secure*, but there is **no deployment pipeline at all** (no Dockerfiles, no Railway config, no CI), **no administrator MFA**, **no email verification on public sign-up**, **no desktop installer/updater**, and a handful of correctness/hygiene issues. These are launch-blocking for a public SaaS even though most features work.

**Production readiness score: 60 / 100.**

### Scoring methodology (weighted)
| Category | Weight | Score | Notes |
|---|---:|---:|---|
| Application functionality & correctness | 20 | 16 | Features work; 1 real (minor) UTC representation bug |
| Security | 20 | 14 | Strong core; no MFA, weak password policy, no email verification |
| Data & database integrity | 15 | 12 | Excellent migrations/isolation; tz representation; no backup config |
| Testing & QA | 15 | 10 | Backend suite passes; frontend build/lint/unit + desktop E2E not CI-verified |
| Deployment readiness | 20 | 4 | Essentially nothing shippable: no Docker/Railway/CI |
| Desktop distribution | 10 | 4 | App builds & tests pass; no installer/updater |
| **Total** | **100** | **60** | |

**Final recommendation: NOT READY.** Realistic path to "READY WITH CONDITIONS" is outlined in §11 (roughly 2–4 focused phases).

---

## 2. Critical blockers (must fix before any public launch)

1. **No deployment infrastructure exists.** `infrastructure/{docker,nginx,railway,monitoring}` contain only `.gitkeep`; there is no Dockerfile, no `railway.json`/`Procfile`/`nixpacks.toml`, and no `.github` CI. `backend/docker-compose.yml` is local-dev Postgres only. Nothing can be deployed to Railway as-is.
2. **No administrator MFA.** MFA does not exist in the backend (only a config flag `ADMIN_MFA_ENFORCED`, default false). Admins — who can view employee screens and all tenant data — authenticate with password only. (Phase A correctly makes production *direct screen monitoring* fail-closed until MFA exists, so this is contained, but admin accounts themselves remain single-factor.)
3. **No email verification on public registration.** `AuthService.register` creates an organization + ADMIN immediately with no address confirmation. With `ALLOW_PUBLIC_REGISTRATION` enabled this allows tenants created with unowned emails. (Phase A set the default to **off**, which contains it, but the feature gap remains before open sign-up can be enabled.)

## 3. High-priority issues

1. **No desktop installer or auto-update.** `Trackora.Updater` is empty; no `.msix`/`.wixproj`/`.iss`/ClickOnce. Employees cannot be given a real installer or receive updates. Blocks desktop rollout (not the web app).
2. **No database backup/restore strategy in the repo.** Must rely on Railway managed backups plus an external `pg_dump`; a restore drill has not been done.
3. **Single-commit git history with 82 uncommitted changes.** The working tree has 82 pending changes (including this session's Phase A/A2 work — see §12) on top of essentially one commit. No clean, reviewable history or tags for rollback. A real release needs committed, reviewed history.
4. **Tracked large binary + backup folder in the repo.** `desktop/windows/Trackora.Desktop/native/livekit_ffi.dll` (~23 MB, a required native lib — do **not** delete; source it from a package/build step) and the whole `_recovery_backup_20261119/` snapshot are committed. Bad for a public GitHub repo; bloats clones.

## 4. Medium-priority issues

1. **UTC timestamp representation bug (confirmed).** Instants are stored correctly in UTC, but `timestamptz` values are read back and serialized in the **server's local timezone** because the DB session timezone is not pinned and there is no UTC serialization normalizer (`app/database/session.py`). On a non-UTC host, API timestamps carry the server's offset instead of UTC. Affects attendance, analytics, activity timelines, reports, screen-share audit. Low data-risk, real API-consistency bug. (Separately investigated; one-line fix proposed, awaiting approval.)
2. **Weak password policy.** `password_policy.py` requires only 8+ chars with one letter and one digit; no breach/common-password check, no block on using the email. Acceptable floor, not strong for a SaaS.
3. **No general request rate limiting beyond what Phase A2 added.** Login throttling + register/activity/screen-share limits now exist (DB-backed, multi-replica safe). Other unauthenticated or expensive endpoints still rely on per-route additions as needed.
4. **Monitoring/observability is minimal.** Structured JSON logs and request IDs exist, but there is no metrics/error-tracking integration (e.g. Sentry/OpenTelemetry export) configured for production.

## 5. Low-priority issues

1. `docs/` and CI directories are placeholders (`.gitkeep`).
2. `httpx2==2.16.0` is **legitimate** (the installed Starlette `TestClient` requires it; verified against site-packages) — an earlier audit flagged it as suspicious; that was a false positive. No action.
3. No API versioning strategy beyond the `/api/v1` prefix.
4. No rate-limit metrics surfaced (limiter failures are logged under `trackora.ratelimit` but not alerted).

---

## 6. Module-by-module implementation status

| Module | Status | Evidence |
|---|---|---|
| FastAPI backend (structure, config, startup) | **Solid** | Strong Pydantic settings validation; lifespan DB check; prod-safe docs disabling |
| Auth (JWT, refresh rotation) | **Solid** | DB-backed access-token denylist, rotating refresh tokens with family revocation, `token_version` invalidation |
| Password hashing | **Solid** | Argon2 (`RFC_9106_LOW_MEMORY`) |
| RBAC & tenant isolation | **Solid** | `require_roles`; org always from token, never client input (verified in `deps.py`) |
| Rate limiting / brute force | **Solid** (post-A2) | Login throttle + register/activity/screen-share limiters, DB-backed, advisory-lock concurrency |
| Attendance & idle rules | **Solid (code)** | Server-authoritative clock, stale-session close at local midnight; UTC representation caveat (§4.1) |
| Activity tracking (desktop pipeline) | **Solid (code)** | Active/idle + foreground app; idempotent upload; offline queue; 429-safe retry verified |
| Idle detection & countdown (desktop) | **Partial** | Code verified; live end-to-end run was blocked on policy re-acceptance (not a code bug), fixed in this session; full live pass still pending user confirmation |
| Screen sharing (consent v3 + direct v4) | **Solid** | Server-side secret, short-lived scoped LiveKit tokens, employee-visible red indicator, kill switch; direct mode off by default + fail-closed in prod |
| SUPER_ADMIN platform org management | **Present** | `platform_organizations` endpoints/service/tests (uncommitted) |
| React admin dashboard | **Solid (typecheck)** | TS production typecheck passes; build/lint/unit not CI-verified here |
| Employee web dashboard | **Present** | Part of the admin-dashboard app |
| PostgreSQL schema & migrations | **Solid** | 13 migrations, single linear head `c7e2f09a4b18`; FKs and partial indexes present |
| Deployment (Docker/Railway/CI) | **Missing** | All infra dirs empty; no CI |
| Desktop installer/updater | **Missing** | `Trackora.Updater` empty; no installer config |
| Backups/DR | **Missing** | No repo tooling; rely on Railway + pg_dump |

---

## 7. Actual test execution results

| Test suite | Status | Detail |
|---|---|---|
| **Backend `pytest`** | **PASS with known failures (EXECUTED)** | On the owner's Windows + PostgreSQL: **404 passed, 6 failed**. 2 failures were caused by this session's additions and are **fixed** (table-set test updated for `rate_limit_events`; a defaults test made env-independent) — re-run of those + the rate-limit suite: **25 passed**. The remaining **4 failures are pre-existing/environment**: 3 are the UTC representation bug (attendance ×2, analytics ×1); 1 is a screen-share test that assumes LiveKit is *not* configured while the dev `.env` has LiveKit set. |
| **New rate-limiting tests** | **PASS (EXECUTED)** | `test_rate_limiting.py` — limits, 429+Retry-After, employee isolation, offline batch, heartbeat ceiling, limiter DB fail-open, advisory-lock concurrency, pruning. |
| **Alembic migration** | **PASS (EXECUTED)** | `alembic upgrade head` applied `c7e2f09a4b18` cleanly; single head confirmed. |
| **Frontend TypeScript typecheck** | **PASS (EXECUTED)** | `tsc -p tsconfig.app.json --noEmit` → exit 0. |
| **Frontend production build (`vite build`)** | **NOT TESTED** | Fails in the audit VM only because `node_modules` are Windows-native (missing Linux rollup binary). Not a code defect. Must run on Windows/CI. |
| **Frontend lint (eslint)** | **NOT TESTED** | Did not finish within the environment's time limit. |
| **Frontend unit tests (vitest, 7 files)** | **NOT TESTED** | Windows-native `node_modules` in the audit VM. |
| **Desktop `.NET` build + tests** | **PASS (EXECUTED, reported)** | On the owner's Windows machine earlier: `dotnet test` = **215 passed, 0 failed**; Debug build succeeds. (An earlier "build failed" was a file lock from a running instance, not a code error.) |

**I am not claiming any NOT-TESTED item passes.**

---

## 8. Security findings (by severity)

**Critical:** none outstanding in code (the dangerous production screen-monitoring default was corrected and is now fail-closed).

**High:**
- No administrator MFA (single-factor admin access to all tenant data and live screen viewing).
- No email verification for public registration.
- No deployment hardening pipeline (secrets handling at deploy time, TLS, headers at the edge) because no deploy config exists.

**Medium:**
- Weak password policy (8 chars, letter+digit only).
- UTC timestamp representation inconsistency (§4.1).
- Repo hygiene: committed backup snapshot + large native DLL on a repo heading to public GitHub.

**Low:**
- Minimal production observability (no error tracking/metrics export).
- No breach-password check.

**Verified strengths (independently confirmed this audit):**
- JWT: DB-backed denylist, rotating refresh with family revocation on reuse, token-version invalidation.
- RBAC + tenant isolation: organization derived solely from the authenticated token; no endpoint accepts a client-supplied org id for data access.
- SQL injection: none found — ORM throughout; every `text()` is a static literal; the rate limiter advisory lock is parameterized (`func.hashtext`).
- CORS from `FRONTEND_URL` (not `*`); security headers + HSTS in production; API responses `no-store`.
- Secrets: `SecretStr` masking; no secrets committed to git; LiveKit secret stays server-side with short-lived, narrowly-scoped tokens.
- Brute force: DB-backed per-account and per-IP login throttling with lockout.
- Screen sharing: employee always sees a red "being viewed" indicator with viewer + reason and a Stop control; direct mode off by default and fail-closed in production.

---

## 9. Deployment readiness (Railway)

| Item | Status |
|---|---|
| Frontend deployment | **Not ready** — no build/serve config; `VITE_API_BASE_URL` must be a **build-time** var |
| Backend deployment | **Not ready** — no Dockerfile; start must run `alembic upgrade head` before serving |
| PostgreSQL | **Partially ready** — app config solid; use Railway managed PG + backups |
| Environment variables | **Documented** — strong validation; must set `ENVIRONMENT=production`, secrets, `FRONTEND_URL`, `TRUSTED_PROXY_HOPS=1`, keep `LIVE_MONITORING_DIRECT_ALLOWED=false` |
| Docker | **Missing** |
| HTTPS / custom domain | **Not configured** (Railway URLs initially; code enforces https for non-localhost) |
| CORS | **Ready** (driven by `FRONTEND_URL`) |
| Trusted proxy | **Ready but must be set** (`TRUSTED_PROXY_HOPS`) or per-IP throttling keys on the edge |
| Health checks | **Ready** — `/api/v1/health` returns 503 when DB is down |
| Logging | **Partial** — structured JSON logs; no external sink/metrics |
| CI/CD | **Missing** |
| Backups | **Missing** (config/tooling) |
| Rollback | **Partial** — Railway image rollback possible; DB rollback needs backup + expand/contract discipline |
| Resource sizing | ~0.5–1 vCPU / 512 MB–1 GB backend; ~1 vCPU / 1 GB / 10–20 GB Postgres to start; watch `activity_*` growth |

---

## 10. Missing production features
- Administrator MFA.
- Email verification + (for open sign-up) CAPTCHA/anti-abuse.
- Deployment: Dockerfiles, Railway config, CI/CD.
- Desktop installer + auto-update.
- Automated backups + tested restore.
- Production observability (error tracking, metrics, alerting).
- Activity-data retention/rollup policy (the `activity_*` tables are the main growth driver).
- Consistent UTC serialization (representation fix).

---

## 11. Recommended remediation roadmap (phased)

**Phase B — Deployment pipeline (blocker).** Dockerfiles (backend + static frontend), `.dockerignore`, Railway services, migrate-then-serve start command, health check, CI running backend `pytest` + frontend build. *Est: 2–3 days.*

**Phase C — Security hardening for launch.** Admin MFA (TOTP) + enforce it before enabling production direct monitoring; email verification for registration; strengthen password policy; add error tracking. *Est: 4–6 days.*

**Phase D — Data/representation + ops.** UTC serialization fix + regression tests (design ready); automated backups + restore drill; activity retention/rollup; repo hygiene (remove backup folder/DLL from tracking after backup; commit clean history). *Est: 2–4 days.*

**Phase E — Desktop distribution.** Signed installer (MSIX/Inno/WiX) + auto-update feed; source `livekit_ffi.dll` from a package. *Est: 3–5 days.*

**Phase F — Launch verification.** Frontend build/lint/unit + desktop E2E (idle countdown, offline recovery) green in CI; load/smoke test; security review sign-off. *Est: 2–3 days.*

Rough total to "READY WITH CONDITIONS": **~2.5–4 weeks** of focused work, Phase B + C being the gating items.

---

## 12. Uncommitted-changes inventory (audit hygiene)

The working tree has **82 uncommitted changes**. The following are **this session's work** (Phase A hardening, Phase A2 rate limiting), new files:
- `backend/app/services/rate_limiter.py`, `backend/app/api/ratelimit.py`
- `backend/migrations/versions/20261126_1600_c7e2f09a4b18_add_rate_limit_events.py`
- `backend/tests/test_rate_limiting.py`, `backend/tests/test_direct_monitoring_safeguards.py`
- `docs/security/REGISTRATION_AND_MONITORING.md`, plus edits to `config.py`, `live_monitoring.py`, `screen_share_service.py`, endpoint routers, `conftest.py`, `.gitignore`, and two test fixes.

All **other** pending changes (platform-organizations feature, various `app/` and `frontend/` edits, earlier migrations) **predate this session** and are the team's own in-progress work. A clean commit/review of the whole tree is recommended before release.

---

## 13. Final recommendation

**NOT READY** for public, multi-tenant launch today. The application is well-architected and secure at its core, and most features work and are covered by a passing backend test suite — but you cannot launch a SaaS without a deployment pipeline, you should not launch admin-privileged multi-tenant software without MFA, and open sign-up needs email verification. Complete Phases B and C (deployment + security hardening), apply the UTC fix and backups (Phase D), and you reach **READY WITH CONDITIONS**. Desktop distribution (Phase E) can follow the web launch.
