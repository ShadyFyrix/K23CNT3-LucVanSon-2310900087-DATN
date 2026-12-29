@echo off
setlocal EnableExtensions
chcp 65001 >nul 2>&1
title EXAMGUARD AI - HE THONG KHOI CHAY TOAN DIEN
color 0B

set "ROOT_DIR=%~dp0"
cd /d "%ROOT_DIR%"

echo ==============================================================================
echo       EXAMGUARD AI - HE THONG THI TRUC TUYEN TICH HOP FACE AI
echo       Sinh vien: Luc Van Son - MSV: 2310900087 - Lop: K23CNT3
echo       Nen tang: ReactJS - Python FastAPI/Flask - MySQL - MongoDB
echo ==============================================================================
echo.

where python >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Khong tim thay Python trong PATH! Vui long cai dat Python truoc.
    pause
    exit /b 1
)

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Khong tim thay Node.js trong PATH! Vui long cai dat Node.js truoc.
    pause
    exit /b 1
)

if not exist "%ROOT_DIR%examguard-core\.env" (
    if exist "%ROOT_DIR%examguard-core\.env.example" (
        copy /Y "%ROOT_DIR%examguard-core\.env.example" "%ROOT_DIR%examguard-core\.env" >nul
        echo [!] Da tu tao examguard-core\.env tu mau - hay kiem tra MYSQL_PASSWORD!
    )
)
if not exist "%ROOT_DIR%examguard-ai\.env" (
    if exist "%ROOT_DIR%examguard-ai\.env.example" copy /Y "%ROOT_DIR%examguard-ai\.env.example" "%ROOT_DIR%examguard-ai\.env" >nul
)
if not exist "%ROOT_DIR%examguard-flask\.env" (
    if exist "%ROOT_DIR%examguard-flask\.env.example" copy /Y "%ROOT_DIR%examguard-flask\.env.example" "%ROOT_DIR%examguard-flask\.env" >nul
)

if not exist "%ROOT_DIR%examguard-core\node_modules" (
    echo [ERROR] Chua cai thu vien Node.js! Hay chay tep install_windows.bat truoc.
    pause
    exit /b 1
)

set "NEED_WEB_BUILD=0"
if not exist "%ROOT_DIR%examguard-core\dist\index.html" (
    set "NEED_WEB_BUILD=1"
) else (
    powershell -NoProfile -ExecutionPolicy Bypass -Command ^
      "$distFile = Join-Path $env:ROOT_DIR 'examguard-core\dist\index.html';" ^
      "$distTime = (Get-Item -LiteralPath $distFile).LastWriteTimeUtc;" ^
      "$isStale = $false;" ^
      "$idx = Join-Path $env:ROOT_DIR 'examguard-core\index.html';" ^
      "if ((Test-Path -LiteralPath $idx) -and (Get-Item -LiteralPath $idx).LastWriteTimeUtc -gt $distTime) { $isStale = $true }" ^
      "if (-not $isStale) {" ^
      "  $srcDir = Join-Path $env:ROOT_DIR 'examguard-core\src';" ^
      "  if (Test-Path -LiteralPath $srcDir) {" ^
      "    $newer = Get-ChildItem -LiteralPath $srcDir -Recurse -File | Where-Object { $_.LastWriteTimeUtc -gt $distTime } | Select-Object -First 1;" ^
      "    if ($newer) { $isStale = $true }" ^
      "  }" ^
      "}" ^
      "if ($isStale) { exit 1 } else { exit 0 }"
    if errorlevel 1 set "NEED_WEB_BUILD=1"
)

if "%NEED_WEB_BUILD%"=="1" (
    echo [!] Ban build giao dien (dist\) chua co hoac cu hon ma nguon src\, dang tu dong chay npm run build...
    pushd "%ROOT_DIR%examguard-core"
    call npm run build
    popd
    if not exist "%ROOT_DIR%examguard-core\dist\index.html" (
        echo [ERROR] Build giao dien that bai! Hay chay install_windows.bat de kiem tra.
        pause
        exit /b 1
    )
)

echo [0/4] Tu dong don dep terminal cu va giai phong Port 3011, 5000, 8000...
set "CALLED_FROM_RUN_SYSTEM=1"
call "%ROOT_DIR%stop_system.bat"
set "CALLED_FROM_RUN_SYSTEM="
title EXAMGUARD AI - HE THONG KHOI CHAY TOAN DIEN
color 0B
echo.

echo [1/4] Kiem tra ket noi MongoDB (Port 27017) va MySQL (Port 3306)...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "try { $c1 = New-Object System.Net.Sockets.TcpClient('127.0.0.1', 27017); $c1.Close(); Write-Host '  [OK] MongoDB dang hoat dong tot (Port 27017).' -ForegroundColor Green } catch { Write-Host '  [!] CANH BAO: Chua ket noi duoc MongoDB tai port 27017. Vui long bat MongoDB service!' -ForegroundColor Yellow };" ^
  "try { $c2 = New-Object System.Net.Sockets.TcpClient('127.0.0.1', 3306); $c2.Close(); Write-Host '  [OK] MySQL Server dang hoat dong tot (Port 3306).' -ForegroundColor Green } catch { Write-Host '  [!] CANH BAO: Chua ket noi duoc MySQL Server tai port 3306. Vui long bat MySQL service!' -ForegroundColor Yellow }"
