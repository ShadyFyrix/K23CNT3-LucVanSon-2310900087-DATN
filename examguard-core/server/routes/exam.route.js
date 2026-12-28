/**
 * =========================================================================
 * EXAM ROUTES (Tuân thủ Single Responsibility & Clean Routing)
 * Định tuyến các API theo phân hệ:
 *   - /papers:       Ủy quyền cho ExamPaperController
 *   - /rooms:        Ủy quyền cho ExamSessionController
 *   - /sessions:     Ủy quyền cho ExamSessionController
 *   - /questions...: Ủy quyền cho ExamSubmissionController
 * =========================================================================
 */

const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const examPaperController = require('../controllers/examPaper.controller');
const examSessionController = require('../controllers/examSession.controller');
const examSubmissionController = require('../controllers/examSubmission.controller');
const proctorController = require('../controllers/proctor.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { requireStaffOrAdmin, isStaffOrAdminUser, enforceProctorTimeWindow, requireAssignedOrExamOffice } = require('../middlewares/examAuth.middleware');
const { checkPermission, collectUserPermissions } = require('../middlewares/permission.middleware');
const { PERMISSIONS } = require('../constants/permissions');

const requireStaffOrPaperAccess = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Yêu cầu xác thực danh tính.' });
  }
  const perms = collectUserPermissions(req.user);
  if (
    isStaffOrAdminUser(req.user) ||
    perms.has(PERMISSIONS.SUPER_ADMIN) ||
    perms.has(PERMISSIONS.PAPERS.VIEW) ||
    perms.has(PERMISSIONS.PAPERS.MANAGE)
  ) {
    return next();
  }
  return res.status(403).json({
    success: false,
    code: 'FORBIDDEN_ROLE',
    message: 'Truy cập bị từ chối: Bạn không có quyền xem ngân hàng đề thi.'
  });
};

const examComputeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: process.env.NODE_ENV === 'test' ? 1000 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: 'COMPUTE_RATE_LIMITED',
    message: 'Bạn đang gửi quá nhiều yêu cầu xử lý mã nguồn/AI. Vui lòng chờ một phút.'
  }
});

const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const {
  SUBMISSION_UPLOAD_DIR,
  SYSTEM_MAX_FILE_BYTES,
  SYSTEM_MAX_FILE_MB,
  ensureSubmissionDir,
  isAllowedExtension,
  checkDiskCapacity,
} = require('../utils/submissionFile.helper');

const submissionUploadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: process.env.NODE_ENV === 'test' ? 1000 : 20,
  keyGenerator: (req) => (req.user?._id ? `u:${req.user._id}` : 'anonymous'),
  validate: { keyGeneratorIpFallback: false },
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: 'UPLOAD_RATE_LIMITED',
    message: 'Bạn tải tệp lên quá nhiều lần trong thời gian ngắn. Vui lòng chờ vài phút rồi thử lại.',
  },
});

ensureSubmissionDir();
const submissionTmpDir = path.join(SUBMISSION_UPLOAD_DIR, '_incoming');
ensureSubmissionDir(submissionTmpDir);

const studentSubmissionStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    ensureSubmissionDir(submissionTmpDir);
    cb(null, submissionTmpDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const rand = crypto.randomBytes(8).toString('hex');
    cb(null, `sub_${Date.now()}_${rand}${ext}`);
  },
});

const studentSubmissionUpload = multer({
  storage: studentSubmissionStorage,
  limits: { fileSize: SYSTEM_MAX_FILE_BYTES },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (isAllowedExtension(ext)) {
      cb(null, true);
    } else {
      cb(
        new Error(
          `Định dạng tệp "${ext || '(không rõ)'}" không được phép tải lên! Chỉ chấp nhận tệp nén (.zip, .rar, .7z), tài liệu (.pdf, .docx, .xlsx, .pptx), sơ đồ/CSDL (.vpp, .sql), mã nguồn an toàn (.py, .cpp, .c, .java, .cs, .txt, .json) hoặc ảnh (.png, .jpg, .webp).`
        )
      );
    }
  },
});

