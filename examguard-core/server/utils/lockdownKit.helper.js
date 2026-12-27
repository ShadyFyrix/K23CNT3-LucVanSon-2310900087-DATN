const crypto = require('crypto');
const JSZip = require('jszip');
const { resolveExecutablesForApp } = require('../services/lockdownRuntime.service');

/**
 * =========================================================================
 * LỚP 1 — BỘ KHÓA PHÒNG MÁY (AppLocker + PAC allowlist)
 *
 * Sinh từ allowedExternalApps / allowedWebDomains của ca thi:
 *   - AppLocker-ExamPolicy.<AuditOnly|Enabled>.xml : chỉ cho chạy hệ điều hành + trình duyệt + app được phép
 *   - exam-allowlist.pac                           : chỉ cho truy cập domain được phép (qua proxy hệ thống)
 *   - Apply-/Remove- scripts + README
 *
 * TRUNG THỰC về giới hạn:
 *   - AppLocker chỉ ÉP BUỘC trên Windows Enterprise/Education (bản Pro: chỉ tạo được policy).
 *   - PAC chỉ có tác dụng với ứng dụng tôn trọng proxy hệ thống (trình duyệt); app tự mở socket thì không bị chặn.
 *   - Bộ này được SINH TỰ ĐỘNG, cần chạy thử AuditOnly trên 1 máy mẫu trước khi Enabled cho cả phòng.
 * =========================================================================
 */

const NS_EVERYONE = 'S-1-1-0';
const SID_USERS = 'S-1-5-32-545';
const SID_ADMINS = 'S-1-5-32-544';

