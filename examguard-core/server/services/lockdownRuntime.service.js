const jwt = require('jsonwebtoken');
const jwtConfig = require('../configs/jwt');
const { COMMON_APP_EXECUTABLES } = require('../utils/submissionFile.helper');

/**
 * =========================================================================
 * LOCKDOWN RUNTIME SERVICE
 *  - Kho snapshot màn hình thí sinh (RAM, có TTL + trần dung lượng)
 *  - Kho báo cáo tiến trình từ ExamGuard Agent (RAM)
 *  - Đối chiếu danh sách tiến trình với whitelist App của ca thi
 *  - Cấp / xác thực token cho Agent (scope riêng, tách khỏi JWT đăng nhập)
 *
 * Trung thực về giới hạn: kho RAM chỉ đúng với 1 tiến trình Node. Nếu triển khai
 * nhiều instance cần chuyển sang Redis. Mất dữ liệu khi restart được bù trong
 * 1 chu kỳ (Agent/snapshot tự gửi lại).
 * =========================================================================
 */

const SNAPSHOT_TTL_MS = 15 * 60 * 1000;
const SNAPSHOT_MAX_TOTAL_BYTES = 96 * 1024 * 1024;
const SNAPSHOT_MAX_BYTES = 400 * 1024;
const AGENT_MAX_AGE_MS = 90 * 1000;
const PENALTY_REPEAT_MS = 5 * 60 * 1000;

const screenStore = new Map(); // examStudentId -> snapshot
const agentStore = new Map(); // examStudentId -> report
const penalizedApps = new Map(); // examStudentId -> Map(appKey -> ts)
const sessionIgnoredApps = new Map(); // sessionId -> Set(exeName)
const studentIgnoredApps = new Map(); // examStudentId -> Set(exeName)
const agentDecisions = new Map(); // examStudentId -> Map(exeName -> decision)

// ---------------------------------------------------------------- snapshots
function detectImageMime(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  return null;
}

function purgeExpiredSnapshots(now = Date.now()) {
  for (const [k, v] of screenStore) {
    if (now - v.at > SNAPSHOT_TTL_MS) screenStore.delete(k);
  }
}

function totalSnapshotBytes() {
  let t = 0;
  for (const v of screenStore.values()) t += v.buf.length;
  return t;
}

function putScreenSnapshot(examStudentId, { buf, mime, displaySurface = '', width = 0, height = 0, reason = 'INTERVAL' }) {
  const now = Date.now();
  purgeExpiredSnapshots(now);
  screenStore.set(String(examStudentId), {
    buf,
    mime,
    displaySurface: String(displaySurface || ''),
    width: Number(width) || 0,
    height: Number(height) || 0,
    reason: String(reason || 'INTERVAL'),
    at: now,
  });
  // Trần dung lượng: bỏ ảnh cũ nhất cho tới khi đủ chỗ
  while (totalSnapshotBytes() > SNAPSHOT_MAX_TOTAL_BYTES && screenStore.size > 1) {
    let oldestKey = null;
    let oldestAt = Infinity;
    for (const [k, v] of screenStore) {
      if (v.at < oldestAt) {
        oldestAt = v.at;
        oldestKey = k;
      }
    }
    if (oldestKey === null) break;
    screenStore.delete(oldestKey);
  }
}

function getScreenSnapshot(examStudentId) {
  const v = screenStore.get(String(examStudentId));
  if (!v) return null;
  if (Date.now() - v.at > SNAPSHOT_TTL_MS) {
    screenStore.delete(String(examStudentId));
    return null;
  }
  return v;
}

function screenSnapshotMaxAgeMs(intervalSec) {
  const sec = Math.max(10, Math.min(60, Number(intervalSec) || 20));
  return sec * 3 * 1000 + 30 * 1000;
}

function isScreenSnapshotFresh(examStudentId, intervalSec) {
  const v = getScreenSnapshot(examStudentId);
  if (!v) return false;
  return Date.now() - v.at <= screenSnapshotMaxAgeMs(intervalSec);
}

