const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');

const User = require('../models/user.model');
const Student = require('../models/student.model');
const Teacher = require('../models/teacher.model');
const Course = require('../models/course.model');
const Department = require('../models/department.model');
const AcademicBatch = require('../models/academicBatch.model');
const ClassModel = require('../models/class.model');
const Schedule = require('../models/schedule.model');
const ExamPaper = require('../models/examPaper.model');
const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');

const userController = require('../controllers/user.controller');
const courseController = require('../controllers/course.controller');
const departmentController = require('../controllers/department.controller');
const academicBatchController = require('../controllers/academicBatch.controller');
const teacherController = require('../controllers/teacher.controller');
const studentController = require('../controllers/student.controller');
const classService = require('../services/class.service');
const teacherService = require('../services/teacher.service');
const faceAiService = require('../services/faceAi.service');

const CORE_ROOT = path.resolve(__dirname, '..', '..');

function readSource(relPath) {
  return fs.readFileSync(path.join(CORE_ROOT, relPath), 'utf8');
}

function createMockRes() {
  return {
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
}

// ============================================================================
// BUG-R8-01: deleteFace resolves Student/Teacher/User IDs, clears all KYC fields, and 404s when missing
// ============================================================================
test('BUG-R8-01: DELETE /api/users/:id/face resolves Student._id -> User + Student, clears KYC & AI cache, and returns 404 on unknown ID', async () => {
  const origUserFindById = User.findById;
  const origUserFindOne = User.findOne;
  const origUserUpdate = User.findByIdAndUpdate;
  const origStudentFindOne = Student.findOne;
  const origStudentUpdate = Student.findByIdAndUpdate;
  const origTeacherFindOne = Teacher.findOne;
  const origAiDelete = faceAiService.deleteFace;
  const origAiClear = faceAiService.clearAllFaces;

  const studentId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();
  const missingId = new mongoose.Types.ObjectId();

  let clearedUserId = null;
  let clearedStudentId = null;
  let clearedStudentPayload = null;
  const deletedAiAliases = [];
  let aiClearCalled = false;

  try {
    User.findById = async () => null;
    User.findOne = async () => ({ _id: userId, email: 'qa8.st@sinhvien.edu.vn', isFaceRegistered: true });
    Student.findOne = async (filter) => {
      const ors = filter?.$or || [];
      if (ors.some((c) => String(c._id) === String(studentId))) {
        return { _id: studentId, userId, studentCode: 'QA8W2002', email: 'qa8.st@sinhvien.edu.vn', isFaceKyc: true };
      }
      return null;
    };
    Teacher.findOne = async () => null;

    User.findByIdAndUpdate = (id, update) => {
      clearedUserId = String(id);
      const doc = { _id: id, isFaceRegistered: update.$set.isFaceRegistered };
      return {
        populate() { return this; },
        select: async () => doc,
      };
    };
    Student.findByIdAndUpdate = async (id, update) => {
      clearedStudentId = String(id);
      clearedStudentPayload = update.$set;
      return { _id: id, isFaceKyc: false, faceEmbedding: [] };
    };
    faceAiService.deleteFace = async (alias) => {
      deletedAiAliases.push(String(alias));
      return { deleted: true };
    };
    faceAiService.clearAllFaces = async () => {
      aiClearCalled = true;
      return { ok: true };
    };

    // 1. Deleting by Student._id clears BOTH User and Student records + AI aliases
    const resOk = createMockRes();
    await userController.deleteFace({ params: { id: String(studentId) } }, resOk);
    assert.equal(resOk.statusCode, 200);
    assert.equal(resOk.body.success, true);
    assert.equal(clearedUserId, String(userId), 'linked User face fields must be cleared');
    assert.equal(clearedStudentId, String(studentId), 'Student isFaceKyc/faceEmbedding must be cleared');
    assert.equal(clearedStudentPayload.isFaceKyc, false);
    assert.deepEqual(clearedStudentPayload.faceEmbedding, []);
    assert.ok(deletedAiAliases.includes(String(studentId)));
    assert.ok(deletedAiAliases.includes(String(userId)));
    assert.ok(deletedAiAliases.includes('QA8W2002'));
    assert.equal(aiClearCalled, true);

    // 2. Deleting unknown ID returns 404 FACE_PROFILE_NOT_FOUND (never 200 { data: null })
    User.findOne = async () => null;
    const resMissing = createMockRes();
    await userController.deleteFace({ params: { id: String(missingId) } }, resMissing);
    assert.equal(resMissing.statusCode, 404);
    assert.equal(resMissing.body.success, false);
    assert.equal(resMissing.body.code, 'FACE_PROFILE_NOT_FOUND');
  } finally {
    User.findById = origUserFindById;
    User.findOne = origUserFindOne;
    User.findByIdAndUpdate = origUserUpdate;
    Student.findOne = origStudentFindOne;
    Student.findByIdAndUpdate = origStudentUpdate;
    Teacher.findOne = origTeacherFindOne;
    faceAiService.deleteFace = origAiDelete;
    faceAiService.clearAllFaces = origAiClear;
  }

  // Verify FaceKyc.tsx passes userId and FaceRegistrationModal prefers userId
  const faceKycUi = readSource('src/pages/FaceKyc.tsx');
  const faceModalUi = readSource('src/components/FaceRegistrationModal.tsx');
  assert.match(faceKycUi, /userId:\s*linkedUserId/);
  assert.match(faceModalUi, /\(currentEmployee as any\)\?\.userId\?\._id/);
});

// ============================================================================
// BUG-R8-02: Referential integrity guards (409), Class->Student cascade, & Vietnamese delete messages
// ============================================================================
test('BUG-R8-02: academic/exam deletes block referenced records with 409, clean Student.class on class delete, and return Vietnamese messages', async () => {
  const origClassCount = ClassModel.countDocuments;
  const origPaperCount = ExamPaper.countDocuments;
  const origSessionCount = ExamSession.countDocuments;
  const origBatchCount = AcademicBatch.countDocuments;
  const origCourseCount = Course.countDocuments;
  const origTeacherCount = Teacher.countDocuments;
  const origStudentCount = Student.countDocuments;
  const origExamStudentCount = ExamStudent.countDocuments;

  const origCourseDelete = Course.findByIdAndDelete;
  const origDeptDelete = Department.findByIdAndDelete;
  const origTeacherFindById = Teacher.findById;
  const origStudentFindById = Student.findById;
  const origClassDelete = ClassModel.findByIdAndDelete;
  const origScheduleDeleteMany = Schedule.deleteMany;
  const origStudentUpdateMany = Student.updateMany;

  const id = String(new mongoose.Types.ObjectId());

  try {
    // 1. Course in use -> 409 COURSE_IN_USE; unreferenced -> 200 with Vietnamese message
    ClassModel.countDocuments = async () => 0;
    ExamPaper.countDocuments = async () => 2;
    ExamSession.countDocuments = async () => 0;
    const resCourseBlocked = createMockRes();
    await courseController.deleteCourse({ params: { id } }, resCourseBlocked);
    assert.equal(resCourseBlocked.statusCode, 409);
    assert.equal(resCourseBlocked.body.code, 'COURSE_IN_USE');
    assert.match(resCourseBlocked.body.message, /Không thể xóa học phần/);

    ExamPaper.countDocuments = async () => 0;
    Course.findByIdAndDelete = async () => ({ _id: id });
    const resCourseOk = createMockRes();
    await courseController.deleteCourse({ params: { id } }, resCourseOk);
    assert.equal(resCourseOk.statusCode, 200);
    assert.equal(resCourseOk.body.message, 'Đã xóa học phần thành công!');

    // 2. Department in use -> 409 DEPARTMENT_IN_USE; unreferenced -> 200 Vietnamese message
    AcademicBatch.countDocuments = async () => 1;
    Course.countDocuments = async () => 0;
    Teacher.countDocuments = async () => 0;
    Student.countDocuments = async () => 0;
    const resDeptBlocked = createMockRes();
    await departmentController.deleteDepartment({ params: { id } }, resDeptBlocked);
    assert.equal(resDeptBlocked.statusCode, 409);
    assert.equal(resDeptBlocked.body.code, 'DEPARTMENT_IN_USE');

    AcademicBatch.countDocuments = async () => 0;
    Department.findByIdAndDelete = async () => ({ _id: id });
    const resDeptOk = createMockRes();
    await departmentController.deleteDepartment({ params: { id } }, resDeptOk);
    assert.equal(resDeptOk.statusCode, 200);
    assert.equal(resDeptOk.body.message, 'Đã xóa khoa/đơn vị thành công!');

    // 3. AcademicBatch in use -> 409 BATCH_IN_USE
    ClassModel.countDocuments = async () => 1;
    const resBatchBlocked = createMockRes();
    await academicBatchController.deleteBatch({ params: { id } }, resBatchBlocked);
    assert.equal(resBatchBlocked.statusCode, 409);
    assert.equal(resBatchBlocked.body.code, 'BATCH_IN_USE');

    // 4. Teacher assigned to session -> 409 TEACHER_IN_USE
    ClassModel.countDocuments = async () => 0;
    ExamSession.countDocuments = async () => 1;
    Teacher.findById = async () => ({ _id: id, userId: new mongoose.Types.ObjectId() });
    const resTeacherBlocked = createMockRes();
    await teacherController.deleteTeacher({ params: { id } }, resTeacherBlocked);
    assert.equal(resTeacherBlocked.statusCode, 409);
    assert.equal(resTeacherBlocked.body.code, 'TEACHER_IN_USE');

    // 5. Student with ExamStudent records -> 409 STUDENT_IN_USE
    Student.findById = async () => ({ _id: id });
    ExamStudent.countDocuments = async () => 2;
    const resStudentBlocked = createMockRes();
    await studentController.deleteStudent({ params: { id } }, resStudentBlocked);
    assert.equal(resStudentBlocked.statusCode, 409);
    assert.equal(resStudentBlocked.body.code, 'STUDENT_IN_USE');

    // 6. User assigned to ExamSession -> 409 USER_IN_USE
    ExamSession.countDocuments = async () => 1;
    const resUserBlocked = createMockRes();
    await userController.deleteUser({ params: { id } }, resUserBlocked);
    assert.equal(resUserBlocked.statusCode, 409);
    assert.equal(resUserBlocked.body.code, 'USER_IN_USE');

    // 7. Class delete cascades Student.updateMany({ class: id }, { $unset: { class: 1 } })
    let unsetFilter = null;
    let unsetUpdate = null;
    ClassModel.findByIdAndDelete = async () => ({ _id: id });
    Schedule.deleteMany = async () => ({ deletedCount: 0 });
    Student.updateMany = async (filter, update) => {
      unsetFilter = filter;
      unsetUpdate = update;
      return { modifiedCount: 3 };
    };
    await classService.deleteClass(id);
    assert.deepEqual(unsetFilter, { class: id });
    assert.deepEqual(unsetUpdate, { $unset: { class: 1 } });
  } finally {
    ClassModel.countDocuments = origClassCount;
    ExamPaper.countDocuments = origPaperCount;
    ExamSession.countDocuments = origSessionCount;
    AcademicBatch.countDocuments = origBatchCount;
    Course.countDocuments = origCourseCount;
    Teacher.countDocuments = origTeacherCount;
    Student.countDocuments = origStudentCount;
    ExamStudent.countDocuments = origExamStudentCount;
    Course.findByIdAndDelete = origCourseDelete;
    Department.findByIdAndDelete = origDeptDelete;
    Teacher.findById = origTeacherFindById;
    Student.findById = origStudentFindById;
    ClassModel.findByIdAndDelete = origClassDelete;
    Schedule.deleteMany = origScheduleDeleteMany;
    Student.updateMany = origStudentUpdateMany;
  }
});

// ============================================================================
// BUG-R8-03: EduTechExamBuilder portal has role="dialog", initial focus, Tab focus trap, Escape close & focus restore
// ============================================================================
test('BUG-R8-03: EduTechExamBuilder overlay implements dialog role, focus trap, Escape close, and focus restoration', () => {
  const builderSrc = readSource('src/pages/exam/components/EduTechExamBuilder.tsx');
  assert.match(builderSrc, /ref=\{studioContainerRef\}/);
  assert.match(builderSrc, /role="dialog"/);
  assert.match(builderSrc, /aria-modal="true"/);
  assert.match(builderSrc, /previousFocusRef\.current\?\.focus\?\.\(\)/);
  assert.match(builderSrc, /if \(e\.key === 'Tab'\)/);
  assert.match(builderSrc, /else if \(isInsertDrawerOpen\) \{\s*setIsInsertDrawerOpen\(false\);\s*\} else \{\s*onClose\(\);\s*\}/);
});

// ============================================================================
// UX-GAP-R8-01 & UX-GAP-R8-02: TakeExam SPLIT_FILE splitter, Layout skip link, teacherCode search
// ============================================================================
test('UX-GAP-R8-01 & UX-GAP-R8-02: TakeExam SPLIT_FILE has resizable separator, Layout has skip-to-content link, teacherService searches teacherCode', async () => {
  const takeExamSrc = readSource('src/pages/exam/TakeExam.tsx');
  assert.match(takeExamSrc, /role="separator"/);
  assert.match(takeExamSrc, /cursor-col-resize/);
  assert.match(takeExamSrc, /aria-orientation="vertical"/);

  const layoutSrc = readSource('src/components/Layout.tsx');
  assert.match(layoutSrc, /href="#main-content"/);
  assert.match(layoutSrc, /<main[\s\S]{0,60}id="main-content"/);

  // Verify teacherService.getTeachers builds $or including teacherCode
  const origFind = Teacher.find;
  const origCount = Teacher.countDocuments;
  let capturedFilter = null;
  try {
    Teacher.find = (filter) => {
      capturedFilter = filter;
      return {
        select() { return this; },
        populate() { return this; },
        sort() { return this; },
        skip() { return this; },
        limit: async () => [],
      };
    };
    Teacher.countDocuments = async () => 0;

    await teacherService.getTeachers({ search: 'QA8W2DELT', page: 1, limit: 20 });
    assert.ok(Array.isArray(capturedFilter.$or), 'teacherService search must use $or across fields');
    assert.ok(
      capturedFilter.$or.some((cond) => cond.teacherCode),
      'teacherService search must match teacherCode'
    );
  } finally {
    Teacher.find = origFind;
    Teacher.countDocuments = origCount;
  }
});
