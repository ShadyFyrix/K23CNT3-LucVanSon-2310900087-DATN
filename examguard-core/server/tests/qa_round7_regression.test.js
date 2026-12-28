const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mongoose = require('mongoose');

const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const Student = require('../models/student.model');
const ProctorSetting = require('../models/proctorSetting.model');
const examSubmissionController = require('../controllers/examSubmission.controller');
const postController = require('../controllers/post.controller');
const gradingService = require('../services/grading.service');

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
// BUG-R7-01: GET /api/exams/student-schedule seals officialScore until PUBLISHED
// ============================================================================
test('BUG-R7-01: getStudentExamSchedule hides officialScore for unpublished sessions and exposes it only when PUBLISHED', async () => {
  const origStudentFindOne = Student.findOne;
  const origExamStudentFind = ExamStudent.find;
  const origProctorSettingFindOne = ProctorSetting.findOne;

  const userId = new mongoose.Types.ObjectId();
  const studentId = new mongoose.Types.ObjectId();
  const now = Date.now();

  try {
    Student.findOne = async () => ({
      _id: studentId,
      fullName: 'Sinh viên Kiểm thử R7',
      studentCode: 'QA7001',
    });
    ProctorSetting.findOne = () => ({
      lean: async () => null,
    });
    ExamStudent.find = () => ({
      populate() { return this; },
      then(resolve) {
        return resolve([
          {
            _id: new mongoose.Types.ObjectId(),
            candidateCode: 'SBD-01',
            status: 'SUBMITTED',
            trustScore: 95,
            officialScore: 5.0,
            adjustedScore: 5.0,
            session: {
              _id: new mongoose.Types.ObjectId(),
              code: 'CA-WAIT',
              title: 'Ca Chưa Công Bố',
              status: 'COMPLETED',
              gradingStatus: 'AUTO_GRADED',
              startTime: new Date(now - 7200_000),
              endTime: new Date(now - 3600_000),
              durationMinutes: 60,
            },
          },
          {
            _id: new mongoose.Types.ObjectId(),
            candidateCode: 'SBD-02',
            status: 'SUBMITTED',
            trustScore: 98,
            officialScore: 7.5,
            adjustedScore: 7.5,
            session: {
              _id: new mongoose.Types.ObjectId(),
              code: 'CA-APPROVED',
              title: 'Ca Đã Duyệt Chưa Công Bố',
              status: 'COMPLETED',
              gradingStatus: 'APPROVED',
              startTime: new Date(now - 7000_000),
              endTime: new Date(now - 3400_000),
              durationMinutes: 60,
            },
          },
          {
            _id: new mongoose.Types.ObjectId(),
            candidateCode: 'SBD-03',
            status: 'COMPLETED',
            trustScore: 100,
            officialScore: 9.0,
            adjustedScore: 9.0,
            session: {
              _id: new mongoose.Types.ObjectId(),
              code: 'CA-PUB',
              title: 'Ca Đã Công Bố',
              status: 'COMPLETED',
              gradingStatus: 'PUBLISHED',
              startTime: new Date(now - 6800_000),
              endTime: new Date(now - 3200_000),
              durationMinutes: 60,
            },
          },
        ]);
      },
    });

    const req = {
      user: { _id: userId, email: 'qa7.student@sinhvien.edu.vn', role: 'student' },
      query: {},
    };
    const res = createMockRes();
    await examSubmissionController.getStudentExamSchedule(req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.sessions.length, 3);

    const byCode = Object.fromEntries(res.body.sessions.map((s) => [s.session.code, s]));
    assert.equal(byCode['CA-WAIT'].officialScore, null, 'AUTO_GRADED session must not leak score');
    assert.equal(byCode['CA-APPROVED'].officialScore, null, 'APPROVED (unpublished) session must not leak score');
    assert.equal(byCode['CA-PUB'].officialScore, 9.0, 'PUBLISHED session must expose officialScore');
  } finally {
    Student.findOne = origStudentFindOne;
    ExamStudent.find = origExamStudentFind;
    ProctorSetting.findOne = origProctorSettingFindOne;
  }

  // Frontend StudentPortalPage & StudentDashboard also guard averageScore & score display on PUBLISHED
  const studentPortal = readSource('src/pages/student/StudentPortalPage.tsx');
  const studentDashboard = readSource('src/pages/dashboard/StudentDashboard.tsx');
  assert.match(studentPortal, /s\.session\?\.gradingStatus === 'PUBLISHED'/);
  assert.match(studentPortal, /item\.session\?\.gradingStatus === 'PUBLISHED'/);
  assert.match(studentDashboard, /item\.session\?\.gradingStatus === 'PUBLISHED'/);
});

