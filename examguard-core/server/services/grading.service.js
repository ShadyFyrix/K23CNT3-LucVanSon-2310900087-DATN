const mongoose = require('mongoose');
const ExamSession = require('../models/examSession.model');
const ExamPaper = require('../models/examPaper.model');
const ExamRoom = require('../models/examRoom.model');
const ExamStudent = require('../models/examStudent.model');
const ExamSubmission = require('../models/examSubmission.model');
const Course = require('../models/course.model');
const Student = require('../models/student.model');
const Teacher = require('../models/teacher.model');
const User = require('../models/user.model');
const { ScoringStrategyFactory } = require('../strategies/scoring.strategy');
const { mysqlPool } = require('../configs/mysql');
const { WHOLE_EXAM_FILE_KEY, normalizeWholeExamFiles, maskSubmissionAnswerForRole } = require('../utils/submissionFile.helper');

/**
 * =========================================================================
 * GRADING SERVICE — TẦNG DỊCH VỤ NGHIỆP VỤ CHẤM THI & RÀ SOÁT
 * Tuân thủ Single Responsibility Principle (SRP) & Dependency Inversion (DIP)
 * =========================================================================
 */

const DISCIPLINE_MULTIPLIERS = {
  NONE: 1.0,
  REPRIMAND_25: 0.75,
  WARNING_50: 0.5,
  SUSPENSION_0: 0.0
};

function remapShuffledOptionChoice(studentChoice, shuffleMapping, qKey) {
  if (!shuffleMapping || !qKey || studentChoice === undefined || studentChoice === null || studentChoice === '') {
    return studentChoice;
  }
  const perm = typeof shuffleMapping.get === 'function' ? shuffleMapping.get(qKey) : shuffleMapping[qKey];
  if (!Array.isArray(perm) || perm.length === 0) return studentChoice;
  if (Array.isArray(studentChoice)) {
    return studentChoice.map((val) => {
      const idx = Number(val);
      return Number.isInteger(idx) && perm[idx] !== undefined ? perm[idx] : val;
    });
  }
  const idx = Number(studentChoice);
  return Number.isInteger(idx) && perm[idx] !== undefined ? perm[idx] : studentChoice;
}

// Helper trích xuất câu trả lời của thí sinh (hỗ trợ cả ObjectId và index số)
function getStudentChoice(answers, q, idx, shuffleMapping = null) {
  if (!answers) return undefined;
  const qId = q._id.toString();
  const sttKey = (q.stt - 1).toString();
  const idxKey = idx.toString();
  const raw = answers.get
    ? (answers.get(qId) ?? answers.get(sttKey) ?? answers.get(idxKey) ?? answers.get(q.stt.toString()))
    : (answers[qId] ?? answers[sttKey] ?? answers[idxKey] ?? answers[q.stt.toString()]);
  return remapShuffledOptionChoice(raw, shuffleMapping, qId);
}

