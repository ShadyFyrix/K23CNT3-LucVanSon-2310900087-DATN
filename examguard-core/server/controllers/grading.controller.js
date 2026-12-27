const gradingService = require('../services/grading.service');
const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const ExamSubmission = require('../models/examSubmission.model');
const mongoose = require('mongoose');
const { emitMasterEventAsync } = require('../services/masterWebhook.service');
const similarityService = require('../services/submissionSimilarity.service');

// [GET] /api/grading/similarity/:sessionId?threshold=0.6
// L\u1edbp 5: So s\u00e1nh \u0111\u1ed9 gi\u1ed1ng b\u00e0i n\u1ed9p (m\u00e3 ngu\u1ed3n/vi\u1ebft/t\u1ec7p n\u00e9n) \u2014 \u1ea9n danh theo m\u00e3 ph\u00e1ch tr\u01b0\u1edbc khi c\u00f4ng b\u1ed1 \u0111i\u1ec3m
exports.getSimilarityReport = async (req, res) => {
  try {
    const { sessionId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(String(sessionId))) {
      return res.status(400).json({ success: false, message: 'sessionId kh\u00f4ng h\u1ee3p l\u1ec7!' });
    }
    const rawThreshold = Number(req.query.threshold);
    const threshold = Number.isFinite(rawThreshold) ? Math.min(1, Math.max(0.3, rawThreshold)) : 0.6;
    const data = await similarityService.analyzeSessionSimilarity(sessionId, { threshold });
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
};

/**
 * =========================================================================
 * GRADING CONTROLLER (THIN CONTROLLER — TUÂN THỦ NGUYÊN LÝ SRP & DIP)
 * Nhiệm vụ duy nhất: Nhận HTTP Request, Parse Dữ liệu, Gọi Service & Phản hồi
 * =========================================================================
 */

// 1. Tự động chấm điểm toàn bộ bài thi trong ca thi (Batch Auto-Grade)
exports.autoGradeSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const result = await gradingService.autoGradeSession(sessionId);
    emitMasterEventAsync('grade.auto_graded', {
      sessionId: String(sessionId),
      gradingStatus: result?.gradingStatus || 'REVIEWING',
      gradedAt: new Date().toISOString(),
      gradedCount: result?.gradedCount || 0
    });

    return res.json({ success: true, ...result });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
};

