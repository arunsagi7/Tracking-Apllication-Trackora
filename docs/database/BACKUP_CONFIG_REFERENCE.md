# Backup Configuration Reference

All configuration is environment-based (prefix `TRACKORA_BACKUP_`). The database to back up comes
from the application's `DATABASE_URL`. A template is in `backend/.env.backup.example`.

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | (required) | PostgreSQL URL of the database to back up. `+driver` suffix (e.g. `+psycopg`) is stripped for the client tools. The password is read but never logged or placed in argv. |
| `TRACKORA_BACKUP_ENCRYPTION_KEY` | (required unless encryption disabled) | Base64 of 32 bytes (256-bit). Separately managed key for AES-256-GCM. Generate: `python -m app.backup gen-key`. |
| `TRACKORA_BACKUP_REQUIRE_ENCRYPTION` | `true` | When true, a backup refuses to run without a valid key. Keep true everywhere real. |
| `TRACKORA_BACKUP_DIR` | `backups` | Directory for archives + `metadata/`. Created `0700`. Use durable, non-ephemeral storage. |
| `TRACKORA_BACKUP_RETENTION_DAILY_DAYS` | `7` | Keep the newest backup of each day for this many days. |
| `TRACKORA_BACKUP_RETENTION_WEEKLY_WEEKS` | `4` | Keep the newest backup of each ISO week for this many weeks. |
| `TRACKORA_BACKUP_RETENTION_MONTHLY_MONTHS` | `6` | Keep the newest backup of each month for this many months. |
| `TRACKORA_BACKUP_PG_DUMP` | `pg_dump` | Path/name of the `pg_dump` binary. |
| `TRACKORA_BACKUP_PG_RESTORE` | `pg_restore` | Path/name of the `pg_restore` binary. |
| `TRACKORA_BACKUP_PSQL` | `psql` | Path/name of the `psql` binary (used for create/drop/verify queries). |
| `TRACKORA_BACKUP_CHUNK_BYTES` | `4194304` | Plaintext bytes per AES-GCM chunk (4 KiB - 1 GiB). |
| `TRACKORA_BACKUP_LOG_FILE` | (unset) | If set, backup runs also log here (append). |
| `TRACKORA_BACKUP_ALERT_COMMAND` | (unset) | Shell command run on failure; the short, secret-free message is passed as one argument (no shell, so no injection). |

## Notes

- **Versions.** `pg_dump` must be the same major version as the server, or newer. A dump taken with
  an older `pg_dump` against a newer server can fail. The server version is recorded in metadata.
- **Key rotation.** A new key applies to new backups only; archives stay readable with the key they
  were written with. To rotate: keep the old key until all archives encrypted with it have aged out
  of retention (or re-encrypt them). Never discard a key while archives that need it still exist.
- **Permissions.** Run the scheduler as a dedicated user. Keep the env file `0600`. Store the
  encryption key in a secret manager, not in the backup directory.
