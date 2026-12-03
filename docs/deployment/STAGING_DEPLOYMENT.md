# Trackora - Railway Staging Deployment Runbook

Scope: bring up the **backend API** on Railway **staging**. Production is out of scope. No secrets
are committed; all are set as Railway variables.

> **Config approach (important):** Railway's **Config as Code** (`railway.json` / `railway.toml`) is
> **deprecated** - new services cannot use it and existing files stop working after **2026-12-01**.
> Trackora therefore uses **Infrastructure as Code (IaC)**: a TypeScript file at
> **`.railway/railway.ts`**, applied with the **Railway CLI** (`railway config plan` / `apply`). IaC
> is evaluated by the CLI, **not** auto-read on git push.

## Artifacts (in this repo)
- Container image: **`backend/Dockerfile`** (multi-stage, `python:3.13-slim`, non-root, binds `0.0.0.0:$PORT`).
- Build context excludes: **`backend/.dockerignore`** (no `.env*`, tests, caches, `.git`).
- Railway IaC: **`.railway/railway.ts`** (service, healthcheck, replicas, **staging-only** migration).
- Variables: **`infrastructure/railway/ENVIRONMENT.md`** + **`infrastructure/railway/staging.env.template`**.
- Migration safety: **`docs/deployment/MIGRATION_SAFETY.md`**; rollback: **`docs/deployment/ROLLBACK.md`**.

## How IaC resolves the earlier config concerns
- **Config-file path / Root Directory:** no longer an issue. The IaC file lives at the repo root
  (`.railway/railway.ts`) and is discovered by the CLI as the *nearest* `.railway/railway.ts`; there
  is no "config file path" dashboard setting to fight with. The service's build root is expressed
  **inside** the file via `source: github("OWNER/REPO", { rootDirectory: "backend" })`.
- **Dockerfile:** the IaC DSL does not expose an explicit `dockerfilePath`. With
  `rootDirectory: "backend"`, Railway's builder **auto-detects `backend/Dockerfile`**. The Dockerfile
  itself is unchanged and correct.
- **Not expressible in IaC today -> set in the service dashboard:** the **restart policy** (e.g.
  On Failure, max retries). IaC supports `replicas`, `healthcheck`, `healthcheckTimeout`, `preDeploy`.

## What `.railway/railway.ts` declares
- Service `trackora-backend`, source = your GitHub repo with `rootDirectory: "backend"`.
- `healthcheck: "/api/v1/health"` (DB-backed readiness: 200 healthy / 503 if DB down), `healthcheckTimeout: 300`, `replicas: 1`.
- **Start command:** none in IaC -> the **Dockerfile `CMD`** runs (expands `$PORT`, binds `0.0.0.0`).
- **Migration:** `preDeploy: "alembic upgrade head"` **only when `ctx.isEnvironment("staging")`**; any
  other environment (including a future production) gets **no** preDeploy.

## One-time setup
1. Install the Railway CLI (`npm install -g @railway/cli` or see Railway docs); `railway login`.
2. Create a Railway **project** with a **staging** environment.
3. Add a **PostgreSQL** plugin to staging - this is the **staging database**; never reuse production.
4. Edit `.railway/railway.ts`: replace `GITHUB_OWNER/REPO` with your repo slug (or link the repo in
   the dashboard and omit `source`).
5. Set variables from `staging.env.template` (see `ENVIRONMENT.md`): `ENVIRONMENT=staging`,
   `SECRET_KEY`, `JWT_SECRET_KEY` (generate fresh), `DATABASE_URL=${{Postgres.DATABASE_URL}}`
   (append `?sslmode=require` if needed), `FRONTEND_URL`, `TRUSTED_PROXY_HOPS=1`.
6. In the service **dashboard**, set the **restart policy** (On Failure, max retries 3) - not in IaC.
7. (Optional) Add the **backup cron service** per `infrastructure/backup/railway-cron.md`.

## Apply the configuration (CLI plan/apply)
```bash
railway environment staging          # select the staging environment
railway config plan                  # preview the changes IaC will make - review carefully
railway config apply                 # apply after confirmation
```
`railway config plan` compares `.railway/railway.ts` with the selected environment and shows what
will change; nothing is applied until you confirm.

## Deploy sequence (staging)
1. Railway builds `backend/Dockerfile`.
2. **Pre-deploy (staging only):** runs `alembic upgrade head` against the staging DB in the built
   image. **If it fails, the deploy aborts and the previous version keeps serving** (fail-safe). See
   `MIGRATION_SAFETY.md` - run and verify a backup first.
3. Starts the app (`CMD`), binding `0.0.0.0:$PORT`.
4. Waits for `/api/v1/health` to return 200 before routing traffic.

## Post-deploy verification
- `GET https://<staging-domain>/api/v1/health` -> `{"status":"healthy",...}` (200).
- `GET /` -> API root JSON; in staging `/docs` is available (disabled only in production).
- Logs are JSON and show `Database connection verified`.
- Smoke-test auth; confirm MFA enforcement, tenant isolation and screen-share consent behave as
  before (no business logic changed in Phase 6).

## Local pre-flight (before applying to Railway)
```bash
docker build -t trackora-backend ./backend
docker run --rm -p 8000:8000 \
  -e ENVIRONMENT=staging \
  -e SECRET_KEY=dev-only-not-secret \
  -e JWT_SECRET_KEY=dev-only-jwt-secret-least-32-chars-long-xxxx \
  -e DATABASE_URL="postgresql+psycopg://user:pass@host:5432/staging_db" \
  trackora-backend
curl -fsS localhost:8000/api/v1/health
```
