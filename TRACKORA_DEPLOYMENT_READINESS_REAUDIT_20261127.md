# Trackora — Deployment Readiness Re-Audit

**Date:** 27 November 2026 · **Type:** Fresh, evidence-based, inspection-only
**Overall:** **~62 / 100** (prev ~60) · **Staging: NOT READY** · **Production: NOT READY**

> The only movement from the prior 60 is **C4 moving from "implemented" to "verified"** (its 16 tests executed and passed on the developer's machine today). Deployment, monitoring, and backups remain at zero. No score was raised for unverified code.

---

## 1. Git state (live)
- Branch **`phase-c4-mfa-enforcement`**, HEAD **`339bfa1`** (C3). Recent: C3 `339bfa1` ← C2 `a32b17b` ← C1 `c6b231f` ← checkpoint `39d9e3f` ← `6fc446f`.
- **C4 is NOT committed** — 12 files in the working tree (9 modified + 3 new: migration, CLI, test file).
- **Frontend fixes: NOT made** — no `frontend/**` source changes since the lint run.
- **Deployment config: NONE added** — no `.github/workflows`, no Dockerfile, `infrastructure/railway` empty.
- master/checkpoint/C1/C2/C3 intact; nothing staged.

## 2. C4 status — IMPLEMENTED + EXECUTED + VERIFIED
| Question | Answer |
|---|---|
| Admin MFA enforcement implemented? | **Yes** — `require_roles(enforce_mfa=True)` on Admin/Manager/SuperAdmin deps; gate keyed on `ADMIN_MFA_ENFORCED` + `mfa_enabled` for admin roles only. |
| C4 migration present & chained? | **Yes** — `c3f9a1d7e2b4` → down_revision `d4a7f1b9e3c8` (C3); single linear head; reversible. |
| Does `trackora_test` exist? | **No** — the developer chose to run against `trackora_dev` instead (an isolated test DB was not created, as creating it needed the `postgres` superuser password). |
| Migration applied to a test DB? | Applied to **`trackora_dev`** (adds empty `mfa_reset_audit_events`); **not** to a separate test DB. |
| All 16 C4 tests passed? | **Yes — executed evidence: `16 passed`** (`pytest tests/test_mfa_enforcement.py`, today). |
| Full regression passed? | **456 passed, 4 failed** — all 4 **pre-existing, non-C4** (3 UTC-timezone, 1 LiveKit-env; see §3/§4). C4 introduces **zero regressions** (diff touches none of attendance/analytics/screen_share). |
| Remaining security gaps? | C4 is uncommitted; pre-service reset denials (schema/RBAC 4xx) not persisted to audit; screen-share routes outside the gate (below). |
| Screen-share routes still outside the MFA gate? | **Yes, by design this phase** — they authorize inside `ScreenShareService` (via `CurrentUserDep`), not the role dependencies; left untouched per the "don't modify screen-sharing" rule. |

**Classification:** Implemented ✓ · Inspected ✓ · Executed ✓ (16/16 + 456 regression) · Verified ✓ (no regressions). **Not yet committed.**

## 3. Frontend status
- **ESLint: FAIL — 3 errors** (`react-hooks/set-state-in-effect`), incl. `src/pages/Platform/OrganizationsPage.tsx:62`. Unchanged (no fix applied).
- **TypeScript typecheck:** `tsc -b --noEmit` → **PASS** (exit 0, this session).
- **Production build:** **NOT VERIFIED** (did not complete in the audit time budget).
- **Unit tests (vitest):** **NOT VERIFIED** (not executed).
- **Component/routing functionality:** compiles cleanly (typecheck); runtime behavior **NOT VERIFIED**.

## 4. Backend & database
- **Endpoints / AuthN-Z:** FastAPI layered; RBAC via `require_roles`; org always from the authenticated user (no client-supplied org id).
- **JWT / refresh:** HS256 + DB denylist + rotating refresh with family revocation + `token_version`. Verified indirectly by passing auth/jwt suites.
- **Tenant isolation:** 21 org-scoped repos; `test_isolation` passes.
- **Rate limiting:** DB-backed (advisory locks); passes.
- **Email verification (C2) / Password recovery (C3) / Admin MFA (C1):** committed; suites pass.
- **Alembic integrity:** 16 committed + 1 C4 (uncommitted) migrations; single head; reversible.
- **UTC timestamp handling:** **BROKEN (now with execution proof)** — 3 tests fail returning `+05:30` instead of UTC (`test_analytics`, `test_attendance` ×2). Root cause: DB session timezone not pinned (`app/database/session.py`).
- **Indexes/constraints:** present on new tables (FKs `ON DELETE CASCADE`, unique token hashes, org/time indexes incl. `ix_mfa_reset_audit_org_time`).

## 5. Desktop application
- **.NET 10 WPF build:** succeeds (developer terminal today).
- **Tests:** **215/215 PASS** (developer terminal today).
- **DPAPI token storage:** present (`Trackora.Infrastructure/Security`, `TokenManager`).
- **Attendance/activity/idle:** implemented; idle detection confirmed.
- **API comms:** retry/queue on transient + 429.
- **Screen-share consent:** consent model intact; **not modified** (visibility preserved).
- **Installer / code signing / auto-update:** **NONE.** Crash recovery: none. → Cannot distribute to employees today.

## 6. Deployment infrastructure
| Item | State |
|---|---|
| Railway backend | **Missing** (`.gitkeep` only) |
| Frontend hosting | **Missing** |
| Docker | **Missing** (no Dockerfile; compose is local-dev Postgres on 5432) |
| PostgreSQL production | **Missing** (local `trackora_dev` only) |
| Env vars | `.env.example` present (17 keys) ✓ |
| Secrets management | **Missing** |
| Domain / HTTPS | **Missing** |
| CORS / TrustedHost | CORS ✓; **TrustedHost missing** |
| Security headers | **Missing** (HSTS/X-Frame/X-Content-Type) |
| Health checks | `/health` + DB readiness ✓ |
| CI/CD | **Missing** |
| Staging/prod separation | **Missing** |
| Rollback | **Missing** |

## 7. Operations & recovery
- Automated backups: **None.** Restore procedure: **None.** PITR: **None.**
- Monitoring / error tracking / uptime alerts / DB monitoring: **None** (health endpoint only).
- Security event logging: partial (MFA-reset audit table + screen-share audit); **no alerting**.
- Incident recovery docs: **None.**

## 8. Readiness scores
**Criteria:** implemented **and verified** capability; unverified code capped below "done"; weighted for deployment (security/backend/testing heaviest; deploy-infra and monitoring drag hard).

| Category | Score | vs prev | Note |
|---|---:|---:|---|
| Backend | 82 | = | solid; UTC bug now proven |
| Database | 76 | = | C4 migration verified-applied; still local, no backups |
| Frontend | 60 | = | typecheck PASS; **lint FAIL**; build unverified |
| Desktop | 66 | = | 215/215, DPAPI; no installer |
| Security | 82 | +2 | **MFA enforcement now verified** (former top blocker closed, with test evidence); UTC + headers remain |
| Testing | 66 | +4 | real C4 execution (16/16) + 456 regression + desktop 215/215; no CI, build/unit unverified, 4 known failures |
| Deployment | 14 | = | nothing exists |
| Monitoring & recovery | 22 | = | health endpoint only |

**Weighted overall ≈ 62/100** (prev ~60). The rise is entirely from C4 verification; infra/monitoring unchanged.

**Staging:** NOT READY — code is staging-grade (C4 verified), but no Dockerfile/Railway/CI means nothing can be deployed.
**Production:** NOT READY — multiple P0/P1 open (below).

## 9. Remaining work
### P0 — critical blockers
- **C4 not committed.** Files: the 12 C4 files. Dep: none. Effort: **<0.5 d** (verified; just commit).
- **No deployment config.** Files: `infrastructure/railway/`, no Dockerfile. Dep: secrets mgmt. Effort: **2 d**.
- **No DB backups / DR.** Dep: prod DB. Effort: **1–2 d**.

### P1 — before production
- **UTC timestamp bug.** File: `app/database/session.py`. Dep: none. Effort: **0.5 d** (clears the 3 failing tests).
- **Frontend lint (3 errors) + unverified build.** Files: incl. `src/pages/Platform/OrganizationsPage.tsx`. Effort: **0.5 d**.
- **No CI/CD.** Effort: **1–2 d**.
- **No monitoring/alerting/error tracking.** Effort: **1 d**.
- **HTTP hardening** (TrustedHost + security headers). File: `app/main.py`. Effort: **0.5 d**.

### P2 — important
- Windows installer / signing / auto-update (employee rollout). Effort: **2–3 d** (+ cert).
- Screen-share routes under MFA gate (when screen-share changes authorized). Effort: **0.5 d**.
- Persist pre-service MFA-reset denials. Effort: **0.5 d**.

### P3 — future
- Frontend unit/E2E, APM/performance, desktop crash reporting.

### Timelines
- **Staging:** P0 deploy config + P1 hardening/lint ≈ **3–4 working days**.
- **Limited production:** all P0 + P1 ≈ **8–11 working days**.
- **Full production + desktop rollout:** + installer/signing/updater + E2E ≈ **~3 weeks**.

## 10. Verdict
- **Staging: NOT READY** (no deploy config; ~3–4 d to close).
- **Production: NOT READY** (~2–3 weeks).
- **Comparison with prior 60/100:** +2 → **~62/100**, from C4 verification only; deployment/monitoring/backups unchanged at near-zero.

### Exact next 5 tasks
1. **Commit C4** (verified 16/16) on `phase-c4-mfa-enforcement` via the safe review process.
2. **Fix the 3 frontend lint errors** with proper React patterns, then verify lint + typecheck + build.
3. **Fix the UTC timestamp bug** (pin DB session to UTC) — clears the 3 failing regression tests.
4. **Add deployment config** — backend Dockerfile + Railway service/env + migrate-on-release.
5. **Add CI/CD + basic monitoring + automated DB backups** (pipeline runs pytest/frontend/desktop; error tracking; nightly `pg_dump` + tested restore).

*Prepared read-only. No source, config, `.env`, secret, migration, Git state, `_recovery_backup_`, or native DLL modified. Nothing staged, committed, or deployed.*
