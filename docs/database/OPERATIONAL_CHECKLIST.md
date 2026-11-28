# Backup & DR Operational Checklist

## One-time setup
- [ ] `pg_dump`/`pg_restore`/`psql` installed, same major version as the server (or newer).
- [ ] `TRACKORA_BACKUP_ENCRYPTION_KEY` generated (`python -m app.backup gen-key`) and stored in a
      secret manager, **separate** from the archives, with its own escrow/backup.
- [ ] `TRACKORA_BACKUP_DIR` on durable, non-ephemeral storage; directory `0700`.
- [ ] Scheduler installed (systemd timer / cron / Task Scheduler / Railway cron) - daily.
- [ ] Env file `0600`, owned by the dedicated backup user. No secrets in argv, logs or git.
- [ ] Off-site copy of encrypted archives configured (different provider/region).
- [ ] Alert hook (`TRACKORA_BACKUP_ALERT_COMMAND`) wired to your on-call channel.

## Daily (automated, spot-checked)
- [ ] Last run succeeded and the newest backup shows `verified: true` (`python -m app.backup list`).
- [ ] No unexpected `failed` records; alerts (if any) acknowledged.
- [ ] Off-site copy is current.

## Weekly
- [ ] `python -m app.backup verify --all` passes.
- [ ] Retention looks right: `python -m app.backup prune --dry-run` deletes only truly superseded
      backups, and at least one `verified` backup is always retained.
- [ ] Backup storage has free space for the coming week.

## Monthly (recovery drill)
- [ ] Perform a disposable restore: `python -m app.backup restore --id <ID> --target trackora_restore_test`.
- [ ] Verification battery passes; table counts are sane; **record duration + result** in the
      "Recovery drill log" table in `DISASTER_RECOVERY_RUNBOOK.md`.
- [ ] Confirm the measured RTO still meets the target; adjust frequency/infra if not.

## Quarterly
- [ ] Review retention windows against policy and storage cost.
- [ ] Test the credential-loss and key-rotation procedures on a disposable setup.
- [ ] Confirm the encryption key's escrow copy is still valid and access is restricted.

## Never
- [ ] Never restore over production automatically or to recover a subset of rows.
- [ ] Never delete the only valid backup, or prune before a newer backup is verified (enforced in
      code, but do not override it).
- [ ] Never store the encryption key next to the archives or commit it / archives to git.
