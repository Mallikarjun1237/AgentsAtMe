param(
    [Parameter(Mandatory=$true)][string]$Master,
    [string]$Token = "",
    [string]$Name = $env:COMPUTERNAME,
    [switch]$IdleOnly
)

$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $MyInvocation.MyCommand.Path)

if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
    Write-Host "Installing uv package manager..." -ForegroundColor Yellow
    powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
}

Write-Host "Syncing SovereignForge Worker environment..." -ForegroundColor Cyan
uv sync --python 3.13

$ArgsList = @("run", "python", "worker_daemon.py", "--master", $Master, "--name", $Name)
if ($Token) { $ArgsList += @("--token", $Token) }
if ($IdleOnly) { $ArgsList += "--idle-only" }

Write-Host "Connecting '$Name' to Master at $Master..." -ForegroundColor Green
& uv @ArgsList
