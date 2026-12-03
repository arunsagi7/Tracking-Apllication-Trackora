# Disaster Recovery Runbook

Scope: recovery of the Trackora PostgreSQL database. Companion to `BACKUP_ARCHITECTURE.md` and
`RESTORE_RUNBOOK.md`.

## Objectives (RPO / RTO)

These are **targets**, not measured guarantees. Per policy, a recovery target is only considered
*achieved* once it has been measured in an actual restore test on representative data (record the
result in the table in the last section).

| Objective | Target | How it is bounded |
|---|---|---|
| **RPO** (max acceptable data loss) | <= 24 hours | Daily backups. Tighten by increasing backup frequency (e.g. every 6 h) and/or enabling PostgreSQL WAL archiving / PITR for near-zero RPO. |
| **RTO** (max acceptable downtime) | <= 1-2 hours | Dominated by: locate + fetch archive, decrypt, `pg_restore`, verify, cut over. Scales with dump size and storage egress. Measure it (below). |

The current toolkit provides **daily logical backups** (dump-based). It does **not** yet provide
WAL-based point-in-time recovery; if an RPO below one day is required, add WAL archiving at the
PostgreSQL/Railway layer in addition to these backups.

## Scenario playbooks

### A. A backup run failed
1. The run exits non-zero, writes a `failed` metadata record (secret-free), and fires the alert
   command if configured. Failed runs never trigger pruning, so existing good backups are intact.
2. Check the log / `python -m app.backup list` for the last `verified: true` backup - that is your
   current recovery point.
3. Common causes: auth failure (rotated DB password), disk full, `pg_dump` version older than the
   server, network to the DB. Fix and re-run `python -m app.backup backup`.
4. Do **not** prune until a new verified backup exists (the policy already enforces this).

### B. Database corruption
1. Stop writes (maintenance mode) to stop corruption spreading.
2. Pick the newest `verified` backup from before corruption began.
3. Follow `RESTORE_RUNBOOK.md` steps 2-4 into a disposable DB; confirm the verification battery
   passes and counts look sane.
4. Recover production via the manual cut-over (Restore Runbook step 5). Keep the corrupt DB for
   forensics.

### C. Accidental deletion (rows / table / whole database)
1. If a whole database was dropped: restore the newest verified backup into a new database and cut
   over (Restore Runbook step 5).
2. If only some rows/tables were deleted: restore the backup into a **disposable** DB, then copy
   just the affected tables/rows back into production with a reviewed, scoped SQL/ETL step. Never
   restore the whole backup over a live DB to recover a subset.
3. If deletion was very recent and WAL/PITR is enabled at the DB layer, prefer point-in-time
   recovery to just before the deletion for minimal loss.

### D. Credential or encryption-key loss
- **DB password rotated/lost:** backups fail with an auth error (recorded, secret-free). Update
  `DATABASE_URL` / the env file and re-run. Existing archives are unaffected (they do not depend on
  the DB password).
- **Backup encryption key lost:** archives encrypted with it become **unrecoverable** by design -
  there is no backdoor. Mitigate *before* it happens: store the key in a secret manager with its
  own backup/escrow, separate from the archives, and rotate deliberately (see config reference).
- **Key compromised:** rotate the key (new backups use the new key), move existing archives to
  restricted storage, and re-encrypt or age them out before discarding the old key.

### E. Host / provider loss (incl. Railway)
1. Recover archives from the **off-site** copy (archives are encrypted, so the copy target need not
   be trusted with plaintext).
2. Retrieve the encryption key from the secret manager.
3. Stand up a new PostgreSQL instance, restore the newest verified backup into it, verify, and
   point the application at it.
4. Railway specifics: use managed Postgres backups for infra-level recovery **and** keep these
   application-level encrypted archives off-Railway for portability. See
   `infrastructure/backup/railway-cron.md`.

## Recovery drill log (fill in from real tests)

Run a disposable restore (`RESTORE_RUNBOOK.md` step 3) on representative data and record:

| Date | Backup id | Dataset size | Restore duration | Battery result | Measured RTO | By |
|---|---|---|---|---|---|---|
| _pending_ | | | | | | |

Until a row exists here, treat RPO/RTO as unproven targets.

## Live restore validation — STATUS: PENDING (Phase 6 note)

The automated live restore test (`backend/tests/test_backup_restore_integration.py`) has **not** been
executed against a live PostgreSQL server. It is a tracked DR-validation task. Until it has been run
on a separate, disposable database and a row is recorded in the drill log above:

- **RPO and RTO remain targets only — unmeasured.** Do not claim a measured recovery objective.
- No live restore has been performed or verified.

To run it safely, use a dedicated least-privilege role (`LOGIN` + `CREATEDB`) against a disposable
database — never `trackora_dev` or production. The test creates and drops only its own uniquely-named
throwaway databases.
