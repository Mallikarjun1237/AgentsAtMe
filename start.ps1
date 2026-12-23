$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$LanIP = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.InterfaceAlias -notmatch "Loopback|vEthernet" -and $_.IPAddress -notmatch "^169\.254\." } | Select-Object -First 1 -ExpandProperty IPAddress)
if (-not $LanIP) { $LanIP = "127.0.0.1" }

Write-Host ""
Write-Host "=== Starting AgentsAtMe Multi-Portal Control Plane ===" -ForegroundColor Cyan
Write-Host "Employee Studio   :  http://127.0.0.1:8000/" -ForegroundColor Green
Write-Host "IT Verifier App   :  http://127.0.0.1:8000/it" -ForegroundColor Magenta
Write-Host "System Admin App  :  http://127.0.0.1:8000/admin" -ForegroundColor Yellow
Write-Host "Owner Console     :  http://127.0.0.1:8000/owner" -ForegroundColor Blue
Write-Host "LAN Worker URL    :  http://$LanIP:8000" -ForegroundColor Cyan
Write-Host ""

Set-Location "$Root\backend"
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
