const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const ExamViolation = require('../models/examViolation.model');
const ExamSubmission = require('../models/examSubmission.model');
const ExamPaper = require('../models/examPaper.model');
const Student = require('../models/student.model');
const Teacher = require('../models/teacher.model');
const User = require('../models/user.model');
const Role = require('../models/role.model');

const proctorController = require('../controllers/proctor.controller');
const quizArenaController = require('../controllers/quizArena.controller');
const { activeArenas } = require('../services/quizArenaSocket.service');
const gradingService = require('../services/grading.service');
const roleController = require('../controllers/role.controller');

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
// BUG-R10-01: GET /api/proctor/live/:sessionId & /statistics/:sessionId & Socket RBAC
// ============================================================================
test('BUG-R10-01: proctor live/statistics endpoints block unassigned teacher with 403 PROCTOR_NOT_ASSIGNED and allow assigned teacher / admin', async () => {
  const origSessionFindById = ExamSession.findById;
  const origStudentFind = ExamStudent.find;
  const origViolationFind = ExamViolation.find;
  const origTeacherFindOne = Teacher.findOne;

  const sessionId = '507f1f77bcf86cd799439a01';
  const assignedTeacherUserId = '507f1f77bcf86cd799439a02';
  const unassignedTeacherUserId = '507f1f77bcf86cd799439a03';
  const adminUserId = '507f1f77bcf86cd799439a04';

  const mockSession = {
    _id: sessionId,
    code: 'CA-QA-R10-RBAC',
    title: 'Ca thi kiểm thử RBAC R10',
    room: { _id: '507f1f77bcf86cd799439a05', code: 'P302', name: 'Phòng P302' },
    proctor1: { _id: assignedTeacherUserId, fullName: 'GV Phân Công', email: 'assigned@examguard.edu.vn' },
    proctor2: null,
    inspector: null,
  };

  try {
    ExamSession.findById = () => ({
      populate() {
        return this;
      },
      select() {
        return this;
      },
      lean() {
        return Promise.resolve(mockSession);
      },
      then(resolve) {
        resolve(mockSession);
      },
    });

    Teacher.findOne = () => ({
      select() {
        return this;
      },
      lean() {
        return Promise.resolve(null);
      },
    });

    ExamStudent.find = () => ({
      populate() {
        return this;
      },
      sort() {
        return Promise.resolve([]);
      },
      then(resolve) {
        resolve([]);
      },
    });

    ExamViolation.find = () => ({
      populate() {
        return this;
      },
      sort() {
        return this;
      },
      limit() {
        return Promise.resolve([]);
      },
      then(resolve) {
        resolve([]);
      },
    });

    // 1. Unassigned teacher -> 403 PROCTOR_NOT_ASSIGNED on /live/:sessionId
    {
      const res = createMockRes();
      await proctorController.getLiveRoomState(
        {
          params: { sessionId },
          user: { _id: unassignedTeacherUserId, role: 'teacher', email: 'unassigned@examguard.edu.vn' },
        },
        res
      );
      assert.equal(res.statusCode, 403);
      assert.equal(res.body.code, 'PROCTOR_NOT_ASSIGNED');
    }

    // 2. Unassigned teacher -> 403 PROCTOR_NOT_ASSIGNED on /statistics/:sessionId
    {
      const res = createMockRes();
      await proctorController.getLiveStatistics(
        {
          params: { sessionId },
          user: { _id: unassignedTeacherUserId, role: 'teacher', email: 'unassigned@examguard.edu.vn' },
        },
        res
      );
      assert.equal(res.statusCode, 403);
      assert.equal(res.body.code, 'PROCTOR_NOT_ASSIGNED');
    }

    // 3. Assigned teacher -> 200 OK on /live/:sessionId
    {
      const res = createMockRes();
      await proctorController.getLiveRoomState(
        {
          params: { sessionId },
          user: { _id: assignedTeacherUserId, role: 'teacher', email: 'assigned@examguard.edu.vn' },
        },
        res
      );
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.success, true);
      assert.equal(String(res.body.data.session._id), sessionId);
    }

    // 4. Admin / Academic -> 200 OK on /live/:sessionId
    {
      const res = createMockRes();
      await proctorController.getLiveRoomState(
        {
          params: { sessionId },
          user: { _id: adminUserId, role: 'admin', email: 'admin@examguard.edu.vn' },
        },
        res
      );
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.success, true);
    }
  } finally {
    ExamSession.findById = origSessionFindById;
    ExamStudent.find = origStudentFind;
    ExamViolation.find = origViolationFind;
    Teacher.findOne = origTeacherFindOne;
  }

  // Verify Socket.IO proctor handlers enforce canStaffAccessSession & LiveProctor renders 403 heading
  const socketSrc = readSource('server/services/socket.service.js');
  assert.match(socketSrc, /async function canStaffAccessSession/);
  assert.match(socketSrc, /const staffAllowed = await canStaffAccessSession\(socket\.user, sessionId\)/);
  assert.match(socketSrc, /PROCTOR_NOT_ASSIGNED/);

  const liveProctorSrc = readSource('src/pages/exam/LiveProctor.tsx');
  assert.match(liveProctorSrc, /roomErrorStatus === 403/);
  assert.match(liveProctorSrc, /Không có quyền giám sát ca thi này/);
});