// 2. Không gian Rà soát 1 Lần của Giảng viên (Review Workspace & Item Analysis)
exports.getReviewWorkspace = async (req, res) => {
  try {
    const data = await gradingService.getReviewWorkspace(req.params.sessionId);
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
};

// 3. Giảng viên Can thiệp Sửa Đáp án / Công nhận Thêm Đáp án Đúng
exports.adjustQuestion = async (req, res) => {
  try {
    const { sessionId, questionId, action, acceptedAnswers, reason } = req.body;
    const result = await gradingService.adjustQuestion({
      sessionId,
      questionId,
      action,
      acceptedAnswers,
      reason,
      userId: req.user ? req.user._id : null
    });
    emitMasterEventAsync('grade.question_adjusted', {
      sessionId: String(sessionId),
      questionId: String(questionId),
      action,
      adjustedAt: new Date().toISOString()
    });

    return res.json({ success: true, ...result });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
};

// 4. Chấm lại Tự động Toàn bộ Ca thi sau khi Sửa Đáp án (< 1.5 giây)
exports.recalculateSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const result = await gradingService.recalculateSession(sessionId);
    emitMasterEventAsync('grade.recalculated', {
      sessionId: String(sessionId),
      recalculatedAt: new Date().toISOString(),
      updatedCount: result?.updatedCount || 0
    });

    return res.json({ success: true, ...result });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
};

// 5. Giảng viên Phê duyệt Bảng điểm (Khóa Sửa Điểm)
exports.approveGrades = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { reviewNotes } = req.body;

    const session = await ExamSession.findById(sessionId);
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }

    session.gradingStatus = 'APPROVED';
    session.approvedAt = new Date();
    session.approvedBy = req.user ? req.user._id : null;
    if (reviewNotes) session.reviewNotes = reviewNotes;
    await session.save();

    const sessionStudents = await ExamStudent.find({ session: sessionId });
    for (const st of sessionStudents) {
      st.officialScore = (st.adjustedScore !== undefined && st.adjustedScore !== null) 
        ? st.adjustedScore 
        : (st.autoGradeScore !== undefined && st.autoGradeScore !== null ? st.autoGradeScore : 0);
      await st.save();
    }

    emitMasterEventAsync('grade.approved', {
      sessionId: String(session._id),
      sessionCode: session.code,
      gradingStatus: 'APPROVED',
      approvedAt: session.approvedAt,
      totalStudents: sessionStudents.length
    });

    return res.json({
      success: true,
      message: 'Đã phê duyệt và khóa bảng điểm chính thức của ca thi!',
      gradingStatus: 'APPROVED',
      approvedAt: session.approvedAt
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 6. Ban Khảo thí Công bố Kết quả & Đáp án cho Sinh viên
exports.publishGrades = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { appealDays, appealDeadlineHours, reviewNotes } = req.body;

    const result = await gradingService.approveAndPublishScores({
      sessionId,
      appealDeadlineHours: appealDeadlineHours || (appealDays ? appealDays * 24 : 48),
      reviewNotes,
      approvedBy: req.user ? req.user._id : null
    });

    emitMasterEventAsync('grade.published', {
      sessionId: String(sessionId),
      gradingStatus: 'PUBLISHED',
      publishedAt: new Date().toISOString(),
      result
    });

    return res.json({ success: true, ...result });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
};

// 7. Giảng viên sửa kết quả câu hỏi hoặc điều chỉnh điểm chính thức cho 1 thí sinh cụ thể
exports.overrideStudentScore = async (req, res) => {
  try {
    const { sessionStudentId, officialScore, questionId, isCorrect } = req.body;

    if (!sessionStudentId || !mongoose.Types.ObjectId.isValid(String(sessionStudentId))) {
      return res.status(400).json({ success: false, message: 'sessionStudentId không hợp lệ!' });
    }

    const examStudent = await ExamStudent.findById(sessionStudentId).populate('session');
    if (!examStudent) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thông tin thí sinh trong ca thi!' });
    }

    if (['APPROVED', 'PUBLISHED'].includes(examStudent.session?.gradingStatus)) {
      return res.status(400).json({
        success: false,
        message: 'Bảng điểm đã được phê duyệt/công bố, không thể chỉnh sửa điểm thí sinh!'
      });
    }

    if (questionId !== undefined && isCorrect !== undefined) {
      const submission = await ExamSubmission.findOne({ examStudent: examStudent._id });
      if (submission && submission.questionResults) {
        const qr = submission.questionResults.find(q => (q.questionId && q.questionId.toString() === questionId.toString()) || q.stt === Number(questionId));
        if (qr) {
          qr.isCorrect = isCorrect;
          qr.scoreEarned = isCorrect ? (qr.maxScore || 0.25) : 0;

          let newTotal = 0;
          let correctCount = 0;
          let wrongCount = 0;
          submission.questionResults.forEach(item => {
            newTotal += Number(item.scoreEarned || 0);
            if (item.isCorrect) correctCount++;
            else wrongCount++;
          });

          newTotal = Math.round(newTotal * 100) / 100;
          submission.autoGradeTotal = newTotal;
          submission.totalCorrect = correctCount;
          submission.totalWrong = wrongCount;
          await submission.save();

          examStudent.adjustedScore = newTotal;
          examStudent.officialScore = newTotal;
          await examStudent.save();

          return res.json({
            success: true,
            message: `Đã sửa câu hỏi sang ${isCorrect ? 'ĐÚNG' : 'SAI'}! Điểm tổng mới: ${newTotal}đ (Đúng ${correctCount} câu)`,
            officialScore: newTotal,
            totalCorrect: correctCount,
            totalWrong: wrongCount
          });
        }
      }
    }

    if (officialScore !== undefined && officialScore !== null) {
      const parsed = Math.max(0, Math.min(10, parseFloat(officialScore)));
      examStudent.adjustedScore = parsed;
      examStudent.officialScore = parsed;
      await examStudent.save();

      return res.json({
        success: true,
        message: `Đã cập nhật điểm chính thức của thí sinh thành công: ${parsed}đ!`,
        officialScore: parsed
      });
    }

    return res.status(400).json({ success: false, message: 'Thiếu dữ liệu điều chỉnh điểm!' });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.applyDiscipline = async (req, res) => {
  try {
    const { examStudentId, disciplinePenalty, reason } = req.body || {};
    if (!examStudentId) {
      return res.status(400).json({ success: false, message: 'Thiếu examStudentId!' });
    }
    const result = await gradingService.applyDiscipline({
      examStudentId,
      disciplinePenalty,
      reason,
      proctorUserId: req.user?.id || req.user?._id || null,
    });
    return res.json({ success: true, data: result, message: result.message });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
};
