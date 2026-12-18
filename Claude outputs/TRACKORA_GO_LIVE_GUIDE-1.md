# Trackora — Production Go-Live Guide

Written for Arun. Everything in this guide you do yourself (Railway, MEGA, GitHub). Claude already
fixed the code in your project folder; this guide is what to do with it.

Commands are shown for Windows PowerShell. Never paste a password, DB URL or key into chat — put secrets
only into Railway Variables.

---

## 0. What changed in your folder (not yet deployed)

Claude fixed these in `C:\Users\HP\Desktop\Trackora-HRMS` and tested them (backend 781 tests pass,
frontend 132 tests pass, both build clean). Nothing is on GitHub or live yet.

**Critical bug fixes**
- Virtual Office rooms are now saved (were lost → 404).
- Cancelling or holding a running task now frees the employee's timer (was locking all their tasks).
- Room chat can no longer inject scripts (XSS escaped).
- A team lead / manager can no longer approve their own time correction, and a correction end time
  cannot be set in the future (was inflating hours).
- Deactivated (Inactive) staff can no longer sign in or use the API.

**High-priority fixes**
- A manager can no longer approve their own leave.
- A suspended organization can no longer re-activate itself through the email-verify link.
- Approved leave now shows as "On Leave" in attendance (was "Absent").
- A team lead can no longer delete attachments on another department's task.

**New features**
- Forgot password, reset password, and change-password (in My Profile) screens.
- Two-factor (MFA) login screen, so enabling MFA no longer locks an admin out.
- Screenshots: full backend + storage + admin dashboard page (OFF until you switch it on).

---

## 1. Deploy the fixes (do this first)

Your live code = GitHub `main` → Railway auto-deploys on push.

1. Open the project folder in a terminal and review what changed:
   ```powershell
   cd C:\Users\HP\Desktop\Trackora-HRMS
   git status
   git diff
   ```
2. Commit on a branch and open a Pull Request (so CI runs before it touches live):
   ```powershell
   git checkout -b production-hardening
   git add -A
   git commit -m "Fix critical bugs, add password/MFA screens and screenshot storage"
   git push -u origin production-hardening
   ```
3. On GitHub open the PR. Wait for the CI checks (backend, frontend, desktop) to go green.
4. **Database migration:** this release adds a new table (`screenshots`) **and two columns on
   `work_sessions` (`last_heartbeat_at`, `auto_closed`) for the automatic offline clock-out.**
   Two migrations now need applying (heads: `e4b6c8d0f2a5` → `f5c7b9e1a3d6`). Before/at deploy run:
   ```
   alembic upgrade head
   ```
   On Railway: open the backend service → it runs the Dockerfile. Railway does NOT run migrations
   automatically for production. Easiest safe way: in the backend service, open a one-off shell
   (Railway → service → the "..." menu → run command) and run `alembic upgrade head`, OR add it as a
   pre-deploy command in the service settings. Do this once, right after the code deploys.
   Both migrations are additive (new table + nullable/defaulted columns), so a rollback stays safe.

   **Optional tuning — offline clock-out grace:** the server stops counting a session this many seconds
   after the desktop's last heartbeat (laptop off / asleep / no network). Default is **180s (3 min)**,
   inside your "2–5 min" window. To change it, set a Railway variable (no secret):
   ```
   AUTO_CLOCKOUT_GRACE_SECONDS=180   # allowed range 60–3600
   ```
   The desktop heart-beats every 60s while clocked in, so keep this comfortably above 60.
5. Merge the PR to `main`. Railway rebuilds and deploys.
6. **Smoke test on live:** sign in, open Virtual Office (create a room, it stays), start a task then
   cancel it and start another (no "timer running" error), open Forgot password page.
7. **Auto clock-out smoke test (automatic-mode org):** on a test machine with auto clock-in on, let the
   desktop clock you in, then kill the desktop app / disconnect the network. After the grace window
   (~3 min) the admin attendance view should show the session closed, with worked time ending at the
   last heartbeat — not still counting. Turn the machine back on: the desktop clocks you back in and the
   offline gap is excluded.

### How the automatic offline clock-out works (plain version)
- While an employee is clocked in, the desktop app quietly pings the server every ~60s ("still on").
- If those pings stop for longer than the grace window, the server closes the session **as of the last
  ping** — so the minutes while the laptop was off are never counted.
- When the laptop comes back the same day, the desktop clocks the employee in again automatically
  (a fresh session), so the offline gap stays excluded. A **manual** clock-out is different: it keeps
  them clocked out for the rest of the day and the desktop will not auto-resume.
- At the normal day boundary (local midnight) sessions reset as before — next day starts fresh.
- Only the **desktop** heartbeat keeps a clock alive. A web tab left open on `my-status` cannot, by
  design, keep someone counted as working.

> Tip: if anything looks wrong, Railway → Deployments → pick the previous successful deploy →
> "Redeploy" to roll back instantly. The migration only adds a table, so a rollback is safe.

---

## 2. Database backup (do this before real growth)

Railway Postgres can lose data; you need backups.

1. Railway → your project → the **Postgres** service → **Backups** tab → enable scheduled backups.
2. Pick a daily schedule and the longest retention the plan allows.
3. Once a month, test a restore into a throwaway database so you know the backup actually works.

(Optional, stronger: the repo already has an app-level encrypted backup tool under
`backend/app/backup` and `docs/database/` — you can run it as a second Railway cron service later.)

