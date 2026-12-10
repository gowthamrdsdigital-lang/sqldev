# Registers a Windows Task Scheduler task "MediaStore" that starts the app when the PC boots
# (even before anyone logs in) and restarts it if it stops with an error.
# Run once from an Administrator PowerShell:
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
# Remove it again with:  Unregister-ScheduledTask -TaskName MediaStore -Confirm:$false

$ErrorActionPreference = 'Stop'
$dir  = Split-Path -Parent $PSScriptRoot                       # the media-store folder
$node = (Get-Command node -ErrorAction Stop).Source
$user = "$env:USERDOMAIN\$env:USERNAME"
New-Item -ItemType Directory -Force (Join-Path $dir 'logs') | Out-Null

# Run node.exe directly (no cmd.exe wrapper) so Stop-ScheduledTask really stops the app.
# The app writes its own log file because of "--log".
$action    = New-ScheduledTaskAction -Execute $node -Argument '--env-file-if-exists=.env src\server.js --log logs\server.log' -WorkingDirectory $dir
$trigger   = New-ScheduledTaskTrigger -AtStartup
# S4U = runs as you, whether or not you are logged in, without storing your Windows password.
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType S4U -RunLevel Limited
$settings  = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
              -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
              -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName 'MediaStore' -Description 'Media Store web app (port 8080)' `
  -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null

Write-Host "Task 'MediaStore' installed. Node: $node  Folder: $dir  User: $user"
Write-Host "Start now:  Start-ScheduledTask MediaStore    Stop: Stop-ScheduledTask MediaStore"
Write-Host "Log file:   $dir\logs\server.log"
