<#
  Builds the Trackora desktop Windows installer.

  Steps:
    1. dotnet publish  -> self-contained win-x64 (bundles the .NET 10 runtime; no .NET prerequisite on the target PC)
    2. ISCC (Inno Setup) -> installer\dist\Trackora-Setup-<version>.exe

  Prerequisites on the BUILD machine:
    * .NET 10 SDK
    * Inno Setup 6 (https://jrsoftware.org/isinfo.php), with ISCC.exe on PATH or at the default location.

  Usage (from desktop\windows\installer):
    powershell -ExecutionPolicy Bypass -File .\build-installer.ps1 -Version 1.0.0 -ApiBaseUrl "https://api.yourdomain.com"

  This script never copies .env, secrets or a development database into the package.
#>
param(
  [string]$Version = "1.0.0",
  [Parameter(Mandatory = $true)][string]$ApiBaseUrl,
  [string]$WebAppUrl = "",
  [string]$Runtime = "win-x64"
)

$ErrorActionPreference = "Stop"
$here       = Split-Path -Parent $MyInvocation.MyCommand.Path          # ...\desktop\windows\installer
$projectDir = Split-Path -Parent $here                                 # ...\desktop\windows
$csproj     = Join-Path $projectDir "Trackora.Desktop\Trackora.Desktop.csproj"
$publishDir = Join-Path $here "publish"
$icoFile    = Join-Path $projectDir "Trackora.Desktop\Resources\trackora.ico"
$bannerFile = Join-Path $here "assets\wizard-banner.png"

if (-not (Test-Path $icoFile) -or -not (Test-Path $bannerFile)) {
  Write-Host "==> Generating Trackora installer branding assets" -ForegroundColor Cyan
  & (Join-Path $here "generate-branding.ps1")
}

Write-Host "==> Cleaning previous publish output" -ForegroundColor Cyan
if (Test-Path $publishDir) { Remove-Item -Recurse -Force $publishDir }

Write-Host "==> dotnet publish (self-contained $Runtime, version $Version)" -ForegroundColor Cyan
dotnet publish $csproj `
  -c Release -r $Runtime --self-contained true `
  /p:Version=$Version /p:PublishSingleFile=false `
  -o $publishDir
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed ($LASTEXITCODE)" }

# Safety net: make sure nothing sensitive slipped into the publish folder.
$banned = Get-ChildItem -Recurse $publishDir -Include ".env","*.env","appsettings.*.json" -ErrorAction SilentlyContinue
if ($banned) { $banned | ForEach-Object { Write-Warning "Removing from package: $($_.FullName)"; Remove-Item -Force $_.FullName } }

Write-Host "==> Locating Inno Setup compiler (ISCC)" -ForegroundColor Cyan
function Find-Iscc {
  $cmd = Get-Command ISCC.exe -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $paths = @(
    "$env:ProgramFiles\Inno Setup 6\ISCC.exe",
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
    "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
  )
  foreach ($c in $paths) { if (Test-Path $c) { return $c } }
  # Inno Setup records its install folder in the Windows uninstall registry key (per-machine and per-user).
  $keys = @(
    "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1",
    "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1",
    "HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1"
  )
  foreach ($k in $keys) {
    $loc = (Get-ItemProperty -Path $k -Name InstallLocation -ErrorAction SilentlyContinue).InstallLocation
    if ($loc) { $exe = Join-Path $loc "ISCC.exe"; if (Test-Path $exe) { return $exe } }
  }
  return $null
}
$iscc = Find-Iscc
if (-not $iscc) { throw "ISCC.exe not found. Install Inno Setup 6 (winget install JRSoftware.InnoSetup), open a NEW terminal, and re-run." }
Write-Host "    using $iscc"

Write-Host "==> Compiling installer" -ForegroundColor Cyan
$issArgs = @("/DAppVersion=$Version", "/DApiBaseUrl=$ApiBaseUrl", "/DPublishDir=$publishDir")
if ($WebAppUrl) { $issArgs += "/DWebAppUrl=$WebAppUrl" }
& $iscc @issArgs (Join-Path $here "Trackora.iss")
if ($LASTEXITCODE -ne 0) { throw "ISCC failed ($LASTEXITCODE)" }

Write-Host "==> Done. Installer is in installer\dist" -ForegroundColor Green
Get-ChildItem (Join-Path $here "dist") -Filter "Trackora-Setup-*.exe" | Select-Object Name, Length, LastWriteTime