// ============================================================================
// BUG-R10-02: QuizArena syncArenaGrades resolves User._id -> Student._id
// ============================================================================
test('BUG-R10-02: syncArenaGrades resolves User._id to Student._id, updates ExamStudent officialScore & arenaStats, and only counts matched rows', async () => {
  const origSessionFindById = ExamSession.findById;
  const origStudentFindOne = Student.findOne;
  const origUserFindById = User.findById;
  const origExamStudentUpdate = ExamStudent.findOneAndUpdate;

  const sessionId = '507f1f77bcf86cd799439a10';
  const userId = '507f1f77bcf86cd799439a11';
  const studentProfileId = '507f1f77bcf86cd799439a12';
  const unmatchedUserId = '507f1f77bcf86cd799439a13';

  let savedSession = false;
  const capturedUpdates = [];

  try {
    activeArenas.set(sessionId, {
      sessionId,
      totalQuestions: 3,
      participants: new Map([
        [
          userId,
          {
            studentId: userId, // Socket.IO stores User._id !== Student._id
            userId,
            email: 'qa10.student@sinhvien.edu.vn',
            name: 'Sinh viên QA10',
            score: 2991,
            streak: 3,
            maxStreak: 3,
            hearts: 3,
            rank: 1,
          },
        ],
        [
          unmatchedUserId,
          {
            studentId: unmatchedUserId,
            userId: unmatchedUserId,
            email: 'ghost@sinhvien.edu.vn',
            name: 'Không thuộc danh sách',
            score: 1000,
            streak: 1,
            maxStreak: 1,
            hearts: 2,
            rank: 2,
          },
        ],
      ]),
    });

    ExamSession.findById = () => ({
      populate() {
        return Promise.resolve({
          _id: sessionId,
          isGamifiedQuiz: true,
          status: 'ONGOING',
          gradingStatus: 'PENDING',
          arenaStatus: 'FINISHED',
          async save() {
            savedSession = true;
          },
        });
      },
    });

    Student.findOne = (filter) => ({
      select() {
        const clauses = filter?.$or || [];
        const matchesStudent = clauses.some(
          (c) => String(c.userId || '') === userId || String(c.email || '') === 'qa10.student@sinhvien.edu.vn'
        );
        return Promise.resolve(
          matchesStudent
            ? {
                _id: studentProfileId,
                userId,
                studentCode: 'SVQA1001',
                email: 'qa10.student@sinhvien.edu.vn',
              }
            : null
        );
      },
    });

    User.findById = () => ({
      select() {
        return Promise.resolve(null);
      },
    });

    ExamStudent.findOneAndUpdate = async (filter, update) => {
      capturedUpdates.push({ filter, update });
      const clauses = filter?.$or || [];
      const hitsStudent = clauses.some((c) => String(c.student || '') === studentProfileId);
      if (!hitsStudent) return null;
      return { _id: '507f1f77bcf86cd799439a19', student: studentProfileId, ...update.$set };
    };

    const res = createMockRes();
    await quizArenaController.syncArenaGrades({ params: { sessionId } }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(savedSession, true);
    assert.equal(res.body.syncedCount, 1, 'Should only count the 1 participant whose ExamStudent matched');
    assert.equal(capturedUpdates.length, 2);

    const matchedCall = capturedUpdates[0];
    assert.ok(
      matchedCall.filter.$or.some((c) => String(c.student || '') === studentProfileId),
      'ExamStudent update filter must include resolved Student._id'
    );
    assert.equal(matchedCall.update.$set.officialScore, 10);
    assert.equal(matchedCall.update.$set.status, 'SUBMITTED');
    assert.equal(matchedCall.update.$set['arenaStats.currentScore'], 2991);
  } finally {
    activeArenas.delete(sessionId);
    ExamSession.findById = origSessionFindById;
    Student.findOne = origStudentFindOne;
    User.findById = origUserFindById;
    ExamStudent.findOneAndUpdate = origExamStudentUpdate;
  }
});

// ============================================================================
// BUG-R10-03 & UX-GAP-R10-01: adjustQuestion syncs correctAnswers/selectionMode & recalculate durationMs
// ============================================================================
test('BUG-R10-03 & UX-GAP-R10-01: adjustQuestion ADD_VALID_ANSWER updates correctAnswers + ALTERNATIVE and recalculateSession awards full points + returns durationMs', async () => {
  const origSessionFindById = ExamSession.findById;
  const origPaperFindById = ExamPaper.findById;
  const origSubFind = ExamSubmission.find;
  const origEsUpdate = ExamStudent.findByIdAndUpdate;

  const sessionId = '507f1f77bcf86cd799439a20';
  const paperId = '507f1f77bcf86cd799439a21';
  const qId = '507f1f77bcf86cd799439a22';

  const paperDoc = {
    _id: paperId,
    questions: [
      {
        _id: qId,
        stt: 2,
        type: 'MULTIPLE_CHOICE',
        score: 4,
        correctAnswer: 0,
        correctAnswers: [0],
        selectionMode: 'SINGLE',
        scoringMode: 'ALL_OR_NOTHING',
      },
    ],
    adjustedQuestions: [],
    async save() {},
  };

  const subDoc = {
    _id: '507f1f77bcf86cd799439a23',
    examStudent: { _id: '507f1f77bcf86cd799439a24', disciplinePenalty: 'NONE' },
    answers: new Map([[qId, 2]]),
    questionResults: [
      {
        questionId: qId,
        stt: 2,
        type: 'MULTIPLE_CHOICE',
        studentAnswer: 2,
        correctAnswer: 0,
        isCorrect: false,
        scoreEarned: 0,
        maxScore: 4,
      },
    ],
    async save() {},
  };

  let lastEsUpdate = null;

  try {
    ExamSession.findById = async () => ({
      _id: sessionId,
      examPaper: paperId,
      gradingStatus: 'REVIEWING',
    });
    ExamPaper.findById = async () => paperDoc;
    ExamSubmission.find = () => ({
      populate() {
        return Promise.resolve([subDoc]);
      },
    });
    ExamStudent.findByIdAndUpdate = async (_id, payload) => {
      lastEsUpdate = payload;
      return payload;
    };

    // 1. ADD_VALID_ANSWER ([2]) on SINGLE question with correctAnswers: [0]
    const adj = await gradingService.adjustQuestion({
      sessionId,
      questionId: qId,
      action: 'ADD_VALID_ANSWER',
      acceptedAnswers: [2],
      reason: 'Công nhận thêm đáp án C',
    });

    assert.deepEqual(paperDoc.questions[0].correctAnswer, [0, 2]);
    assert.deepEqual(paperDoc.questions[0].correctAnswers, [0, 2]);
    assert.equal(paperDoc.questions[0].selectionMode, 'ALTERNATIVE');
    assert.deepEqual(adj.question.correctAnswers, [0, 2]);
    assert.equal(adj.question.selectionMode, 'ALTERNATIVE');

    // 2. recalculateSession awards full 4 points to student who picked 2 and returns durationMs + processingTimeMs
    const recalc = await gradingService.recalculateSession(sessionId);
    assert.equal(recalc.updatedCount, 1);
    assert.equal(recalc.newAverageScore, 4);
    assert.equal(subDoc.questionResults[0].isCorrect, true);
    assert.equal(subDoc.questionResults[0].scoreEarned, 4);
    assert.deepEqual(subDoc.questionResults[0].correctAnswer, [0, 2]);
    assert.equal(lastEsUpdate.officialScore, 4);
    assert.equal(typeof recalc.durationMs, 'number');
    assert.equal(recalc.processingTimeMs, recalc.durationMs);

    // 3. REPLACE_ANSWER updates both correctAnswer and correctAnswers
    await gradingService.adjustQuestion({
      sessionId,
      questionId: qId,
      action: 'REPLACE_ANSWER',
      acceptedAnswers: [2],
      reason: 'Đổi đáp án chuẩn sang C',
    });
    assert.equal(paperDoc.questions[0].correctAnswer, 2);
    assert.deepEqual(paperDoc.questions[0].correctAnswers, [2]);
    assert.equal(paperDoc.questions[0].selectionMode, 'SINGLE');
  } finally {
    ExamSession.findById = origSessionFindById;
    ExamPaper.findById = origPaperFindById;
    ExamSubmission.find = origSubFind;
    ExamStudent.findByIdAndUpdate = origEsUpdate;
  }

  const gradingReviewSrc = readSource('src/pages/exam/GradingReview.tsx');
  assert.match(gradingReviewSrc, /res\.data\.durationMs \?\? res\.data\.processingTimeMs \?\? 0/);
});

// ============================================================================
// BUG-R10-04: Students.tsx Grid View & List View both pass full KYC props
// ============================================================================
test('BUG-R10-04: Students.tsx uses unified handleOpenStudentFaceModal with userId/isFaceKyc/isFaceRegistered/facePhoto in both Grid and List views', () => {
  const studentsSrc = readSource('src/pages/Students.tsx');
  assert.match(studentsSrc, /const handleOpenStudentFaceModal = \(student: any/);

  // Only 1 object-literal setSelectedStudentForFace({...}) inside the unified helper
  const rawObjectCalls = studentsSrc.match(/setSelectedStudentForFace\(\{/g) || [];
  assert.equal(rawObjectCalls.length, 1, 'Expected all Grid and List buttons to share handleOpenStudentFaceModal');

  const helperInvocations = studentsSrc.match(/handleOpenStudentFaceModal\(student,\s*isKyc\)/g) || [];
  assert.ok(helperInvocations.length >= 5, 'Expected Grid view (2 buttons) + List view (3 buttons) to invoke handleOpenStudentFaceModal');
});

// ============================================================================
// BUG-R10-05: DELETE /api/roles/:id blocks custom roles assigned to users with 409 ROLE_IN_USE
// ============================================================================
test('BUG-R10-05: deleteRole returns 409 ROLE_IN_USE when custom role is assigned to users, and 200 with Vietnamese message when unused', async () => {
  const origRoleFindById = Role.findById;
  const origRoleDelete = Role.findByIdAndDelete;
  const origUserCount = User.countDocuments;

  const customRoleId = '507f1f77bcf86cd799439a30';
  let deleteCalled = false;

  try {
    Role.findById = async () => ({ _id: customRoleId, name: 'qa10_custom_role', isSystem: false });
    Role.findByIdAndDelete = async () => {
      deleteCalled = true;
      return { _id: customRoleId };
    };

    // 1. Custom role with active users -> 409 ROLE_IN_USE
    User.countDocuments = async () => 2;
    {
      const res = createMockRes();
      await roleController.deleteRole({ params: { id: customRoleId } }, res);
      assert.equal(res.statusCode, 409);
      assert.equal(res.body.code, 'ROLE_IN_USE');
      assert.match(res.body.message, /Không thể xóa vai trò/);
      assert.equal(deleteCalled, false);
    }

    // 2. Custom role with 0 users -> 200 OK with Vietnamese message
    User.countDocuments = async () => 0;
    {
      const res = createMockRes();
      await roleController.deleteRole({ params: { id: customRoleId } }, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.success, true);
      assert.equal(res.body.message, 'Đã xóa vai trò thành công!');
      assert.equal(deleteCalled, true);
    }
  } finally {
    Role.findById = origRoleFindById;
    Role.findByIdAndDelete = origRoleDelete;
    User.countDocuments = origUserCount;
  }
});
