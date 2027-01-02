# generate-branding.ps1
# ---------------------------------------------------------------------------
# Trackora installer / app branding generator.
#
# The authoritative artwork is produced by gen_installer_art.py (Pillow),
# which renders the amber / cream "Work . Track . Analyse" dashboard look:
#   assets\wizard-banner.png   328x628   (Inno WizardImageFile)
#   assets\wizard-small.png    110x110   (Inno WizardSmallImageFile, white bg)
#   ..\Trackora.Desktop\Resources\trackora.ico   (app + SetupIconFile)
#
# This script just drives that Python generator so running it reproduces the
# CURRENT design instead of silently reverting to an older one. The committed
# PNG/ICO files in the repo are the source of truth for a build; you only need
# to run this when you want to regenerate them.
# ---------------------------------------------------------------------------

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$gen  = Join-Path $here "gen_installer_art.py"

function Resolve-Python {
    foreach ($cmd in @("python", "py", "python3")) {
        $p = Get-Command $cmd -ErrorAction SilentlyContinue
        if ($p) { return $p.Source }
    }
    return $null
}

$py = Resolve-Python
if (-not $py) {
    Write-Warning "Python not found. The committed branding assets are already in the repo and will be used for the build as-is."
    Write-Host   "To regenerate: install Python 3 + Pillow (pip install pillow), then re-run this script."
    exit 0
}

# Ensure Pillow is available (install into the user scope if missing).
& $py -c "import PIL" 2>$null
if ($LASTEXITCODE -ne 0) {
    Write-Host "Installing Pillow..."
    & $py -m pip install --user --quiet pillow
}

Write-Host "Generating Trackora branding via $gen ..."
& $py $gen
if ($LASTEXITCODE -ne 0) { throw "gen_installer_art.py failed." }

# Place the outputs where the installer and app expect them.
$assets    = Join-Path $here "assets"
$resources = Join-Path $here "..\Trackora.Desktop\Resources"
New-Item -ItemType Directory -Force -Path $assets    | Out-Null
New-Item -ItemType Directory -Force -Path $resources | Out-Null

Copy-Item (Join-Path $here "wizard-banner.png") (Join-Path $assets "wizard-banner.png") -Force
Copy-Item (Join-Path $here "wizard-small.png")  (Join-Path $assets "wizard-small.png")  -Force
Copy-Item (Join-Path $here "trackora.ico")      (Join-Path $resources "trackora.ico")   -Force

Write-Host "Branding updated:"
Write-Host "  assets\wizard-banner.png"
Write-Host "  assets\wizard-small.png"
Write-Host "  ..\Trackora.Desktop\Resources\trackora.ico"
