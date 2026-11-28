# Restore Runbook

**Golden rule: restore into a *disposable* database first, verify it, and only then decide about
production. The tooling refuses to restore over the live database, and never drops or overwrites an
existing database without an explicit human approval flag.**

## 0. Prerequisites

- `pg_dump`, `pg_restore`, `psql` on PATH (same major version as the server, or newer).
- `DATABASE_URL` pointing at the server (the live DB name is used only to *exclude* it as a target).
- `TRACKORA_BACKUP_ENCRYPTION_KEY` - the key the archive was encrypted with.
- `TRACKORA_BACKUP_DIR` - where the archive + metadata live.

## 1. Choose a backup

```
python -m app.backup list
```

Pick a backup whose `outcome` is `success` and `verified` is `true`. Note its `id`.

## 2. Verify integrity (no database touched)

```
python -m app.backup verify --id <ID>
```

This re-reads the archive checksum, decrypts it, and confirms `pg_restore --list` can parse the
dump. If this fails, choose an older verified backup.

## 3. Restore into a disposable database and verify

```
python -m app.backup restore --id <ID> --target trackora_restore_test
```

What happens:

1. **Safety guard.** The target must differ from the live DB, must not look like production/dev,
   and must look disposable (contains `restore`/`verify`/`test`/`tmp`/`scratch`/`dr_`). Otherwise
   the command refuses.
2. A fresh database `trackora_restore_test` is **created** (it must not already exist; to reuse an
   existing one you must pass `--drop-existing --approve`, and it still can never be the live DB).
3. The archive is decrypted to a private temp file and restored with
   `pg_restore --single-transaction --exit-on-error` (all-or-nothing).
4. The **verification battery** runs (see below).
5. The disposable database is dropped afterwards unless you pass `--keep`.
6. A JSON report is printed: outcome, duration, alembic version, table counts, and each check.

## 4. Verification battery

| Check | What it proves |
|---|---|
| `alembic_version` | Exactly one marker row, and the revision is the expected head (pass) or an older *known* revision (pass, with a note to run `alembic upgrade head`); an unknown revision fails. |
| `critical_tables_present` | `organizations`, attendance/activity, `users`, `employees`, `departments` exist and are countable. |
| `tenant_isolation_fk` | No tenant-scoped row references a missing organization (FK + multi-tenant integrity). |
| `attendance_activity` | `attendance`, `work_sessions`, `break_sessions`, `activity_state_events`, `application_usage_events` present with counts. |
| `auth_security` | `users`, `refresh_tokens`, `revoked_access_tokens`, `login_attempts`, MFA/reset/verification tables present with counts. |

The report also records restore **duration** and **outcome**. Compare table counts against the
source/expectations before trusting the backup.

## 5. Promoting to production (manual, deliberate, never automatic)

Restoring over production is **not** part of this tooling and is never automated. If, after a
verified disposable restore, you must recover production:

1. Declare an incident and get explicit human sign-off.
2. Put the application in maintenance mode.
3. Take a fresh backup of the current (damaged) production DB first, if at all possible.
4. Restore into a **new** database and cut over by pointing `DATABASE_URL` at it, rather than
   dropping the live DB in place. Keep the damaged DB for forensics.
5. Run `alembic upgrade head` only if the restored migration state is behind the application.
6. Smoke-test auth, attendance and tenant isolation before leaving maintenance mode.

## Troubleshooting

- *"target looks like a production/dev database"* - choose a disposable name.
- *pg_restore version mismatch* - use client tools of the server's major version or newer.
- *checksum mismatch on verify* - the archive is corrupt or altered; use an older verified backup
  and investigate storage integrity.
