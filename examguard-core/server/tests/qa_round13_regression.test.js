'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');

const codeRunnerService = require('../services/codeRunner.service');
const socketService = require('../services/socket.service');
const examService = require('../services/exam.service');
const proctorService = require('../services/proctor.service');
const proctorController = require('../controllers/proctor.controller');
const examPaperController = require('../controllers/examPaper.controller');
const User = require('../models/user.model');
const ExamStudent = require('../models/examStudent.model');
const ExamViolation = require('../models/examViolation.model');
const ExamPaper = require('../models/examPaper.model');
const ExamSession = require('../models/examSession.model');
const ExamSubmission = require('../models/examSubmission.model');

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
// 1. BUG-R13-01: Python sandbox blocks _winapi, site-packages listing,
//    gc.get_objects, and removes winreg/_winapi from sys.modules
// =========================================================================
test('BUG-R13-01: Python sandbox blocks _winapi, site-packages listing, gc.get_objects and scrubs sys.modules', async () => {
  const winapiProbe = await codeRunnerService.runCodeTests({
    language: 'python',
    code: 'import _winapi\nprint(_winapi.CreateProcess(None, "cmd.exe /c echo pwn", None, None, 0, 0, None, None, {}))',
    testCases: [{ input: '', expectedOutput: 'ok' }],
  });
  if (winapiProbe.compilerUnavailable) return;

  assert.equal(winapiProbe.allPassed, false);
  assert.match(String(winapiProbe.results[0].error || ''), /PermissionError|Sandbox blocked/i);

  const siteListProbe = await codeRunnerService.runCodeTests({
    language: 'python',
    code: 'import os, sys\nprint(os.listdir(os.path.join(sys.prefix, "Lib", "site-packages")))',
    testCases: [{ input: '', expectedOutput: 'ok' }],
  });
  assert.equal(siteListProbe.allPassed, false);
  assert.match(String(siteListProbe.results[0].error || ''), /PermissionError|Sandbox blocked/i);

  const gcProbe = await codeRunnerService.runCodeTests({
    language: 'python',
    code: 'import gc\nprint(len(gc.get_objects()))',
    testCases: [{ input: '', expectedOutput: 'ok' }],
  });
  assert.equal(gcProbe.allPassed, false);
  assert.match(String(gcProbe.results[0].error || ''), /PermissionError|Sandbox blocked/i);

  const modulesScrubProbe = await codeRunnerService.runCodeTests({
    language: 'python',
    code: 'import sys\nprint(("winreg" in sys.modules), ("_winapi" in sys.modules))',
    testCases: [{ input: '', expectedOutput: 'False False' }],
  });
  assert.equal(modulesScrubProbe.allPassed, true);

  const benignStd = await codeRunnerService.runCodeTests({
    language: 'python',
    code: 'import math, re, json, collections, heapq, itertools\nprint(re.sub(r"\\d+", "X", "a12b"), math.gcd(18, 24))',
    testCases: [{ input: '', expectedOutput: 'aXb 6' }],
  });
  assert.equal(benignStd.allPassed, true);
});

