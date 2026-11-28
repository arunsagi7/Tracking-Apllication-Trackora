# Backups on Railway

Railway runs managed PostgreSQL and supports **cron services**. Two layers of protection:

1. **Railway's own backups.** Enable managed backups/snapshots on the Postgres plugin. These cover
   infrastructure loss but are controlled by Railway and live in the same account/provider.

2. **Trackora application-level backups (this toolkit), for defence in depth and portability.**
   Add a second service in the same project from the backend image, set its start command to the
   backup CLI, and give it a cron schedule:

   - Variables (service scope): `DATABASE_URL` (reference the Postgres service's variable),
     `TRACKORA_BACKUP_ENCRYPTION_KEY`, `TRACKORA_BACKUP_DIR` (a mounted **persistent volume** -
     a container filesystem is ephemeral and is NOT a backup target), and any retention overrides.
   - Start command: `python -m app.backup backup`
   - Cron schedule: `30 2 * * *` (daily 02:30 UTC).

   The encrypted archives on the volume should additionally be copied **off Railway** (object
   storage in another provider/region) so a full-account loss is still recoverable. Store the
   encryption key in a separate secret manager, never on the same volume as the archives.

RPO/RTO on Railway follow the same measured figures as elsewhere (see DISASTER_RECOVERY_RUNBOOK.md);
the dominant restore-time factor is dump size and network egress from wherever archives are stored.
