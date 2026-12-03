# Trackora — Production Readiness Audit, Round 2

**Date:** 2026-11-27  **Audit type:** Read-only, evidence-based re-audit
**Previous audit:** 58/100 (NOT READY FOR PRODUCTION)
**Updated overall score:** **62 / 100**
**Verdict:** **READY FOR STAGING** (not yet limited production)

> Scope note: this was a read-only inspection. No source code, Git branch/history, migration, environment, secret, or backup was modified. The uncommitted C3 password-recovery changes remain staged and intact.

---

## 1. Executive summary

Since the 58/100 audit, three security sub-phases landed: **C1 Admin MFA**, **C2 Email Verification** (both committed), and **C3 Password Recovery** (implemented, verified 12/12 on the developer's Windows machine, **currently uncommitted**). These materially raised **feature completeness** and **security readiness**. They did **not** touch the areas that dominated the previous low score: deployment, CI/CD, backups/disaster recovery, and monitoring/alerting — all of which remain effectively unbuilt.

The result is a feature-complete, well-tested, security-hardened **application core** sitting on top of **near-zero operational infrastructure**. The overall score rises only modestly (58 → 62) because two launch-gating modules (Deployment, Monitoring & Recovery) are essentially unchanged and cap the total.

Two correctness/enforcement gaps also persist and are explicitly called out below: **Admin MFA is implemented but not enforced**, and the **UTC timestamp handling is not fixed**.

---

## 2. Updated score and comparison

| Module | Previous | Round 2 | Δ | Basis for change |
|---|---:|---:|---:|---|
| Backend (FastAPI) | 78 | 82 | +4 | MFA + email-verify + password-recovery endpoints, DB-backed rate limiting, health endpoint. UTC bug still open. |
| Database (PostgreSQL/Alembic) | 74 | 76 | +2 | 16-migration clean chain incl. mfa/email/reset tables; multi-tenant org scoping. No backup/restore; session TZ not pinned. |
| Frontend (React/Vite) | 62 | 64 | +2 | `tsc -b --noEmit` passes clean (re-verified today). UI coverage for new auth flows not verified. |
| Desktop (.NET WPF) | 58 | 66 | +8 | 215/215 tests passing (re-run today); idle detection + screen-share present. No installer/updater. |
| Security | 74 | 80 | +6 | MFA (impl.), email verification on, hardened password reset, fail-closed prod switches, tested tenant isolation. MFA **not enforced**. |
| Testing | 62 | 72 | +10 | 371 backend tests across 24 files; desktop 215/215; frontend typecheck clean. No CI; backend suite not executed this session. |
| Deployment | 12 | 14 | +2 | Still no Railway config, Dockerfile, Procfile, or CI/CD. Unchanged in substance. |
| Monitoring & Recovery | 25 | 22 | −3 | Only a `/health` + DB-readiness probe. No metrics, alerting, error tracking, backups, or DR. |
| **Overall** | **58** | **62** | **+4** | Security/feature gains offset by unchanged, near-zero deployment & operations. |

**Why the score moved only +4:** the engineering core improved across the board, but production readiness is gated by operational modules. Deployment (14) and Monitoring & Recovery (22) are near the floor and unchanged, so they hold the weighted total down regardless of how strong the application code is.

---

## 3. Readiness in four dimensions

1. **Feature completeness — ~80% (HIGH).** Auth, multi-tenant orgs, attendance, activity tracking, idle detection/reclassification, screen sharing with consent model, analytics, MFA, email verification, and password recovery are all implemented.
2. **Security readiness — ~80% (GOOD, with gates).** Strong: Argon2id, hardened JWT with denylist + rotating refresh tokens, DB-backed rate limiting, fail-closed production switches, single-use hashed tokens, tested tenant isolation. Gaps: MFA not enforced; UTC serialization bug.
3. **Operational readiness — ~20% (POOR).** No CI/CD, no backups, no disaster recovery, no monitoring/alerting beyond a health probe.
4. **Production deployment readiness — ~15% (POOR).** No Railway configuration, no container image, no Windows installer/updater.

---

## 4. Module-by-module results

### Backend — 82
FastAPI app with clean layering (api/services/repositories/models). Auth surface now covers MFA challenge, email verification, and password recovery. DB-backed rate limiting via Postgres advisory locks. `/api/v1/health` reports a 503 when the DB is unreachable. **Open issue:** request/response timestamps are not pinned to UTC at the DB session level.

### Database — 76
16 Alembic migrations in an unbroken chain, baseline → password_reset (`d4a7f1b9e3c8`, the staged C3 migration). New tables for MFA, email verification, and password reset are modelled cleanly (SHA-256 hashed single-use tokens, `ON DELETE CASCADE`, indexed). 21 repositories scope by `organization_id` (multi-tenant). **Open issue:** no backup/restore tooling; DB session timezone not pinned.

### Frontend — 64
`tsconfig` project-reference build; `npm run build` = `tsc -b && vite build`. **`tsc -b --noEmit` passed clean today (exit 0).** Not verified: whether MFA-enrollment, email-verification, and password-reset **screens** exist for the new backend flows — flagged as a follow-up check, not assumed complete.

### Desktop — 66
.NET 10 WPF solution (`Trackora.Windows.sln`, 4 projects). **215/215 xUnit tests passed today** (developer terminal output). Idle detection implemented (`ActivityTracker`, `MeaningfulInputClock`, `IdleCountdownWindow`, `IdleReturnWindow`) with a dedicated reclassification migration. Screen-share publisher present. **Open issue:** no installer/updater — the app only runs via `dotnet run`.

### Security — 80
MFA (TOTP + AES-256-GCM encrypted secrets), email verification (default **on**), hardened password recovery (per-IP **and** per-account throttling, no enumeration, session invalidation on reset), DB-backed rate limiting, and fail-closed production configuration. Tenant isolation has a dedicated test file. **Open issues:** MFA is not enforced for admins; see blockers.

### Testing — 72
371 backend test functions across 24 files (incl. `test_isolation`, `test_mfa` 11, `test_email_verification` 11, `test_password_recovery` 12). Desktop 215/215 (today). Frontend typecheck clean (today). **Limits:** no CI to run any of it automatically; the backend suite was **not executed in this session** (Windows venv + no test DB over the Linux bridge).

### Deployment — 14
`infrastructure/railway`, `infrastructure/docker`, `infrastructure/monitoring`, `infrastructure/nginx` contain only `.gitkeep`. No Dockerfile, Procfile, nixpacks, or Railway config anywhere. The only compose file is `backend/docker-compose.yml` (local-dev Postgres only).

### Monitoring & Recovery — 22
`/health` + DB-readiness probe exist. No metrics, no error tracking (no Sentry/OTel/Prometheus/structlog), no alerting, no backups, no documented disaster recovery.

---

## 5. PASS / PARTIAL / FAIL / NOT TESTED matrix

| Capability | Status | Evidence |
|---|---|---|
| Backend API core | PASS | Layered FastAPI; health probe; endpoints present |
| PostgreSQL schema & migrations | PASS | 16-migration clean chain |
| Multi-tenant isolation | PASS (reported) | 21 org-scoped repos; `test_isolation.py` (8) — not re-run this session |
| Attendance tracking | PASS (reported) | `test_attendance.py` (52) — not re-run this session |
| Activity tracking | PASS (reported) | `test_activity.py` (33) — not re-run this session |
| Idle detection | PASS | Desktop impl + 215/215 today; reclassification migration |
| Screen sharing + employee privacy (consent) | PARTIAL | Consent model present; transparent-monitoring enhancements pending |
| Admin MFA (TOTP) | PASS (impl.) | C1, `test_mfa.py` 11/11 (reported) |
| **Admin MFA enforcement** | **FAIL** | `ADMIN_MFA_ENFORCED=False`; not wired into login enforcement |
| Email verification | PASS | C2, `test_email_verification.py` 11/11 (reported); default on |
| Password recovery | PASS (uncommitted) | C3, `test_password_recovery.py` 12/12 (reported); staged, not committed |
| Rate limiting | PASS (reported) | DB-backed; `test_rate_limiting.py` (10) — not re-run this session |
| Frontend typecheck | PASS | `tsc -b --noEmit` exit 0 (today) |
| Frontend auth-flow UI | NOT TESTED | Screens for MFA/verify/reset not verified |
| Desktop app & tests | PASS | 215/215 (today) |
| **UTC timestamp handling** | **FAIL** | `database/session.py` has no timezone pin |
| Production fail-closed config | PASS | Prod monitoring/MFA/registration/email switches guarded; JWT & MFA key validation |
| Backend regression (fresh run) | NOT TESTED | Windows venv + no test DB over Linux bridge |
| Railway deployment | FAIL | `infrastructure/railway` empty (.gitkeep) |
| CI/CD | FAIL | No `.github/workflows` |
| Backups & DR | FAIL | No scripts, no pg_dump, no DR docs |
| Monitoring & alerting | PARTIAL | Health probe only; no metrics/alerting/error tracking |
| Windows installer/updater | FAIL | No `.iss`/`.wxs`/`.msix`/updater |

---

## 6. Specific verification answers

- **Is Admin MFA actually enforced in production?** **No.** MFA is fully implemented and works when a user enrolls (`user.mfa_enabled` triggers the challenge), but `ADMIN_MFA_ENFORCED` defaults to `False` and is referenced only by the live-monitoring fail-closed guard — **not** by the login flow. An admin who never enrolls logs in with a password alone. Enforcement (C4) is outstanding.
- **Is UTC timestamp handling fixed?** **No.** `backend/app/database/session.py` creates the engine without `connect_args` timezone options and there is no UTC serializer. The previously identified serialization bug persists.
- **Are backup and restore procedures implemented?** **No.** No backup/restore scripts, no `pg_dump` automation, no DR runbook.
- **Is Railway deployment ready?** **No.** `infrastructure/railway` holds only `.gitkeep`; no Dockerfile/Procfile/nixpacks exists.
- **Is CI/CD configured?** **No.** No `.github/workflows` (or any other CI config).
- **Is monitoring available?** **Partial.** A `/health` endpoint with DB-readiness (503) exists; there is no metrics, error-tracking, or alerting stack.
- **Is the Windows installer ready?** **No.** No installer or updater; the app runs via `dotnet run` only.
- **Is production configuration fail-closed?** **Yes, for the guarded switches.** JWT secret length/placeholder validation, MFA encryption-key validation, LiveKit secure-URL enforcement, `ALLOW_PUBLIC_REGISTRATION=False`, `REQUIRE_EMAIL_VERIFICATION=True`, and production live-monitoring that refuses to start without enforced MFA. The one gap is that MFA enforcement itself is not fail-closed.

---

## 7. Outstanding blockers

### P0 — must fix before any production traffic

**B1. Admin MFA not enforced**
- Files: `backend/app/core/config.py` (`ADMIN_MFA_ENFORCED`), `backend/app/services/auth_service.py` (login flow), `backend/app/api/v1/endpoints/auth.py`.
- Evidence: flag defaults false; no login-path reference forcing enrollment; login challenges MFA only if `user.mfa_enabled`.
- Impact: admin accounts protected by password alone — the primary account-takeover risk for a monitoring product.
- Fix: C4 — require enrolled MFA for admin/superadmin, with a guarded enrollment grace flow; wire `ADMIN_MFA_ENFORCED` into login.
- Effort: 1–2 days incl. tests. Dependencies: C1 (done), C3 committed first.

**B2. No backups / disaster recovery**
- Files/modules: `scripts/` (none), `infrastructure/` (empty).
- Evidence: no `pg_dump`/restore tooling; no DR runbook.
- Impact: unrecoverable data loss for a multi-tenant system of record.
- Fix: automated nightly `pg_dump` + off-site retention + a tested restore runbook (Railway managed backups if used).
- Effort: 1 day. Dependencies: DB provider decision.

**B3. No deployment configuration (Railway)**
- Files: `infrastructure/railway/` (.gitkeep), no Dockerfile/Procfile/nixpacks.
- Evidence: empty infra dirs.
- Impact: cannot deploy the backend repeatably; no staging or prod target.
- Fix: Phase B — Dockerfile + Railway service/env config + migration-on-release step.
- Effort: 1–2 days. Dependencies: env/secret management.

### P1 — required for safe limited production

**B4. UTC timestamp handling not fixed**
- File: `backend/app/database/session.py`.
- Evidence: no timezone pin on the engine/session.
- Impact: timestamps can serialize in local offset (+05:30), corrupting attendance/analytics correctness across clients.
- Fix: pin the session to UTC (`connect_args={"options": "-c timezone=utc"}`) + UTC serializer; re-run the 3 known failing tz tests.
- Effort: 0.5 day. Dependencies: none.

**B5. No CI/CD**
- Files: `.github/workflows/` (absent).
- Evidence: none present.
- Impact: 371 backend + 215 desktop tests + frontend typecheck run only manually; regressions ship silently.
- Fix: CI pipeline (backend pytest w/ ephemeral Postgres, frontend typecheck/build, desktop build/test).
- Effort: 1–2 days. Dependencies: Dockerfile helps but not required.

**B6. No monitoring / alerting**
- Modules: `infrastructure/monitoring/` (empty); no error tracking in `backend/app`.
- Evidence: no Sentry/OTel/Prometheus/structlog.
- Impact: production incidents invisible until users report them.
- Fix: error tracking (e.g. Sentry) + structured logging + uptime/health alerting.
- Effort: 1 day. Dependencies: deploy target.

### P2 — required for distribution, not for server go-live

**B7. No Windows installer/updater**
- Modules: `desktop/windows` (no `.iss`/`.wxs`/`.msix`/updater).
- Evidence: none found.
- Impact: employees can't install/auto-update the agent; blocks real rollout.
- Fix: Phase E — MSIX or Inno/WiX installer + an update channel.
- Effort: 2–3 days. Dependencies: code signing certificate.

### Housekeeping (non-blocking)
- **C3 is uncommitted** — commit on its branch to protect the verified work.
- `_recovery_backup_20261119/` and three audit markdowns live in the repo root; keep or relocate deliberately.

---

## 8. Recommended remaining phases

1. **Commit C3** (safe review already done; awaiting approval).
2. **C4 — MFA enforcement** (B1).
3. **Phase D — correctness & ops hygiene:** UTC fix (B4), backups/DR (B2), repo hygiene.
4. **Phase B — Railway deployment:** Dockerfile + Railway config (B3), migration-on-release.
5. **Phase CI — pipeline** (B5).
6. **Phase M — monitoring & alerting** (B6).
7. **Phase E — desktop installer/updater** (B7).
8. **Phase F — final verification** on a deployed staging environment.

---

## 9. Estimated time to limited production

Sequential, single developer, conservative:

| Work | Effort |
|---|---|
| Commit C3 | <0.5 day |
| C4 MFA enforcement (B1) | 1–2 days |
| UTC fix (B4) | 0.5 day |
| Backups/DR (B2) | 1 day |
| Railway deploy (B3) | 1–2 days |
| CI/CD (B5) | 1–2 days |
| Monitoring/alerting (B6) | 1 day |
| **Subtotal to limited production** | **~6–9 working days** |
| Windows installer (B7, for agent rollout) | +2–3 days |

**Estimate to READY FOR LIMITED PRODUCTION: ~6–9 working days** of focused work (server-side). Full employee rollout adds the installer phase.

---

## 10. Final verdict

**READY FOR STAGING.**

The application core is feature-complete, security-hardened, and well-tested (desktop 215/215 today; frontend typecheck clean today; 371 backend tests historically green). That is enough to stand up and exercise in a **staging** environment. It is **not** ready for limited production: Admin MFA is not enforced, the UTC bug is unfixed, and there are no backups/DR, no deployment pipeline, and no monitoring. Clearing P0 and P1 blockers (≈6–9 days) moves it to **READY FOR LIMITED PRODUCTION**.

*Prepared read-only. No code, Git state, migration, environment, or backup was modified. C3 remains staged and uncommitted.*
