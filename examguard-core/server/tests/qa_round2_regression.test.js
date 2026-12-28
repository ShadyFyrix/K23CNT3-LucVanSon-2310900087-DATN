const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'qa_round2_test_jwt_secret_123456';

const ExamStudent = require('../models/examStudent.model');
const ExamSession = require('../models/examSession.model');
const ExamSubmission = require('../models/examSubmission.model');
const ExamPaper = require('../models/examPaper.model');
const ProctorSetting = require('../models/proctorSetting.model');
const Role = require('../models/role.model');
const User = require('../models/user.model');
const Student = require('../models/student.model');

const proctorController = require('../controllers/proctor.controller');
const examSubmissionController = require('../controllers/examSubmission.controller');
const roleController = require('../controllers/role.controller');
const userController = require('../controllers/user.controller');
const studentController = require('../controllers/student.controller');
const gradingController = require('../controllers/grading.controller');
const connectDB = require('../configs/db');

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

function populateArgIncludesStudent(arg) {
  if (Array.isArray(arg)) {
    return arg.some((item) => item === 'student' || (item && item.path === 'student'));
  }
  if (typeof arg === 'string') {
    return arg.split(/\s+/).includes('student');
  }
  return Boolean(arg && arg.path === 'student');
}

// ============================================================================
// BUG-R2-01: 5 candidate endpoints must populate('student') before ownership check
// ============================================================================
test('BUG-R2-01: all 5 candidate endpoints populate student and allow owner with User._id !== Student._id while rejecting other students', async () => {
  const origEsFindById = ExamStudent.findById;
  const origSubFindOne = ExamSubmission.findOne;
  const origProctorSettingFindOne = ProctorSetting.findOne;

  const esId = '507f1f77bcf86cd799439801';
  const sessionId = '507f1f77bcf86cd799439802';
  const ownerUserId = '507f1f77bcf86cd799439803';
  const studentDocId = '507f1f77bcf86cd799439804'; // Intentionally !== ownerUserId
  const otherUserId = '507f1f77bcf86cd799439805';

  const ownerUser = {
    _id: ownerUserId,
    email: 'owner.r2@sinhvien.edu.vn',
    role: { name: 'student' },
  };
  const otherUser = {
    _id: otherUserId,
    email: 'other.r2@sinhvien.edu.vn',
    role: { name: 'student' },
  };

  const sessionDoc = {
    _id: sessionId,
    code: 'CA-QA-R2-01',
    startTime: new Date(Date.now() - 10 * 60 * 1000),
    endTime: new Date(Date.now() + 50 * 60 * 1000),
    durationMinutes: 60,
    gradingStatus: 'NOT_GRADED',
    proctorConfig: {
      requireScreenShare: true,
      requireProcessAgent: true,
      screenSnapshotIntervalSec: 20,
      agentReportIntervalSec: 15,
    },
  };

  // Realistic mock: ONLY populates `student` when caller actually requests `'student'` in `.populate(...)`
  ExamStudent.findById = () => ({
    populate: async (arg) => {
      const wantsStudent = populateArgIncludesStudent(arg);
      return {
        _id: esId,
        // Intentionally omit examStudent.user to match assignStudentsToSession records
        student: wantsStudent
          ? {
              _id: studentDocId,
              userId: ownerUserId,
              email: 'owner.r2@sinhvien.edu.vn',
              studentCode: 'SV_R2_01',
              fullName: 'Owner R2',
            }
          : studentDocId,
        status: 'IN_EXAM',
        blindCode: 'PHACH_R2_01',
        extraTimeMinutes: 0,
        session: sessionDoc,
      };
    },
  });

  ProctorSetting.findOne = () => ({
    lean: async () => null,
  });

  ExamSubmission.findOne = () => {
    const p = Promise.resolve(null);
    p.lean = async () => null;
    return p;
  };

  // Minimal valid PNG signature buffer (> 8 bytes)
  const validPngBuf = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]);

  try {
    // 1. submitScreenSnapshot
    {
      const resOwner = createMockRes();
      await proctorController.submitScreenSnapshot(
        {
          user: ownerUser,
          body: { sessionStudentId: esId, displaySurface: 'monitor', reason: 'PERIODIC' },
          file: { buffer: validPngBuf, size: validPngBuf.length },
        },
        resOwner
      );
      assert.equal(resOwner.statusCode, 200, `submitScreenSnapshot owner got ${resOwner.statusCode}: ${resOwner.body?.message}`);

      const resOther = createMockRes();
      await proctorController.submitScreenSnapshot(
        {
          user: otherUser,
          body: { sessionStudentId: esId, displaySurface: 'monitor', reason: 'PERIODIC' },
          file: { buffer: validPngBuf, size: validPngBuf.length },
        },
        resOther
      );
      assert.equal(resOther.statusCode, 403);
    }

    // 2. issueAgentToken
    {
      const resOwner = createMockRes();
      await proctorController.issueAgentToken(
        {
          user: ownerUser,
          body: { sessionStudentId: esId },
          protocol: 'http',
          get: () => 'localhost:3011',
        },
        resOwner
      );
      assert.equal(resOwner.statusCode, 200, `issueAgentToken owner got ${resOwner.statusCode}: ${resOwner.body?.message}`);
      assert.equal(resOwner.body?.success, true);
      assert.ok(resOwner.body?.token);

      const resOther = createMockRes();
      await proctorController.issueAgentToken(
        {
          user: otherUser,
          body: { sessionStudentId: esId },
          protocol: 'http',
          get: () => 'localhost:3011',
        },
        resOther
      );
      assert.equal(resOther.statusCode, 403);
    }

    // 3. downloadAgentLauncher
    {
      const resOwner = createMockRes();
      await proctorController.downloadAgentLauncher(
        {
          user: ownerUser,
          body: { sessionStudentId: esId },
          protocol: 'http',
          get: () => 'localhost:3011',
        },
        resOwner
      );
      assert.equal(resOwner.statusCode, 200, `downloadAgentLauncher owner got ${resOwner.statusCode}: ${resOwner.body?.message}`);

      const resOther = createMockRes();
      await proctorController.downloadAgentLauncher(
        {
          user: otherUser,
          body: { sessionStudentId: esId },
          protocol: 'http',
          get: () => 'localhost:3011',
        },
        resOther
      );
      assert.equal(resOther.statusCode, 403);
    }

    // 4. downloadSubmissionFile (owner clears ownership check and reaches 404 when no submission exists; other gets 403)
    {
      const resOwner = createMockRes();
      await examSubmissionController.downloadSubmissionFile(
        {
          user: ownerUser,
          params: { examStudentId: esId, questionId: '__WHOLE_EXAM__' },
          query: {},
        },
        resOwner
      );
      assert.equal(resOwner.statusCode, 404, `downloadSubmissionFile owner must pass 403 check, got ${resOwner.statusCode}`);

      const resOther = createMockRes();
      await examSubmissionController.downloadSubmissionFile(
        {
          user: otherUser,
          params: { examStudentId: esId, questionId: '__WHOLE_EXAM__' },
          query: {},
        },
        resOther
      );
      assert.equal(resOther.statusCode, 403);
    }

    // 5. deleteSubmissionFile (owner clears ownership check and returns 200; other gets 403)
    {
      const resOwner = createMockRes();
      await examSubmissionController.deleteSubmissionFile(
        {
          user: ownerUser,
          params: { examStudentId: esId, questionId: '__WHOLE_EXAM__', fileId: 'f_dummy' },
        },
        resOwner
      );
      assert.equal(resOwner.statusCode, 200, `deleteSubmissionFile owner got ${resOwner.statusCode}: ${resOwner.body?.message}`);

      const resOther = createMockRes();
      await examSubmissionController.deleteSubmissionFile(
        {
          user: otherUser,
          params: { examStudentId: esId, questionId: '__WHOLE_EXAM__', fileId: 'f_dummy' },
        },
        resOther
      );
      assert.equal(resOther.statusCode, 403);
    }
  } finally {
    ExamStudent.findById = origEsFindById;
    ExamSubmission.findOne = origSubFindOne;
    ProctorSetting.findOne = origProctorSettingFindOne;
  }
});

