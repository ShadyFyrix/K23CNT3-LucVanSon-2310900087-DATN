const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const JSZip = require('jszip');
const { DOMParser } = require('@xmldom/xmldom');
const jwtConfig = require('../configs/jwt');

const { verifySebRequest, sha256Hex, normalizeKeyList } = require('../utils/sebLockdown.helper');
const rt = require('../services/lockdownRuntime.service');
const kit = require('../utils/lockdownKit.helper');
const sim = require('../services/submissionSimilarity.service');

// ============================================================ LỚP 2: SEB
test('Lớp 2 · SEB: chỉ tin băm ConfigKey/BrowserExamKey khớp URL; giả User-Agent không qua mặt được khi đã khai báo khóa', () => {
  const prevEnv = process.env.PUBLIC_APP_URL;
  process.env.PUBLIC_APP_URL = 'http://exam.test';
  try {
    const configKey = 'a'.repeat(64);
    const bek = 'b'.repeat(64);
    const url = 'http://exam.test/api/exam/questions/abc';
    const mk = (headers) => ({ headers, originalUrl: '/api/exam/questions/abc', protocol: 'http', get: () => 'exam.test' });
    const opts = { configKeys: [configKey], browserExamKeys: [bek] };

    // Hợp lệ: Config Key
    let r = verifySebRequest(mk({ 'x-safeexambrowser-configkeyhash': sha256Hex(url + configKey) }), opts);
    assert.equal(r.ok, true);
    assert.equal(r.mode, 'CONFIG_KEY');

    // Hợp lệ: Browser Exam Key
    r = verifySebRequest(mk({ 'x-safeexambrowser-requesthash': sha256Hex(url + bek) }), opts);
    assert.equal(r.ok, true);
    assert.equal(r.mode, 'BROWSER_EXAM_KEY');

    // Băm tính cho URL khác (replay sang endpoint khác) → từ chối
    r = verifySebRequest(mk({ 'x-safeexambrowser-configkeyhash': sha256Hex('http://exam.test/api/other' + configKey) }), opts);
    assert.equal(r.ok, false);

    // Sai khóa → từ chối
    r = verifySebRequest(mk({ 'x-safeexambrowser-configkeyhash': sha256Hex(url + 'c'.repeat(64)) }), opts);
    assert.equal(r.ok, false);

    // Đã khai báo khóa mà chỉ giả User-Agent SEB → PHẢI bị chặn
    r = verifySebRequest(mk({ 'user-agent': 'Mozilla/5.0 SEB/3.5.0 (x64)' }), opts);
    assert.equal(r.ok, false);

    // Chưa khai báo khóa: chỉ kiểm User-Agent (mức yếu, được gắn nhãn UA_ONLY)
    r = verifySebRequest(mk({ 'user-agent': 'Mozilla/5.0 SEB/3.5.0 (x64)' }), {});
    assert.equal(r.ok, true);
    assert.equal(r.mode, 'UA_ONLY');
    r = verifySebRequest(mk({ 'user-agent': 'Mozilla/5.0 Chrome/120 Safari/537' }), {});
    assert.equal(r.ok, false);

    // Khóa không phải hex-64 bị loại
    assert.deepEqual(normalizeKeyList(['abc', configKey.toUpperCase(), configKey, ' ']), [configKey]);
  } finally {
    if (prevEnv === undefined) delete process.env.PUBLIC_APP_URL;
    else process.env.PUBLIC_APP_URL = prevEnv;
  }
});

