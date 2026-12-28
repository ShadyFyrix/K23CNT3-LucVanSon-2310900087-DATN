const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

process.env.NODE_ENV = 'test';

const ExamStudent = require('../models/examStudent.model');
const ExamSession = require('../models/examSession.model');
const ExamSubmission = require('../models/examSubmission.model');
const Teacher = require('../models/teacher.model');
const User = require('../models/user.model');
const Student = require('../models/student.model');
const TokenBlacklist = require('../models/tokenBlacklist.model');
const AuditLog = require('../models/auditLog.model');
const Campus = require('../models/campus.model');

const examSubmissionController = require('../controllers/examSubmission.controller');
const proctorController = require('../controllers/proctor.controller');
const authController = require('../controllers/authController');
const campusService = require('../services/campus.service');
const campusController = require('../controllers/campus.controller');
const examSessionController = require('../controllers/examSession.controller');
const { requireAssignedOrExamOffice } = require('../middlewares/examAuth.middleware');
const codeRunnerService = require('../services/codeRunner.service');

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
// BUG-01: Missing `await` on async isUserAssignedToSession enables IDOR
// ============================================================================
test('BUG-01: downloadSubmissionFile and loadExamStudentForStaff await isUserAssignedToSession and reject unassigned teacher with 403', async () => {
  const origEsFindById = ExamStudent.findById;
  const origTeacherFindOne = Teacher.findOne;
  const origSubFindOne = ExamSubmission.findOne;

  const validEsId = '507f1f77bcf86cd799439101';
  const sessionId = '507f1f77bcf86cd799439102';
  const assignedProctorId = '507f1f77bcf86cd799439103';
  const unassignedTeacherId = '507f1f77bcf86cd799439104';
  const studentUserId = '507f1f77bcf86cd799439105';

  let teacherLookupSettled = false;
  ExamStudent.findById = () => ({
    populate: async () => ({
      _id: validEsId,
      user: studentUserId,
      student: { _id: '507f1f77bcf86cd799439106', userId: studentUserId },
      blindCode: 'PHACH_QA_01',
      status: 'SUBMITTED',
      session: {
        _id: sessionId,
        proctor1: assignedProctorId,
        proctor2: '507f1f77bcf86cd799439107',
        inspector: '507f1f77bcf86cd799439108',
        gradingStatus: 'REVIEWING',
      },
    }),
  });

  // Simulate realistic async Mongoose query delay so !Promise would have evaluated false
  Teacher.findOne = () => ({
    select: () => ({
      lean: async () => {
        await new Promise((r) => setTimeout(r, 15));
        teacherLookupSettled = true;
        return null;
      },
    }),
  });

  let submissionLookupCalled = false;
  ExamSubmission.findOne = () => ({
    lean: async () => {
      submissionLookupCalled = true;
      return null;
    },
  });

  try {
    // 1. Unassigned teacher calling downloadSubmissionFile MUST get 403 before reaching submission lookup
    {
      teacherLookupSettled = false;
      submissionLookupCalled = false;
      const req = {
        params: { examStudentId: validEsId, questionId: '__WHOLE_EXAM__' },
        query: {},
        user: { _id: unassignedTeacherId, email: 'unassigned@edu.vn', role: { name: 'teacher' } },
      };
      const res = createMockRes();
      await examSubmissionController.downloadSubmissionFile(req, res);
      assert.equal(teacherLookupSettled, true, 'isUserAssignedToSession must be awaited');
      assert.equal(submissionLookupCalled, false, 'Unassigned teacher must be rejected before submission lookup');
      assert.equal(res.statusCode, 403);
    }

    // 2. Unassigned teacher calling proctor screen-snapshot / lockdown-status (loadExamStudentForStaff) MUST get 403
    {
      teacherLookupSettled = false;
      const req = {
        params: { examStudentId: validEsId },
        query: {},
        body: {},
        user: { _id: unassignedTeacherId, email: 'unassigned@edu.vn', role: { name: 'teacher' } },
      };
      const res = createMockRes();
      await proctorController.getScreenSnapshotImage(req, res);
      assert.equal(teacherLookupSettled, true, 'loadExamStudentForStaff must await isUserAssignedToSession');
      assert.equal(res.statusCode, 403);
    }

    // 3. Assigned proctor passes auth check (reaches 404 when no submission exists)
    {
      submissionLookupCalled = false;
      const req = {
        params: { examStudentId: validEsId, questionId: '__WHOLE_EXAM__' },
        query: {},
        user: { _id: assignedProctorId, email: 'proctor1@edu.vn', role: { name: 'teacher' } },
      };
      const res = createMockRes();
      await examSubmissionController.downloadSubmissionFile(req, res);
      assert.equal(submissionLookupCalled, true);
      assert.equal(res.statusCode, 404);
    }

    // 4. Exam Office (admin / academic) passes auth check
    {
      submissionLookupCalled = false;
      const req = {
        params: { examStudentId: validEsId, questionId: '__WHOLE_EXAM__' },
        query: {},
        user: { _id: '507f1f77bcf86cd799439109', email: 'academic@edu.vn', role: { name: 'academic' } },
      };
      const res = createMockRes();
      await examSubmissionController.downloadSubmissionFile(req, res);
      assert.equal(submissionLookupCalled, true);
      assert.equal(res.statusCode, 404);
    }
  } finally {
    ExamStudent.findById = origEsFindById;
    Teacher.findOne = origTeacherFindOne;
    ExamSubmission.findOne = origSubFindOne;
  }
});

