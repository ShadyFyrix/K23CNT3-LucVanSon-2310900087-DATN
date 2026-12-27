const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.NODE_ENV = 'test';

const jwtConfig = require('../configs/jwt');
const authMiddleware = require('../middlewares/authMiddleware');
const { requireStaffOrAdmin, enforceProctorTimeWindow } = require('../middlewares/examAuth.middleware');
const proctorService = require('../services/proctor.service');
const gradingService = require('../services/grading.service');

const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const ExamViolation = require('../models/examViolation.model');
const ExamSubmission = require('../models/examSubmission.model');
const ExamPaper = require('../models/examPaper.model');
const User = require('../models/user.model');
const TokenBlacklist = require('../models/tokenBlacklist.model');
const faceAiService = require('../services/faceAi.service');
const socketService = require('../services/socket.service');

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

test('authMiddleware rejects forged/tampered tokens and enforces GET-only query tokens', async () => {
  const validUid = '507f1f77bcf86cd799439011';
  const validToken = jwt.sign({ id: validUid, email: 'sv@edu.vn', role: 'student' }, jwtConfig.secret, { expiresIn: '1h' });
  const badSigToken = jwt.sign({ id: validUid, role: 'admin' }, 'wrong_attacker_secret', { expiresIn: '1h' });
  const unsignedFake = `${Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')}.${Buffer.from(JSON.stringify({ id: validUid, role: 'admin' })).toString('base64url')}.`;

  const origFindById = User.findById;
  const origBlacklistFind = TokenBlacklist.findOne;
  User.findById = () => ({
    populate: () => ({
      populate: async () => ({ _id: validUid, email: 'sv@edu.vn', status: 'active', role: { name: 'student' } }),
    }),
  });
  TokenBlacklist.findOne = () => ({ lean: async () => null });

  try {
    // 1. Rejects wrong secret signature (old jwt.decode fallback must be gone)
    {
      const req = { headers: { authorization: `Bearer ${badSigToken}` }, method: 'GET', query: {} };
      const res = createMockRes();
      let nextCalled = false;
      await authMiddleware(req, res, () => { nextCalled = true; });
      assert.equal(nextCalled, false);
      assert.equal(res.statusCode, 401);
    }

    // 2. Rejects unsigned alg:none fake token
    {
      const req = { headers: { authorization: `Bearer ${unsignedFake}` }, method: 'GET', query: {} };
      const res = createMockRes();
      let nextCalled = false;
      await authMiddleware(req, res, () => { nextCalled = true; });
      assert.equal(nextCalled, false);
      assert.equal(res.statusCode, 401);
    }

    // 3. Accepts valid ?token= ONLY on GET (for CCTV stream img tags)
    {
      const req = { headers: {}, method: 'GET', query: { token: validToken } };
      const res = createMockRes();
      let nextCalled = false;
      await authMiddleware(req, res, () => { nextCalled = true; });
      assert.equal(nextCalled, true);
      assert.equal(req.user._id, validUid);
    }

    // 4. Rejects ?token= on POST requests
    {
      const req = { headers: {}, method: 'POST', query: { token: validToken } };
      const res = createMockRes();
      let nextCalled = false;
      await authMiddleware(req, res, () => { nextCalled = true; });
      assert.equal(nextCalled, false);
      assert.equal(res.statusCode, 401);
    }
  } finally {
    User.findById = origFindById;
    TokenBlacklist.findOne = origBlacklistFind;
  }
});