// ===================================================== LỚP 3: AGENT + token
test('Lớp 3 · Agent: đối chiếu whitelist, phạt trùng lặp theo app, token scope riêng', () => {
  const cfg = { allowedExternalApps: ['VS Code', 'Visual Paradigm', 'MySQL Workbench', 'Microsoft Word'] };
  const res = rt.evaluateAgentReport(
    {
      processes: [
        { name: 'Code.exe', title: 'schema.sql - Visual Studio Code' },
        { name: 'chrome.exe', title: 'ExamGuard - Chrome' },
        { name: 'explorer.exe', title: 'File Explorer' },
        { name: 'WINWORD.EXE', title: 'BaoCao.docx - Word' },
        { name: 'Visual Paradigm.exe', title: 'ERD' },
        { name: 'Zalo.exe', title: 'Zalo' },
        { name: 'powershell.exe', title: 'ExamGuard Agent - dang giam sat' }, // chính Agent
        { name: 'powershell.exe', title: 'Windows PowerShell' }, // PowerShell lạ
        { name: 'AnyDesk.exe', title: 'AnyDesk' },
      ],
      allNames: ['zalo.exe', 'teamviewer_service.exe', 'code.exe', 'svchost.exe'],
    },
    cfg
  );
  const unauth = res.unauthorized.map((a) => a.name.toLowerCase()).sort();
  assert.deepEqual(unauth, ['powershell.exe', 'zalo.exe']);
  const remote = res.remote.map((a) => a.name.toLowerCase()).sort();
  assert.deepEqual(remote, ['anydesk.exe', 'teamviewer_service.exe']);
  assert.equal(res.allowed.some((a) => a.name === 'code.exe'), true);
  assert.equal(res.allowed.some((a) => a.name === 'winword.exe'), true);
  // Zalo chạy nền không cửa sổ KHÔNG bị tính là unauthorized (chỉ remote-tool mới bị phạt khi chạy nền)
  assert.equal(res.unauthorized.filter((a) => a.name === 'zalo.exe').length, 1); // chỉ bản có cửa sổ

  // Whitelist rỗng → mọi app ngoài trình duyệt/hệ thống đều bị gắn cờ
  const strict = rt.evaluateAgentReport({ processes: [{ name: 'Code.exe', title: 'x' }], allNames: [] }, { allowedExternalApps: [] });
  assert.equal(strict.unauthorized.length, 1);

  // Phạt tối đa 1 lần / app / 5 phút
  const t0 = 1_000_000;
  const items = [{ name: 'zalo.exe' }];
  assert.equal(rt.selectNewlyPenalizable('es-dedupe', items, t0).length, 1);
  assert.equal(rt.selectNewlyPenalizable('es-dedupe', items, t0 + 60_000).length, 0);
  assert.equal(rt.selectNewlyPenalizable('es-dedupe', items, t0 + 6 * 60_000).length, 1);

  // Token Agent: scope riêng, không dùng được JWT đăng nhập, chống giả mạo
  const token = rt.signAgentToken({ examStudentId: 'es1', sessionId: 's1', expiresAtMs: Date.now() + 3600_000 });
  const decoded = rt.verifyAgentToken(token);
  assert.equal(decoded.esid, 'es1');
  assert.equal(decoded.scope, 'process_agent');
  const loginLike = jwt.sign({ id: 'u1', role: 'student' }, jwtConfig.secret, { algorithm: 'HS256', expiresIn: '1h' });
  assert.equal(rt.verifyAgentToken(loginLike), null);
  const forged = jwt.sign({ scope: 'process_agent', esid: 'es1' }, 'wrong-secret', { algorithm: 'HS256' });
  assert.equal(rt.verifyAgentToken(forged), null);
  assert.equal(rt.verifyAgentToken(token.slice(0, -3) + 'abc'), null);
});