---

## 3. Move closer to India (lower latency)

Your backend is in **US West**; every click from India crosses the Pacific (~0.6–0.9s per request).
Railway's nearest region is **Singapore**.

1. Railway → backend service → Settings → Region → **Southeast Asia (Singapore)**.
2. Railway → Postgres service → Settings → Region → **Singapore** (keep DB and backend in the SAME
   region, or it gets slower, not faster). Moving a database with a volume causes a short downtime —
   do it in off hours and after a backup.
3. Redeploy both. Test login speed from India.

> Do NOT put the DB on AWS while the backend stays on Railway — the cross-provider hop makes it
> slower. Keep DB and backend together.

---

## 4. Email (needed for password reset + verification)

Right now `EMAIL_BACKEND=console`, so reset/verify emails are only written to the server log — users
never get them. To send real email you need SMTP.

1. Get SMTP credentials (e.g. a transactional email provider, or your Google Workspace SMTP).
2. Railway → backend service → Variables, set:
   ```
   EMAIL_BACKEND=smtp
   SMTP_HOST=<host>
   SMTP_PORT=587
   SMTP_USER=<user>
   SMTP_PASSWORD=<password>
   SMTP_USE_TLS=true
   EMAIL_FROM=no-reply@yourdomain.com
   ```
3. Note: Railway's own SMTP sending may need the Pro plan. Any external SMTP provider works regardless.
4. Decide on `REQUIRE_EMAIL_VERIFICATION`: it is currently `false` on your server. Keep it `false`
   until SMTP works — if you set it `true` without working SMTP, in production the app refuses to start.

---

## 5. Staging environment (strongly recommended)

So you never test on real staff again:

1. Railway → project → create a new **Environment** called `staging` (duplicate of production).
2. Give it its own Postgres and its own frontend (Netlify: a second site, or a deploy preview).
3. Point staging's `VITE_API_BASE_URL` / `FRONTEND_URL` at the staging URLs.
4. Workflow from now on: PR → CI → deploy to staging → you test → merge to main → production.

---

## 6. Screenshots — turn on only when ready

The code is in, but screenshots stay OFF until you do ALL of this. Order matters.

### 6a. MEGA S4 storage
1. In MEGA: File Management → Object storage → create a **private** bucket, e.g. `trackora-screenshots`.
2. Object storage → Keys → create an Access Key + Secret Key.
3. Pick the region closest to you. MEGA S4 endpoints look like:
   - `s3.g.s4.mega.io` (global) with the region set separately, or a regional endpoint.
   - Regions include Amsterdam (`eu-central-1`), Luxembourg, Montreal, Vancouver, and newer ones
     (Tokyo/Paris shown in their apps). Check MEGA's current endpoint list and use the nearest.

### 6b. Railway backend variables
```
S3_ENDPOINT_URL=https://s3.g.s4.mega.io      # use the endpoint MEGA shows you
S3_REGION=<your region, e.g. eu-central-1>
S3_ACCESS_KEY_ID=<access key>
S3_SECRET_ACCESS_KEY=<secret key>
S3_SCREENSHOT_BUCKET=trackora-screenshots
SCREENSHOT_ENCRYPTION_KEY=<generate: see below>
```
Generate the encryption key on the server (never reuse, keep a safe copy — if lost, every stored
screenshot is unreadable):
```
python -m app.storage_tool gen-key
```
Test the connection (from a Railway one-off shell in the backend service):
```
python -m app.storage_tool check
```
It should print: "OK: wrote, read back and deleted an encrypted test file."

### 6c. Policy wording (LEGAL — do before switching on)
The monitoring policy employees accept must say screenshots are taken. The code already swaps in
screenshot wording when you switch it on, and it is written as **silent capture** (no on-screen
indicator), per your decision. Have your legal/HR person approve the wording in
`backend/app/core/monitoring_policy.py` (the `screenshot_*` text) before you switch on. Nothing is
captured from an employee until they accept the new policy version in the desktop app.

### 6d. Desktop capture (NOT built yet)
The desktop Windows app does **not** take screenshots yet. That code still needs to be written
(capture on a timer, upload to `POST /screenshots/`, respect the server's "allowed/next_in_seconds").
After it's built you ship a **new installer** and every employee installs it.

### 6e. Switch on
Only after 6a–6d: set the organization slug(s) in Railway:
```
SCREENSHOT_ORG_SLUGS=billiontag-creation-pvt   # your real slug(s), comma separated
SCREENSHOT_INTERVAL_MINUTES=10
SCREENSHOT_RETENTION_DAYS=30
```
From that moment each listed org's employees must re-accept the policy in the desktop app before
anything is captured; until they accept, their activity tracking pauses. So announce it and switch on
at the start of a work day.

### 6f. Auto-delete job
Old screenshots are deleted after the retention period. Add a daily Railway cron service (backend
image) running:
```
python -m app.storage_tool purge
```

---

## 7. Screen Recordings (video)

Not built, and intentionally left as a placeholder page. Full-day video is ~800 GB/employee/month —
very expensive. If you ever want it, do short clips, not continuous video, and plan storage first.

---

## Priority order (recommended)

1. Deploy the fixes (section 1) + migration.
2. Turn on database backups (section 2).
3. Email SMTP (section 4) so password reset works.
4. Staging environment (section 5).
5. Singapore move (section 3).
6. Screenshots, when desktop capture is built and legal has approved (section 6).
