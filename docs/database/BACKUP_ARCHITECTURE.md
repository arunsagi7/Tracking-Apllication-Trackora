# Trackora Database Backup Architecture

Status: implemented (Phase 5). Code: `backend/app/backup/`. Tests: `backend/tests/test_backup_*.py`.

## Goal

A production-grade, portable backup and disaster-recovery system for Trackora's PostgreSQL
database that is encrypted at rest, verifiable, self-pruning under a safe retention policy, and
restorable into a disposable database without ever risking production.

## What is backed up

The entire Trackora database identified by the application's `DATABASE_URL`, using `pg_dump` in
**custom format** (`-F c`): compressed, and able to drive selective restore via `pg_restore`.
The custom format captures schema + data + the `alembic_version` marker, so a restore reproduces
the exact migration state.

## Pipeline (one backup run)

```
pg_dump -Fc  ->  sha256(plaintext)  ->  AES-256-GCM encrypt  ->  sha256(archive)
             ->  write metadata (success, verified=false)
             ->  VERIFY (re-read checksum + decrypt + pg_restore --list)  ->  verified=true
             ->  PRUNE (retention, safety-gated)
```

Ordering is deliberate:

- The dump is written to a private temp file inside the backup dir, checksummed, then encrypted
  into the final archive. **The plaintext temp file is deleted immediately**, so an unencrypted
  dump never lingers on disk.
- Metadata is written as soon as the archive exists, so a crash mid-verify still leaves a
  discoverable, consistent record.
- Verification flips `verified=true` only after the stored archive's checksum matches *and* it
  decrypts to a dump whose table of contents `pg_restore --list` can parse.
- Pruning runs last and can only delete what the retention policy clears - which requires a newer
  **verified** backup to exist.

## Encryption at rest

- Algorithm: **AES-256-GCM**, authenticated, chunked (4 MiB plaintext per chunk) so arbitrarily
  large dumps stream without exhausting memory and stay well under GCM's per-key data limit.
- Each chunk uses a fresh 96-bit nonce and its own tag; the chunk index and a final-chunk flag are
  authenticated as AAD, so dropping, duplicating, reordering or **truncating** chunks is detected
  on decrypt. A plaintext header (magic + chunk size) is bound into every chunk's AAD too.
- Nonce budget (random-nonce AES-GCM): each 4 MiB chunk is one GCM invocation under a fresh
  random 96-bit nonce. NIST SP 800-38D advises keeping random-nonce invocations per key below
  2^32 to keep collision probability negligible. 2^32 chunks is ~16 PiB of total plaintext over
  the key's lifetime - never approached in practice - but the budget is **per key across all
  backups**, so rotate the key periodically (see config reference) rather than using one forever.
- Key: `TRACKORA_BACKUP_ENCRYPTION_KEY`, Base64 of 32 bytes, **separately managed** and distinct
  from the database password and from `MFA_ENCRYPTION_KEY`. Losing the DB password does not expose
  backups; losing the backup key does not expose the database. Generate with
  `python -m app.backup gen-key` and store it in a secret manager, not beside the archives.

## Secrets hygiene

- The database password is **never** placed on a command line (argv is world-visible via `ps`); it
  is passed to child processes only through the `PGPASSWORD` environment overlay, and
  `--no-password` is always set so a tool fails fast instead of prompting.
- Metadata sidecars and logs contain only a redacted `user@host:port/dbname` descriptor - never the
  password, the URL's userinfo, or the encryption key.
- The backup directory is created `0700` and archives `0600`.

## Metadata

Every archive has a JSON sidecar in `<backup_dir>/metadata/<backup_id>.json` recording: id,
UTC timestamp, tier (daily/weekly/monthly), archive name, dump format, encryption algorithm,
checksums (archive + plaintext), sizes, redacted database descriptor, `pg_dump` version,
environment, outcome, verified flag + time, duration, and (on failure) a short secret-free error.
Metadata is the source of truth for listing, verification status and retention.

## Retention (grandfather-father-son)

Among successful backups, keep the newest overall plus the newest of each recent day/week/month
(windows configurable; defaults 7 days / 4 weeks / 6 months). Everything else is a deletion
candidate, subject to two hard guarantees enforced in code and property-tested:

1. An older backup is never deleted until a **newer backup has been verified** successfully.
2. The single newest backup is never deleted, and the set of verified backups is never emptied -
   so the only valid backup is never automatically removed.

Failed backups are never auto-pruned; an operator reviews them.

## Storage & off-site

Archives + metadata live under `TRACKORA_BACKUP_DIR` on durable storage (a mounted volume, not an
ephemeral container filesystem). For disaster recovery the encrypted archives should be copied
**off-host / off-provider** (e.g. object storage in another region); because they are already
encrypted, the copy target does not need to be trusted with plaintext. The encryption key is stored
separately from the archives.

## Operational safety

- **Concurrency:** a `backup` or `prune` run takes an exclusive OS file lock (`<backup_dir>/.backup.lock`, `fcntl`/`msvcrt`) for the whole create -> verify -> prune sequence, so overlapping scheduled and manual runs cannot collide or prune an active backup. The lock is released by the OS if the process dies, so a crash leaves no poisoned lock.
- **Collision-resistant ids:** backup ids are UTC-to-the-microsecond plus a random suffix, and creation refuses to overwrite an existing archive or sidecar.
- **Interrupted runs:** leftover `*.part` / temp dump files older than `TRACKORA_BACKUP_STALE_TEMP_HOURS` (default 24) are swept at the start of backup/prune; real archives are never swept.
- **Symlink safety:** the backup directory and archive targets are rejected if they are symlinks.
- **Connection options:** libpq options in `DATABASE_URL` (e.g. `?sslmode=require` on managed Postgres/Railway) are forwarded to the client tools via `PG*` environment variables, never argv.
- **Missing client tools:** an absent `pg_dump`/`pg_restore`/`psql` is recorded as a failed backup, fires the alert hook, and returns a non-zero exit code.

## Scheduling

The CLI is schedule-agnostic; run `python -m app.backup backup` from any scheduler. Examples in
`infrastructure/backup/`: systemd service + timer, cron, Windows Task Scheduler, and a Railway cron
service note. Default cadence: **daily**.

## Interfaces

- `python -m app.backup backup` - create + verify + prune (the scheduled entry point).
- `python -m app.backup verify [--id ID | --all]` - re-verify integrity without touching any DB.
- `python -m app.backup list` - list backups (JSON).
- `python -m app.backup prune [--dry-run]` - apply retention.
- `python -m app.backup restore --id ID --target NAME [--approve --drop-existing --keep]` -
  restore into a **disposable** database and run the verification battery.
- `python -m app.backup gen-key` - generate a backup encryption key.

See `BACKUP_CONFIG_REFERENCE.md`, `RESTORE_RUNBOOK.md`, `DISASTER_RECOVERY_RUNBOOK.md`,
`OPERATIONAL_CHECKLIST.md`.
