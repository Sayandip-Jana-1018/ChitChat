$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$backendDirectory = Join-Path $projectRoot 'backend'
$frontendDirectory = Join-Path $projectRoot 'frontend'
$python = Join-Path $backendDirectory '.venv\Scripts\python.exe'
$alembic = Join-Path $backendDirectory '.venv\Scripts\alembic.exe'

if (-not (Test-Path -LiteralPath $python)) {
  throw 'Backend virtual environment is missing. Create backend/.venv, then install backend/requirements.txt.'
}

# A virtual environment can exist while still being empty (for example after a
# Python upgrade).  Make that common recovery path obvious instead of reporting
# it as a missing environment.
& $python -c 'import alembic, uvicorn' 2>$null
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $alembic)) {
  throw 'Backend dependencies are not installed in backend/.venv. Run: cd backend; .\.venv\Scripts\python.exe -m pip install -r requirements.txt'
}

# Migrations run from backend/ so Alembic resolves its local alembic.ini and script location.
Push-Location $backendDirectory
try {
  & $alembic upgrade head
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
finally {
  Pop-Location
}

# Clean up any orphaned process on port 8000 before launching
Get-NetTCPConnection -LocalPort 8000 -ErrorAction SilentlyContinue | ForEach-Object {
  if ($_.OwningProcess -gt 0) {
    Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
  }
}
Start-Sleep -Milliseconds 300

# The API stays on its documented localhost port; Next reads that from frontend/.env.local.
$api = Start-Process -FilePath $python -ArgumentList '-m', 'uvicorn', 'app.main:app', '--port', '8000' -WorkingDirectory $backendDirectory -PassThru -NoNewWindow

try {
  & pnpm --dir $frontendDirectory dev
  exit $LASTEXITCODE
}
finally {
  if (-not $api.HasExited) {
    Stop-Process -Id $api.Id -Force
  }
}
