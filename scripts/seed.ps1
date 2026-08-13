$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$backendDirectory = Join-Path $projectRoot 'backend'
$python = Join-Path $backendDirectory '.venv\Scripts\python.exe'

if (-not (Test-Path -LiteralPath $python)) {
  throw 'Backend virtual environment is missing. Create it and install backend/requirements.txt first.'
}

# Execute in backend/ so the app reads the same local SQLite configuration as pnpm dev.
Push-Location $backendDirectory
try {
  & $python -m app.seed.seed
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
finally {
  Pop-Location
}
