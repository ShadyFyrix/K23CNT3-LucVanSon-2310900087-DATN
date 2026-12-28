'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mongoose = require('mongoose');

const {
  isInspectorOnlyUser,
  isWritableStaffOrAdminUser,
  requireStaffOrAdmin,
  requireAssignedOrExamOffice,
  enforceProctorTimeWindow,
} = require('../middlewares/examAuth.middleware');
const codeRunnerService = require('../services/codeRunner.service');
const { validateUploadedFileMagicSync } = require('../utils/submissionFile.helper');
const examService = require('../services/exam.service');
const socketService = require('../services/socket.service');
const ExamStudent = require('../models/examStudent.model');
const ExamSession = require('../models/examSession.model');
const ExamPaper = require('../models/examPaper.model');
const ExamSubmission = require('../models/examSubmission.model');
const Course = require('../models/course.model');
const User = require('../models/user.model');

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
// 1. BUG-R15-09 [High]: inspector role is strictly read-only on HTTP & Socket.IO
// =========================================================================
test('BUG-R15-09 [High]: inspector is allowed GET read routes, blocked 403 INSPECTOR_READ_ONLY on POST/PUT/DELETE and Socket.IO actions', async () => {
  const inspectorUser = { _id: new mongoose.Types.ObjectId(), status: 'active', role: { name: 'inspector' }, roles: [] };
  const teacherUser = { _id: new mongoose.Types.ObjectId(), status: 'active', role: { name: 'teacher' }, roles: [] };

  assert.equal(isInspectorOnlyUser(inspectorUser), true);
  assert.equal(isWritableStaffOrAdminUser(inspectorUser), false);
  assert.equal(isInspectorOnlyUser(teacherUser), false);
  assert.equal(isWritableStaffOrAdminUser(teacherUser), true);

  // GET allowed on requireStaffOrAdmin
  let getNext = false;
  requireStaffOrAdmin({ method: 'GET', user: inspectorUser }, makeRes(), () => { getNext = true; });
  assert.equal(getNext, true);

  // POST/PUT/DELETE blocked with 403 INSPECTOR_READ_ONLY on requireStaffOrAdmin
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const res = makeRes();
    let called = false;
    requireStaffOrAdmin({ method, user: inspectorUser }, res, () => { called = true; });
    assert.equal(called, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'INSPECTOR_READ_ONLY');
  }

  // POST blocked on requireAssignedOrExamOffice
  const assignedRes = makeRes();
  let assignedNext = false;
  await requireAssignedOrExamOffice(
    { method: 'POST', user: inspectorUser, params: { sessionId: String(new mongoose.Types.ObjectId()) } },
    assignedRes,
    () => { assignedNext = true; }
  );
  assert.equal(assignedNext, false);
  assert.equal(assignedRes.statusCode, 403);
  assert.equal(assignedRes.body.code, 'INSPECTOR_READ_ONLY');

  // enforceProctorTimeWindow blocks inspector with 403 INSPECTOR_READ_ONLY
  const winRes = makeRes();
  let winNext = false;
  await enforceProctorTimeWindow({ method: 'POST', user: inspectorUser, params: {}, body: {} }, winRes, () => { winNext = true; });
  assert.equal(winNext, false);
  assert.equal(winRes.statusCode, 403);
  assert.equal(winRes.body.code, 'INSPECTOR_READ_ONLY');

  // Socket.IO & QuizArenaSocket enforce isWritableStaff / isArenaHostAuthorized
  const socketSrc = fs.readFileSync(path.join(CORE_ROOT, 'server/services/socket.service.js'), 'utf8');
  assert.match(socketSrc, /!auth\.isWritableStaff/);
  const arenaSrc = fs.readFileSync(path.join(CORE_ROOT, 'server/services/quizArenaSocket.service.js'), 'utf8');
  assert.doesNotMatch(arenaSrc, /!socket\.isAuthenticated \|\| !socket\.isStaff/);
});