// ============================================================================
// BUG-02: force-logout / force-logout-all with empty req.body & AuditLog schema
// ============================================================================
test('BUG-02: forceLogoutUser and forceLogoutAll handle req.body === undefined and persist valid AuditLog entries', async () => {
  const origUserFindById = User.findById;
  const origUserFind = User.find;
  const origBlacklistCreate = TokenBlacklist.create;
  const origBlacklistInsertMany = TokenBlacklist.insertMany;
  const origAuditCreate = AuditLog.create;

  const adminId = '507f1f77bcf86cd799439201';
  const targetId = '507f1f77bcf86cd799439202';

  const blacklistCalls = [];
  const auditLogs = [];

  User.findById = () => ({
    select: async () => ({ _id: targetId, email: 'student.qa@edu.vn', fullName: 'QA Student' }),
  });
  User.find = () => ({
    select: async () => [
      { _id: targetId, email: 'student.qa@edu.vn', fullName: 'QA Student' },
      { _id: '507f1f77bcf86cd799439203', email: 'teacher.qa@edu.vn', fullName: 'QA Teacher' },
    ],
  });
  TokenBlacklist.create = async (doc) => {
    blacklistCalls.push(doc);
    return doc;
  };
  TokenBlacklist.insertMany = async (docs) => {
    blacklistCalls.push(...docs);
    return docs;
  };
  AuditLog.create = async (doc) => {
    // Validate against real Mongoose AuditLog schema so schema mismatches fail loudly
    const instance = new AuditLog(doc);
    const valErr = instance.validateSync();
    if (valErr) throw valErr;
    auditLogs.push(instance.toObject());
    return instance;
  };

  try {
    // 1. forceLogoutUser without req.body (Express 5 req.body === undefined)
    {
      const req = {
        params: { userId: targetId },
        body: undefined,
        ip: '::ffff:127.0.0.1',
        user: { _id: adminId, email: 'admin@examguard.edu.vn', fullName: 'Admin' },
      };
      const res = createMockRes();
      await authController.forceLogoutUser(req, res);

      assert.equal(res.statusCode, 200);
      assert.equal(res.body.success, true);
      assert.equal(blacklistCalls.length, 1);
      assert.equal(blacklistCalls[0].type, 'ALL_TOKENS');
      assert.equal(auditLogs.length, 1);
      assert.equal(auditLogs[0].action, 'FORCE_LOGOUT_USER');
      assert.equal(auditLogs[0].userEmail, 'admin@examguard.edu.vn');
      assert.equal(auditLogs[0].module, 'AUTH');
      assert.equal(auditLogs[0].targetId, targetId);
      assert.equal(auditLogs[0].ipAddress, '127.0.0.1');
      assert.deepEqual(auditLogs[0].details.targetEmail, 'student.qa@edu.vn');
    }

    // 2. forceLogoutAll without req.body (Express 5 req.body === undefined)
    {
      const req = {
        body: undefined,
        ip: '127.0.0.1',
        user: { _id: adminId, email: 'admin@examguard.edu.vn', fullName: 'Admin' },
      };
      const res = createMockRes();
      await authController.forceLogoutAll(req, res);

      assert.equal(res.statusCode, 200);
      assert.equal(res.body.success, true);
      assert.equal(blacklistCalls.length, 3);
      assert.equal(auditLogs.length, 2);
      assert.equal(auditLogs[1].action, 'FORCE_LOGOUT_ALL');
      assert.equal(auditLogs[1].details.affectedCount, 2);
    }

    // 3. Direct Mongoose AuditLog schema validation for both actions + object details
    for (const payload of [
      {
        user: adminId,
        userEmail: 'admin@examguard.edu.vn',
        userName: 'Admin',
        action: 'FORCE_LOGOUT_USER',
        module: 'AUTH',
        targetId,
        details: { targetEmail: 'u@edu.vn', reason: 'Manual revoke' },
        ipAddress: '127.0.0.1',
      },
      {
        user: adminId,
        userEmail: 'admin@examguard.edu.vn',
        userName: 'Admin',
        action: 'FORCE_LOGOUT_ALL',
        module: 'AUTH',
        details: { affectedCount: 5, reason: 'Emergency lockdown' },
        ipAddress: '127.0.0.1',
      },
    ]) {
      const doc = new AuditLog(payload);
      assert.equal(doc.validateSync(), undefined, `AuditLog must validate ${payload.action}`);
      assert.equal(typeof doc.details, 'object');
      assert.equal(doc.userEmail, 'admin@examguard.edu.vn');
      assert.equal(doc.module, 'AUTH');
      assert.equal(doc.ipAddress, '127.0.0.1');
    }

    // 4. Sibling empty-body safety in authController (login, refresh, updateProfile)
    {
      const resLogin = createMockRes();
      await authController.login({ body: undefined }, resLogin);
      assert.notEqual(resLogin.statusCode, 500);
      assert.equal(resLogin.statusCode, 401);

      const resRefresh = createMockRes();
      await authController.refresh({ body: undefined, cookies: {} }, resRefresh);
      assert.equal(resRefresh.statusCode, 400);

      const origStuUpdate = Student.findOneAndUpdate;
      User.findById = async () => ({ _id: adminId, email: 'a@edu.vn', fullName: 'A', save: async () => {}, toObject: () => ({ _id: adminId, email: 'a@edu.vn' }) });
      Student.findOneAndUpdate = async () => null;
      try {
        const resProfile = createMockRes();
        await authController.updateProfile({ user: { _id: adminId }, body: undefined }, resProfile);
        assert.equal(resProfile.statusCode, 200);
      } finally {
        Student.findOneAndUpdate = origStuUpdate;
      }
    }
  } finally {
    User.findById = origUserFindById;
    User.find = origUserFind;
    TokenBlacklist.create = origBlacklistCreate;
    TokenBlacklist.insertMany = origBlacklistInsertMany;
    AuditLog.create = origAuditCreate;
  }
});