echo.

echo [2/4] Khoi chay Python Face AI Microservice (Port 8000)...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$wd = Join-Path $env:ROOT_DIR 'examguard-ai';" ^
  "$script = Join-Path $wd 'main.py';" ^
  "$pidFile = Join-Path $env:ROOT_DIR '.examguard_pids';" ^
  "$cmd = '/k title Face AI Microservice (Port 8000) & color 0D & echo [FACE AI] Dang khoi dong Python FastAPI Face AI (Port 8000)... & python \"' + $script + '\"';" ^
  "$p = Start-Process -FilePath 'cmd.exe' -ArgumentList $cmd -WorkingDirectory $wd -PassThru;" ^
  "Add-Content -LiteralPath $pidFile -Value $p.Id;"
timeout /t 2 /nobreak >nul 2>&1
echo   [OK] Da khoi chay Face AI Microservice (Port 8000).
echo.

echo [3/4] Khoi chay Python Flask Core Registry Service (Port 5000)...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$wd = Join-Path $env:ROOT_DIR 'examguard-flask';" ^
  "$script = Join-Path $wd 'app.py';" ^
  "$pidFile = Join-Path $env:ROOT_DIR '.examguard_pids';" ^
  "$cmd = '/k title ExamGuard Flask Service (Port 5000) & color 0E & echo [FLASK] Dang khoi dong Python Flask Service (Port 5000)... & python \"' + $script + '\"';" ^
  "$p = Start-Process -FilePath 'cmd.exe' -ArgumentList $cmd -WorkingDirectory $wd -PassThru;" ^
  "Add-Content -LiteralPath $pidFile -Value $p.Id;"
timeout /t 2 /nobreak >nul 2>&1
echo   [OK] Da khoi chay Python Flask Service (Port 5000).
echo.

echo [4/4] Khoi chay ExamGuard Core Web App (Port 3011)...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$wd = Join-Path $env:ROOT_DIR 'examguard-core';" ^
  "$script = Join-Path $wd 'server\server.js';" ^
  "$pidFile = Join-Path $env:ROOT_DIR '.examguard_pids';" ^
  "$cmd = '/k title ExamGuard Core Web (Port 3011) & color 0A & set SERVE_STATIC=true & echo [CORE WEB] Dang khoi dong ExamGuard Core Server (Port 3011)... & node \"' + $script + '\"';" ^
  "$p = Start-Process -FilePath 'cmd.exe' -ArgumentList $cmd -WorkingDirectory $wd -PassThru;" ^
  "Add-Content -LiteralPath $pidFile -Value $p.Id;"
echo   [...] Dang cho ExamGuard Core Server san sang tai http://localhost:3011 ...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ready = $false;" ^
  "for ($i = 0; $i -lt 25; $i++) {" ^
  "  try { $resp = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3011/api/hello' -TimeoutSec 2; if ($resp.StatusCode -eq 200) { $ready = $true; break } } catch { Start-Sleep -Seconds 1 }" ^
  "}" ^
  "if ($ready) { Write-Host '  [OK] ExamGuard Core Server da san sang (Port 3011 - HTTP 200 /api/hello).' -ForegroundColor Green }" ^
  "else { Write-Host '  [!] Server khoi dong lau hon du kien, vui long kiem tra tab ExamGuard Core Web.' -ForegroundColor Yellow }"
echo.

cd /d "%ROOT_DIR%"

echo ==============================================================================
echo  [SUCCESS] HE THONG EXAMGUARD AI DA DUOC KHOI CHAY HOAN HAO!
echo  - Frontend Web (ReactJS + Tailwind): http://localhost:3011
echo  - Python Flask Core Service:         http://127.0.0.1:5000
echo  - Python Face AI Microservice:       http://127.0.0.1:8000
echo  - MySQL Database:                    localhost:3306 (examguard_db)
echo  - MongoDB Database:                  localhost:27017 (examguard_ai_db)
echo.
echo  Tai khoan dang nhap san co:
echo    * Admin:      admin@examguard.edu.vn  / 123456
echo    * Giang vien: anguyen@examguard.edu.vn / 123456
echo    * Sinh vien:  son.luc@sinhvien.edu.vn  / 123456
echo ==============================================================================
echo.
echo Dang tu dong mo trinh duyet toi http://localhost:3011 ...
start "" "http://localhost:3011"
echo.
echo ==============================================================================
echo  [CHU Y] Nhan phim bat ky de DUNG HE THONG va DONG HET CAC TAB TERMINAL...
echo  (Hoac chay file stop_system.bat bat ky luc nao de don sach se toan bo)
echo ==============================================================================
pause >nul
echo.
echo Dang tat he thong va dong tat ca cac cua so/tab terminal...
set "CALLED_FROM_RUN_SYSTEM=1"
call "%ROOT_DIR%stop_system.bat"
set "CALLED_FROM_RUN_SYSTEM="
endlocal
exit /b 0
