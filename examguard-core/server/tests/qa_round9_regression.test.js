const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ExamStudent = require('../models/examStudent.model');
const ExamSession = require('../models/examSession.model');
const ExamSubmission = require('../models/examSubmission.model');
const ExamPaper = require('../models/examPaper.model');
const ExamRoom = require('../models/examRoom.model');
const Room = require('../models/room.model');
const Campus = require('../models/campus.model');
const ClassModel = require('../models/class.model');
const Student = require('../models/student.model');
const Teacher = require('../models/teacher.model');

const examSubmissionController = require('../controllers/examSubmission.controller');
const roomController = require('../controllers/room.controller');
const campusController = require('../controllers/campus.controller');
const examPaperController = require('../controllers/examPaper.controller');
const classController = require('../controllers/class.controller');
const studentController = require('../controllers/student.controller');
const teacherController = require('../controllers/teacher.controller');
const classService = require('../services/class.service');
const studentService = require('../services/student.service');
const teacherService = require('../services/teacher.service');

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
// BUG-R9-01 & UX-GAP-R9-02: Multi-select, Partial-credit & CODING_PROBLEM
// ============================================================================
test('BUG-R9-01 & UX-GAP-R9-02: getStudentExamResult returns multi-select correctAnswers + coding source, and ExamResult renders partial credit & code block', async () => {
  const origStudentFindById = ExamStudent.findById;
  const origSessionFindById = ExamSession.findById;
  const origSubFindOne = ExamSubmission.findOne;

  const examStudentId = '507f1f77bcf86cd799439901';
  const sessionId = '507f1f77bcf86cd799439902';
  const userId = '507f1f77bcf86cd799439903';
  const q1Id = '507f1f77bcf86cd799439911';
  const q2Id = '507f1f77bcf86cd799439912';

  try {
    ExamStudent.findById = () => ({
      populate() {
        return this;
      },
      then(resolve) {
        resolve({
          _id: examStudentId,
          session: { _id: sessionId },
          student: { _id: '507f1f77bcf86cd799439904', userId, fullName: 'Sinh viên QA9', studentCode: 'SVQA9' },
          candidateCode: 'SBD-001',
          blindCode: 'PHACH99',
          officialScore: 0.5,
          autoGradeScore: 0.5,
          trustScore: 100,
          submittedAt: new Date('2026-12-28T08:00:00.000Z'),
        });
      },
    });

    ExamSession.findById = () => ({
      populate() {
        return this;
      },
      then(resolve) {
        resolve({
          _id: sessionId,
          code: 'CA-QA-R9-01',
          title: 'Ca thi kiểm thử R9',
          gradingStatus: 'PUBLISHED',
          subject: { name: 'Lập trình Web' },
          proctorConfig: {},
          examPaper: {
            _id: '507f1f77bcf86cd799439905',
            questions: [
              {
                _id: q1Id,
                stt: 1,
                type: 'MULTIPLE_CHOICE',
                content: 'Chọn các giao thức lớp ứng dụng',
                options: ['HTTP', 'SMTP', 'DNS', 'IP'],
                selectionMode: 'MULTIPLE',
                scoringMode: 'PARTIAL_NEGATIVE',
                score: 1.5,
                correctAnswer: null,
                correctAnswers: [0, 1, 2],
                explanation: 'HTTP, SMTP và DNS ở tầng ứng dụng.',
              },
              {
                _id: q2Id,
                stt: 2,
                type: 'CODING_PROBLEM',
                content: 'Viết hàm nhân đôi x',
                options: [],
                codeLanguage: 'python',
                score: 2,
                correctAnswer: null,
                correctAnswers: [],
                explanation: '',
              },
            ],
          },
        });
      },
    });

    ExamSubmission.findOne = async () => ({
      examStudent: examStudentId,
      answers: new Map([
        [q1Id, [0, 1, 3]],
        [q2Id, 'def solve(x):\n    return x * 2'],
      ]),
      totalCorrect: 0,
      totalWrong: 1,
      questionResults: [
        {
          questionId: q1Id,
          stt: 1,
          type: 'MULTIPLE_CHOICE',
          studentAnswer: [0, 1, 3],
          correctAnswer: null, // Simulate legacy null stored on questionResults
          isCorrect: false,
          scoreEarned: 0.5,
          maxScore: 1.5,
          explanation: 'Chọn đúng 2/3, sai 1 (điểm từng phần trừ lùi: 0.5/1.5).',
        },
        {
          questionId: q2Id,
          stt: 2,
          type: 'CODING_PROBLEM',
          studentAnswer: 'def solve(x):\n    return x * 2',
          correctAnswer: null,
          isCorrect: true,
          scoreEarned: 2,
          maxScore: 2,
          explanation: 'Pass 2/2 test cases',
        },
      ],
    });

    const req = {
      params: { sessionStudentId: examStudentId },
      query: {},
      user: { _id: userId, id: userId, role: 'student' },
    };
    const res = createMockRes();
    await examSubmissionController.getStudentExamResult(req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.isPublished, true);
    assert.equal(res.body.data.questions.length, 2);

    const q1 = res.body.data.questions[0];
    assert.deepEqual(q1.correctAnswers, [0, 1, 2]);
    assert.deepEqual(q1.correctAnswer, [0, 1, 2]);
    assert.deepEqual(q1.studentAnswer, [0, 1, 3]);
    assert.equal(q1.selectionMode, 'MULTIPLE');
    assert.equal(q1.scoringMode, 'PARTIAL_NEGATIVE');
    assert.equal(q1.scoreEarned, 0.5);
    assert.equal(q1.isCorrect, false);

    const q2 = res.body.data.questions[1];
    assert.equal(q2.type, 'CODING_PROBLEM');
    assert.equal(q2.codeLanguage, 'python');
    assert.equal(q2.studentAnswer, 'def solve(x):\n    return x * 2');
  } finally {
    ExamStudent.findById = origStudentFindById;
    ExamSession.findById = origSessionFindById;
    ExamSubmission.findOne = origSubFindOne;
  }

  // Verify grading.service.js saves q.correctAnswers for multi-select questions
  const gradingSrc = readSource('server/services/grading.service.js');
  assert.match(gradingSrc, /Array\.isArray\(q\.correctAnswers\) && q\.correctAnswers\.length > 0/);

  // Verify ExamResult.tsx handles partial credit, multi-select arrays, and CODING_PROBLEM source block
  const examResultSrc = readSource('src/pages/exam/ExamResult.tsx');
  assert.match(examResultSrc, /isPartialCredit/);
  assert.match(examResultSrc, /Đạt một phần \(\+\{q\.scoreEarned\}đ \/ \{q\.maxScore\}đ\)/);
  assert.match(examResultSrc, /correctOptionIndices/);
  assert.match(examResultSrc, /pickedOptionIndices/);
  assert.match(examResultSrc, /const isUserPicked = pickedOptionIndices\.includes\(optIdx\)/);
  assert.match(examResultSrc, /const isActualCorrect = correctOptionIndices\.includes\(optIdx\)/);
  assert.match(examResultSrc, /q\.type === 'CODING_PROBLEM'/);
  assert.match(examResultSrc, /<code>\{submittedCode\}<\/code>/);
});

