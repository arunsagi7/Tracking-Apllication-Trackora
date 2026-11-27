# Trackora Desktop — Windows installer

Packages the WPF desktop app as a per-user Windows installer using **Inno Setup 6**, over a
**self-contained** `dotnet publish` (the .NET 10 runtime is bundled, so target PCs need no .NET install).

> Status: **UNVERIFIED.** These files are a reviewed starting point. The installer must be built and
> tested on a clean Windows VM (install, launch, upgrade, uninstall) before it is called production-ready.

## Prerequisites (build machine)
- .NET 10 SDK
- [Inno Setup 6](https://jrsoftware.org/isinfo.php) (provides `ISCC.exe`)

## Build
```powershell
cd desktop\windows\installer
powershell -ExecutionPolicy Bypass -File .\build-installer.ps1 -Version 1.0.0 -ApiBaseUrl "https://api.yourdomain.com"
```
Output: `installer\dist\Trackora-Setup-1.0.0.exe`.

## What the installer does
- Installs per-user (no admin) to `%ProgramFiles%\Trackora` (or the per-user equivalent), matching the app's
  `asInvoker` manifest and DPAPI `CurrentUser` session storage.
- Start Menu shortcut; optional desktop shortcut and "start at sign-in" (both opt-in, unchecked by default).
- Sets `TRACKORA_API_BASE_URL` (and optionally `TRACKORA_WEB_APP_URL`) as per-user environment variables.
- **Upgrade:** a fixed `AppId` means a new version replaces the old in place; the app is closed first and reopened after.
- **Uninstall:** removes the installed program files. It deliberately **leaves** user data in
  `%LOCALAPPDATA%\Trackora` (encrypted session, offline activity queue, logs) so a reinstall keeps the session.
  Remove that folder by hand to wipe local data.

## What it never ships
- No `.env`, API secrets or private keys; no development database. `dotnet publish` emits only app binaries,
  `wwwroot`, and `livekit_ffi.dll`; the script also deletes any stray `.env`/`appsettings.*.json` before packaging.

## Runtime dependency
- **Microsoft Edge WebView2 Runtime** is required for the dashboard view and the consent screen-capture picker.
  It ships with current Windows 11. The installer warns (does not block) if it is missing; install it from
  https://developer.microsoft.com/microsoft-edge/webview2/ .

## Release requirements (not done here)
- **Code signing:** sign `Trackora.exe` and `Trackora-Setup-*.exe` with an EV/OV Authenticode certificate to avoid
  SmartScreen warnings. Add a signing step after `dotnet publish` and after `ISCC` (e.g. `signtool sign /fd SHA256 ...`).
- **Clean-machine test:** verify install, first launch + login, an upgrade over a previous version (session preserved),
  and uninstall (program removed, `%LOCALAPPDATA%\Trackora` left intact), on a fresh Windows VM.
- A branded application `.ico` (the project currently ships no custom icon); add `<ApplicationIcon>` to the csproj and
  reference it for the shortcuts.
