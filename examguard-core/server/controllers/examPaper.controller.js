/**
 * =========================================================================
 * EXAM PAPER CONTROLLER (Tuân thủ Single Responsibility Principle - SRP)
 * Quản lý vòng đời của Đề thi (Exam Papers): Upload, kiểm định đề hợp lệ,
 * kiểm tra lạc chủ đề / sai môn học, phân tích ma trận câu hỏi, tạo / cập nhật /
 * xóa đề thi và chạy kiểm thử mã nguồn.
 * =========================================================================
 */

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const ExamPaper = require('../models/examPaper.model');
const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const Course = require('../models/course.model');
const User = require('../models/user.model');
const { parseExamFile } = require('../utils/examFileParser');
const { analyzeSubjectTopicMatch } = require('../utils/subjectTopicMatcher');
const codeRunnerService = require('../services/codeRunner.service');
const aiQuizGeneratorService = require('../services/aiQuizGenerator.service');
const documentRagService = require('../services/documentRag.service');
const { isStaffOrAdminUser, verifyCandidateOwnership } = require('../middlewares/examAuth.middleware');
const { escapeRegex } = require('../configs/envValidator');

function isValidExamPaperFileUrl(url) {
  if (!url) return true;
  const s = String(url).trim();
  if (!s.startsWith('/uploads/exam-papers/')) return false;
  if (s.includes('..') || s.includes('\\') || s.includes('\0')) return false;
  return true;
}

const VALID_PAPER_TYPES = new Set(['STRUCTURED_QUIZ', 'FILE_ATTACHED', 'STRUCTURED']);
const VALID_SUBMISSION_MODES = new Set(['OMR_BUBBLE_SHEET', 'ESSAY_TEXT', 'FILE_UPLOAD', 'HYBRID', 'ONLINE_ONLY']);

/**
 * Chuẩn hóa từng câu hỏi từ payload client gửi lên (hỗ trợ cả 8 dạng câu hỏi)
 */
function normalizeIncomingQuestion(q, idx) {
  const qType = q.type || 'MULTIPLE_CHOICE';
  const isNoOptionType = qType === 'ESSAY' || qType === 'CODING_PROBLEM' || qType === 'FILL_IN_BLANK';

  let corrList = [];
  if (!isNoOptionType) {
    if (Array.isArray(q.correctAnswers) && q.correctAnswers.length > 0) {
      corrList = q.correctAnswers.map(Number).filter((n) => !Number.isNaN(n));
    } else if (Array.isArray(q.correctAnswer)) {
      corrList = q.correctAnswer.map(Number).filter((n) => !Number.isNaN(n));
    } else if (q.correctAnswer !== undefined && q.correctAnswer !== null && q.correctAnswer !== '') {
      const num = Number(q.correctAnswer);
      if (!Number.isNaN(num)) corrList = [num];
    }
  }

  const rawOptions = Array.isArray(q.options) ? q.options : [];
  const hasOptions = rawOptions.some((o) => String(o || '').trim() !== '');
  let options = [];
  if (!isNoOptionType) {
    if (qType === 'GEOMETRY_CANVAS' || qType === 'CODE_DEBUG') {
      options = hasOptions ? rawOptions : [];
    } else {
      options = rawOptions.length >= 2 ? rawOptions : ['A', 'B', 'C', 'D'];
    }
  }

  const isOptionlessSpecialized =
    (qType === 'GEOMETRY_CANVAS' || qType === 'CODE_DEBUG') && !hasOptions;

  const corrValue = isNoOptionType || isOptionlessSpecialized
    ? null
    : corrList.length > 1
    ? corrList
    : corrList.length === 1
    ? corrList[0]
    : 0;

  return {
    stt: q.stt || idx + 1,
    type: qType,
    content: q.content || q.prompt || `Câu ${idx + 1}`,
    image: q.image || q.imageUrl || null,
    imageCaption: q.imageCaption || '',
    options,
    correctAnswer: corrValue,
    correctAnswers: corrList,
    selectionMode: q.selectionMode || (corrList.length > 1 ? 'MULTIPLE' : 'SINGLE'),
    scoringMode: ['ALL_OR_NOTHING', 'PARTIAL_CREDIT', 'PARTIAL_NEGATIVE'].includes(q.scoringMode)
      ? q.scoringMode
      : 'ALL_OR_NOTHING',
    score: Number(q.score) > 0 ? Number(q.score) : 0.5,
    minWords: Number(q.minWords) || 0,
    submissionMethod: q.submissionMethod || (qType === 'ESSAY' ? 'TEXT_EDITOR' : 'AUTO'),
    allowAttachment: q.allowAttachment !== undefined ? Boolean(q.allowAttachment) : true,
    attachments: Array.isArray(q.attachments)
      ? q.attachments
          .filter((att) => att && typeof att.fileUrl === 'string' && att.fileUrl.trim() && typeof att.fileName === 'string' && att.fileName.trim())
          .slice(0, 10)
          .map((att) => ({
            fileName: String(att.fileName).trim().slice(0, 220),
            fileUrl: String(att.fileUrl).trim(),
            fileSize: Math.max(0, Number(att.fileSize) || 0),
            mimeType: String(att.mimeType || '').trim().slice(0, 120)
          }))
      : [],
    explanation: q.explanation || '',
    difficulty: ['EASY', 'MEDIUM', 'HARD'].includes(String(q.difficulty || '').trim().toUpperCase())
      ? String(q.difficulty).trim().toUpperCase()
      : 'MEDIUM',
    chapter: typeof q.chapter === 'string' ? q.chapter.trim().slice(0, 160) : '',
    tags: Array.isArray(q.tags)
      ? [...new Set(q.tags.map((t) => String(t || '').trim()).filter(Boolean))].slice(0, 15)
      : typeof q.tags === 'string' && q.tags.trim()
      ? [...new Set(q.tags.split(',').map((t) => t.trim()).filter(Boolean))].slice(0, 15)
      : [],
    gradingGuide: q.gradingGuide || '',
    timeLimitSeconds: q.timeLimitSeconds ? Number(q.timeLimitSeconds) : 20,
    blankTemplate: q.blankTemplate || '',
    blankAnswers: Array.isArray(q.blankAnswers) ? q.blankAnswers : [],
    audioUrl: q.audioUrl || null,
    audioName: q.audioName || null,
    playLimit: Number(q.playLimit) > 0 ? Number(q.playLimit) : 2,
    geometryData: q.geometryData || null,
    buggyCode: q.buggyCode || '',
    fixedCode: q.fixedCode || '',
    codeLanguage: q.codeLanguage || 'cpp',
    starterCode: q.starterCode || '',
    testCases: Array.isArray(q.testCases) ? q.testCases : []
  };
}

