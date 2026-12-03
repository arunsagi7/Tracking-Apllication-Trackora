# TRACKORA

Employee productivity and workforce-intelligence platform: attendance, application and idle time, and
productivity analytics for organizations.

## What works today

| Component | Folder | Status |
|---|---|---|
| Backend API (FastAPI, PostgreSQL) | `backend/` | Working: organizations, login and roles, employees, departments, attendance, activity monitoring, analytics and CSV export |
| Admin dashboard (React) | `frontend/admin-dashboard/` | Working: Dashboard, Employees, Departments, Attendance, Activity Logs, Analytics, Reports, Settings |
| Windows desktop app (WPF, .NET 10) | `desktop/windows/` | Working: sign-in, clock in/out, breaks, system tray, foreground-application and idle tracking |

## Not built yet

- Windows installer, auto-update and a Windows service (`desktop/windows/Trackora.Agent.Service`, `Trackora.Updater`)
- macOS app (`desktop/macos/` is empty)
- A hosted HTTPS deployment. The pieces to deploy now exist — backend and frontend `Dockerfile`s,
  GitHub Actions CI (`.github/workflows/ci.yml`), a manual staging-deploy workflow, and Railway
  Infrastructure-as-Code (`.railway/railway.ts`) — but no environment has been stood up yet
- Screenshots, screen recording and live screen viewing are **deliberately not collected**; the monitoring policy
  employees accept says so.

## What is monitored

While an employee is clocked in, the desktop app records the name of the foreground application and whether the
employee is active or idle. It does not record keystrokes, screenshots, window titles, web addresses, clipboard
contents, or anything on breaks or after clock-out. The wording is in `backend/app/core/monitoring_policy.py`.

## Attendance rules worth knowing

- Times are measured by the server, in the organization's time zone.
- A work session that is still open at the organization's local midnight is closed at that midnight, so "today"
  never exceeds 24 hours. The employee clocks in again on the new day.

## Run it locally (Windows)

1. Backend: `cd backend`, install `requirements.txt`, copy `.env.example` to `.env` and fill it in, then
   `python -m alembic upgrade head` and `python -m uvicorn app.main:app --reload --port 8000`.
   Use the same Python for pip, alembic and uvicorn (`py -3.14 -m ...` if you have several versions).
2. Admin dashboard: `cd frontend\admin-dashboard`, `npm install`, `npm run dev`, open http://localhost:5173.
3. Desktop app: `cd desktop\windows\Trackora.Desktop`, `dotnet run`. It talks to `http://localhost:8000` by default;
   set `TRACKORA_API_BASE_URL` for another server (anything other than localhost must be HTTPS).

## Tests

- Backend: `cd backend`, `python -m pytest`
- Frontend: `cd frontend\admin-dashboard`, `npm test`, `npm run build`
- Desktop: `cd desktop\windows`, `dotnet test`

## Before putting it on a server

Set `ENVIRONMENT=production`, use HTTPS, set `TRUSTED_PROXY_HOPS` to the number of proxies in front of the API, set
`ALLOW_PUBLIC_REGISTRATION=false` once your own organization exists, and use new secrets and a new database
password. Never commit `.env`.