function deterministicGuid(seed) {
  const h = crypto.createHash('md5').update(String(seed)).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

function xmlEscape(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeExeName(exe) {
  const clean = String(exe || '').trim().replace(/[^A-Za-z0-9._+() -]/g, '');
  return /\.exe$/i.test(clean) ? clean : '';
}

const BASE_BROWSER_EXES = ['chrome.exe', 'msedge.exe', 'firefox.exe', 'SafeExamBrowser.exe', 'SEBStart.exe'];

const ALWAYS_BLOCKED_SYSTEM_TOOLS = [
  '%SYSTEM32%\\cmd.exe',
  '%SYSTEM32%\\regedit.exe',
  '%WINDIR%\\regedit.exe',
  '%SYSTEM32%\\mmc.exe',
  '%SYSTEM32%\\wscript.exe',
  '%SYSTEM32%\\cscript.exe',
  '%SYSTEM32%\\mshta.exe',
  '%SYSTEM32%\\taskmgr.exe',
];

const POWERSHELL_PATHS = [
  '%SYSTEM32%\\WindowsPowerShell\\*',
  '%WINDIR%\\SysWOW64\\WindowsPowerShell\\*',
];

function pathRule({ name, description, sid, paths, exceptions = [], action = 'Allow' }) {
  const id = deterministicGuid(`${name}|${sid}|${action}`);
  const conds = paths.map((p) => `        <FilePathCondition Path="${xmlEscape(p)}" />`).join('\n');
  const exc = exceptions.length
    ? `\n      <Exceptions>\n${exceptions.map((p) => `        <FilePathCondition Path="${xmlEscape(p)}" />`).join('\n')}\n      </Exceptions>`
    : '';
  return `    <FilePathRule Id="${id}" Name="${xmlEscape(name)}" Description="${xmlEscape(description)}" UserOrGroupSid="${sid}" Action="${action === 'Deny' ? 'Deny' : 'Allow'}">
      <Conditions>
${conds}
      </Conditions>${exc}
    </FilePathRule>`;
}

function exePathsFor(exe) {
  return [
    `%PROGRAMFILES%\\*\\${exe}`,
    `%OSDRIVE%\\Users\\*\\AppData\\Local\\Programs\\*\\${exe}`,
  ];
}

function denyExePathsFor(exe) {
  return [
    `*\\${exe}`,
  ];
}

function buildAppLockerPolicyXml({
  allowedExternalApps = [],
  prohibitedExternalApps = [],
  requireProcessAgent = false,
  mode = 'AuditOnly',
} = {}) {
  const enforcement = mode === 'Enabled' ? 'Enabled' : 'AuditOnly';
  const appExes = new Set();
  for (const label of allowedExternalApps) {
    for (const exe of resolveExecutablesForApp(label)) {
      const safe = safeExeName(exe);
      if (safe) appExes.add(safe);
    }
  }
  const prohibitedExes = new Set();
  for (const label of prohibitedExternalApps) {
    for (const exe of resolveExecutablesForApp(label)) {
      const safe = safeExeName(exe);
      if (safe) prohibitedExes.add(safe);
    }
  }
  const allowedAppPaths = [];
  for (const exe of appExes) allowedAppPaths.push(...exePathsFor(exe));
  const deniedAppPaths = [];
  for (const exe of prohibitedExes) deniedAppPaths.push(...denyExePathsFor(exe));

  const browserPaths = [];
  for (const exe of BASE_BROWSER_EXES) browserPaths.push(...exePathsFor(exe));

  const windowsExceptions = [...ALWAYS_BLOCKED_SYSTEM_TOOLS];
  if (!requireProcessAgent) windowsExceptions.push(...POWERSHELL_PATHS);

  const rules = [
    pathRule({
      name: 'ExamGuard - Quan tri vien duoc chay moi thu',
      description: 'Cho phep nhom Administrators de co the go bo khoa khi can.',
      sid: SID_ADMINS,
      paths: ['*'],
    }),
    pathRule({
      name: 'ExamGuard - He dieu hanh Windows',
      description: 'Thanh phan he dieu hanh, tru cac cong cu quan tri/script nhay cam.',
      sid: NS_EVERYONE,
      paths: ['%WINDIR%\\*'],
      exceptions: windowsExceptions,
    }),
    pathRule({
      name: 'ExamGuard - Trinh duyet va Safe Exam Browser',
      description: 'Trinh duyet de vao phong thi.',
      sid: NS_EVERYONE,
      paths: browserPaths,
    }),
  ];
  if (allowedAppPaths.length > 0) {
    rules.push(
      pathRule({
        name: 'ExamGuard - Ung dung thuc hanh duoc phep',
        description: `Ung dung duoc phep theo ca thi: ${Array.from(appExes).join(', ')}`,
        sid: NS_EVERYONE,
        paths: allowedAppPaths,
      })
    );
  }
  if (deniedAppPaths.length > 0) {
    rules.push(
      pathRule({
        name: 'ExamGuard - Ung dung bi CAM',
        description: `Chan cung danh sach ung dung bi cam doi voi tai khoan sinh vien (Users): ${Array.from(prohibitedExes).join(', ')}`,
        sid: SID_USERS,
        paths: deniedAppPaths,
        action: 'Deny',
      })
    );
  }

  return `<?xml version="1.0" encoding="utf-8"?>
<AppLockerPolicy Version="1">
  <RuleCollection Type="Exe" EnforcementMode="${enforcement}">
${rules.join('\n')}
  </RuleCollection>
  <RuleCollection Type="Msi" EnforcementMode="NotConfigured" />
  <RuleCollection Type="Script" EnforcementMode="NotConfigured" />
  <RuleCollection Type="Dll" EnforcementMode="NotConfigured" />
  <RuleCollection Type="Appx" EnforcementMode="NotConfigured" />
</AppLockerPolicy>
`;
}

function buildEmptyAppLockerPolicyXml() {
  return `<?xml version="1.0" encoding="utf-8"?>
<AppLockerPolicy Version="1">
  <RuleCollection Type="Exe" EnforcementMode="NotConfigured" />
</AppLockerPolicy>
`;
}

function sanitizeDomain(raw) {
  let d = String(raw || '').trim().toLowerCase();
  d = d.replace(/^[a-z]+:\/\//, '').replace(/^\*\./, '').replace(/^\./, '');
  d = d.split('/')[0].split(':')[0].split('?')[0];
  return /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(d) && d.includes('.') ? d : '';
}

function extractHost(urlOrHost) {
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(urlOrHost) ? urlOrHost : `http://${urlOrHost}`);
    return u.hostname.toLowerCase();
  } catch {
    return '';
  }
}

function buildAllowlistPac({ allowedWebDomains = [], examServerUrl = '' } = {}) {
  const domains = Array.from(new Set(allowedWebDomains.map(sanitizeDomain).filter(Boolean)));
  const examHost = extractHost(examServerUrl);
  const direct = [...domains];
  if (examHost) direct.unshift(examHost);
  const list = direct.map((d) => `"${d}"`).join(', ');

  return `// ExamGuard - PAC allowlist (tu dong sinh). Chi cho phep truy cap cac ten mien duoi day.
// Moi ten mien khac bi chuyen den proxy "tu choi ket noi" 127.0.0.1:9.
var ALLOWED = [${list}];

function FindProxyForURL(url, host) {
  host = host.toLowerCase();
  if (host === "localhost" || host === "127.0.0.1" || host === "::1") return "DIRECT";
  for (var i = 0; i < ALLOWED.length; i++) {
    var d = ALLOWED[i];
    if (host === d || dnsDomainIs(host, "." + d)) return "DIRECT";
  }
  return "PROXY 127.0.0.1:9";
}
`;
}

const APPLY_APPLOCKER_PS1 = `# Chay bang PowerShell "Run as administrator" tren may phong thi mau.
# Mac dinh che do AuditOnly (chi ghi log, KHONG chan). Chi dung -Mode Enabled sau khi da kiem tra log.
param([ValidateSet('AuditOnly','Enabled')][string]$Mode = 'AuditOnly')
$ErrorActionPreference = 'Stop'
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Can chay voi quyen Administrator.'
}
$xml = Join-Path $PSScriptRoot ("AppLocker-ExamPolicy.{0}.xml" -f $Mode)
if (-not (Test-Path $xml)) { throw "Khong tim thay $xml" }
sc.exe config appidsvc start= auto | Out-Null
Start-Service AppIDSvc -ErrorAction SilentlyContinue
Set-AppLockerPolicy -XmlPolicy $xml
Write-Host "Da ap dung AppLocker che do $Mode. Khoi dong lai may de chac chan hieu luc." -ForegroundColor Green
Write-Host "Xem log: Event Viewer > Applications and Services Logs > Microsoft > Windows > AppLocker" -ForegroundColor DarkGray
`;

const REMOVE_APPLOCKER_PS1 = `# Go bo khoa AppLocker (chay bang Administrator).
$ErrorActionPreference = 'Stop'
Set-AppLockerPolicy -XmlPolicy (Join-Path $PSScriptRoot 'AppLocker-Empty.xml')
Write-Host 'Da go bo chinh sach AppLocker cua ca thi.' -ForegroundColor Green
`;

function buildApplyProxyPs1(pacUrl) {
  return `# Bat/tat bo loc ten mien (PAC) cho tai khoan Windows hien tai. Khong can Administrator.
param([switch]$Off)
$key = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
if ($Off) {
  Remove-ItemProperty -Path $key -Name AutoConfigURL -ErrorAction SilentlyContinue
  Write-Host 'Da tat bo loc ten mien. Hay khoi dong lai trinh duyet.' -ForegroundColor Green
} else {
  Set-ItemProperty -Path $key -Name AutoConfigURL -Value '${pacUrl}'
  Write-Host 'Da bat bo loc ten mien (PAC). Hay khoi dong lai trinh duyet.' -ForegroundColor Green
}
`;
}

function buildReadme({ sessionCode, allowedExternalApps, prohibitedExternalApps = [], allowedWebDomains, requireProcessAgent, pacUrl }) {
  return `\uFEFFBỘ KHÓA PHÒNG MÁY — ca thi ${sessionCode}
================================================

Bộ tệp này được ExamGuard sinh tự động từ cấu hình ca thi.

Ứng dụng được phép : ${allowedExternalApps.length ? allowedExternalApps.join(', ') : '(không có)'}
Ứng dụng bị CẤM    : ${prohibitedExternalApps.length ? prohibitedExternalApps.join(', ') : '(không khai báo riêng — chặn theo danh sách trắng)'}
Web được phép      : ${allowedWebDomains.length ? allowedWebDomains.join(', ') : '(không có — chặn mọi web ngoài hệ thống thi)'}

1) KHÓA ỨNG DỤNG (AppLocker)
   - Chạy thử trên MỘT máy mẫu, PowerShell "Run as administrator":
         .\\Apply-ExamLockdown.ps1 -Mode AuditOnly
     Làm bài thử, xem log AppLocker xem có app hợp lệ nào bị liệt kê "sẽ bị chặn" không.
   - Khi đã chắc chắn:  .\\Apply-ExamLockdown.ps1 -Mode Enabled
   - Gỡ bỏ sau ca thi:  .\\Remove-ExamLockdown.ps1
   - Triển khai cả phòng: nhập tệp XML vào GPO (Computer Configuration > Windows Settings >
     Security Settings > Application Control Policies > AppLocker > Import Policy).
   - ${requireProcessAgent ? 'Ca này BẬT ExamGuard Agent nên PowerShell vẫn được phép chạy.' : 'PowerShell/cmd/regedit bị chặn với tài khoản sinh viên.'}

2) LỌC TÊN MIỀN WEB (PAC)
   - Địa chỉ PAC: ${pacUrl}
   - Bật cho tài khoản hiện tại:  .\\Apply-ExamProxy.ps1     Tắt:  .\\Apply-ExamProxy.ps1 -Off
   - Triển khai cả phòng: GPO > User Configuration > Administrative Templates > Windows Components >
     Internet Explorer > "Set automatic configuration script" (đặt địa chỉ PAC ở trên).

GIỚI HẠN CẦN BIẾT (đọc trước khi dùng)
   - AppLocker chỉ ÉP BUỘC trên Windows Enterprise/Education. Bản Pro chỉ tạo được chính sách
     chứ không chặn (dùng Software Restriction Policies hoặc Safe Exam Browser thay thế).
   - PAC chỉ chặn được trình duyệt/ứng dụng tôn trọng proxy hệ thống. Ứng dụng tự mở kết nối
     (một số trình chat, VPN) không bị PAC chặn — cần tường lửa/proxy mạng của trường.
   - Bộ khóa này tạo tự động, CHƯA được thử trên máy thật của trường bạn. Luôn chạy AuditOnly trước.
`;
}

async function buildLockdownKitZip({ session, effectiveConfig, serverUrl, pacUrl }) {
  const apps = Array.isArray(effectiveConfig.allowedExternalApps) ? effectiveConfig.allowedExternalApps : [];
  const prohibitedApps = Array.isArray(effectiveConfig.prohibitedExternalApps) ? effectiveConfig.prohibitedExternalApps : [];
  const domains = Array.isArray(effectiveConfig.allowedWebDomains) ? effectiveConfig.allowedWebDomains : [];
  const requireAgent = Boolean(effectiveConfig.requireProcessAgent);

  const zip = new JSZip();
  zip.file(
    'AppLocker-ExamPolicy.AuditOnly.xml',
    buildAppLockerPolicyXml({ allowedExternalApps: apps, prohibitedExternalApps: prohibitedApps, requireProcessAgent: requireAgent, mode: 'AuditOnly' })
  );
  zip.file(
    'AppLocker-ExamPolicy.Enabled.xml',
    buildAppLockerPolicyXml({ allowedExternalApps: apps, prohibitedExternalApps: prohibitedApps, requireProcessAgent: requireAgent, mode: 'Enabled' })
  );
  zip.file('AppLocker-Empty.xml', buildEmptyAppLockerPolicyXml());
  zip.file('exam-allowlist.pac', buildAllowlistPac({ allowedWebDomains: domains, examServerUrl: serverUrl }));
  zip.file('Apply-ExamLockdown.ps1', APPLY_APPLOCKER_PS1);
  zip.file('Remove-ExamLockdown.ps1', REMOVE_APPLOCKER_PS1);
  zip.file('Apply-ExamProxy.ps1', buildApplyProxyPs1(pacUrl));
  zip.file(
    'README.txt',
    buildReadme({
      sessionCode: session.code,
      allowedExternalApps: apps,
      prohibitedExternalApps: prohibitedApps,
      allowedWebDomains: domains,
      requireProcessAgent: requireAgent,
      pacUrl,
    })
  );
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = {
  buildAppLockerPolicyXml,
  buildEmptyAppLockerPolicyXml,
  buildAllowlistPac,
  buildLockdownKitZip,
  sanitizeDomain,
};
