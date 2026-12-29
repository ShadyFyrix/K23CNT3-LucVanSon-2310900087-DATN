const mongoose = require('mongoose');
const ExamPaper = require('../models/examPaper.model');
const ExamSession = require('../models/examSession.model');
const ExamRoom = require('../models/examRoom.model');
const ExamStudent = require('../models/examStudent.model');
const ExamSubmission = require('../models/examSubmission.model');
const Student = require('../models/student.model');
const Course = require('../models/course.model');
const User = require('../models/user.model');
const Teacher = require('../models/teacher.model');
const { ScoringStrategyFactory } = require('../strategies/scoring.strategy');
const { escapeRegex } = require('../configs/envValidator');
const { WHOLE_EXAM_FILE_KEY, normalizeWholeExamFiles } = require('../utils/submissionFile.helper');

const DISCIPLINE_MULTIPLIERS = {
  NONE: 1.0,
  REPRIMAND_25: 0.75,
  WARNING_50: 0.5,
  SUSPENSION_0: 0.0
};

function remapShuffledOptionChoice(studentChoice, perm) {
  if (!Array.isArray(perm) || perm.length === 0) return studentChoice;
  if (studentChoice === undefined || studentChoice === null || studentChoice === '') return studentChoice;
  if (Array.isArray(studentChoice)) {
    return studentChoice.map((val) => {
      const idx = Number(val);
      return Number.isInteger(idx) && perm[idx] !== undefined ? perm[idx] : val;
    });
  }
  const idx = Number(studentChoice);
  if (Number.isInteger(idx) && perm[idx] !== undefined) {
    return perm[idx];
  }
  return studentChoice;
}

function getShufflePerm(shuffleMapping, qKey) {
  if (!shuffleMapping || !qKey) return null;
  if (typeof shuffleMapping.get === 'function') return shuffleMapping.get(qKey) || null;
  return shuffleMapping[qKey] || null;
}

