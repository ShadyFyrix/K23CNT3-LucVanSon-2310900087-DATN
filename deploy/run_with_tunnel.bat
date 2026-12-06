@echo off
chcp 65001 >nul 2>&1
title EXAMGUARD AI - PRODUCTION + CLOUDFLARE TUNNEL
color 0B

set ROOT_DIR=%~dp0..
cd /d "%ROOT_DIR%"

set CF_BIN=cloudflared
where cloudflared >nul 2>&1
if errorlevel 1 (
    if exist "C:\Program Files (x86)\cloudflared\cloudflared.exe" (
        set "CF_BIN=C:\Program Files (x86)\cloudflared\cloudflared.exe"
    ) else if exist "C:\Program Files\cloudflared\cloudflared.exe" (
        set "CF_BIN=C:\Program Files\cloudflared\cloudflared.exe"
    ) else (
        echo [ERROR] Khong tim thay cloudflared.exe!
        pause
        exit /b 1
    )
)

echo ==============================================================================
echo   EXAMGUARD AI - KHOI CHAY PRODUCTION + CLOUDFLARE TUNNEL
echo   Domain: https://examguard.shadyfyrix.id.vn
echo ==============================================================================
echo.

echo [1/4] Khoi dong Cloudflare Tunnel (examguard)...
start "Cloudflare Tunnel - examguard.shadyfyrix.id.vn" cmd /k ""%CF_BIN%" tunnel run examguard"
ping 127.0.0.1 -n 2 >nul 2>&1

echo [2/4] Khoi dong 3 service ExamGuard AI (Core :3011, AI :8000, Flask :5000)...
call "%ROOT_DIR%\run_system.bat"