// ============================================================================
// BUG-06: Campus creation/update with empty manager strips "" & returns 400 on validation/cast errors
// ============================================================================
test('BUG-06: campusService strips empty manager and campusController returns 400 on CastError/ValidationError', async () => {
  const origCreate = Campus.create;
  const origUpdate = Campus.findByIdAndUpdate;

  let capturedCreatePayload = null;
  let capturedUpdatePayload = null;

  Campus.create = async (payload) => {
    capturedCreatePayload = payload;
    const doc = new Campus(payload);
    const err = doc.validateSync();
    if (err) throw err;
    return doc.toObject();
  };
  Campus.findByIdAndUpdate = async (_id, payload) => {
    capturedUpdatePayload = payload;
    return { _id, ...payload };
  };

  try {
    // 1. Empty manager stripped on createCampus -> no Mongoose CastError
    const created = await campusService.createCampus({
      name: 'Cơ sở Test QA',
      address: '123 Đường ABC',
      phone: '0900000000',
      manager: '',
      status: 'Active',
    });
    assert.equal(created.name, 'Cơ sở Test QA');
    assert.equal(Object.prototype.hasOwnProperty.call(capturedCreatePayload, 'manager') && capturedCreatePayload.manager === '', false);

    // 2. Empty manager normalized on updateCampus (null or omitted)
    await campusService.updateCampus('507f1f77bcf86cd799439301', {
      name: 'Cơ sở Update QA',
      manager: '   ',
    });
    assert.notEqual(capturedUpdatePayload.manager, '');
    assert.notEqual(capturedUpdatePayload.manager, '   ');

    // 3. Invalid ObjectId / ValidationError in campusController returns 400 (not 500)
    Campus.create = async (payload) => {
      const doc = new Campus(payload);
      await doc.validate();
      return doc;
    };
    const reqBad = {
      body: { name: 'Cơ sở Lỗi', address: '123', manager: 'not-an-objectid' },
    };
    const resBad = createMockRes();
    await campusController.createCampus(reqBad, resBad);
    assert.equal(resBad.statusCode, 400);
    assert.equal(resBad.body.success, false);
  } finally {
    Campus.create = origCreate;
    Campus.findByIdAndUpdate = origUpdate;
  }
});

// ============================================================================
// BUG-07: DEFAULT_ROLES in db.js includes inspector role
// ============================================================================
test('BUG-07: db.js DEFAULT_ROLES includes inspector system role with required permissions', () => {
  const dbModule = require('../configs/db');
  let roles = dbModule.DEFAULT_ROLES;

  if (!Array.isArray(roles)) {
    const dbSource = fs.readFileSync(path.join(__dirname, '..', 'configs', 'db.js'), 'utf8');
    const match = dbSource.match(/const\s+DEFAULT_ROLES\s*=\s*(\[[\s\S]*?\n\]);/);
    assert.ok(match, 'DEFAULT_ROLES definition must exist in server/configs/db.js');
    roles = vm.runInNewContext(`(${match[1]})`);
  }

  const roleNames = roles.map((r) => r.name);
  assert.equal(roleNames.includes('inspector'), true, 'DEFAULT_ROLES must include inspector');

  const inspectorRole = roles.find((r) => r.name === 'inspector');
  assert.equal(inspectorRole.isSystem, true);
  for (const perm of ['dashboard.view', 'reports.view', 'exams.view', 'posts.view']) {
    assert.equal(
      inspectorRole.permissions.includes(perm),
      true,
      `inspector role must include ${perm}`
    );
  }
});