// ============================================================================
// BUG-R9-02 & UX-GAP-R9-01: Mobile Question Drawer Sync Parity & Splitter Keys
// ============================================================================
test('BUG-R9-02 & UX-GAP-R9-01: TakeExam mobile drawer has sync indicators/controls/aria-label and splitter stops key propagation', () => {
  const takeExamSrc = readSource('src/pages/exam/TakeExam.tsx');

  // UX-GAP-R9-01: role="separator" onKeyDown stops propagation and global handler ignores separator
  const sepIdx = takeExamSrc.lastIndexOf('role="separator"');
  assert.ok(sepIdx > 0, 'SPLIT_FILE separator not found in TakeExam.tsx');
  const sepSlice = takeExamSrc.slice(sepIdx, sepIdx + 950);
  const stopPropMatches = sepSlice.match(/e\.stopPropagation\(\)/g) || [];
  assert.ok(stopPropMatches.length >= 3, 'Expected e.stopPropagation() on ArrowLeft, ArrowRight, and Home');
  assert.match(takeExamSrc, /target\.getAttribute\('role'\) === 'separator'/);

  // BUG-R9-02: Mobile drawer parity
  const drawerIdx = takeExamSrc.indexOf('{showMobileNavDrawer && (');
  assert.ok(drawerIdx > 0, 'Mobile nav drawer not found in TakeExam.tsx');
  const drawerSlice = takeExamSrc.slice(drawerIdx, drawerIdx + 8500);
  assert.match(drawerSlice, /aria-label="Đóng danh sách câu hỏi"/);
  assert.match(drawerSlice, /const isUnsynced = isQuestionUnsynced\(q, idx\)/);
  assert.match(drawerSlice, /border-sky-500 border-dashed/);
  assert.match(drawerSlice, /animate-pulse/);
  assert.match(drawerSlice, /Server đã lưu:/);
  assert.match(drawerSlice, /Chưa lên server:/);
  assert.match(drawerSlice, /onClick=\{\(\) => flushSaveProgress\(\)\}/);
  assert.match(drawerSlice, />\s*Đồng bộ\s*</);
});

