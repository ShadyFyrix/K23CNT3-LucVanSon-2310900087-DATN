@echo off
setlocal EnableExtensions
chcp 65001 >nul 2>&1
title EXAMGUARD AI - CAI DAT TU DONG TREN WINDOWS
color 0B

set "ROOT_DIR=%~dp0"
cd /d "%ROOT_DIR%"

echo ==============================================================================
echo   EXAMGUARD AI - CAI DAT THU VIEN & CAU HINH LAN DAU (WINDOWS)
echo   Sinh vien: Luc Van Son - MSV: 2310900087 - Lop: K23CNT3
echo ==============================================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
    echo [LOI] Khong tim thay Node.js! Hay cai Node.js v20/v22 LTS truoc roi chay lai.
    pause
    exit /b 1
)

where python >nul 2>&1
if errorlevel 1 (
    echo [LOI] Khong tim thay Python! Hay cai Python 3.10 - 3.12 (tick Add to PATH) roi chay lai.
    pause
    exit /b 1
)

echo [1/4] Kiem tra va tao tep .env mac dinh tu .env.example (neu chua co)...
if not exist "%ROOT_DIR%examguard-core\.env" (
    copy /Y "%ROOT_DIR%examguard-core\.env.example" "%ROOT_DIR%examguard-core\.env" >nul
    echo   [+] Da tao examguard-core\.env - NHO SUA MYSQL_PASSWORD va GEMINI_API_KEY neu can!
) else (
    echo   [OK] Da co san examguard-core\.env
)
if not exist "%ROOT_DIR%examguard-ai\.env" (
    copy /Y "%ROOT_DIR%examguard-ai\.env.example" "%ROOT_DIR%examguard-ai\.env" >nul
    echo   [+] Da tao examguard-ai\.env
) else (
    echo   [OK] Da co san examguard-ai\.env
)
if not exist "%ROOT_DIR%examguard-flask\.env" (
    copy /Y "%ROOT_DIR%examguard-flask\.env.example" "%ROOT_DIR%examguard-flask\.env" >nul
    echo   [+] Da tao examguard-flask\.env - NHO SUA MYSQL_PASSWORD cho khop MySQL!
) else (
    echo   [OK] Da co san examguard-flask\.env
)
echo.

echo [2/4] Cai dat thu vien Node.js va bien dich giao dien React (examguard-core)...
cd /d "%ROOT_DIR%examguard-core"
call npm install
if errorlevel 1 (
    echo [LOI] npm install that bai! Hay kiem tra ket noi mang va phien ban Node.js.
    pause
    exit /b 1
)
call npm run build
if errorlevel 1 (
    echo [LOI] npm run build that bai!
    pause
    exit /b 1
)
cd /d "%ROOT_DIR%"
echo   [OK] Da cai xong va build examguard-core\dist\
echo.

echo [3/4] Cai dat thu vien Python cho Face AI (examguard-ai)...
python -m pip install -r "%ROOT_DIR%examguard-ai\requirements.txt"
if errorlevel 1 (
    echo [CANH BAO] Cai dat thu vien examguard-ai gap loi. Hay kiem tra pip/Python 3.10-3.12.
)
echo.

echo [4/4] Cai dat thu vien Python cho Flask CCTV & MySQL Sync (examguard-flask)...
python -m pip install -r "%ROOT_DIR%examguard-flask\requirements.txt"
if errorlevel 1 (
    echo [CANH BAO] Cai dat thu vien examguard-flask gap loi. Hay kiem tra pip/Python 3.10-3.12.
)
echo.

echo ==============================================================================
echo   [HOAN TAT CAI DAT] Cac buoc tiep theo:
echo   1. Bat dich vu MySQL 8.0 (:3306) va MongoDB (:27017) trong Services.
echo   2. Nap CSDL MySQL (chay 1 lan):
echo        mysql -u root -p ^< database\init_mysql.sql
echo        mysql -u root -p ^< database\seed_demo.sql
echo   3. Kiem tra MYSQL_PASSWORD trong examguard-core\.env va examguard-flask\.env
echo   4. Bam dup run_system.bat de khoi chay toan bo he thong tai http://localhost:3011
echo ==============================================================================
pause
endlocal
exit /b 0