// ------------------------------------------------------------------- agent
const BROWSER_EXES = new Set(['chrome.exe', 'msedge.exe', 'firefox.exe']);
const SEB_EXES = new Set(['safeexambrowser.exe', 'seb.exe']);
const SHELL_UI_EXES = new Set([
  'explorer.exe',
  'applicationframehost.exe',
  'shellexperiencehost.exe',
  'textinputhost.exe',
  'searchhost.exe',
  'searchapp.exe',
  'startmenuexperiencehost.exe',
  'lockapp.exe',
  'ctfmon.exe',
  'widgets.exe',
  'systemsettings.exe',
  'nvidia overlay.exe',
  'nvcontainer.exe',
  'powertoys.quickaccess.exe',
  'powertoys.exe',
]);
const AGENT_HOST_EXES = new Set(['powershell.exe', 'pwsh.exe', 'windowsterminal.exe', 'conhost.exe']);

// Công cụ điều khiển từ xa / quay màn hình: bị phạt kể cả khi chạy nền không có cửa sổ
const REMOTE_TOOL_PATTERNS = [
  'teamviewer',
  'anydesk',
  'ultraviewer',
  'rustdesk',
  'parsec',
  'obs64',
  'obs32',
  'vncviewer',
  'tightvnc',
  'realvnc',
  'radmin',
  'supremo',
  'ammyy',
  'chromeremotedesktop',
  'mstsc',
];

function stripExe(name) {
  return String(name || '').trim().toLowerCase().replace(/\.exe$/, '');
}

function normalizeExeName(name) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return '';
  return n.endsWith('.exe') ? n : `${n}.exe`;
}

function resolveExecutablesForApp(label) {
  const raw = String(label || '').trim();
  if (!raw) return [];
  const out = new Set();
  const mapped = COMMON_APP_EXECUTABLES[raw.toLowerCase()];
  if (mapped?.executable) out.add(mapped.executable.toLowerCase());
  if (/\.exe$/i.test(raw)) {
    out.add(raw.toLowerCase());
  } else {
    out.add(`${raw.toLowerCase()}.exe`);
    out.add(`${raw.toLowerCase().replace(/\s+/g, '')}.exe`);
  }
  return Array.from(out);
}

function buildAllowedExecutableSet(allowedExternalApps) {
  const set = new Set();
  for (const label of Array.isArray(allowedExternalApps) ? allowedExternalApps : []) {
    for (const exe of resolveExecutablesForApp(label)) set.add(exe);
  }
  return set;
}

function matchesRemoteTool(name) {
  const base = stripExe(name);
  return REMOTE_TOOL_PATTERNS.some((p) => base.includes(p));
}

function getIgnoredExes(sessionId, examStudentId) {
  const out = new Set();
  const sSet = sessionIgnoredApps.get(String(sessionId || ''));
  if (sSet) for (const x of sSet) out.add(x);
  const stSet = studentIgnoredApps.get(String(examStudentId || ''));
  if (stSet) for (const x of stSet) out.add(x);
  return out;
}

function buildProhibitedMatcher(prohibitedExternalApps) {
  const exact = new Set();
  const stems = [];
  for (const raw of Array.isArray(prohibitedExternalApps) ? prohibitedExternalApps : []) {
    const label = String(raw || '').trim();
    if (!label) continue;
    for (const exe of resolveExecutablesForApp(label)) exact.add(exe);
    const stem = stripExe(label).replace(/\s+/g, '');
    if (stem.length >= 3) stems.push(stem);
  }
  return (exeName) => {
    const norm = normalizeExeName(exeName);
    if (!norm) return false;
    if (exact.has(norm)) return true;
    const base = stripExe(norm).replace(/\s+/g, '');
    return stems.some((s) => base === s || base.startsWith(`${s}_`) || base.startsWith(`${s}-`));
  };
}

