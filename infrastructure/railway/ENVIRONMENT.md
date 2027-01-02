# Trackora Backend — Environment Variable Reference (staging)

Derived from `backend/app/core/config.py`. **Set these as Railway service variables — never commit
real values.** Secrets are `SecretStr` in the app (masked in logs/tracebacks). Placeholders below are
safe examples, not real credentials.

## Required (the app refuses to start without these)
| Variable | Rule / validation (from config) | Staging placeholder |
|---|---|---|
| `SECRET_KEY` | required, non-empty | `<generate: python -c "import secrets;print(secrets.token_urlsafe(48))">` |
| `JWT_SECRET_KEY` | required; **≥ 32 chars** (≥48 for HS384, ≥64 for HS512); must not start with `change-me` | `<generate: python -c "import secrets;print(secrets.token_urlsafe(64))">` |
| `DATABASE_URL` | required; **must start `postgresql`** (use `postgresql+psycopg://…`); **staging DB only** | reference the staging Postgres plugin, e.g. `${{Postgres.DATABASE_URL}}` (append `?sslmode=require` if needed) |

## Recommended for staging
| Variable | Default | Notes |
|---|---|---|
| `ENVIRONMENT` | `development` | **set to `staging`** — enables JSON logs, disables docs, non-fatal DB-at-boot |
| `LOG_LEVEL` | `INFO` | `DEBUG`/`INFO`/`WARNING`/`ERROR`/`CRITICAL` |
| `FRONTEND_URL` | `http://localhost:5173` | the staging admin-dashboard origin (drives CORS) |
| `TRUSTED_PROXY_HOPS` | `0` | number of proxies in front (Railway edge ⇒ usually `1`) for correct per-IP throttling |
| `ALLOW_PUBLIC_REGISTRATION` | `false` | keep `false` unless open sign-up is intended |

## Conditionally required (fail-closed guards in config)
| Variable | Rule |
|---|---|
| `MFA_ENCRYPTION_KEY` | Base64 of exactly 32 bytes (256-bit). **Required when `ADMIN_MFA_ENFORCED=true` in production.** Generate: `python -m app.backup gen-key` (or `openssl rand -base64 32`) |
| `ADMIN_MFA_ENFORCED` | `false` by default. If `true` in production, `MFA_ENCRYPTION_KEY` must be set or the app refuses to start |
| `LIVE_MONITORING_DIRECT_ALLOWED` | `false`. In production, enabling it also requires `ADMIN_MFA_ENFORCED=true`, else the app refuses to start |
| `LIVEKIT_URL` / `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` | all-or-nothing; if any is set, all must be. `LIVEKIT_URL` must be `wss://` outside development. Leave all unset to keep screen sharing off |

## Optional (sane defaults; override only if needed)
- **JWT/session:** `JWT_ALGORITHM` (HS256), `ACCESS_TOKEN_EXPIRE_MINUTES` (30), `REFRESH_TOKEN_EXPIRE_DAYS` (7), `JWT_ISSUER` (trackora), `JWT_AUDIENCE` (trackora-api)
- **Login throttling:** `LOGIN_MAX_ATTEMPTS` (5), `LOGIN_MAX_ATTEMPTS_PER_IP` (50), `LOGIN_LOCKOUT_MINUTES` (15)
- **DB pool:** `DB_POOL_SIZE` (5), `DB_MAX_OVERFLOW` (10), `DB_POOL_TIMEOUT` (30), `DB_POOL_RECYCLE` (1800)
- **Screen share TTLs:** `SCREEN_SHARE_REQUEST_TTL_SECONDS` (120), `SCREEN_SHARE_TOKEN_TTL_SECONDS` (300), `SCREEN_SHARE_MAX_MINUTES` (60), `SCREEN_SHARE_HEARTBEAT_TIMEOUT_SECONDS` (60), `SCREEN_SHARE_ONLINE_SECONDS` (45)
- **Live monitoring:** `LIVE_MONITORING_NOTICE_DAYS` (7), `LIVE_MONITORING_MAX_DIRECT_PER_HOUR` (10), `LIVE_MONITORING_AUDIT_RETENTION_DAYS` (365)
- **Rate limiting:** `RATE_LIMIT_ENABLED` (true) plus `RATE_LIMIT_REGISTER_MAX`/`_WINDOW_MINUTES`, `RATE_LIMIT_ACTIVITY_*`, `RATE_LIMIT_SCREENSHARE_ADMIN_*`, `RATE_LIMIT_SCREENSHARE_EMPLOYEE_*`, `RATE_LIMIT_CLEANUP_PROBABILITY` (0.02), `RATE_LIMIT_RETENTION_MINUTES` (120), `RATE_LIMIT_CLEANUP_BATCH` (500), `RATE_LIMIT_MFA_*`, `RATE_LIMIT_EMAIL_*`, `RATE_LIMIT_PASSWORD_*`
- **MFA:** `MFA_ISSUER` (Trackora), `MFA_PENDING_TOKEN_TTL_SECONDS` (300), `MFA_RECOVERY_CODE_COUNT` (10)
- **Email verification / SMTP:** `REQUIRE_EMAIL_VERIFICATION` (true), `EMAIL_BACKEND` (`console`/`smtp`/`memory`), `EMAIL_FROM`, `SMTP_HOST`, `SMTP_PORT` (587), `SMTP_USER`, `SMTP_PASSWORD` (secret), `SMTP_USE_TLS` (true), `EMAIL_VERIFICATION_TTL_HOURS` (24). For a real staging mailbox set `EMAIL_BACKEND=smtp` and the SMTP_* values
- **Password reset:** `PASSWORD_RESET_TTL_HOURS` (1)

## Object storage, screenshots and screen recording (off by default)
- **Storage (all five or none):** `S3_ENDPOINT_URL`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (secret), `S3_SCREENSHOT_BUCKET`
- `SCREENSHOT_ENCRYPTION_KEY` (secret): Base64 of 32 bytes, `python -m app.storage_tool gen-key`. Protects screenshots, recordings and uploaded documents; losing it makes them unreadable
- **Screen recording:** `RECORDING_ORG_SLUGS` (empty = off), `RECORDING_RETENTION_DAYS` (7), `RECORDING_MAX_STORAGE_GB` (0 = no limit), `RECORDING_SEGMENT_SECONDS` (300), `RECORDING_FPS` (5), `RECORDING_BITRATE_KBPS` (300), `RECORDING_MAX_WIDTH` (1280). See `docs/deployment/SCREEN_RECORDING_MEGA_S4.md`

## Backup toolkit (Phase 5) — only on the backup cron service, not the web service
`TRACKORA_BACKUP_ENCRYPTION_KEY` (Base64 32 bytes), `TRACKORA_BACKUP_DIR` (persistent volume), `TRACKORA_BACKUP_REQUIRE_ENCRYPTION` (true), retention knobs. See `backend/.env.backup.example` and `infrastructure/backup/railway-cron.md`.

## Rules
- **Staging uses its own Postgres** — never point `DATABASE_URL` at production or reuse production credentials.
- Generate `SECRET_KEY`, `JWT_SECRET_KEY`, `MFA_ENCRYPTION_KEY` fresh per environment; store them in Railway variables / a secret manager, never in git.
