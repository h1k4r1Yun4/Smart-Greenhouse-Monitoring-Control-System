[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  KIEM TRA & CAI DAT CONG CU CHO SMART GREENHOUSE" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""

function Find-Psql {
    $cmd = Get-Command psql.exe -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }

    $candidates = @(
        (Join-Path $env:USERPROFILE "smart-greenhouse-tools\pgsql\bin\psql.exe"),
        "C:\Program Files\PostgreSQL\16\bin\psql.exe",
        "C:\Program Files\PostgreSQL\17\bin\psql.exe",
        "C:\Program Files\PostgreSQL\15\bin\psql.exe"
    )
    foreach ($p in $candidates) {
        if (Test-Path -LiteralPath $p) { return $p }
    }
    return $null
}

$nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
$npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
$psqlPath = Find-Psql

$needNode = -not ($nodeCmd -and $npmCmd)
$needPostgres = -not $psqlPath

if (-not $needNode) {
    $nodeVer = & node.exe --version
    $npmVer = & npm.cmd --version
    Write-Host "[OK] Node.js $nodeVer (npm $npmVer)" -ForegroundColor Green
} else {
    Write-Host "[THIEU] Chua co Node.js (>= 20 LTS)" -ForegroundColor Yellow
}

if (-not $needPostgres) {
    $pgVer = & $psqlPath --version
    Write-Host "[OK] PostgreSQL: $pgVer ($psqlPath)" -ForegroundColor Green
} else {
    Write-Host "[THIEU] Chua co PostgreSQL 16" -ForegroundColor Yellow
}

if (-not $needNode -and -not $needPostgres) {
    Write-Host ""
    Write-Host "May da co du Node.js va PostgreSQL!" -ForegroundColor Green
    Write-Host "Buoc tiep theo: chay file setup\setup-project.bat" -ForegroundColor Cyan
    exit 0
}

$installerDir = Join-Path $PSScriptRoot "installers"
$localInstallers = @()
if (Test-Path -LiteralPath $installerDir) {
    $localInstallers = Get-ChildItem -LiteralPath $installerDir -File | Where-Object { $_.Extension -in ".msi", ".exe" }
}
if ($localInstallers.Count -gt 0) {
    Write-Host ""
    Write-Host "Phat hien bo cai dat offline trong setup\installers\:" -ForegroundColor Cyan
    foreach ($f in $localInstallers) {
        Write-Host "  - $($f.Name)"
    }
}

$winget = Get-Command winget.exe -ErrorAction SilentlyContinue
if ($winget) {
    Write-Host ""
    $ans = Read-Host "Ban co muon tu dong cai phan con thieu bang winget khong? (Y/N)"
    if ($ans -match "^[Yy]$") {
        if ($needNode) {
            Write-Host ""
            Write-Host "Dang cai dat Node.js LTS..." -ForegroundColor Cyan
            & winget.exe install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
        }
        if ($needPostgres) {
            Write-Host ""
            Write-Host "Dang cai dat PostgreSQL 16 (nho ghi lai mat khau user 'postgres' neu duoc hoi)..." -ForegroundColor Cyan
            & winget.exe install --id PostgreSQL.PostgreSQL.16 -e --accept-package-agreements --accept-source-agreements
        }
        Write-Host ""
        Write-Host "Hoan tat buoc cai dat! Hay DONG cua so nay va mo cua so moi" -ForegroundColor Green
        Write-Host "(de Windows nhan PATH moi), sau do chay: setup\setup-project.bat" -ForegroundColor Cyan
        exit 0
    }
}

Write-Host ""
Write-Host "Vui long cai dat thu cong cac phan con thieu:" -ForegroundColor Yellow
if ($needNode) {
    Write-Host "  1. Node.js LTS (>= 20): https://nodejs.org/"
}
if ($needPostgres) {
    Write-Host "  2. PostgreSQL 16      : https://www.enterprisedb.com/downloads/postgres-postgresql-downloads"
    Write-Host "     (Ghi nho mat khau user 'postgres' khi cai dat)"
}
Write-Host ""
Write-Host "Sau khi cai xong, hay mo lai PowerShell/CMD va chay: setup\setup-project.bat" -ForegroundColor Cyan