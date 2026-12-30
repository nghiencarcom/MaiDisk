$ErrorActionPreference = "Stop"

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host "ERROR: Please run this script from an Administrator PowerShell window." -ForegroundColor Red
    exit 1
}

Push-Location (Join-Path $PSScriptRoot "..\src-tauri")
try {
    Write-Host "Running Mai Disk real Windows VHDX End-to-End test..." -ForegroundColor Cyan
    cargo test -- --ignored test_vhdx_e2e_real_windows --nocapture
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }
    Write-Host "E2E VHDX test completed successfully." -ForegroundColor Green
} finally {
    Pop-Location
}
