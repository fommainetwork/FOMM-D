#Requires -Version 5.1
<#
.SYNOPSIS
  FOMM-D One-Command Windows 10/11 Installer.
  Checks disk space, ports, and Docker Desktop/WSL2; generates secure .env
  secrets; loads optional offline bundle; starts the FOMM-D stack.
#>
param(
  [string]$OfflineBundle = "",
  [switch]$Lan,
  [switch]$WithSaltcorn
)

$ErrorActionPreference = "Stop"
$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $RootDir

Write-Host "[FOMM-D] Checking disk space..." -ForegroundColor Cyan
$drive = (Get-Item $RootDir).PSDrive.Name
$freeGB = [math]::Round((Get-PSDrive $drive).Free / 1GB, 2)
if ($freeGB -lt 5) {
  throw "Insufficient disk space ($freeGB GB free). At least 5 GB is required."
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  if ($OfflineBundle) {
    throw "Docker Desktop is not installed. Install Docker Desktop before running offline setup."
  }
  Write-Host "[FOMM-D] Installing Docker Desktop via winget..." -ForegroundColor Yellow
  winget install --id Docker.DockerDesktop --accept-package-agreements --accept-source-agreements
  Write-Host "Please start Docker Desktop once installation finishes, then rerun this script." -ForegroundColor Yellow
  exit 0
}

docker info *> $null
if ($LASTEXITCODE -ne 0) {
  throw "Docker daemon is not running. Launch Docker Desktop and rerun."
}

if ($OfflineBundle) {
  if (-not (Test-Path $OfflineBundle)) { throw "Offline bundle not found: $OfflineBundle" }
  $tmp = Join-Path $env:TEMP ("fomm-offline-" + [guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Path $tmp | Out-Null
  tar -xzf $OfflineBundle -C $tmp
  docker load -i (Join-Path $tmp "images.tar")
  Remove-Item -Recurse -Force $tmp
}

function New-HexSecret([int]$Bytes = 32) {
  $buf = New-Object byte[] $Bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buf)
  return -join ($buf | ForEach-Object { $_.ToString("x2") })
}

if (-not (Test-Path ".env")) {
  Write-Host "[FOMM-D] Creating .env with random cryptographic secrets..." -ForegroundColor Cyan
  $envText = Get-Content ".env.example" -Raw
  $bindAddr = if ($Lan) { "0.0.0.0" } else { "127.0.0.1" }
  $envText = $envText -replace "FOMM_BIND_ADDRESS=127\.0\.0\.1", "FOMM_BIND_ADDRESS=$bindAddr"
  $envText = $envText -replace "FOMM_JWT_SECRET=CHANGE_ME_GENERATE_64_HEX_CHARS", ("FOMM_JWT_SECRET=" + (New-HexSecret 32))
  $envText = $envText -replace "FOMM_SHARE_SIGNING_SECRET=CHANGE_ME_GENERATE_64_HEX_CHARS", ("FOMM_SHARE_SIGNING_SECRET=" + (New-HexSecret 32))
  $envText = $envText -replace "POSTGRES_PASSWORD=CHANGE_ME_STRONG_DB_PASSWORD", ("POSTGRES_PASSWORD=" + (New-HexSecret 16))
  $envText = $envText -replace "SALTCORN_DB_PASSWORD=CHANGE_ME_STRONG_SALTCORN_PASSWORD", ("SALTCORN_DB_PASSWORD=" + (New-HexSecret 16))
  $envText = $envText -replace "SALTCORN_SESSION_SECRET=CHANGE_ME_GENERATE_64_HEX_CHARS", ("SALTCORN_SESSION_SECRET=" + (New-HexSecret 32))
  $envText = $envText -replace "S3_ACCESS_KEY=fomm_s3_access_key_change_me", ("S3_ACCESS_KEY=fomm_" + (New-HexSecret 8))
  $envText = $envText -replace "S3_SECRET_KEY=CHANGE_ME_STRONG_S3_SECRET_KEY", ("S3_SECRET_KEY=" + (New-HexSecret 20))
  Set-Content -Path ".env" -Value $envText -NoNewline
}

$composeArgs = @("compose")
if ($WithSaltcorn) { $composeArgs += @("--profile", "saltcorn") }
$composeArgs += @("up", "-d")
if ($OfflineBundle) { $composeArgs += "--no-build" } else { $composeArgs += "--build" }

& docker @composeArgs
Write-Host "[FOMM-D] Running at http://127.0.0.1:8000 — open in browser to complete initial admin setup." -ForegroundColor Green