// ============================================================================
// BUG-11: Non-ObjectId :id (e.g. "timeline") returns 400 INVALID_SESSION_ID
// ============================================================================
test('BUG-11: requireAssignedOrExamOffice and getExamSessionDetail return 400 INVALID_SESSION_ID for non-ObjectId id', async () => {
  const origFindById = ExamSession.findById;
  let dbQueried = false;
  ExamSession.findById = () => {
    dbQueried = true;
    throw new Error('Should not query ExamSession with invalid ObjectId');
  };

  try {
    // 1. Middleware for teacher and inspector
    for (const roleName of ['teacher', 'inspector']) {
      dbQueried = false;
      const req = {
        params: { id: 'timeline' },
        query: {},
        body: {},
        user: { _id: '507f1f77bcf86cd799439401', role: { name: roleName } },
      };
      const res = createMockRes();
      let nextCalled = false;
      await requireAssignedOrExamOffice(req, res, () => { nextCalled = true; });
      assert.equal(nextCalled, false);
      assert.equal(dbQueried, false);
      assert.equal(res.statusCode, 400);
      assert.equal(res.body.code, 'INVALID_SESSION_ID');
    }

    // 2. Controller getExamSessionDetail for admin/academic (who bypass requireAssignedOrExamOffice)
    dbQueried = false;
    const reqAdmin = {
      params: { id: 'timeline' },
      user: { _id: '507f1f77bcf86cd799439402', role: { name: 'admin' } },
    };
    const resAdmin = createMockRes();
    await examSessionController.getExamSessionDetail(reqAdmin, resAdmin);
    assert.equal(dbQueried, false);
    assert.equal(resAdmin.statusCode, 400);
    assert.equal(resAdmin.body.code, 'INVALID_SESSION_ID');
  } finally {
    ExamSession.findById = origFindById;
  }
});

// ============================================================================
// BUG-17: codeRunnerService sanitizes host temp paths in Python & JS tracebacks
// ============================================================================
test('BUG-17: codeRunnerService strips os.tmpdir() and eg-py-/eg-js- host paths from tracebacks', async () => {
  const tmpRootFwd = os.tmpdir().replace(/\\/g, '/');
  const tmpRootBack = os.tmpdir().replace(/\//g, '\\');

  // 1. Python runtime traceback
  const pyOut = await codeRunnerService.runCodeTests({
    code: 'raise RuntimeError("boom_qa_py")',
    language: 'python',
    testCases: [{ input: '', expectedOutput: 'ok' }],
  });

  if (!pyOut.compilerUnavailable) {
    assert.equal(pyOut.results.length, 1);
    assert.equal(pyOut.results[0].passed, false);
    const pyErr = String(pyOut.results[0].error || '');
    const pyActual = String(pyOut.results[0].actual || '');
    assert.equal(pyErr.includes('<solution.py>'), true, `Expected <solution.py> in Python error: ${pyErr}`);
    assert.equal(pyErr.includes(tmpRootFwd) || pyErr.includes(tmpRootBack), false, 'Python error must not leak os.tmpdir()');
    assert.equal(/eg-py-/i.test(pyErr) || /eg-py-/i.test(pyActual), false, 'Python output must not leak eg-py- temp folder');
    assert.equal(/run_0\.py/i.test(pyErr), false, 'Python error must not leak internal run_0.py filename');
  }

  // 2. JavaScript runtime traceback
  const jsOut = await codeRunnerService.runCodeTests({
    code: 'function solve() { throw new Error("boom_qa_js"); }',
    language: 'javascript',
    testCases: [{ input: '', expectedOutput: 'ok' }],
  });
  assert.equal(jsOut.results.length, 1);
  assert.equal(jsOut.results[0].passed, false);
  const jsErr = String(jsOut.results[0].error || '');
  const jsActual = String(jsOut.results[0].actual || '');
  assert.equal(jsErr.includes(tmpRootFwd) || jsErr.includes(tmpRootBack), false, 'JS error must not leak os.tmpdir()');
  assert.equal(/eg-js-/i.test(jsErr) || /eg-js-/i.test(jsActual), false, 'JS output must not leak eg-js- temp folder');
  assert.equal(/run_0\.js/i.test(jsErr), false, 'JS error must not leak internal run_0.js filename');
});