test('Lớp 3 · Tệp chạy nhanh .cmd 1-click và cơ chế Giám thị Bỏ qua / Đánh dấu / Đình chỉ', () => {
  rt.resetRuntimeStores();

  // 1) Tệp .cmd 1-click: tạo hợp lệ, chặn ký tự tiêm lệnh
  const cmd = rt.buildAgentLauncherCmd({
    serverUrl: 'http://localhost:3011/',
    token: 'eyJhbGciOiJIUzI1NiJ9.eyJlc2lkIjoiMSJ9.sig_123',
    psScriptSource: 'Write-Host "Hello Agent"\n',
  });
  assert.ok(cmd.includes('set "EG_SERVER=http://localhost:3011"'));
  assert.ok(cmd.includes('set "EG_TOKEN=eyJhbGciOiJIUzI1NiJ9.eyJlc2lkIjoiMSJ9.sig_123"'));
  assert.ok(cmd.includes('###EXAMGUARD_PS_START###'));
  assert.ok(cmd.includes('Write-Host "Hello Agent"'));
  assert.throws(() => rt.buildAgentLauncherCmd({ serverUrl: 'http://a.com" & calc.exe', token: 'abc.def.ghi', psScriptSource: '' }));
  assert.throws(() => rt.buildAgentLauncherCmd({ serverUrl: 'http://localhost:3011', token: 'bad token&calc', psScriptSource: '' }));

  // 2) Tiến trình hệ thống vô hại (Settings, NVIDIA Overlay, PowerToys) không báo nhiễu
  const sysEval = rt.evaluateAgentReport(
    {
      processes: [
        { name: 'SystemSettings.exe', title: 'Settings' },
        { name: 'NVIDIA Overlay.exe', title: 'NVIDIA GeForce Overlay' },
        { name: 'PowerToys.QuickAccess.exe', title: 'PowerToys' },
        { name: 'Zalo.exe', title: 'Zalo' },
        { name: 'Blender.exe', title: 'Blender' },
      ],
      allNames: ['ultraviewer_service.exe'],
    },
    { allowedExternalApps: ['VS Code'] }
  );
  assert.deepEqual(sysEval.unauthorized.map((a) => a.name).sort(), ['blender.exe', 'zalo.exe']);
  assert.deepEqual(sysEval.remote.map((a) => a.name), ['ultraviewer_service.exe']);

  // 3) Giám thị bỏ qua (IGNORE) xóa ngay khỏi danh sách khả nghi trong RAM + hỗ trợ bỏ qua cả phòng
  rt.putAgentReport('es-rev-1', sysEval);
  rt.recordAgentDecision({
    sessionId: 'sess-rev-1',
    examStudentId: 'es-rev-1',
    appName: 'blender.exe',
    appTitle: 'Blender',
    action: 'IGNORE',
    scope: 'SESSION',
    byName: 'Giám thị A',
  });
  const afterIgnore = rt.getAgentReport('es-rev-1');
  assert.deepEqual(afterIgnore.unauthorized.map((a) => a.name), ['zalo.exe']);
  assert.deepEqual(afterIgnore.ignored.map((a) => a.name), ['blender.exe']);
  // Sinh viên khác trong cùng ca thi cũng tự động bỏ qua blender.exe
  const peerIgnored = rt.getIgnoredExes('sess-rev-1', 'es-rev-2');
  const peerEval = rt.evaluateAgentReport(
    { processes: [{ name: 'Blender.exe', title: 'Blender' }, { name: 'Zalo.exe', title: 'Zalo' }], allNames: [] },
    { allowedExternalApps: [] },
    peerIgnored
  );
  assert.deepEqual(peerEval.unauthorized.map((a) => a.name), ['zalo.exe']);
  assert.deepEqual(peerEval.ignored.map((a) => a.name), ['blender.exe']);

  // 4) Đánh dấu (FLAG) và Đình chỉ (SUSPEND) lưu quyết định rõ ràng
  rt.recordAgentDecision({ sessionId: 'sess-rev-1', examStudentId: 'es-rev-1', appName: 'zalo.exe', action: 'FLAG', byName: 'Giám thị A' });
  rt.recordAgentDecision({ sessionId: 'sess-rev-1', examStudentId: 'es-rev-1', appName: 'ultraviewer_service.exe', action: 'SUSPEND', byName: 'Giám thị A' });
  const decs = rt.getAgentDecisions('es-rev-1');
  assert.equal(decs['zalo.exe'].action, 'FLAGGED');
  assert.equal(decs['ultraviewer_service.exe'].action, 'SUSPENDED');
  rt.resetRuntimeStores();
});

