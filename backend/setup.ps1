# TRACKORA backend one-command local setup (Windows PowerShell).
# Usage:  powershell -ExecutionPolicy Bypass -File .\setup.ps1
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Fail($msg) { Write-Host "ERROR: $msg" -ForegroundColor Red; exit 1 }
function Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }

Step "Locating Python 3.13+"
$py = $null
foreach ($candidate in @(@('py','-3.13'), @('py','-3.14'), @('py','-3'), @('python'))) {
    try {
        $exe = $candidate[0]; $rest = @($candidate | Select-Object -Skip 1)
        $v = & $exe @rest -c "import sys; print('%d.%d' % sys.version_info[:2])" 2>$null
        if ($LASTEXITCODE -eq 0 -and [version]$v -ge [version]'3.13') { $py = @{ exe = $exe; args = $rest }; Write-Host "Using Python $v"; break }
    } catch { }
}
if (-not $py) { Fail "Python 3.13+ not found. Install it from https://www.python.org/downloads/ (tick 'Add to PATH') and re-run." }

Step "Creating virtual environment"
if (-not (Test-Path .venv)) { & $py.exe @($py.args) -m venv .venv; if ($LASTEXITCODE -ne 0) { Fail "venv creation failed" } }
$venvPy = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"

Step "Installing dependencies"
& $venvPy -m pip install --upgrade pip -q
& $venvPy -m pip install --no-cache-dir -r requirements.txt
if ($LASTEXITCODE -ne 0) { Fail "pip install failed" }

Step "Configuring PostgreSQL and .env"
& $venvPy scripts\bootstrap_dev.py
if ($LASTEXITCODE -ne 0) { Fail "Database bootstrap failed" }

Step "Running migrations"
& $venvPy -m alembic upgrade head
if ($LASTEXITCODE -ne 0) { Fail "Migrations failed" }

Step "Running tests"
& $venvPy -m pytest -q
if ($LASTEXITCODE -ne 0) { Fail "Tests failed" }

Step "Starting API at http://localhost:8000  (Ctrl+C to stop)"
Write-Host "Health: http://localhost:8000/api/v1/health   Docs: http://localhost:8000/docs"
& $venvPy -m uvicorn app.main:app --reload --port 8000
