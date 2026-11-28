# Register a daily Trackora backup as a Windows Scheduled Task (run elevated once to install).
# Secrets are read from the backend .env / machine environment; do not hard-code them here.
$ErrorActionPreference = "Stop"
$backend = "C:\trackora\backend"
$python  = Join-Path $backend ".venv\Scripts\python.exe"
$action  = New-ScheduledTaskAction -Execute $python -Argument "-m app.backup backup" -WorkingDirectory $backend
$trigger = New-ScheduledTaskTrigger -Daily -At 2:30AM
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable
Register-ScheduledTask -TaskName "TrackoraDatabaseBackup" -Action $action -Trigger $trigger `
    -Settings $settings -Description "Trackora database backup (encrypted, verified, pruned)" -RunLevel Limited
Write-Host "Registered scheduled task 'TrackoraDatabaseBackup' (daily 02:30)."