test('Danh sách ứng dụng bị CẤM (prohibitedExternalApps) đồng bộ trên AppLocker (Lớp 1), SEB .seb (Lớp 2) và Agent (Lớp 3)', () => {
  const { buildSebConfigXml } = require('../utils/submissionFile.helper');
  const parse = (xml) => {
    const errors = [];
    const doc = new DOMParser({ onError: (level, msg) => errors.push(`${level}: ${msg}`) }).parseFromString(xml, 'text/xml');
    return { doc, errors };
  };

  // Lớp 1: AppLocker có rule Action="Deny" dành cho Users (S-1-5-32-545), không khóa Administrators
  const appXml = kit.buildAppLockerPolicyXml({
    allowedExternalApps: ['VS Code'],
    prohibitedExternalApps: ['Zalo', 'Discord', 'UltraViewer'],
    mode: 'Enabled',
  });
  const parsedApp = parse(appXml);
  assert.deepEqual(parsedApp.errors, []);
  const denyRules = Array.from(parsedApp.doc.getElementsByTagName('FilePathRule')).filter((r) => r.getAttribute('Action') === 'Deny');
  assert.equal(denyRules.length, 1);
  assert.equal(denyRules[0].getAttribute('UserOrGroupSid'), 'S-1-5-32-545');
  assert.ok(appXml.toLowerCase().includes('*\\zalo.exe'));
  assert.ok(appXml.toLowerCase().includes('*\\discord.exe'));

  // Lớp 2: .seb xuất đủ cả permittedProcesses và prohibitedProcesses
  const sebXml = buildSebConfigXml({
    examUrl: 'http://localhost:3011/exam/take',
    sessionCode: 'CA-PROHIB-01',
    allowedExternalApps: ['VS Code'],
    prohibitedExternalApps: ['Zalo', 'Discord', 'ChatGPT'],
    allowedWebDomains: ['docs.python.org'],
  });
  assert.deepEqual(parse(sebXml).errors, []);
  assert.ok(sebXml.includes('<key>permittedProcesses</key>'));
  assert.ok(sebXml.includes('<key>prohibitedProcesses</key>'));
  assert.ok(sebXml.includes('Zalo.exe') && sebXml.includes('Discord.exe') && sebXml.includes('ChatGPT.exe'));
  assert.ok(sebXml.includes('<key>allowSwitchToApplications</key>\n    <true/>'));

  // Lớp 3: Agent phân loại ưu tiên vào prohibited (kể cả chạy nền) và vẫn cho phép Giám thị bỏ qua nếu nhầm
  const ev = rt.evaluateAgentReport(
    {
      processes: [
        { name: 'Code.exe', title: 'app.ts - VS Code' },
        { name: 'Zalo.exe', title: 'Zalo' },
        { name: 'Blender.exe', title: 'Blender' },
      ],
      allNames: ['discord.exe', 'ultraviewer_service.exe'],
    },
    {
      allowedExternalApps: ['VS Code'],
      prohibitedExternalApps: ['Zalo', 'Discord', 'UltraViewer'],
    }
  );
  assert.deepEqual(ev.prohibited.map((a) => a.name).sort(), ['discord.exe', 'ultraviewer_service.exe', 'zalo.exe']);
  assert.deepEqual(ev.unauthorized.map((a) => a.name), ['blender.exe']);
  assert.deepEqual(ev.allowed.map((a) => a.name), ['code.exe']);

  // Kiểm tra sanitize & ngưỡng động cho 3 chu kỳ mới trong Cài đặt
  const { sanitizeProctorSettingsPayload, DEFAULT_PROCTOR_SETTINGS } = require('../utils/proctorConfig.helper');
  const clamped = sanitizeProctorSettingsPayload(
    { faceTrackingIntervalMs: 9999, screenSnapshotIntervalSec: 3, agentReportIntervalSec: 45 },
    DEFAULT_PROCTOR_SETTINGS
  );
  assert.equal(clamped.faceTrackingIntervalMs, 1500);
  assert.equal(clamped.screenSnapshotIntervalSec, 10);
  assert.equal(clamped.agentReportIntervalSec, 45);
  assert.equal(rt.agentMaxAgeMs(45), 165_000);
});

