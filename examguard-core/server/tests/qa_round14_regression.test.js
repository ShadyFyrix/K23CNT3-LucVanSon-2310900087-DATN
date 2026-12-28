'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const codeRunnerService = require('../services/codeRunner.service');
const { evaluateArenaFillInBlank, sanitizeArenaQuestion } = require('../services/quizArenaSocket.service');
const { sanitizeProctorSettingsPayload } = require('../utils/proctorConfig.helper');
const { validateUploadedFileMagicSync } = require('../utils/submissionFile.helper');
const roomService = require('../services/room.service');
const ExamRoom = require('../models/examRoom.model');
const User = require('../models/user.model');
const TokenBlacklist = require('../models/tokenBlacklist.model');
const authMiddleware = require('../middlewares/authMiddleware');
const jwtConfig = require('../configs/jwt');

const CORE_ROOT = path.resolve(__dirname, '..', '..');

function makeRes() {
  const out = { statusCode: 200, body: null };
  out.status = (code) => {
    out.statusCode = code;
    return out;
  };
  out.json = (payload) => {
    out.body = payload;
    return out;
  };
  return out;
}

// =========================================================================
// 1. BUG-R14-06 & BUG-R14-07: QuizArena FILL_IN_BLANK & PIN guest access
// =========================================================================
test('BUG-R14-06 & BUG-R14-07: QuizArena evaluates FILL_IN_BLANK, exposes blankTemplate safely, and allows PIN guest routes', () => {
  const q = {
    stt: 1,
    type: 'FILL_IN_BLANK',
    content: 'Thủ đô của Việt Nam là ___',
    blankTemplate: 'Thủ đô của Việt Nam là [___]',
    blankAnswers: ['Hà Nội|Ha Noi'],
    score: 1,
  };

  const sanitizedActive = sanitizeArenaQuestion(q, false);
  assert.equal(sanitizedActive.type, 'FILL_IN_BLANK');
  assert.equal(sanitizedActive.blankCount, 1);
  assert.equal(sanitizedActive.blankAnswers, undefined);

  const sanitizedRevealed = sanitizeArenaQuestion(q, true);
  assert.deepEqual(sanitizedRevealed.blankAnswers, ['Hà Nội|Ha Noi']);

  assert.equal(evaluateArenaFillInBlank(q, { textAnswer: '  hà   nội ' }), true);
  assert.equal(evaluateArenaFillInBlank(q, { textAnswer: 'Ha Noi' }), true);
  assert.equal(evaluateArenaFillInBlank(q, { textAnswer: 'Đà Nẵng' }), false);

  const routeSrc = fs.readFileSync(path.join(CORE_ROOT, 'server/routes/quizArena.route.js'), 'utf8');
  assert.doesNotMatch(routeSrc, /router\.use\(authMiddleware\)/);
  assert.match(routeSrc, /router\.get\('\/resolve-pin\/:pin',\s*quizArenaController\.resolveArenaByPin\)/);

  const appSrc = fs.readFileSync(path.join(CORE_ROOT, 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /path="\/quiz-arena\/play"\s+element=\{<QuizArenaPlayer \/>\}/);
  assert.match(appSrc, /path="\/quiz-arena\/play\/:sessionId"\s+element=\{<QuizArenaPlayer \/>\}/);

  const playerSrc = fs.readFileSync(path.join(CORE_ROOT, 'src/pages/exam/QuizArenaPlayer.tsx'), 'utf8');
  assert.match(playerSrc, /id="arena-fill-input"/);
  assert.match(playerSrc, /handleSubmitFillAnswer/);
});

// =========================================================================
// 2. BUG-R14-01 & UX-GAP-R14-02: ProtectedRoute custom role papers access &
//    TeacherPortalPage avoids 404 /teachers/me for Admin
// =========================================================================
test('BUG-R14-01 & UX-GAP-R14-02: /exam-papers allows custom role via requiredPermission and TeacherPortalPage skips /teachers/me for pure Admin', () => {
  const appSrc = fs.readFileSync(path.join(CORE_ROOT, 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /path="\/exam-papers"[\s\S]{0,200}requiredPermission=\{\['papers\.view',\s*'papers\.manage'\]\}[\s\S]{0,60}matchMode="any"/);

  const protectedSrc = fs.readFileSync(path.join(CORE_ROOT, 'src/components/ProtectedRoute.tsx'), 'utf8');
  assert.match(protectedSrc, /matchMode\s*=\s*'all'/);

  const teacherPortalSrc = fs.readFileSync(path.join(CORE_ROOT, 'src/pages/teacher/TeacherPortalPage.tsx'), 'utf8');
  assert.match(teacherPortalSrc, /shouldFetchTeacherProfile/);
});

// =========================================================================
// 3. BUG-R14-02, BUG-R14-03 & BUG-R14-04: Code runner C/C++ preprocessor
//    hardening, Python _imp block, JS require.cache/prepareStackTrace & hint
// =========================================================================
test('BUG-R14-02, BUG-R14-03 & BUG-R14-04: hardens C/C++ preprocessor, Python _imp, JS path leak, and shows TakeExam JS stdin hint', async () => {
  // BUG-R14-03: C/C++ preprocessor bypass variants must all be rejected
  const unsafeCppSamples = [
    '/*c*/ #include </etc/passwd>\nint main(){return 0;}',
    '#include /*c*/ "/etc/passwd"\nint main(){return 0;}',
    '#\\\ninclude </etc/passwd>\nint main(){return 0;}',
    '#import "/etc/passwd"\nint main(){return 0;}',
    '#include_next <stdio.h>\nint main(){return 0;}',
    '#define S "/etc/passwd"\n#include S\nint main(){return 0;}',
    '%:include </etc/passwd>\nint main(){return 0;}',
  ];
  for (const sample of unsafeCppSamples) {
    assert.equal(codeRunnerService.validateSafeCppOrCSource(sample).safe, false, `Should block: ${sample}`);
  }
  assert.equal(
    codeRunnerService.validateSafeCppOrCSource('#include <iostream>\n#include <bits/stdc++.h>\nint main(){return 0;}').safe,
    true
  );

  // BUG-R14-04a: Python blocks import _imp
  const pyImpProbe = await codeRunnerService.runCodeTests({
    language: 'python',
    code: 'import _imp\nprint(_imp)',
    testCases: [{ input: '', expectedOutput: 'ok' }],
  });
  if (!pyImpProbe.compilerUnavailable) {
    assert.equal(pyImpProbe.allPassed, false);
    assert.match(String(pyImpProbe.results[0].error || ''), /PermissionError|Sandbox blocked/i);
  }

  // BUG-R14-04b: JS require.cache & Error.prepareStackTrace do not leak host temp paths in stdout
  const jsCacheProbe = await codeRunnerService.runCodeTests({
    language: 'javascript',
    code: 'console.log(JSON.stringify(Object.keys(require.cache)));',
    testCases: [{ input: '', expectedOutput: '[]' }],
  });
  assert.equal(jsCacheProbe.allPassed, true);
  assert.doesNotMatch(String(jsCacheProbe.results[0].actual || ''), /eg-js-/i);

  const jsStackProbe = await codeRunnerService.runCodeTests({
    language: 'javascript',
    code: 'try { Error.prepareStackTrace = (_, s) => s.map(c => c.getFileName()).join(","); } catch {} console.log(String(new Error("x").stack || ""));',
    testCases: [{ input: '', expectedOutput: 'none' }],
  });
  assert.doesNotMatch(String(jsStackProbe.results[0].actual || ''), /eg-js-/i);

  // BUG-R14-02: TakeExam.tsx shows JS stdin hint
  const takeExamSrc = fs.readFileSync(path.join(CORE_ROOT, 'src/pages/exam/TakeExam.tsx'), 'utf8');
  assert.match(takeExamSrc, /Hướng dẫn đọc stdin \(JavaScript Sandbox\)/);
});

// =========================================================================
// 4. BUG-R14-08 & BUG-R14-09: Settings 5 fields persisted & staff uploads
//    enforce magic bytes against PE MZ & HTML/SVG disguised as PNG
// =========================================================================
test('BUG-R14-08 & BUG-R14-09: sanitizeProctorSettingsPayload preserves 5 UI fields and magic-bytes rejects PE/SVG disguised as .png', () => {
  const sanitized = sanitizeProctorSettingsPayload({
    fullscreenGraceSeconds: 12,
    enableEarphoneDetection: false,
    exemptEarphoneForAudioExam: false,
    consecutiveEarphoneLimit: 4,
    defaultCameraMirror: true,
  });
  assert.equal(sanitized.fullscreenGraceSeconds, 12);
  assert.equal(sanitized.enableEarphoneDetection, false);
  assert.equal(sanitized.exemptEarphoneForAudioExam, false);
  assert.equal(sanitized.consecutiveEarphoneLimit, 4);
  assert.equal(sanitized.defaultCameraMirror, true);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-magic-r14-'));
  try {
    const peAsPng = path.join(tmpDir, 'evil.png');
    fs.writeFileSync(peAsPng, Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]));
    const peRes = validateUploadedFileMagicSync(peAsPng, 'evil.png');
    assert.equal(peRes.valid, false);
    assert.equal(peRes.code, 'EXECUTABLE_SIGNATURE_BLOCKED');

    const svgAsPng = path.join(tmpDir, 'xss.png');
    fs.writeFileSync(svgAsPng, '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>', 'utf8');
    const svgRes = validateUploadedFileMagicSync(svgAsPng, 'xss.png');
    assert.equal(svgRes.valid, false);

    const realPng = path.join(tmpDir, 'ok.png');
    fs.writeFileSync(realPng, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]));
    const okRes = validateUploadedFileMagicSync(realPng, 'ok.png');
    assert.equal(okRes.valid, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// =========================================================================
// 5. BUG-R14-05b, UX-GAP-R14-01 & UX-GAP-R14-03: sub-second JWT iatMs,
//    duplicate room 409, and Miskey alert cleared after ADD_VALID_ANSWER
// =========================================================================
test('BUG-R14-05b, UX-GAP-R14-01 & UX-GAP-R14-03: sub-second JWT iatMs passes after force-logout, duplicate room returns 409, Miskey checks officialSet', async () => {
  // BUG-R14-05b: token signed 200ms after invalidatedBefore (same second) passes authMiddleware
  const origUserFindById = User.findById;
  const origBlacklistFindOne = TokenBlacklist.findOne;
  const uid = new mongoose.Types.ObjectId();
  const baseSec = Math.floor(Date.now() / 1000) * 1000;
  const invalidatedAt = new Date(baseSec + 200);
  const reloginToken = jwt.sign(
    { id: String(uid), email: 'u@test.edu.vn', role: 'student', iatMs: baseSec + 500 },
    jwtConfig.secret,
    { expiresIn: '10m', algorithm: 'HS256' }
  );

  try {
    User.findById = () => ({
      populate: () => ({
        populate: async () => ({ _id: uid, status: 'active', role: { name: 'student' } }),
      }),
    });
    TokenBlacklist.findOne = (query) => ({
      lean: async () => {
        const gtDate = query?.invalidatedBefore?.$gt;
        return gtDate && invalidatedAt > gtDate ? { _id: 'revoked' } : null;
      },
    });

    let nextCalled = false;
    const res = makeRes();
    await authMiddleware(
      { headers: { authorization: `Bearer ${reloginToken}` }, query: {}, originalUrl: '/api/auth/me' },
      res,
      () => {
        nextCalled = true;
      }
    );
    assert.equal(nextCalled, true, 'Fresh token with iatMs > invalidatedBefore in same second must pass');
  } finally {
    User.findById = origUserFindById;
    TokenBlacklist.findOne = origBlacklistFindOne;
  }

  // UX-GAP-R14-01: duplicate room code throws 409 DUPLICATE_ROOM_CODE
  const origExamRoomFindOne = ExamRoom.findOne;
  try {
    ExamRoom.findOne = async () => ({ _id: new mongoose.Types.ObjectId(), code: 'P999' });
    await assert.rejects(
      () => roomService.createRoom({ code: 'P999', name: 'Phòng 999' }),
      (err) => err && err.status === 409 && err.code === 'DUPLICATE_ROOM_CODE'
    );
  } finally {
    ExamRoom.findOne = origExamRoomFindOne;
  }

  // UX-GAP-R14-03: grading.service.js checks officialSet membership before emitting Miskey alert
  const gradingSrc = fs.readFileSync(path.join(CORE_ROOT, 'server/services/grading.service.js'), 'utf8');
  assert.match(gradingSrc, /officialSet\.has\(String\(mostChosenKey/);
});
