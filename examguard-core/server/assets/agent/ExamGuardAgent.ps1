<#
  ExamGuard Agent v1.0.0
  Bao cao danh sach ung dung dang mo tren may thi ve may chu ExamGuard de doi chieu
  voi danh sach ung dung duoc phep cua ca thi.

  Cach chay (PowerShell tren may thi, KHONG can quyen Administrator):
    powershell -ExecutionPolicy Bypass -File .\ExamGuardAgent.ps1 -Server "http://may-chu" -Token "<TOKEN>"

  Agent chi gui: ten tien trinh + tieu de cua so dang mo + ten may.
  Agent KHONG doc noi dung cua so, KHONG chup man hinh, KHONG doc tep ca nhan.
  Giu nguyen cua so nay trong suot gio thi. Agent tu dung khi nop bai / het gio.
#>
param(
  [Parameter(Mandatory = $true)][string]$Server,
  [Parameter(Mandatory = $true)][string]$Token,
  [int]$IntervalSec = 15
)

$ErrorActionPreference = 'Stop'
$AgentVersion = '1.0.0'
try { $Host.UI.RawUI.WindowTitle = 'ExamGuard Agent - dang giam sat ung dung (khong dong cua so nay)' } catch {}

$Server = $Server.TrimEnd('/')
$Uri = "$Server/api/proctor/agent/report"
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}

function Get-AgentSnapshot {
  $procs = Get-Process
  $allNames = $procs | Select-Object -ExpandProperty ProcessName -Unique | ForEach-Object { ("{0}.exe" -f $_).ToLower() }
  $windowed = $procs |
    Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } |
    ForEach-Object { [pscustomobject]@{ name = ("{0}.exe" -f $_.ProcessName); title = $_.MainWindowTitle } }
  return @{
    host         = $env:COMPUTERNAME
    agentVersion = $AgentVersion
    processes    = @($windowed)
    allNames     = @($allNames)
  }
}

Write-Host "ExamGuard Agent $AgentVersion dang chay. May chu: $Server" -ForegroundColor Cyan
Write-Host "Nhan Ctrl+C de dung (se bi ghi nhan Agent ngat ket noi)." -ForegroundColor DarkGray

while ($true) {
  try {
    $json = (Get-AgentSnapshot) | ConvertTo-Json -Depth 4 -Compress
    $bytes = [Text.Encoding]::UTF8.GetBytes($json)
    $resp = Invoke-RestMethod -Method Post -Uri $Uri `
      -Headers @{ Authorization = "Bearer $Token" } `
      -ContentType 'application/json; charset=utf-8' `
      -Body $bytes -TimeoutSec 10

    $stamp = Get-Date -Format 'HH:mm:ss'
    if ($resp.stop) {
      Write-Host "[$stamp] $($resp.message)" -ForegroundColor Yellow
      break
    }
    if ($resp.prohibited -and $resp.prohibited.Count -gt 0) {
      Write-Host "[$stamp] UNG DUNG BI CAM - hay tat ngay: $($resp.prohibited -join ', ')" -ForegroundColor Red
    }
    if ($resp.remote -and $resp.remote.Count -gt 0) {
      Write-Host "[$stamp] CANH BAO NGHIEM TRONG - hay tat ngay: $($resp.remote -join ', ')" -ForegroundColor Red
    }
    if ($resp.unauthorized -and $resp.unauthorized.Count -gt 0) {
      Write-Host "[$stamp] Ung dung KHONG duoc phep, hay dong: $($resp.unauthorized -join ', ')" -ForegroundColor Red
    }
    if ((-not $resp.prohibited -or $resp.prohibited.Count -eq 0) -and (-not $resp.remote -or $resp.remote.Count -eq 0) -and (-not $resp.unauthorized -or $resp.unauthorized.Count -eq 0)) {
      Write-Host "[$stamp] OK - chi co ung dung duoc phep." -ForegroundColor Green
    }
    if ($resp.intervalSec) { $IntervalSec = [int]$resp.intervalSec }
  }
  catch {
    $code = $null
    try { $code = [int]$_.Exception.Response.StatusCode } catch {}
    if ($code -eq 401) {
      Write-Host "Token het han hoac khong hop le. Vui long lay token moi tren trang lam bai." -ForegroundColor Red
      break
    }
    Write-Host ("[{0}] Khong gui duoc bao cao: {1}" -f (Get-Date -Format 'HH:mm:ss'), $_.Exception.Message) -ForegroundColor Yellow
  }
  Start-Sleep -Seconds $IntervalSec
}