const preUploadDiskGuard = async (req, res, next) => {
  try {
    const contentLength = Number(req.headers['content-length'] || 0);
    const disk = await checkDiskCapacity(contentLength);
    if (!disk.ok) {
      return res.status(507).json({
        success: false,
        code: 'DISK_SPACE_LOW',
        freeMB: disk.freeMB,
        minFreeDiskMB: disk.minFreeDiskMB,
        message: `Máy chủ lưu trữ đang gần đầy (còn ${disk.freeMB} MB trống, yêu cầu tối thiểu ${disk.minFreeDiskMB} MB). Vui lòng báo Giám thị/Quản trị viên ngay!`,
      });
    }
    return next();
  } catch {
    return next();
  }
};

const uploadDir = path.join(__dirname, '..', '..', 'uploads', 'exam-papers');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const mediaUploadDir = path.join(__dirname, '..', '..', 'uploads', 'question-media');
if (!fs.existsSync(mediaUploadDir)) {
  fs.mkdirSync(mediaUploadDir, { recursive: true });
}

const questionAttachmentDir = path.join(__dirname, '..', '..', 'uploads', 'question-attachments');
if (!fs.existsSync(questionAttachmentDir)) {
  fs.mkdirSync(questionAttachmentDir, { recursive: true });
}

const studentImportDir = path.join(__dirname, '..', '..', 'uploads', 'student-imports');
if (!fs.existsSync(studentImportDir)) {
  fs.mkdirSync(studentImportDir, { recursive: true });
}