// ============================================================================
// BUG-R2-02: 5 concurrent initial saveProgress calls must all return 200
// ============================================================================
test('BUG-R2-02: 5 concurrent saveProgress requests on first save handle E11000 race cleanly and preserve sealed metadata', async () => {
  const origEsFindById = ExamStudent.findById;
  const origSubFindOne = ExamSubmission.findOne;
  const origSubFindOneAndUpdate = ExamSubmission.findOneAndUpdate;
  const origProctorSettingFindOne = ProctorSetting.findOne;

  const esId = '507f1f77bcf86cd799439811';
  const sessionId = '507f1f77bcf86cd799439812';
  const ownerUserId = '507f1f77bcf86cd799439813';
  const studentDocId = '507f1f77bcf86cd799439814';

  ExamStudent.findById = () => ({
    populate: () => ({
      populate: async () => ({
        _id: esId,
        student: { _id: studentDocId, userId: ownerUserId, email: 'race@sv.edu.vn' },
        status: 'IN_EXAM',
        session: {
          _id: sessionId,
          examType: 'ONLINE_QUIZ',
          isGamifiedQuiz: true,
          startTime: new Date(Date.now() - 5 * 60 * 1000),
          endTime: new Date(Date.now() + 55 * 60 * 1000),
          durationMinutes: 60,
          proctorConfig: { enableWebcam: false },
        },
      }),
    }),
  });

  ProctorSetting.findOne = () => ({
    lean: async () => null,
  });

  // In-memory store that simulates MongoDB unique index E11000 race on concurrent first upserts
  let storedDoc = null;
  let firstInsertInFlight = false;
  let injectedDuplicates = 0;

  ExamSubmission.findOne = async () => storedDoc;
  ExamSubmission.findOneAndUpdate = async (_filter, update) => {
    if (!storedDoc) {
      if (firstInsertInFlight) {
        injectedDuplicates += 1;
        // Simulate MongoDB throwing E11000 on simultaneous upsert race
        await new Promise((r) => setTimeout(r, 5));
        const dupErr = new Error('E11000 duplicate key error collection: examguard_ai_db.examsubmissions index: examStudent_1');
        dupErr.code = 11000;
        throw dupErr;
      }
      firstInsertInFlight = true;
      await new Promise((r) => setTimeout(r, 10));
      storedDoc = {
        _id: '507f1f77bcf86cd799439819',
        ...(update.$setOnInsert || {}),
        answers: {
          ...(update.$set?.answers || {}),
          __WHOLE_EXAM__: {
            isWholeExam: true,
            files: [{ fileId: 'f1', storageName: '2026-12/CA/sealed.zip', sha256: 'abc123' }],
          },
        },
      };
      firstInsertInFlight = false;
      return storedDoc;
    }

    storedDoc = {
      ...storedDoc,
      answers: update.$set?.answers || storedDoc.answers,
    };
    return storedDoc;
  };

  try {
    const reqs = Array.from({ length: 5 }, (_, idx) => ({
      user: { _id: ownerUserId, email: 'race@sv.edu.vn', role: { name: 'student' } },
      body: { sessionStudentId: esId, answers: { [`q_${idx}`]: idx } },
    }));

    const responses = await Promise.all(
      reqs.map(async (req) => {
        const res = createMockRes();
        await examSubmissionController.saveProgress(req, res);
        return res;
      })
    );

    assert.deepEqual(
      responses.map((r) => r.statusCode),
      [200, 200, 200, 200, 200],
      'All 5 concurrent initial saveProgress calls must return HTTP 200'
    );
    assert.ok(injectedDuplicates >= 1, 'Test must exercise E11000 retry path');
    assert.ok(storedDoc.answers.__WHOLE_EXAM__, 'Retry updates must preserve sealed __WHOLE_EXAM__ metadata');
  } finally {
    ExamStudent.findById = origEsFindById;
    ExamSubmission.findOne = origSubFindOne;
    ExamSubmission.findOneAndUpdate = origSubFindOneAndUpdate;
    ProctorSetting.findOne = origProctorSettingFindOne;
  }
});

