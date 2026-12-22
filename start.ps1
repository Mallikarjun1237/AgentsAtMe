$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$LanIP = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.InterfaceAlias -notmatch "Loopback|vEthernet" -and $_.IPAddress -notmatch "^169\.254\." } | Select-Object -First 1 -ExpandProperty IPAddress)
if (-not $LanIP) { $LanIP = "127.0.0.1" }

Write-Host ""
Write-Host "=== Starting SovereignForge Control Plane ===" -ForegroundColor Cyan
Write-Host "Local UI:  http://127.0.0.1:8000" -ForegroundColor Green
Write-Host "LAN URL:   http://$LanIP:8000" -ForegroundColor Green
Write-Host "Friends' worker command: uv run python worker_daemon.py --master http://$LanIP:8000 --token <PAIRING_TOKEN>" -ForegroundColor Yellow
Write-Host ""

Set-Location "$Root\backend"
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