// ============================================================================
// BUG-R7-02: ExamRoom3D uses refs inside animate() to avoid stale cameraMode/autoRotate closures
// ============================================================================
test('BUG-R7-02: ExamRoom3D synchronizes cameraModeRef and autoRotateRef inside animate() loop', () => {
  const room3d = readSource('src/components/ExamRoom3D.tsx');
  assert.match(room3d, /const cameraModeRef = useRef/);
  assert.match(room3d, /const autoRotateRef = useRef/);
  assert.match(room3d, /const currentMode = cameraModeRef\.current;/);
  assert.match(room3d, /const isRotating = autoRotateRef\.current;/);
  assert.match(room3d, /if \(isRotating && \(currentMode === 'OVERVIEW' \|\| currentMode === 'FREE'\)\)/);
  assert.match(room3d, /cameraModeRef\.current = mode;/);
});

// ============================================================================
// BUG-R7-03: CandidateManagerModal keeps candidate list visible above-the-fold on Mobile 390x844
// ============================================================================
test('BUG-R7-03: CandidateManagerModal uses compact mobile header/KPI strip and explicit scrollable body height', () => {
  const modalSrc = readSource('src/pages/exam/CandidateManagerModal.tsx');
  assert.match(modalSrc, /h-\[90dvh\] max-h-\[90dvh\] flex flex-col/);
  assert.match(modalSrc, /data-testid="candidate-modal-scroll" className="flex-1 min-h-\[220px\] overflow-y-auto"/);
  assert.match(modalSrc, /grid grid-cols-4 gap-1\.5/);
  assert.match(modalSrc, /<span className="hidden sm:inline">In Danh Sách Ca Thi<\/span>/);
});

// ============================================================================
// BUG-R7-04: LiveProctor listens to window offline/online events for instant badge updates
// ============================================================================
test('BUG-R7-04: LiveProctor registers window offline/online listeners and combines browser online state with socketConnected', () => {
  const liveProctor = readSource('src/pages/exam/LiveProctor.tsx');
  assert.match(liveProctor, /const \[isBrowserOnline, setIsBrowserOnline\] = useState/);
  assert.match(liveProctor, /window\.addEventListener\('offline', handleBrowserOffline\)/);
  assert.match(liveProctor, /window\.addEventListener\('online', handleBrowserOnline\)/);
  assert.match(liveProctor, /isBrowserOnline && socketConnected/);
});