// ============================================================================
// BUG-R2-03: deleteRole blocks system/core roles with 403 & db.js backfills isSystem
// ============================================================================
test('BUG-R2-03: deleteRole returns 403 on system/core roles (including legacy inspector with isSystem: false) and db.js syncs isSystem', async () => {
  const origRoleFindById = Role.findById;
  const origRoleDelete = Role.findByIdAndDelete;
  const origRoleFindOne = Role.findOne;
  const origRoleCreate = Role.create;
  const origDemoSeedEnv = process.env.ENABLE_DEMO_SEED;

  const adminRoleId = '507f1f77bcf86cd799439821';
  const inspectorRoleId = '507f1f77bcf86cd799439822';
  const missingRoleId = '507f1f77bcf86cd799439823';
  let deleteCalled = false;

  Role.findByIdAndDelete = async () => {
    deleteCalled = true;
    return null;
  };

  try {
    // 1. Invalid ObjectId -> 400
    {
      const res = createMockRes();
      await roleController.deleteRole({ params: { id: 'not-an-id' } }, res);
      assert.equal(res.statusCode, 400);
      assert.equal(deleteCalled, false);
    }

    // 2. Non-existent role -> 404
    {
      Role.findById = async () => null;
      const res = createMockRes();
      await roleController.deleteRole({ params: { id: missingRoleId } }, res);
      assert.equal(res.statusCode, 404);
      assert.equal(deleteCalled, false);
    }

    // 3. System role admin (isSystem: true) -> 403 (NOT 500)
    {
      Role.findById = async () => ({ _id: adminRoleId, name: 'admin', isSystem: true });
      const res = createMockRes();
      await roleController.deleteRole({ params: { id: adminRoleId } }, res);
      assert.equal(res.statusCode, 403);
      assert.equal(res.body.code, 'SYSTEM_ROLE_PROTECTED');
      assert.equal(deleteCalled, false);
    }

    // 4. Legacy inspector role with isSystem: false -> STILL 403 (NOT 200 or 500)
    {
      Role.findById = async () => ({ _id: inspectorRoleId, name: 'inspector', isSystem: false });
      const res = createMockRes();
      await roleController.deleteRole({ params: { id: inspectorRoleId } }, res);
      assert.equal(res.statusCode, 403);
      assert.equal(res.body.code, 'SYSTEM_ROLE_PROTECTED');
      assert.equal(deleteCalled, false);
    }

    // 5. seedRolesAndBlueprintData backfills isSystem: true on legacy inspector without overwriting custom permissions
    {
      process.env.ENABLE_DEMO_SEED = 'false';
      const savedRoles = [];
      const legacyInspector = {
        _id: inspectorRoleId,
        name: 'inspector',
        description: '',
        permissions: ['dashboard.view', 'custom.perm'],
        isSystem: false,
        save: async function () {
          savedRoles.push({ name: this.name, isSystem: this.isSystem, permissions: [...this.permissions] });
        },
      };

      Role.findOne = async (filter) => {
        const name = typeof filter?.name === 'string' ? filter.name : null;
        if (name === 'inspector') return legacyInspector;
        if (name) return { _id: adminRoleId, name, isSystem: true, permissions: ['all'] };
        return null;
      };
      Role.create = async (doc) => doc;

      await connectDB.seedRolesAndBlueprintData();
      assert.equal(legacyInspector.isSystem, true, 'seedRolesAndBlueprintData must set isSystem = true on legacy inspector');
      assert.deepEqual(legacyInspector.permissions, ['dashboard.view', 'custom.perm'], 'Custom permissions must be preserved');
      assert.equal(savedRoles.length, 1);
    }
  } finally {
    Role.findById = origRoleFindById;
    Role.findByIdAndDelete = origRoleDelete;
    Role.findOne = origRoleFindOne;
    Role.create = origRoleCreate;
    if (origDemoSeedEnv === undefined) delete process.env.ENABLE_DEMO_SEED;
    else process.env.ENABLE_DEMO_SEED = origDemoSeedEnv;
  }
});

