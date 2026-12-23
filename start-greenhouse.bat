@echo off
chcp 65001 >nul
setlocal EnableExtensions

set "ROOT=%~dp0"
set "PG_BIN=%USERPROFILE%\smart-greenhouse-tools\pgsql\bin"
set "PG_DATA=%USERPROFILE%\smart-greenhouse-tools\pgdata"

echo ============================================================
echo   KHOI DONG SMART GREENHOUSE (POSTGRESQL + BACKEND + WEB)
echo ============================================================
echo.

echo [1/3] Kiem tra va khoi dong PostgreSQL (127.0.0.1:5432)...
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "try { $c = New-Object System.Net.Sockets.TcpClient; $ar = $c.BeginConnect('127.0.0.1', 5432, $null, $null); if ($ar.AsyncWaitHandle.WaitOne(500, $false) -and $c.Connected) { $c.Close(); exit 0 }; $c.Close() } catch {}; exit 1" >nul 2>&1
if not errorlevel 1 goto pg_ready

if exist "%PG_BIN%\postgres.exe" if exist "%PG_DATA%" (
    echo       Dang khoi dong PostgreSQL portable...
    start "Greenhouse PostgreSQL" "%PG_BIN%\postgres.exe" -D "%PG_DATA%" -h 127.0.0.1 -p 5432
    goto wait_pg_loop
)

echo       Dang thu khoi dong dich vu PostgreSQL cua Windows...
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$svc = Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue | Select-Object -First 1; if (-not $svc) { exit 2 }; if ($svc.Status -ne 'Running') { Start-Service -Name $svc.Name }" >nul 2>&1
if errorlevel 2 (
    echo [LOI] PostgreSQL chua chay tren 127.0.0.1:5432 va khong tim thay dich vu PostgreSQL!
    echo       Hay cai PostgreSQL 16 (chay setup\install-tools.bat) roi chay setup\setup-project.bat.
    pause
    exit /b 1
)

:wait_pg_loop
set /a tries=0
:wait_pg
timeout /t 1 /nobreak >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "try { $c = New-Object System.Net.Sockets.TcpClient; $ar = $c.BeginConnect('127.0.0.1', 5432, $null, $null); if ($ar.AsyncWaitHandle.WaitOne(500, $false) -and $c.Connected) { $c.Close(); exit 0 }; $c.Close() } catch {}; exit 1" >nul 2>&1
if not errorlevel 1 goto pg_ready
set /a tries+=1
if %tries% lss 15 goto wait_pg

echo [LOI] PostgreSQL khong phan hoi sau 15 giay tren cong 5432.
echo       Neu dung PostgreSQL cai dat trong Windows, hay mo Services -^> postgresql-x64-16 -^> Start.
pause
exit /b 1

:pg_ready
echo       PostgreSQL da san sang!

echo [2/3] Khoi dong Backend (:3000 - REST + HiveMQ + AI)...
pushd "%ROOT%backend"
start "Greenhouse Backend" cmd /k "chcp 65001 >nul && call npm.cmd start"
popd
timeout /t 2 /nobreak >nul

echo [3/3] Khoi dong Frontend (:5173 - Vite Web UI)...
pushd "%ROOT%frontend"
start "Greenhouse Frontend" cmd /k "chcp 65001 >nul && call npm.cmd run dev"
popd

timeout /t 3 /nobreak >nul
echo.
echo ============================================================
echo   DA KHOI DONG XONG CA 3 PHAN!
echo   - Web Giao dien  : http://localhost:5173
echo   - Backend Health : http://localhost:3000/api/health
echo   - PostgreSQL     : 127.0.0.1:5432
echo ============================================================
start "" "http://localhost:5173"
exit /b 0