// Helper sinh mã số báo danh ngẫu nhiên
function generateCode(prefix = 'PHACH', len = 6) {
  const chars = '0123456789ABCDEF';
  let res = '';
  for (let i = 0; i < len; i++) {
    res += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `${prefix}_${res}`;
}

function generatePin() {
  return Math.floor(1000 + Math.random() * 9000).toString();
}

/**
 * =========================================================================
 * EXAM SERVICE — TẦNG DỊCH VỤ QUẢN LÝ ĐỀ THI, PHÒNG THI & KHẢO THÍ
 * Tuân thủ Single Responsibility Principle (SRP) & Dependency Inversion (DIP)
 * =========================================================================
 */
class ExamService {
  /**
   * 1. Tạo đề thi mới
   */
  async createExamPaper(data, user) {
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
      answerKey = []
    } = data;

    const existing = await ExamPaper.findOne({ code: code.trim().toUpperCase() });
    if (existing) {
      const err = new Error(`Mã đề thi "${code}" đã tồn tại trên hệ thống!`);
      err.status = 400;
      throw err;
    }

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

    let createdByUserId = user ? user._id : null;
    if (!createdByUserId || !mongoose.Types.ObjectId.isValid(createdByUserId)) {
      const adminUser = await User.findOne({ email: 'admin@examguard.edu.vn' }) || await User.findOne();
      if (adminUser) {
        createdByUserId = adminUser._id;
      }
    }

    let finalQuestions = [];

    if (Array.isArray(questions) && questions.length > 0) {
      finalQuestions = questions.map((q, idx) => {
        const qType = q.type || 'MULTIPLE_CHOICE';
        const isNoOption = ['ESSAY', 'CODING_PROBLEM', 'FILL_IN_BLANK'].includes(qType);
        const rawOpts = Array.isArray(q.options) ? q.options : [];
        const hasOpts = rawOpts.some((o) => String(o || '').trim() !== '');
        const isOptionlessSpecialized =
          (qType === 'GEOMETRY_CANVAS' || qType === 'CODE_DEBUG') && !hasOpts;
        const options = isNoOption
          ? []
          : (qType === 'GEOMETRY_CANVAS' || qType === 'CODE_DEBUG')
          ? (hasOpts ? rawOpts : [])
          : (rawOpts.length >= 2 ? rawOpts : ['A', 'B', 'C', 'D']);

        const rawCorr = Array.isArray(q.correctAnswers) && q.correctAnswers.length > 0
          ? q.correctAnswers
          : q.correctAnswer;
        const corrList = (isNoOption || isOptionlessSpecialized)
          ? []
          : Array.isArray(rawCorr)
          ? rawCorr.map(Number).filter((n) => Number.isInteger(n) && n >= 0)
          : (rawCorr !== null && rawCorr !== undefined && rawCorr !== '' && !Number.isNaN(Number(rawCorr))
              ? [Number(rawCorr)]
              : []);
        const corrAns = (isNoOption || isOptionlessSpecialized)
          ? null
          : corrList.length > 1
          ? corrList
          : (corrList.length === 1 ? corrList[0] : 0);

        return {
          stt: q.stt || (idx + 1),
          type: qType,
          content: q.content || q.prompt || `Câu ${idx + 1}`,
          image: q.image || q.imageUrl || null,
          imageCaption: q.imageCaption || '',
          options,
          correctAnswer: corrAns,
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
                .filter((att) => att && att.fileUrl && att.fileName)
                .slice(0, 10)
                .map((att) => ({
                  fileName: String(att.fileName).trim(),
                  fileUrl: String(att.fileUrl).trim(),
                  fileSize: Math.max(0, Number(att.fileSize) || 0),
                  mimeType: String(att.mimeType || '').trim()
                }))
            : [],
          difficulty: ['EASY', 'MEDIUM', 'HARD'].includes(String(q.difficulty || '').trim().toUpperCase())
            ? String(q.difficulty).trim().toUpperCase()
            : 'MEDIUM',
          chapter: typeof q.chapter === 'string' ? q.chapter.trim().slice(0, 160) : '',
          tags: Array.isArray(q.tags)
            ? [...new Set(q.tags.map((t) => String(t || '').trim()).filter(Boolean))].slice(0, 15)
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
          testCases: Array.isArray(q.testCases) ? q.testCases : [],
          explanation: q.explanation || (isNoOption ? '' : `Đáp án câu số ${idx + 1}`)
        };
      });
    } else if (paperType === 'FILE_ATTACHED' && Number(totalQuestions) > 0) {
      const qCount = Number(totalQuestions);
      const scorePerQ = Math.round((Number(totalScore) / qCount) * 100) / 100;
      for (let i = 1; i <= qCount; i++) {
        let corrAns = 0;
        if (Array.isArray(answerKey) && answerKey[i - 1] !== undefined) {
          corrAns = answerKey[i - 1];
        }
        const isMulti = Array.isArray(corrAns) && corrAns.length > 1;
        finalQuestions.push({
          stt: i,
          type: 'MULTIPLE_CHOICE',
          content: `Câu ${i}`,
          options: ['A', 'B', 'C', 'D'],
          correctAnswer: corrAns,
          correctAnswers: Array.isArray(corrAns) ? corrAns.map(Number) : [Number(corrAns)],
          selectionMode: isMulti ? 'MULTIPLE' : 'SINGLE',
          scoringMode: 'ALL_OR_NOTHING',
          score: scorePerQ,
          timeLimitSeconds: 20,
          explanation: `Đáp án câu số ${i} theo file đề thi.`
        });
      }
    }

    const hasMCQ = finalQuestions.some(q => q.type === 'MULTIPLE_CHOICE');
    const hasEssay = finalQuestions.some(q => q.type === 'ESSAY' || q.type === 'CODING_PROBLEM');
    let effectiveSubmissionMode = submissionMode;
    let effectiveStructureType = structureType;

    if (hasMCQ && hasEssay) {
      effectiveSubmissionMode = 'HYBRID';
      effectiveStructureType = 'HYBRID';
    } else if (!hasMCQ && hasEssay) {
      effectiveSubmissionMode = 'ESSAY_TEXT';
      effectiveStructureType = 'PURE_ESSAY';
    } else {
      effectiveStructureType = 'PURE_MCQ';
    }

    const calculatedMcqCount = finalQuestions.filter(q => q.type === 'MULTIPLE_CHOICE').length;
    const calculatedEssayCount = finalQuestions.filter(q => q.type === 'ESSAY' || q.type === 'CODING_PROBLEM').length;

    const newPaper = await ExamPaper.create({
      code: code.trim().toUpperCase(),
      title: title.trim(),
      subject: courseDoc._id,
      subjectName: courseDoc ? courseDoc.name : '',
      createdBy: createdByUserId,
      durationMinutes: durationMinutes || 60,
      totalScore: totalScore || 10.0,
      shuffleQuestions: shuffleQuestions !== undefined ? shuffleQuestions : false,
      shuffleOptions: shuffleOptions !== undefined ? shuffleOptions : false,
      paperType,
      structureType: effectiveStructureType,
      isQuizArena: Boolean(data.isQuizArena),
      quizSettings: data.quizSettings || { defaultTimePerQuestion: 20, speedBonus: true },
      mcqCount: calculatedMcqCount,
      essayCount: calculatedEssayCount,
      fileUrl,
      fileName,
      fileSize,
      totalQuestions: finalQuestions.length,
      submissionMode: effectiveSubmissionMode,
      answerKeyString,
      questions: finalQuestions,
      status: 'APPROVED'
    });

    return newPaper;
  }

  /**
   * 2. Lấy danh sách đề thi
   */
  async getExamPapers(query = {}) {
    const { subject, status, search } = query;
    const filter = {};
    if (subject) filter.subject = subject;
    if (status) filter.status = status;
    if (search) {
      const safeSearch = escapeRegex(search);
      filter.$or = [
        { code: { $regex: safeSearch, $options: 'i' } },
        { title: { $regex: safeSearch, $options: 'i' } }
      ];
    }
    return ExamPaper.find(filter)
      .populate('subject', 'courseCode name')
      .populate('createdBy', 'fullName email')
      .sort({ createdAt: -1 });
  }

  /**
   * 3. Chi tiết đề thi
   */
  async getExamPaperDetail(id) {
    const paper = await ExamPaper.findById(id)
      .populate('subject', 'courseCode name')
      .populate('createdBy', 'fullName email');
    if (!paper) {
      const err = new Error('Không tìm thấy đề thi!');
      err.status = 404;
      throw err;
    }
    return paper;
  }

  /**
   * 4. Quản lý phòng thi
   */
  async getExamRooms() {
    return ExamRoom.find().sort({ code: 1 });
  }

  async createExamRoom(data) {
    const { code, name, capacity, rows = 5, cols = 6, cameraIp, labIpRange } = data;
    const existing = await ExamRoom.findOne({ code: code.trim().toUpperCase() });
    if (existing) {
      const err = new Error(`Phòng thi ${code} đã tồn tại!`);
      err.status = 400;
      throw err;
    }
    return ExamRoom.create({
      code: code.trim().toUpperCase(),
      name: name.trim(),
      capacity: capacity || (rows * cols),
      rows,
      cols,
      cameraIp,
      labIpRange
    });
  }

  /**
   * 5. Quản lý ca thi (Exam Sessions)
   */
  async getExamSessions(query = {}) {
    const { status, subject, room, fromDate, toDate } = query;
    const filter = {};
    if (status) filter.status = status;
    if (subject) filter.subject = subject;
    if (room) filter.room = room;
    if (fromDate || toDate) {
      filter.startTime = {};
      if (fromDate) filter.startTime.$gte = new Date(fromDate);
      if (toDate) filter.startTime.$lte = new Date(toDate);
    }
    return ExamSession.find(filter)
      .populate('subject', 'courseCode name')
      .populate('room', 'code name capacity')
      .populate('examPaper', 'code title totalQuestions durationMinutes')
      .populate('proctors', 'fullName email')
      .sort({ startTime: -1 });
  }

  async getExamSessionDetail(id) {
    const session = await ExamSession.findById(id)
      .populate('subject', 'courseCode name')
      .populate('room', 'code name capacity rows cols')
      .populate('examPaper')
      .populate('proctors', 'fullName email phone');

    if (!session) {
      const err = new Error('Không tìm thấy ca thi!');
      err.status = 404;
      throw err;
    }

    const students = await ExamStudent.find({ session: id })
      .populate('student', 'studentCode name email')
      .sort({ seatRow: 1, seatCol: 1 });

    return { session, students };
  }

  /**
   * 6. Nộp bài thi của thí sinh (Tuân thủ Strategy Pattern OCP)
   */
  async submitExam(sessionStudentId, answers, options = {}) {
    const { bypassWindow = false, includeScores = false } = options || {};
    const examStudent = await ExamStudent.findById(sessionStudentId).populate('session');
    if (!examStudent) {
      const err = new Error('Không tìm thấy thí sinh!');
      err.status = 404;
      throw err;
    }

    if (examStudent.status === 'SUBMITTED' || examStudent.status === 'COMPLETED') {
      return { success: true, message: 'Bài thi đã được nộp trước đó!', alreadySubmitted: true };
    }

    const allowedStatuses = bypassWindow ? ['IN_EXAM', 'SUSPICIOUS', 'CHECKED_IN'] : ['IN_EXAM', 'SUSPICIOUS'];
    if (!allowedStatuses.includes(examStudent.status)) {
      const err = new Error('Trạng thái bài thi không hợp lệ để nộp bài!');
      err.status = 403;
      throw err;
    }

    const session = await ExamSession.findById(examStudent.session?._id || examStudent.session);
    if (!session) {
      const err = new Error('Không tìm thấy ca thi!');
      err.status = 404;
      throw err;
    }

    if (!bypassWindow) {
      const nowMs = Date.now();
      const startMs = session.startTime ? new Date(session.startTime).getTime() : 0;
      const baseEndMs = session.endTime
        ? new Date(session.endTime).getTime()
        : startMs + (Number(session.durationMinutes) || 60) * 60000;
      const candidateEndMs = baseEndMs + (Number(examStudent.extraTimeMinutes) || 0) * 60000;
      if (startMs && nowMs < startMs - 60000) {
        const err = new Error('Ca thi chưa bắt đầu, không thể nộp bài!');
        err.status = 403;
        throw err;
      }
      if (candidateEndMs && nowMs > candidateEndMs + 60000) {
        const err = new Error('Đã quá thời hạn nộp bài cho phép!');
        err.status = 403;
        throw err;
      }
    }

    const nowTs = new Date();
    // Atomic claim to prevent double-submit race conditions
    if (typeof ExamStudent.findOneAndUpdate === 'function') {
      const claimed = await ExamStudent.findOneAndUpdate(
        { _id: examStudent._id, status: { $in: allowedStatuses } },
        { $set: { status: 'SUBMITTED', submittedAt: nowTs } },
        { new: true }
      );
      if (!claimed) {
        return { success: true, message: 'Bài thi đã được nộp trước đó!', alreadySubmitted: true };
      }
    }

    const examPaper = await ExamPaper.findById(session.examPaper);
    if (!examPaper || !Array.isArray(examPaper.questions)) {
      const err = new Error('Không tìm thấy đề thi của ca thi!');
      err.status = 404;
      throw err;
    }

    let submission = await ExamSubmission.findOne({ examStudent: examStudent._id });
    const existingServerAnswers = submission?.answers
      ? (submission.answers instanceof Map
          ? Object.fromEntries(submission.answers)
          : { ...submission.answers })
      : {};

    const hasIncomingAnswers =
      answers &&
      typeof answers === 'object' &&
      !Array.isArray(answers) &&
      Object.keys(answers).length > 0;
    // Hợp nhất đáp án đã lưu qua save-progress với đáp án gửi lên lúc nộp (tránh mất câu cũ khi client gửi cục bộ)
    const submittedAnswers = {
      ...existingServerAnswers,
      ...(hasIncomingAnswers ? answers : {}),
    };

    // Bảo toàn tuyệt đối metadata tệp đã niêm phong trên server (storageName, sha256, blindFileName, files[]...)
    // tránh việc client gửi lại answers lúc submit ghi đè mất storageName dẫn tới lỗi 404 khi tải tệp chấm bài!
    for (const [k, prev] of Object.entries(existingServerAnswers)) {
      if (!prev || typeof prev !== 'object') continue;
      if (k === WHOLE_EXAM_FILE_KEY && normalizeWholeExamFiles(prev).length > 0) {
        submittedAnswers[k] = prev;
        continue;
      }
      if (!prev.storageName) continue;
      if (!(k in submittedAnswers)) {
        submittedAnswers[k] = prev;
        continue;
      }
      const incoming = submittedAnswers[k];
      if (!incoming) continue;
      if (typeof incoming === 'object' && incoming.fileUrl && incoming.fileUrl === prev.fileUrl) {
        submittedAnswers[k] = {
          ...prev,
          ...incoming,
          storageName: prev.storageName,
          sha256: prev.sha256,
          blindFileName: prev.blindFileName,
          fileExt: prev.fileExt,
          filenameRuleMatched: prev.filenameRuleMatched,
          archiveSummary: prev.archiveSummary,
          uploadHistory: prev.uploadHistory,
        };
      }
    }

    const sessionUploadScope = ['PER_QUESTION', 'WHOLE_EXAM'].includes(
      String(session.proctorConfig?.submissionPolicy?.uploadScope || '').toUpperCase()
    )
      ? String(session.proctorConfig.submissionPolicy.uploadScope).toUpperCase()
      : (session.proctorConfig?.externalAppMode === true ? 'WHOLE_EXAM' : 'PER_QUESTION');
    const wholeExamEntry = submittedAnswers[WHOLE_EXAM_FILE_KEY];
    const hasWholeExamFile = Boolean(
      sessionUploadScope === 'WHOLE_EXAM' &&
      normalizeWholeExamFiles(wholeExamEntry).length > 0
    );

    let autoGradeTotal = 0;
    let totalCorrect = 0;
    let totalWrong = 0;
    let totalSkipped = 0;
    const questionResults = [];

    for (let i = 0; i < examPaper.questions.length; i++) {
      const q = examPaper.questions[i];
      const qKey = q._id.toString();
      const rawChoice = submittedAnswers[qKey] !== undefined
        ? submittedAnswers[qKey]
        : (submittedAnswers[i] !== undefined ? submittedAnswers[i] : submittedAnswers[q.stt]);

      const perm = getShufflePerm(examStudent.shuffleMapping, qKey);
      const studentChoice = remapShuffledOptionChoice(rawChoice, perm);

      // Đánh giá điểm qua Strategy Pattern (hỗ trợ cả chấm bất đồng bộ testcase code)
      const strategy = ScoringStrategyFactory.getStrategy(q.type);
      const evalResult = typeof strategy.evaluateAsync === 'function'
        ? await strategy.evaluateAsync(q, studentChoice)
        : strategy.evaluate(q, studentChoice);

      const coveredByWholeExamFile =
        hasWholeExamFile &&
        q.type === 'ESSAY' &&
        ['FILE_UPLOAD', 'HYBRID_TEXT_FILE'].includes(q.submissionMethod);

      if (evalResult.status === 'SKIPPED' && !coveredByWholeExamFile) {
        totalSkipped++;
      } else if (evalResult.isCorrect) {
        totalCorrect++;
      } else if (evalResult.isCorrect === false) {
        totalWrong++;
      }

      autoGradeTotal += evalResult.scoreEarned;

      questionResults.push({
        stt: q.stt,
        questionId: q._id.toString(),
        type: q.type,
        studentAnswer: studentChoice,
        correctAnswer:
          q.type === 'ESSAY' || q.type === 'CODING_PROBLEM'
            ? null
            : q.type === 'FILL_IN_BLANK'
            ? q.blankAnswers
            : q.type === 'GEOMETRY_CANVAS' && (!Array.isArray(q.options) || q.options.length === 0)
            ? (q.geometryData?.expectedAnswer ?? null)
            : q.type === 'CODE_DEBUG' && (!Array.isArray(q.options) || q.options.length === 0)
            ? (q.fixedCode || null)
            : Array.isArray(q.correctAnswers) && q.correctAnswers.length > 0
            ? q.correctAnswers
            : q.correctAnswer,
        isCorrect: evalResult.isCorrect,
        scoreEarned: evalResult.scoreEarned,
        maxScore: q.score,
        explanation: evalResult.feedback || q.explanation || ''
      });
    }

    autoGradeTotal = Math.round(autoGradeTotal * 100) / 100;
    const penaltyMult = DISCIPLINE_MULTIPLIERS[examStudent.disciplinePenalty || 'NONE'] ?? 1.0;
    const finalAdjusted = Math.round(autoGradeTotal * penaltyMult * 100) / 100;

    if (!submission) {
      submission = new ExamSubmission({
        examStudent: examStudent._id,
        session: session._id,
        student: examStudent.student,
        answers: submittedAnswers,
        autoGradeTotal,
        totalCorrect,
        totalWrong,
        totalSkipped,
        questionResults,
        submittedAt: nowTs
      });
    } else {
      submission.answers = submittedAnswers;
      submission.autoGradeTotal = autoGradeTotal;
      submission.totalCorrect = totalCorrect;
      submission.totalWrong = totalWrong;
      submission.totalSkipped = totalSkipped;
      submission.questionResults = questionResults;
      submission.submittedAt = nowTs;
    }
    await submission.save();

    examStudent.status = 'SUBMITTED';
    examStudent.autoGradeScore = autoGradeTotal;
    examStudent.adjustedScore = finalAdjusted;
    examStudent.submittedAt = nowTs;
    await examStudent.save();

    try {
      const socketService = require('./socket.service');
      const sidStr = String(session._id || examStudent.session || '');
      if (sidStr) {
        const subPayload = {
          examStudentId: String(examStudent._id),
          studentId: String(examStudent.student?._id || examStudent.student || ''),
          candidateCode: examStudent.candidateCode,
          status: 'SUBMITTED',
          trustScore: examStudent.trustScore,
          submittedAt: nowTs.toISOString(),
        };
        if (typeof socketService.emitRoomBroadcast === 'function') {
          socketService.emitRoomBroadcast(sidStr, 'student:submitted', subPayload);
        }
        if (typeof socketService.emitStudentUpdate === 'function') {
          socketService.emitStudentUpdate(sidStr, subPayload);
        }
      }
    } catch (_) {}

    const response = {
      success: true,
      message: 'Nộp bài thi thành công!',
      status: 'SUBMITTED',
      submittedAt: nowTs.toISOString(),
      trustScore: examStudent.trustScore
    };

    if (session.gradingStatus === 'PUBLISHED' || includeScores) {
      response.autoGradeTotal = autoGradeTotal;
      response.autoGradeScore = autoGradeTotal;
      response.totalCorrect = totalCorrect;
      response.totalWrong = totalWrong;
      response.totalSkipped = totalSkipped;
    }

    return response;
  }
}

const examServiceInstance = new ExamService();
examServiceInstance.getShufflePerm = getShufflePerm;
examServiceInstance.remapShuffledOptionChoice = remapShuffledOptionChoice;
module.exports = examServiceInstance;