// ============================================================================
// BUG-R2-04: Validation / Duplicate / CastError return 400/409 (not 500)
// ============================================================================
test('BUG-R2-04: user, student, and grading endpoints return 400/409 instead of 500 on validation, duplicate, or CastError', async () => {
  const origUserFindOne = User.findOne;
  const origUserCreate = User.create;
  const origStudentFindOne = Student.findOne;
  const origSessionFindById = ExamSession.findById;
  const origPaperFindById = ExamPaper.findById;

  let userCreateCalled = false;

  try {
    // 1. POST /api/users with empty payload {} and undefined -> 400 (not 500 bcrypt error)
    {
      const resEmpty = createMockRes();
      await userController.createUser({ body: {} }, resEmpty);
      assert.equal(resEmpty.statusCode, 400);

      const resUndef = createMockRes();
      await userController.createUser({ body: undefined }, resUndef);
      assert.equal(resUndef.statusCode, 400);
    }

    // 2. POST /api/users duplicate email -> 409 (not 500)
    {
      User.findOne = async () => ({ _id: '507f1f77bcf86cd799439831', email: 'admin@examguard.edu.vn' });
      const resDup = createMockRes();
      await userController.createUser(
        { body: { email: 'admin@examguard.edu.vn', password: 'secret', fullName: 'Dup' } },
        resDup
      );
      assert.equal(resDup.statusCode, 409);
      assert.equal(resDup.body.code, 'DUPLICATE_EMAIL');
    }

    // 3. GET /api/users/not-an-id -> 400 (not 500 CastError)
    {
      const resBadId = createMockRes();
      await userController.getUserById({ params: { id: 'not-an-id' } }, resBadId);
      assert.equal(resBadId.statusCode, 400);
      assert.equal(resBadId.body.code, 'INVALID_USER_ID');
    }

    // 4. POST /api/students with ValidationError (missing studentCode) -> 400 and does NOT create orphan User
    {
      userCreateCalled = false;
      User.create = async () => {
        userCreateCalled = true;
        return { _id: '507f1f77bcf86cd799439832' };
      };
      const resBadStudent = createMockRes();
      await studentController.createStudent(
        { body: { fullName: 'No Code Student', email: 'nocode@sinhvien.edu.vn' } },
        resBadStudent
      );
      assert.equal(resBadStudent.statusCode, 400);
      assert.equal(userCreateCalled, false, 'Validation failure must not create an orphan User');
    }

    // 5. POST /api/students duplicate studentCode/email -> 409
    {
      Student.findOne = async () => ({ _id: '507f1f77bcf86cd799439833', studentCode: '2310900087' });
      const resDupStudent = createMockRes();
      await studentController.createStudent(
        { body: { studentCode: '2310900087', fullName: 'Dup SV', email: 'dup@sinhvien.edu.vn' } },
        resDupStudent
      );
      assert.equal(resDupStudent.statusCode, 409);
    }

    // 6. GET /api/students/not-an-id -> 400
    {
      const resBadStudentId = createMockRes();
      await studentController.getStudentById({ params: { id: 'not-an-id' } }, resBadStudentId);
      assert.equal(resBadStudentId.statusCode, 400);
    }

    // 7. POST /api/grading/adjust-question invalid action enum / missing acceptedAnswers / CastError -> 400 (not 500)
    {
      const validSessionId = '507f1f77bcf86cd799439834';
      const resBadAction = createMockRes();
      await gradingController.adjustQuestion(
        {
          body: {
            sessionId: validSessionId,
            questionId: '507f1f77bcf86cd799439835',
            action: 'INVALID_ENUM_ACTION',
            acceptedAnswers: [1],
          },
          user: { _id: '507f1f77bcf86cd799439836' },
        },
        resBadAction
      );
      assert.equal(resBadAction.statusCode, 400);
      assert.equal(resBadAction.body.code, 'INVALID_ADJUST_ACTION');

      const resNoAns = createMockRes();
      await gradingController.adjustQuestion(
        {
          body: {
            sessionId: validSessionId,
            questionId: '507f1f77bcf86cd799439835',
            action: 'ADD_VALID_ANSWER',
            acceptedAnswers: [],
          },
          user: { _id: '507f1f77bcf86cd799439836' },
        },
        resNoAns
      );
      assert.equal(resNoAns.statusCode, 400);

      ExamSession.findById = async () => {
        const err = new Error('Cast to ObjectId failed');
        err.name = 'CastError';
        throw err;
      };
      const resCast = createMockRes();
      await gradingController.adjustQuestion(
        {
          body: {
            sessionId: 'not-an-objectid',
            questionId: '1',
            action: 'CANCEL_QUESTION',
          },
          user: { _id: '507f1f77bcf86cd799439836' },
        },
        resCast
      );
      assert.equal(resCast.statusCode, 400);
    }
  } finally {
    User.findOne = origUserFindOne;
    User.create = origUserCreate;
    Student.findOne = origStudentFindOne;
    ExamSession.findById = origSessionFindById;
    ExamPaper.findById = origPaperFindById;
  }
});

