<#
  Dong goi ma nguon sach cho Ho so nop DATN (ExamGuard AI)
  Tao tep: NOP_DATN_K23CNT3-LucVanSon-2310900087\K23CNT3-LucVanSon-2310900087-BC-DATN.zip
  Chay: powershell -ExecutionPolicy Bypass -File .\tools\package_source.ps1
#>
param(
  [string]$OutZip = ""
)

$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $PSScriptRoot
if (-not $OutZip) {
  $OutZip = Join-Path $RootDir 'NOP_DATN_K23CNT3-LucVanSon-2310900087\K23CNT3-LucVanSon-2310900087-BC-DATN.zip'
}

$OutDir = Split-Path -Parent $OutZip
if (-not (Test-Path -LiteralPath $OutDir)) {
  New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

# Cac tep o thu muc goc can dua vao goi ExamGuard-AI/
$RootFiles = @(
  'README.md',
  'install_windows.bat',
  'run_system.bat',
  'stop_system.bat',
  'docker-compose.yml',
  'requirements.txt',
  '.env.deploy.example',
  '.dockerignore',
  '.gitignore',
  '.gitattributes'
)

# Cac thu muc con can dua vao goi ExamGuard-AI/
$IncludeDirs = @(
  'database',
  'deploy',
  'tools',
  'examguard-core',
  'examguard-ai',
  'examguard-flask'
)

# Quy tac loai tru (khong bao gio dua thu vien nang, file tam, secret .env hoac du lieu ca nhan vao zip)
function Should-Exclude([string]$relPath) {
  $norm = $relPath.Replace('\', '/')
  $parts = $norm -split '/'
  $fileName = $parts[$parts.Length - 1]

  # Loai bo cac thu muc rac / build / moi truong ao / git / uploads cuc bo
  $blockedDirNames = @(
    'node_modules',
    'dist',
    '__pycache__',
    '.pytest_cache',
    '.git',
    '.venv',
    'venv',
    'uploads',
    'face_data',
    'registered_faces',
    '.vscode',
    '.idea'
  )
  foreach ($seg in $parts[0..($parts.Length - 2)]) {
    if ($blockedDirNames -contains $seg.ToLower()) { return $true }
  }

  # Loai bo file .env chua secret that (giu lai .env.example va .env.deploy.example)
  if ($fileName -ieq '.env' -or $fileName -ieq '.env.local' -or $fileName -ieq '.env.production') {
    return $true
  }

  # Loai bo du lieu vector khuon mat cuc bo, tep log, tep pyc, tep tam
  if ($fileName -ieq 'faces_vector_db.json') { return $true }
  if ($fileName -match '\.(pyc|pyo|log|tmp|bak|swp)$') { return $true }
  if ($fileName -ieq '.DS_Store' -or $fileName -ieq 'Thumbs.db') { return $true }

  return $false
}

$TmpZip = "$OutZip.tmp"
if (Test-Path -LiteralPath $TmpZip) { Remove-Item -LiteralPath $TmpZip -Force }

$entriesAdded = 0
$totalUncompressed = [int64]0
$zip = [System.IO.Compression.ZipFile]::Open($TmpZip, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($rf in $RootFiles) {
    $abs = Join-Path $RootDir $rf
    if (Test-Path -LiteralPath $abs -PathType Leaf) {
      $entryName = "ExamGuard-AI/$rf"
      [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $abs, $entryName, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
      $entriesAdded++
      $totalUncompressed += (Get-Item -LiteralPath $abs).Length
    }
  }

  foreach ($dir in $IncludeDirs) {
    $absDir = Join-Path $RootDir $dir
    if (-not (Test-Path -LiteralPath $absDir -PathType Container)) { continue }
    $files = Get-ChildItem -LiteralPath $absDir -Recurse -File -Force
    foreach ($f in $files) {
      $rel = $f.FullName.Substring($RootDir.Length + 1)
      if (Should-Exclude $rel) { continue }
      $entryName = "ExamGuard-AI/" + $rel.Replace('\', '/')
      [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f.FullName, $entryName, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
      $entriesAdded++
      $totalUncompressed += $f.Length
    }
  }
}
finally {
  $zip.Dispose()
}

# Kiem tra an toan truoc khi ghi de ban chinh thuc
$checkZip = [System.IO.Compression.ZipFile]::OpenRead($TmpZip)
$leaked = @()
try {
  foreach ($e in $checkZip.Entries) {
    $n = $e.FullName
    if ($n -match '(^|/)(\.env|\.env\.local|\.env\.production)$' -or
        $n -match '(^|/)(node_modules|__pycache__|\.git|\.venv|venv|uploads|registered_faces)/') {
      $leaked += $n
    }
  }
}
finally {
  $checkZip.Dispose()
}

if ($leaked.Count -gt 0) {
  Remove-Item -LiteralPath $TmpZip -Force
  throw ("PHAT HIEN TEP NHAY CAM/RAC LOT VAO GOI ZIP: " + ($leaked -join ', '))
}

Move-Item -LiteralPath $TmpZip -Destination $OutZip -Force
$finalItem = Get-Item -LiteralPath $OutZip
$sha = (Get-FileHash -LiteralPath $OutZip -Algorithm SHA256).Hash

Write-Host "========================================================================" -ForegroundColor Green
Write-Host "  DA DONG GOI MA NGUON SACH THANH CONG!" -ForegroundColor Green
Write-Host "  Tep dau ra    : $OutZip"
Write-Host ("  So tep        : {0} tep" -f $entriesAdded)
Write-Host ("  Dung luong goc: {0:N2} MB" -f ($totalUncompressed / 1MB))
Write-Host ("  Dung luong ZIP: {0:N2} MB" -f ($finalItem.Length / 1MB))
Write-Host "  SHA-256       : $sha"
Write-Host "  Bao mat       : 0 tep .env that, 0 node_modules, 0 __pycache__, 0 uploads" -ForegroundColor Cyan
Write-Host "========================================================================" -ForegroundColor Green
