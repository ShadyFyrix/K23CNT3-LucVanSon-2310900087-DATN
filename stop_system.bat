@echo off
setlocal EnableExtensions
chcp 65001 >nul 2>&1

if not "%CALLED_FROM_RUN_SYSTEM%"=="1" (
    title EXAMGUARD AI - DUNG TOAN BO HE THONG
    color 0C
)

set "ROOT_DIR=%~dp0"

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference = 'SilentlyContinue';" ^
  "$rootDir = $env:ROOT_DIR.TrimEnd('\');" ^
  "$protected = New-Object 'System.Collections.Generic.HashSet[int]';" ^
  "$cur = $PID;" ^
  "while ($cur -and $cur -gt 0 -and -not $protected.Contains($cur)) {" ^
  "  [void]$protected.Add($cur);" ^
  "  $pObj = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $cur);" ^
  "  if ($pObj -and $pObj.ParentProcessId) { $cur = [int]$pObj.ParentProcessId } else { break }" ^
  "}" ^
  "function Stop-SafePid([int]$targetPid, [string]$label) {" ^
  "  if ($targetPid -le 0 -or $protected.Contains($targetPid)) { return }" ^
  "  $exists = Get-Process -Id $targetPid;" ^
  "  if (-not $exists) { return }" ^
  "  & taskkill /F /T /PID $targetPid *> $null;" ^
  "  Write-Host ('  [OK] Da dung ' + $label + ' (PID: ' + $targetPid + ')') -ForegroundColor Green;" ^
  "}" ^
  "Write-Host '==============================================================================' -ForegroundColor Cyan;" ^
  "Write-Host '      EXAMGUARD AI - DUNG TOAN BO HE THONG VA DONG TAT CA TERMINAL' -ForegroundColor Yellow;" ^
  "Write-Host '==============================================================================' -ForegroundColor Cyan;" ^
  "Write-Host '';" ^
  "$pidFile = Join-Path $rootDir '.examguard_pids';" ^
  "if (Test-Path -LiteralPath $pidFile) {" ^
  "  Write-Host '[1/4] Dong cac cua so terminal tu file PID (.examguard_pids)...' -ForegroundColor Cyan;" ^
  "  foreach ($line in (Get-Content -LiteralPath $pidFile)) {" ^
  "    $trimmed = $line.Trim();" ^
  "    if ($trimmed -match '^\d+$') {" ^
  "      $pidInt = [int]$trimmed;" ^
  "      $pInfo = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $pidInt);" ^
  "      if ($pInfo -and $pInfo.Name -match '^(cmd|powershell|pwsh|node|python|conhost)(\.exe)?$' -and $pInfo.CommandLine -match 'Face AI Microservice|ExamGuard Flask Service|ExamGuard Core Web|examguard-ai|examguard-flask|examguard-core|server[/\\]server\.js') {" ^
  "        Stop-SafePid $pidInt 'terminal tu .examguard_pids';" ^
  "      }" ^
  "    }" ^
  "  }" ^
  "  Remove-Item -LiteralPath $pidFile -Force;" ^
  "} else {" ^
  "  Write-Host '[1/4] Khong co file .examguard_pids, chuyen sang quet theo Port va Process...' -ForegroundColor Gray;" ^
  "}" ^
  "Write-Host '';" ^
  "Write-Host '[2/4] Giai phong Port 3011, Port 5000, Port 8000 (chi trang thai LISTEN)...' -ForegroundColor Cyan;" ^
  "foreach ($port in @(3011, 5000, 8000)) {" ^
  "  $conns = Get-NetTCPConnection -LocalPort $port -State Listen;" ^
  "  if ($conns) {" ^
  "    $pids = $conns | Select-Object -ExpandProperty OwningProcess -Unique;" ^
  "    foreach ($opid in $pids) {" ^
  "      $opidInt = [int]$opid;" ^
  "      $procInfo = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $opidInt);" ^
  "      if ($procInfo -and $procInfo.ParentProcessId) {" ^
  "        $ppid = [int]$procInfo.ParentProcessId;" ^
  "        $parentInfo = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $ppid);" ^
  "        if ($parentInfo -and $parentInfo.Name -ieq 'cmd.exe' -and $parentInfo.CommandLine -match 'Face AI Microservice|ExamGuard Flask Service|ExamGuard Core Web|examguard-') {" ^
  "          Stop-SafePid $ppid ('cua so terminal cha Port ' + $port);" ^
  "        }" ^
  "      }" ^
  "      Stop-SafePid $opidInt ('dich vu Port ' + $port);" ^
  "    }" ^
  "  } else {" ^
  "    Write-Host ('  [-] Port ' + $port + ' dang trong.') -ForegroundColor Gray;" ^
  "  }" ^
  "}" ^
  "Write-Host '';" ^
  "Write-Host '[3/4] Quet va dong cac tien trinh ExamGuard con sot (Python, Node.js, CMD)...' -ForegroundColor Cyan;" ^
  "$allProcs = Get-CimInstance Win32_Process;" ^
  "foreach ($proc in $allProcs) {" ^
  "  $pId = [int]$proc.ProcessId;" ^
  "  if ($protected.Contains($pId)) { continue }" ^
  "  $cmd = $proc.CommandLine;" ^
  "  $name = $proc.Name;" ^
  "  $exe = $proc.ExecutablePath;" ^
  "  if (-not $cmd) { continue }" ^
  "  $isMatch = $false;" ^
  "  if ($name -match '^python' -and ($cmd -like '*examguard-ai*' -or $cmd -like '*examguard-flask*' -or ($exe -and $exe -like ($rootDir + '*')) -or ($cmd -like '*uvicorn*' -and $cmd -like '*8000*'))) { $isMatch = $true }" ^
  "  elseif ($name -match '^node' -and ($cmd -like '*examguard-core*' -or ($exe -and $exe -like ($rootDir + '*')) -or ($cmd -like '*server/server.js*' -and $cmd -like '*DATN*') -or ($cmd -like '*server\server.js*' -and $cmd -like '*DATN*'))) { $isMatch = $true }" ^
  "  elseif ($name -match '^cmd' -and ($cmd -like '*Face AI Microservice*' -or $cmd -like '*ExamGuard Flask Service*' -or $cmd -like '*ExamGuard Core Web*')) { $isMatch = $true }" ^
  "  if ($isMatch) { Stop-SafePid $pId ($name) }" ^
  "}" ^
  "Write-Host '';" ^
  "Write-Host '[4/4] Don sach cua so terminal theo tieu de...' -ForegroundColor Cyan;" ^
  "foreach ($t in @('Face AI Microservice*', 'ExamGuard Flask Service*', 'ExamGuard Core Web*')) {" ^
  "  & taskkill /F /FI ('WINDOWTITLE eq ' + $t) /T *> $null;" ^
  "}" ^
  "Write-Host '';" ^
  "Write-Host '==============================================================================' -ForegroundColor Green;" ^
  "Write-Host ' [x] DA DUNG TOAN BO HE THONG VA DONG TAT CA TERMINAL THANH CONG!' -ForegroundColor Green;" ^
  "Write-Host ' Port 3011, Port 5000 va Port 8000 da duoc giai phong hoan toan.' -ForegroundColor Green;" ^
  "Write-Host '==============================================================================' -ForegroundColor Green;"

if not "%CALLED_FROM_RUN_SYSTEM%"=="1" (
    taskkill /F /FI "WINDOWTITLE eq EXAMGUARD AI - HE THONG KHOI CHAY TOAN DIEN*" /T >nul 2>&1
    timeout /t 2 /nobreak >nul 2>&1
    endlocal
    exit /b 0
)

endlocal
exit /b 0