// ============================================================================
// BUG-R2-05: FloatingProctorCamera collapses by default on mobile (< 640px)
// ============================================================================
test('BUG-R2-05: FloatingProctorCamera defaults to collapsed pill in bottom-right gutter on mobile 390x844', () => {
  const camPath = path.resolve(__dirname, '..', '..', 'src', 'pages', 'exam', 'components', 'FloatingProctorCamera.tsx');
  const src = fs.readFileSync(camPath, 'utf8');

  // 1. Initializes collapsed based on vw < 640
  assert.match(
    src,
    /useState<boolean>\(\(\)\s*=>\s*\{[\s\S]*?innerWidth[\s\S]*?vw\s*<\s*640[\s\S]*?\}\)/,
    'collapsed state must initialize to true when viewport width < 640'
  );

  // 2. Deterministic collapsed dimensions & 390x844 non-overlapping geometry check
  const cwMatch = src.match(/const\s+COLLAPSED_WIDTH\s*=\s*(\d+)/);
  const chMatch = src.match(/const\s+COLLAPSED_HEIGHT\s*=\s*(\d+)/);
  assert.ok(cwMatch && chMatch, 'COLLAPSED_WIDTH and COLLAPSED_HEIGHT constants must be defined');
  const cw = Number(cwMatch[1]);
  const ch = Number(chMatch[1]);

  const mobileX = Math.max(8, 390 - cw - 12);
  const mobileY = Math.max(72, 844 - ch - 12);
  // Right edge of "Đã lưu đám mây: Vừa mới đây" on 390x844 is ~217.6px; pill must clear both X and Y
  assert.ok(mobileX >= 218, `Expected mobile pill X >= 218 to clear save status text, got ${mobileX}`);
  assert.ok(mobileY >= 780, `Expected mobile pill Y >= 780 inside pb-24 bottom gutter, got ${mobileY}`);
  assert.ok(mobileX + cw <= 390, `Expected mobile pill right edge <= 390, got ${mobileX + cw}`);

  // 3. Auto-collapses when resizing from desktop to mobile
  assert.match(src, /prevIsMobileRef/);
  assert.match(src, /setCollapsed\(true\)/);
});
