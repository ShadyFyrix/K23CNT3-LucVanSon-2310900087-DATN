const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  validateUploadedFileMagicSync,
  inspectUploadedSubmissionFile,
} = require('../utils/submissionFile.helper');
const { escapeRegex, normalizePagination } = require('../configs/envValidator');
const auditLogService = require('../services/auditLog.service');
const pdfOptimizer = require('../services/pdfOptimizer.service');

const ROOT = path.resolve(__dirname, '..', '..');

test('BUG-R17-01 & UX-GAP-R17-01 & BUG-R17-04: UI inspector button guard, Admin /users nav, and Arena knocked-out/answered 50_50 guard', () => {
  const timelineSrc = fs.readFileSync(
    path.join(ROOT, 'src', 'pages', 'exam', 'ExamTimelinePage.tsx'),
    'utf8'
  );
  // BUG-R17-01: "Bổ sung phân công giám thị" button must be hidden for inspector / thanh_tra
  assert.match(
    timelineSrc,
    /!\(\(hasRole\('inspector'\)\s*\|\|\s*hasRole\('thanh_tra'\)\)[\s\S]{0,420}Bổ sung phân công giám thị/,
    'BUG-R17-01: Bổ sung phân công giám thị button must be guarded against inspector/thanh_tra'
  );

  // UX-GAP-R17-01: /users must appear in defaultNavGroups (so Admin sees it in Sidebar and Ctrl+K)
  const layoutSrc = fs.readFileSync(
    path.join(ROOT, 'src', 'components', 'Layout.tsx'),
    'utf8'
  );
  assert.match(
    layoutSrc,
    /name:\s*'Quản lý người dùng',\s*path:\s*'\/users'/,
    'UX-GAP-R17-01: defaultNavGroups must include /users for Admin'
  );

  // BUG-R17-04: arena:use_powerup must block knocked-out and already-answered participants
  const arenaSrc = fs.readFileSync(
    path.join(ROOT, 'server', 'services', 'quizArenaSocket.service.js'),
    'utf8'
  );
  assert.match(
    arenaSrc,
    /if\s*\(!p\s*\|\|\s*p\.isKnockedOut\s*\|\|\s*p\.answeredCurrent\s*\|\|\s*p\.usedPowerUps\.includes\(powerUpType\)\)\s*return;/,
    'BUG-R17-04: arena:use_powerup must reject knocked-out and already-answered players'
  );
});

test('BUG-R17-02 & BUG-R17-03: Full-file HTML/SVG scan (>16KB padding) and student submission file OLE2/HTML/SVG validation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-r17-magic-'));
  try {
    // 1. 20KB padded <svg> in .txt must be blocked by validateUploadedFileMagicSync
    const paddedTxtPath = path.join(tmpDir, 'padded_20kb.txt');
    fs.writeFileSync(paddedTxtPath, 'A'.repeat(20 * 1024) + '\n<svg onload="alert(1)"></svg>');
    const resPaddedTxt = validateUploadedFileMagicSync(paddedTxtPath, 'padded_20kb.txt');
    assert.equal(resPaddedTxt.valid, false);
    assert.equal(resPaddedTxt.code, 'INVALID_FILE_SIGNATURE');

    // 2. 20KB padded <svg> after ID3 header in .mp3 must be blocked
    const paddedMp3Path = path.join(tmpDir, 'padded_20kb.mp3');
    fs.writeFileSync(
      paddedMp3Path,
      Buffer.concat([
        Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00', 'binary'),
        Buffer.alloc(20 * 1024, 0x20),
        Buffer.from('<svg onload="alert(1)"></svg>', 'utf8'),
      ])
    );
    const resPaddedMp3 = validateUploadedFileMagicSync(paddedMp3Path, 'padded_20kb.mp3');
    assert.equal(resPaddedMp3.valid, false);
    assert.equal(resPaddedMp3.code, 'INVALID_FILE_SIGNATURE');

    // 3. Legitimate math .txt (x < 5, y > 2) must still pass
    const mathTxtPath = path.join(tmpDir, 'math.txt');
    fs.writeFileSync(mathTxtPath, 'Cho x < 5 va y > 2, suy ra a < b < c.\n');
    const resMath = validateUploadedFileMagicSync(mathTxtPath, 'math.txt');
    assert.equal(resMath.valid, true);

    // 4. BUG-R17-03: Student inspectUploadedSubmissionFile must reject <svg> .txt (both direct & 20KB padded)
    const directSvgTxt = path.join(tmpDir, 'student_svg.txt');
    fs.writeFileSync(directSvgTxt, '<svg onload="alert(1)"></svg>');
    const studentSvgDirect = await inspectUploadedSubmissionFile(directSvgTxt, '.txt');
    assert.equal(studentSvgDirect.ok, false);
    assert.equal(studentSvgDirect.code, 'INVALID_FILE_SIGNATURE');

    const studentSvgPadded = await inspectUploadedSubmissionFile(paddedTxtPath, '.txt');
    assert.equal(studentSvgPadded.ok, false);
    assert.equal(studentSvgPadded.code, 'INVALID_FILE_SIGNATURE');

    // 5. BUG-R17-03: Student inspectUploadedSubmissionFile must reject plain-text fake .doc
    const fakeDocPath = path.join(tmpDir, 'fake.doc');
    fs.writeFileSync(fakeDocPath, 'This is plain text pretending to be a Word document.');
    const studentFakeDoc = await inspectUploadedSubmissionFile(fakeDocPath, '.doc');
    assert.equal(studentFakeDoc.ok, false);
    assert.equal(studentFakeDoc.code, 'INVALID_FILE_SIGNATURE');

    // 6. Valid OLE2 .doc must pass student inspection
    const validOleDoc = path.join(tmpDir, 'valid.doc');
    fs.writeFileSync(validOleDoc, Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]));
    const studentValidDoc = await inspectUploadedSubmissionFile(validOleDoc, '.doc');
    assert.equal(studentValidDoc.ok, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('BUG-R17-05, BUG-R17-06, BUG-R17-07: Null-byte regex stripping, pagination bounds, ObjectId guards, and invalid AuditLog dates', async () => {
  // BUG-R17-05: escapeRegex strips embedded null bytes \0
  assert.equal(escapeRegex('\u0000'), '');
  assert.equal(escapeRegex('abc\u0000def.*'), 'abcdef\\.\\*');

  // BUG-R17-06: normalizePagination clamps page >= 1 and 1 <= limit <= maxLimit
  assert.deepEqual(normalizePagination(0, 20), { page: 1, limit: 20, skip: 0 });
  assert.deepEqual(normalizePagination(-5, 20), { page: 1, limit: 20, skip: 0 });
  assert.deepEqual(normalizePagination('NaN', '0'), { page: 1, limit: 20, skip: 0 });
  assert.deepEqual(normalizePagination(2, -1), { page: 2, limit: 20, skip: 20 });
  assert.deepEqual(normalizePagination(1, 999999, { defaultLimit: 20, maxLimit: 200 }), {
    page: 1,
    limit: 200,
    skip: 0,
  });

  // BUG-R17-07: AuditLog invalid startDate / endDate throws HTTP 400 error instead of 500
  await assert.rejects(
    () => auditLogService.getLogs({ startDate: 'not-a-date' }),
    (err) => err && err.status === 400 && err.code === 'INVALID_START_DATE'
  );
  await assert.rejects(
    () => auditLogService.getLogs({ endDate: 'not-a-date' }),
    (err) => err && err.status === 400 && err.code === 'INVALID_END_DATE'
  );

  // BUG-R17-07: ObjectId.isValid checks in examPaper, examSession, examReport controllers
  const paperCtrl = fs.readFileSync(
    path.join(ROOT, 'server', 'controllers', 'examPaper.controller.js'),
    'utf8'
  );
  assert.match(paperCtrl, /INVALID_SUBJECT_ID/);
  assert.match(paperCtrl, /INVALID_PAPER_ID/);

  const sessionCtrl = fs.readFileSync(
    path.join(ROOT, 'server', 'controllers', 'examSession.controller.js'),
    'utf8'
  );
  assert.match(sessionCtrl, /INVALID_SESSION_ID/);

  const reportCtrl = fs.readFileSync(
    path.join(ROOT, 'server', 'controllers', 'examReport.controller.js'),
    'utf8'
  );
  assert.match(reportCtrl, /INVALID_VERSION_ID/);
  assert.match(reportCtrl, /INVALID_REPORT_ID/);
});

test('BUG-R17-08: Corrupt PDF, 0-byte PDF, and corrupt PNG throw 400/422 optimizer errors instead of 500', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-r17-ai-'));
  try {
    const emptyPdf = path.join(tmpDir, 'empty.pdf');
    fs.writeFileSync(emptyPdf, Buffer.alloc(0));
    await assert.rejects(
      () => pdfOptimizer.analyzePdfPagesLocally(emptyPdf),
      (err) => err && err.statusCode === 400 && err.code === 'EMPTY_PDF_FILE'
    );

    const corruptPdf = path.join(tmpDir, 'corrupt.pdf');
    fs.writeFileSync(corruptPdf, Buffer.from('%PDF-1.4\nNOT_A_VALID_PDF_STRUCTURE', 'utf8'));
    await assert.rejects(
      () => pdfOptimizer.analyzePdfPagesLocally(corruptPdf),
      (err) => err && err.statusCode === 422 && err.code === 'INVALID_PDF_FILE'
    );

    const corruptPng = path.join(tmpDir, 'corrupt.png');
    fs.writeFileSync(corruptPng, Buffer.from('not-a-real-png-image-bytes', 'utf8'));
    await assert.rejects(
      () => pdfOptimizer.optimizeImageBuffer(corruptPng),
      (err) => err && err.statusCode === 422 && err.code === 'INVALID_IMAGE_FILE'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