// ============================================== LỚP 4: snapshot màn hình
test('Lớp 4 · Snapshot: nhận diện ảnh thật, độ tươi theo chu kỳ, và trần dung lượng RAM', () => {
  rt.resetRuntimeStores();
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(16)]);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(20).fill(1)]);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(20).fill(1)]);
  assert.equal(rt.detectImageMime(webp), 'image/webp');
  assert.equal(rt.detectImageMime(jpeg), 'image/jpeg');
  assert.equal(rt.detectImageMime(png), 'image/png');
  assert.equal(rt.detectImageMime(Buffer.from('MZ\x90\x00 executable pretending to be an image')), null);

  assert.equal(rt.isScreenSnapshotFresh('es-x', 20), false);
  rt.putScreenSnapshot('es-x', { buf: webp, mime: 'image/webp', displaySurface: 'monitor' });
  assert.equal(rt.isScreenSnapshotFresh('es-x', 20), true);
  assert.equal(rt.getScreenSnapshot('es-x').displaySurface, 'monitor');
  assert.equal(rt.screenSnapshotMaxAgeMs(20), 90_000);

  // Trần 96 MB: nhồi 6 ảnh 20 MB → phải loại bớt ảnh cũ
  for (let i = 0; i < 6; i++) {
    rt.putScreenSnapshot(`es-big-${i}`, { buf: Buffer.allocUnsafe(20 * 1024 * 1024), mime: 'image/webp' });
  }
  let kept = 0;
  for (let i = 0; i < 6; i++) if (rt.getScreenSnapshot(`es-big-${i}`)) kept++;
  assert.ok(kept <= 4, `đáng lẽ chỉ giữ ≤ 4 ảnh 20MB, đang giữ ${kept}`);
  assert.ok(rt.getScreenSnapshot('es-big-5'), 'ảnh mới nhất phải còn');
  rt.resetRuntimeStores();
});

// ================================================= LỚP 1: bộ khóa phòng máy
test('Lớp 1 · AppLocker XML hợp lệ, chống chèn XML, và PowerShell chỉ được phép khi bật Agent', () => {
  const parse = (xml) => {
    const errors = [];
    const doc = new DOMParser({ onError: (level, msg) => errors.push(`${level}: ${msg}`) }).parseFromString(xml, 'text/xml');
    return { doc, errors };
  };

  const enforce = kit.buildAppLockerPolicyXml({ allowedExternalApps: ['VS Code', 'Visual Paradigm'], mode: 'Enabled' });
  const { doc, errors } = parse(enforce);
  assert.deepEqual(errors, []);
  const exeCol = Array.from(doc.getElementsByTagName('RuleCollection')).find((n) => n.getAttribute('Type') === 'Exe');
  assert.equal(exeCol.getAttribute('EnforcementMode'), 'Enabled');
  assert.ok(enforce.toLowerCase().includes('code.exe') && enforce.toLowerCase().includes('visual paradigm.exe'));
  assert.ok(enforce.includes('S-1-5-32-544'), 'Administrators phải luôn được chạy để gỡ khóa');
  assert.ok(enforce.includes('%SYSTEM32%\\cmd.exe'));
  assert.ok(enforce.includes('WindowsPowerShell'), 'không bật Agent → chặn PowerShell');

  const ids = Array.from(doc.getElementsByTagName('FilePathRule')).map((n) => n.getAttribute('Id'));
  assert.equal(new Set(ids).size, ids.length, 'Id rule phải duy nhất');
  ids.forEach((id) => assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/));

  const audit = kit.buildAppLockerPolicyXml({ allowedExternalApps: ['VS Code'], mode: 'AuditOnly' });
  assert.ok(audit.includes('EnforcementMode="AuditOnly"'));

  const withAgent = kit.buildAppLockerPolicyXml({ allowedExternalApps: [], requireProcessAgent: true, mode: 'Enabled' });
  assert.equal(withAgent.includes('WindowsPowerShell'), false, 'bật Agent → phải cho PowerShell chạy');

  // Tên app độc hại không được phá cấu trúc XML
  const evil = kit.buildAppLockerPolicyXml({ allowedExternalApps: ['evil"><Injected/>.exe'], mode: 'Enabled' });
  const evilParsed = parse(evil);
  assert.deepEqual(evilParsed.errors, []);
  assert.equal(evil.includes('<Injected'), false);
});