class GradingService {
  /**
   * 1. Tự động chấm điểm toàn bộ bài thi trong ca thi (Batch Auto-Grade)
   */
  async autoGradeSession(sessionId) {
    const startTime = Date.now();
    const session = await ExamSession.findById(sessionId);
    if (!session) {
      const err = new Error('Không tìm thấy ca thi!');
      err.status = 404;
      throw err;
    }

    if (['APPROVED', 'PUBLISHED'].includes(session.gradingStatus)) {
      const err = new Error('Bảng điểm đã được phê duyệt/công bố, không thể chấm lại tự động!');
      err.status = 400;
      throw err;
    }

    const examPaper = await ExamPaper.findById(session.examPaper);
    if (!examPaper || !examPaper.questions) {
      const err = new Error('Ca thi chưa có đề thi hợp lệ hoặc đề chưa có câu hỏi!');
      err.status = 400;
      throw err;
    }

    const submissions = await ExamSubmission.find({ session: sessionId }).populate('examStudent');
    let gradedCount = 0;

    const sessionUploadScope = ['PER_QUESTION', 'WHOLE_EXAM'].includes(
      String(session.proctorConfig?.submissionPolicy?.uploadScope || '').toUpperCase()
    )
      ? String(session.proctorConfig.submissionPolicy.uploadScope).toUpperCase()
      : (session.proctorConfig?.externalAppMode === true ? 'WHOLE_EXAM' : 'PER_QUESTION');

    for (const sub of submissions) {
      let autoTotal = 0;
      let correct = 0;
      let wrong = 0;
      let skipped = 0;
      const questionResults = [];
      const wholeEntry = sub.answers?.get
        ? sub.answers.get(WHOLE_EXAM_FILE_KEY)
        : sub.answers?.[WHOLE_EXAM_FILE_KEY];
      const hasWholeExamFile = Boolean(
        sessionUploadScope === 'WHOLE_EXAM' &&
        normalizeWholeExamFiles(wholeEntry).length > 0
      );

      for (let i = 0; i < examPaper.questions.length; i++) {
        const q = examPaper.questions[i];
        const studentChoice = getStudentChoice(sub.answers, q, i, sub.examStudent?.shuffleMapping);

        // Sử dụng Strategy Pattern để đánh giá điểm (hỗ trợ cả chấm bất đồng bộ testcase code)
        const strategy = ScoringStrategyFactory.getStrategy(q.type);
        const evalResult = typeof strategy.evaluateAsync === 'function'
          ? await strategy.evaluateAsync(q, studentChoice)
          : strategy.evaluate(q, studentChoice);

        const coveredByWholeExamFile =
          hasWholeExamFile &&
          q.type === 'ESSAY' &&
          ['FILE_UPLOAD', 'HYBRID_TEXT_FILE'].includes(q.submissionMethod);

        if (evalResult.status === 'SKIPPED' && !coveredByWholeExamFile) {
          skipped++;
        } else if (evalResult.isCorrect) {
          correct++;
        } else if (evalResult.isCorrect === false) {
          wrong++;
        }

        autoTotal += evalResult.scoreEarned;

        questionResults.push({
          questionId: q._id.toString(),
          stt: q.stt,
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
          maxScore: q.score || 1,
          explanation: evalResult.feedback || q.explanation || ''
        });
      }

      autoTotal = Math.round(autoTotal * 100) / 100;
      sub.autoGradeTotal = autoTotal;
      sub.totalCorrect = correct;
      sub.totalWrong = wrong;
      sub.totalSkipped = skipped;
      sub.questionResults = questionResults;
      sub.status = 'GRADED';
      await sub.save();

      // Cập nhật điểm cho thí sinh trong ca thi (bảo toàn mức kỷ luật quy chế nếu đã áp dụng)
      if (sub.examStudent) {
        const penaltyCode = sub.examStudent.disciplinePenalty || 'NONE';
        const mult = DISCIPLINE_MULTIPLIERS[penaltyCode] ?? 1.0;
        const penalizedScore = Math.round(autoTotal * mult * 100) / 100;
        const updatePayload = {
          autoGradeScore: autoTotal,
          adjustedScore: penalizedScore,
          officialScore: penalizedScore
        };
        if (penaltyCode !== 'SUSPENSION_0' && sub.examStudent.status !== 'SUSPENDED') {
          updatePayload.status = 'COMPLETED';
        }
        await ExamStudent.findByIdAndUpdate(sub.examStudent._id, updatePayload);
      }

      gradedCount++;
    }

    // Đổi trạng thái chấm của ca thi sang "REVIEWING" (Chờ Giảng viên rà soát)
    session.gradingStatus = 'REVIEWING';
    await session.save();

    const durationMs = Date.now() - startTime;
    return {
      sessionId,
      gradedCount,
      durationMs,
      gradingStatus: session.gradingStatus,
      message: `Đã chấm tự động thành công ${gradedCount} bài thi trong ${durationMs}ms.`
    };
  }