// ============================================================================
// BUG-R7-05: Publish grades returns studentCount and GradingReview never interpolates undefined
// ============================================================================
test('BUG-R7-05: approveAndPublishScores returns studentCount and GradingReview falls back safely', async () => {
  const origSessionFindById = ExamSession.findById;
  const origStudentFind = ExamStudent.find;
  const origMysqlSync = gradingService._syncPublishedScoresToMySQL;

  const sessionId = new mongoose.Types.ObjectId();
  const fakeSession = {
    _id: sessionId,
    code: 'CA-R7-PUB',
    gradingStatus: 'APPROVED',
    save: async () => fakeSession,
  };
  const fakeStudents = [
    { _id: new mongoose.Types.ObjectId(), adjustedScore: 8.5, autoGradeScore: 8.5, save: async () => {} },
    { _id: new mongoose.Types.ObjectId(), adjustedScore: 7.0, autoGradeScore: 7.0, save: async () => {} },
  ];

  try {
    ExamSession.findById = async () => fakeSession;
    ExamStudent.find = () => ({
      populate: async () => fakeStudents,
    });
    gradingService._syncPublishedScoresToMySQL = async () => 2;

    const result = await gradingService.approveAndPublishScores({
      sessionId: String(sessionId),
      appealDeadlineHours: 48,
      reviewNotes: 'OK',
      approvedBy: new mongoose.Types.ObjectId(),
    });

    assert.equal(result.gradingStatus, 'PUBLISHED');
    assert.equal(result.studentCount, 2);
    assert.equal(result.totalStudentsPublished, 2);
  } finally {
    ExamSession.findById = origSessionFindById;
    ExamStudent.find = origStudentFind;
    gradingService._syncPublishedScoresToMySQL = origMysqlSync;
  }

  const gradingReview = readSource('src/pages/exam/GradingReview.tsx');
  assert.match(gradingReview, /res\.data\.studentCount \?\?\s*res\.data\.totalStudentsPublished/);
  assert.doesNotMatch(gradingReview, /cho \$\{res\.data\.studentCount\} sinh viên/);
});

// ============================================================================
// UX-GAP-02, UX-GAP-05, UX-GAP-06: ExamResult stray 0, EduTechExamBuilder FILL_IN_BLANK, Newsfeed targetRoles & upload
// ============================================================================
test('UX-GAP-02/05/06: ExamResult avoids rendering 0 for option A, EduTechExamBuilder supports FILL_IN_BLANK simulator, Newsfeed supports targetRoles & direct attachment upload', async () => {
  // UX-GAP-05: ExamResult uses typeof === 'object' && !== null instead of short-circuiting numeric 0
  const examResult = readSource('src/pages/exam/ExamResult.tsx');
  assert.doesNotMatch(
    examResult,
    /\{q\.studentAnswer && typeof q\.studentAnswer === 'object'/
  );
  assert.match(
    examResult,
    /typeof q\.studentAnswer === 'object' &&\s*q\.studentAnswer !== null/
  );

  // UX-GAP-02: EduTechExamBuilder simulator renders FILL_IN_BLANK interactive input
  const builder = readSource('src/pages/exam/components/EduTechExamBuilder.tsx');
  assert.match(builder, /handleSubmitQuizSimulatorBlank/);
  assert.match(builder, /currentQ\.type === 'FILL_IN_BLANK'/);
  assert.match(builder, /aria-label="Nhập đáp án điền vào chỗ trống"/);

  // UX-GAP-06: Newsfeed has targetRoles selector + direct file upload input, and postController rejects 0-byte upload
  const newsfeed = readSource('src/pages/Newsfeed.tsx');
  assert.match(newsfeed, /id="post-target-type"/);
  assert.match(newsfeed, /id="post-attachment-file"/);
  assert.match(newsfeed, /\/posts\/upload-attachment/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-r7-post-'));
  const emptyFile = path.join(tmpDir, 'empty.txt');
  const validFile = path.join(tmpDir, 'notice.pdf');
  try {
    fs.writeFileSync(emptyFile, Buffer.alloc(0));
    fs.writeFileSync(validFile, '%PDF-1.4\nhello\n%%EOF\n');

    const resEmpty = createMockRes();
    await postController.uploadPostAttachment(
      { file: { path: emptyFile, filename: 'empty.txt', originalname: 'empty.txt', size: 0, mimetype: 'text/plain' } },
      resEmpty
    );
    assert.equal(resEmpty.statusCode, 422);
    assert.equal(resEmpty.body.code, 'EMPTY_FILE');
    assert.equal(fs.existsSync(emptyFile), false);

    const resValid = createMockRes();
    await postController.uploadPostAttachment(
      { file: { path: validFile, filename: 'post_123_notice.pdf', originalname: 'notice.pdf', size: 22, mimetype: 'application/pdf' } },
      resValid
    );
    assert.equal(resValid.statusCode, 200);
    assert.equal(resValid.body.success, true);
    assert.equal(resValid.body.data.url, '/uploads/post-attachments/post_123_notice.pdf');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
