const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  getOrCreateSignerTestCert,
  repairUtf8Mojibake,
} = require('../services/testCert.service');

const CORE_ROOT = path.resolve(__dirname, '..', '..');

function readSource(relPath) {
  return fs.readFileSync(path.join(CORE_ROOT, relPath), 'utf8');
}

// ── WCAG 2.1 Contrast Ratio Helpers ──────────────────────────────────
function hexToRgb(hex) {
  const clean = hex.replace('#', '').trim();
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function blendOver(fgRgb, alpha, bgRgb) {
  return fgRgb.map((c, i) => Math.round(c * alpha + bgRgb[i] * (1 - alpha)));
}

function relLuminance([r, g, b]) {
  const chan = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
}

function contrastRatio(rgb1, rgb2) {
  const l1 = relLuminance(rgb1);
  const l2 = relLuminance(rgb2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

// ── BUG-R4-09: X.509 UTF-8 Subject Round-Trip & Mojibake Repair ──────
test('BUG-R4-09: getOrCreateSignerTestCert preserves Vietnamese UTF-8 CN on create AND reload from PEM', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-r4-cert-'));
  try {
    const vnName = 'Quản trị viên Khảo thí';
    const vnUnit = 'Phòng Khảo thí & Đảm bảo chất lượng';

    const first = getOrCreateSignerTestCert(
      {
        signerKey: 'qa_r4_utf8_signer',
        commonName: vnName,
        orgUnit: vnUnit,
        email: 'admin@examguard.edu.vn',
      },
      tmpDir
    );

    // Reload from PEM on disk (exact scenario that caused node-forge Latin-1 mojibake)
    const reloaded = getOrCreateSignerTestCert(
      {
        signerKey: 'qa_r4_utf8_signer',
        commonName: vnName,
        orgUnit: vnUnit,
        email: 'admin@examguard.edu.vn',
      },
      tmpDir
    );

    for (const bundle of [first, reloaded]) {
      assert.ok(bundle.subject.includes(vnName), `Expected subject to contain "${vnName}", got: ${bundle.subject}`);
      assert.ok(bundle.subject.includes(vnUnit), `Expected subject to contain "${vnUnit}", got: ${bundle.subject}`);
      assert.ok(!bundle.subject.includes('Quáº£n'), `Subject still mojibake: ${bundle.subject}`);
      assert.ok(!bundle.subject.includes('\uFFFD'), `Subject contains replacement char: ${bundle.subject}`);
      const x509 = new crypto.X509Certificate(bundle.certPem);
      assert.ok(x509.subject.includes(vnName), `OpenSSL X509Certificate subject mismatch: ${x509.subject}`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('BUG-R4-09: repairUtf8Mojibake repairs both Latin-1 and CP1252 mojibake without touching valid Vietnamese', () => {
  const mojibakeCp1252 = 'CN=Quáº£n trá»‹ viÃªn Kháº£o thÃ­, OU=Can bo coi thi';
  assert.equal(
    repairUtf8Mojibake(mojibakeCp1252),
    'CN=Quản trị viên Khảo thí, OU=Can bo coi thi'
  );

  const validVn = 'CN=Quản trị viên Khảo thí, OU=Phòng Khảo thí';
  assert.equal(repairUtf8Mojibake(validVn), validVn);

  const ascii = 'CN=ExamGuard Test Root CA, C=VN';
  assert.equal(repairUtf8Mojibake(ascii), ascii);
});

// ── BUG-R4-04: WCAG 2.1 AA Contrast Math Verification (>= 4.5:1) ─────
test('BUG-R4-04: Dark Mode accent text, dark mode buttons, Settings preview badges, and Light Mode state cells all pass WCAG AA >= 4.5:1', () => {
  const themeCtxSrc = readSource('src/context/ThemeContext.tsx');
  const themeCssSrc = readSource('src/styles/theme.css');
  const settingsSrc = readSource('src/pages/Settings.tsx');

  // Parse all 6 accent theme definitions from ThemeContext.tsx
  const accentRegex = /id:\s*'(claret|ntu|pine|cobalt|ochre|slate)'[\s\S]*?primary:\s*'(#[0-9a-fA-F]{6})'[\s\S]*?darkPrimary:\s*'(#[0-9a-fA-F]{6})'[\s\S]*?royal:\s*'(#[0-9a-fA-F]{6})'/g;
  const parsedThemes = [];
  let m;
  while ((m = accentRegex.exec(themeCtxSrc)) !== null) {
    parsedThemes.push({ id: m[1], primary: m[2], darkPrimary: m[3], royal: m[4] });
  }
  assert.equal(parsedThemes.length, 6, 'Expected 6 accent themes in ThemeContext.tsx');

  const darkBgPage = hexToRgb('#111316');
  const darkBgCard = hexToRgb('#181c22');
  const white = hexToRgb('#ffffff');

  for (const t of parsedThemes) {
    const darkFg = hexToRgb(t.darkPrimary);
    const tintedDarkBg = blendOver(darkFg, 0.1, darkBgCard);

    const rPage = contrastRatio(darkFg, darkBgPage);
    const rCard = contrastRatio(darkFg, darkBgCard);
    const rTinted = contrastRatio(darkFg, tintedDarkBg);

    assert.ok(rPage >= 4.5, `Dark ${t.id} (${t.darkPrimary}) on #111316 = ${rPage.toFixed(2)}:1 < 4.5`);
    assert.ok(rCard >= 4.5, `Dark ${t.id} (${t.darkPrimary}) on #181c22 = ${rCard.toFixed(2)}:1 < 4.5`);
    assert.ok(rTinted >= 4.5, `Dark ${t.id} (${t.darkPrimary}) on 10% tinted card = ${rTinted.toFixed(2)}:1 < 4.5`);

    // Settings "Mẫu hiển thị" solid badge (white text on royal/primary)
    const badgeBg = hexToRgb(t.id === 'ochre' ? t.royal : t.primary);
    const rBadge = contrastRatio(white, badgeBg);
    assert.ok(rBadge >= 4.5, `Settings preview badge ${t.id} = ${rBadge.toFixed(2)}:1 < 4.5`);
  }

  // Dark Mode solid buttons use DARK_ROYAL_MAP with #ffffff text
  const darkRoyalRegex = /(claret|ntu|pine|cobalt|ochre|slate):\s*'(#[0-9a-fA-F]{6})'/g;
  const darkRoyalSection = themeCtxSrc.slice(themeCtxSrc.indexOf('DARK_ROYAL_MAP'), themeCtxSrc.indexOf('DARK_ROYAL_MAP') + 300);
  let dm;
  let darkRoyalCount = 0;
  while ((dm = darkRoyalRegex.exec(darkRoyalSection)) !== null) {
    darkRoyalCount++;
    const ratio = contrastRatio(white, hexToRgb(dm[2]));
    assert.ok(ratio >= 4.5, `Dark button royal ${dm[1]} (${dm[2]}) vs #ffffff = ${ratio.toFixed(2)}:1 < 4.5`);
  }
  assert.equal(darkRoyalCount, 6, 'Expected 6 dark royal colors in DARK_ROYAL_MAP');

  // Verify Settings.tsx uses white text on solid badge instead of translucent primary text
  assert.match(settingsSrc, /color:\s*'#ffffff'/);
  assert.doesNotMatch(settingsSrc, /backgroundColor:\s*`\$\{item\.primary\}20`/);

  // Light Mode .eg-state-cell--safe / --warn / --danger on light paper / tinted bg
  const safeMatch = themeCssSrc.match(/\.eg-state-cell--safe\s*\{[^}]*color:\s*(#[0-9a-fA-F]{6})/);
  const warnMatch = themeCssSrc.match(/\.eg-state-cell--warn\s*\{[^}]*color:\s*(#[0-9a-fA-F]{6})/);
  const dangerMatch = themeCssSrc.match(/\.eg-state-cell--danger\s*\{[^}]*color:\s*(#[0-9a-fA-F]{6})/);
  assert.ok(safeMatch && warnMatch && dangerMatch, 'Expected state cell colors in styles/theme.css');

  const safeBg = hexToRgb('#e8f2ec');
  const warnBg = blendOver(hexToRgb('#b45309'), 0.1, hexToRgb('#f7f6f2'));
  const dangerBg = blendOver(hexToRgb('#b91c1c'), 0.1, hexToRgb('#f7f6f2'));

  assert.ok(contrastRatio(hexToRgb(safeMatch[1]), safeBg) >= 4.5, `Light safe cell contrast < 4.5 (${safeMatch[1]})`);
  assert.ok(contrastRatio(hexToRgb(warnMatch[1]), warnBg) >= 4.5, `Light warn cell contrast < 4.5 (${warnMatch[1]})`);
  assert.ok(contrastRatio(hexToRgb(dangerMatch[1]), dangerBg) >= 4.5, `Light danger cell contrast < 4.5 (${dangerMatch[1]})`);
});

// ── BUG-R4-01 & BUG-R4-05 & BUG-R4-08 (Audio): TakeExam.tsx ──────────
test('BUG-R4-01, BUG-R4-05, BUG-R4-08: TakeExam handles isWaitingForProctors, browser Back popstate guard, and audio aria-label', () => {
  const src = readSource('src/pages/exam/TakeExam.tsx');

  // BUG-R4-01: isWaitingForProctors handled before empty questions fallback
  assert.match(src, /if\s*\(\s*data\.isWaitingForProctors\s*\)/);
  const waitScreenIdx = src.indexOf('Đang chờ đủ Cán bộ coi thi kích hoạt phòng thi');
  const emptyFallbackIdx = src.indexOf('if (!examData.questions || examData.questions.length === 0)');
  assert.ok(waitScreenIdx > 0 && emptyFallbackIdx > waitScreenIdx, 'Waiting-for-proctors screen must render before empty-questions spinner');

  // BUG-R4-05: popstate guard opens showExitConfirmModal; never uses useBlocker (BrowserRouter)
  assert.match(src, /window\.addEventListener\(\s*['"]popstate['"]/);
  assert.match(src, /setShowExitConfirmModal\(true\)/);
  assert.doesNotMatch(src, /\buseBlocker\s*\(/);

  // BUG-R4-08 (Audio): play/pause button has aria-label
  assert.match(src, /aria-label=\{isPlayingThis\s*\?\s*'Tạm dừng đoạn âm thanh câu hỏi'\s*:\s*'Phát đoạn âm thanh câu hỏi'\}/);
});

// ── BUG-R4-02: Double-Submit Guards on 4 Admin Forms ─────────────────
test('BUG-R4-02: UserForm, CourseForm, TeacherForm, and StudentForm all enforce synchronous submittingRef + disabled isSubmitting', () => {
  const formFiles = [
    'src/components/forms/UserForm.tsx',
    'src/components/forms/CourseForm.tsx',
    'src/components/forms/TeacherForm.tsx',
    'src/components/forms/StudentForm.tsx',
  ];

  for (const file of formFiles) {
    const src = readSource(file);
    assert.match(src, /submittingRef\s*=\s*useRef\(false\)/, `${file} missing submittingRef`);
    assert.match(src, /\[isSubmitting,\s*setIsSubmitting\]\s*=\s*useState\(false\)/, `${file} missing isSubmitting state`);
    assert.match(src, /if\s*\(\s*submittingRef\.current\s*\|\|\s*isSubmitting/, `${file} missing synchronous double-submit guard`);
    assert.match(src, /type="submit"[\s\S]{0,160}disabled=\{[^}]*isSubmitting/, `${file} submit button not disabled while submitting`);
  }
});

// ── BUG-R4-03: Force-Logout Notice Order in AuthContext & Login ──────
test('BUG-R4-03: AuthContext stores examguard_auth_notice before clearSession without full-page reload race', () => {
  const authSrc = readSource('src/context/AuthContext.tsx');
  const loginSrc = readSource('src/pages/Login.tsx');

  const forceHandlerStart = authSrc.indexOf('Force logout handler');
  const refreshHandlerStart = authSrc.indexOf('Refresh failed handler');
  assert.ok(forceHandlerStart > 0 && refreshHandlerStart > forceHandlerStart);

  const forceBlock = authSrc.slice(forceHandlerStart, refreshHandlerStart);
  const setItemIdx = forceBlock.indexOf("sessionStorage.setItem('examguard_auth_notice'");
  const clearSessionIdx = forceBlock.indexOf('clearSession()');
  assert.ok(setItemIdx > 0 && clearSessionIdx > setItemIdx, 'examguard_auth_notice must be written BEFORE clearSession()');
  assert.doesNotMatch(forceBlock, /safeRedirect\(['"]\/login['"]\)/, 'Force logout must not call safeRedirect("/login") causing reload race');

  assert.match(loginSrc, /examguard:auth-notice/);
  assert.match(loginSrc, /setTimeout\(/);
});

// ── BUG-R4-06, BUG-R4-07, BUG-R4-08: Empty States, Labels, Modals & Headings ──
test('BUG-R4-06, BUG-R4-07, BUG-R4-08: Clear-filter buttons, Vietnamese room/settings labels, Modal Escape capture, and heading order', () => {
  // BUG-R4-06
  assert.match(readSource('src/pages/Courses.tsx'), /Xóa bộ lọc/);
  const newsfeedSrc = readSource('src/pages/Newsfeed.tsx');
  assert.match(newsfeedSrc, /Xóa bộ lọc/);
  assert.match(newsfeedSrc, /Không tìm thấy thông báo phù hợp với bộ lọc/);
  assert.match(readSource('src/pages/exam/components/ExamWaitingLobby.tsx'), /Xóa bộ lọc/);

  // BUG-R4-07
  const campusesSrc = readSource('src/pages/Campuses.tsx');
  assert.doesNotMatch(campusesSrc, /\{room\.type\s*\|\|\s*'LAB_PC'\}/);
  assert.doesNotMatch(campusesSrc, /\(LAB_PC\)/);
  assert.match(campusesSrc, /Phòng máy thực hành/);

  const timelineSrc = readSource('src/pages/exam/ResourceTimelineView.tsx');
  assert.doesNotMatch(timelineSrc, /\{room\.roomType\s*\|\|\s*'LAB_PC'\}/);
  assert.match(timelineSrc, /formatRoomTypeLabel/);

  const settingsSrc = readSource('src/pages/Settings.tsx');
  assert.doesNotMatch(settingsSrc, /Theme Engine/);
  assert.doesNotMatch(settingsSrc, /Dynamic v2\.5/);
  assert.match(settingsSrc, /Bộ giao diện/);

  // BUG-R4-08
  const modalSrc = readSource('src/components/Modal.tsx');
  assert.match(modalSrc, /window\.addEventListener\(\s*['"]keydown['"]\s*,\s*handleKeyDown\s*,\s*true\s*\)/);
  assert.doesNotMatch(modalSrc, /AnimatePresence/);

  assert.match(newsfeedSrc, /<Modal\b/);
  assert.match(readSource('src/components/exam/ReportSigningModal.tsx'), /<Modal\b/);

  // Heading hierarchy h1 -> h2 -> h3 on /users, /exam-sessions, /exam-papers
  for (const page of [
    'src/pages/Users.tsx',
    'src/pages/exam/ExamSessions.tsx',
    'src/pages/exam/ExamPapers.tsx',
  ]) {
    const src = readSource(page);
    const h2Idx = src.indexOf('<h2');
    const h3Idx = src.indexOf('<h3');
    assert.ok(h2Idx > 0, `${page} must contain an <h2> heading`);
    assert.ok(h3Idx === -1 || h2Idx < h3Idx, `${page} must render <h2> before <h3>`);
  }
});
