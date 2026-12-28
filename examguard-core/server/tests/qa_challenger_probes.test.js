const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

process.env.NODE_ENV = 'test';

const ExamSession = require('../models/examSession.model');
const examSubmissionController = require('../controllers/examSubmission.controller');
const examSessionController = require('../controllers/examSession.controller');
const { enforceProctorTimeWindow } = require('../middlewares/examAuth.middleware');
const { sanitizeSandboxStderr } = require('../services/codeRunner.service');

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, val) {
      this.headers[String(name).toLowerCase()] = val;
    },
    status(code) {
      this.statusCode = code;
      return this;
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
// Sibling BUG-02: Express 5 req.body === undefined destructuring -> HTTP 500
// ============================================================================
test('Challenger BUG-02 sibling: examSubmissionController saveProgress and submitExam handle req.body === undefined with 400 (not 500)', async () => {
  const user = { _id: '507f1f77bcf86cd799439501', role: { name: 'student' } };

  const resSave = createMockRes();
  await examSubmissionController.saveProgress({ body: undefined, user }, resSave);
  assert.equal(resSave.statusCode, 400, `saveProgress returned ${resSave.statusCode}: ${resSave.body?.message}`);

  const resSubmit = createMockRes();
  await examSubmissionController.submitExam({ body: undefined, user }, resSubmit);
  assert.equal(resSubmit.statusCode, 400, `submitExam returned ${resSubmit.statusCode}: ${resSubmit.body?.message}`);
});

test('Challenger BUG-02 sibling: examSessionController handlers handle req.body === undefined without HTTP 500 TypeError', async () => {
  const origSessionFindById = ExamSession.findById;
  ExamSession.findById = async () => null;

  const validSessionId = '507f1f77bcf86cd799439502';

  try {
    // 1. bulkGenerateCandidateCodes has defaults for all fields (prefix, startNum, sortBy, padding)
    const resGen = createMockRes();
    await examSessionController.bulkGenerateCandidateCodes(
      { params: { sessionId: validSessionId }, body: undefined },
      resGen
    );
    assert.notEqual(resGen.statusCode, 500, `bulkGenerateCandidateCodes returned 500: ${resGen.body?.message}`);
    assert.equal(resGen.statusCode, 404);

    // 2. assignStudentsToSession should return 400 on missing studentIds, not 500 TypeError
    const resAssign = createMockRes();
    await examSessionController.assignStudentsToSession(
      { params: { sessionId: validSessionId }, body: undefined },
      resAssign
    );
    assert.equal(resAssign.statusCode, 400, `assignStudentsToSession returned ${resAssign.statusCode}: ${resAssign.body?.message}`);

    // 3. createExamSession should return 400 on missing fields, not 500 TypeError
    const resCreate = createMockRes();
    await examSessionController.createExamSession({ body: undefined }, resCreate);
    assert.equal(resCreate.statusCode, 400, `createExamSession returned ${resCreate.statusCode}: ${resCreate.body?.message}`);

    // 4. createExamRoom should return 400 on missing code, not 500 TypeError
    const resRoom = createMockRes();
    await examSessionController.createExamRoom({ body: undefined }, resRoom);
    assert.equal(resRoom.statusCode, 400, `createExamRoom returned ${resRoom.statusCode}: ${resRoom.body?.message}`);

    // 5. bulkAddStudentsToSession should return 400 on missing studentIds, not 500 TypeError
    const resBulkAdd = createMockRes();
    await examSessionController.bulkAddStudentsToSession(
      { params: { sessionId: validSessionId }, body: undefined },
      resBulkAdd
    );
    assert.equal(resBulkAdd.statusCode, 400, `bulkAddStudentsToSession returned ${resBulkAdd.statusCode}: ${resBulkAdd.body?.message}`);
  } finally {
    ExamSession.findById = origSessionFindById;
  }
});

// ============================================================================
// Sibling BUG-11: Non-ObjectId :id / :sessionId -> HTTP 500 CastError
// ============================================================================
test('Challenger BUG-11 sibling: exportSessionSebConfig, exportLockdownKit, and enforceProctorTimeWindow reject non-ObjectId with 400 (not 500)', async () => {
  const resSeb = createMockRes();
  await examSubmissionController.exportSessionSebConfig(
    { params: { id: 'timeline' }, protocol: 'http', get: () => 'localhost:3011' },
    resSeb
  );
  assert.equal(resSeb.statusCode, 400, `exportSessionSebConfig returned ${resSeb.statusCode}: ${resSeb.body?.message}`);

  const resKit = createMockRes();
  await examSubmissionController.exportLockdownKit(
    { params: { id: 'timeline' }, protocol: 'http', get: () => 'localhost:3011' },
    resKit
  );
  assert.equal(resKit.statusCode, 400, `exportLockdownKit returned ${resKit.statusCode}: ${resKit.body?.message}`);

  const resWin = createMockRes();
  let nextCalled = false;
  await enforceProctorTimeWindow(
    {
      params: { sessionId: 'timeline' },
      body: {},
      user: { _id: '507f1f77bcf86cd799439503', role: { name: 'teacher' } },
    },
    resWin,
    () => { nextCalled = true; }
  );
  assert.equal(nextCalled, false);
  assert.ok(resWin.statusCode === 400 || resWin.statusCode === 404, `enforceProctorTimeWindow returned ${resWin.statusCode}: ${resWin.body?.message}`);
});

// ============================================================================
// Sibling BUG-17: Fallback regex ordering for .cpp vs .c on 8.3 short paths
// ============================================================================
test('Challenger BUG-17 edge: sanitizeSandboxStderr cleanly replaces 8.3 short-path main.cpp without trailing "pp"', () => {
  const tmpDir = 'C:\\Users\\ADMIN\\AppData\\Local\\Temp\\eg-cpp-XYZ';
  const filePath = path.join(tmpDir, 'main.cpp');
  const shortPathStderr = 'C:\\Users\\ADMIN~1\\AppData\\Local\\Temp\\eg-cpp-XYZ\\main.cpp:5:12: error: expected ";"';
  const clean = sanitizeSandboxStderr(shortPathStderr, {
    tmpDir,
    filePath,
    replacement: '<solution.cpp>',
  });
  assert.equal(clean, '<solution.cpp>:5:12: error: expected ";"');
});