/**
 * @param {{processes?: Array<{name:string,title?:string}>, allNames?: string[]}} payload
 * @param {{allowedExternalApps?: string[], prohibitedExternalApps?: string[]}} cfg
 * @param {Iterable<string>} [extraIgnoredExes]
 */
function evaluateAgentReport(payload, cfg, extraIgnoredExes = []) {
  const allowedExes = buildAllowedExecutableSet(cfg?.allowedExternalApps);
  const isProhibited = buildProhibitedMatcher(cfg?.prohibitedExternalApps);
  const ignoredExes = new Set();
  for (const x of extraIgnoredExes || []) {
    const n = normalizeExeName(x);
    if (n) ignoredExes.add(n);
  }
  const windowed = Array.isArray(payload?.processes) ? payload.processes : [];
  const allNames = Array.isArray(payload?.allNames) ? payload.allNames : [];

  const allowed = [];
  const prohibited = [];
  const unauthorized = [];
  const remote = [];
  const ignored = [];
  const seen = new Set();

  for (const p of windowed) {
    const name = normalizeExeName(p?.name);
    if (!name) continue;
    const title = String(p?.title || '').slice(0, 200);
    const key = `${name}|${title}`;
    if (seen.has(key)) continue;
    seen.add(key);

    if (ignoredExes.has(name)) {
      ignored.push({ name, title });
      continue;
    }
    if (SEB_EXES.has(name) || SHELL_UI_EXES.has(name)) {
      allowed.push({ name, title });
      continue;
    }
    if (AGENT_HOST_EXES.has(name) && /examguard/i.test(title)) {
      allowed.push({ name, title });
      continue;
    }
    if (isProhibited(name)) {
      prohibited.push({ name, title });
      continue;
    }
    if (BROWSER_EXES.has(name)) {
      allowed.push({ name, title });
      continue;
    }
    if (allowedExes.has(name)) {
      allowed.push({ name, title });
      continue;
    }
    if (matchesRemoteTool(name)) {
      remote.push({ name, title });
      continue;
    }
    unauthorized.push({ name, title });
  }

  const prohibitedNames = new Set(prohibited.map((r) => r.name));
  const remoteNames = new Set(remote.map((r) => r.name));
  const ignoredNames = new Set(ignored.map((r) => r.name));
  for (const n of allNames) {
    const name = normalizeExeName(n);
    if (!name || prohibitedNames.has(name) || remoteNames.has(name) || ignoredNames.has(name)) continue;
    if (ignoredExes.has(name)) {
      ignored.push({ name, title: '(đã bỏ qua)' });
      ignoredNames.add(name);
      continue;
    }
    if (isProhibited(name)) {
      prohibited.push({ name, title: '(chạy nền, không có cửa sổ)' });
      prohibitedNames.add(name);
      continue;
    }
    if (matchesRemoteTool(name)) {
      remote.push({ name, title: '(chạy nền, không có cửa sổ)' });
      remoteNames.add(name);
    }
  }

  return { allowed, prohibited, unauthorized, remote, ignored, windowedCount: windowed.length };
}

