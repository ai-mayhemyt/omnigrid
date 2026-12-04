param(
  [int]$Port = 8080
)

$ErrorActionPreference = "Stop"
$AppDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$DataDir = if ($env:OMNIGRID_DATA_DIR) { $env:OMNIGRID_DATA_DIR } else { Join-Path $env:APPDATA "OmniGrid" }
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

$PidFile = Join-Path $DataDir "omnigrid.pid"
$LogFile = Join-Path $DataDir "omnigrid.log"
$ErrLogFile = Join-Path $DataDir "omnigrid.err.log"

if (Test-Path $PidFile) {
  $ExistingPid = Get-Content $PidFile -ErrorAction SilentlyContinue
  if ($ExistingPid -and (Get-Process -Id $ExistingPid -ErrorAction SilentlyContinue)) {
    Write-Host "OmniGrid is already running in background (PID $ExistingPid)."
    exit 0
  }
  Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
}

Push-Location $AppDir
try {
  if (-not (Test-Path (Join-Path $AppDir "dist"))) {
    Write-Host "Building OmniGrid production bundle..."
    & npm.cmd run build
  }

  $env:NODE_ENV = "production"
  $env:PORT = "$Port"
  $env:OMNIGRID_DATA_DIR = $DataDir

  $TsxCli = Join-Path $AppDir "node_modules\tsx\dist\cli.mjs"
  if (Test-Path $TsxCli) {
    $Proc = Start-Process -FilePath "node" -ArgumentList "`"$TsxCli`" `"$AppDir\server.ts`" --prod" -WorkingDirectory $AppDir -WindowStyle Hidden -RedirectStandardOutput $LogFile -RedirectStandardError $ErrLogFile -PassThru
  } else {
    $Proc = Start-Process -FilePath "npm.cmd" -ArgumentList "start" -WorkingDirectory $AppDir -WindowStyle Hidden -RedirectStandardOutput $LogFile -RedirectStandardError $ErrLogFile -PassThru
  }

  Set-Content -Path $PidFile -Value $Proc.Id
  Write-Host "OmniGrid started in background on port $Port (PID $($Proc.Id))."
  Write-Host "Config path: $(Join-Path $DataDir 'omnigrid-config.json')"
  Write-Host "Logs: $LogFile"
} finally {
  Pop-Location
}
