const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'qa_round3_test_jwt_secret_123456';

const Teacher = require('../models/teacher.model');
const Student = require('../models/student.model');
const User = require('../models/user.model');
const Course = require('../models/course.model');
const ClassModel = require('../models/class.model');
const ExamRoom = require('../models/examRoom.model');
const ExamStudent = require('../models/examStudent.model');
const ExamPaper = require('../models/examPaper.model');
const ExamSubmission = require('../models/examSubmission.model');

const teacherController = require('../controllers/teacher.controller');
const studentController = require('../controllers/student.controller');
const userController = require('../controllers/user.controller');
const courseController = require('../controllers/course.controller');
const classController = require('../controllers/class.controller');
const roomController = require('../controllers/room.controller');
const authController = require('../controllers/authController');
const examSubmissionController = require('../controllers/examSubmission.controller');

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, val) {
      this.headers[String(name).toLowerCase()] = val;
    },
    cookie() {
      return this;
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
// BUG-R3-01: Teacher/Student missing ObjectId -> 404 & duplicate teacherCode -> 409
// ============================================================================
test('BUG-R3-01: teacher/student/user missing ObjectId returns 404 (not 500/200) and duplicate teacherCode returns 409 without orphan User', async () => {
  const origTeacherFindById = Teacher.findById;
  const origTeacherFindOne = Teacher.findOne;
  const origTeacherDelete = Teacher.findByIdAndDelete;
  const origStudentFindById = Student.findById;
  const origStudentDelete = Student.findByIdAndDelete;
  const origUserCreate = User.create;
  const origUserDelete = User.findByIdAndDelete;

  const missingId = '507f1f77bcf86cd799439901';
  let userCreateCalled = false;

  try {
    Teacher.findById = async () => null;
    Teacher.findByIdAndDelete = async () => null;
    Student.findById = async () => null;
    Student.findByIdAndDelete = async () => null;
    User.findByIdAndDelete = async () => null;
    User.create = async () => {
      userCreateCalled = true;
      return { _id: '507f1f77bcf86cd799439902' };
    };

    // 1. PUT /api/teachers/<missingId> -> 404 (was 500)
    {
      const res = createMockRes();
      await teacherController.updateTeacher({ params: { id: missingId }, body: { fullName: 'X' } }, res);
      assert.equal(res.statusCode, 404);
      assert.equal(res.body.code, 'TEACHER_NOT_FOUND');
    }

    // 2. DELETE /api/teachers/<missingId> -> 404 (was 200)
    {
      const res = createMockRes();
      await teacherController.deleteTeacher({ params: { id: missingId } }, res);
      assert.equal(res.statusCode, 404);
      assert.equal(res.body.code, 'TEACHER_NOT_FOUND');
    }

    // 3. PUT & DELETE /api/students/<missingId> -> 404 (was 200)
    {
      const resPut = createMockRes();
      await studentController.updateStudent({ params: { id: missingId }, body: { fullName: 'Y' } }, resPut);
      assert.equal(resPut.statusCode, 404);
      assert.equal(resPut.body.code, 'STUDENT_NOT_FOUND');

      const resDel = createMockRes();
      await studentController.deleteStudent({ params: { id: missingId } }, resDel);
      assert.equal(resDel.statusCode, 404);
      assert.equal(resDel.body.code, 'STUDENT_NOT_FOUND');
    }

    // 4. Sibling DELETE /api/users/<missingId> -> 404
    {
      const resDelUser = createMockRes();
      await userController.deleteUser({ params: { id: missingId } }, resDelUser);
      assert.equal(resDelUser.statusCode, 404);
    }

    // 5. POST /api/teachers duplicate teacherCode -> 409 without creating User
    {
      userCreateCalled = false;
      Teacher.findOne = async (filter) => {
        if (filter?.teacherCode === 'GV_CNTT_001') {
          return { _id: '507f1f77bcf86cd799439903', teacherCode: 'GV_CNTT_001' };
        }
        return null;
      };
      const resDup = createMockRes();
      await teacherController.createTeacher(
        { body: { teacherCode: 'GV_CNTT_001', fullName: 'Dup GV', email: 'dupgv@examguard.edu.vn' } },
        resDup
      );
      assert.equal(resDup.statusCode, 409);
      assert.equal(resDup.body.code, 'DUPLICATE_TEACHER_CODE');
      assert.equal(userCreateCalled, false, 'Duplicate teacherCode must not create an orphan User');
    }

    // 6. POST /api/teachers missing required teacherCode -> 400 without creating User
    {
      userCreateCalled = false;
      Teacher.findOne = async () => null;
      const resBad = createMockRes();
      await teacherController.createTeacher(
        { body: { fullName: 'No Code GV', email: 'nocodegv@examguard.edu.vn' } },
        resBad
      );
      assert.equal(resBad.statusCode, 400);
      assert.equal(userCreateCalled, false, 'Validation failure must not create an orphan User');
    }
  } finally {
    Teacher.findById = origTeacherFindById;
    Teacher.findOne = origTeacherFindOne;
    Teacher.findByIdAndDelete = origTeacherDelete;
    Student.findById = origStudentFindById;
    Student.findByIdAndDelete = origStudentDelete;
    User.create = origUserCreate;
    User.findByIdAndDelete = origUserDelete;
  }
});

// ============================================================================
// BUG-R3-02: logAudioPlay enforces playLimit atomically under concurrent calls
// ============================================================================
test('BUG-R3-02: 3 concurrent logAudioPlay requests with playLimit=2 allow exactly 2 and block the 3rd with 400 AUDIO_PLAY_LIMIT_REACHED', async () => {
  const origEsFindById = ExamStudent.findById;
  const origPaperFindById = ExamPaper.findById;
  const origSubFindOne = ExamSubmission.findOne;
  const origSubFindOneAndUpdate = ExamSubmission.findOneAndUpdate;

  const esId = '507f1f77bcf86cd799439911';
  const sessionId = '507f1f77bcf86cd799439912';
  const paperId = '507f1f77bcf86cd799439913';
  const qId = '507f1f77bcf86cd799439914';
  const ownerUserId = '507f1f77bcf86cd799439915';
  const studentDocId = '507f1f77bcf86cd799439916';

  ExamStudent.findById = () => ({
    populate: () => ({
      populate: async () => ({
        _id: esId,
        student: { _id: studentDocId, userId: ownerUserId, email: 'audio@sv.edu.vn' },
        status: 'IN_EXAM',
        session: { _id: sessionId, examPaper: paperId },
      }),
    }),
  });

  ExamPaper.findById = async () => ({
    _id: paperId,
    questions: [{ _id: qId, type: 'AUDIO_LISTENING', playLimit: 2 }],
  });

  // In-memory atomic simulation of MongoDB document-level conditional findOneAndUpdate
  let doc = null;
  ExamSubmission.findOne = async () => doc;
  ExamSubmission.findOneAndUpdate = async (filter, update, opts) => {
    if (opts?.upsert && update?.$setOnInsert) {
      if (!doc) {
        doc = {
          _id: '507f1f77bcf86cd799439919',
          ...(update.$setOnInsert || {}),
          audioPlayCounts: new Map(),
        };
      }
      return doc;
    }

    // Conditional $inc with $or: [{ 'audioPlayCounts.<qId>': { $exists: false } }, { 'audioPlayCounts.<qId>': { $lt: playLimit } }]
    const fieldPath = `audioPlayCounts.${qId}`;
    const incVal = update?.$inc?.[fieldPath] || 0;
    const ltClause = (filter?.$or || []).find((c) => c[fieldPath] && c[fieldPath].$lt !== undefined);
    const limit = ltClause ? ltClause[fieldPath].$lt : Infinity;

    const current = doc.audioPlayCounts.has(qId) ? doc.audioPlayCounts.get(qId) : undefined;
    const matches = current === undefined || current < limit;
    if (!matches) return null;

    const next = (current || 0) + incVal;
    doc.audioPlayCounts.set(qId, next);
    // Return snapshot with the exact count at commit time (like MongoDB findOneAndUpdate returnDocument: 'after')
    return {
      _id: doc._id,
      audioPlayCounts: new Map([[qId, next]]),
    };
  };

  try {
    const reqs = Array.from({ length: 3 }, () => ({
      user: { _id: ownerUserId, email: 'audio@sv.edu.vn', role: { name: 'student' } },
      body: { sessionStudentId: esId, questionId: qId },
    }));

    const responses = await Promise.all(
      reqs.map(async (req) => {
        const res = createMockRes();
        await examSubmissionController.logAudioPlay(req, res);
        return res;
      })
    );

    const statuses = responses.map((r) => r.statusCode).sort();
    assert.deepEqual(statuses, [200, 200, 400], `Expected [200, 200, 400], got ${JSON.stringify(statuses)}`);
    assert.equal(doc.audioPlayCounts.get(qId), 2, 'Final stored audio play count must be 2');

    const blocked = responses.find((r) => r.statusCode === 400);
    assert.equal(blocked.body.code, 'AUDIO_PLAY_LIMIT_REACHED');
    assert.equal(blocked.body.playCount, 2);
  } finally {
    ExamStudent.findById = origEsFindById;
    ExamPaper.findById = origPaperFindById;
    ExamSubmission.findOne = origSubFindOne;
    ExamSubmission.findOneAndUpdate = origSubFindOneAndUpdate;
  }
});

// ============================================================================
// BUG-R3-03 & BUG-R3-04: course, class, and room return 400/404/409 (never 500)
// ============================================================================
test('BUG-R3-03 & BUG-R3-04: course, class, and room controllers return 400 on invalid ObjectId, 404 on missing, and 409 on duplicate', async () => {
  const origCourseCreate = Course.create;
  const origCourseFindById = Course.findById;
  const origClassFindById = ClassModel.findById;
  const origRoomUpdate = ExamRoom.findByIdAndUpdate;
  const origRoomDelete = ExamRoom.findByIdAndUpdate;

  const missingId = '507f1f77bcf86cd799439921';

  try {
    // 1. Course invalid ID -> 400; duplicate courseCode -> 409; missing -> 404
    {
      const resBad = createMockRes();
      await courseController.getCourseById({ params: { id: 'not-an-id' } }, resBad);
      assert.equal(resBad.statusCode, 400);
      assert.equal(resBad.body.code, 'INVALID_COURSE_ID');

      Course.create = async () => {
        const err = new Error('E11000 duplicate key error collection: courses index: courseCode_1');
        err.code = 11000;
        throw err;
      };
      const resDup = createMockRes();
      await courseController.createCourse({ body: { courseCode: 'QA3W2CRS', name: 'Dup' } }, resDup);
      assert.equal(resDup.statusCode, 409);

      Course.findById = async () => null;
      const resMissing = createMockRes();
      await courseController.getCourseById({ params: { id: missingId } }, resMissing);
      assert.equal(resMissing.statusCode, 404);
    }

    // 2. Class invalid ID -> 400; missing -> 404
    {
      const resBad = createMockRes();
      await classController.getClassById({ params: { id: 'not-an-id' } }, resBad);
      assert.equal(resBad.statusCode, 400);
      assert.equal(resBad.body.code, 'INVALID_CLASS_ID');

      ClassModel.findById = () => ({
        populate: () => ({
          populate: () => ({
            populate: () => ({
              populate: () => ({
                populate: async () => null,
              }),
            }),
          }),
        }),
      });
      const resMissing = createMockRes();
      await classController.getClassById({ params: { id: missingId } }, resMissing);
      assert.equal(resMissing.statusCode, 404);
    }

    // 3. Room PUT/DELETE not-an-id -> 400; missing -> 404
    {
      const resBadPut = createMockRes();
      await roomController.updateRoom({ params: { id: 'not-an-id' }, body: { name: 'P999' } }, resBadPut);
      assert.equal(resBadPut.statusCode, 400);
      assert.equal(resBadPut.body.code, 'INVALID_ROOM_ID');

      const resBadDel = createMockRes();
      await roomController.deleteRoom({ params: { id: 'not-an-id' } }, resBadDel);
      assert.equal(resBadDel.statusCode, 400);
      assert.equal(resBadDel.body.code, 'INVALID_ROOM_ID');

      ExamRoom.findByIdAndUpdate = async () => null;
      const resMissingPut = createMockRes();
      await roomController.updateRoom({ params: { id: missingId }, body: { name: 'P999' } }, resMissingPut);
      assert.equal(resMissingPut.statusCode, 404);

      const resMissingDel = createMockRes();
      await roomController.deleteRoom({ params: { id: missingId } }, resMissingDel);
      assert.equal(resMissingDel.statusCode, 404);
    }
  } finally {
    Course.create = origCourseCreate;
    Course.findById = origCourseFindById;
    ClassModel.findById = origClassFindById;
    ExamRoom.findByIdAndUpdate = origRoomUpdate;
    void origRoomDelete;
  }
});

// ============================================================================
// BUG-R3-05: UserSchema accepts 'locked', rejects invalid status, & login returns 403
// ============================================================================
test('BUG-R3-05: UserSchema supports status "locked", rejects bogus status, and login returns 403 for inactive/locked users', async () => {
  const origUserFindOne = User.findOne;

  try {
    // 1. Schema validation for 'locked' vs bogus status
    const lockedDoc = new User({
      email: 'locked.r3@sinhvien.edu.vn',
      password: 'hashedpassword123',
      status: 'locked',
    });
    assert.equal(lockedDoc.validateSync(), undefined, 'UserSchema must accept status: "locked"');

    const badDoc = new User({
      email: 'badstatus.r3@sinhvien.edu.vn',
      password: 'hashedpassword123',
      status: 'invalid_xyz',
    });
    assert.ok(badDoc.validateSync(), 'UserSchema must reject unrecognized status enum values');

    // 2. Login on inactive and locked accounts returns HTTP 403 ACCOUNT_LOCKED
    for (const statusVal of ['inactive', 'locked']) {
      User.findOne = () => ({
        populate: () => ({
          populate: async () => ({
            _id: '507f1f77bcf86cd799439931',
            email: `${statusVal}@sinhvien.edu.vn`,
            password: '$2a$10$dummyhashvalueforunitestingonly000000000000000000',
            status: statusVal,
          }),
        }),
      });

      const res = createMockRes();
      await authController.login(
        { body: { email: `${statusVal}@sinhvien.edu.vn`, password: 'anypassword' } },
        res
      );
      assert.equal(res.statusCode, 403, `Login for status="${statusVal}" must return 403, got ${res.statusCode}`);
      assert.equal(res.body.code, 'ACCOUNT_LOCKED');
    }

    // 3. Unknown email still returns 401
    User.findOne = () => ({
      populate: () => ({
        populate: async () => null,
      }),
    });
    const resUnknown = createMockRes();
    await authController.login({ body: { email: 'nobody@sinhvien.edu.vn', password: 'wrong' } }, resUnknown);
    assert.equal(resUnknown.statusCode, 401);
  } finally {
    User.findOne = origUserFindOne;
  }
});