const aiDocUploadDir = path.join(__dirname, '..', '..', 'uploads', 'ai-quiz-tmp');
if (!fs.existsSync(aiDocUploadDir)) {
  fs.mkdirSync(aiDocUploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const cleanName = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_');
    cb(null, `exam_${Date.now()}_${cleanName}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.pdf', '.doc', '.docx', '.txt', '.png', '.jpg', '.jpeg', '.webp'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Định dạng tệp không được hỗ trợ! Chỉ chấp nhận PDF, Word (.docx/.doc), Văn bản (.txt) hoặc Hình ảnh (.png, .jpg, .webp).'));
    }
  }
});

const mediaStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, mediaUploadDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const cleanName = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_');
    cb(null, `media_${Date.now()}_${cleanName}${ext}`);
  }
});

const mediaUpload = multer({
  storage: mediaStorage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp3', '.wav', '.ogg', '.m4a', '.aac', '.webm'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Chỉ chấp nhận tệp hình ảnh (.png, .jpg, .webp, .gif) hoặc âm thanh (.mp3, .wav, .ogg, .m4a).'));
    }
  }
});

const questionAttachmentStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, questionAttachmentDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const cleanName = path.basename(file.originalname, path.extname(file.originalname)).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    cb(null, `qatt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${cleanName || 'asset'}${ext}`);
  }
});

const ALLOWED_QUESTION_ATTACHMENT_EXTS = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.csv', '.txt', '.md', '.json', '.xml', '.sql', '.vpp',
  '.zip', '.rar', '.7z',
  '.png', '.jpg', '.jpeg', '.webp', '.gif',
  '.py', '.cpp', '.c', '.h', '.java', '.cs'
]);

const questionAttachmentUpload = multer({
  storage: questionAttachmentStorage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED_QUESTION_ATTACHMENT_EXTS.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Định dạng tệp tài liệu câu hỏi không được phép! Chấp nhận Office, PDF, Ảnh, ZIP/RAR/7Z, SQL, CSV, JSON, VPP hoặc mã nguồn (.py, .cpp, .c, .java, .cs).'));
    }
  }
});

const studentImportStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, studentImportDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const cleanName = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_');
    cb(null, `students_${Date.now()}_${cleanName}${ext}`);
  }
});

const studentFileUpload = multer({
  storage: studentImportStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.xlsx', '.xls', '.csv', '.txt'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Định dạng tệp danh sách sinh viên không hợp lệ! Chỉ chấp nhận Excel (.xlsx, .xls), CSV (.csv) hoặc Văn bản (.txt).'));
    }
  }
});

const aiDocStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, aiDocUploadDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const cleanName = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_');
    cb(null, `aidoc_${Date.now()}_${cleanName}${ext}`);
  }
});

const aiDocUpload = multer({
  storage: aiDocStorage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.pdf', '.doc', '.docx', '.txt', '.md', '.png', '.jpg', '.jpeg', '.webp'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Định dạng tài liệu không được hỗ trợ! Chỉ chấp nhận PDF, Word (.docx/.doc), Văn bản (.txt/.md) hoặc Hình ảnh (.png, .jpg, .webp).'));
    }
  }
});

const wrapMulterSingle = (multerInstance, maxMbHint = null) => (req, res, next) => {
  multerInstance.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        success: false,
        code: 'FILE_TOO_LARGE',
        message: maxMbHint
          ? `Dung lượng tệp vượt quá giới hạn tối đa ${maxMbHint} MB của hệ thống!`
          : 'Dung lượng tệp vượt quá giới hạn cho phép!'
      });
    }
    return res.status(400).json({
      success: false,
      code: 'INVALID_FILE_TYPE',
      message: err.message || 'Tệp tải lên không hợp lệ!'
    });
  });
};

// ==============================
// 1. ĐỀ THI (EXAM PAPERS)
// ==============================
router.post('/upload-paper-file', authMiddleware, requireStaffOrAdmin, wrapMulterSingle(upload), examPaperController.uploadPaperFile);
router.post('/generate-quiz-from-document', authMiddleware, requireStaffOrAdmin, examComputeLimiter, wrapMulterSingle(aiDocUpload), examPaperController.generateQuizFromDocument);
router.get('/knowledge-documents', authMiddleware, requireStaffOrAdmin, examPaperController.getKnowledgeDocuments);
router.post('/extract-scan-paper', authMiddleware, requireStaffOrAdmin, examComputeLimiter, wrapMulterSingle(aiDocUpload), examPaperController.extractScanPaperWithAi);
router.post('/upload-question-media', authMiddleware, requireStaffOrAdmin, wrapMulterSingle(mediaUpload), examPaperController.uploadQuestionMedia);
router.post('/upload-question-attachment', authMiddleware, requireStaffOrAdmin, wrapMulterSingle(questionAttachmentUpload, 50), examPaperController.uploadQuestionAttachment);
router.get('/question-attachment/:filename', authMiddleware, examPaperController.downloadQuestionAttachment);
router.post('/run-code-tests', authMiddleware, examComputeLimiter, examPaperController.runCodeTests);
router.post('/papers', authMiddleware, checkPermission(PERMISSIONS.PAPERS.MANAGE), examPaperController.createExamPaper);
router.get('/papers', authMiddleware, requireStaffOrPaperAccess, examPaperController.getExamPapers);
router.get('/papers/:id', authMiddleware, requireStaffOrPaperAccess, examPaperController.getExamPaperDetail);
router.put('/papers/:id', authMiddleware, checkPermission(PERMISSIONS.PAPERS.MANAGE), examPaperController.updateExamPaper);
router.delete('/papers/:id', authMiddleware, checkPermission(PERMISSIONS.PAPERS.MANAGE), examPaperController.deleteExamPaper);

// ==============================
// 2. PHÒNG THI (EXAM ROOMS)
// ==============================
router.get('/rooms', authMiddleware, requireStaffOrAdmin, examSessionController.getExamRooms);
router.post('/rooms', authMiddleware, requireStaffOrAdmin, checkPermission(PERMISSIONS.ROOMS.MANAGE), examSessionController.createExamRoom);

// ==============================
// 3. CA THI & THÍ SINH (EXAM SESSIONS)
// ==============================
router.post('/sessions/check-conflicts', authMiddleware, requireStaffOrAdmin, examSessionController.checkSessionConflictsEndpoint);
router.get('/sessions/student-import-template', authMiddleware, requireStaffOrAdmin, examSessionController.downloadStudentImportTemplate);
router.post('/sessions/parse-student-file', authMiddleware, requireStaffOrAdmin, wrapMulterSingle(studentFileUpload), examSessionController.parseStudentImportFile);
router.post('/sessions', authMiddleware, requireStaffOrAdmin, checkPermission(PERMISSIONS.EXAMS.MANAGE), examSessionController.createExamSession);
router.get('/sessions', authMiddleware, requireStaffOrAdmin, examSessionController.getExamSessions);
router.get('/sessions/:id', authMiddleware, requireAssignedOrExamOffice, examSessionController.getExamSessionDetail);
router.put('/sessions/:id', authMiddleware, requireStaffOrAdmin, checkPermission(PERMISSIONS.EXAMS.MANAGE), examSessionController.updateExamSession);
router.delete('/sessions/:id', authMiddleware, requireStaffOrAdmin, checkPermission(PERMISSIONS.EXAMS.MANAGE), examSessionController.deleteExamSession);
router.post('/sessions/:sessionId/cancel', authMiddleware, requireStaffOrAdmin, checkPermission(PERMISSIONS.EXAMS.MANAGE), examSessionController.cancelExamSession);
router.put('/sessions/:sessionId/proctor-config', authMiddleware, requireStaffOrAdmin, checkPermission(PERMISSIONS.EXAMS.MANAGE), examSessionController.updateProctorConfig);
router.post('/sessions/:sessionId/assign-students', authMiddleware, requireStaffOrAdmin, checkPermission(PERMISSIONS.EXAMS.MANAGE), examSessionController.assignStudentsToSession);
router.put('/sessions/:sessionId/students/:examStudentId', authMiddleware, requireStaffOrAdmin, checkPermission(PERMISSIONS.EXAMS.MANAGE), examSessionController.updateExamStudent);
router.post('/sessions/:sessionId/generate-candidate-codes', authMiddleware, requireStaffOrAdmin, checkPermission(PERMISSIONS.EXAMS.MANAGE), examSessionController.bulkGenerateCandidateCodes);
router.post('/sessions/:sessionId/add-student', authMiddleware, requireStaffOrAdmin, checkPermission(PERMISSIONS.EXAMS.MANAGE), examSessionController.addStudentToSession);
router.post('/sessions/:sessionId/bulk-add-students', authMiddleware, requireStaffOrAdmin, checkPermission(PERMISSIONS.EXAMS.MANAGE), examSessionController.bulkAddStudentsToSession);
router.delete('/sessions/:sessionId/students/:examStudentId', authMiddleware, requireStaffOrAdmin, checkPermission(PERMISSIONS.EXAMS.MANAGE), examSessionController.removeStudentFromSession);
router.post('/sessions/:sessionId/open-session', authMiddleware, requireAssignedOrExamOffice, examSessionController.openExamSession);
router.post('/sessions/:sessionId/end-session', authMiddleware, requireStaffOrAdmin, enforceProctorTimeWindow, examSessionController.endExamSession);
router.get('/sessions/:id/seb-config', authMiddleware, requireAssignedOrExamOffice, examSubmissionController.exportSessionSebConfig);
router.get('/sessions/:id/lockdown-kit', authMiddleware, requireAssignedOrExamOffice, examSubmissionController.exportLockdownKit);
router.get('/sessions/:id/allowlist.pac', examSubmissionController.exportAllowlistPac);
router.get('/storage-health', authMiddleware, requireStaffOrAdmin, examSubmissionController.getSubmissionStorageHealth);

// ==============================
// 4. THÍ SINH LÀM BÀI (CANDIDATE WORKSPACE)
// ==============================
router.get('/questions/:sessionStudentId', authMiddleware, examSubmissionController.getSanitizedQuestions);
router.post('/save-progress', authMiddleware, examSubmissionController.saveProgress);
router.post(
  '/upload-submission-file',
  authMiddleware,
  submissionUploadLimiter,
  preUploadDiskGuard,
  wrapMulterSingle(studentSubmissionUpload, SYSTEM_MAX_FILE_MB),
  examSubmissionController.uploadSubmissionFile
);
router.get('/submission-files/:examStudentId/:questionId', authMiddleware, examSubmissionController.downloadSubmissionFile);
router.delete('/submission-files/:examStudentId/:questionId/:fileId', authMiddleware, examSubmissionController.deleteSubmissionFile);
router.post('/log-audio-play', authMiddleware, examSubmissionController.logAudioPlay);
router.post('/submit', authMiddleware, examSubmissionController.submitExam);
router.post('/unlock-late-student', authMiddleware, requireStaffOrAdmin, enforceProctorTimeWindow, proctorController.unlockLateStudent);

// ==============================
// 5. TRA CỨU KẾT QUẢ & LỊCH THI
// ==============================
router.get('/results/:sessionStudentId', authMiddleware, examSubmissionController.getStudentExamResult);
router.get('/student-schedule', authMiddleware, examSubmissionController.getStudentExamSchedule);

module.exports = router;