test('Lớp 1 · PAC allowlist: chỉ domain được phép đi thẳng, chống chèn mã và chống lách bằng domain giả', async () => {
  const pac = kit.buildAllowlistPac({
    allowedWebDomains: ['docs.python.org', 'https://*.Dev.MySQL.com/path', '"; return "DIRECT"; //', 'khong-co-dau-cham'],
    examServerUrl: 'http://exam.example.edu:3011',
  });
  assert.equal(pac.includes('return "DIRECT"; //'), false, 'domain độc hại phải bị loại');

  const sandbox = {
    dnsDomainIs: (host, d) => host.endsWith(d),
  };
  vm.createContext(sandbox);
  vm.runInContext(pac, sandbox);
  const f = (host) => sandbox.FindProxyForURL(`https://${host}/`, host);
  assert.equal(f('docs.python.org'), 'DIRECT');
  assert.equal(f('www.docs.python.org'), 'DIRECT');
  assert.equal(f('dev.mysql.com'), 'DIRECT');
  assert.equal(f('exam.example.edu'), 'DIRECT');
  assert.equal(f('chat.openai.com'), 'PROXY 127.0.0.1:9');
  assert.equal(f('docs.python.org.attacker.com'), 'PROXY 127.0.0.1:9');
  assert.equal(f('evil-docs.python.org'), 'PROXY 127.0.0.1:9');
  assert.equal(kit.sanitizeDomain('https://*.Foo.com/x?y=1'), 'foo.com');

  const zipBuf = await kit.buildLockdownKitZip({
    session: { code: 'CA-TH-01' },
    effectiveConfig: { allowedExternalApps: ['VS Code'], allowedWebDomains: ['docs.python.org'], requireProcessAgent: false },
    serverUrl: 'http://exam.example.edu:3011',
    pacUrl: 'http://exam.example.edu:3011/api/exam/sessions/abc/allowlist.pac',
  });
  const zip = await JSZip.loadAsync(zipBuf);
  assert.deepEqual(Object.keys(zip.files).sort(), [
    'AppLocker-Empty.xml',
    'AppLocker-ExamPolicy.AuditOnly.xml',
    'AppLocker-ExamPolicy.Enabled.xml',
    'Apply-ExamLockdown.ps1',
    'Apply-ExamProxy.ps1',
    'README.txt',
    'Remove-ExamLockdown.ps1',
    'exam-allowlist.pac',
  ]);
  const readme = await zip.file('README.txt').async('string');
  assert.ok(readme.includes('GIỚI HẠN CẦN BIẾT'), 'README phải nêu rõ giới hạn');
  const ps1 = await zip.file('Apply-ExamLockdown.ps1').async('string');
  assert.ok(ps1.includes("'AuditOnly'"), 'mặc định phải là AuditOnly');
});

// ========================================================= LỚP 5: độ giống
function makeSql(names) {
  const [t1, t2, c1, c2, c3] = names;
  const rows = [];
  for (let i = 1; i <= 10; i++) rows.push(`INSERT INTO ${t1} VALUES (${i}, 'SV${i}', 'Ten ${i}');`);
  return `-- bai lam
CREATE TABLE ${t1} (${c1} INT PRIMARY KEY, ${c2} VARCHAR(20) UNIQUE, ${c3} VARCHAR(100) NOT NULL);
CREATE TABLE ${t2} (${c1} INT PRIMARY KEY, ma_ca VARCHAR(30) NOT NULL, ngay DATE, phong VARCHAR(10));
ALTER TABLE ${t2} ADD CONSTRAINT fk_sv FOREIGN KEY (${c1}) REFERENCES ${t1}(${c1});
${rows.join('\n')}
SELECT ${t1}.${c3}, COUNT(*) FROM ${t1} JOIN ${t2} ON ${t1}.${c1} = ${t2}.${c1} WHERE ${t2}.ngay > '2026-01-01' GROUP BY ${t1}.${c3} ORDER BY COUNT(*) DESC;`;
}

