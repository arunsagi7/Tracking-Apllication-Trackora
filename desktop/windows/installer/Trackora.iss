; Trackora Desktop — Windows installer (Inno Setup 6)
; Per-user install (no admin), self-contained publish (bundles the .NET 10 runtime).
; Build with installer/build-installer.ps1, which publishes the app and then compiles this script.
;
; UNVERIFIED until built and tested on a clean Windows VM. Never package .env, secrets or a dev DB.

#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif
; The backend the app talks to. Override at build time: ISCC /DApiBaseUrl="https://api.yourdomain.com"
#ifndef ApiBaseUrl
  #define ApiBaseUrl "https://REPLACE-with-your-backend.example.com"
#endif
; Optional: the web dashboard URL the app can open. Defaults to blank (the app falls back on its own rules).
#ifndef WebAppUrl
  #define WebAppUrl ""
#endif
; The folder produced by `dotnet publish` (set by build-installer.ps1).
#ifndef PublishDir
  #define PublishDir "publish"
#endif

[Setup]
; A STABLE GUID identifies the product across versions so upgrades replace in place. Do not change it between releases.
AppId={{8F3A1C7E-2B4D-4E9A-9C21-7D5E0A6B1F44}
AppName=Trackora
AppVerName=Trackora {#AppVersion}
AppVersion={#AppVersion}
VersionInfoVersion={#AppVersion}
VersionInfoProductName=Trackora Desktop
VersionInfoDescription=Trackora Workforce & Virtual Office Installer
AppPublisher=Trackora
#if WebAppUrl != ""
AppPublisherURL={#WebAppUrl}
AppSupportURL={#WebAppUrl}
#endif
DefaultDirName={autopf}\Trackora
DefaultGroupName=Trackora
DisableProgramGroupPage=yes
DisableWelcomePage=no
; Per-user install: no administrator rights, matches the app's asInvoker manifest and DPAPI CurrentUser storage.
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=dist
OutputBaseFilename=Trackora-Setup-{#AppVersion}
SetupIconFile=..\Trackora.Desktop\Resources\trackora.ico
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern dynamic windows11 hidebevels
WizardSizePercent=110
WizardImageFile=assets\wizard-banner.png
WizardImageStretch=yes
WizardSmallImageFile=assets\wizard-small.png
WizardImageBackColor=#000000
WizardSmallImageBackColor=#ffffff
WizardBackColor=#ffffff
WizardBackColorDynamicDark=#0a0704
; Close a running Trackora before upgrading, then reopen it afterwards.
CloseApplications=yes
RestartApplications=yes
UninstallDisplayName=Trackora
UninstallDisplayIcon={app}\Trackora.exe
; Persist the backend URL as a per-user environment variable and notify the system.
ChangesEnvironment=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
SetupAppTitle=Trackora Setup
SetupWindowTitle=Install Trackora
WelcomeLabel1=Welcome to Trackora
WelcomeLabel2=Install Trackora Desktop (v{#AppVersion}) on your Windows PC.%n%nTrackora connects your attendance, activity insights, and Virtual Office presence with your team workspace.%n%nClick Next to continue.
FinishedHeadingLabel=Trackora is ready
FinishedLabel=Trackora has been installed on your computer. You can launch it anytime from the Start Menu or system tray.

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; GroupDescription: "Shortcuts:"; Flags: unchecked
Name: "autostart"; Description: "Start Trackora automatically when I sign in to Windows"; GroupDescription: "Startup:"

[Files]
; The entire self-contained publish output. Exclude anything that must never ship.
Source: "{#PublishDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion; \
  Excludes: "*.env,.env,appsettings.*.json,*.pdb,*.dev.*,*.map"

[Icons]
Name: "{group}\Trackora"; Filename: "{app}\Trackora.exe"
Name: "{userdesktop}\Trackora"; Filename: "{app}\Trackora.exe"; Tasks: desktopicon
; Auto-start at Windows sign-in so the attendance window opens immediately on laptop login.
Name: "{userstartup}\Trackora"; Filename: "{app}\Trackora.exe"; Tasks: autostart

[Registry]
; Backend configuration as per-user environment variables (read by ApiOptions.FromEnvironment).
Root: HKCU; Subkey: "Environment"; ValueType: string; ValueName: "TRACKORA_API_BASE_URL"; \
  ValueData: "{#ApiBaseUrl}"; Flags: preservestringtype uninsdeletevalue
#if WebAppUrl != ""
Root: HKCU; Subkey: "Environment"; ValueType: string; ValueName: "TRACKORA_WEB_APP_URL"; \
  ValueData: "{#WebAppUrl}"; Flags: preservestringtype uninsdeletevalue
#endif

[Run]
Filename: "{app}\Trackora.exe"; Description: "Launch Trackora"; Flags: nowait postinstall skipifsilent

; NOTE: user data (session.bin, the offline activity queue, logs) lives in %LOCALAPPDATA%\Trackora, which is
; deliberately NOT listed under [UninstallDelete]. Uninstall leaves it in place so a reinstall keeps the session;
; the user can remove that folder manually. Upgrades never touch it because it is outside {app}.

[Code]
// Warn (do not block) if the Microsoft Edge WebView2 Runtime is missing: the dashboard view and the
// consent screen-capture picker need it. Evergreen runtime is present on current Windows 11 by default.
function WebView2Installed(): Boolean;
var
  v: string;
begin
  Result :=
    RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', v) or
    RegQueryStringValue(HKLM, 'SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', v) or
    RegQueryStringValue(HKCU, 'SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', v);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if (CurStep = ssPostInstall) and (not WebView2Installed()) then
    MsgBox('Trackora needs the Microsoft Edge WebView2 Runtime, which was not detected on this PC.' + #13#10 +
           'Install it from https://developer.microsoft.com/microsoft-edge/webview2/ before using live screen sharing.',
           mbInformation, MB_OK);
end;
