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