function recordAgentDecision({
  sessionId,
  examStudentId,
  appName,
  appTitle = '',
  action,
  by = null,
  byName = '',
  note = '',
  scope = 'STUDENT',
}) {
  const exe = normalizeExeName(appName);
  if (!exe) return null;
  const esKey = String(examStudentId);
  const sKey = String(sessionId || '');
  const normAction = String(action || '').toUpperCase();

  if (normAction === 'IGNORE') {
    if (scope === 'SESSION' && sKey) {
      if (!sessionIgnoredApps.has(sKey)) sessionIgnoredApps.set(sKey, new Set());
      sessionIgnoredApps.get(sKey).add(exe);
    } else {
      if (!studentIgnoredApps.has(esKey)) studentIgnoredApps.set(esKey, new Set());
      studentIgnoredApps.get(esKey).add(exe);
    }
  } else {
    studentIgnoredApps.get(esKey)?.delete(exe);
  }

  if (!agentDecisions.has(esKey)) agentDecisions.set(esKey, new Map());
  const dec = {
    appName: exe,
    title: String(appTitle || '').slice(0, 200),
    action: normAction === 'IGNORE' ? 'IGNORED' : normAction === 'FLAG' ? 'FLAGGED' : 'SUSPENDED',
    scope: scope === 'SESSION' ? 'SESSION' : 'STUDENT',
    by: by ? String(by) : null,
    byName: String(byName || ''),
    note: String(note || '').slice(0, 300),
    at: new Date().toISOString(),
  };
  agentDecisions.get(esKey).set(exe, dec);

  // Cập nhật ngay bản báo cáo đang lưu trong RAM để Giám thị thấy phản hồi tức thì
  const cached = agentStore.get(esKey);
  if (cached && normAction === 'IGNORE') {
    const moved = [];
    const nextProhibited = [];
    for (const a of cached.prohibited || []) {
      if (normalizeExeName(a.name) === exe) moved.push(a);
      else nextProhibited.push(a);
    }
    const nextUnauth = [];
    for (const a of cached.unauthorized || []) {
      if (normalizeExeName(a.name) === exe) moved.push(a);
      else nextUnauth.push(a);
    }
    const nextRemote = [];
    for (const a of cached.remote || []) {
      if (normalizeExeName(a.name) === exe) moved.push(a);
      else nextRemote.push(a);
    }
    const nextIgnored = [...(cached.ignored || [])];
    for (const m of moved) {
      if (!nextIgnored.some((x) => normalizeExeName(x.name) === normalizeExeName(m.name))) {
        nextIgnored.push(m);
      }
    }
    agentStore.set(esKey, {
      ...cached,
      prohibited: nextProhibited,
      unauthorized: nextUnauth,
      remote: nextRemote,
      ignored: nextIgnored,
    });
  }

  return dec;
}

function getAgentDecisions(examStudentId) {
  const m = agentDecisions.get(String(examStudentId));
  if (!m) return {};
  const out = {};
  for (const [k, v] of m.entries()) out[k] = v;
  return out;
}

/**
 * Tạo tệp chạy nhanh .cmd tự chứa (1-click) cho sinh viên Windows:
 * bấm đúp chạy ngay không cần mở PowerShell hay copy-dán lệnh/token.
 */
