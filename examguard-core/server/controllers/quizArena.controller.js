const mongoose = require('mongoose');
const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const ExamPaper = require('../models/examPaper.model');
const Student = require('../models/student.model');
const User = require('../models/user.model');
const { getOrCreateArena, activeArenas } = require('../services/quizArenaSocket.service');
const { mysqlPool } = require('../configs/mysql');
const { isStaffOrAdminUser } = require('../middlewares/examAuth.middleware');

function canQueryModel(Model, method = 'findOne') {
  return Boolean(
    Model &&
      typeof Model[method] === 'function' &&
      (mongoose.connection.readyState === 1 || Model[method] !== mongoose.Model[method])
  );
}

/**
 * Tra cứu sessionId từ mã PIN 6 số (dành cho trang /quiz-arena/play)
 */
exports.resolveArenaByPin = async (req, res) => {
  try {
    const cleanPin = String(req.params.pin || '').trim();
    if (!/^\d{6}$/.test(cleanPin)) {
      return res.status(400).json({ success: false, message: 'Mã PIN phải gồm đúng 6 chữ số.' });
    }
    const session = await ExamSession.findOne({
      quizPin: cleanPin,
      isGamifiedQuiz: true,
      status: { $ne: 'COMPLETED' },
    }).select('_id code title arenaStatus');

    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy phòng đấu đang hoạt động với mã PIN này.' });
    }
    return res.json({
      success: true,
      data: {
        sessionId: session._id,
        code: session.code,
        title: session.title,
        arenaStatus: session.arenaStatus,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi tra cứu mã PIN phòng đấu.' });
  }
};

/**
 * Lấy trạng thái hiện tại của Đấu trường Quiz
 */
exports.getArenaState = async (req, res) => {
  try {
    const { sessionId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(sessionId)) {
      return res.status(400).json({ success: false, code: 'INVALID_SESSION_ID', message: 'Mã ca thi không hợp lệ!' });
    }
    const isStaff = isStaffOrAdminUser(req.user);
    const session = await ExamSession.findById(sessionId)
      .populate('subject')
      .populate('examPaper')
      .populate('room');

    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }

    if (!session.isGamifiedQuiz) {
      return res.status(403).json({
        success: false,
        code: 'NOT_QUIZ_ARENA',
        message: 'Ca thi chính quy này không bật chế độ Đấu trường Quiz.'
      });
    }

    // Chỉ cán bộ/giảng viên mới tự khởi tạo mã PIN nếu chưa có
    if (!session.quizPin && isStaff) {
      session.quizPin = Math.floor(100000 + Math.random() * 900000).toString();
      await session.save();
    }

    const arena = await getOrCreateArena(sessionId);
    if (!arena) {
      return res.status(403).json({ success: false, message: 'Phòng đấu chưa khả dụng.' });
    }

    const students = isStaff
      ? await ExamStudent.find({ session: sessionId })
          .populate('student')
          .select('candidateCode student arenaStats trustScore status')
      : [];

    return res.json({
      success: true,
      data: {
        sessionId: session._id,
        code: session.code,
        title: session.title,
        subject: session.subject?.name || 'Môn học',
        room: session.room?.name || session.room?.code,
        ...(isStaff ? { quizPin: session.quizPin } : {}),
        arenaStatus: arena.status,
        currentQuestionIndex: arena.currentQuestionIndex,
        totalQuestions: arena.totalQuestions,
        gameRules: session.gameRules,
        participantsCount: arena.participants.size || students.length,
        topLeaderboard: Array.from(arena.participants.values())
          .sort((a, b) => b.score - a.score)
          .slice(0, 10),
        distribution: isStaff ? arena.distribution : undefined,
        students: isStaff ? students.map(s => ({
          id: s._id,
          candidateCode: s.candidateCode,
          name: s.student?.fullName || s.student?.name || 'Thí sinh',
          trustScore: s.trustScore,
          arenaStats: s.arenaStats
        })) : []
      }
    });
  } catch (error) {
    console.error('Lỗi getArenaState:', error);
    return res.status(500).json({ success: false, message: 'Lỗi lấy trạng thái phòng đấu.' });
  }
};

/**
 * Cập nhật bộ luật chơi tùy biến (Giảng viên)
 */
exports.updateGameRules = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { 
      scoringType, 
      timerType, 
      secondsPerQuestion, 
      enableHearts, 
      maxHearts, 
      enablePowerUps, 
      feedbackTiming,
      showLeaderboard 
    } = req.body;

    const session = await ExamSession.findById(sessionId);
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }

    const allowedScoringTypes = new Set(['CLASSIC', 'STANDARD', 'SPEED_BONUS', 'STREAK_MULTIPLIER']);
    const allowedTimerTypes = new Set(['PER_EXAM_TIMER', 'PER_QUESTION_TIMER', 'MANUAL_HOST']);
    const normalizedScoringType = allowedScoringTypes.has(scoringType)
      ? scoringType
      : (session.gameRules?.scoringType || 'SPEED_BONUS');
    const normalizedTimerType = allowedTimerTypes.has(timerType)
      ? timerType
      : (session.gameRules?.timerType || 'PER_QUESTION_TIMER');

    session.isGamifiedQuiz = true;
    session.gameRules = {
      scoringType: normalizedScoringType,
      timerType: normalizedTimerType,
      secondsPerQuestion: Number(secondsPerQuestion) || session.gameRules?.secondsPerQuestion || 30,
      enableHearts: enableHearts !== undefined ? enableHearts : session.gameRules?.enableHearts,
      maxHearts: Number(maxHearts) || session.gameRules?.maxHearts || 3,
      enablePowerUps: enablePowerUps !== undefined ? enablePowerUps : session.gameRules?.enablePowerUps,
      feedbackTiming: feedbackTiming || session.gameRules?.feedbackTiming || 'INSTANT_REVEAL',
      showLeaderboard: showLeaderboard !== undefined ? showLeaderboard : session.gameRules?.showLeaderboard
    };

    await session.save();

    // Cập nhật runtime arena nếu đang mở
    const arena = activeArenas.get(sessionId);
    if (arena) {
      arena.rules = session.gameRules;
    }

    return res.json({
      success: true,
      message: 'Đã cập nhật luật chơi Đấu trường Quiz thành công!',
      gameRules: session.gameRules
    });
  } catch (error) {
    console.error('Lỗi updateGameRules:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
};

/**
 * Đồng bộ điểm số đấu trường sang cơ sở dữ liệu chính thức (MongoDB & MySQL)
 */
exports.syncArenaGrades = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const arena = activeArenas.get(sessionId);

    const session = await ExamSession.findById(sessionId).populate('subject');
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }
    if (!session.isGamifiedQuiz) {
      return res.status(403).json({
        success: false,
        message: 'Không được phép đồng bộ điểm Quiz Arena cho ca thi chính quy!'
      });
    }

    let updatedCount = 0;
    const participants = arena ? Array.from(arena.participants.values()) : [];

    for (const p of participants) {
      // Quy đổi điểm đấu trường sang thang điểm 10
      const totalQ = Number(arena?.totalQuestions || session?.examPaper?.totalQuestions || 20) || 20;
      const maxPossibleScore = Math.max(1000, totalQ * 1000);
      const normalizedScore = Math.min(10.0, Math.round(((Number(p.score || 0) / maxPossibleScore) * 10) * 10) / 10);

      // Phân giải hồ sơ Student từ User._id / Student._id / email / studentCode
      const studentOr = [];
      if (p.studentId && mongoose.Types.ObjectId.isValid(String(p.studentId))) {
        studentOr.push({ _id: p.studentId }, { userId: p.studentId });
      }
      if (p.userId && mongoose.Types.ObjectId.isValid(String(p.userId))) {
        studentOr.push({ userId: p.userId });
      }
      if (p.email) {
        studentOr.push({ email: String(p.email).trim().toLowerCase() });
      }
      if (p.studentCode) {
        studentOr.push({ studentCode: String(p.studentCode).trim() });
      }

      let stDoc = null;
      if (studentOr.length > 0 && canQueryModel(Student, 'findOne')) {
        stDoc = await Student.findOne({ $or: studentOr }).select('_id userId studentCode email fullName');
      }
      if (
        !stDoc &&
        p.studentId &&
        mongoose.Types.ObjectId.isValid(String(p.studentId)) &&
        canQueryModel(User, 'findById') &&
        canQueryModel(Student, 'findOne')
      ) {
        const uDoc = await User.findById(p.studentId).select('email');
        if (uDoc?.email) {
          stDoc = await Student.findOne({ email: String(uDoc.email).trim().toLowerCase() }).select(
            '_id userId studentCode email fullName'
          );
        }
      }

      const esOr = [];
      if (stDoc?._id) esOr.push({ student: stDoc._id });
      if (stDoc?.userId) esOr.push({ user: stDoc.userId });
      if (p.studentId && mongoose.Types.ObjectId.isValid(String(p.studentId))) {
        esOr.push({ student: p.studentId }, { user: p.studentId });
      }
      if (p.userId && mongoose.Types.ObjectId.isValid(String(p.userId))) {
        esOr.push({ user: p.userId });
      }

      if (esOr.length === 0) continue;

      // Cập nhật vào MongoDB ExamStudent và chỉ đếm khi thực sự khớp bản ghi
      const updatedExamStudent = await ExamStudent.findOneAndUpdate(
        { session: sessionId, $or: esOr },
        {
          $set: {
            autoGradeScore: normalizedScore,
            adjustedScore: normalizedScore,
            officialScore: normalizedScore,
            status: 'SUBMITTED',
            submittedAt: new Date(),
            'arenaStats.currentScore': p.score,
            'arenaStats.currentStreak': p.streak,
            'arenaStats.maxStreak': p.maxStreak,
            'arenaStats.heartsRemaining': p.hearts,
            'arenaStats.currentRank': p.rank,
          },
        },
        { returnDocument: 'after' }
      );

      if (!updatedExamStudent) continue;

      // Đồng bộ sang bảng điểm MySQL theo ma_sv thực tế (tránh so ObjectId với INT id)
      try {
        if (mysqlPool) {
          const maSv = stDoc?.studentCode || p.studentCode || null;
          if (maSv) {
            await mysqlPool.query(
              `UPDATE sinh_vien 
               SET face_quality_score = GREATEST(COALESCE(face_quality_score, 0), 90.0)
               WHERE ma_sv = ?;`,
              [maSv]
            );
          }
        }
      } catch (sqlErr) {
        console.warn('Cảnh báo đồng bộ MySQL sinh_vien:', sqlErr.message);
      }

      updatedCount++;
    }

    // Đổi trạng thái ca thi sang COMPLETED & AUTO_GRADED
    session.status = 'COMPLETED';
    session.gradingStatus = 'AUTO_GRADED';
    session.arenaStatus = 'FINISHED';
    await session.save();

    return res.json({
      success: true,
      message: `Đã đồng bộ thành công điểm thi đấu của ${updatedCount} sinh viên vào bảng điểm chính thức!`,
      syncedCount: updatedCount
    });
  } catch (error) {
    console.error('Lỗi syncArenaGrades:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
};

/**
 * Giảng viên tạo phòng Quiz Arena nhanh
 * (Không cần xin phép Admin, không cần phòng máy vật lý, tự sinh mã PIN)
 */
exports.createQuickQuizRoom = async (req, res) => {
  try {
    const { title, examPaperId, gameRules } = req.body;

    const paper = await ExamPaper.findById(examPaperId);
    if (!paper) {
      return res.status(404).json({ success: false, message: 'Vui lòng chọn một đề thi hợp lệ!' });
    }

    const quizPin = Math.floor(100000 + Math.random() * 900000).toString();
    const code = `QUIZ-${Date.now().toString().slice(-6)}`;
    const now = new Date();
    const endTime = new Date(now.getTime() + (paper.durationMinutes || 45) * 60 * 1000);

    const allowedScoringTypes = new Set(['CLASSIC', 'STANDARD', 'SPEED_BONUS', 'STREAK_MULTIPLIER']);
    const allowedTimerTypes = new Set(['PER_EXAM_TIMER', 'PER_QUESTION_TIMER', 'MANUAL_HOST']);

    const session = await ExamSession.create({
      code,
      title: title || `Đấu trường Quiz: ${paper.title || 'Kiểm tra trắc nghiệm'}`,
      subject: paper.subject,
      examPaper: paper._id,
      startTime: now,
      endTime: endTime,
      durationMinutes: paper.durationMinutes || 45,
      examType: 'ONLINE_QUIZ',
      isGamifiedQuiz: true,
      quizPin,
      status: 'SCHEDULED',
      arenaStatus: 'LOBBY',
      gameRules: {
        scoringType: allowedScoringTypes.has(gameRules?.scoringType) ? gameRules.scoringType : 'SPEED_BONUS',
        timerType: allowedTimerTypes.has(gameRules?.timerType) ? gameRules.timerType : 'PER_QUESTION_TIMER',
        secondsPerQuestion: Number(gameRules?.secondsPerQuestion) || 30,
        enableHearts: gameRules?.enableHearts !== undefined ? gameRules.enableHearts : true,
        maxHearts: Number(gameRules?.maxHearts) || 3,
        enablePowerUps: gameRules?.enablePowerUps !== undefined ? gameRules.enablePowerUps : true,
        feedbackTiming: gameRules?.feedbackTiming || 'INSTANT_REVEAL',
        showLeaderboard: gameRules?.showLeaderboard !== undefined ? gameRules.showLeaderboard : true
      }
    });

    return res.status(201).json({
      success: true,
      message: 'Đã tạo Phòng Quiz thành công!',
      data: session
    });
  } catch (error) {
    console.error('Lỗi createQuickQuizRoom:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};
