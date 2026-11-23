# Trackora for Windows (desktop app, Step 11.1)

WPF application (C#, .NET 10) that employees install on their Windows PC. It signs in to the
existing Trackora FastAPI backend and lets the employee clock in, take breaks and clock out.

## Prerequisites
- Windows 10 (1809+) or Windows 11, x64
- [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0) (`dotnet --version` should print 10.x)
- A running Trackora backend (see `backend/README.md`)
- An employee account: an employee created in the admin dashboard **with a login**.
  Admin accounts without an employee profile are refused by the app (they cannot clock in).

## Build, test, run
```powershell
cd desktop\windows
dotnet restore Trackora.Windows.sln
dotnet build Trackora.Windows.sln
dotnet test Trackora.Windows.sln

$env:TRACKORA_API_BASE_URL = "http://localhost:8000"   # development backend
dotnet run --project Trackora.Desktop
```
Start hidden in the tray (what the Windows startup entry does): `dotnet run --project Trackora.Desktop -- --tray`

## Configuration
| Variable | Meaning | Default |
|---|---|---|
| `TRACKORA_API_BASE_URL` | Backend address. `/api/v1` is added automatically. | `http://localhost:8000` |
| `TRACKORA_MONITORING_POLICY_URL` | HTTPS link opened by "View monitoring policy". | none |

Plain `http://` is accepted **only for localhost**. Any other server must use `https://`; otherwise
the app shows a configuration error and does not start.

## Solution layout
- `Trackora.Core` - models matching the API JSON, interfaces, session state and business rules (no I/O).
- `Trackora.Infrastructure` - typed HTTP client, auth/profile/status/attendance services, DPAPI token
  store, Windows startup registration, redacting file logger.
- `Trackora.Desktop` - WPF views, MVVM view models, system tray, dependency injection (`App.xaml.cs`).
- `Trackora.Tests` - unit and service tests (xUnit) using a scripted fake HTTP server.

## API integration (real endpoints, no mocks)
| Purpose | Call |
|---|---|
| Sign in | `POST /api/v1/auth/login` `{email, password, organization_slug}` -> `{access_token, refresh_token, expires_in, ...}` |
| Renew session | `POST /api/v1/auth/refresh` `{refresh_token}` (rotating: each token works once) |
| Current user | `GET /api/v1/auth/me` (`employee_id` must be present) |
| Sign out | `POST /api/v1/auth/logout` `{refresh_token}` |
| Employee profile | `GET /api/v1/employees/me` |
| Status (source of truth) | `GET /api/v1/attendance/my-status` |
| Actions | `POST /api/v1/attendance/clock-in`, `clock-out`, `break-start`, `break-end` |

- Actions send **no employee id and no time**. The server identifies the employee from the token and
  uses its own clock. The buttons are enabled only from the server's `allowed_actions`.
- The screen ticks seconds locally between updates for display only, and re-reads the server every 60 s.
- Errors are mapped to clear messages: wrong credentials (401), lockout (429 with wait time), network
  failure, server unavailable (502/503/504), conflicts such as "already clocked in" (409), validation (422).
- Token expiry: an expired access token is renewed silently with the refresh token (once, then the
  request is retried). If the refresh token is also invalid the app returns to the sign-in screen.

## Security and privacy behaviour
- The password is never stored. With "Keep me signed in", only the organization slug, email and the
  rotating **refresh token** are saved, encrypted with Windows DPAPI (current Windows user) in
  `%LOCALAPPDATA%\Trackora\session.bin`. Access tokens live in memory only.
- Logs (`%LOCALAPPDATA%\Trackora\logs`) contain events (sign-in, sign-out, session expired, action names,
  HTTP status) but never passwords, tokens or request bodies; a redactor masks anything token-like.
- The app records **only** what the employee does with the four buttons. It has no screenshots, screen
  recording, keylogging, application or website tracking, or idle detection.
- A green banner and a green tray-icon dot are shown whenever the server reports an open work session.
- "Start with Windows" is off by default and per user (`HKCU\...\Run`, no admin rights). It only opens
  the tray; the employee must still sign in and press Clock In. Nothing clocks in automatically.
- Closing or minimizing the window hides it to the tray. **Exit** asks for confirmation while clocked in
  (exiting does not clock out). Logging out while clocked in leaves the session open on the server.

## Known limits
See the Step 11.1 report: no installer yet, no attendance history screen, monitoring-policy text comes
from a URL setting (the backend has no policy endpoint), single-user per Windows account.

## Activity monitoring (Step 12)

While an employee is **signed in, clocked in, not on a break, and has accepted the monitoring policy**, and the
backend confirms this (`GET /activity/tracking-status`), Trackora records:

- the **foreground application's process name and id** (`GetForegroundWindow` + `GetWindowThreadProcessId`),
  with start, end and duration;
- whether the employee is **active or idle** (`GetLastInputInfo`, timing only). Idle starts at the moment of the
  last input. Default threshold 5 minutes; set `TRACKORA_IDLE_THRESHOLD_SECONDS` (30 – 7200) to change it.

It never records window titles, URLs, document names, keystrokes, passwords, clipboard, messages, screenshots or
screen contents, and nothing outside an authorized work session. The dashboard always shows **Tracking Active /
Paused / Stopped**, the current application and active/idle; **Monitoring information** shows the policy text
served by the backend with an Accept button. Nothing is recorded until the policy is accepted.

Tracking stops at once on clock-out, break start, sign-out, expired sign-in, a 401/403 from the server, or when the
server cannot confirm the session for more than 10 minutes. Recorded events are queued in
`%LOCALAPPDATA%\Trackora\activity-queue.bin` (encrypted for the Windows user, DPAPI), uploaded in batches of up to
200 (every 30 s and on clock-out/break/sign-out), kept through outages (exponential back-off) and discarded only
after 14 days or when the server permanently rejects them. Uploads are idempotent (client event ids).

Code: `Trackora.Core/Activity` (tracker, uploader, coordinator, rules), `Trackora.Infrastructure/Activity` and
`/Windows` (API client, queue, Win32 providers), `Trackora.Desktop/ViewModels/ActivityMonitorViewModel.cs` (UI).

## Live screen sharing (consent based)

An administrator, or the employee's own manager, can ask to view the screen live. The app never shares by itself:

1. While the employee is signed in and **working**, the app checks for a request every 5 seconds (this also marks it online).
2. A request opens a prompt naming who is asking. **Decline**, closing the prompt, or not answering in time means no.
3. **Allow** asks the server for a short-lived publish token, then shows the Windows/Chromium screen picker. Cancelling the picker shares nothing.
4. While sharing, a red always-on-top panel shows who requested it, a live preview of exactly what is sent, and **Stop Sharing**.
5. Sharing stops at once on Stop Sharing, a server stop (viewer stopped, clock-out, break, logout, expiry, maximum time), sign-out, lost authorization, the capture ending, or 45 s without reaching the server.

Video goes directly to LiveKit Cloud over WebRTC; nothing is recorded. The LiveKit API secret never reaches this app.
Capture uses WebView2 (Microsoft Edge WebView2 Runtime, included in Windows 11) with the bundled LiveKit JS client
(`Trackora.Desktop/wwwroot`, Apache-2.0, see THIRD-PARTY-NOTICES.txt). The page is local, navigation elsewhere is blocked,
camera/microphone are denied, and screen capture is allowed by the host only while an approved share is starting.

Compatibility check (captures for 2 seconds, sends nothing): `Trackora.exe --screen-share-selftest`.
The report is saved to `%LOCALAPPDATA%\Trackora\screenshare-selftest.txt`.
