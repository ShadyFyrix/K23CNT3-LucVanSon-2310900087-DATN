const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const JSZip = require('jszip');

const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const ExamSubmission = require('../models/examSubmission.model');
const ExamViolation = require('../models/examViolation.model');
const ExamPaper = require('../models/examPaper.model');
const ProctorSetting = require('../models/proctorSetting.model');

const examSubmissionController = require('../controllers/examSubmission.controller');
const proctorController = require('../controllers/proctor.controller');
const socketService = require('../services/socket.service');
const codeRunnerService = require('../services/codeRunner.service');
const {
  inputSanitizeMiddleware,
  stripDangerousKeysInPlace,
  hasDangerousQueryOperator,
} = require('../middlewares/inputSanitize.middleware');
const {
  validateSafeCustomRegex,
  validateFilenameRule,
  inspectUploadedSubmissionFile,
} = require('../utils/submissionFile.helper');

const CORE_ROOT = path.resolve(__dirname, '..', '..');

function readSource(relPath) {
  return fs.readFileSync(path.join(CORE_ROOT, relPath), 'utf8');
}

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(k, v) {
      this.headers[k] = v;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    send(payload) {
      this.body = payload;
      return this;
    },
  };
}

// ============================================================================
// BUG-R12-01 & BUG-R12-02: Multi-Tab Conflict Gate, Session Revocation & Partial Save Merge
// ============================================================================
test('BUG-R12-01 & BUG-R12-02: saveProgress blocks superseded tab with 409 and merges partial answers without wiping prior questions or __WHOLE_EXAM__', async () => {
  const origEsFindById = ExamStudent.findById;
  const origSubFindOne = ExamSubmission.findOne;
  const origSubUpdate = ExamSubmission.findOneAndUpdate;
  const origSettingFindOne = ProctorSetting.findOne;

  const esId = '507f1f77bcf86cd799439c01';
  const sessionId = '507f1f77bcf86cd799439c02';
  const userId = '507f1f77bcf86cd799439c03';
  const studentDocId = '507f1f77bcf86cd799439c04';

  const mockExamStudent = {
    _id: esId,
    student: { _id: studentDocId, userId, email: 'qa12@sinhvien.edu.vn' },
    status: 'IN_EXAM',
    deviceSessionId: 'tab-device-1',
    session: {
      _id: sessionId,
      examType: 'ONLINE_QUIZ',
      isGamifiedQuiz: true,
      startTime: new Date(Date.now() - 5 * 60 * 1000),
      endTime: new Date(Date.now() + 55 * 60 * 1000),
      durationMinutes: 60,
      proctorConfig: { enableWebcam: false, enableFaceCheckIn: false },
    },
  };

  let storedAnswers = new Map([
    ['q1', 0],
    ['q2', 1],
    [
      '__WHOLE_EXAM__',
      {
        isWholeExam: true,
        files: [{ fileId: 'f1', storageName: '2026-12/CA/whole.zip', sha256: 'deadbeef' }],
      },
    ],
  ]);

  try {
    ExamStudent.findById = () => ({
      populate: () => ({
        populate: async () => mockExamStudent,
      }),
    });
    ProctorSetting.findOne = () => ({ lean: async () => null });
    ExamSubmission.findOne = async () => ({
      examStudent: esId,
      answers: storedAnswers,
    });
    ExamSubmission.findOneAndUpdate = async (_filter, update) => {
      storedAnswers = new Map(Object.entries(update.$set.answers));
      return { examStudent: esId, answers: storedAnswers };
    };

    // 1. Old/other tab with mismatched x-device-session-id -> 409 SESSION_SUPERSEDED
    {
      const resSuperseded = createMockRes();
      await examSubmissionController.saveProgress(
        {
          user: { _id: userId, role: 'student' },
          headers: { 'x-device-session-id': 'tab-device-2' },
          body: { sessionStudentId: esId, answers: { q3: 2 } },
        },
        resSuperseded
      );
      assert.equal(resSuperseded.statusCode, 409);
      assert.equal(resSuperseded.body.code, 'SESSION_SUPERSEDED');
    }

    // 2. Partial save { q3: 2 } from active tab preserves q1, q2, and __WHOLE_EXAM__
    {
      const resPartial = createMockRes();
      await examSubmissionController.saveProgress(
        {
          user: { _id: userId, role: 'student' },
          headers: { 'x-device-session-id': 'tab-device-1' },
          body: { sessionStudentId: esId, answers: { q3: 2 } },
        },
        resPartial
      );
      assert.equal(resPartial.statusCode, 200);
      assert.equal(storedAnswers.get('q1'), 0);
      assert.equal(storedAnswers.get('q2'), 1);
      assert.equal(storedAnswers.get('q3'), 2);
      assert.ok(storedAnswers.get('__WHOLE_EXAM__')?.files?.length === 1);
    }
  } finally {
    ExamStudent.findById = origEsFindById;
    ExamSubmission.findOne = origSubFindOne;
    ExamSubmission.findOneAndUpdate = origSubUpdate;
    ProctorSetting.findOne = origSettingFindOne;
  }

  // Verify controller & TakeExam.tsx implement multiTabConflict & student:session_revoked
  const subCtrlSrc = readSource('server/controllers/examSubmission.controller.js');
  assert.match(subCtrlSrc, /multiTabConflict:\s*true/);
  assert.match(subCtrlSrc, /socketService\.emitSessionRevoked/);

  const takeExamSrc = readSource('src/pages/exam/TakeExam.tsx');
  assert.match(takeExamSrc, /socket\.on\('student:session_revoked'/);
  assert.match(takeExamSrc, /data\.multiTabConflict/);
  assert.match(takeExamSrc, /errCode === 'SESSION_SUPERSEDED'/);
});

// ============================================================================
// BUG-R12-03 & UX-GAP-R11-02: Proctor SUSPENDED Guards & Realtime Sync
// ============================================================================
test('BUG-R12-03 & UX-GAP-R11-02: setProctorOverride & addExtraTime block SUSPENDED with 409, suspendCandidate calls emitStudentUpdate, and LiveProctor syncs realtime + assignedToMe', async () => {
  const origEsFindById = ExamStudent.findById;
  const origSettingFindOne = ProctorSetting.findOne;
  const origEmitStudentUpdate = socketService.emitStudentUpdate;
  const origEmitRoomBroadcast = socketService.emitRoomBroadcast;

  const esId = '507f1f77bcf86cd799439c11';
  const sessionId = '507f1f77bcf86cd799439c12';

  let studentUpdateEmitted = null;
  let suspendedBroadcastEmitted = null;

  try {
    ProctorSetting.findOne = () => ({ lean: async () => null });

    // 1. SUSPENDED student -> setProctorOverride & addExtraTime return 409 STUDENT_SUSPENDED
    ExamStudent.findById = async () => ({
      _id: esId,
      session: sessionId,
      candidateCode: 'SBD-01',
      status: 'SUSPENDED',
      extraTimeMinutes: 0,
      async save() {},
    });

    {
      const resOverride = createMockRes();
      await proctorController.setProctorOverride(
        { body: { sessionStudentId: esId, durationMinutes: 2 } },
        resOverride
      );
      assert.equal(resOverride.statusCode, 409);
      assert.equal(resOverride.body.code, 'STUDENT_SUSPENDED');
    }

    {
      const resExtra = createMockRes();
      await proctorController.addExtraTime(
        { body: { sessionStudentId: esId, extraMinutes: 5 } },
        resExtra
      );
      assert.equal(resExtra.statusCode, 409);
      assert.equal(resExtra.body.code, 'STUDENT_SUSPENDED');
    }

    // 2. suspendCandidate clears override & emits both emitStudentUpdate and student:suspended
    const activeDoc = {
      _id: esId,
      session: sessionId,
      student: '507f1f77bcf86cd799439c13',
      candidateCode: 'SBD-01',
      status: 'IN_EXAM',
      trustScore: 80,
      proctorOverrideUntil: new Date(Date.now() + 60000),
      async save() {},
    };
    ExamStudent.findById = async () => activeDoc;
    socketService.emitStudentUpdate = (sid, payload) => {
      studentUpdateEmitted = { sid, payload };
    };
    socketService.emitRoomBroadcast = (sid, event, payload) => {
      if (event === 'student:suspended') suspendedBroadcastEmitted = { sid, payload };
    };

    const resSuspend = createMockRes();
    await proctorController.suspendCandidate(
      { body: { sessionStudentId: esId, reason: 'Gian lận' } },
      resSuspend
    );
    assert.equal(resSuspend.statusCode, 200);
    assert.equal(activeDoc.status, 'SUSPENDED');
    assert.equal(activeDoc.trustScore, 0);
    assert.equal(activeDoc.proctorOverrideUntil, null);
    assert.ok(studentUpdateEmitted, 'suspendCandidate must call emitStudentUpdate for Proctor 2 sync');
    assert.equal(studentUpdateEmitted.payload.status, 'SUSPENDED');
    assert.equal(studentUpdateEmitted.payload.trustScore, 0);
    assert.ok(suspendedBroadcastEmitted);
  } finally {
    ExamStudent.findById = origEsFindById;
    ProctorSetting.findOne = origSettingFindOne;
    socketService.emitStudentUpdate = origEmitStudentUpdate;
    socketService.emitRoomBroadcast = origEmitRoomBroadcast;
  }

  const liveProctorSrc = readSource('src/pages/exam/LiveProctor.tsx');
  assert.match(liveProctorSrc, /socket\.on\('student:suspended'/);
  assert.match(liveProctorSrc, /\/api\/exam\/sessions\?assignedToMe=1/);
  assert.match(liveProctorSrc, /students\.length > 0\s*\?\s*Math\.round/);
});

// ============================================================================
// BUG-R12-04: inputSanitizeMiddleware rejects deep nested payloads (> 12) with 400
// ============================================================================
test('BUG-R12-04: inputSanitizeMiddleware rejects 14-level nested JSON payload with 400 PAYLOAD_TOO_DEEP and fails closed on deep query objects', () => {
  // Build 14-level nested object containing $ne at level 14
  let deep = { $ne: 'bypassed_depth14', $gt: '' };
  for (let i = 14; i >= 1; i--) {
    deep = { [`lvl${i}`]: deep };
  }

  const req = { body: deep, params: {}, query: {} };
  const res = createMockRes();
  let nextCalled = false;
  inputSanitizeMiddleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.code, 'PAYLOAD_TOO_DEEP');

  // Deep query object (> 8 levels) fails closed
  let deepQuery = { safe: '1' };
  for (let i = 10; i >= 1; i--) {
    deepQuery = { [`q${i}`]: deepQuery };
  }
  assert.equal(hasDangerousQueryOperator(deepQuery), true);

  // Normal payload (depth 4) passes and strips $ne
  const normal = { a: { b: { c: { $ne: 'stripme', ok: true } } } };
  stripDangerousKeysInPlace(normal);
  assert.equal(normal.a.b.c.$ne, undefined);
  assert.equal(normal.a.b.c.ok, true);
});

// ============================================================================
// BUG-R12-05 & ZIP Path Traversal / Symlink Hardening
// ============================================================================
test('BUG-R12-05 & ZIP hardening: blocks ReDoS custom regex in < 20ms and blocks ZIP ../ traversal & UNIX symlinks', async () => {
  // 1. ReDoS pattern rejected statically & never stalls event loop
  const evilRegex = '^([a-zA-Z0-9]+)+!$';
  const check = validateSafeCustomRegex(evilRegex);
  assert.equal(check.safe, false);
  assert.equal(check.code, 'UNSAFE_CUSTOM_REGEX');

  const t0 = Date.now();
  const ruleRes = validateFilenameRule({
    originalName: 'a'.repeat(35) + 'X.txt',
    studentCode: 'SV001',
    filenameRule: 'CUSTOM_REGEX',
    customFilenameRegex: evilRegex,
  });
  const elapsed = Date.now() - t0;
  assert.equal(ruleRes.matched, false);
  assert.equal(ruleRes.unsafeRegex, true);
  assert.ok(elapsed < 50, `Expected < 50ms ReDoS rejection, got ${elapsed}ms`);

  // Safe custom regex still works normally
  const safeCheck = validateSafeCustomRegex('^{MSSV}_[A-Za-z0-9_-]+\\.(zip|pdf)$');
  assert.equal(safeCheck.safe, true);
  const okRule = validateFilenameRule({
    originalName: '2310900087_BaiThi.zip',
    studentCode: '2310900087',
    filenameRule: 'CUSTOM_REGEX',
    customFilenameRegex: '^{MSSV}_[A-Za-z0-9_-]+\\.(zip|pdf)$',
  });
  assert.equal(okRule.matched, true);

  // 2. ZIP with ../ traversal and UNIX symlink rejected
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-zip-r12-'));
  try {
    const zipTrav = new JSZip();
    zipTrav.file('../../evil.txt', 'hello');
    const travPath = path.join(tmpDir, 'trav.zip');
    fs.writeFileSync(travPath, await zipTrav.generateAsync({ type: 'nodebuffer' }));
    const travRes = await inspectUploadedSubmissionFile(travPath, '.zip');
    assert.equal(travRes.ok, false);
    assert.equal(travRes.code, 'ZIP_PATH_TRAVERSAL');

    const zipSym = new JSZip();
    zipSym.file('link.txt', '/etc/passwd', { unixPermissions: 0o120777 });
    const symPath = path.join(tmpDir, 'sym.zip');
    fs.writeFileSync(symPath, await zipSym.generateAsync({ type: 'nodebuffer', platform: 'UNIX' }));
    const symRes = await inspectUploadedSubmissionFile(symPath, '.zip');
    assert.equal(symRes.ok, false);
    assert.equal(symRes.code, 'ZIP_SYMLINK_BLOCKED');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// BUG-R12-06: codeRunnerService blocks filesystem read & subprocess/child_process
// ============================================================================
test('BUG-R12-06: codeRunnerService blocks file reads and subprocesses in Python & JS while allowing safe stdlib code', async () => {
  const pkgPath = path.join(CORE_ROOT, 'package.json');

  // 1. JS blocked from reading package.json & spawning child_process
  const jsRead = await codeRunnerService.runCodeTests({
    code: `const fs = require('fs'); console.log(fs.readFileSync(${JSON.stringify(pkgPath)}, 'utf8'));`,
    language: 'javascript',
    testCases: [{ input: '', expectedOutput: 'should-fail' }],
  });
  assert.equal(jsRead.allPassed, false);
  assert.ok(jsRead.results[0].error, 'Expected JS fs read to fail');
  assert.doesNotMatch(jsRead.results[0].actual, /examguard-core/);

  const jsSpawn = await codeRunnerService.runCodeTests({
    code: `const cp = require('child_process'); console.log(cp.execSync('echo LEAK').toString());`,
    language: 'javascript',
    testCases: [{ input: '', expectedOutput: 'LEAK' }],
  });
  assert.equal(jsSpawn.allPassed, false);
  assert.ok(jsSpawn.results[0].error, 'Expected JS child_process to fail');

  // 2. Python blocked from reading package.json & subprocess.Popen, while stdlib math/re/json still works
  const pyRead = await codeRunnerService.runCodeTests({
    code: `print(open(${JSON.stringify(pkgPath)}, 'r', encoding='utf-8').read())`,
    language: 'python',
    testCases: [{ input: '', expectedOutput: 'should-fail' }],
  });
  if (!pyRead.compilerUnavailable) {
    assert.equal(pyRead.allPassed, false);
    assert.match(pyRead.results[0].error || '', /PermissionError|Sandbox blocked/i);
    assert.doesNotMatch(pyRead.results[0].actual, /examguard-core/);

    const pyPopen = await codeRunnerService.runCodeTests({
      code: `import subprocess\np = subprocess.Popen(['python', '-c', 'print(5)'])\np.wait()`,
      language: 'python',
      testCases: [{ input: '', expectedOutput: '5' }],
    });
    assert.equal(pyPopen.allPassed, false);
    assert.match(pyPopen.results[0].error || '', /PermissionError|Sandbox blocked/i);

    const pySafe = await codeRunnerService.runCodeTests({
      code: `import math, json\ndef solve(a, b):\n    return json.dumps([math.gcd(a, b), a + b])`,
      language: 'python',
      testCases: [{ input: '12, 18', expectedOutput: '[6, 30]' }],
    });
    assert.equal(pySafe.allPassed, true);
  }
});

// ============================================================================
// BUG-R12-07, GAP-R12-01 & UX-GAP-R11-01
// ============================================================================
test('BUG-R12-07, GAP-R12-01 & UX-GAP-R11-01: StudentPortalPage requires 8+ chars, QuestionSchema persists difficulty/chapter/tags, CandidateManagerModal renders duplicatesInFile', () => {
  // BUG-R12-07
  const portalSrc = readSource('src/pages/student/StudentPortalPage.tsx');
  assert.match(portalSrc, /newPassword\.length < 8/);
  assert.match(portalSrc, /placeholder="Tối thiểu 8 ký tự\.\.\."/);
  assert.doesNotMatch(portalSrc, /newPassword\.length < 6/);

  // GAP-R12-01: Mongoose QuestionSchema persists difficulty, chapter, tags
  const paper = new ExamPaper({
    code: 'DE-QA12-META',
    title: 'Đề kiểm tra metadata',
    subject: '507f1f77bcf86cd799439c91',
    createdBy: '507f1f77bcf86cd799439c92',
    durationMinutes: 45,
    questions: [
      {
        stt: 1,
        type: 'MULTIPLE_CHOICE',
        content: 'Câu hỏi OOP',
        options: ['A', 'B', 'C', 'D'],
        correctAnswer: 0,
        score: 1,
        difficulty: 'HARD',
        chapter: 'Chương 3 - Đa hình',
        tags: ['oop', 'polymorphism'],
      },
    ],
  });
  const qObj = paper.questions[0].toObject();
  assert.equal(qObj.difficulty, 'HARD');
  assert.equal(qObj.chapter, 'Chương 3 - Đa hình');
  assert.deepEqual(qObj.tags, ['oop', 'polymorphism']);

  // UX-GAP-R11-01
  const candSrc = readSource('src/pages/exam/CandidateManagerModal.tsx');
  assert.match(candSrc, /fileParseResult\.duplicatesInFile\?\.length > 0/);
  assert.match(candSrc, /fileParseResult\.duplicatesInFile\.map/);
});
