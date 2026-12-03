# Migration Safety (staging)

## Design
- Migrations are owned by **Alembic**; the application **never creates tables or auto-migrates on
  startup** (`app/database/init_db.py` only validates connectivity).
- On Railway staging, migrations run as a **pre-deploy step** declared in **`.railway/railway.ts`**
  (Infrastructure as Code): `preDeploy: "alembic upgrade head"` is added **only when
  `ctx.isEnvironment("staging")`** is true. Every other environment (including a future production)
  gets **no** `preDeploy`, so no other environment ever auto-migrates. (Railway's legacy
  `railway.json` Config as Code is deprecated and is not used.)
- `alembic` and all dependencies are installed in the image, and `alembic.ini` + `migrations/` are
  copied in, so the pre-deploy command runs in the same image that will serve traffic.

## Fail-safe behaviour
- If `alembic upgrade head` exits non-zero, **Railway aborts the deploy**; the **previously deployed
  version keeps serving** the old schema. No partial/raw traffic hits a half-migrated DB.
- Alembic wraps each migration per its own transaction; a failing migration rolls back.

## Manual backup-verification gate (required before a migrating deploy)
**Before** triggering a staging deploy that includes a schema change, the operator must:
1. Run a backup of the **staging** database using the Phase 5 toolkit (`python -m app.backup backup`).
2. **Verify** it (`python -m app.backup verify --id <id>` → `VERIFIED`).
3. Only then trigger the deploy.

> This document does **not** assert that any backup has been created or verified. That is a manual
> operator action and must be confirmed per deploy. Do not proceed on the assumption a backup exists.

## Rules
- **Staging database only.** Never run migrations against production from this configuration.
- Prefer **backward-compatible** migrations (expand-then-contract) so a rollback of the app version
  still works against the new schema.
- Record each staging migration run (revision, time, outcome) in your deploy log.
