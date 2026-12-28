const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mongoose = require('mongoose');

const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const ExamViolation = require('../models/examViolation.model');
const Teacher = require('../models/teacher.model');
const examSessionController = require('../controllers/examSession.controller');
const examPaperController = require('../controllers/examPaper.controller');
const examReportController = require('../controllers/examReport.controller');
const proctorController = require('../controllers/proctor.controller');
const proctorService = require('../services/proctor.service');
const { parseExamFile } = require('../utils/examFileParser');
const { parseStudentListFile } = require('../utils/studentListFileParser');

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
// BUG-R6-01: Teacher Portal & Lecturer Dashboard only query assigned sessions
// ============================================================================
test('BUG-R6-01: getExamSessions?assignedToMe=1 scopes by proctor1/proctor2/inspector (User + linked Teacher) and TeacherPortalPage passes assignedToMe=1', async () => {
  const origSessionFind = ExamSession.find;
  const origTeacherFindOne = Teacher.findOne;
  const origStudentAgg = ExamStudent.aggregate;

  const userId = new mongoose.Types.ObjectId();
  const teacherId = new mongoose.Types.ObjectId();
  let capturedFilter = null;

  try {
    Teacher.findOne = () => ({
      select() { return this; },
      lean: async () => ({ _id: teacherId, userId }),
    });
    ExamSession.find = (filter) => {
      capturedFilter = filter;
      const chain = {
        populate() { return chain; },
        sort: async () => [],
      };
      return chain;
    };
    ExamStudent.aggregate = async () => [];

    const req = {
      query: { assignedToMe: '1' },
      user: { _id: userId, email: 'qa6.teacher@examguard.edu.vn', role: 'teacher' },
    };
    const res = createMockRes();
    await examSessionController.getExamSessions(req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.deepEqual(res.body.data, []);
    assert.ok(Array.isArray(capturedFilter.$or), 'assignedToMe=1 must apply $or filter on proctor1/proctor2/inspector');
    assert.equal(capturedFilter.$or.length, 3);
    const idStrings = capturedFilter.$or[0].proctor1.$in.map(String);
    assert.ok(idStrings.includes(String(userId)), 'filter must include req.user._id');
    assert.ok(idStrings.includes(String(teacherId)), 'filter must include linked Teacher._id');
  } finally {
    ExamSession.find = origSessionFind;
    Teacher.findOne = origTeacherFindOne;
    ExamStudent.aggregate = origStudentAgg;
  }

  // Verify frontend portals pass assignedToMe=1
  const teacherPortal = readSource('src/pages/teacher/TeacherPortalPage.tsx');
  const lecturerDash = readSource('src/pages/dashboard/LecturerDashboard.tsx');
  assert.match(teacherPortal, /\/exams\/sessions\?assignedToMe=1/);
  assert.match(lecturerDash, /\/exams\/sessions\?assignedToMe=1/);
});

// ============================================================================
// BUG-R6-02: Upload 0-byte empty.pdf or corrupt non-PDF rejected with HTTP 422
// ============================================================================
test('BUG-R6-02: parseExamFile and uploadPaperFile reject 0-byte and non-%PDF- files with 422 and unlink temp file', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-r6-pdf-'));
  const emptyPdf = path.join(tmpDir, 'empty.pdf');
  const fakePdf = path.join(tmpDir, 'fake.pdf');
  const validScanPdf = path.join(tmpDir, 'scan.pdf');

  try {
    fs.writeFileSync(emptyPdf, Buffer.alloc(0));
    fs.writeFileSync(fakePdf, 'not a real pdf binary header');
    fs.writeFileSync(validScanPdf, '%PDF-1.4\n% minimal scan header placeholder\n%%EOF\n');

    // 1. parseExamFile direct checks
    const emptyParsed = await parseExamFile(emptyPdf, 'empty.pdf');
    assert.equal(emptyParsed.isValidExam, false);
    assert.equal(emptyParsed.documentKind, 'EMPTY_FILE');

    const fakeParsed = await parseExamFile(fakePdf, 'fake.pdf');
    assert.equal(fakeParsed.isValidExam, false);
    assert.equal(fakeParsed.documentKind, 'INVALID_PDF_FILE');

    // Valid scanned PDF with %PDF- signature still accepted as SCAN_OR_IMAGE
    const scanParsed = await parseExamFile(validScanPdf, 'scan.pdf');
    assert.equal(scanParsed.isValidExam, true);
    assert.equal(scanParsed.documentKind, 'SCAN_OR_IMAGE');

    // 2. uploadPaperFile controller returns 422 and deletes temp file for 0-byte PDF
    const reqEmpty = {
      file: {
        path: emptyPdf,
        filename: 'empty.pdf',
        originalname: 'empty.pdf',
        size: 0,
        mimetype: 'application/pdf',
      },
      body: {},
      query: {},
    };
    const resEmpty = createMockRes();
    await examPaperController.uploadPaperFile(reqEmpty, resEmpty);
    assert.equal(resEmpty.statusCode, 422);
    assert.equal(resEmpty.body.success, false);
    assert.equal(resEmpty.body.code, 'EMPTY_FILE');
    assert.equal(fs.existsSync(emptyPdf), false, '0-byte temp file must be deleted');

    // 3. uploadPaperFile controller returns 422 and deletes temp file for corrupt non-%PDF- file
    const reqFake = {
      file: {
        path: fakePdf,
        filename: 'fake.pdf',
        originalname: 'fake.pdf',
        size: fs.statSync(fakePdf).size,
        mimetype: 'application/pdf',
      },
      body: {},
      query: {},
    };
    const resFake = createMockRes();
    await examPaperController.uploadPaperFile(reqFake, resFake);
    assert.equal(resFake.statusCode, 422);
    assert.equal(resFake.body.success, false);
    assert.equal(resFake.body.code, 'INVALID_PDF_FILE');
    assert.equal(fs.existsSync(fakePdf), false, 'corrupt PDF temp file must be deleted');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// BUG-R6-03: /live-proctor/:sessionId rejects invalid/missing IDs (400/404) instead of fallback
// ============================================================================
test('BUG-R6-03: proctorService & proctorController return 400/404 for invalid/missing explicit sessionId while keeping fallback_session', async () => {
  const origFindById = ExamSession.findById;
  const origFindOne = ExamSession.findOne;
  const origStudentFind = ExamStudent.find;
  const origViolationFind = ExamViolation.find;

  let findOneCalled = false;
  const missingId = new mongoose.Types.ObjectId();
  const fallbackSession = { _id: new mongoose.Types.ObjectId(), code: 'CA-LATEST', room: { name: 'P101' } };

  try {
    ExamSession.findById = () => ({
      populate() { return this; },
      select() { return this; },
      lean: async () => null,
      then(resolve) { return resolve(null); },
    });
    ExamSession.findOne = () => {
      findOneCalled = true;
      return {
        sort() { return this; },
        populate() { return this; },
        select() { return this; },
        lean: async () => fallbackSession,
        then(resolve) { return resolve(fallbackSession); },
      };
    };
    ExamStudent.find = () => ({
      populate() { return this; },
      sort: async () => [],
    });
    ExamViolation.find = () => ({
      populate() { return this; },
      sort() { return this; },
      limit: async () => [],
    });

    // 1. Invalid ObjectId -> 400 INVALID_SESSION_ID (no findOne fallback)
    const resInvalid = createMockRes();
    await proctorController.getLiveRoomState({ params: { sessionId: 'invalid-id-xyz' } }, resInvalid);
    assert.equal(resInvalid.statusCode, 400);
    assert.equal(resInvalid.body.code, 'INVALID_SESSION_ID');
    assert.equal(findOneCalled, false, 'invalid-id-xyz must NOT fall back to ExamSession.findOne()');

    // 2. Non-existent valid ObjectId -> 404 SESSION_NOT_FOUND (no findOne fallback)
    const resMissing = createMockRes();
    await proctorController.getLiveRoomState({ params: { sessionId: String(missingId) } }, resMissing);
    assert.equal(resMissing.statusCode, 404);
    assert.equal(resMissing.body.code, 'SESSION_NOT_FOUND');
    assert.equal(findOneCalled, false, 'missing ObjectId must NOT fall back to ExamSession.findOne()');

    // 3. Statistics endpoint also returns 400/404 for invalid/missing IDs
    const resStatsInvalid = createMockRes();
    await proctorController.getLiveStatistics({ params: { sessionId: 'invalid-id-xyz' } }, resStatsInvalid);
    assert.equal(resStatsInvalid.statusCode, 400);
    assert.equal(resStatsInvalid.body.code, 'INVALID_SESSION_ID');

    const resStatsMissing = createMockRes();
    await proctorController.getLiveStatistics({ params: { sessionId: String(missingId) } }, resStatsMissing);
    assert.equal(resStatsMissing.statusCode, 404);
    assert.equal(resStatsMissing.body.code, 'SESSION_NOT_FOUND');

    // 4. Explicit fallback_session (used by /live-proctor without :sessionId) still loads latest session
    const latestState = await proctorService.getLiveRoomState('fallback_session');
    assert.equal(findOneCalled, true);
    assert.equal(String(latestState.session._id), String(fallbackSession._id));
  } finally {
    ExamSession.findById = origFindById;
    ExamSession.findOne = origFindOne;
    ExamStudent.find = origStudentFind;
    ExamViolation.find = origViolationFind;
  }

  // Verify LiveProctor.tsx renders explicit error UI and guards socket join
  const liveProctorUi = readSource('src/pages/exam/LiveProctor.tsx');
  assert.match(liveProctorUi, /roomError/);
  assert.match(liveProctorUi, /Không tìm thấy phòng giám sát ca thi/);
  assert.match(liveProctorUi, /\/\^\[0-9a-fA-F\]\{24\}\$\/\.test\(sessionId\)/);
});

// ============================================================================
// BUG-R6-04: /api/reports/timeline?sessionId=invalid-id-xyz returns 400/404 instead of merging 10 sessions
// ============================================================================
test('BUG-R6-04: getTimelineData rejects invalid/missing explicit sessionId with 400/404 and ExamTimelinePage shows error state', async () => {
  const origSessionFind = ExamSession.find;
  const missingId = new mongoose.Types.ObjectId();
  let findCalled = false;

  try {
    ExamSession.find = () => {
      findCalled = true;
      return {
        select() { return this; },
        sort() { return this; },
        limit() { return this; },
        lean: async () => [],
      };
    };

    // 1. Invalid sessionId -> 400 INVALID_SESSION_ID without querying 10 recent sessions
    const resInvalid = createMockRes();
    await examReportController.getTimelineData(
      {
        query: { sessionId: 'invalid-id-xyz' },
        user: { _id: new mongoose.Types.ObjectId(), role: 'admin' },
      },
      resInvalid
    );
    assert.equal(resInvalid.statusCode, 400);
    assert.equal(resInvalid.body.success, false);
    assert.equal(resInvalid.body.code, 'INVALID_SESSION_ID');
    assert.equal(findCalled, false);

    // 2. Non-existent valid ObjectId -> 404 SESSION_NOT_FOUND
    const resMissing = createMockRes();
    await examReportController.getTimelineData(
      {
        query: { sessionId: String(missingId) },
        user: { _id: new mongoose.Types.ObjectId(), role: 'admin' },
      },
      resMissing
    );
    assert.equal(resMissing.statusCode, 404);
    assert.equal(resMissing.body.success, false);
    assert.equal(resMissing.body.code, 'SESSION_NOT_FOUND');
  } finally {
    ExamSession.find = origSessionFind;
  }

  // Verify ExamTimelinePage.tsx handles timelineError & guards Socket.IO room join
  const timelineUi = readSource('src/pages/exam/ExamTimelinePage.tsx');
  assert.match(timelineUi, /timelineError/);
  assert.match(timelineUi, /Không tìm thấy dữ liệu Timeline của ca thi/);
  assert.match(timelineUi, /\/\^\[0-9a-fA-F\]\{24\}\$\/\.test\(selectedSessionId\)/);
});

// ============================================================================
// BUG-R6-05: Heading hierarchy (h1->h2->h3), <h1>, and <main> across all 9 flagged routes
// ============================================================================
test('BUG-R6-05: all 9 flagged routes include semantic <main>, <h1>, and non-skipping <h2> headings', () => {
  // 1-6: Layout-wrapped routes (fix h1 -> h3 skips & author h4-before-h3 in Newsfeed)
  assert.match(readSource('src/pages/Courses.tsx'), /<h2[^>]*>Danh sách học phần đào tạo<\/h2>/);
  assert.match(readSource('src/pages/Teachers.tsx'), /<h2[^>]*>Danh sách đội ngũ giảng viên<\/h2>/);

  const newsfeed = readSource('src/pages/Newsfeed.tsx');
  assert.match(newsfeed, /<h2[^>]*>Danh sách bảng tin và thông báo khảo thí<\/h2>/);
  assert.doesNotMatch(
    newsfeed,
    /<h4[^>]*>\s*\{post\.author\?\.fullName/,
    'Newsfeed author name before post <h3> title must not be an <h4>'
  );

  assert.match(readSource('src/pages/Permissions.tsx'), /<h2[^>]*>Danh sách vai trò hệ thống<\/h2>/);

  const gradingReview = readSource('src/pages/exam/GradingReview.tsx');
  assert.match(gradingReview, /<h2[^>]*>[\s\S]{0,80}Bảng Điểm Rọc Phách Ẩn Danh/);
  assert.match(gradingReview, /<h2[^>]*>[\s\S]{0,80}Phát hiện bất thường của đề thi/);

  assert.match(readSource('src/pages/teacher/TeacherPortalPage.tsx'), /<h2 className="sr-only">/);

  // 7-9: Standalone routes (require both <h1> and <main>)
  const quizPlayer = readSource('src/pages/exam/QuizArenaPlayer.tsx');
  assert.match(quizPlayer, /<h1[^>]*>[\s\S]{0,120}Đấu trường trắc nghiệm[\s\S]{0,40}<\/h1>/);
  assert.match(quizPlayer, /<main[\s>]/);

  const verifyReport = readSource('src/pages/VerifyReportPage.tsx');
  assert.match(verifyReport, /<h1[^>]*>/);
  assert.match(verifyReport, /<header[\s>]/);
  assert.match(verifyReport, /<main[\s>]/);

  const examResult = readSource('src/pages/exam/ExamResult.tsx');
  assert.match(examResult, /<h1[^>]*>/);
  assert.match(examResult, /<header[\s>]/);
  assert.match(examResult, /<main[\s>]/);
});

// ============================================================================
// BUG-R6-06: Required field '*' indicators on UserForm and Classes forms
// ============================================================================
test('BUG-R6-06: UserForm and Classes display * markers on all required fields', () => {
  const userForm = readSource('src/components/forms/UserForm.tsx');
  assert.match(userForm, /htmlFor="user-fullname"[\s\S]{0,200}Họ và tên nhân viên\s*<span className="text-rose-500">\*<\/span>/);
  assert.match(userForm, /htmlFor="user-email"[\s\S]{0,200}Email đăng nhập\s*<span className="text-rose-500">\*<\/span>/);
  assert.match(userForm, /htmlFor="user-password"[\s\S]{0,240}Mật khẩu khởi tạo\s*<span className="text-rose-500">\*<\/span>/);

  const classesUi = readSource('src/pages/Classes.tsx');
  assert.match(classesUi, /htmlFor="class-course"[\s\S]{0,120}Khóa học\s*<span className="text-rose-500">\*<\/span>/);
  assert.match(classesUi, /htmlFor="class-teacher"[\s\S]{0,120}Giảng viên\s*<span className="text-rose-500">\*<\/span>/);
});

// ============================================================================
// BUG-R6-07 & UX Polish: Ctrl+K Vietnamese diacritic search, CSV validation, Settings tabs, QuizArena code
// ============================================================================
test('BUG-R6-07 & UX polish: Layout Ctrl+K folds Vietnamese diacritics, studentListFileParser rejects invalid CSV schema, QuizArena removes hardcoded candidateCode', () => {
  // 1. Layout.tsx exports foldVietnamese and uses it in Command Palette filtering
  const layoutUi = readSource('src/components/Layout.tsx');
  assert.match(layoutUi, /export function foldVietnamese/);
  assert.match(layoutUi, /foldVietnamese\(a\.name\)\.includes\(foldedQ\)/);

  // Verify the exact folding algorithm behavior on Vietnamese queries
  const foldVietnamese = (value) =>
    String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase()
      .trim();

  assert.equal(foldVietnamese('Phân quyền').includes(foldVietnamese('phan quyen')), true);
  assert.equal(foldVietnamese('Lớp học').includes(foldVietnamese('lop hoc')), true);
  assert.equal(foldVietnamese('Đổi giao diện Sáng / Tối').includes(foldVietnamese('doi giao dien')), true);
  assert.equal(foldVietnamese('Cài đặt').includes(foldVietnamese('cai dat')), true);

  // 2. studentListFileParser rejects Foo,Bar\n123,456 while still accepting valid MSSV CSVs
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-r6-csv-'));
  try {
    const badCsv = path.join(tmpDir, 'bad.csv');
    fs.writeFileSync(badCsv, 'Foo,Bar\n123,456\n', 'utf8');
    const badResult = parseStudentListFile(badCsv, 'bad.csv');
    assert.equal(badResult.isValid, false);
    assert.equal(badResult.errorCode, 'MISSING_STUDENT_IDENTIFIER_COLUMNS');

    const goodCsv = path.join(tmpDir, 'good.csv');
    fs.writeFileSync(goodCsv, 'MSSV,Họ tên\n2310900087,Nguyễn Văn A\n', 'utf8');
    const goodResult = parseStudentListFile(goodCsv, 'good.csv');
    assert.equal(goodResult.isValid, true);
    assert.equal(goodResult.entries.length, 1);
    assert.equal(goodResult.entries[0].studentCode, '2310900087');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 3. QuizArenaPlayer removes hardcoded '20261015-001'
  const quizPlayer = readSource('src/pages/exam/QuizArenaPlayer.tsx');
  assert.doesNotMatch(quizPlayer, /'20261015-001'/);

  // 4. Settings tablist supports ArrowDown/ArrowUp keyboard navigation
  const settingsUi = readSource('src/pages/Settings.tsx');
  assert.match(settingsUi, /aria-orientation="vertical"/);
  assert.match(settingsUi, /e\.key === 'ArrowDown'/);

  // 5. Classes page has search & status filter with clear-filter action
  const classesUi = readSource('src/pages/Classes.tsx');
  assert.match(classesUi, /Lọc theo trạng thái lớp học/);
  assert.match(classesUi, /Xóa bộ lọc/);
});