  /**
   * 2. Lấy dữ liệu Không gian Rà soát 1 Lần của Giảng viên (Review Workspace & Item Analysis)
   */
  async getReviewWorkspace(sessionId) {
    let session = null;
    if (sessionId && mongoose.Types.ObjectId.isValid(sessionId)) {
      session = await ExamSession.findById(sessionId)
        .populate('subject', 'name courseCode')
        .populate('room', 'code name capacity')
        .populate('examPaper');
    } else if (!sessionId || sessionId === 'latest') {
      session = await ExamSession.findOne()
        .sort({ createdAt: -1 })
        .populate('subject', 'name courseCode')
        .populate('room', 'code name capacity')
        .populate('examPaper');
    }

    if (!session) {
      const err = new Error('Không tìm thấy ca thi hợp lệ trên hệ thống!');
      err.status = 404;
      throw err;
    }

    const realSessionId = session._id;
    const examPaper = session.examPaper;
    const questionsList = (examPaper && Array.isArray(examPaper.questions)) ? examPaper.questions : [];

    const students = await ExamStudent.find({ session: realSessionId })
      .populate('student', 'fullName name studentCode')
      .sort({ blindCode: 1 });

    const submissions = await ExamSubmission.find({ session: realSessionId });
    const submissionMap = new Map();
    submissions.forEach(s => submissionMap.set(s.examStudent.toString(), s));

    // Thống kê phổ điểm
    const scores = [];
    students.forEach(st => {
      const score = st.adjustedScore !== null ? st.adjustedScore : (st.autoGradeScore || 0);
      scores.push(score);
    });

    const totalStudents = students.length;
    const avgScore = totalStudents > 0 ? (scores.reduce((a, b) => a + b, 0) / totalStudents) : 0;
    const maxScore = totalStudents > 0 ? Math.max(...scores) : 0;
    const minScore = totalStudents > 0 ? Math.min(...scores) : 0;
    const belowFive = scores.filter(s => s < 5.0).length;

    // PHÂN TÍCH ĐỘ KHÓ & PHÁT HIỆN CÂU HỎI BẤT THƯỜNG (Item Analysis & Miskey Alert)
    const questionAlerts = [];
    const questionChoicesStats = {};
    const normalizeChoiceKey = (val) => {
      if (val === undefined || val === null || val === '') return 'NONE';
      if (Array.isArray(val)) {
        const nums = [...new Set(val.map(Number).filter((n) => !Number.isNaN(n)))].sort((a, b) => a - b);
        return nums.length > 0 ? nums.join(',') : 'NONE';
      }
      return String(val);
    };
    const formatChoiceKeyLabel = (keyStr) => {
      if (!keyStr || keyStr === 'NONE') return 'Chưa có';
      const parts = String(keyStr)
        .split(',')
        .map((p) => p.trim())
        .filter((p) => p !== '' && !Number.isNaN(Number(p)))
        .map((p) => String.fromCharCode(65 + Number(p)));
      return parts.length > 0 ? parts.join(', ') : String(keyStr);
    };

    questionsList.forEach(q => {
      if (q.type === 'MULTIPLE_CHOICE') {
        const officialRaw =
          Array.isArray(q.correctAnswers) && q.correctAnswers.length > 0
            ? q.correctAnswers
            : q.correctAnswer;
        questionChoicesStats[q._id.toString()] = {
          stt: q.stt,
          content: q.content,
          officialAnswer: normalizeChoiceKey(officialRaw),
          options: q.options || [],
          counts: {}
        };
      }
    });

    submissions.forEach(sub => {
      if (sub.questionResults) {
        sub.questionResults.forEach(qr => {
          const stat = questionChoicesStats[qr.questionId];
          if (stat) {
            const ansKey = normalizeChoiceKey(qr.studentAnswer);
            stat.counts[ansKey] = (stat.counts[ansKey] || 0) + 1;
          }
        });
      }
    });

    // Quét phát hiện câu hỏi có tỷ lệ chọn đáp án lệch bất thường (> 70% chọn phương án khác)
    const subCount = submissions.length;
    if (subCount >= 5) {
      Object.keys(questionChoicesStats).forEach(qId => {
        const item = questionChoicesStats[qId];
        const official = item.officialAnswer && item.officialAnswer !== 'NONE' ? item.officialAnswer : '';
        const counts = item.counts;

        let mostChosenKey = null;
        let mostChosenCount = 0;
        Object.keys(counts).forEach(k => {
          if (k !== 'NONE' && counts[k] > mostChosenCount) {
            mostChosenCount = counts[k];
            mostChosenKey = k;
          }
        });

        const ratio = mostChosenCount / subCount;
        const officialSet = new Set(
          String(official || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        );
        const alreadyAcceptedOfficial =
          mostChosenKey === official ||
          (officialSet.size > 0 && officialSet.has(String(mostChosenKey || '').trim()));
        if (mostChosenKey !== null && official !== '' && !alreadyAcceptedOfficial && ratio >= 0.70) {
          const letter = formatChoiceKeyLabel(mostChosenKey);
          const officialLetter = formatChoiceKeyLabel(official);
          questionAlerts.push({
            questionId: qId,
            stt: item.stt,
            content: item.content,
            officialAnswer: officialLetter,
            mostChosenAnswer: letter,
            ratio: Math.round(ratio * 100),
            counts: item.counts,
            warning: `Có ${Math.round(ratio * 100)}% thí sinh chọn đáp án ${letter} thay vì đáp án ${officialLetter} trong đề. Đề xuất Giảng viên kiểm tra lại xem đề thi có bị nhầm đáp án gốc!`
          });
        }
      });
    }

    // Danh sách thí sinh ở định dạng Rọc phách (RULE-SEC-02: Che danh tính cho tới khi APPROVED/PUBLISHED)
    const isIdentityRevealed = ['APPROVED', 'PUBLISHED'].includes(session.gradingStatus);
    const uploadScope = ['PER_QUESTION', 'WHOLE_EXAM'].includes(
      String(session.proctorConfig?.submissionPolicy?.uploadScope || '').toUpperCase()
    )
      ? String(session.proctorConfig.submissionPolicy.uploadScope).toUpperCase()
      : (session.proctorConfig?.externalAppMode === true ? 'WHOLE_EXAM' : 'PER_QUESTION');

    const studentList = students.map(st => {
      const sub = submissionMap.get(st._id.toString());
      const ansObj = sub?.answers instanceof Map
        ? Object.fromEntries(sub.answers.entries())
        : (sub?.answers || {});
      const rawWhole = ansObj[WHOLE_EXAM_FILE_KEY];
      const wholeExamFile =
        normalizeWholeExamFiles(rawWhole).length > 0
          ? maskSubmissionAnswerForRole(rawWhole, {
              isIdentityRevealed,
              blindCode: st.blindCode,
              questionStt: 0,
              isOwnerStudent: false,
              isWholeExam: true,
            })
          : null;
      const fileSubmissionCount = Object.values(ansObj).filter(
        (v) => v && typeof v === 'object' && !Array.isArray(v) && (v.fileUrl || v.storageName)
      ).length;

      return {
        id: st._id,
        blindCode: st.blindCode,
        candidateCode: st.candidateCode,
        studentName: isIdentityRevealed
          ? (st.student ? (st.student.fullName || st.student.name || 'Thí sinh') : 'Thí sinh')
          : `Thí sinh ẩn danh (${st.blindCode})`,
        studentCode: isIdentityRevealed
          ? (st.student ? st.student.studentCode : 'N/A')
          : st.blindCode,
        isIdentityRevealed,
        status: st.status,
        trustScore: st.trustScore,
        autoGradeScore: st.autoGradeScore,
        adjustedScore: st.adjustedScore,
        officialScore: st.officialScore,
        disciplinePenalty: st.disciplinePenalty || 'NONE',
        disciplineReason: st.disciplineReason || '',
        biometricMonitorMode: st.biometricMonitorMode || 'KYC_1_TO_1',
        forceCheckIn: st.forceCheckIn || null,
        totalCorrect: sub ? `${sub.totalCorrect}/${questionsList.length}` : '0',
        wholeExamFile,
        fileSubmissionCount,
        submittedAt: st.submittedAt
      };
    });

    return {
      session: {
        id: session._id,
        code: session.code,
        title: session.title,
        subjectName: session.subject ? (session.subject.name || session.subject.courseCode || 'Môn học') : (session.subjectName || session.title || 'Môn học'),
        roomCode: session.room ? (session.room.code || session.room.name || 'Phòng Online') : (session.roomName || 'Phòng Online'),
        totalStudents,
        gradingStatus: session.gradingStatus,
        isIdentityRevealed,
        uploadScope,
        appealDeadline: session.appealDeadline,
        reviewNotes: session.reviewNotes
      },
      statistics: {
        averageScore: Math.round(avgScore * 100) / 100,
        maxScore,
        minScore,
        belowFive,
        passRate: totalStudents > 0 ? Math.round(((totalStudents - belowFive) / totalStudents) * 100) : 100
      },
      abnormalQuestionAlerts: questionAlerts,
      students: studentList,
      questions: questionsList.map(q => ({
        _id: q._id,
        stt: q.stt,
        type: q.type,
        content: q.content,
        options: q.options || [],
        correctAnswer: q.correctAnswer,
        score: q.score,
        explanation: q.explanation
      }))
    };
  }

  /**
   * 3. Giảng viên Can thiệp Sửa Đáp án / Công nhận Thêm Đáp án Đúng
   */
  async adjustQuestion({ sessionId, questionId, action, acceptedAnswers, reason, userId }) {
    const { createHttpError } = require('../utils/httpError.helper');

    if (!sessionId) {
      throw createHttpError(400, 'Thiếu sessionId!', 'SESSION_ID_REQUIRED');
    }
    if (questionId === undefined || questionId === null || String(questionId).trim() === '') {
      throw createHttpError(400, 'Thiếu questionId!', 'QUESTION_ID_REQUIRED');
    }

    const VALID_ACTIONS = ['ADD_VALID_ANSWER', 'REPLACE_ANSWER', 'CANCEL_QUESTION'];
    if (!VALID_ACTIONS.includes(action)) {
      throw createHttpError(
        400,
        'Hành động điều chỉnh (action) không hợp lệ! Chỉ chấp nhận ADD_VALID_ANSWER, REPLACE_ANSWER hoặc CANCEL_QUESTION.',
        'INVALID_ADJUST_ACTION'
      );
    }

    if (
      (action === 'ADD_VALID_ANSWER' || action === 'REPLACE_ANSWER') &&
      (!Array.isArray(acceptedAnswers) || acceptedAnswers.length === 0)
    ) {
      throw createHttpError(
        400,
        'Danh sách đáp án chấp nhận (acceptedAnswers) không hợp lệ!',
        'INVALID_ACCEPTED_ANSWERS'
      );
    }

    const session = await ExamSession.findById(sessionId);
    if (!session) {
      const err = new Error('Không tìm thấy ca thi!');
      err.status = 404;
      throw err;
    }

    if (session.gradingStatus === 'APPROVED' || session.gradingStatus === 'PUBLISHED') {
      const err = new Error('Ca thi đã được phê duyệt chốt điểm, không thể sửa đáp án!');
      err.status = 400;
      throw err;
    }

    const examPaper = await ExamPaper.findById(session.examPaper);
    if (!examPaper || !Array.isArray(examPaper.questions)) {
      throw createHttpError(404, 'Không tìm thấy đề thi của ca thi!', 'PAPER_NOT_FOUND');
    }
    const q = examPaper.questions.find(item => item._id.toString() === String(questionId) || item.stt === Number(questionId));

    if (!q) {
      const err = new Error('Không tìm thấy câu hỏi trong đề thi!');
      err.status = 404;
      throw err;
    }

    if (action === 'ADD_VALID_ANSWER') {
      const baseAnswers =
        Array.isArray(q.correctAnswers) && q.correctAnswers.length > 0
          ? q.correctAnswers
          : Array.isArray(q.correctAnswer)
          ? q.correctAnswer
          : q.correctAnswer !== null && q.correctAnswer !== undefined && q.correctAnswer !== 'ALL_CORRECT'
          ? [q.correctAnswer]
          : [];
      const merged = [
        ...new Set(
          [...baseAnswers, ...acceptedAnswers]
            .map((v) => Number(v))
            .filter((n) => !Number.isNaN(n))
        ),
      ].sort((a, b) => a - b);
      q.correctAnswer = merged;
      q.correctAnswers = merged;
      if (!q.selectionMode || q.selectionMode === 'SINGLE') {
        q.selectionMode = 'ALTERNATIVE';
      }
    } else if (action === 'REPLACE_ANSWER') {
      const normalized = [
        ...new Set(acceptedAnswers.map((v) => Number(v)).filter((n) => !Number.isNaN(n))),
      ].sort((a, b) => a - b);
      q.correctAnswer = normalized.length === 1 ? normalized[0] : normalized;
      q.correctAnswers = normalized;
      if (normalized.length === 1 && q.selectionMode === 'ALTERNATIVE') {
        q.selectionMode = 'SINGLE';
      }
    } else if (action === 'CANCEL_QUESTION') {
      q.correctAnswer = 'ALL_CORRECT';
      q.correctAnswers = [];
    }

    // Ghi nhật ký can thiệp
    if (!examPaper.adjustedQuestions) examPaper.adjustedQuestions = [];
    examPaper.adjustedQuestions.push({
      questionIndex: q.stt,
      action,
      acceptedAnswers,
      reason: reason || 'Điều chỉnh đáp án sau khi rà soát phổ điểm',
      adjustedBy: userId || null
    });

    await examPaper.save();
    return {
      message: `Đã ghi nhận điều chỉnh cho câu số ${q.stt}. Vui lòng nhấn "Chấm lại toàn bộ ca thi" để cập nhật bảng điểm.`,
      question: {
        stt: q.stt,
        correctAnswer: q.correctAnswer,
        correctAnswers: q.correctAnswers,
        selectionMode: q.selectionMode
      }
    };
  }

  /**
   * 4. Chấm lại Tự động Toàn bộ Ca thi sau khi Sửa Đáp án (< 1.5 giây)
   */
  async recalculateSession(sessionId) {
    const startTime = Date.now();
    const session = await ExamSession.findById(sessionId);
    if (!session) {
      const err = new Error('Không tìm thấy ca thi!');
      err.status = 404;
      throw err;
    }
    if (['APPROVED', 'PUBLISHED'].includes(session.gradingStatus)) {
      const err = new Error('Bảng điểm đã được phê duyệt/công bố, không thể chấm lại!');
      err.status = 400;
      throw err;
    }
    const examPaper = await ExamPaper.findById(session.examPaper);
    if (!examPaper || !examPaper.questions) {
      const err = new Error('Ca thi chưa có đề thi hợp lệ hoặc đề chưa có câu hỏi!');
      err.status = 400;
      throw err;
    }
    const submissions = await ExamSubmission.find({ session: sessionId }).populate('examStudent');

    let updatedCount = 0;
    const scores = [];

    for (const sub of submissions) {
      let autoTotal = 0;
      let correct = 0;
      let wrong = 0;
      let skipped = 0;

      for (let i = 0; i < examPaper.questions.length; i++) {
        const q = examPaper.questions[i];
        const studentChoice = getStudentChoice(sub.answers, q, i, sub.examStudent?.shuffleMapping);

        const strategy = ScoringStrategyFactory.getStrategy(q.type);
        const evalResult = typeof strategy.evaluateAsync === 'function'
          ? await strategy.evaluateAsync(q, studentChoice)
          : strategy.evaluate(q, studentChoice);

        if (evalResult.status === 'SKIPPED') {
          skipped++;
        } else if (evalResult.isCorrect) {
          correct++;
        } else if (evalResult.isCorrect === false) {
          wrong++;
        }

        autoTotal += evalResult.scoreEarned;

        // Cập nhật lại trong kết quả chi tiết
        const resolvedCorrectAnswer =
          q.type === 'ESSAY' || q.type === 'CODING_PROBLEM'
            ? null
            : q.type === 'FILL_IN_BLANK'
            ? q.blankAnswers
            : q.correctAnswer === 'ALL_CORRECT'
            ? 'ALL_CORRECT'
            : Array.isArray(q.correctAnswers) && q.correctAnswers.length > 0
            ? q.correctAnswers
            : q.correctAnswer;

        const existingResult = Array.isArray(sub.questionResults)
          ? sub.questionResults.find(r => r.questionId === q._id.toString())
          : null;
        if (existingResult) {
          existingResult.isCorrect = evalResult.isCorrect;
          existingResult.scoreEarned = evalResult.scoreEarned;
          existingResult.correctAnswer = resolvedCorrectAnswer;
          if (evalResult.feedback) {
            existingResult.explanation = evalResult.feedback;
          }
        }
      }

      autoTotal = Math.round(autoTotal * 100) / 100;

      sub.autoGradeTotal = autoTotal;
      sub.totalCorrect = correct;
      sub.totalWrong = wrong;
      sub.totalSkipped = skipped;
      await sub.save();

      // Cập nhật adjustedScore trong ExamStudent (bảo toàn disciplinePenalty đã áp dụng)
      let penalizedScore = autoTotal;
      if (sub.examStudent) {
        const penaltyCode = sub.examStudent.disciplinePenalty || 'NONE';
        const mult = DISCIPLINE_MULTIPLIERS[penaltyCode] ?? 1.0;
        penalizedScore = Math.round(autoTotal * mult * 100) / 100;
        await ExamStudent.findByIdAndUpdate(sub.examStudent._id, {
          autoGradeScore: autoTotal,
          adjustedScore: penalizedScore,
          officialScore: penalizedScore
        });
      }
      scores.push(penalizedScore);

      updatedCount++;
    }

    const durationMs = Date.now() - startTime;
    const avgScore = scores.length > 0 ? (scores.reduce((a, b) => a + b, 0) / scores.length) : 0;

    return {
      updatedCount,
      durationMs,
      processingTimeMs: durationMs,
      newAverageScore: Math.round(avgScore * 100) / 100,
      maxScore: scores.length > 0 ? Math.max(...scores) : 0,
      minScore: scores.length > 0 ? Math.min(...scores) : 0,
      message: `Đã chấm lại toàn bộ ${updatedCount} bài thi sau điều chỉnh đáp án trong ${durationMs}ms.`
    };
  }

  /**
   * 5. Phê duyệt Bảng điểm & Công bố Đáp án Chính thức (Khóa sửa đổi)
   */
  async approveAndPublishScores({ sessionId, appealDeadlineHours = 48, reviewNotes = '', approvedBy }) {
    const session = await ExamSession.findById(sessionId);
    if (!session) {
      const err = new Error('Không tìm thấy ca thi!');
      err.status = 404;
      throw err;
    }

    // Thời hạn phúc khảo
    const hours = Number(appealDeadlineHours) || 48;
    const deadline = new Date(Date.now() + hours * 60 * 60 * 1000);

    session.gradingStatus = 'PUBLISHED';
    session.appealDeadline = deadline;
    session.reviewNotes = reviewNotes || 'Đã hoàn tất rà soát 1 lần và phê duyệt công bố điểm.';
    if (approvedBy) session.approvedBy = approvedBy;
    await session.save();

    // Đồng bộ điểm chính thức cho toàn bộ thí sinh
    const students = await ExamStudent.find({ session: sessionId }).populate('student', 'studentCode fullName email');
    for (const st of students) {
      const finalScore = st.adjustedScore !== null ? st.adjustedScore : st.autoGradeScore;
      st.officialScore = finalScore;
      st.status = 'COMPLETED';
      await st.save();
    }

    // Best-effort đồng bộ bảng điểm đã duyệt (kèm ma_phach, muc_ky_luat) sang sổ bộ MySQL 8.0
    const mysqlSyncedCount = await this._syncPublishedScoresToMySQL(session, students).catch(() => 0);

    return {
      gradingStatus: session.gradingStatus,
      appealDeadline: session.appealDeadline,
      studentCount: students.length,
      totalStudentsPublished: students.length,
      mysqlSyncedCount,
      message: `Đã phê duyệt và công bố bảng điểm chính thức. Thời hạn phúc khảo đến: ${deadline.toLocaleString('vi-VN')}`
    };
  }

  /**
   * Hook đồng bộ tự động bảng điểm đã phê duyệt (officialScore, blindCode -> ma_phach,
   * disciplinePenalty -> muc_ky_luat) từ MongoDB sang MySQL 8.0 (sinh_vien_ca_thi).
   */
  async _syncPublishedScoresToMySQL(session, examStudents) {
    if (!mysqlPool || !session || !Array.isArray(examStudents) || examStudents.length === 0) {
      return 0;
    }
    const conn = await mysqlPool.getConnection();
    let synced = 0;
    try {
      const [caRows] = await conn.query('SELECT id FROM ca_thi WHERE ma_ca_thi = ? LIMIT 1', [session.code]);
      if (!caRows || caRows.length === 0) {
        return 0;
      }
      const caThiId = caRows[0].id;
      for (const st of examStudents) {
        const maSv = st.student?.studentCode;
        if (!maSv) continue;
        const [svRows] = await conn.query('SELECT id FROM sinh_vien WHERE ma_sv = ? LIMIT 1', [maSv]);
        if (!svRows || svRows.length === 0) continue;
        const sinhVienId = svRows[0].id;
        const scoreVal = st.officialScore !== null && st.officialScore !== undefined ? Number(st.officialScore) : null;
        const disc = ['NONE', 'REPRIMAND_25', 'WARNING_50', 'SUSPENSION_0'].includes(st.disciplinePenalty)
          ? st.disciplinePenalty
          : 'NONE';
        const seatLabel = `R${st.seatRow || 1}-C${st.seatCol || 1}`;
        await conn.query(
          `INSERT INTO sinh_vien_ca_thi
             (ca_thi_id, sinh_vien_id, so_bao_danh, ma_phach, vi_tri_ngoi, trang_thai, diem_uy_tin, muc_ky_luat, diem_thi)
           VALUES (?, ?, ?, ?, ?, 'checkout', ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             ma_phach = VALUES(ma_phach),
             trang_thai = VALUES(trang_thai),
             diem_uy_tin = VALUES(diem_uy_tin),
             muc_ky_luat = VALUES(muc_ky_luat),
             diem_thi = VALUES(diem_thi)`,
          [
            caThiId,
            sinhVienId,
            String(st.candidateCode || `SBD-${sinhVienId}`).slice(0, 20),
            st.blindCode ? String(st.blindCode).slice(0, 30) : null,
            seatLabel,
            Number(st.trustScore ?? 100),
            disc,
            scoreVal,
          ]
        );
        synced += 1;
      }
      return synced;
    } finally {
      conn.release();
    }
  }

  /**
   * 6. Áp dụng Kỷ luật Quy chế lên điểm thi (tách biệt với Trust Score AI)
   * NONE (100%), REPRIMAND_25 (-25%), WARNING_50 (-50%), SUSPENSION_0 (0đ)
   */
  async applyDiscipline({ examStudentId, disciplinePenalty = 'NONE', reason = '', proctorUserId = null }) {
    const validPenalties = {
      NONE: 1.0,
      REPRIMAND_25: 0.75,
      WARNING_50: 0.5,
      SUSPENSION_0: 0.0,
    };

    if (!(disciplinePenalty in validPenalties)) {
      const err = new Error('Mức kỷ luật không hợp lệ! Chỉ chấp nhận NONE, REPRIMAND_25, WARNING_50, SUSPENSION_0.');
      err.status = 400;
      throw err;
    }

    const examStudent = await ExamStudent.findById(examStudentId).populate('session');
    if (!examStudent) {
      const err = new Error('Không tìm thấy thí sinh!');
      err.status = 404;
      throw err;
    }

    if (['APPROVED', 'PUBLISHED'].includes(examStudent.session?.gradingStatus)) {
      const err = new Error('Bảng điểm đã được phê duyệt/công bố, không thể áp dụng kỷ luật quy chế.');
      err.status = 400;
      throw err;
    }

    const baseScore =
      examStudent.autoGradeScore !== null && examStudent.autoGradeScore !== undefined
        ? Number(examStudent.autoGradeScore)
        : Number(examStudent.adjustedScore ?? examStudent.officialScore ?? 0);

    const newAdjustedScore = Math.round(baseScore * validPenalties[disciplinePenalty] * 100) / 100;

    examStudent.disciplinePenalty = disciplinePenalty;
    examStudent.disciplineReason = (reason || '').trim();
    examStudent.disciplineBy = proctorUserId || null;
    examStudent.disciplineAt = new Date();
    examStudent.adjustedScore = newAdjustedScore;
    if (disciplinePenalty === 'SUSPENSION_0') {
      examStudent.status = 'SUSPENDED';
    } else if (examStudent.status === 'SUSPENDED') {
      if (examStudent.submittedAt) {
        examStudent.status = 'SUBMITTED';
      } else {
        const hasSubmission = await ExamSubmission.exists({ examStudent: examStudent._id });
        if (hasSubmission) {
          examStudent.status = 'SUBMITTED';
        } else if (examStudent.session?.status === 'IN_PROGRESS') {
          examStudent.status = 'IN_EXAM';
        } else {
          examStudent.status = 'ABSENT';
        }
      }
    }
    await examStudent.save();

    return {
      examStudentId: examStudent._id,
      blindCode: examStudent.blindCode,
      disciplinePenalty,
      status: examStudent.status,
      baseScore,
      adjustedScore: newAdjustedScore,
      trustScore: examStudent.trustScore,
      message: `Đã áp dụng mức kỷ luật ${disciplinePenalty}: Điểm sau kỷ luật = ${newAdjustedScore}đ.`
    };
  }
}

module.exports = new GradingService();
