/**
 * Script chuẩn bị / reset / dọn sạch bộ dữ liệu Demo Hội đồng (5 lớp khóa App ngoài & Lớp 5 MOSS)
 *
 * Cách dùng (chạy trong thư mục examguard-core):
 *   npm run demo:setup   -> Tạo 3 ca thi demo + 4 tệp nộp mẫu tại ../Demo_HoiDong/
 *   npm run demo:reset   -> Đặt lại trạng thái ca thi đang làm (100đ, chưa đình chỉ) & ca MOSS về REVIEWING
 *   npm run demo:clean   -> Xóa sạch toàn bộ dữ liệu demo khỏi MongoDB, ổ đĩa và thư mục Demo_HoiDong
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CORE_ROOT = path.resolve(__dirname, '..');
const WORKSPACE_ROOT = path.resolve(CORE_ROOT, '..');
const DEMO_FOLDER = path.join(WORKSPACE_ROOT, 'Demo_HoiDong');

const require = createRequire(path.join(CORE_ROOT, 'package.json'));
require('dotenv').config({ path: path.join(CORE_ROOT, '.env') });

const mongoose = require('mongoose');
const JSZip = require('jszip');

const User = require(path.join(CORE_ROOT, 'server/models/user.model'));
const Student = require(path.join(CORE_ROOT, 'server/models/student.model'));
const Course = require(path.join(CORE_ROOT, 'server/models/course.model'));
const ExamPaper = require(path.join(CORE_ROOT, 'server/models/examPaper.model'));
const ExamSession = require(path.join(CORE_ROOT, 'server/models/examSession.model'));
const ExamStudent = require(path.join(CORE_ROOT, 'server/models/examStudent.model'));
const ExamSubmission = require(path.join(CORE_ROOT, 'server/models/examSubmission.model'));
const ExamViolation = require(path.join(CORE_ROOT, 'server/models/examViolation.model'));
const { getSessionSubmissionSubdir, resolveSafeSubmissionPath, WHOLE_EXAM_FILE_KEY } = require(path.join(
  CORE_ROOT,
  'server/utils/submissionFile.helper'
));

const PAPER_CODE = 'DE-DEMO-TH-2026';
const LIVE_CODE = 'CA-DEMO-LIVE';
const SEB_CODE = 'CA-DEMO-SEB';
const MOSS_CODE = 'CA-DEMO-MOSS';
const ALL_SESSION_CODES = [LIVE_CODE, SEB_CODE, MOSS_CODE];
const DEMO_SEB_KEY = 'a'.repeat(64);
const BASE_URL = process.env.PUBLIC_APP_URL || 'http://localhost:3011';

function makeSql(names) {
  const [t1, t2, c1, c2, c3] = names;
  const rows = [];
  for (let i = 1; i <= 10; i++) {
    rows.push(`INSERT INTO ${t1} VALUES (${i}, 'SV${String(i).padStart(2, '0')}', 'Nguyen Van ${i}');`);
  }
  return `-- Bai thi thuc hanh Co so du lieu
CREATE TABLE ${t1} (${c1} INT PRIMARY KEY, ${c2} VARCHAR(20) UNIQUE, ${c3} VARCHAR(100) NOT NULL);
CREATE TABLE ${t2} (${c1} INT PRIMARY KEY, ma_ca VARCHAR(30) NOT NULL, ngay DATE, phong VARCHAR(10));
ALTER TABLE ${t2} ADD CONSTRAINT fk_sv FOREIGN KEY (${c1}) REFERENCES ${t1}(${c1});
${rows.join('\n')}
SELECT ${t1}.${c3}, COUNT(*) FROM ${t1}
JOIN ${t2} ON ${t1}.${c1} = ${t2}.${c1}
WHERE ${t2}.ngay > '2026-01-01'
GROUP BY ${t1}.${c3}
ORDER BY COUNT(*) DESC;
`;
}

async function makeZipBuf(filesMap) {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(filesMap)) {
    zip.file(name, content);
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

async function cleanup({ removeDemoFolder = true } = {}) {
  const sessions = await ExamSession.find({ code: { $in: ALL_SESSION_CODES } }).lean();
  const sIds = sessions.map((s) => s._id);
  const esDocs = sIds.length ? await ExamStudent.find({ session: { $in: sIds } }).lean() : [];
  const esIds = esDocs.map((e) => e._id);

  if (esIds.length) {
    await ExamViolation.deleteMany({ examStudent: { $in: esIds } });
    await ExamSubmission.deleteMany({ examStudent: { $in: esIds } });
    await ExamStudent.deleteMany({ _id: { $in: esIds } });
  }
  for (const s of sessions) {
    const { absDir } = getSessionSubmissionSubdir(s.code || String(s._id));
    try {
      fs.rmSync(absDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
  await ExamSession.deleteMany({ code: { $in: ALL_SESSION_CODES } });
  await ExamPaper.deleteMany({ code: PAPER_CODE });

  if (removeDemoFolder && fs.existsSync(DEMO_FOLDER)) {
    fs.rmSync(DEMO_FOLDER, { recursive: true, force: true });
  }
  console.log('✅ Đã dọn sạch dữ liệu Demo Hội đồng (MongoDB + tệp bài nộp' + (removeDemoFolder ? ' + thư mục Demo_HoiDong' : '') + ').');
}

function buildCleanDemoStudentPatch(now) {
  return {
    status: 'IN_EXAM',
    trustScore: 100,
    checkinAt: now,
    startedAt: now,
    submittedAt: null,
    disciplinePenalty: 'NONE',
    disciplineReason: '',
    disciplineBy: null,
    disciplineAt: null,
    autoGradeScore: null,
    adjustedScore: null,
    officialScore: null,
    grader: null,
    gradingNotes: '',
    extraTimeMinutes: 0,
    proctorOverrideUntil: null,
    lastProctorFrameAt: null,
    lastTelemetryLostAlertAt: null,
    webhookCooldowns: {},
    consecutiveNoFaceCount: 0,
    consecutiveImpersonationCount: 0,
    consecutiveOccludedCount: 0,
    consecutivePoseCount: 0,
    consecutiveGazeCount: 0,
    consecutiveSpoofCount: 0,
    pendingMultiFaceSince: null,
    checkInAttemptCount: 0,
    isCheckInLocked: false,
    checkInLockReason: '',
    deviceSessionId: '',
  };
}

async function resetSessionStudentsAndFiles(sessionDoc, sessionCode, now) {
  if (!sessionDoc) return;
  sessionDoc.status = 'IN_PROGRESS';
  sessionDoc.startTime = new Date(now.getTime() - 10 * 60000);
  sessionDoc.endTime = new Date(now.getTime() + 240 * 60000);
  sessionDoc.durationMinutes = 240;
  await sessionDoc.save();

  const sessionStudents = await ExamStudent.find({ session: sessionDoc._id });
  const ids = sessionStudents.map((e) => e._id);
  if (ids.length) {
    await ExamViolation.deleteMany({ examStudent: { $in: ids } });
    await ExamSubmission.deleteMany({ examStudent: { $in: ids } });
    await ExamStudent.updateMany(
      { _id: { $in: ids } },
      { $set: buildCleanDemoStudentPatch(now) }
    );
  }
  const { absDir } = getSessionSubmissionSubdir(sessionCode);
  try {
    fs.rmSync(absDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

async function resetLive() {
  const liveSession = await ExamSession.findOne({ code: LIVE_CODE });
  const sebSession = await ExamSession.findOne({ code: SEB_CODE });
  const mossSession = await ExamSession.findOne({ code: MOSS_CODE });
  if (!liveSession && !sebSession && !mossSession) {
    console.log('⚠️  Chưa có dữ liệu demo. Hãy chạy: npm run demo:setup');
    return;
  }

  const now = new Date();
  await resetSessionStudentsAndFiles(liveSession, LIVE_CODE, now);
  await resetSessionStudentsAndFiles(sebSession, SEB_CODE, now);

  if (mossSession) {
    mossSession.status = 'COMPLETED';
    mossSession.gradingStatus = 'REVIEWING';
    mossSession.approvedBy = null;
    mossSession.approvedAt = null;
    mossSession.publishedBy = null;
    mossSession.publishedAt = null;
    await mossSession.save();
  }

  console.log('✅ Đã đặt lại trạng thái Demo Hội đồng:');
  console.log(`   - ${LIVE_CODE} & ${SEB_CODE}: IN_EXAM, 100đ, làm mới startedAt/cooldowns/AI counters, xóa vi phạm & bài nộp cũ.`);
  console.log(`   - ${MOSS_CODE}: quay về trạng thái rọc phách ẩn danh (REVIEWING).`);
}

async function setup() {
  await cleanup({ removeDemoFolder: true });

  const adminUser = await User.findOne({ email: 'admin@examguard.edu.vn' }).lean();
  const teacherUser = await User.findOne({ email: 'anguyen@examguard.edu.vn' }).lean();
  const proctor2 = await User.findOne({
    _id: { $nin: [adminUser?._id, teacherUser?._id].filter(Boolean) },
    email: { $not: /sinhvien|student/i },
    status: 'active',
  }).lean();
  const studentUser = await User.findOne({ email: 'son.luc@sinhvien.edu.vn' }).lean();
  const studentDoc = await Student.findOne({
    $or: [{ user: studentUser?._id }, { email: 'son.luc@sinhvien.edu.vn' }],
  }).lean();
  const course = await Course.findOne().lean();

  if (!adminUser || !teacherUser || !proctor2 || !studentUser || !studentDoc || !course) {
    throw new Error('Thiếu dữ liệu tài khoản/môn học gốc trong MongoDB. Hãy khởi động server ít nhất 1 lần để seed DB.');
  }

  // 1. Tạo đề thi thực hành gồm 3 câu hỏi (minh họa chế độ nộp 1 tệp chung WHOLE_EXAM)
  const paper = await ExamPaper.create({
    code: PAPER_CODE,
    title: 'Thi Thực Hành Cơ Sở Dữ Liệu (Demo Hội Đồng)',
    subject: course._id,
    durationMinutes: 120,
    totalScore: 10,
    paperType: 'STRUCTURED_QUIZ',
    structureType: 'PURE_ESSAY',
    submissionMode: 'FILE_UPLOAD',
    status: 'ACTIVE',
    createdBy: adminUser._id,
    questions: [
      {
        stt: 1,
        type: 'ESSAY',
        content:
          'Câu 1 (3đ): Thiết kế sơ đồ ERD và lược đồ quan hệ chuẩn 3NF cho hệ thống Quản lý phòng thi bằng Visual Paradigm / MySQL Workbench.',
        score: 3,
        submissionMethod: 'FILE_UPLOAD',
        allowAttachment: true,
      },
      {
        stt: 2,
        type: 'ESSAY',
        content:
          'Câu 2 (3đ): Viết kịch bản SQL tạo các bảng SINH_VIEN, CA_THI, PHONG_THI kèm đầy đủ khóa chính, khóa ngoại, ràng buộc miền giá trị và dữ liệu mẫu.',
        score: 3,
        submissionMethod: 'FILE_UPLOAD',
        allowAttachment: true,
      },
      {
        stt: 3,
        type: 'ESSAY',
        content:
          'Câu 3 (4đ): Viết truy vấn thống kê số thí sinh theo từng ca thi và Stored Procedure tra cứu lịch thi. Nén toàn bộ sản phẩm của cả 3 câu vào 1 tệp .zip duy nhất để nộp.',
        score: 4,
        submissionMethod: 'FILE_UPLOAD',
        allowAttachment: true,
      },
    ],
  });
  const now = new Date();

  // 2. Ca 1: CA-DEMO-LIVE (Lớp 4 Chia sẻ màn hình + Lớp 3 Agent 1-click .cmd + Nộp file an toàn)
  const liveSession = await ExamSession.create({
    code: LIVE_CODE,
    title: '1. Demo Thi Thực Hành (Chia sẻ MH + Agent + Nộp file)',
    subject: course._id,
    examPaper: paper._id,
    examType: 'ONLINE_EXAM',
    status: 'IN_PROGRESS',
    startTime: new Date(now.getTime() - 10 * 60000),
    endTime: new Date(now.getTime() + 240 * 60000),
    durationMinutes: 240,
    proctor1: teacherUser._id,
    proctor2: proctor2._id,
    createdBy: adminUser._id,
    proctorConfig: {
      externalAppMode: true,
      kioskFullscreenLock: false,
      enableAntiCheatBrowser: false,
      enableWindowBlurCheck: false,
      enableFaceCheckIn: false,
      enableContinuousFaceVerify: false,
      tabLeaveLimit: 0,
      allowInternalCopyPaste: true,
      allowedExternalApps: ['VS Code', 'Visual Paradigm', 'Microsoft Word', 'MySQL Workbench'],
      prohibitedExternalApps: ['Zalo', 'Discord', 'Telegram', 'Messenger', 'ChatGPT', 'AnyDesk', 'UltraViewer', 'TeamViewer', 'OBS'],
      allowedWebDomains: ['docs.python.org', 'dev.mysql.com'],
      requireSebLockdown: false,
      requireScreenShare: true,
      screenSnapshotIntervalSec: 15,
      requireProcessAgent: true,
      submissionPolicy: {
        uploadScope: 'WHOLE_EXAM',
        maxFileSizeMB: 50,
        allowedExtensions: [],
        filenameRule: 'NONE',
        strictFilenameRule: false,
        rejectBuildJunkInZip: true,
      },
    },
  });

  const liveEs = await ExamStudent.create({
    session: liveSession._id,
    student: studentDoc._id,
    user: studentUser._id,
    candidateCode: 'SBD-DEMO-01',
    blindCode: 'PHACH_DEMO01',
    seatRow: 1,
    seatCol: 1,
    seatPin: '1234',
    status: 'IN_EXAM',
    trustScore: 100,
    checkinAt: now,
    startedAt: now,
    biometricMonitorMode: 'MANUAL_PROCTOR_ONLY',
  });

  // 3. Ca 2: CA-DEMO-SEB (Demo Lớp 2 cổng chặn Safe Exam Browser + Xuất .seb / AppLocker)
  const sebSession = await ExamSession.create({
    code: SEB_CODE,
    title: '2. Demo Cổng Chặn Safe Exam Browser (Lớp 2)',
    subject: course._id,
    examPaper: paper._id,
    examType: 'ONLINE_EXAM',
    status: 'IN_PROGRESS',
    startTime: new Date(now.getTime() - 10 * 60000),
    endTime: new Date(now.getTime() + 240 * 60000),
    durationMinutes: 240,
    proctor1: teacherUser._id,
    proctor2: proctor2._id,
    createdBy: adminUser._id,
    proctorConfig: {
      externalAppMode: true,
      kioskFullscreenLock: false,
      enableAntiCheatBrowser: false,
      enableWindowBlurCheck: false,
      enableFaceCheckIn: false,
      enableContinuousFaceVerify: false,
      allowedExternalApps: ['VS Code', 'Visual Paradigm', 'Microsoft Word'],
      prohibitedExternalApps: ['Zalo', 'Discord', 'Chrome', 'UltraViewer', 'AnyDesk'],
      allowedWebDomains: ['docs.python.org', 'dev.mysql.com'],
      requireSebLockdown: true,
      sebConfigKeys: [DEMO_SEB_KEY],
      requireScreenShare: false,
      requireProcessAgent: false,
    },
  });

  const sebEs = await ExamStudent.create({
    session: sebSession._id,
    student: studentDoc._id,
    user: studentUser._id,
    candidateCode: 'SBD-DEMO-SEB',
    blindCode: 'PHACH_SEB01',
    seatRow: 1,
    seatCol: 1,
    seatPin: '5678',
    status: 'IN_EXAM',
    trustScore: 100,
    checkinAt: now,
    startedAt: now,
    biometricMonitorMode: 'MANUAL_PROCTOR_ONLY',
  });

  // 4. Ca 3: CA-DEMO-MOSS (Demo Lớp 5 Rà soát độ giống ẩn danh -> Công bố giải phách)
  const mossSession = await ExamSession.create({
    code: MOSS_CODE,
    title: '3. Demo Chấm Rọc Phách & So Độ Giống MOSS (Lớp 5)',
    subject: course._id,
    examPaper: paper._id,
    examType: 'ONLINE_EXAM',
    status: 'COMPLETED',
    gradingStatus: 'REVIEWING',
    startTime: new Date(now.getTime() - 180 * 60000),
    endTime: new Date(now.getTime() - 60 * 60000),
    durationMinutes: 120,
    proctor1: teacherUser._id,
    proctor2: proctor2._id,
    createdBy: adminUser._id,
    proctorConfig: {
      externalAppMode: true,
      allowedExternalApps: ['VS Code', 'MySQL Workbench'],
      prohibitedExternalApps: ['Zalo', 'Discord', 'ChatGPT', 'UltraViewer'],
      submissionPolicy: {
        uploadScope: 'WHOLE_EXAM',
        maxFileSizeMB: 50,
      },
    },
  });

  const extraStudents = await Student.find({ _id: { $ne: studentDoc._id } }).limit(3).lean();
  const mossStudents = [studentDoc, ...extraStudents];

  const zipA = await makeZipBuf({ 'csdl_phongthi.sql': makeSql(['sinh_vien', 'phong_thi', 'id_sv', 'ma_sv', 'ho_ten']) });
  const zipB = await makeZipBuf({ 'baitap_csdl.sql': makeSql(['thi_sinh', 'ca_hoc', 'ma_ts', 'so_bd', 'ten_day_du']) });
  const zipC = await makeZipBuf({
    'dijkstra.py':
      "import heapq\ndef shortest_path(graph, start):\n    dist = {start: 0}\n    pq = [(0, start)]\n    while pq:\n        d, u = heapq.heappop(pq)\n        if d > dist.get(u, 10**9): continue\n        for v, w in graph.get(u, []):\n            nd = d + w\n            if nd < dist.get(v, 10**9):\n                dist[v] = nd\n                heapq.heappush(pq, (nd, v))\n    return dist\nprint(shortest_path({'A':[('B',3),('C',5)],'B':[('C',1)]}, 'A'))\n",
  });

  const mossSpecs = [
    { stu: mossStudents[0], sbd: 'SBD-MOSS-A', blind: 'PHACH_MOSS_A', buf: zipA, name: '2310900087_LucVanSon_BaiThi.zip' },
    { stu: mossStudents[1], sbd: 'SBD-MOSS-B', blind: 'PHACH_MOSS_B', buf: zipB, name: 'svB_doi_ten_bang_cot.zip' },
    { stu: mossStudents[2], sbd: 'SBD-MOSS-C', blind: 'PHACH_MOSS_C', buf: zipC, name: 'svC_thuat_toan_doc_lap.zip' },
    { stu: mossStudents[3], sbd: 'SBD-MOSS-D', blind: 'PHACH_MOSS_D', buf: zipA, name: 'svD_chep_nguyen_file_svA.zip' },
  ];

  const { relDir, absDir } = getSessionSubmissionSubdir(MOSS_CODE);
  fs.mkdirSync(absDir, { recursive: true });
  for (let i = 0; i < mossSpecs.length; i++) {
    const sp = mossSpecs[i];
    if (!sp.stu) continue;
    const esDoc = await ExamStudent.create({
      session: mossSession._id,
      student: sp.stu._id,
      user: sp.stu.user || undefined,
      candidateCode: sp.sbd,
      blindCode: sp.blind,
      seatRow: 1,
      seatCol: i + 1,
      seatPin: `330${i}`,
      status: 'SUBMITTED',
      trustScore: 100,
      checkinAt: new Date(now.getTime() - 175 * 60000),
      startedAt: new Date(now.getTime() - 175 * 60000),
      submittedAt: new Date(now.getTime() - 65 * 60000),
    });
    const rel = `${relDir}/${sp.blind}_whole.zip`;
    const abs = resolveSafeSubmissionPath(rel);
    fs.writeFileSync(abs, sp.buf);
    const sha256 = crypto.createHash('sha256').update(sp.buf).digest('hex');
    await ExamSubmission.create({
      examStudent: esDoc._id,
      student: sp.stu._id,
      session: mossSession._id,
      examPaper: paper._id,
      status: 'SUBMITTED',
      submittedAt: new Date(now.getTime() - 65 * 60000),
      answers: {
        [WHOLE_EXAM_FILE_KEY]: {
          storageName: rel,
          fileUrl: `/api/exam/submission-files/${esDoc._id}/${WHOLE_EXAM_FILE_KEY}`,
          fileName: sp.name,
          blindFileName: `${sp.blind}_BaiLamChung.zip`,
          fileSize: sp.buf.length,
          fileExt: '.zip',
          sha256,
          isWholeExam: true,
        },
      },
    });
  }

  // 5. Tạo thư mục Demo_HoiDong với 4 tệp upload mẫu + hướng dẫn nhanh
  fs.mkdirSync(DEMO_FOLDER, { recursive: true });
  fs.writeFileSync(path.join(DEMO_FOLDER, '2310900087_LucVanSon_BaiThi.zip'), zipA);

  // Tệp giả mạo .exe đổi đuôi thành .zip (chữ ký PE MZ...)
  const fakeExe = Buffer.concat([Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]), Buffer.from('Fake PE executable renamed to zip for defense demo')]);
  fs.writeFileSync(path.join(DEMO_FOLDER, 'gia_mao_ma_doc_exe.zip'), fakeExe);

  // Tệp .zip rỗng (0 tệp bên trong)
  const emptyZip = await new JSZip().generateAsync({ type: 'nodebuffer' });
  fs.writeFileSync(path.join(DEMO_FOLDER, 'tep_zip_rong.zip'), emptyZip);

  // Tệp .zip chứa thư mục rác node_modules
  const junkZip = await makeZipBuf({
    'main.sql': 'SELECT 1;',
    'node_modules/fake-pkg/index.js': 'module.exports = 42;',
  });
  fs.writeFileSync(path.join(DEMO_FOLDER, 'tep_zip_chua_node_modules.zip'), junkZip);

  const guide = `\uFEFFHƯỚNG DẪN DEMO HỘI ĐỒNG — EXAMGUARD AI (5 LỚP APP NGOÀI)
=============================================================

1. TÀI KHOẢN ĐĂNG NHẬP (http://localhost:3011/login)
   - Cửa sổ 1 (Giảng viên / Giám thị): anguyen@examguard.edu.vn / 123456
     (hoặc Quản trị toàn quyền: admin@examguard.edu.vn / 123456)
   - Cửa sổ 2 (Ẩn danh — Thí sinh):   son.luc@sinhvien.edu.vn / 123456

2. ĐƯỜNG DẪN MỞ NHANH TRONG BUỔI BẢO VỆ
   [Demo Lớp 3 + Lớp 4 + Nộp file an toàn — CA-DEMO-LIVE]
   - Thí sinh vào thi : ${BASE_URL}/take-exam/${liveEs._id}
   - Giám thị coi thi : ${BASE_URL}/live-proctor/${liveSession._id}
   - Sửa ca & Xuất kit: ${BASE_URL}/exam-sessions  (tìm mã CA-DEMO-LIVE)

   [Demo Lớp 2 — Cổng chặn Safe Exam Browser — CA-DEMO-SEB]
   - Thí sinh mở bằng Chrome thường (bị chặn 0 câu hỏi):
     ${BASE_URL}/take-exam/${sebEs._id}

   [Demo Lớp 5 — Rọc phách ẩn danh & So độ giống MOSS — CA-DEMO-MOSS]
   - Giảng viên chấm & bấm "Rà soát độ giống bài":
     ${BASE_URL}/grading-review/${mossSession._id}

3. 4 TỆP MẪU UPLOAD TRONG THƯ MỤC NÀY (Demo_HoiDong)
   - gia_mao_ma_doc_exe.zip        -> Nộp thử: server chặn vì Magic Bytes là .exe (MZ)
   - tep_zip_rong.zip              -> Nộp thử: server chặn vì nén rỗng không có bài
   - tep_zip_chua_node_modules.zip -> Nộp thử: server chặn vì chứa rác build node_modules/
   - 2310900087_LucVanSon_BaiThi.zip -> Nộp thật thành công, có SHA-256 & ẩn tên khi chấm

4. LỆNH CHẠY NHANH (trong thư mục examguard-core)
   - Tập dượt lại từ đầu (reset về 100đ & REVIEWING):  npm run demo:reset
   - Tạo lại toàn bộ dữ liệu demo + tệp mẫu:           npm run demo:setup
   - Dọn sạch sau khi bảo vệ xong:                     npm run demo:clean
`;
  fs.writeFileSync(path.join(DEMO_FOLDER, 'HUONG_DAN_DEMO.txt'), guide, 'utf8');

  console.log('\n🎉 ĐÃ CHUẨN BỊ XONG BỘ DEMO HỘI ĐỒNG!');
  console.log(`📁 Thư mục tệp mẫu & hướng dẫn: ${DEMO_FOLDER}`);
  console.log(`🔗 [Thí sinh - CA-DEMO-LIVE]  ${BASE_URL}/take-exam/${liveEs._id}`);
  console.log(`🔗 [Giám thị - CA-DEMO-LIVE]  ${BASE_URL}/live-proctor/${liveSession._id}`);
  console.log(`🔗 [Thí sinh - CA-DEMO-SEB]   ${BASE_URL}/take-exam/${sebEs._id}`);
  console.log(`🔗 [Chấm & MOSS - CA-DEMO-MOSS] ${BASE_URL}/grading-review/${mossSession._id}`);
}

const cmd = process.argv[2] || '--setup';
try {
  await mongoose.connect(process.env.MONGO_URI);
  if (cmd === '--setup') await setup();
  else if (cmd === '--reset-live' || cmd === '--reset') await resetLive();
  else if (cmd === '--cleanup' || cmd === '--clean') await cleanup({ removeDemoFolder: true });
  else throw new Error(`Tham số không hợp lệ: ${cmd}. Dùng --setup | --reset | --clean`);
} finally {
  await mongoose.disconnect().catch(() => {});
}