// =========================================================================
// 2. BUG-R15-01, BUG-R15-02 & BUG-R15-03: QuizArena room emit, guest 50:50,
//    and optionalArenaAuth on GET /state/:sessionId
// =========================================================================
test('BUG-R15-01..03: QuizArena emits to arena_${targetSessionId}, allows joined PIN guest 50:50, and attaches optionalArenaAuth on /state/:sessionId', () => {
  const arenaSrc = fs.readFileSync(path.join(CORE_ROOT, 'server/services/quizArenaSocket.service.js'), 'utf8');
  assert.match(arenaSrc, /const room = `arena_\$\{targetSessionId\}`;/);
  assert.match(arenaSrc, /socket\.on\('arena:use_powerup',[\s\S]{0,120}if \(!socket\.arenaStudentId\) return;/);

  const routeSrc = fs.readFileSync(path.join(CORE_ROOT, 'server/routes/quizArena.route.js'), 'utf8');
  assert.match(routeSrc, /router\.get\('\/state\/:sessionId',\s*optionalArenaAuth,\s*quizArenaController\.getArenaState\)/);
});

// =========================================================================
// 3. BUG-R15-04, BUG-R15-05 & BUG-R15-10: C++ trigraph, 4KB magic-bytes/.doc
//    and /api/face/detect-pose 413/400 error handling
// =========================================================================
test('BUG-R15-04, BUG-R15-05 & BUG-R15-10: blocks C++ trigraph ??=include, blocks >64B padded SVG on .mp3/.doc, and wraps face detect-pose upload', () => {
  // BUG-R15-04: trigraph ??=include blocked
  assert.equal(codeRunnerService.validateSafeCppOrCSource('??=include </etc/passwd>\nint main(){return 0;}').safe, false);

  // BUG-R15-05: >64B comment-padded SVG disguised as .mp3 and .doc blocked
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-magic-r15-'));
  try {
    const paddedSvg = `<?xml version="1.0"?>\n<!-- ${'A'.repeat(120)} -->\n<svg onload="alert(1)"></svg>`;
    const mp3Fake = path.join(tmpDir, 'audio.mp3');
    fs.writeFileSync(mp3Fake, paddedSvg, 'utf8');
    assert.equal(validateUploadedFileMagicSync(mp3Fake, 'audio.mp3').valid, false);

    const docFake = path.join(tmpDir, 'essay.doc');
    fs.writeFileSync(docFake, paddedSvg, 'utf8');
    assert.equal(validateUploadedFileMagicSync(docFake, 'essay.doc').valid, false);

    const validOle2Doc = path.join(tmpDir, 'real.doc');
    fs.writeFileSync(validOle2Doc, Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]));
    assert.equal(validateUploadedFileMagicSync(validOle2Doc, 'real.doc').valid, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // BUG-R15-10: face.route.js wraps upload.single with 413 LIMIT_FILE_SIZE & face.controller forwards 4xx
  const faceRouteSrc = fs.readFileSync(path.join(CORE_ROOT, 'server/routes/face.route.js'), 'utf8');
  assert.match(faceRouteSrc, /wrapFaceUploadSingle\('image'\)/);
  assert.match(faceRouteSrc, /res\.status\(413\)/);
  const faceCtrlSrc = fs.readFileSync(path.join(CORE_ROOT, 'server/controllers/face.controller.js'), 'utf8');
  assert.match(faceCtrlSrc, /upstreamStatus >= 400 && upstreamStatus < 500/);
});

// =========================================================================
// 4. BUG-R15-06, BUG-R15-07 & BUG-R15-08: GEOMETRY_CANVAS expectedAnswer,
//    ExamService.createExamPaper specialized fields, & submitExam preserves saved answers
// =========================================================================
test('BUG-R15-06..08: ExamService.createExamPaper preserves specialized fields and submitExam preserves saved answers & GEOMETRY_CANVAS expectedAnswer', async () => {
  const origFindOnePaper = ExamPaper.findOne;
  const origCreatePaper = ExamPaper.create;
  const origCourseFindById = Course.findById;
  const origCourseFindOne = Course.findOne;
  const origUserFindOne = User.findOne;
  let createdPayload = null;

  try {
    ExamPaper.findOne = async () => null;
    Course.findById = async () => ({ _id: new mongoose.Types.ObjectId(), name: 'CS' });
    Course.findOne = async () => ({ _id: new mongoose.Types.ObjectId(), name: 'CS' });
    User.findOne = async () => ({ _id: new mongoose.Types.ObjectId() });
    ExamPaper.create = async (doc) => {
      createdPayload = doc;
      return doc;
    };

    await examService.createExamPaper({
      code: 'DE-R15-SPEC',
      title: 'Specialized Test',
      durationMinutes: 60,
      questions: [
        {
          stt: 1,
          type: 'GEOMETRY_CANVAS',
          content: 'Tính AH',
          options: [],
          geometryData: { geometryType: 'TRIANGLE', expectedAnswer: '6.0' },
          score: 2,
        },
        {
          stt: 2,
          type: 'FILL_IN_BLANK',
          content: 'Điền khuyết',
          blankTemplate: 'A [___]',
          blankAnswers: ['Stack'],
          score: 2,
        },
        {
          stt: 3,
          type: 'CODING_PROBLEM',
          content: 'Viết SQL',
          codeLanguage: 'sql',
          starterCode: 'SELECT 1;',
          testCases: [{ input: '', expectedOutput: '1' }],
          score: 2,
        },
      ],
    });

    assert.equal(createdPayload.questions[0].correctAnswer, null);
    assert.deepEqual(createdPayload.questions[0].options, []);
    assert.equal(createdPayload.questions[0].geometryData.expectedAnswer, '6.0');
    assert.deepEqual(createdPayload.questions[1].blankAnswers, ['Stack']);
    assert.equal(createdPayload.questions[2].codeLanguage, 'sql');
    assert.equal(createdPayload.questions[2].starterCode, 'SELECT 1;');
  } finally {
    ExamPaper.findOne = origFindOnePaper;
    ExamPaper.create = origCreatePaper;
    Course.findById = origCourseFindById;
    Course.findOne = origCourseFindOne;
    User.findOne = origUserFindOne;
  }

  // BUG-R15-08 & BUG-R15-06: submitExam with undefined answers preserves existingServerAnswers
  // and stores geometryData.expectedAnswer ("6.0") instead of 0 ("A")
  const origEsFindById = ExamStudent.findById;
  const origEsFindOneAndUpdate = ExamStudent.findOneAndUpdate;
  const origSessFindById = ExamSession.findById;
  const origPaperFindById = ExamPaper.findById;
  const origSubFindOne = ExamSubmission.findOne;
  const origBroadcast = socketService.emitRoomBroadcast;
  const origUpdate = socketService.emitStudentUpdate;

  const esId = new mongoose.Types.ObjectId();
  const sessId = new mongoose.Types.ObjectId();
  const qGeoId = new mongoose.Types.ObjectId();
  let savedSubmission = null;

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
      student: new mongoose.Types.ObjectId(),
      candidateCode: 'SBD-R15-08',
      status: 'IN_EXAM',
      trustScore: 100,
      extraTimeMinutes: 0,
      disciplinePenalty: 'NONE',
      session: mockSession,
      async save() { return this; },
    };
    ExamStudent.findById = () => ({ populate: async () => mockEs });
    ExamStudent.findOneAndUpdate = async () => mockEs;
    ExamSession.findById = async () => mockSession;
    ExamPaper.findById = async () => ({
      questions: [
        {
          _id: qGeoId,
          stt: 1,
          type: 'GEOMETRY_CANVAS',
          options: [],
          correctAnswer: null,
          geometryData: { expectedAnswer: '6.0' },
          score: 2,
        },
      ],
    });
    ExamSubmission.findOne = async () => ({
      answers: { [String(qGeoId)]: '6.0' },
      async save() {
        savedSubmission = this;
        return this;
      },
    });
    socketService.emitRoomBroadcast = () => {};
    socketService.emitStudentUpdate = () => {};

    const out = await examService.submitExam(String(esId), undefined);
    assert.equal(out.success, true);
    assert.equal(savedSubmission.answers[String(qGeoId)], '6.0');
    assert.equal(savedSubmission.questionResults[0].correctAnswer, '6.0');
    assert.equal(savedSubmission.questionResults[0].isCorrect, true);
    assert.equal(savedSubmission.autoGradeTotal, 2);
  } finally {
    ExamStudent.findById = origEsFindById;
    ExamStudent.findOneAndUpdate = origEsFindOneAndUpdate;
    ExamSession.findById = origSessFindById;
    ExamPaper.findById = origPaperFindById;
    ExamSubmission.findOne = origSubFindOne;
    socketService.emitRoomBroadcast = origBroadcast;
    socketService.emitStudentUpdate = origUpdate;
  }
});

// =========================================================================
// 5. UX-GAP-R15-01, UX-GAP-R15-02 & UX-GAP-R15-03
// =========================================================================
test('UX-GAP-R15-01..03: Settings renders consecutiveEarphoneLimit input, Builder includes SQL, ExamTimeline hides signing/consolidated for inspector', () => {
  const settingsSrc = fs.readFileSync(path.join(CORE_ROOT, 'src/pages/Settings.tsx'), 'utf8');
  assert.match(settingsSrc, /id="ai-earphone-limit"/);

  const builderSrc = fs.readFileSync(path.join(CORE_ROOT, 'src/pages/exam/components/EduTechExamBuilder.tsx'), 'utf8');
  assert.match(builderSrc, /<option value="sql">SQL \(SQL Sandbox\)<\/option>/);

  const timelineSrc = fs.readFileSync(path.join(CORE_ROOT, 'src/pages/exam/ExamTimelinePage.tsx'), 'utf8');
  const inspectorGuards = timelineSrc.match(/!\(\(?hasRole\('inspector'\)/g) || [];
  assert.ok(inspectorGuards.length >= 2, 'ExamTimelinePage must hide both consolidated-reports and signing buttons for inspector');
});