// =========================================================================
// 2. BUG-R13-02 & TC-R13-NEW-01: Node sandbox locks process.getBuiltinModule
//    & dynamic ESM import; C/C++ preprocessor guard blocks unsafe includes
// =========================================================================
test('BUG-R13-02 & TC-R13-NEW-01: JS sandbox locks getBuiltinModule/ESM import and C/C++ blocks unsafe includes', async () => {
  const builtinOs = await codeRunnerService.runCodeTests({
    language: 'javascript',
    code: 'console.log(JSON.stringify(process.getBuiltinModule("os").userInfo()));',
    testCases: [{ input: '', expectedOutput: 'ok' }],
  });
  assert.equal(builtinOs.allPassed, false);
  assert.match(String(builtinOs.results[0].error || ''), /PermissionError|blocked|chặn/i);

  const builtinHttp = await codeRunnerService.runCodeTests({
    language: 'javascript',
    code: 'const h = process.getBuiltinModule("http"); h.get("http://127.0.0.1:8000/health", () => console.log("OK"));',
    testCases: [{ input: '', expectedOutput: 'OK' }],
  });
  assert.equal(builtinHttp.allPassed, false);
  assert.match(String(builtinHttp.results[0].error || ''), /PermissionError|blocked|chặn/i);

  const esmHttp = await codeRunnerService.runCodeTests({
    language: 'javascript',
    code: '(async () => { const h = await import("node:http"); console.log(Boolean(h)); })();',
    testCases: [{ input: '', expectedOutput: 'true' }],
  });
  assert.equal(esmHttp.allPassed, false);

  const loadEnv = await codeRunnerService.runCodeTests({
    language: 'javascript',
    code: 'process.loadEnvFile(".env"); console.log("LEAK");',
    testCases: [{ input: '', expectedOutput: 'LEAK' }],
  });
  assert.equal(loadEnv.allPassed, false);

  const benignJs = await codeRunnerService.runCodeTests({
    language: 'javascript',
    code: 'function sum(a, b) { return a + b; }',
    testCases: [{ input: 'a = 7, b = 8', expectedOutput: '15' }],
  });
  assert.equal(benignJs.allPassed, true);

  // C/C++ preprocessor guard (TC-R13-NEW-01)
  assert.equal(codeRunnerService.validateSafeCppOrCSource('#include <iostream>\n#include <bits/stdc++.h>\nint main(){return 0;}').safe, true);
  assert.equal(codeRunnerService.validateSafeCppOrCSource('#include </etc/passwd>\nint main(){return 0;}').safe, false);
  assert.equal(codeRunnerService.validateSafeCppOrCSource('#include "../../.env"\nint main(){return 0;}').safe, false);
  assert.equal(codeRunnerService.validateSafeCppOrCSource('#embed "/etc/passwd"\nint main(){return 0;}').safe, false);

  const blockedCpp = await codeRunnerService.runCodeTests({
    language: 'cpp',
    code: '#include </etc/passwd>\nint main(){return 0;}',
    testCases: [{ input: '', expectedOutput: '' }],
  });
  assert.equal(blockedCpp.allPassed, false);
  assert.match(String(blockedCpp.results[0]?.error || ''), /PermissionError/i);
});

