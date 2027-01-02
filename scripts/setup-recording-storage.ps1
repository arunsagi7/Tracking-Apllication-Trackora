# Tests the recording storage (MEGA S4) and prepares the Railway variables. See backend/scripts/setup_recording_storage.py
$ErrorActionPreference = "Stop"
$backend = Join-Path (Split-Path $PSScriptRoot -Parent) "backend"
$python = Join-Path $backend ".venv\Scripts\python.exe"
if (-not (Test-Path $python)) {
    Write-Host "First run: preparing Python (a few minutes)..."
    if (Get-Command py -ErrorAction SilentlyContinue) { py -3 -m venv (Join-Path $backend ".venv") }
    else { python -m venv (Join-Path $backend ".venv") }
    if (-not (Test-Path $python)) { throw "Python 3.13 or newer is needed: https://www.python.org/downloads/" }
}
& $python -m pip install --quiet --disable-pip-version-check -r (Join-Path $backend "requirements.txt")
if ($LASTEXITCODE -ne 0) { throw "The Python packages could not be installed." }
& $python (Join-Path $backend "scripts\setup_recording_storage.py") @args
exit $LASTEXITCODE