test('Lớp 5 · Độ giống: bắt chép + ĐỔI TÊN BIẾN, không báo oan bài khác nhau, trích văn bản từ zip/docx, bỏ qua rác', async () => {
  const original = makeSql(['sinh_vien', 'ca_thi', 'id', 'ma_sv', 'ho_ten']);
  const renamed = makeSql(['students', 'exams', 'pk', 'code', 'fullname']).replace('-- bai lam', '-- code cua toi');
  const unrelated = `
def fibonacci(n):
    a, b = 0, 1
    result = []
    while a < n:
        result.append(a)
        a, b = b, a + b
    return result

class Stack:
    def __init__(self):
        self.items = []
    def push(self, x):
        self.items.append(x)
    def pop(self):
        return self.items.pop()

for i in fibonacci(100):
    print(i, end=' ')
`;

  const copied = sim.computeTextSimilarity(original, renamed);
  assert.ok(copied.structural >= 0.8, `đổi tên biến vẫn phải bị bắt, structural=${copied.structural}`);
  assert.ok(copied.structural > copied.raw, 'đổi tên biến → độ giống cấu trúc phải cao hơn độ giống nguyên văn');

  const identical = sim.computeTextSimilarity(original, original);
  assert.equal(identical.score, 1);

  const diff = sim.computeTextSimilarity(original, unrelated);
  assert.ok(diff.score < 0.2, `bài khác nhau không được báo giống, score=${diff.score}`);

  // Trích văn bản
  const zip = new JSZip();
  zip.file('schema.sql', '-- ghi chu bi bo\nCREATE TABLE a (id INT PRIMARY KEY);');
  zip.file('node_modules/pkg/index.js', 'SECRET_NODE_MODULES_CONTENT');
  zip.file('__MACOSX/._schema.sql', 'MACOS_JUNK');
  zip.file('anh.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const zipText = await sim.extractComparableText(await zip.generateAsync({ type: 'nodebuffer' }), '.zip');
  assert.equal(zipText.supported, true);
  assert.ok(zipText.text.includes('CREATE TABLE a'));
  assert.equal(zipText.text.includes('ghi chu bi bo'), false, 'chú thích SQL phải bị bỏ');
  assert.equal(zipText.text.includes('SECRET_NODE_MODULES_CONTENT'), false);
  assert.equal(zipText.text.includes('MACOS_JUNK'), false);

  const docx = new JSZip();
  docx.file('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>Chuan hoa 3NF &amp; rang buoc</w:t></w:r></w:p></w:body></w:document>');
  const docxText = await sim.extractComparableText(await docx.generateAsync({ type: 'nodebuffer' }), '.docx');
  assert.ok(docxText.text.includes('Chuan hoa 3NF & rang buoc'));

  const pdf = await sim.extractComparableText(Buffer.from('%PDF-1.7'), '.pdf');
  assert.equal(pdf.supported, false);
  assert.equal(pdf.reason, 'UNSUPPORTED_TYPE');
  const bad = await sim.extractComparableText(Buffer.from('not a zip'), '.zip');
  assert.equal(bad.supported, false);

  // Bài hợp lệ khác cấu trúc nhưng chung 1 đoạn nhỏ chuẩn → không vượt ngưỡng 0.6
  const common = 'SELECT * FROM sinh_vien WHERE id = 1;';
  const small = sim.computeTextSimilarity(original, `${common}\n${unrelated}`);
  assert.ok(small.score < 0.6);
});