// ============================================================================
// BUG-R9-03: FaceRegistrationModal props on Teachers/Students & delete toast
// ============================================================================
test('BUG-R9-03: Teachers & Students pass userId/isFaceKyc/isFaceRegistered/facePhoto and suppress register toast on delete', () => {
  const modalSrc = readSource('src/components/FaceRegistrationModal.tsx');
  assert.match(modalSrc, /onSuccess\('register'\)/);
  assert.match(modalSrc, /onSuccess\('delete'\)/);

  const faceKycSrc = readSource('src/pages/FaceKyc.tsx');
  assert.match(faceKycSrc, /onSuccess=\{\(action\) => \{[\s\S]{0,120}if \(action !== 'delete'\)/);

  const teachersSrc = readSource('src/pages/Teachers.tsx');
  assert.match(teachersSrc, /setSelectedTeacherForFace\(\{[\s\S]{0,450}userId:\s*linkedUserId[\s\S]{0,450}isFaceRegistered:\s*isTeacherKyc[\s\S]{0,120}isFaceKyc:\s*isTeacherKyc/);
  assert.match(teachersSrc, /onSuccess=\{\(action\) => \{[\s\S]{0,120}if \(action !== 'delete'\)/);

  const studentsSrc = readSource('src/pages/Students.tsx');
  assert.match(studentsSrc, /setSelectedStudentForFace\(\{[\s\S]{0,450}userId:\s*linkedUserId[\s\S]{0,450}isFaceRegistered:\s*isKyc[\s\S]{0,120}isFaceKyc:\s*isKyc/);
  assert.match(studentsSrc, /onSuccess=\{\(action\) => \{[\s\S]{0,120}if \(action !== 'delete'\)/);
});

// ============================================================================
// BUG-R9-04: Sibling Delete Endpoints 409 Integrity Guards & Vietnamese Messages
// ============================================================================
test('BUG-R9-04: Room, Campus, ExamPaper enforce 409 referential guards and Room/Campus/Class/Student/Teacher return Vietnamese delete messages', async () => {
  const origSessionCount = ExamSession.countDocuments;
  const origClassCount = ClassModel.countDocuments;
  const origExamRoomCount = ExamRoom.countDocuments;
  const origExamRoomUpdate = ExamRoom.findByIdAndUpdate;
  const origRoomDel = Room.findByIdAndDelete;
  const origCampusDel = Campus.findByIdAndDelete;
  const origPaperFindById = ExamPaper.findById;
  const origClassServiceDel = classService.deleteClass;
  const origStudentServiceDel = studentService.deleteStudent;
  const origTeacherServiceDel = teacherService.deleteTeacher;

  const validId = '507f1f77bcf86cd799439951';

  try {
    // 1. DELETE /api/rooms/:id -> 409 ROOM_IN_USE when referenced by ExamSession
    ExamSession.countDocuments = async () => 2;
    ClassModel.countDocuments = async () => 0;
    {
      const res = createMockRes();
      await roomController.deleteRoom({ params: { id: validId } }, res);
      assert.equal(res.statusCode, 409);
      assert.equal(res.body.code, 'ROOM_IN_USE');
      assert.match(res.body.message, /Không thể xóa phòng thi/);
    }

    // 2. DELETE /api/rooms/:id -> 200 with Vietnamese message when unreferenced
    ExamSession.countDocuments = async () => 0;
    ClassModel.countDocuments = async () => 0;
    ExamRoom.findByIdAndUpdate = async () => ({ _id: validId, isActive: false });
    Room.findByIdAndDelete = async () => ({ _id: validId });
    {
      const res = createMockRes();
      await roomController.deleteRoom({ params: { id: validId } }, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.success, true);
      assert.equal(res.body.message, 'Đã xóa phòng thi thành công!');
    }

    // 3. DELETE /api/campuses/:id -> 400 invalid id, 409 CAMPUS_IN_USE when referenced, 200 Vietnamese message when free
    {
      const resBad = createMockRes();
      await campusController.deleteCampus({ params: { id: 'bad-id' } }, resBad);
      assert.equal(resBad.statusCode, 400);
      assert.equal(resBad.body.code, 'INVALID_CAMPUS_ID');
    }

    ExamRoom.countDocuments = async () => 3;
    ClassModel.countDocuments = async () => 0;
    {
      const resInUse = createMockRes();
      await campusController.deleteCampus({ params: { id: validId } }, resInUse);
      assert.equal(resInUse.statusCode, 409);
      assert.equal(resInUse.body.code, 'CAMPUS_IN_USE');
      assert.match(resInUse.body.message, /Không thể xóa cơ sở đào tạo/);
    }

    ExamRoom.countDocuments = async () => 0;
    ClassModel.countDocuments = async () => 0;
    Campus.findByIdAndDelete = async () => ({ _id: validId });
    {
      const resOk = createMockRes();
      await campusController.deleteCampus({ params: { id: validId } }, resOk);
      assert.equal(resOk.statusCode, 200);
      assert.equal(resOk.body.success, true);
      assert.equal(resOk.body.message, 'Đã xóa cơ sở đào tạo thành công!');
    }

    // 4. DELETE /api/exam/papers/:id -> 409 EXAM_PAPER_IN_USE when attached to ExamSession
    ExamPaper.findById = async () => ({ _id: validId, code: 'DE-QA9', title: 'Đề QA9' });
    ExamSession.countDocuments = async () => 1;
    {
      const resPaper = createMockRes();
      await examPaperController.deleteExamPaper({ params: { id: validId } }, resPaper);
      assert.equal(resPaper.statusCode, 409);
      assert.equal(resPaper.body.code, 'EXAM_PAPER_IN_USE');
      assert.match(resPaper.body.message, /đang được gắn vào 1 ca thi/);
    }

    // 5. Class, Student, Teacher 200 OK delete responses include Vietnamese message
    classService.deleteClass = async () => ({ _id: validId });
    studentService.deleteStudent = async () => ({ _id: validId });
    teacherService.deleteTeacher = async () => ({ _id: validId });

    {
      const resClass = createMockRes();
      await classController.deleteClass({ params: { id: validId } }, resClass);
      assert.equal(resClass.statusCode, 200);
      assert.equal(resClass.body.message, 'Đã xóa lớp học phần thành công!');

      const resStudent = createMockRes();
      await studentController.deleteStudent({ params: { id: validId } }, resStudent);
      assert.equal(resStudent.statusCode, 200);
      assert.equal(resStudent.body.message, 'Đã xóa hồ sơ sinh viên thành công!');

      const resTeacher = createMockRes();
      await teacherController.deleteTeacher({ params: { id: validId } }, resTeacher);
      assert.equal(resTeacher.statusCode, 200);
      assert.equal(resTeacher.body.message, 'Đã xóa hồ sơ giảng viên thành công!');
    }
  } finally {
    ExamSession.countDocuments = origSessionCount;
    ClassModel.countDocuments = origClassCount;
    ExamRoom.countDocuments = origExamRoomCount;
    ExamRoom.findByIdAndUpdate = origExamRoomUpdate;
    Room.findByIdAndDelete = origRoomDel;
    Campus.findByIdAndDelete = origCampusDel;
    ExamPaper.findById = origPaperFindById;
    classService.deleteClass = origClassServiceDel;
    studentService.deleteStudent = origStudentServiceDel;
    teacherService.deleteTeacher = origTeacherServiceDel;
  }
});