// 1. Tải lên file đề thi (PDF, DOCX, TXT, Ảnh) kèm kiểm định cấu trúc & kiểm tra lạc chủ đề
exports.uploadPaperFile = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Chưa có file đề thi nào được tải lên!' });
    }
    const diskSize =
      req.file.path && fs.existsSync(req.file.path)
        ? fs.statSync(req.file.path).size
        : req.file.size;
    if (!diskSize || diskSize <= 0) {
      try {
        if (req.file.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      } catch (_) {}
      return res.status(422).json({
        success: false,
        code: 'EMPTY_FILE',
        message: 'Tệp tải lên rỗng (0 byte). Vui lòng chọn tệp đề thi hợp lệ!'
      });
    }
    const { validateUploadedFileMagicSync } = require('../utils/submissionFile.helper');
    const paperMagic = validateUploadedFileMagicSync(req.file.path, req.file.originalname);
    if (!paperMagic.valid) {
      try {
        if (req.file.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      } catch (_) {}
      const isFakePdf =
        paperMagic.code === 'INVALID_FILE_SIGNATURE' &&
        path.extname(String(req.file.originalname || '')).toLowerCase() === '.pdf';
      return res.status(422).json({
        success: false,
        code: isFakePdf ? 'INVALID_PDF_FILE' : (paperMagic.code || 'INVALID_FILE_SIGNATURE'),
        message: paperMagic.message || 'Tệp đề thi có chữ ký không hợp lệ!'
      });
    }
    const fileUrl = `/uploads/exam-papers/${req.file.filename}`;

    let parsedData = null;
    try {
      parsedData = await parseExamFile(req.file.path, req.file.originalname);
    } catch (parseErr) {
      console.warn('Lỗi phân tích file đề thi tự động:', parseErr.message);
    }

    // Nếu file là văn bản (Word/PDF/TXT) nhưng hoàn toàn không phải đề thi -> Báo lỗi rõ & xóa file rác
    if (parsedData && parsedData.isValidExam === false) {
      try {
        if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      } catch (_) {}

      return res.status(422).json({
        success: false,
        code: parsedData.documentKind || 'INVALID_EXAM_STRUCTURE',
        message: parsedData.validationError || 'Tệp tải lên không đúng cấu trúc đề thi hợp lệ!'
      });
    }

    // Đối chiếu chủ đề / môn học với học phần đang chọn
    const courseId = req.body?.courseId || req.query?.courseId;
    let topicCheck = {
      isMismatch: false,
      severity: 'NONE',
      detectedTopic: parsedData?.metadata?.subject || null,
      selectedCourseName: null,
      suggestedCourse: null,
      reason: ''
    };

    try {
      const allCourses = await Course.find().lean();
      const selectedCourse =
        (courseId && mongoose.Types.ObjectId.isValid(courseId)
          ? allCourses.find((c) => String(c._id) === String(courseId))
          : null) || allCourses[0] || null;

      if (parsedData && selectedCourse) {
        topicCheck = analyzeSubjectTopicMatch({
          parsed: parsedData,
          selectedCourse,
          allCourses
        });
      }
    } catch (topicErr) {
      console.warn('Lỗi kiểm tra chủ đề đề thi:', topicErr.message);
    }

    const hasParsedQuestions = parsedData && parsedData.canParseText && parsedData.detectedQuestionsCount > 0;
    const containsEmbeddedAnswers = Boolean(parsedData?.containsEmbeddedAnswers);
    const autoHideOriginalFile = containsEmbeddedAnswers;

    return res.json({
      success: true,
      message: hasParsedQuestions
        ? `Đã nhận diện tự động ${parsedData.detectedQuestionsCount} câu hỏi (${parsedData.mcqCount} trắc nghiệm, ${parsedData.essayCount} tự luận)!`
        : 'Tải lên file đề thi thành công!',
      data: {
        fileUrl,
        fileName: req.file.originalname,
        fileSize: req.file.size,
        mimeType: req.file.mimetype,
        parsed: parsedData,
        topicCheck,
        containsEmbeddedAnswers,
        autoHideOriginalFile
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// 1b. Tải lên hình ảnh / âm thanh minh họa câu hỏi vào thư mục bền vững
exports.uploadQuestionMedia = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Chưa có tệp media nào được tải lên!' });
    }
    const diskSize =
      req.file.path && fs.existsSync(req.file.path)
        ? fs.statSync(req.file.path).size
        : req.file.size;
    if (!diskSize || diskSize <= 0) {
      try {
        if (req.file.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      } catch (_) {}
      return res.status(422).json({
        success: false,
        code: 'EMPTY_FILE',
        message: 'Tệp tải lên rỗng (0 byte). Vui lòng chọn tệp media hợp lệ!'
      });
    }
    const { validateUploadedFileMagicSync } = require('../utils/submissionFile.helper');
    const mediaMagic = validateUploadedFileMagicSync(req.file.path, req.file.originalname);
    if (!mediaMagic.valid) {
      try {
        if (req.file.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      } catch (_) {}
      return res.status(422).json({
        success: false,
        code: mediaMagic.code || 'INVALID_FILE_SIGNATURE',
        message: mediaMagic.message || 'Tệp media có chữ ký không hợp lệ!'
      });
    }
    return res.json({
      success: true,
      message: 'Tải lên tệp media thành công!',
      data: {
        url: `/uploads/question-media/${req.file.filename}`,
        fileName: req.file.originalname,
        fileSize: req.file.size,
        mimeType: req.file.mimetype
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// 1b-2. Tải lên & tải xuống tệp nguyên liệu / tài liệu đính kèm riêng cho từng câu hỏi (VD: dữ liệu thực hành .xlsx, .pptx, .png, .sql, .zip)
exports.uploadQuestionAttachment = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Chưa có tệp tài liệu nguyên liệu nào được tải lên!' });
    }
    const diskSize =
      req.file.path && fs.existsSync(req.file.path)
        ? fs.statSync(req.file.path).size
        : req.file.size;
    if (!diskSize || diskSize <= 0) {
      try {
        if (req.file.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      } catch (_) {}
      return res.status(422).json({
        success: false,
        code: 'EMPTY_FILE',
        message: 'Tệp tải lên rỗng (0 byte). Vui lòng chọn tệp tài liệu hợp lệ!'
      });
    }

    // Kiểm tra Magic Bytes đầu tệp để chặn mã thực thi PE/ELF và HTML/SVG đội lốt định dạng ảnh/tài liệu
    if (req.file.path && fs.existsSync(req.file.path)) {
      const { validateUploadedFileMagicSync } = require('../utils/submissionFile.helper');
      const attMagic = validateUploadedFileMagicSync(req.file.path, req.file.originalname);
      if (!attMagic.valid) {
        try {
          fs.unlinkSync(req.file.path);
        } catch (_) {}
        const isExec = attMagic.code === 'EXECUTABLE_SIGNATURE_BLOCKED';
        return res.status(isExec ? 400 : 422).json({
          success: false,
          code: isExec ? 'EXECUTABLE_DISGUISED' : (attMagic.code || 'INVALID_FILE_SIGNATURE'),
          message: attMagic.message || 'Từ chối tệp có chữ ký giả mạo phần mở rộng!'
        });
      }
    }

    const originalName = Buffer.from(req.file.originalname || 'tai-lieu', 'latin1').toString('utf8');
    // Chỉ dùng chuyển đổi latin1->utf8 khi chuỗi gốc bị mojibake và bản giải mã không chứa ký tự lỗi U+FFFD
    const safeDisplayName =
      /[\u0080-\u00ff]/.test(req.file.originalname || '') && !originalName.includes('\ufffd')
        ? originalName
        : req.file.originalname;

    return res.json({
      success: true,
      message: 'Tải lên tệp tài liệu câu hỏi thành công!',
      data: {
        fileUrl: `/api/exam/question-attachment/${encodeURIComponent(req.file.filename)}`,
        fileName: safeDisplayName,
        fileSize: diskSize,
        mimeType: req.file.mimetype || 'application/octet-stream'
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

exports.downloadQuestionAttachment = async (req, res) => {
  try {
    const rawName = String(req.params.filename || '').trim();
    const safeBase = path.basename(rawName);
    if (!safeBase || safeBase !== rawName || safeBase.includes('..')) {
      return res.status(400).json({ success: false, message: 'Tên tệp tài liệu không hợp lệ!' });
    }

    const attachmentsRoot = path.resolve(__dirname, '..', '..', 'uploads', 'question-attachments');
    const targetPath = path.resolve(attachmentsRoot, safeBase);
    if (!targetPath.startsWith(attachmentsRoot + path.sep) || !fs.existsSync(targetPath)) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tệp tài liệu đính kèm!' });
    }

    const requestedName = String(req.query.name || '').trim();
    const downloadName = (requestedName || safeBase).replace(/[\r\n"]/g, '_').slice(0, 220);

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(downloadName)}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`
    );
    return res.sendFile(targetPath);
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// 1c. Chạy kiểm thử mã nguồn thật theo testCases
exports.runCodeTests = async (req, res) => {
  try {
    const { code, language, testCases, sessionStudentId, questionId } = req.body || {};
    const isStaff = isStaffOrAdminUser(req.user);

    let effectiveTestCases = testCases;
    let effectiveLanguage = language;

    if (!isStaff) {
      if (!sessionStudentId || !mongoose.Types.ObjectId.isValid(String(sessionStudentId)) || !questionId) {
        return res.status(400).json({
          success: false,
          message: 'Thiếu sessionStudentId hoặc questionId để chạy kiểm thử bài thi!'
        });
      }

      const examStudent = await ExamStudent.findById(sessionStudentId)
        .populate('session')
        .populate('student');
      if (!examStudent) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy thí sinh trong ca thi!' });
      }
      if (!verifyCandidateOwnership(req.user, examStudent, { allowStaff: false })) {
        return res.status(403).json({
          success: false,
          message: 'Bạn không có quyền chạy kiểm thử cho thí sinh khác!'
        });
      }
      if (!['IN_EXAM', 'SUSPICIOUS'].includes(examStudent.status)) {
        return res.status(403).json({
          success: false,
          message: 'Bài thi hiện không ở trạng thái đang làm để chạy kiểm thử!'
        });
      }

      const session = examStudent.session?._id
        ? examStudent.session
        : await ExamSession.findById(examStudent.session);
      const examPaper = session ? await ExamPaper.findById(session.examPaper) : null;
      if (!examPaper || !Array.isArray(examPaper.questions)) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy đề thi tương ứng!' });
      }

      const qDoc = examPaper.questions.find(
        (q) => String(q._id) === String(questionId) || (Number.isInteger(Number(questionId)) && q.stt === Number(questionId))
      );
      if (!qDoc) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy câu hỏi lập trình trong đề thi!' });
      }

      effectiveTestCases = Array.isArray(qDoc.testCases) ? qDoc.testCases : [];
      if (!effectiveLanguage) {
        effectiveLanguage = qDoc.codeLanguage || (Array.isArray(qDoc.languages) && qDoc.languages[0]) || 'python';
      }
    }

    const result = await codeRunnerService.runCodeTests({
      code,
      language: effectiveLanguage,
      testCases: effectiveTestCases
    });

    if (!isStaff && Array.isArray(result.results)) {
      result.results = result.results.map((r) => {
        if (!r.isHidden) return r;
        return {
          input: '[Test ẩn]',
          expected: '[Ẩn]',
          actual: r.passed ? '[Đạt]' : '[Không đạt]',
          passed: Boolean(r.passed),
          error: r.error ? 'Lỗi thực thi trên bộ kiểm thử ẩn' : null,
          isHidden: true
        };
      });
    }

    return res.json(result);
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// 1d. Sinh bộ câu hỏi Quiz tự động từ tài liệu (PDF/Slide/DOCX/TXT/Ảnh) hoặc kho RAG bằng Gemini AI
exports.generateQuizFromDocument = async (req, res) => {
  if (typeof req.setTimeout === 'function') req.setTimeout(180000);
  if (typeof res.setTimeout === 'function') res.setTimeout(180000);

  try {
    const {
      knowledgeId = null,
      pageRange = '',
      questionCount = 10,
      difficulty = 'MIXED',
      questionMode = 'PURE_MCQ',
      focusTopic = '',
      existingPrompts = [],
      secondsPerQuestion = 20,
      scorePerQuestion = 1.0,
      courseId = null
    } = req.body || {};

    if (!req.file && !knowledgeId) {
      return res.status(400).json({
        success: false,
        code: 'MISSING_DOCUMENT_FILE',
        message: 'Vui lòng chọn tệp tài liệu hoặc chọn một tài liệu đã nạp trong kho RAG!'
      });
    }

    let parsedExistingPrompts = [];
    if (Array.isArray(existingPrompts)) {
      parsedExistingPrompts = existingPrompts;
    } else if (typeof existingPrompts === 'string' && existingPrompts.trim()) {
      try {
        const arr = JSON.parse(existingPrompts);
        if (Array.isArray(arr)) parsedExistingPrompts = arr;
      } catch (_) {}
    }

    const result = await aiQuizGeneratorService.generateQuizFromDocument({
      filePath: req.file?.path || null,
      originalName: req.file?.originalname || '',
      knowledgeId: knowledgeId ? String(knowledgeId).trim() : null,
      pageRange: String(pageRange || '').trim(),
      questionCount,
      difficulty,
      questionMode,
      focusTopic,
      existingPrompts: parsedExistingPrompts,
      secondsPerQuestion,
      scorePerQuestion,
      courseId: courseId && mongoose.Types.ObjectId.isValid(String(courseId)) ? courseId : null,
      userId: req.user?._id || null
    });

    const sourceLabel = req.file?.originalname || result.suggestedTitle || 'Kho tài liệu RAG';
    return res.json({
      success: true,
      message: result.tokenUsage?.cacheHit
        ? `RAG Cache Hit (${result.modelUsed}): Tạo ${result.generatedCount} câu hỏi từ "${sourceLabel}" — Tiết kiệm ~${result.tokenUsage.estimatedSavedPercent}% token!`
        : `AI (${result.modelUsed}) đã lập chỉ mục & tạo ${result.generatedCount} câu hỏi từ "${sourceLabel}"!`,
      data: result
    });
  } catch (err) {
    console.error('Lỗi generateQuizFromDocument:', err.message);
    return res.status(err.statusCode || 500).json({
      success: false,
      code: err.code || 'AI_QUIZ_GENERATION_FAILED',
      message: err.message || 'Không thể sinh câu hỏi Quiz từ tài liệu này.'
    });
  } finally {
    if (req.file?.path) {
      try {
        if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      } catch (_) {}
    }
  }
};

// 1e. Lấy danh sách tài liệu đã lập chỉ mục trong kho RAG (để tái sử dụng 0 token đọc lại file)
exports.getKnowledgeDocuments = async (req, res) => {
  try {
    const docs = await documentRagService.listRecentKnowledge({
      courseId: req.query?.courseId || null,
      limit: 25
    });
    return res.json({
      success: true,
      data: docs
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// 1f. Bóc tách câu hỏi từ đề thi PDF scan / ảnh bằng AI (có cache SHA-256)
exports.extractScanPaperWithAi = async (req, res) => {
  if (typeof req.setTimeout === 'function') req.setTimeout(180000);
  if (typeof res.setTimeout === 'function') res.setTimeout(180000);

  let tempUploaded = false;
  let targetPath = null;
  let targetName = '';

  try {
    if (req.file) {
      tempUploaded = true;
      targetPath = req.file.path;
      targetName = req.file.originalname;
    } else if (req.body?.fileUrl) {
      const rawUrl = String(req.body.fileUrl).trim();
      const baseName = path.basename(rawUrl);
      const examPapersDir = path.resolve(__dirname, '..', '..', 'uploads', 'exam-papers');
      const resolvedPath = path.resolve(examPapersDir, baseName);
      if (!resolvedPath.startsWith(examPapersDir) || !fs.existsSync(resolvedPath)) {
        return res.status(404).json({
          success: false,
          code: 'SCAN_FILE_NOT_FOUND',
          message: 'Không tìm thấy tệp đề thi scan đã tải lên trên máy chủ.'
        });
      }
      targetPath = resolvedPath;
      targetName = req.body?.fileName || baseName;
    } else {
      return res.status(400).json({
        success: false,
        code: 'MISSING_SCAN_FILE',
        message: 'Vui lòng tải lên tệp đề thi scan hoặc cung cấp fileUrl hợp lệ.'
      });
    }

    const result = await aiQuizGeneratorService.extractScannedExamPaper({
      filePath: targetPath,
      originalName: targetName,
      pageRange: String(req.body?.pageRange || '').trim()
    });

    return res.json({
      success: true,
      message: result.tokenUsage?.cacheHit
        ? `Đã khôi phục ${result.parsed.detectedQuestionsCount} câu hỏi từ Cache đề Scan (0 token)!`
        : `AI đã bóc tách thành công ${result.parsed.detectedQuestionsCount} câu hỏi từ đề thi Scan!`,
      data: result
    });
  } catch (err) {
    console.error('Lỗi extractScanPaperWithAi:', err.message);
    return res.status(err.statusCode || 500).json({
      success: false,
      code: err.code || 'SCAN_EXTRACTION_FAILED',
      message: err.message || 'Không thể bóc tách đề thi scan bằng AI.'
    });
  } finally {
    if (tempUploaded && targetPath) {
      try {
        if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
      } catch (_) {}
    }
  }
};

// 2. Tạo đề thi mới (Thủ công, Studio 8 khối hoặc kèm File đề thi)
exports.createExamPaper = async (req, res) => {
  try {
    const {
      code,
      title,
      subject,
      durationMinutes,
      totalScore = 10.0,
      shuffleQuestions,
      shuffleOptions,
      questions,
      paperType = 'STRUCTURED_QUIZ',
      structureType = 'PURE_MCQ',
      mcqCount = 0,
      essayCount = 0,
      fileUrl = null,
      fileName = null,
      fileSize = 0,
      totalQuestions = 0,
      submissionMode = 'OMR_BUBBLE_SHEET',
      answerKeyString = '',
      answerKey = [],
      containsEmbeddedAnswers = false,
      hideOriginalFileFromCandidate = false
    } = req.body;

    if (!code || !title) {
      return res.status(400).json({ success: false, message: 'Vui lòng cung cấp đầy đủ Mã đề và Tiêu đề đề thi!' });
    }
    if (fileUrl && !isValidExamPaperFileUrl(fileUrl)) {
      return res.status(400).json({ success: false, message: 'Đường dẫn fileUrl đề thi không hợp lệ!' });
    }

    const existing = await ExamPaper.findOne({ code: code.trim().toUpperCase() });
    if (existing) {
      return res.status(400).json({ success: false, message: `Mã đề thi "${code}" đã tồn tại trên hệ thống!` });
    }

    // 1. Giải quyết Course / Subject
    let courseDoc = null;
    if (subject && mongoose.Types.ObjectId.isValid(subject)) {
      courseDoc = await Course.findById(subject);
    }
    if (!courseDoc && subject) {
      const escapedSubject = String(subject).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      courseDoc = await Course.findOne({
        $or: [
          { name: subject },
          { courseCode: subject },
          { name: { $regex: new RegExp(escapedSubject, 'i') } }
        ]
      });
    }
    if (!courseDoc) {
      courseDoc = await Course.findOne();
    }
    if (!courseDoc) {
      courseDoc = await Course.create({
        courseCode: 'INT101',
        name: 'Kỹ thuật lập trình C',
        credits: 3
      });
    }

    // 2. Giải quyết createdBy
    let createdByUserId = req.user ? req.user._id : null;
    if (!createdByUserId || !mongoose.Types.ObjectId.isValid(createdByUserId)) {
      const adminUser = await User.findOne({ email: 'admin@examguard.edu.vn' }) || await User.findOne();
      if (adminUser) {
        createdByUserId = adminUser._id;
      }
    }

    let finalQuestions = [];

    if (Array.isArray(questions) && questions.length > 0) {
      finalQuestions = questions.map((q, idx) => normalizeIncomingQuestion(q, idx));
    } else if (fileUrl && totalQuestions > 0) {
      const count = Number(totalQuestions);
      const scorePerQ = count > 0 ? parseFloat((Number(totalScore) / count).toFixed(3)) : 0.25;

      for (let i = 0; i < count; i++) {
        let corr = 0;
        let corrList = [0];

        if (Array.isArray(answerKey) && answerKey[i] !== undefined) {
          if (Array.isArray(answerKey[i])) {
            corrList = answerKey[i].map(Number);
            corr = corrList[0];
          } else {
            corr = Number(answerKey[i]);
            corrList = [corr];
          }
        } else if (answerKeyString && answerKeyString[i]) {
          const charMap = { A: 0, B: 1, C: 2, D: 3, E: 4, F: 5 };
          const c = answerKeyString[i].toUpperCase();
          if (charMap[c] !== undefined) {
            corr = charMap[c];
            corrList = [corr];
          }
        }

        finalQuestions.push({
          stt: i + 1,
          type: 'MULTIPLE_CHOICE',
          content: `Câu ${i + 1} (Xem câu hỏi và các phương án trên đề thi PDF/Word)`,
          options: ['A', 'B', 'C', 'D'],
          correctAnswer: corr,
          correctAnswers: corrList,
          selectionMode: corrList.length > 1 ? 'MULTIPLE' : 'SINGLE',
          score: scorePerQ,
          explanation: `Đáp án chính thức câu ${i + 1} từ ma trận đáp án đề thi.`
        });
      }
    } else {
      finalQuestions = [
        {
          stt: 1,
          type: 'MULTIPLE_CHOICE',
          content: 'Khái niệm nào sau đây mô tả đúng nhất về tính kế thừa trong lập trình hướng đối tượng?',
          options: [
            'Cho phép một lớp thừa hưởng các thuộc tính và phương thức từ lớp khác',
            'Ẩn giấu thông tin chi tiết và chỉ hiển thị tính năng',
            'Một phương thức có nhiều hình thái thực thi khác nhau',
            'Đóng gói dữ liệu và mã nguồn vào một đơn vị duy nhất'
          ],
          correctAnswer: 0,
          correctAnswers: [0],
          score: 2.0,
          explanation: 'Kế thừa (Inheritance) cho phép lớp con tái sử dụng mã nguồn của lớp cha.'
        }
      ];
    }

    const calculatedTotalScore = finalQuestions.reduce((acc, q) => acc + (Number(q.score) || 0), 0);
    const safePaperType = VALID_PAPER_TYPES.has(paperType)
      ? paperType
      : fileUrl
      ? 'FILE_ATTACHED'
      : 'STRUCTURED_QUIZ';
    const safeSubmissionMode = VALID_SUBMISSION_MODES.has(submissionMode)
      ? submissionMode
      : fileUrl
      ? 'OMR_BUBBLE_SHEET'
      : 'ONLINE_ONLY';

    const autoMcqCount = finalQuestions.filter((q) => q.type !== 'ESSAY' && q.type !== 'CODING_PROBLEM').length;
    const autoEssayCount = finalQuestions.filter((q) => q.type === 'ESSAY' || q.type === 'CODING_PROBLEM').length;

    const paper = await ExamPaper.create({
      code: code.trim().toUpperCase(),
      title: title.trim(),
      subject: courseDoc._id,
      subjectName: courseDoc.name || '',
      durationMinutes: Number(durationMinutes) || 60,
      totalScore: calculatedTotalScore > 0 ? parseFloat(calculatedTotalScore.toFixed(2)) : Number(totalScore),
      totalQuestions: finalQuestions.length,
      shuffleQuestions: Boolean(shuffleQuestions),
      shuffleOptions: Boolean(shuffleOptions),
      paperType: safePaperType,
      structureType: structureType || (autoEssayCount > 0 && autoMcqCount > 0 ? 'HYBRID' : autoEssayCount > 0 ? 'PURE_ESSAY' : 'PURE_MCQ'),
      mcqCount: Number(mcqCount) || autoMcqCount,
      essayCount: Number(essayCount) || autoEssayCount,
      fileUrl: fileUrl || null,
      fileName: fileName || null,
      fileSize: Number(fileSize) || 0,
      submissionMode: safeSubmissionMode,
      answerKeyString: answerKeyString || '',
      containsEmbeddedAnswers: Boolean(containsEmbeddedAnswers),
      hideOriginalFileFromCandidate: Boolean(hideOriginalFileFromCandidate || containsEmbeddedAnswers),
      isQuizArena: Boolean(req.body.isQuizArena),
      quizSettings: req.body.quizSettings || {
        defaultTimePerQuestion: 20,
        speedBonus: true
      },
      questions: finalQuestions,
      status: 'APPROVED',
      createdBy: createdByUserId
    });

    return res.status(201).json({
      success: true,
      message: `Tạo đề thi "${paper.title}" thành công với ${paper.totalQuestions} câu hỏi!`,
      data: paper
    });
  } catch (error) {
    console.error('Lỗi createExamPaper:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 3. Lấy danh sách đề thi
exports.getExamPapers = async (req, res) => {
  try {
    const { subject, status, search, difficulty, chapter, tags } = req.query || {};
    const filter = {};
    const andConds = [];
    if (subject) {
      if (!mongoose.Types.ObjectId.isValid(String(subject))) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_SUBJECT_ID',
          message: 'Mã học phần (subject) không hợp lệ!'
        });
      }
      filter.subject = subject;
    }
    if (status) filter.status = status;
    if (search && String(search).trim()) {
      const safeSearch = escapeRegex(String(search).trim());
      if (safeSearch) {
        andConds.push({
          $or: [
            { code: { $regex: safeSearch, $options: 'i' } },
            { title: { $regex: safeSearch, $options: 'i' } },
            { 'questions.chapter': { $regex: safeSearch, $options: 'i' } },
            { 'questions.tags': { $regex: safeSearch, $options: 'i' } }
          ]
        });
      }
    }
    if (difficulty && String(difficulty).trim()) {
      const validDiffs = String(difficulty)
        .split(',')
        .map((d) => d.trim().toUpperCase())
        .filter((d) => ['EASY', 'MEDIUM', 'HARD'].includes(d));
      if (validDiffs.length === 1) {
        andConds.push({ 'questions.difficulty': validDiffs[0] });
      } else if (validDiffs.length > 1) {
        andConds.push({ 'questions.difficulty': { $in: validDiffs } });
      }
    }
    if (chapter && String(chapter).trim()) {
      const safeChapter = escapeRegex(String(chapter).trim());
      if (safeChapter) {
        andConds.push({ 'questions.chapter': { $regex: safeChapter, $options: 'i' } });
      }
    }
    if (tags) {
      const rawTagList = Array.isArray(tags)
        ? tags
        : String(tags).split(',');
      const tagRegexes = rawTagList
        .map((t) => escapeRegex(String(t || '').trim()))
        .filter(Boolean)
        .slice(0, 20)
        .map((t) => new RegExp(t, 'i'));
      if (tagRegexes.length > 0) {
        andConds.push({ 'questions.tags': { $in: tagRegexes } });
      }
    }
    if (andConds.length > 0) {
      filter.$and = andConds;
    }

    const papers = await ExamPaper.find(filter)
      .populate('subject', 'name courseCode')
      .populate('createdBy', 'fullName email')
      .sort({ createdAt: -1 });

    return res.json({ success: true, count: papers.length, data: papers });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 4. Lấy chi tiết đề thi
exports.getExamPaperDetail = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, code: 'INVALID_PAPER_ID', message: 'Mã đề thi không hợp lệ!' });
    }
    const paper = await ExamPaper.findById(req.params.id)
      .populate('subject', 'name courseCode')
      .populate('createdBy', 'fullName email');

    if (!paper) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đề thi!' });
    }

    return res.json({ success: true, data: paper });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 5. Cập nhật đề thi
exports.updateExamPaper = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, code: 'INVALID_PAPER_ID', message: 'Mã đề thi không hợp lệ!' });
    }
    const {
      title,
      code,
      subject,
      durationMinutes,
      totalScore,
      questions,
      shuffleQuestions,
      shuffleOptions,
      paperType,
      submissionMode,
      structureType,
      fileUrl,
      fileName,
      fileSize,
      containsEmbeddedAnswers,
      hideOriginalFileFromCandidate
    } = req.body;

    const paper = await ExamPaper.findById(id);
    if (!paper) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đề thi cần cập nhật!' });
    }

    if (code && code.trim().toUpperCase() !== paper.code) {
      const dup = await ExamPaper.findOne({ code: code.trim().toUpperCase(), _id: { $ne: id } });
      if (dup) {
        return res.status(400).json({ success: false, message: `Mã đề thi "${code}" đã tồn tại trên hệ thống!` });
      }
      paper.code = code.trim().toUpperCase();
    }

    if (title) paper.title = title.trim();
    if (durationMinutes) paper.durationMinutes = Number(durationMinutes);
    if (totalScore !== undefined) paper.totalScore = Number(totalScore);
    if (subject && mongoose.Types.ObjectId.isValid(subject)) {
      paper.subject = subject;
      const cDoc = await Course.findById(subject).lean();
      if (cDoc) paper.subjectName = cDoc.name;
    }
    if (shuffleQuestions !== undefined) paper.shuffleQuestions = Boolean(shuffleQuestions);
    if (shuffleOptions !== undefined) paper.shuffleOptions = Boolean(shuffleOptions);
    if (paperType && VALID_PAPER_TYPES.has(paperType)) paper.paperType = paperType;
    if (submissionMode && VALID_SUBMISSION_MODES.has(submissionMode)) paper.submissionMode = submissionMode;
    if (structureType) paper.structureType = structureType;
    if (fileUrl !== undefined) {
      if (fileUrl && !isValidExamPaperFileUrl(fileUrl)) {
        return res.status(400).json({ success: false, message: 'Đường dẫn fileUrl đề thi không hợp lệ!' });
      }
      paper.fileUrl = fileUrl;
    }
    if (fileName !== undefined) paper.fileName = fileName;
    if (fileSize !== undefined) paper.fileSize = Number(fileSize) || 0;
    if (containsEmbeddedAnswers !== undefined) paper.containsEmbeddedAnswers = Boolean(containsEmbeddedAnswers);
    if (hideOriginalFileFromCandidate !== undefined) {
      paper.hideOriginalFileFromCandidate = Boolean(hideOriginalFileFromCandidate);
    }
    if (req.body.isQuizArena !== undefined) paper.isQuizArena = Boolean(req.body.isQuizArena);
    if (req.body.quizSettings) paper.quizSettings = req.body.quizSettings;

    if (Array.isArray(questions)) {
      paper.questions = questions.map((q, idx) => normalizeIncomingQuestion(q, idx));
      paper.totalQuestions = paper.questions.length;
      paper.mcqCount = paper.questions.filter((q) => q.type !== 'ESSAY' && q.type !== 'CODING_PROBLEM').length;
      paper.essayCount = paper.questions.filter((q) => q.type === 'ESSAY' || q.type === 'CODING_PROBLEM').length;
      const calcScore = paper.questions.reduce((sum, q) => sum + (Number(q.score) || 0), 0);
      if (calcScore > 0) paper.totalScore = parseFloat(calcScore.toFixed(2));
    }

    await paper.save();
    return res.json({ success: true, message: 'Cập nhật đề thi thành công!', data: paper });
  } catch (error) {
    console.error('Lỗi updateExamPaper:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 6. Xóa đề thi (Kiểm tra ràng buộc ca thi trước khi xóa)
exports.deleteExamPaper = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(String(id))) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_EXAM_PAPER_ID',
        message: 'ID đề thi không hợp lệ!'
      });
    }
    const paper = await ExamPaper.findById(id);
    if (!paper) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đề thi!' });
    }

    const usedSessionsCount = await ExamSession.countDocuments({ examPaper: id });
    if (usedSessionsCount > 0) {
      return res.status(409).json({
        success: false,
        code: 'EXAM_PAPER_IN_USE',
        message: `Đề thi "${paper.code}" đang được gắn vào ${usedSessionsCount} ca thi, không thể xóa!`
      });
    }

    if (paper.fileUrl && paper.fileUrl.startsWith('/uploads/exam-papers/')) {
      const uploadsRoot = path.resolve(__dirname, '..', '..', 'uploads', 'exam-papers');
      const targetFile = path.resolve(__dirname, '..', '..', paper.fileUrl.replace(/^\/+/, ''));
      if (targetFile.startsWith(uploadsRoot + path.sep)) {
        try {
          if (fs.existsSync(targetFile)) fs.unlinkSync(targetFile);
        } catch (_) {}
      }
    }

    await ExamPaper.findByIdAndDelete(id);
    return res.json({ success: true, message: `Đã xóa đề thi "${paper.title}" thành công!` });
  } catch (error) {
    console.error('Lỗi deleteExamPaper:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};
