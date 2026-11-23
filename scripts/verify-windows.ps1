# Runs the Windows desktop checks (restore, build, test) and saves the complete output to
# desktop\windows\verify-results.txt so it can be read afterwards. No secrets are involved.
#
# Usage (PowerShell):  cd C:\Users\HP\Desktop\Trackora ; .\scripts\verify-windows.ps1

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$sln  = Join-Path $root 'desktop\windows\Trackora.Windows.sln'
$out  = Join-Path $root 'desktop\windows\verify-results.txt'

& {
    "Started: $(Get-Date -Format o)"
    "--- dotnet --version";  dotnet --version
    "--- dotnet restore";    dotnet restore $sln
    "--- dotnet build";      dotnet build $sln --no-restore -c Release
    "--- dotnet test";       dotnet test $sln --no-build -c Release --logger "console;verbosity=normal"
    "Finished: $(Get-Date -Format o)"
} *>&1 | Tee-Object -FilePath $out

Write-Host ""
Write-Host "Saved to $out" -ForegroundColor Green