// =========================================================================
// 3. BUG-R13-03: Socket.IO live role re-validation & exam.route.js RBAC
// =========================================================================
test('BUG-R13-03: refreshSocketAuthState revokes staff privileges on mid-session role downgrade & exam.route allows custom papers.manage', async () => {
  const origFindById = User.findById;
  const uid = new mongoose.Types.ObjectId();

  const leftRooms = [];
  const emittedEvents = [];
  const fakeSocket = {
    id: 'sock_r13_downgrade',
    isAuthenticated: true,
    userId: String(uid),
    isStaff: true,
    userRole: 'proctor',
    user: { _id: uid, status: 'active', role: { name: 'teacher' } },
    rooms: new Set(['sock_r13_downgrade', 'session_s1', 'proctors_s1']),
    leave(room) {
      this.rooms.delete(room);
      leftRooms.push(room);
    },
    emit(ev, payload) {
      emittedEvents.push({ ev, payload });
    },
    disconnect() {
      this.disconnected = true;
    },
  };

  try {
    User.findById = () => ({
      populate: () => ({
        populate: async () => ({
          _id: uid,
          status: 'active',
          role: { name: 'student', permissions: ['exam.take'] },
          roles: [],
        }),
      }),
    });

    const auth = await socketService.refreshSocketAuthState(fakeSocket);
    assert.equal(auth.ok, true);
    assert.equal(auth.isStaff, false);
    assert.equal(fakeSocket.isStaff, false);
    assert.deepEqual(leftRooms, ['proctors_s1']);
    assert.ok(emittedEvents.some((e) => e.ev === 'auth:role_changed' && e.payload.isStaff === false));
  } finally {
    User.findById = origFindById;
  }

  // Verify exam.route.js no longer gates POST/PUT/DELETE /papers behind requireStaffOrAdmin
  const examRouteSrc = fs.readFileSync(path.join(CORE_ROOT, 'server/routes/exam.route.js'), 'utf8');
  assert.match(examRouteSrc, /router\.post\('\/papers',\s*authMiddleware,\s*checkPermission\(PERMISSIONS\.PAPERS\.MANAGE\)/);
  assert.match(examRouteSrc, /router\.put\('\/papers\/:id',\s*authMiddleware,\s*checkPermission\(PERMISSIONS\.PAPERS\.MANAGE\)/);
  assert.match(examRouteSrc, /router\.delete\('\/papers\/:id',\s*authMiddleware,\s*checkPermission\(PERMISSIONS\.PAPERS\.MANAGE\)/);
});

// =========================================================================
// 4. BUG-R13-04: Atomic webhook cooldown prevents TOCTOU race &
//    CANDIDATE_WEBCAM uses proctorService.applyAtomicTrustDelta
// =========================================================================
test('BUG-R13-04: concurrent webhook cooldown claims allow exactly 1 winner and CANDIDATE_WEBCAM uses applyAtomicTrustDelta', async () => {
  const origViolFindOne = ExamViolation.findOne;
  const origEsFindOneAndUpdate = ExamStudent.findOneAndUpdate;
  const esId = new mongoose.Types.ObjectId();

  let lockTimestamp = null;
  try {
    ExamViolation.findOne = async () => null;
    ExamStudent.findOneAndUpdate = async (filter, update) => {
      // Simulate atomic MongoDB document-level write lock
      const now = update.$set['webhookCooldowns.PHONE_DETECTED'];
      if (lockTimestamp && lockTimestamp > new Date(now.getTime() - 20000)) {
        return null;
      }
      lockTimestamp = now;
      return { _id: esId, status: 'IN_EXAM', trustScore: 100 };
    };

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        proctorController.claimWebhookViolationCooldown(esId, 'PHONE_DETECTED', 20)
      )
    );
    const winners = results.filter((r) => r.claimed);
    const debounced = results.filter((r) => !r.claimed);
    assert.equal(winners.length, 1);
    assert.equal(debounced.length, 7);
  } finally {
    ExamViolation.findOne = origViolFindOne;
    ExamStudent.findOneAndUpdate = origEsFindOneAndUpdate;
  }

  // Verify CANDIDATE_WEBCAM webhook branch uses proctorService.applyAtomicTrustDelta
  const proctorCtrlSrc = fs.readFileSync(
    path.join(CORE_ROOT, 'server/controllers/proctor.controller.js'),
    'utf8'
  );
  const webcamSection = proctorCtrlSrc.slice(proctorCtrlSrc.indexOf('// B. Nếu là vi phạm từ máy thí sinh'));
  assert.match(webcamSection, /claimWebhookViolationCooldown\(/);
  assert.match(webcamSection, /proctorService\.applyAtomicTrustDelta\(/);
  assert.doesNotMatch(webcamSection.slice(0, 2200), /await examStudent\.save\(\)/);
});

// =========================================================================
// 5. BUG-R13-06: examService.submitExam emits student:submitted & student update
// =========================================================================
test('BUG-R13-06: examService.submitExam emits student:submitted and proctor:student_update', async () => {
  const origEsFindById = ExamStudent.findById;
  const origEsFindOneAndUpdate = ExamStudent.findOneAndUpdate;
  const origSessFindById = ExamSession.findById;
  const origPaperFindById = ExamPaper.findById;
  const origSubFindOne = ExamSubmission.findOne;
  const origEmitBroadcast = socketService.emitRoomBroadcast;
  const origEmitUpdate = socketService.emitStudentUpdate;

  const esId = new mongoose.Types.ObjectId();
  const sessId = new mongoose.Types.ObjectId();
  const stuId = new mongoose.Types.ObjectId();
  const qId = new mongoose.Types.ObjectId();
  const emitted = [];

  try {
    const mockSession = {
      _id: sessId,
      status: 'IN_PROGRESS',
      gradingStatus: 'NOT_GRADED',
      startTime: new Date(Date.now() - 10 * 60000),
      endTime: new Date(Date.now() + 50 * 60000),
      durationMinutes: 60,
      examPaper: new mongoose.Types.ObjectId(),
      proctorConfig: {},
    };
    const mockEs = {
      _id: esId,
      student: stuId,
      candidateCode: 'SBD-R13-06',
      status: 'IN_EXAM',
      trustScore: 95,
      extraTimeMinutes: 0,
      disciplinePenalty: 'NONE',
      session: mockSession,
      async save() {
        return this;
      },
    };
    ExamStudent.findById = () => ({
      populate: async () => mockEs,
    });
    ExamStudent.findOneAndUpdate = async () => mockEs;
    ExamSession.findById = async () => mockSession;
    ExamPaper.findById = async () => ({
      questions: [
        {
          _id: qId,
          stt: 1,
          type: 'MULTIPLE_CHOICE',
          options: ['A', 'B', 'C', 'D'],
          correctAnswer: 0,
          correctAnswers: [0],
          selectionMode: 'SINGLE',
          scoringMode: 'ALL_OR_NOTHING',
          score: 10,
        },
      ],
    });
    ExamSubmission.findOne = async () => ({
      answers: {},
      async save() {
        return this;
      },
    });

    socketService.emitRoomBroadcast = (sid, ev, payload) => {
      emitted.push({ fn: 'broadcast', sid, ev, payload });
    };
    socketService.emitStudentUpdate = (sid, payload) => {
      emitted.push({ fn: 'update', sid, payload });
    };

    const res = await examService.submitExam(String(esId), { [String(qId)]: 0 });
    assert.equal(res.success, true);
    assert.equal(res.status, 'SUBMITTED');
    assert.ok(
      emitted.some(
        (e) =>
          e.fn === 'broadcast' &&
          e.sid === String(sessId) &&
          e.ev === 'student:submitted' &&
          e.payload.examStudentId === String(esId) &&
          e.payload.status === 'SUBMITTED'
      )
    );
    assert.ok(
      emitted.some(
        (e) =>
          e.fn === 'update' &&
          e.sid === String(sessId) &&
          e.payload.examStudentId === String(esId) &&
          e.payload.status === 'SUBMITTED'
      )
    );
  } finally {
    ExamStudent.findById = origEsFindById;
    ExamStudent.findOneAndUpdate = origEsFindOneAndUpdate;
    ExamSession.findById = origSessFindById;
    ExamPaper.findById = origPaperFindById;
    ExamSubmission.findOne = origSubFindOne;
    socketService.emitRoomBroadcast = origEmitBroadcast;
    socketService.emitStudentUpdate = origEmitUpdate;
  }
});

// =========================================================================
// 6. BUG-R13-07 & GAP-R13-01: CandidateManagerModal single warning block &
//    GET /api/exam/papers + ExamPapers.tsx metadata filters/badges
// =========================================================================
test('BUG-R13-07 & GAP-R13-01: CandidateManagerModal renders duplicates warning once and ExamPapers filters difficulty/chapter/tags', async () => {
  const modalSrc = fs.readFileSync(
    path.join(CORE_ROOT, 'src/pages/exam/CandidateManagerModal.tsx'),
    'utf8'
  );
  const dupMatches = modalSrc.match(/Các dòng bị trùng lặp ngay trong file tải lên/g) || [];
  assert.equal(dupMatches.length, 1, 'duplicatesInFile warning block must render exactly once');

  // Verify GET /api/exam/papers builds difficulty/chapter/tags filters
  const origFind = ExamPaper.find;
  let capturedFilter = null;
  try {
    ExamPaper.find = (filter) => {
      capturedFilter = filter;
      return {
        populate: () => ({
          populate: () => ({
            sort: async () => [],
          }),
        }),
      };
    };

    const res = makeRes();
    await examPaperController.getExamPapers(
      { query: { difficulty: 'HARD', chapter: 'Chương 5', tags: 'graph, security' } },
      res
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.ok(Array.isArray(capturedFilter.$and));
    assert.ok(capturedFilter.$and.some((c) => c['questions.difficulty'] === 'HARD'));
    assert.ok(capturedFilter.$and.some((c) => c['questions.chapter'] && c['questions.chapter'].$regex));
    assert.ok(capturedFilter.$and.some((c) => c['questions.tags'] && Array.isArray(c['questions.tags'].$in)));
  } finally {
    ExamPaper.find = origFind;
  }

  // Verify ExamPapers.tsx includes metadata filter controls and badges
  const papersPageSrc = fs.readFileSync(
    path.join(CORE_ROOT, 'src/pages/exam/ExamPapers.tsx'),
    'utf8'
  );
  assert.match(papersPageSrc, /id="papers-filter-difficulty"/);
  assert.match(papersPageSrc, /id="papers-filter-chapter"/);
  assert.match(papersPageSrc, /id="papers-filter-tag"/);
  assert.match(papersPageSrc, /diffCounts\.HARD/);
});
