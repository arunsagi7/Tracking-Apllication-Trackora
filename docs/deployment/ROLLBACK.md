# Rollback (staging)

## Application rollback
- In Railway, **redeploy the previous successful deployment** (Deployments → prior build → Redeploy),
  or push a revert. The Dockerfile `CMD` and healthcheck are unchanged, so the old version serves as
  before once `/api/v1/health` returns 200.

## Schema considerations
- A new app version that required a schema change may not run against the **old** schema, and vice
  versa. This is why migrations should be **backward-compatible** (see `MIGRATION_SAFETY.md`): the
  previous app version should still work against the migrated schema, making an app-only rollback safe.
- **Do not** auto-run `alembic downgrade` as part of rollback. Downgrades can lose data. If a schema
  rollback is unavoidable:
  1. Put the service in maintenance / stop traffic.
  2. Restore the **verified** pre-migration backup into a **new** staging database (see the Phase 5
     `RESTORE_RUNBOOK.md`); never restore in-place over the live DB.
  3. Point `DATABASE_URL` at the restored database and redeploy the matching app version.
  4. Verify `/api/v1/health`, auth, and tenant isolation before resuming traffic.

## Never
- Never roll back by dropping or overwriting the staging database in place.
- Never perform any rollback against production from the staging configuration.
