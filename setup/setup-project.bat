@echo off
chcp 65001 >nul
setlocal EnableExtensions

for %%I in ("%~dp0..") do set "ROOT=%%~fI\"
set "BACKEND=%ROOT%backend"
set "FRONTEND=%ROOT%frontend"

echo ============================================================
echo   CAI DAT SMART GREENHOUSE TREN MAY MOI
echo ============================================================
echo Thu muc du an: "%ROOT%"
echo.

echo [1/5] Kiem tra Node.js va npm...
where node.exe >nul 2>&1
if errorlevel 1 (
    echo [LOI] Khong tim thay Node.js. Hay chay setup\install-tools.bat truoc!
    pause
    exit /b 1
)
where npm.cmd >nul 2>&1
if errorlevel 1 (
    echo [LOI] Khong tim thay npm. Hay chay setup\install-tools.bat truoc!
    pause
    exit /b 1
)
for /f "delims=" %%V in ('node.exe --version') do echo       Node.js: %%V

echo.
echo [2/5] Kiem tra va tao file cau hinh .env...
if not exist "%BACKEND%\.env" (
    copy /Y "%BACKEND%\.env.example" "%BACKEND%\.env" >nul
    powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$p = '%BACKEND%\.env'; $secret = node.exe -e 'console.log(require(\"crypto\").randomBytes(32).toString(\"hex\"))'; $raw = Get-Content -LiteralPath $p -Raw -Encoding UTF8; $raw = $raw -replace 'DB_PASSWORD=REPLACE_WITH_LOCAL_DB_PASSWORD', 'DB_PASSWORD=GreenhouseLocal2026!'; $raw = $raw -replace 'JWT_SECRET=REPLACE_WITH_LONG_RANDOM_SECRET', ('JWT_SECRET=' + $secret); $raw = $raw -replace 'ADMIN_PASSWORD=REPLACE_WITH_STRONG_12_CHAR_PASSWORD', 'ADMIN_PASSWORD=nhom2iotcuoiky'; [System.IO.File]::WriteAllText($p, $raw, [System.Text.UTF8Encoding]::new($false))"
    echo       Da tao moi backend\.env tu .env.example (mat khau mac dinh: DB=GreenhouseLocal2026!, Admin=nhom2iotcuoiky).
) else (
    echo       Giu nguyen backend\.env da co.
)

if not exist "%FRONTEND%\.env" (
    > "%FRONTEND%\.env" echo VITE_API_BASE_URL=/api
    echo       Da tao moi frontend\.env.
) else (
    echo       Giu nguyen frontend\.env da co.
)

echo.
echo [3/5] Cai dat thu vien Backend (npm install)...
pushd "%BACKEND%"
call npm.cmd install
if errorlevel 1 (
    popd
    echo [LOI] Cai dat thu vien Backend that bai!
    pause
    exit /b 1
)
popd

echo.
echo [4/5] Cai dat thu vien Frontend (npm install)...
pushd "%FRONTEND%"
call npm.cmd install
if errorlevel 1 (
    popd
    echo [LOI] Cai dat thu vien Frontend that bai!
    pause
    exit /b 1
)
popd

echo.
echo [5/5] Khoi tao Database PostgreSQL...
set "PSQL="
for /f "delims=" %%P in ('where psql.exe 2^>nul') do if not defined PSQL set "PSQL=%%P"
if not defined PSQL if exist "%USERPROFILE%\smart-greenhouse-tools\pgsql\bin\psql.exe" set "PSQL=%USERPROFILE%\smart-greenhouse-tools\pgsql\bin\psql.exe"
if not defined PSQL if exist "C:\Program Files\PostgreSQL\16\bin\psql.exe" set "PSQL=C:\Program Files\PostgreSQL\16\bin\psql.exe"
if not defined PSQL if exist "C:\Program Files\PostgreSQL\17\bin\psql.exe" set "PSQL=C:\Program Files\PostgreSQL\17\bin\psql.exe"
if not defined PSQL if exist "C:\Program Files\PostgreSQL\15\bin\psql.exe" set "PSQL=C:\Program Files\PostgreSQL\15\bin\psql.exe"

