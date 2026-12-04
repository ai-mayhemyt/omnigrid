$ErrorActionPreference = "Stop"
$DataDir = if ($env:OMNIGRID_DATA_DIR) { $env:OMNIGRID_DATA_DIR } else { Join-Path $env:APPDATA "OmniGrid" }
$PidFile = Join-Path $DataDir "omnigrid.pid"

if (-not (Test-Path $PidFile)) {
  Write-Host "OmniGrid background PID file not found."
  exit 0
}

$TargetPid = Get-Content $PidFile -ErrorAction SilentlyContinue
if ($TargetPid -and (Get-Process -Id $TargetPid -ErrorAction SilentlyContinue)) {
  Stop-Process -Id $TargetPid -Force
  Write-Host "OmniGrid background server stopped (PID $TargetPid)."
} else {
  Write-Host "OmniGrid background process is not running."
}
Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