test('examAuth.middleware RBAC and RULE-SEC-03 proctor time window', async () => {
  // 1. requireStaffOrAdmin blocks student and permits teacher/admin
  {
    const req = { user: { id: 's1', role: 'student' } };
    const res = createMockRes();
    let nextCalled = false;
    requireStaffOrAdmin(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'FORBIDDEN_ROLE');
  }

  {
    const req = { user: { id: 't1', role: 'teacher' } };
    const res = createMockRes();
    let nextCalled = false;
    requireStaffOrAdmin(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
  }

  // 2. enforceProctorTimeWindow blocks teacher outside [startTime - 15m, endTime + 15m], allows inside, exempts admin
  const origFindById = ExamSession.findById;
  try {
    const expiredStart = new Date(Date.now() - 3 * 60 * 60 * 1000);
    const expiredEnd = new Date(Date.now() - 60 * 60 * 1000);
    ExamSession.findById = () => ({
      select: async () => ({ _id: 'sess1', startTime: expiredStart, endTime: expiredEnd }),
    });

    const reqTeacher = { user: { id: 't1', role: 'teacher' }, params: { sessionId: 'sess1' } };
    const resTeacher = createMockRes();
    let teacherNext = false;
    await enforceProctorTimeWindow(reqTeacher, resTeacher, () => { teacherNext = true; });
    assert.equal(teacherNext, false);
    assert.equal(resTeacher.statusCode, 403);
    assert.equal(resTeacher.body.code, 'PROCTOR_WINDOW_CLOSED');

    const reqAdmin = { user: { id: 'a1', role: 'admin' }, params: { sessionId: 'sess1' } };
    const resAdmin = createMockRes();
    let adminNext = false;
    await enforceProctorTimeWindow(reqAdmin, resAdmin, () => { adminNext = true; });
    assert.equal(adminNext, true);

    const activeStart = new Date(Date.now() - 10 * 60 * 1000);
    const activeEnd = new Date(Date.now() + 50 * 60 * 1000);
    ExamSession.findById = () => ({
      select: async () => ({ _id: 'sess1', startTime: activeStart, endTime: activeEnd }),
    });
    const resActiveTeacher = createMockRes();
    let activeNext = false;
    await enforceProctorTimeWindow(reqTeacher, resActiveTeacher, () => { activeNext = true; });
    assert.equal(activeNext, true);
  } finally {
    ExamSession.findById = origFindById;
  }
});

test('proctorService.verifyCheckIn fails closed on non-KYC / AI mismatch and locks at 3 attempts; forceCheckIn audits & sets mode', async () => {
  const origFindById = ExamStudent.findById;
  const origViolCreate = ExamViolation.create;
  const origVerifyFace = faceAiService.verifyFace;
  const origExtractEmb = faceAiService.extractEmbedding;
  const origEmitBroadcast = socketService.emitRoomBroadcast;
  const origEmitStudent = socketService.emitStudentUpdate;

  const createdViolations = [];
  ExamViolation.create = async (doc) => {
    const saved = { _id: `viol_${createdViolations.length + 1}`, ...doc };
    createdViolations.push(saved);
    return saved;
  };
  socketService.emitRoomBroadcast = () => {};
  socketService.emitStudentUpdate = () => {};

  try {
    // 1. Non-KYC student must be rejected strictly (KYC_REQUIRED)
    const nonKycStudent = {
      _id: 'es1',
      status: 'ASSIGNED',
      checkInAttemptCount: 0,
      isCheckInLocked: false,
      candidateCode: 'CA-001',
      session: { _id: 'sess1', proctorConfig: { enableFaceCheckIn: true, maxCheckInAttempts: 3 } },
      student: { _id: 'st1', studentCode: '2310900087', isFaceKyc: false, faceEmbedding: [] },
      save: async () => {},
    };
    ExamStudent.findById = () => ({
      populate: () => ({
        populate: async () => nonKycStudent,
      }),
    });

    await assert.rejects(
      () => proctorService.verifyCheckIn({ sessionStudentId: 'es1', imageBuffer: Buffer.from('img') }),
      (err) => err.status === 403 && err.code === 'KYC_REQUIRED'
    );

    // 2. KYC student failing 3 times locks gate at attempt 3 and rejects even on AI outage
    const kycStudent = {
      _id: 'es2',
      status: 'ASSIGNED',
      checkInAttemptCount: 2,
      isCheckInLocked: false,
      candidateCode: 'CA-002',
      seatRow: 1,
      seatCol: 2,
      session: { _id: 'sess1', proctorConfig: { enableFaceCheckIn: true, maxCheckInAttempts: 3 } },
      student: { _id: 'st2', fullName: 'Test SV', studentCode: '2310900099', isFaceKyc: true },
      save: async () => {},
    };
    ExamStudent.findById = () => ({
      populate: () => ({
        populate: async () => kycStudent,
      }),
    });
    faceAiService.verifyFace = async () => ({ matched: false, verified: false, similarity: 0.35, reason_code: 'FACE_MISMATCH' });

    await assert.rejects(
      () => proctorService.verifyCheckIn({ sessionStudentId: 'es2', imageBuffer: Buffer.from('img') }),
      (err) => err.status === 403 && err.code === 'CHECKIN_LOCKED' && err.isCheckInLocked === true
    );
    assert.equal(kycStudent.isCheckInLocked, true);
    assert.equal(kycStudent.checkInAttemptCount, 3);
    assert.equal(createdViolations.some((v) => v.type === 'CHECKIN_LOCKED'), true);

    // 3. Force Check-in unlocks desk, extracts Session Anchor embedding, sets monitor mode, and writes audit
    faceAiService.extractEmbedding = async () => ({ success: true, embedding: [0.1, 0.2, 0.3] });
    const forceRes = await proctorService.forceCheckIn({
      examStudentId: 'es2',
      proctorUserId: 'teacher_1',
      reasonCategory: 'LIGHTING_FAIL',
      biometricMonitorMode: 'SESSION_ANCHOR_1_TO_1',
      reason: 'Confirmed student ID card in person',
      imageBuffer: Buffer.from('snapshot'),
    });

    assert.equal(forceRes.verified, true);
    assert.equal(forceRes.biometricMonitorMode, 'SESSION_ANCHOR_1_TO_1');
    assert.equal(kycStudent.isCheckInLocked, false);
    assert.equal(kycStudent.status, 'IN_EXAM');
    assert.deepEqual(kycStudent.sessionAnchorEmbedding, [0.1, 0.2, 0.3]);
    assert.equal(createdViolations.some((v) => v.type === 'FORCE_CHECKIN_OVERRIDE' && v.penalty === 0), true);
  } finally {
    ExamStudent.findById = origFindById;
    ExamViolation.create = origViolCreate;
    faceAiService.verifyFace = origVerifyFace;
    faceAiService.extractEmbedding = origExtractEmb;
    socketService.emitRoomBroadcast = origEmitBroadcast;
    socketService.emitStudentUpdate = origEmitStudent;
  }
});

test('gradingService enforces RULE-SEC-02 blind masking and applyDiscipline math without touching trustScore', async () => {
  const origSessionFind = ExamSession.findById;
  const origPaperFind = ExamPaper.findById;
  const origStudentFind = ExamStudent.find;
  const origStudentFindById = ExamStudent.findById;
  const origSubFind = ExamSubmission.find;

  try {
    const validSessId = '507f1f77bcf86cd799439022';
    let curGradingStatus = 'AUTO_GRADED';
    ExamSession.findById = () => ({
      populate: () => ({
        populate: () => ({
          populate: async () => ({
            _id: validSessId,
            code: 'CA-01',
            title: 'Midterm',
            examPaper: { _id: 'paper1', questions: [] },
            gradingStatus: curGradingStatus,
          }),
        }),
      }),
    });
    ExamPaper.findById = async () => ({ _id: 'paper1', questions: [] });
    ExamSubmission.find = async () => [];
    ExamStudent.find = () => ({
      populate: () => ({
        sort: async () => [
          {
            _id: 'es1',
            blindCode: 'PHACH_112233',
            candidateCode: 'CA-01-001',
            status: 'SUBMITTED',
            trustScore: 70,
            autoGradeScore: 8.0,
            adjustedScore: 8.0,
            officialScore: null,
            student: { fullName: 'Nguyen Van A', studentCode: '2310900087' },
          },
        ],
      }),
    });

    // 1. Before APPROVED -> must mask studentName & studentCode with blindCode
    const maskedWs = await gradingService.getReviewWorkspace(validSessId);
    assert.equal(maskedWs.session.isIdentityRevealed, false);
    assert.equal(maskedWs.students[0].studentName.includes('PHACH_112233'), true);
    assert.equal(maskedWs.students[0].studentCode, 'PHACH_112233');

    // 2. After APPROVED -> real identity revealed
    curGradingStatus = 'APPROVED';
    const revealedWs = await gradingService.getReviewWorkspace(validSessId);
    assert.equal(revealedWs.session.isIdentityRevealed, true);
    assert.equal(revealedWs.students[0].studentName, 'Nguyen Van A');
    assert.equal(revealedWs.students[0].studentCode, '2310900087');

    // 3. applyDiscipline separates exam score deduction from trustScore
    const mockEs = {
      _id: 'es1',
      blindCode: 'PHACH_112233',
      status: 'SUBMITTED',
      autoGradeScore: 8.0,
      adjustedScore: 8.0,
      trustScore: 75,
      session: { gradingStatus: 'AUTO_GRADED' },
      save: async () => {},
    };
    ExamStudent.findById = () => ({
      populate: async () => mockEs,
    });

    const d25 = await gradingService.applyDiscipline({ examStudentId: 'es1', disciplinePenalty: 'REPRIMAND_25' });
    assert.equal(d25.adjustedScore, 6.0);
    assert.equal(mockEs.trustScore, 75);

    const d50 = await gradingService.applyDiscipline({ examStudentId: 'es1', disciplinePenalty: 'WARNING_50' });
    assert.equal(d50.adjustedScore, 4.0);
    assert.equal(mockEs.trustScore, 75);

    const d0 = await gradingService.applyDiscipline({ examStudentId: 'es1', disciplinePenalty: 'SUSPENSION_0' });
    assert.equal(d0.adjustedScore, 0);
    assert.equal(mockEs.status, 'SUSPENDED');
    assert.equal(mockEs.trustScore, 75);
  } finally {
    ExamSession.findById = origSessionFind;
    ExamPaper.findById = origPaperFind;
    ExamStudent.find = origStudentFind;
    ExamStudent.findById = origStudentFindById;
    ExamSubmission.find = origSubFind;
  }
});

test('adminMiddleware blocks non-admin users even with role.isSystem=true', () => {
  const adminMiddleware = require('../middlewares/adminMiddleware');

  // Student with isSystem: true must be blocked (previously bypassed!)
  {
    const req = { user: { _id: 's1', role: { name: 'student', isSystem: true, permissions: ['exam.take'] } } };
    const res = createMockRes();
    let nextCalled = false;
    adminMiddleware(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
  }

  // Real admin must pass
  {
    const req = { user: { _id: 'a1', role: { name: 'admin', isSystem: true, permissions: ['all'] } } };
    const res = createMockRes();
    let nextCalled = false;
    adminMiddleware(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
  }
});

test('authMiddleware enforces CCTV-only query tokens and cctv_stream ticket scope', async () => {
  const validUid = '507f1f77bcf86cd799439011';
  const normalToken = jwt.sign({ id: validUid, role: 'teacher' }, jwtConfig.secret, { algorithm: 'HS256', expiresIn: '1h' });
  const cctvTicket = jwt.sign({ id: validUid, scope: 'cctv_stream' }, jwtConfig.secret, { algorithm: 'HS256', expiresIn: '60s' });

  const origFindById = User.findById;
  const origBlacklistFind = TokenBlacklist.findOne;
  User.findById = () => ({
    populate: () => ({
      populate: async () => ({ _id: validUid, email: 'gv@edu.vn', status: 'active', role: { name: 'teacher' } }),
    }),
  });
  TokenBlacklist.findOne = () => ({ lean: async () => null });

  try {
    // ?token= rejected on non-CCTV GET route
    {
      const req = { headers: {}, method: 'GET', originalUrl: '/api/users', query: { token: normalToken } };
      const res = createMockRes();
      let nextCalled = false;
      await authMiddleware(req, res, () => { nextCalled = true; });
      assert.equal(nextCalled, false);
      assert.equal(res.statusCode, 401);
    }

    // cctv_stream ticket rejected on non-CCTV API even via Authorization Bearer
    {
      const req = { headers: { authorization: `Bearer ${cctvTicket}` }, method: 'GET', originalUrl: '/api/users', query: {} };
      const res = createMockRes();
      let nextCalled = false;
      await authMiddleware(req, res, () => { nextCalled = true; });
      assert.equal(nextCalled, false);
      assert.equal(res.statusCode, 403);
      assert.equal(res.body.code, 'INVALID_TOKEN_SCOPE');
    }

    // cctv_stream ticket accepted on /api/proctor/cctv/stream/:cameraId
    {
      const req = { headers: {}, method: 'GET', originalUrl: '/api/proctor/cctv/stream/CAM1?overlay=1', query: { token: cctvTicket } };
      const res = createMockRes();
      let nextCalled = false;
      await authMiddleware(req, res, () => { nextCalled = true; });
      assert.equal(nextCalled, true);
    }
  } finally {
    User.findById = origFindById;
    TokenBlacklist.findOne = origBlacklistFind;
  }
});

test('examSubmissionController.getStudentExamResult blocks ?asLecturer=true escalation for students', async () => {
  const examSubmissionController = require('../controllers/examSubmission.controller');
  const origEsFindById = ExamStudent.findById;
  const origSessFindById = ExamSession.findById;
  const origSubFindOne = ExamSubmission.findOne;

  const validEsId = '507f1f77bcf86cd799439031';
  const validUserId = '507f1f77bcf86cd799439032';

  try {
    ExamStudent.findById = () => ({
      populate: () => ({
        populate: async () => ({
          _id: validEsId,
          user: validUserId,
          candidateCode: 'CA-001',
          trustScore: 95,
          status: 'SUBMITTED',
          session: { _id: '507f1f77bcf86cd799439033' },
          student: { _id: '507f1f77bcf86cd799439034', userId: validUserId, email: 'sv@edu.vn', fullName: 'SV Test' }
        })
      })
    });
    ExamSession.findById = () => ({
      populate: () => ({
        populate: async () => ({
          _id: '507f1f77bcf86cd799439033',
          code: 'CA-01',
          title: 'Final Exam',
          gradingStatus: 'AUTO_GRADED',
          subject: { name: 'CS101' },
          examPaper: { questions: [{ _id: 'q1', stt: 1, type: 'MULTIPLE_CHOICE', correctAnswer: 2, score: 1 }] }
        })
      })
    });
    ExamSubmission.findOne = async () => ({ totalCorrect: 1, totalWrong: 0, questionResults: [] });

    const req = {
      params: { sessionStudentId: validEsId },
      query: { asLecturer: 'true' },
      user: { _id: validUserId, email: 'sv@edu.vn', role: { name: 'student' } }
    };
    const res = createMockRes();
    await examSubmissionController.getStudentExamResult(req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.isPublished, false);
    assert.equal(res.body.asLecturer, false);
    assert.equal(res.body.data, undefined);
  } finally {
    ExamStudent.findById = origEsFindById;
    ExamSession.findById = origSessFindById;
    ExamSubmission.findOne = origSubFindOne;
  }
});

test('examService.submitExam rejects ASSIGNED/SUSPENDED statuses and hides scores when unpublished', async () => {
  const examService = require('../services/exam.service');
  const origEsFindById = ExamStudent.findById;
  const origEsFindOneAndUpdate = ExamStudent.findOneAndUpdate;
  const origSessFindById = ExamSession.findById;
  const origPaperFindById = ExamPaper.findById;
  const origSubFindOne = ExamSubmission.findOne;

  try {
    // 1. ASSIGNED student cannot submit without check-in
    ExamStudent.findById = () => ({
      populate: async () => ({ _id: 'es_assigned', status: 'ASSIGNED', session: { _id: 's1' } })
    });
    await assert.rejects(
      () => examService.submitExam('es_assigned', {}),
      (err) => err.status === 403
    );

    // 2. SUSPENDED student cannot submit
    ExamStudent.findById = () => ({
      populate: async () => ({ _id: 'es_susp', status: 'SUSPENDED', session: { _id: 's1' } })
    });
    await assert.rejects(
      () => examService.submitExam('es_susp', {}),
      (err) => err.status === 403
    );

    // 3. Valid IN_EXAM student submits during window -> scores hidden before PUBLISHED
    const activeEs = {
      _id: 'es_ok',
      status: 'IN_EXAM',
      student: 'st_ok',
      trustScore: 95,
      disciplinePenalty: 'REPRIMAND_25',
      session: { _id: 's_ok' },
      save: async () => {}
    };
    ExamStudent.findById = () => ({ populate: async () => activeEs });
    ExamStudent.findOneAndUpdate = async () => activeEs;
    ExamSession.findById = async () => ({
      _id: 's_ok',
      examPaper: 'p_ok',
      gradingStatus: 'NOT_GRADED',
      startTime: new Date(Date.now() - 10 * 60000),
      endTime: new Date(Date.now() + 30 * 60000),
      durationMinutes: 60
    });
    ExamPaper.findById = async () => ({
      _id: 'p_ok',
      questions: [{ _id: 'q1', stt: 1, type: 'MULTIPLE_CHOICE', correctAnswer: 1, score: 10 }]
    });
    const mockSub = { answers: {}, save: async () => {} };
    ExamSubmission.findOne = async () => mockSub;

    const result = await examService.submitExam('es_ok', { q1: 1 });
    assert.equal(result.success, true);
    assert.equal(result.autoGradeTotal, undefined);
    assert.equal(activeEs.autoGradeScore, 10);
    assert.equal(activeEs.adjustedScore, 7.5);
  } finally {
    ExamStudent.findById = origEsFindById;
    ExamStudent.findOneAndUpdate = origEsFindOneAndUpdate;
    ExamSession.findById = origSessFindById;
    ExamPaper.findById = origPaperFindById;
    ExamSubmission.findOne = origSubFindOne;
  }
});

test('enforceProctorTimeWindow resolves session from req.body.sessionStudentId and fails closed on missing', async () => {
  const origEsFindById = ExamStudent.findById;
  const origSessFindById = ExamSession.findById;

  try {
    // Missing session reference -> fail closed 404
    {
      const req = { user: { _id: 't1', role: { name: 'teacher' } }, params: {}, body: {}, query: {} };
      const res = createMockRes();
      let nextCalled = false;
      await enforceProctorTimeWindow(req, res, () => { nextCalled = true; });
      assert.equal(nextCalled, false);
      assert.equal(res.statusCode, 404);
    }

    // Body sessionStudentId resolves to expired session -> 403 PROCTOR_WINDOW_CLOSED
    ExamStudent.findById = () => ({
      populate: async () => ({
        session: {
          _id: '507f1f77bcf86cd799439041',
          startTime: new Date(Date.now() - 4 * 3600000),
          endTime: new Date(Date.now() - 2 * 3600000),
          proctor1: 't1'
        }
      })
    });

    const req = {
      user: { _id: 't1', role: { name: 'teacher' } },
      params: {},
      body: { sessionStudentId: '507f1f77bcf86cd799439042' },
      query: {}
    };
    const res = createMockRes();
    let nextCalled = false;
    await enforceProctorTimeWindow(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'PROCTOR_WINDOW_CLOSED');
  } finally {
    ExamStudent.findById = origEsFindById;
    ExamSession.findById = origSessFindById;
  }
});

test('codeRunnerService isolates JS in child process with scrubbed env and enforces limits', async () => {
  const codeRunnerService = require('../services/codeRunner.service');
  const prevSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'TOP_SECRET_SHOULD_NOT_LEAK_12345';

  try {
    // 1. Attempt to read process.env.JWT_SECRET inside JS submission must see empty/undefined
    const envRes = await codeRunnerService.runCodeTests({
      code: 'console.log(process.env.JWT_SECRET || "CLEAN")',
      language: 'javascript',
      testCases: [{ input: '', expectedOutput: 'CLEAN' }]
    });
    assert.equal(envRes.success, true);
    assert.equal(envRes.allPassed, true);
    assert.equal(envRes.results[0].actual, 'CLEAN');

    // 2. Normal JS function auto-invocation still works
    const fnRes = await codeRunnerService.runCodeTests({
      code: 'function add(a, b) { return a + b; }',
      language: 'javascript',
      testCases: [{ input: '3, 4', expectedOutput: '7' }]
    });
    assert.equal(fnRes.allPassed, true);

    // 3. Rejects oversized code (> 64KB)
    const bigRes = await codeRunnerService.runCodeTests({
      code: 'a'.repeat(70 * 1024),
      language: 'javascript',
      testCases: [{ input: '', expectedOutput: '' }]
    });
    assert.equal(bigRes.success, false);

    // 4. Rejects > 20 test cases
    const manyTcs = Array.from({ length: 21 }, () => ({ input: '', expectedOutput: '' }));
    const tcRes = await codeRunnerService.runCodeTests({
      code: 'console.log("")',
      language: 'javascript',
      testCases: manyTcs
    });
    assert.equal(tcRes.success, false);
  } finally {
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
  }
});

test('gradingService.recalculateSession preserves disciplinePenalty and blocks after APPROVED', async () => {
  const origSessFindById = ExamSession.findById;
  const origPaperFindById = ExamPaper.findById;
  const origSubFind = ExamSubmission.find;
  const origEsUpdate = ExamStudent.findByIdAndUpdate;

  try {
    // 1. Blocked once APPROVED
    ExamSession.findById = async () => ({ _id: 's_app', gradingStatus: 'APPROVED', examPaper: 'p1' });
    await assert.rejects(
      () => gradingService.recalculateSession('s_app'),
      (err) => err.status === 400
    );

    // 2. Preserves WARNING_50 (-50%) multiplier when recalculating during REVIEWING
    ExamSession.findById = async () => ({ _id: 's_rev', gradingStatus: 'REVIEWING', examPaper: 'p1' });
    ExamPaper.findById = async () => ({
      _id: 'p1',
      questions: [{ _id: 'q1', stt: 1, type: 'MULTIPLE_CHOICE', correctAnswer: 0, score: 10 }]
    });
    const subDoc = {
      answers: { q1: 0 },
      questionResults: [{ questionId: 'q1', isCorrect: false, scoreEarned: 0 }],
      examStudent: { _id: 'es_warn', disciplinePenalty: 'WARNING_50' },
      save: async () => {}
    };
    ExamSubmission.find = () => ({ populate: async () => [subDoc] });

    let capturedUpdate = null;
    ExamStudent.findByIdAndUpdate = async (_id, payload) => {
      capturedUpdate = payload;
    };

    const recalcRes = await gradingService.recalculateSession('s_rev');
    assert.equal(recalcRes.updatedCount, 1);
    assert.equal(subDoc.autoGradeTotal, 10);
    assert.equal(capturedUpdate.autoGradeScore, 10);
    assert.equal(capturedUpdate.adjustedScore, 5);
    assert.equal(capturedUpdate.officialScore, 5);
  } finally {
    ExamSession.findById = origSessFindById;
    ExamPaper.findById = origPaperFindById;
    ExamSubmission.find = origSubFind;
    ExamStudent.findByIdAndUpdate = origEsUpdate;
  }
});

test('inputSanitizeMiddleware strips Mongo operators in body and rejects operator objects in Express 5 req.query', () => {
  const { inputSanitizeMiddleware } = require('../middlewares/inputSanitize.middleware');

  // 1. Body sanitization mutates in place and strips $ne / __proto__
  {
    const req = { body: { email: { $ne: '' }, safe: 'ok' }, params: {}, query: {} };
    const res = createMockRes();
    let nextCalled = false;
    inputSanitizeMiddleware(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(req.body.email.$ne, undefined);
    assert.equal(req.body.safe, 'ok');
  }

  // 2. Getter-only Express 5 req.query with $gt returns 400 cleanly without TypeError
  {
    const req = { body: {}, params: {} };
    Object.defineProperty(req, 'query', {
      get: () => ({ role: { $gt: '' } }),
      enumerable: true
    });
    const res = createMockRes();
    let nextCalled = false;
    inputSanitizeMiddleware(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 400);
  }
});

test('proctorService.applyAtomicTrustDelta uses atomic aggregation pipeline findOneAndUpdate', async () => {
  const origFindOneAndUpdate = ExamStudent.findOneAndUpdate;
  let captured = null;
  ExamStudent.findOneAndUpdate = async (filter, pipeline, opts) => {
    captured = { filter, pipeline, opts };
    return { _id: filter._id, trustScore: 85, status: 'IN_EXAM' };
  };
  try {
    const out = await proctorService.applyAtomicTrustDelta('es_atomic_1', {
      delta: -15,
      suspThresh: 50,
      autoSuspendOnZero: true,
    });
    assert.equal(out.trustScore, 85);
    assert.equal(Array.isArray(captured.pipeline), true);
    assert.equal(captured.pipeline.length, 2);
    assert.equal(captured.opts.returnDocument, 'after');
    assert.equal(captured.opts.updatePipeline, true, 'Mongoose y\u00eau c\u1ea7u updatePipeline:true cho update d\u1ea1ng pipeline');
  } finally {
    ExamStudent.findOneAndUpdate = origFindOneAndUpdate;
  }
});

test('examSubmissionController.saveProgress returns 428 PROCTOR_TELEMETRY_STALE when camera heartbeat is blocked > 45s', async () => {
  const examSubmissionController = require('../controllers/examSubmission.controller');
  const origFindById = ExamStudent.findById;
  const validId = '507f1f77bcf86cd799439022';

  ExamStudent.findById = () => ({
    populate: () => ({
      populate: async () => ({
        _id: validId,
        user: 'stu_u1',
        student: { _id: 'stu_doc1', user: 'stu_u1' },
        status: 'IN_EXAM',
        biometricMonitorMode: 'KYC_1_TO_1',
        lastProctorFrameAt: new Date(Date.now() - 65_000),
        proctorOverrideUntil: null,
        session: {
          _id: 'sess_1',
          examType: 'ONLINE_EXAM',
          isGamifiedQuiz: false,
          startTime: new Date(Date.now() - 10 * 60_000),
          endTime: new Date(Date.now() + 50 * 60_000),
          durationMinutes: 60,
          proctorConfig: { enableWebcam: true },
        },
      }),
    }),
  });

  try {
    const req = {
      user: { _id: 'stu_u1', role: { name: 'student' } },
      body: { sessionStudentId: validId, answers: { q1: 'A' } },
    };
    const res = createMockRes();
    await examSubmissionController.saveProgress(req, res);
    assert.equal(res.statusCode, 428);
    assert.equal(res.body.code, 'PROCTOR_TELEMETRY_STALE');
  } finally {
    ExamStudent.findById = origFindById;
  }
});