if not defined PSQL (
    echo [CANH BAO] Khong tim thay psql.exe (PostgreSQL).
    echo             Thu vien npm da cai xong, nhung chua tao duoc Database!
    echo             Hay cai PostgreSQL 16 (hoac chay setup\install-tools.bat), roi chay lai file nay.
    pause
    exit /b 1
)
echo       Su dung psql: "%PSQL%"

powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "try { $c = New-Object System.Net.Sockets.TcpClient; $ar = $c.BeginConnect('127.0.0.1', 5432, $null, $null); if ($ar.AsyncWaitHandle.WaitOne(500, $false) -and $c.Connected) { $c.Close(); exit 0 }; $c.Close() } catch {}; exit 1" >nul 2>&1
if errorlevel 1 (
    if exist "%USERPROFILE%\smart-greenhouse-tools\pgsql\bin\postgres.exe" if exist "%USERPROFILE%\smart-greenhouse-tools\pgdata" (
        echo       Dang khoi dong PostgreSQL portable...
        start "Greenhouse PostgreSQL" "%USERPROFILE%\smart-greenhouse-tools\pgsql\bin\postgres.exe" -D "%USERPROFILE%\smart-greenhouse-tools\pgdata" -h 127.0.0.1 -p 5432
        timeout /t 3 /nobreak >nul
    )
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "try { $c = New-Object System.Net.Sockets.TcpClient; $ar = $c.BeginConnect('127.0.0.1', 5432, $null, $null); if ($ar.AsyncWaitHandle.WaitOne(500, $false) -and $c.Connected) { $c.Close(); exit 0 }; $c.Close() } catch {}; exit 1" >nul 2>&1
if errorlevel 1 (
    echo [LOI] PostgreSQL chua chay tren cong 127.0.0.1:5432!
    echo       Hay bat dich vu PostgreSQL (Services - postgresql-x64-16) roi chay lai file nay.
    pause
    exit /b 1
)

for /f "delims=" %%D in ('powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$line = Get-Content -LiteralPath '%BACKEND%\.env' | Where-Object { $_ -match '^DB_PASSWORD=' } | Select-Object -First 1; if ($line) { $line -replace '^DB_PASSWORD=','' }"') do set "DB_PASS=%%D"
if not defined DB_PASS set "DB_PASS=GreenhouseLocal2026!"

set "PG_SUPER=postgres"
set /p "PG_SUPER=Nhap ten superuser PostgreSQL [Enter = postgres]: "
if not defined PG_SUPER set "PG_SUPER=postgres"

set "PGPASSWORD="
set /p "PGPASSWORD=Nhap mat khau cua '%PG_SUPER%' (de trong va Enter neu khong dat): "

echo       Dang tao role va database smart_greenhouse...
pushd "%~dp0"
"%PSQL%" -h 127.0.0.1 -p 5432 -U "%PG_SUPER%" -d postgres -v ON_ERROR_STOP=1 -v "db_password=%DB_PASS%" -f init-db.sql
if errorlevel 1 (
    popd
    set "PGPASSWORD="
    echo [LOI] Khoi tao database that bai! Kiem tra lai user/mat khau '%PG_SUPER%'.
    pause
    exit /b 1
)
popd

echo       Dang tao bang (schema.sql) va du lieu goc (seed.sql)...
pushd "%BACKEND%\database"
"%PSQL%" -h 127.0.0.1 -p 5432 -U "%PG_SUPER%" -d smart_greenhouse -v ON_ERROR_STOP=1 -f schema.sql
if errorlevel 1 (
    popd
    set "PGPASSWORD="
    echo [LOI] Chay schema.sql that bai!
    pause
    exit /b 1
)
"%PSQL%" -h 127.0.0.1 -p 5432 -U "%PG_SUPER%" -d smart_greenhouse -v ON_ERROR_STOP=1 -f seed.sql
if errorlevel 1 (
    popd
    set "PGPASSWORD="
    echo [LOI] Chay seed.sql that bai!
    pause
    exit /b 1
)
popd
set "PGPASSWORD="

echo.
echo ============================================================
echo   CAI DAT HOAN TAT!
echo   1. Mo file backend\.env de kiem tra MQTT_URL (HiveMQ) va
echo      GEMINI_API_KEY (neu dung Tro ly AI).
echo   2. Nhan dup file start-greenhouse.bat de chay Web.
echo ============================================================
pause
exit /b 0