function buildAgentLauncherCmd({ serverUrl, token, psScriptSource }) {
  const cleanUrl = String(serverUrl || '').trim().replace(/\/+$/, '');
  const cleanToken = String(token || '').trim();
  if (!/^https?:\/\/[a-zA-Z0-9._:/-]+$/.test(cleanUrl)) {
    throw new Error('Địa chỉ máy chủ không hợp lệ để tạo tệp chạy nhanh.');
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(cleanToken)) {
    throw new Error('Token Agent không hợp lệ.');
  }
  const psLines = String(psScriptSource || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const marker = '###EXAMGUARD_PS_START###';
  const header = [
    '@echo off',
    'chcp 65001 >nul',
    'title ExamGuard Agent - Giam sat ung dung thi',
    'setlocal',
    `set "EG_SERVER=${cleanUrl}"`,
    `set "EG_TOKEN=${cleanToken}"`,
    'set "EG_SELF=%~f0"',
    'set "EG_PS=%TEMP%\\ExamGuardAgent_%RANDOM%_%RANDOM%.ps1"',
    'echo ================================================================',
    'echo   ExamGuard Agent - Tu dong ket noi phong thi',
    'echo   Vui long GIU NGUYEN cua so nay trong suot gio lam bai.',
    'echo ================================================================',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "$lines = Get-Content -LiteralPath $env:EG_SELF -Encoding UTF8; $idx = [Array]::IndexOf($lines, \'' + marker + '\'); if ($idx -lt 0) { exit 2 }; Set-Content -LiteralPath $env:EG_PS -Value ($lines[($idx+1)..($lines.Length-1)]) -Encoding UTF8"',
    'if errorlevel 1 (',
    '  echo [LOI] Khong khoi tao duoc ExamGuard Agent. Hay bao Giam thi.',
    '  pause',
    '  exit /b 1',
    ')',
    'powershell -NoProfile -ExecutionPolicy Bypass -File "%EG_PS%" -Server "%EG_SERVER%" -Token "%EG_TOKEN%"',
    'del /q "%EG_PS%" >nul 2>&1',
    'echo.',
    'echo ExamGuard Agent da dung. Ban co the dong cua so nay.',
    'pause',
    'exit /b 0',
    marker,
  ];
  return `${header.join('\r\n')}\r\n${psLines.replace(/\n/g, '\r\n')}\r\n`;
}

function selectNewlyPenalizable(examStudentId, items, now = Date.now()) {
  const key = String(examStudentId);
  if (!penalizedApps.has(key)) penalizedApps.set(key, new Map());
  const seen = penalizedApps.get(key);
  const fresh = [];
  for (const it of items) {
    const k = it.name;
    const last = seen.get(k);
    if (last === undefined || now - last >= PENALTY_REPEAT_MS) {
      seen.set(k, now);
      fresh.push(it);
    }
  }
  return fresh;
}

function putAgentReport(examStudentId, report) {
  agentStore.set(String(examStudentId), { ...report, at: Date.now() });
}

function getAgentReport(examStudentId) {
  return agentStore.get(String(examStudentId)) || null;
}

function agentMaxAgeMs(intervalSec) {
  const sec = Math.max(5, Math.min(60, Number(intervalSec) || 15));
  return Math.max(AGENT_MAX_AGE_MS, sec * 3 * 1000 + 30 * 1000);
}

function isAgentFresh(examStudentId, maxAgeMs = AGENT_MAX_AGE_MS) {
  const r = getAgentReport(examStudentId);
  return Boolean(r && Date.now() - r.at <= maxAgeMs);
}

function signAgentToken({ examStudentId, sessionId, expiresAtMs }) {
  const ttlSec = Math.max(300, Math.min(12 * 3600, Math.floor((expiresAtMs - Date.now()) / 1000)));
  return jwt.sign(
    { scope: 'process_agent', esid: String(examStudentId), sid: String(sessionId) },
    jwtConfig.secret,
    { algorithm: 'HS256', expiresIn: ttlSec }
  );
}

function verifyAgentToken(token) {
  try {
    const decoded = jwt.verify(String(token || ''), jwtConfig.secret, { algorithms: ['HS256'] });
    if (!decoded || decoded.scope !== 'process_agent' || !decoded.esid) return null;
    return decoded;
  } catch {
    return null;
  }
}

function resetRuntimeStores() {
  screenStore.clear();
  agentStore.clear();
  penalizedApps.clear();
  sessionIgnoredApps.clear();
  studentIgnoredApps.clear();
  agentDecisions.clear();
}

module.exports = {
  SNAPSHOT_MAX_BYTES,
  AGENT_MAX_AGE_MS,
  normalizeExeName,
  matchesRemoteTool,
  resolveExecutablesForApp,
  detectImageMime,
  putScreenSnapshot,
  getScreenSnapshot,
  isScreenSnapshotFresh,
  screenSnapshotMaxAgeMs,
  buildAllowedExecutableSet,
  getIgnoredExes,
  evaluateAgentReport,
  recordAgentDecision,
  getAgentDecisions,
  buildAgentLauncherCmd,
  selectNewlyPenalizable,
  putAgentReport,
  getAgentReport,
  agentMaxAgeMs,
  isAgentFresh,
  signAgentToken,
  verifyAgentToken,
  resetRuntimeStores,
};
