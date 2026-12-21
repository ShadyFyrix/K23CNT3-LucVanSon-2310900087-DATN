/**
 * =========================================================================
 * EXAM SUBMISSION CONTROLLER (Tuân thủ Single Responsibility Principle - SRP)
 * Quản lý không gian làm bài của Thí sinh (Candidate Workspace), Zero-Knowledge
 * đề thi bảo mật, tự động lưu tiến độ, nộp bài & kích hoạt chấm tự động,
 * tra cứu bảng điểm và lịch thi cá nhân.
 * =========================================================================
 */

const mongoose = require('mongoose');
const crypto = require('crypto');
const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const ExamSubmission = require('../models/examSubmission.model');
const ExamPaper = require('../models/examPaper.model');
const ExamViolation = require('../models/examViolation.model');
const Student = require('../models/student.model');
const examService = require('../services/exam.service');
const { isStaffOrAdminUser, verifyCandidateOwnership } = require('../middlewares/examAuth.middleware');
const { evaluateProctorReadiness } = require('../utils/examSessionSchedule.helper');
const { recordSessionEvent } = require('../services/examTimeline.service');
const {
  resolveEffectiveSessionConfig,
  getGlobalProctorSettings,
  mergeSessionWithGlobalConfig,
} = require('../utils/proctorConfig.helper');

function createSeededRng(seedStr) {
  let state = crypto.createHash('sha256').update(String(seedStr)).digest().readUInt32BE(0) || 1;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deterministicPermutation(length, seedStr) {
  const arr = Array.from({ length }, (_, i) => i);
  const rng = createSeededRng(seedStr);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function isBareLetterOptions(options = []) {
  if (!Array.isArray(options) || options.length < 2) return true;
  return options.every((opt) => /^[A-F]$/i.test(String(opt || '').trim()));
}

function computeCandidateEndTime(session, examStudent, startTime) {
  const baseDurationMs = (Number(session.durationMinutes) || 60) * 60 * 1000;
  const baseEnd = session.endTime ? new Date(session.endTime) : new Date(startTime.getTime() + baseDurationMs);
  const extraMs = Math.max(0, Number(examStudent?.extraTimeMinutes) || 0) * 60 * 1000;
  return new Date(baseEnd.getTime() + extraMs);
}

// Lấy đề thi đã bảo mật (Sanitization Pipeline: XÓA ĐÁP ÁN ĐÚNG & LỜI GIẢI THÍCH)
exports.getSanitizedQuestions = async (req, res) => {
  try {
    const { sessionStudentId } = req.params;
    const now = new Date();

    let examStudent = null;
    if (mongoose.Types.ObjectId.isValid(sessionStudentId)) {
      examStudent = await ExamStudent.findById(sessionStudentId)
        .populate('session')
        .populate({ path: 'student', populate: { path: 'class' } });
    } else {
      // Khi không truyền sessionStudentId cụ thể (truy cập /exam/take)
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Chưa xác thực người dùng!' });
      }
      const StudentModel = mongoose.model('Student');
      const criteria = [{ userId: req.user._id }];
      if (req.user.email) criteria.push({ email: req.user.email });
      const st = await StudentModel.findOne({ $or: criteria });
      if (!st) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy hồ sơ thí sinh cho tài khoản hiện tại!' });
      }
      const studentFilter = { student: st._id };

      // Lấy toàn bộ các ca thi của thí sinh
      const candidates = await ExamStudent.find(studentFilter)
        .populate('session')
        .populate({ path: 'student', populate: { path: 'class' } });

      // Ưu tiên 1: Ca thi ĐANG DIỄN RA (chưa nộp bài và now nằm trong thời gian thi)
      const happeningCandidate = candidates.find(c => {
        if (!c.session || c.session.status === 'COMPLETED' || c.session.status === 'CANCELLED') return false;
        if (c.status === 'SUBMITTED' || c.status === 'COMPLETED') return false;
        const sStart = new Date(c.session.startTime);
        const sEnd = computeCandidateEndTime(c.session, c, sStart);
        return now.getTime() <= sEnd.getTime();
      });

      if (happeningCandidate) {
        examStudent = happeningCandidate;
      } else {
        // Ưu tiên 2: Ca thi SẮP DIỄN RA tiếp theo (UPCOMING)
        const upcomingCandidate = candidates
          .filter(c => {
            if (!c.session || c.session.status === 'COMPLETED' || c.session.status === 'CANCELLED') return false;
            if (c.status === 'SUBMITTED' || c.status === 'COMPLETED') return false;
            const sStart = new Date(c.session.startTime);
            return now.getTime() < sStart.getTime();
          })
          .sort((a, b) => new Date(a.session.startTime).getTime() - new Date(b.session.startTime).getTime())[0];

        if (upcomingCandidate) {
          examStudent = upcomingCandidate;
        } else {
          // Fallback: Lấy ca thi cập nhật gần nhất của chính sinh viên đó
          examStudent = await ExamStudent.findOne(studentFilter)
            .sort({ updatedAt: -1, createdAt: -1 })
            .populate('session')
            .populate({ path: 'student', populate: { path: 'class' } });
        }
      }
    }

    if (!examStudent) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thông tin thí sinh ca thi!' });
    }

    if (!verifyCandidateOwnership(req.user, examStudent, { allowStaff: true })) {
      return res.status(403).json({
        success: false,
        message: 'Truy cập bị từ chối: Bạn không có quyền truy cập bài thi của thí sinh khác!'
      });
    }

    const session = await ExamSession.findById(examStudent.session._id)
      .populate('room')
      .populate('subject');
    const examPaper = await ExamPaper.findById(session.examPaper);

    if (!examPaper) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đề thi của ca này!' });
    }

    const startTime = session.startTime ? new Date(session.startTime) : new Date();
    const durationMinutes = (session.durationMinutes || 60) + (examStudent.extraTimeMinutes || 0);
    const endTime = computeCandidateEndTime(session, examStudent, startTime);
    const remainingSeconds = Math.max(0, Math.floor((endTime.getTime() - now.getTime()) / 1000));

    // TÍNH TOÁN DANH SÁCH TẤT CẢ CA THI CỦA THÍ SINH ĐỂ HỖ TRỢ XỬ LÝ 2 MÔN LIÊN TIẾP & SẢNH CHỜ
    const globalCfg = await getGlobalProctorSettings(false);
    const config = mergeSessionWithGlobalConfig(globalCfg, session);
    const studentId = examStudent.student?._id || examStudent.student;
    const allStudentExams = await ExamStudent.find({ student: studentId })
      .populate({ path: 'session', populate: { path: 'room subject' } });

    const todaySessions = allStudentExams.map(item => {
      const s = item.session;
      if (!s) return null;
      const sStart = s.startTime ? new Date(s.startTime) : new Date();
      const sEnd = s.endTime ? new Date(s.endTime) : new Date(sStart.getTime() + (s.durationMinutes || 60) * 60000);
      const isEnded = s.status === 'COMPLETED' || now.getTime() > sEnd.getTime() || item.status === 'SUBMITTED';
      const isUpcoming = now.getTime() < sStart.getTime() && item.status !== 'SUBMITTED';
      const isHappening = !isEnded && !isUpcoming && item.status !== 'SUBMITTED';
      const sCfg = mergeSessionWithGlobalConfig(globalCfg, s);
      const sEarlyMin = Number.isFinite(Number(sCfg.earlyCheckInMinutes)) ? Math.max(0, Number(sCfg.earlyCheckInMinutes)) : 30;
      const openEntryDate = sCfg.enableEarlyEntryLimit !== false && sEarlyMin > 0
        ? new Date(sStart.getTime() - sEarlyMin * 60000)
        : null;
      const isGateOpen = !isEnded && (!openEntryDate || now.getTime() >= openEntryDate.getTime());

      return {
        id: item._id,
        candidateCode: item.candidateCode,
        seatRow: item.seatRow,
        seatCol: item.seatCol,
        seatPin: item.seatPin,
        status: item.status,
        trustScore: item.trustScore,
        earlyCheckInMinutes: sEarlyMin,
        lateLockMinutes: Math.max(1, Number(sCfg.lateLockMinutes || 15)),
        enableEarlyEntryLimit: sCfg.enableEarlyEntryLimit !== false,
        openEntryAt: openEntryDate ? openEntryDate.toISOString() : null,
        isGateOpen,
        session: {
          id: s._id,
          code: s.code,
          title: s.title,
          subjectName: s.subject?.name || s.title,
          roomName: s.room?.name || s.room?.code || 'Chưa xếp phòng',
          startTime: sStart.toISOString(),
          endTime: sEnd.toISOString(),
          durationMinutes: s.durationMinutes || 60,
          status: s.status,
          gradingStatus: s.gradingStatus
        },
        isEnded,
        isUpcoming,
        isHappening,
        countdownSeconds: isUpcoming ? Math.max(0, Math.floor((sStart.getTime() - now.getTime()) / 1000)) : 0
      };
    }).filter(Boolean).sort((a, b) => new Date(a.session.startTime).getTime() - new Date(b.session.startTime).getTime());

    // Tìm môn thi kế tiếp
    const nextSession = todaySessions.find(ts => 
      ts.id.toString() !== examStudent._id.toString() && !ts.isEnded
    ) || null;
    const hasActiveExamNow = todaySessions.some(ts => ts.isHappening);

    // 0. KIỂM TRA CA THI ĐÃ KẾT THÚC / ĐÓNG BUỒNG THI
    const isSessionEnded = session.status === 'COMPLETED' || (now.getTime() > endTime.getTime());
    if (isSessionEnded) {
      if (['IN_EXAM', 'SUSPICIOUS', 'CHECKED_IN'].includes(examStudent.status)) {
        try {
          await examService.submitExam(examStudent._id, null, { bypassWindow: true });
          examStudent.status = 'SUBMITTED';
          examStudent.submittedAt = examStudent.submittedAt || now;
        } catch (_) {
          examStudent.status = 'SUBMITTED';
          examStudent.submittedAt = examStudent.submittedAt || now;
          await examStudent.save();
        }
      } else if (examStudent.status !== 'SUBMITTED' && examStudent.status !== 'COMPLETED' && examStudent.status !== 'SUSPENDED') {
        examStudent.status = 'ABSENT';
        await examStudent.save();
      }

      return res.json({
        success: true,
        data: {
          isSessionEnded: true,
          hasActiveExamNow,
          todaySessions,
          nextSession,
          endedAt: (session.endTime || endTime).toISOString(),
          serverTime: now.toISOString(),
          startTime: startTime.toISOString(),
          endTime: endTime.toISOString(),
          message: 'Ca thi đã kết thúc và đóng buồng làm bài. Toàn bộ bài thi đã được niêm phong để chuyển sang hội đồng rà soát & chấm điểm.',
          examStudent: {
            id: examStudent._id,
            candidateCode: examStudent.candidateCode,
            seatRow: examStudent.seatRow,
            seatCol: examStudent.seatCol,
            seatPin: examStudent.seatPin,
            trustScore: examStudent.trustScore !== undefined ? examStudent.trustScore : 100,
            status: 'SUBMITTED',
            submittedAt: examStudent.submittedAt || now
          },
          student: {
            id: examStudent.student._id,
            name: examStudent.student.fullName || examStudent.student.name || 'Lục Văn Sơn',
            studentCode: examStudent.student.studentCode,
            email: examStudent.student.email,
            className: examStudent.student.class?.name || examStudent.student.class?.code || 'K23CNT3'
          },
          session: {
            id: session._id,
            code: session.code,
            title: session.title,
            subjectName: session.subject?.name || session.title,
            roomCode: session.room?.code || 'P302',
            roomName: session.room?.name || session.room?.code || 'Chưa xếp phòng',
            startTime: startTime.toISOString(),
            endTime: endTime.toISOString(),
            durationMinutes,
            status: 'COMPLETED',
            gradingStatus: session.gradingStatus
          },
          savedAnswers: {},
          questions: [] // ZERO-KNOWLEDGE: Giữ bí mật đề thi tuyệt đối khi ca thi đã kết thúc
        }
      });
    }

    // 0B. KIỂM TRA PHÂN CÔNG ĐỦ 2 GIÁM THỊ KHÁC NHAU (CHẶN MỞ CA & PHÁT ĐỀ KỂ CẢ KHI ĐÃ ĐẾN GIỜ)
    const proctorReadiness = evaluateProctorReadiness(session);
    if (!proctorReadiness.isReady) {
      return res.json({
        success: true,
        data: {
          isWaitingForProctors: true,
          proctorReadinessCode: proctorReadiness.code,
          missingProctorRoles: proctorReadiness.missingRoles,
          hasActiveExamNow,
          todaySessions,
          nextSession,
          serverTime: now.toISOString(),
          startTime: startTime.toISOString(),
          endTime: endTime.toISOString(),
          message: proctorReadiness.message,
          examStudent: {
            id: examStudent._id,
            candidateCode: examStudent.candidateCode,
            seatRow: examStudent.seatRow,
            seatCol: examStudent.seatCol,
            seatPin: examStudent.seatPin,
            trustScore: examStudent.trustScore !== undefined ? examStudent.trustScore : 100,
            status: examStudent.status,
          },
          student: {
            id: examStudent.student._id,
            name: examStudent.student.fullName || examStudent.student.name || 'Thí sinh',
            studentCode: examStudent.student.studentCode,
            email: examStudent.student.email,
            className: examStudent.student.class?.name || examStudent.student.class?.code || '',
          },
          session: {
            id: session._id,
            code: session.code,
            title: session.title,
            subjectName: session.subject?.name || session.title,
            durationMinutes,
            roomCode: session.room?.code || 'ONLINE',
            roomName: session.room?.name || session.room?.code || 'Chưa xếp phòng',
            startTime: startTime.toISOString(),
            endTime: endTime.toISOString(),
            status: session.status,
          },
          savedAnswers: {},
          questions: [], // ZERO-KNOWLEDGE: Không bao giờ phát đề khi thiếu giám thị
        },
      });
    }

    // 1. KIỂM TRA ĐẾM NGƯỢC GIỜ VÀO THI (Chưa đến giờ bắt đầu: now < startTime)
    if (now.getTime() < startTime.getTime()) {
      const countdownSeconds = Math.max(0, Math.floor((startTime.getTime() - now.getTime()) / 1000));
      const enableEarlyEntryLimit = config.enableEarlyEntryLimit !== false;
      const earlyCheckInMinutes = Number.isFinite(Number(config.earlyCheckInMinutes))
        ? Math.max(0, Number(config.earlyCheckInMinutes))
        : 30;
      const lateLimitMinutes = Math.max(1, Number(config.lateLockMinutes || 15));
      const openEntryTime = enableEarlyEntryLimit && earlyCheckInMinutes > 0
        ? new Date(startTime.getTime() - earlyCheckInMinutes * 60000)
        : null;
      const isTooEarlyToEnter = Boolean(openEntryTime && now.getTime() < openEntryTime.getTime());
      const secondsUntilGateOpen = isTooEarlyToEnter
        ? Math.max(0, Math.floor((openEntryTime.getTime() - now.getTime()) / 1000))
        : 0;
      const requireCheckInEnabledPre = config.enableFaceCheckIn !== false;
      const studentHasKycPre = Boolean(
        examStudent.student &&
        (examStudent.student.isFaceKyc || (Array.isArray(examStudent.student.faceEmbedding) && examStudent.student.faceEmbedding.length > 0))
      );
      const requireFaceCheckInPre = Boolean(
        !isTooEarlyToEnter &&
        requireCheckInEnabledPre &&
        examStudent.status === 'ASSIGNED'
      );

      return res.json({
        success: true,
        data: {
          isPreExamWaiting: true,
          isTooEarlyToEnter,
          enableEarlyEntryLimit,
          earlyCheckInMinutes,
          lateLimitMinutes,
          openEntryAt: openEntryTime ? openEntryTime.toISOString() : null,
          secondsUntilGateOpen,
          requireFaceCheckIn: requireFaceCheckInPre,
          isCheckInLocked: Boolean(examStudent.isCheckInLocked),
          checkInAttemptCount: examStudent.checkInAttemptCount || 0,
          maxCheckInAttempts: config.maxCheckInAttempts || 3,
          checkInLockReason: examStudent.checkInLockReason || '',
          studentHasKyc: studentHasKycPre,
          biometricMonitorMode: examStudent.biometricMonitorMode || 'KYC_1_TO_1',
          proctorConfig: config,
          todaySessions,
          nextSession,
          hasActiveExamNow,
          countdownSeconds,
          serverTime: now.toISOString(),
          startTime: startTime.toISOString(),
          endTime: endTime.toISOString(),
          examStudent: {
            id: examStudent._id,
            candidateCode: examStudent.candidateCode,
            seatRow: examStudent.seatRow,
            seatCol: examStudent.seatCol,
            seatPin: examStudent.seatPin,
            trustScore: examStudent.trustScore !== undefined ? examStudent.trustScore : 100,
            status: examStudent.status,
            checkinAt: examStudent.checkinAt || null,
            checkinFaceSimilarity: examStudent.checkinFaceSimilarity ?? null,
            isCheckInLocked: Boolean(examStudent.isCheckInLocked),
            checkInAttemptCount: examStudent.checkInAttemptCount || 0,
            isLateUnlocked: examStudent.isLateUnlocked || false
          },
          student: {
            id: examStudent.student._id,
            name: examStudent.student.fullName || examStudent.student.name || 'Lục Văn Sơn',
            studentCode: examStudent.student.studentCode,
            email: examStudent.student.email,
            className: examStudent.student.class?.name || examStudent.student.class?.code || 'K23CNT3',
            isFaceKyc: studentHasKycPre
          },
          session: {
            id: session._id,
            code: session.code,
            title: session.title,
            subjectName: session.subject?.name || session.title,
            durationMinutes,
            roomCode: session.room?.code || 'P302',
            roomName: session.room?.name || session.room?.code || 'Chưa xếp phòng',
            startTime: startTime.toISOString(),
            endTime: endTime.toISOString(),
            proctorConfig: config
          },
          examPaper: {
            id: examPaper._id,
            code: examPaper.code,
            title: examPaper.title,
            paperType: examPaper.paperType || 'STRUCTURED_QUIZ',
            structureType: examPaper.structureType || 'PURE_MCQ',
            totalQuestions: examPaper.totalQuestions || (examPaper.questions ? examPaper.questions.length : 0),
            submissionMode: examPaper.submissionMode || 'OMR_BUBBLE_SHEET'
          },
          savedAnswers: {},
          questions: [] // ZERO-KNOWLEDGE: Giữ bí mật đề thi tuyệt đối cho đến khi hết countdown
        }
      });
    }

    const enableLateLock15m = config.enableLateLock15m !== false;
    const lateLimitMin = Math.max(1, Number(config.lateLockMinutes || 15));

    // 2. KIỂM TRA CHẶN VÀO THI KHI ĐI MUỘN QUÁ THỜI GIAN CHO PHÉP
    const lateThresholdMs = lateLimitMin * 60 * 1000;
    const isPast15Minutes = now.getTime() > (startTime.getTime() + lateThresholdMs);
    const hasStartedBefore =
      examStudent.status === 'CHECKED_IN' ||
      examStudent.status === 'IN_EXAM' ||
      examStudent.status === 'SUSPICIOUS' ||
      examStudent.status === 'SUBMITTED';

    if (enableLateLock15m && isPast15Minutes && !hasStartedBefore && !examStudent.isLateUnlocked) {
      const lateMinutes = Math.floor((now.getTime() - startTime.getTime()) / 60000);
      return res.json({
        success: true,
        data: {
          isLateBlocked: true,
          lateMinutes,
          lateLimitMinutes: lateLimitMin,
          serverTime: now.toISOString(),
          startTime: startTime.toISOString(),
          message: `BÀN THI ĐÃ BỊ KHÓA! Thí sinh đã đến muộn ${lateMinutes} phút (vượt quá ${lateLimitMin} phút cho phép theo Quy chế coi thi). Vui lòng báo cáo Cán bộ coi thi tại phòng để được mở bàn đặc cách.`,
          examStudent: {
            id: examStudent._id,
            candidateCode: examStudent.candidateCode,
            seatRow: examStudent.seatRow,
            seatCol: examStudent.seatCol,
            trustScore: examStudent.trustScore !== undefined ? examStudent.trustScore : 100,
            status: examStudent.status,
            isLateUnlocked: false
          },
          student: {
            id: examStudent.student._id,
            name: examStudent.student.fullName || examStudent.student.name || 'Lục Văn Sơn',
            studentCode: examStudent.student.studentCode,
            email: examStudent.student.email,
            className: examStudent.student.class?.name || examStudent.student.class?.code || 'K23CNT3'
          },
          session: {
            id: session._id,
            code: session.code,
            title: session.title,
            subjectName: session.subject?.name || session.title,
            roomCode: session.room?.code || 'P302',
            roomName: session.room?.name || session.room?.code || 'Chưa xếp phòng',
            startTime: startTime.toISOString()
          },
          questions: []
        }
      });
    }

    // 2B. KIỂM TRA ĐỔI THIẾT BỊ / TRÌNH DUYỆT (Device Session Re-Check-In) & CỔNG CHECK-IN ZERO-KNOWLEDGE
    const incomingDeviceId = req.headers['x-device-session-id'] || req.query?.deviceSessionId || '';
    const requireCheckInEnabled = config.enableFaceCheckIn !== false;
    const studentHasKyc = Boolean(
      examStudent.student &&
      (examStudent.student.isFaceKyc || (Array.isArray(examStudent.student.faceEmbedding) && examStudent.student.faceEmbedding.length > 0))
    );

    if (
      requireCheckInEnabled &&
      examStudent.deviceSessionId &&
      incomingDeviceId &&
      incomingDeviceId !== examStudent.deviceSessionId &&
      ['CHECKED_IN', 'IN_EXAM', 'SUSPICIOUS'].includes(examStudent.status)
    ) {
      try {
        await ExamViolation.create({
          session: session._id,
          examStudent: examStudent._id,
          student: studentId,
          type: 'DEVICE_CHANGED',
          severity: 'MEDIUM',
          penalty: 0,
          source: 'ANTI_CHEAT_BROWSER',
          metadata: {
            previousDeviceId: examStudent.deviceSessionId,
            newDeviceId: incomingDeviceId,
          },
        });
      } catch (_) {}

      examStudent.status = 'ASSIGNED';
      examStudent.deviceSessionId = '';
      await examStudent.save();

      return res.json({
        success: true,
        data: {
          requireFaceCheckIn: true,
          deviceChanged: true,
          isCheckInLocked: Boolean(examStudent.isCheckInLocked),
          checkInAttemptCount: examStudent.checkInAttemptCount || 0,
          maxCheckInAttempts: config.maxCheckInAttempts || 3,
          checkInLockReason: examStudent.checkInLockReason || '',
          studentHasKyc,
          biometricMonitorMode: examStudent.biometricMonitorMode || 'KYC_1_TO_1',
          proctorConfig: config,
          todaySessions,
          nextSession,
          hasActiveExamNow,
          message: 'Phát hiện đổi thiết bị/trình duyệt giữa giờ thi! Yêu cầu xác thực khuôn mặt 1:1 lại trước khi tiếp tục.',
          examStudent: {
            id: examStudent._id,
            candidateCode: examStudent.candidateCode,
            seatRow: examStudent.seatRow,
            seatCol: examStudent.seatCol,
            seatPin: examStudent.seatPin,
            trustScore: examStudent.trustScore !== undefined ? examStudent.trustScore : 100,
            status: examStudent.status,
            isCheckInLocked: Boolean(examStudent.isCheckInLocked),
            checkInAttemptCount: examStudent.checkInAttemptCount || 0,
          },
          student: {
            id: examStudent.student._id,
            name: examStudent.student.fullName || examStudent.student.name || 'Thí sinh',
            studentCode: examStudent.student.studentCode,
            email: examStudent.student.email,
            className: examStudent.student.class?.name || examStudent.student.class?.code || 'K23CNT3',
            isFaceKyc: studentHasKyc,
          },
          session: {
            id: session._id,
            code: session.code,
            title: session.title,
            examType: session.examType,
            proctorConfig: config,
            subjectName: session.subject?.name || session.title,
            durationMinutes,
            roomCode: session.room?.code || 'ONLINE',
            roomName: session.room?.name || 'Phòng thi trực tuyến',
            startTime: startTime.toISOString(),
            endTime: endTime.toISOString()
          },
          examPaper: {
            id: examPaper._id,
            code: examPaper.code,
            title: examPaper.title,
            paperType: examPaper.paperType || 'STRUCTURED_QUIZ',
            structureType: examPaper.structureType || 'PURE_MCQ',
            totalQuestions: examPaper.totalQuestions || (examPaper.questions ? examPaper.questions.length : 0),
            submissionMode: examPaper.submissionMode || 'OMR_BUBBLE_SHEET'
          },
          savedAnswers: {},
          questions: []
        }
      });
    }

    if (requireCheckInEnabled && examStudent.status === 'ASSIGNED') {
      return res.json({
        success: true,
        data: {
          requireFaceCheckIn: true,
          isCheckInLocked: Boolean(examStudent.isCheckInLocked),
          checkInAttemptCount: examStudent.checkInAttemptCount || 0,
          maxCheckInAttempts: config.maxCheckInAttempts || 3,
          checkInLockReason: examStudent.checkInLockReason || '',
          studentHasKyc,
          biometricMonitorMode: examStudent.biometricMonitorMode || 'KYC_1_TO_1',
          proctorConfig: config,
          todaySessions,
          nextSession,
          hasActiveExamNow,
          message: examStudent.isCheckInLocked
            ? 'Cổng Check-in đang bị khóa do vượt quá số lần xác thực sai. Vui lòng liên hệ Giám thị để duyệt Force Check-in.'
            : (studentHasKyc
                ? 'Vui lòng hoàn tất xác thực khuôn mặt 1:1 tại cổng Check-in để mở đề thi.'
                : 'Tài khoản chưa hoàn thành KYC 5 góc. Vui lòng hoàn tất KYC hoặc nhờ Giám thị Force Check-in đặc cách.'),
          examStudent: {
            id: examStudent._id,
            candidateCode: examStudent.candidateCode,
            seatRow: examStudent.seatRow,
            seatCol: examStudent.seatCol,
            seatPin: examStudent.seatPin,
            trustScore: examStudent.trustScore !== undefined ? examStudent.trustScore : 100,
            status: examStudent.status,
            isCheckInLocked: Boolean(examStudent.isCheckInLocked),
            checkInAttemptCount: examStudent.checkInAttemptCount || 0,
          },
          student: {
            id: examStudent.student._id,
            name: examStudent.student.fullName || examStudent.student.name || 'Thí sinh',
            studentCode: examStudent.student.studentCode,
            email: examStudent.student.email,
            className: examStudent.student.class?.name || examStudent.student.class?.code || 'K23CNT3',
            isFaceKyc: studentHasKyc,
          },
          session: {
            id: session._id,
            code: session.code,
            title: session.title,
            examType: session.examType,
            proctorConfig: config,
            subjectName: session.subject?.name || session.title,
            durationMinutes,
            roomCode: session.room?.code || 'ONLINE',
            roomName: session.room?.name || 'Phòng thi trực tuyến',
            startTime: startTime.toISOString(),
            endTime: endTime.toISOString()
          },
          examPaper: {
            id: examPaper._id,
            code: examPaper.code,
            title: examPaper.title,
            paperType: examPaper.paperType || 'STRUCTURED_QUIZ',
            structureType: examPaper.structureType || 'PURE_MCQ',
            totalQuestions: examPaper.totalQuestions || (examPaper.questions ? examPaper.questions.length : 0),
            submissionMode: examPaper.submissionMode || 'OMR_BUBBLE_SHEET'
          },
          savedAnswers: {},
          questions: [] // ZERO-KNOWLEDGE: Tuyệt đối không trả đề thi khi chưa qua cổng Check-in 1:1
        }
      });
    }

    // Pipeline bảo mật: Xóa tuyệt đối đáp án đúng & lời giải thích (hỗ trợ đủ 8 dạng câu hỏi)
    const allowShuffle = examPaper.paperType !== 'FILE_ATTACHED';
    let shuffleDirty = false;
    if (!examStudent.shuffleMapping) {
      examStudent.shuffleMapping = new Map();
    }

    let questionsPayload = examPaper.questions.map((q, idx) => {
      let safeGeometry = null;
      if (q.geometryData) {
        const gObj = typeof q.geometryData.toObject === 'function' ? q.geometryData.toObject() : { ...q.geometryData };
        const { expectedAnswer, proofGuidelines, ...restGeom } = gObj;
        safeGeometry = restGeom;
      }

      let safeOptions = Array.isArray(q.options) ? [...q.options] : [];
      if (allowShuffle && examPaper.shuffleOptions && safeOptions.length >= 2 && !isBareLetterOptions(safeOptions)) {
        const qKey = String(q._id);
        let perm = typeof examStudent.shuffleMapping.get === 'function'
          ? examStudent.shuffleMapping.get(qKey)
          : examStudent.shuffleMapping[qKey];
        if (!Array.isArray(perm) || perm.length !== safeOptions.length) {
          perm = deterministicPermutation(safeOptions.length, `${examStudent._id}:${session._id}:opt:${qKey}`);
          if (typeof examStudent.shuffleMapping.set === 'function') {
            examStudent.shuffleMapping.set(qKey, perm);
          } else {
            examStudent.shuffleMapping[qKey] = perm;
          }
          shuffleDirty = true;
        }
        safeOptions = perm.map((origIdx) => safeOptions[origIdx]);
      }

      return {
        stt: q.stt || (idx + 1),
        _id: q._id,
        type: q.type,
        content: q.content,
        image: q.image,
        imageCaption: q.imageCaption || '',
        score: q.score,
        options: safeOptions,
        selectionMode: q.selectionMode || 'SINGLE',
        minWords: q.minWords,
        submissionMethod: q.submissionMethod || 'TEXT_EDITOR',
        allowAttachment: Boolean(q.allowAttachment),
        blankTemplate: q.blankTemplate || '',
        audioUrl: q.audioUrl || null,
        audioName: q.audioName || null,
        playLimit: q.playLimit || 2,
        geometryData: safeGeometry,
        buggyCode: q.buggyCode || '',
        codeLanguage: q.codeLanguage || 'cpp',
        starterCode: q.starterCode || '',
        languages: q.languages,
        templateCode: q.templateCode,
        testCases: (q.testCases || []).filter(tc => !tc.isHidden).map(tc => ({
          input: tc.input,
          expectedOutput: tc.expectedOutput
        }))
      };
    });

    if (allowShuffle && examPaper.shuffleQuestions && questionsPayload.length > 1) {
      const qPerm = deterministicPermutation(questionsPayload.length, `${examStudent._id}:${session._id}:qorder`);
      questionsPayload = qPerm.map((origIdx, displayIdx) => ({
        ...questionsPayload[origIdx],
        displayOrder: displayIdx + 1
      }));
    }

    const hideOriginalFile = Boolean(examPaper.hideOriginalFileFromCandidate || examPaper.containsEmbeddedAnswers);

    // Cập nhật trạng thái bắt đầu làm nếu đã CHECKED_IN (hoặc ASSIGNED khi ca thi tắt Face Check-in)
    let studentDocDirty = shuffleDirty;
    let isFirstPaperDelivery = false;
    if (examStudent.status === 'CHECKED_IN' || (!requireCheckInEnabled && examStudent.status === 'ASSIGNED')) {
      examStudent.status = 'IN_EXAM';
      if (!examStudent.startedAt) {
        examStudent.startedAt = new Date();
        isFirstPaperDelivery = true;
      }
      if (incomingDeviceId && !examStudent.deviceSessionId) {
        examStudent.deviceSessionId = String(incomingDeviceId);
      }
      studentDocDirty = true;
    }
    if (studentDocDirty) {
      await examStudent.save();
    }
    if (isFirstPaperDelivery) {
      try {
        await recordSessionEvent({
          sessionId: session._id,
          sessionCode: session.code,
          eventType: 'PAPER_DELIVERED',
          category: 'DELIVERY',
          severity: 'INFO',
          occurredAt: examStudent.startedAt || new Date(),
          examStudentId: examStudent._id,
          studentId: examStudent.student?._id || examStudent.student,
          candidateCode: examStudent.candidateCode,
          studentCode: examStudent.student?.studentCode || '',
          studentName: examStudent.student?.fullName || examStudent.student?.name || '',
          actorName: examStudent.student?.fullName || examStudent.student?.name || 'Thí sinh',
          summary: `Phát đề thi cho thí sinh ${examStudent.student?.studentCode || examStudent.candidateCode}`,
          source: 'EXAM_DELIVERY',
          idempotencyKey: `paper_delivered:${String(examStudent._id)}`,
        });
      } catch (_) {}
    }

    // Lấy bài làm dở đã lưu trước đó nếu có
    const existingSubmission = await ExamSubmission.findOne({ examStudent: examStudent._id });

    return res.json({
      success: true,
      data: {
        todaySessions,
        nextSession,
        hasActiveExamNow,
        serverTime: now.toISOString(),
        remainingSeconds,
        proctorConfig: config,
        biometricMonitorMode: examStudent.biometricMonitorMode || 'KYC_1_TO_1',
        forceCheckIn: examStudent.forceCheckIn || null,
        examStudent: {
          id: examStudent._id,
          candidateCode: examStudent.candidateCode,
          seatRow: examStudent.seatRow,
          seatCol: examStudent.seatCol,
          seatPin: examStudent.seatPin,
          status: examStudent.status,
          trustScore: examStudent.trustScore !== undefined ? examStudent.trustScore : 100,
          startedAt: examStudent.startedAt,
          extraTimeMinutes: examStudent.extraTimeMinutes,
          isLateUnlocked: examStudent.isLateUnlocked || false,
          biometricMonitorMode: examStudent.biometricMonitorMode || 'KYC_1_TO_1',
          forceCheckIn: examStudent.forceCheckIn || null,
        },
        student: {
          id: examStudent.student._id,
          name: examStudent.student.fullName || examStudent.student.name || 'Thí sinh',
          studentCode: examStudent.student.studentCode,
          email: examStudent.student.email,
          className: examStudent.student.class?.name || examStudent.student.class?.code || 'K23CNT3',
          isFaceKyc: studentHasKyc,
        },
        session: {
          id: session._id,
          code: session.code,
          title: session.title,
          examType: session.examType,
          proctorConfig: config,
          subjectName: session.subject?.name || session.title,
          durationMinutes: session.durationMinutes + examStudent.extraTimeMinutes,
          roomCode: session.room?.code || 'P302',
          roomName: session.room?.name || session.room?.code || 'Chưa xếp phòng',
          startTime: startTime.toISOString(),
          endTime: endTime.toISOString()
        },
        examPaper: {
          id: examPaper._id,
          code: examPaper.code,
          title: examPaper.title,
          paperType: examPaper.paperType || 'STRUCTURED_QUIZ',
          structureType: examPaper.structureType || 'PURE_MCQ',
          mcqCount: examPaper.mcqCount || 0,
          essayCount: examPaper.essayCount || 0,
          fileUrl: hideOriginalFile ? null : (examPaper.fileUrl || null),
          fileName: hideOriginalFile ? null : (examPaper.fileName || null),
          fileSize: hideOriginalFile ? 0 : (examPaper.fileSize || 0),
          isOriginalFileHidden: hideOriginalFile,
          totalQuestions: examPaper.totalQuestions || (examPaper.questions ? examPaper.questions.length : 0),
          submissionMode: examPaper.submissionMode || 'OMR_BUBBLE_SHEET'
        },
        savedAnswers: existingSubmission ? Object.fromEntries(existingSubmission.answers || []) : {},
        audioPlayCounts: existingSubmission?.audioPlayCounts ? Object.fromEntries(existingSubmission.audioPlayCounts) : {},
        questions: questionsPayload
      }
    });
  } catch (error) {
    console.error('Lỗi getSanitizedQuestions:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Thí sinh auto-save tiến độ bài làm
exports.saveProgress = async (req, res) => {
  try {
    const { sessionStudentId, answers } = req.body;
    if (!sessionStudentId || !mongoose.Types.ObjectId.isValid(String(sessionStudentId))) {
      return res.status(400).json({ success: false, message: 'sessionStudentId không hợp lệ!' });
    }

    const examStudent = await ExamStudent.findById(sessionStudentId)
      .populate('session')
      .populate('student');
    if (!examStudent) {
      return res.status(404).json({ success: false, message: 'Thí sinh không hợp lệ!' });
    }

    if (!verifyCandidateOwnership(req.user, examStudent, { allowStaff: false })) {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền lưu bài của thí sinh khác!' });
    }

    if (!['IN_EXAM', 'SUSPICIOUS'].includes(examStudent.status)) {
      return res.status(403).json({ success: false, message: 'Bài thi chưa mở, đã nộp hoặc bị khóa!' });
    }

    const session = examStudent.session;
    if (session) {
      const startTime = session.startTime ? new Date(session.startTime) : new Date();
      const candidateEnd = computeCandidateEndTime(session, examStudent, startTime);
      if (Date.now() > candidateEnd.getTime() + 60_000) {
        return res.status(403).json({ success: false, message: 'Đã hết giờ làm bài, không thể lưu thêm!' });
      }
    }

    let submission = await ExamSubmission.findOne({ examStudent: sessionStudentId });
    if (!submission) {
      submission = new ExamSubmission({
        examStudent: sessionStudentId,
        session: examStudent.session?._id || examStudent.session,
        student: examStudent.student?._id || examStudent.student,
        answers: answers || {}
      });
    } else {
      submission.answers = answers || {};
    }

    await submission.save();

    return res.json({ success: true, message: 'Đã tự động lưu bài làm', savedAt: new Date() });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Ghi nhận lượt phát audio nghe hiểu trên server (chống F5 reset playLimit)
exports.logAudioPlay = async (req, res) => {
  try {
    const { sessionStudentId, questionId } = req.body || {};
    if (!sessionStudentId || !mongoose.Types.ObjectId.isValid(String(sessionStudentId)) || !questionId) {
      return res.status(400).json({ success: false, message: 'Thiếu sessionStudentId hoặc questionId!' });
    }

    const examStudent = await ExamStudent.findById(sessionStudentId)
      .populate('session')
      .populate('student');
    if (!examStudent) {
      return res.status(404).json({ success: false, message: 'Thí sinh không hợp lệ!' });
    }
    if (!verifyCandidateOwnership(req.user, examStudent, { allowStaff: false })) {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền truy cập bài thi của thí sinh khác!' });
    }
    if (!['IN_EXAM', 'SUSPICIOUS'].includes(examStudent.status)) {
      return res.status(403).json({ success: false, message: 'Bài thi không ở trạng thái đang làm!' });
    }

    const session = examStudent.session;
    const examPaper = session ? await ExamPaper.findById(session.examPaper) : null;
    const qDoc = (examPaper?.questions || []).find((q) => String(q._id) === String(questionId));
    const playLimit = Math.max(1, Number(qDoc?.playLimit) || 2);

    let submission = await ExamSubmission.findOne({ examStudent: examStudent._id });
    if (!submission) {
      submission = new ExamSubmission({
        examStudent: examStudent._id,
        session: session?._id || examStudent.session,
        student: examStudent.student?._id || examStudent.student,
        answers: {},
        audioPlayCounts: new Map()
      });
    }

    const qKey = String(questionId);
    const currentCount = Number(
      submission.audioPlayCounts instanceof Map
        ? submission.audioPlayCounts.get(qKey)
        : submission.audioPlayCounts?.[qKey]
    ) || 0;

    if (currentCount >= playLimit) {
      return res.status(400).json({
        success: false,
        code: 'AUDIO_PLAY_LIMIT_REACHED',
        playCount: currentCount,
        playLimit,
        message: `Bạn đã dùng hết ${playLimit} lượt nghe cho câu hỏi này!`
      });
    }

    const nextCount = currentCount + 1;
    if (!submission.audioPlayCounts) submission.audioPlayCounts = new Map();
    if (typeof submission.audioPlayCounts.set === 'function') {
      submission.audioPlayCounts.set(qKey, nextCount);
    } else {
      submission.audioPlayCounts[qKey] = nextCount;
    }
    await submission.save();

    return res.json({ success: true, playCount: nextCount, playLimit });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

const { emitMasterEventAsync } = require('../services/masterWebhook.service');

// Nộp bài thi & Kích hoạt Chấm Tự Động Trắc Nghiệm Tức Thì (Ủy quyền cho ExamService - SRP & Strategy Pattern)
exports.submitExam = async (req, res) => {
  try {
    const { sessionStudentId, answers } = req.body;
    if (!sessionStudentId || !mongoose.Types.ObjectId.isValid(String(sessionStudentId))) {
      return res.status(400).json({ success: false, message: 'sessionStudentId không hợp lệ!' });
    }

    const examStudent = await ExamStudent.findById(sessionStudentId).populate('student');
    if (!examStudent) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thí sinh!' });
    }

    if (!verifyCandidateOwnership(req.user, examStudent, { allowStaff: false })) {
      return res.status(403).json({
        success: false,
        message: 'Truy cập bị từ chối: Bạn không có quyền nộp bài cho thí sinh khác!'
      });
    }

    const result = await examService.submitExam(sessionStudentId, answers);
    try {
      await recordSessionEvent({
        sessionId: examStudent.session?._id || examStudent.session,
        eventType: 'EXAM_SUBMITTED',
        category: 'SUBMISSION',
        severity: 'INFO',
        occurredAt: new Date(),
        examStudentId: examStudent._id,
        studentId: examStudent.student?._id || examStudent.student,
        candidateCode: examStudent.candidateCode,
        studentCode: examStudent.student?.studentCode || '',
        studentName: examStudent.student?.fullName || examStudent.student?.name || '',
        actorName: examStudent.student?.fullName || examStudent.student?.name || 'Thí sinh',
        summary: `Thí sinh ${examStudent.student?.studentCode || examStudent.candidateCode} đã nộp bài`,
        source: 'CANDIDATE_SUBMIT',
        idempotencyKey: `exam_submitted:${String(examStudent._id)}`,
      });
    } catch (_) {}
    emitMasterEventAsync('exam.submitted', {
      sessionStudentId: String(sessionStudentId || ''),
      submittedAt: new Date().toISOString(),
      status: result?.status || 'SUBMITTED'
    });
    return res.json(result);
  } catch (error) {
    console.error('Lỗi submitExam:', error);
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
};

// Sinh viên xem kết quả và đối chiếu đáp án sau khi được Công bố
exports.getStudentExamResult = async (req, res) => {
  try {
    const { sessionStudentId } = req.params;
    const currentUser = req.user;
    if (!currentUser) {
      return res.status(401).json({ success: false, message: 'Chưa xác thực người dùng!' });
    }

    let examStudent = null;
    if (!sessionStudentId || sessionStudentId === 'fallback_student' || !mongoose.Types.ObjectId.isValid(sessionStudentId)) {
      const criteria = [{ userId: currentUser._id }];
      if (currentUser.email) criteria.push({ email: currentUser.email });
      const studentDoc = await Student.findOne({ $or: criteria });

      if (studentDoc) {
        examStudent = await ExamStudent.findOne({
          student: studentDoc._id,
          status: { $in: ['SUBMITTED', 'COMPLETED', 'GRADED', 'ASSIGNED', 'IN_EXAM', 'SUSPICIOUS', 'SUSPENDED'] }
        })
          .sort({ updatedAt: -1 })
          .populate('session')
          .populate('student');
      }

      if (!examStudent) {
        examStudent = await ExamStudent.findOne({
          user: currentUser._id,
          status: { $in: ['SUBMITTED', 'COMPLETED', 'GRADED', 'ASSIGNED', 'IN_EXAM', 'SUSPICIOUS', 'SUSPENDED'] }
        })
          .sort({ updatedAt: -1 })
          .populate('session')
          .populate('student');
      }
    } else {
      examStudent = await ExamStudent.findById(sessionStudentId)
        .populate('session')
        .populate('student');
    }

    if (!examStudent) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thông tin bài thi của thí sinh!' });
    }

    if (!verifyCandidateOwnership(currentUser, examStudent, { allowStaff: true })) {
      return res.status(403).json({
        success: false,
        message: 'Truy cập bị từ chối: Bạn không có quyền xem kết quả thi của thí sinh khác!'
      });
    }

    const sessionId = examStudent.session?._id || examStudent.session;
    const session = sessionId ? await ExamSession.findById(sessionId)
      .populate('subject', 'name courseCode')
      .populate('examPaper') : null;

    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi tương ứng!' });
    }

    // Kiểm tra quyền công bố hoặc quyền Giảng viên/Admin xem trước (tuyệt đối không tin query param từ sinh viên)
    const isPublished = session.gradingStatus === 'PUBLISHED';
    const isStaff = isStaffOrAdminUser(currentUser);
    const asLecturer = isStaff && req.query.asLecturer !== 'false';
    const submission = await ExamSubmission.findOne({ examStudent: examStudent._id });

    const studentDisplayName = examStudent.student?.fullName || examStudent.student?.name || 'Thí sinh';
    const subjectName = session.subject?.name || 'Kỹ thuật lập trình';

    // Nếu là sinh viên thông thường và ca thi chưa công bố -> Chặn xem chi tiết
    if (!isPublished && !asLecturer) {
      return res.json({
        success: true,
        isPublished: false,
        asLecturer: false,
        message: 'Điểm số của ca thi đang trong giai đoạn rà soát và đối soát bảo mật. Vui lòng quay lại sau khi Ban Khảo thí công bố!',
        session: {
          code: session.code,
          title: session.title,
          subjectName: subjectName
        },
        student: {
          name: studentDisplayName,
          candidateCode: examStudent.candidateCode,
          trustScore: examStudent.trustScore,
          submittedAt: examStudent.submittedAt
        }
      });
    }

    // ĐÃ CÔNG BỐ HOẶC GIẢNG VIÊN XEM TRƯỚC: Trả về kết quả đầy đủ kèm từng câu và lời giải thích!
    const examPaper = session.examPaper;
    let questionsWithFeedback = [];

    if (submission && submission.questionResults && submission.questionResults.length > 0) {
      questionsWithFeedback = submission.questionResults.map(qr => {
        const originalQ = (examPaper?.questions || []).find(q => q._id && q._id.toString() === (qr.questionId ? qr.questionId.toString() : ''));
        return {
          stt: qr.stt,
          questionId: qr.questionId || (originalQ?._id ? originalQ._id.toString() : ''),
          type: qr.type,
          content: originalQ ? originalQ.content : '',
          options: originalQ ? originalQ.options : [],
          studentAnswer: qr.studentAnswer,
          correctAnswer: qr.correctAnswer,
          isCorrect: qr.isCorrect,
          scoreEarned: qr.scoreEarned,
          maxScore: qr.maxScore,
          explanation: qr.explanation || (originalQ ? originalQ.explanation : '')
        };
      });
    } else if (examPaper && examPaper.questions && examPaper.questions.length > 0) {
      // Fallback: Tự động đối chiếu từ câu hỏi đề thi và mảng answers của thí sinh
      const subAnswers = submission?.answers || {};
      questionsWithFeedback = examPaper.questions.map((q, idx) => {
        const qId = q._id.toString();
        const studentChoice = subAnswers[qId] ?? subAnswers[idx.toString()] ?? subAnswers[(q.stt || idx + 1).toString()];
        let isCorrect = false;
        let scoreEarned = 0;
        if (q.type === 'MULTIPLE_CHOICE') {
          if (Array.isArray(q.correctAnswer)) {
            isCorrect = q.correctAnswer.includes(Number(studentChoice));
          } else {
            isCorrect = studentChoice !== undefined && studentChoice !== null && Number(studentChoice) === Number(q.correctAnswer);
          }
          scoreEarned = isCorrect ? (q.score || 0.25) : 0;
        }

        return {
          stt: q.stt || idx + 1,
          questionId: qId,
          type: q.type,
          content: q.content,
          options: q.options || [],
          studentAnswer: studentChoice,
          correctAnswer: q.correctAnswer,
          isCorrect,
          scoreEarned,
          maxScore: q.score || 0.25,
          explanation: q.explanation || ''
        };
      });
    }

    // Lấy danh sách bảng điểm toàn ca thi (chỉ hiển thị cho cán bộ/giảng viên để bảo vệ quyền riêng tư sinh viên)
    let classGradebook = [];
    if (isStaff) {
      try {
        const allSessionStudents = await ExamStudent.find({ session: session._id })
          .populate('student', 'fullName name studentCode')
          .sort({ officialScore: -1, autoGradeScore: -1, candidateCode: 1 });

        classGradebook = allSessionStudents.map((st, idx) => {
          const rawScore = st.officialScore !== null && st.officialScore !== undefined
            ? st.officialScore
            : (st.adjustedScore !== null && st.adjustedScore !== undefined ? st.adjustedScore : (st.autoGradeScore || 0));
          return {
            rank: idx + 1,
            id: st._id,
            candidateCode: st.candidateCode || `SBD-${String(idx + 1).padStart(3, '0')}`,
            studentCode: st.student?.studentCode || 'N/A',
            studentName: st.student?.fullName || st.student?.name || 'Thí sinh',
            score: Number(rawScore),
            trustScore: st.trustScore || 100,
            status: st.status === 'SUBMITTED' ? 'Đã nộp bài' : st.status === 'GRADED' ? 'Đã chấm' : (st.status || 'Đã nộp bài'),
            submittedAt: st.submittedAt
          };
        });
      } catch (cErr) {
        console.warn('Lỗi trích xuất bảng điểm ca thi cho sinh viên:', cErr.message);
      }
    }

    return res.json({
      success: true,
      isPublished: true,
      data: {
        session: {
          code: session.code,
          title: session.title,
          subjectName: subjectName,
          appealDeadline: session.appealDeadline
        },
        student: {
          name: studentDisplayName,
          candidateCode: examStudent.candidateCode,
          studentCode: examStudent.student?.studentCode || 'N/A',
          trustScore: examStudent.trustScore,
          submittedAt: examStudent.submittedAt
        },
        scores: {
          officialScore: examStudent.officialScore !== null ? examStudent.officialScore : examStudent.adjustedScore,
          autoGradeScore: examStudent.autoGradeScore,
          trustScore: examStudent.trustScore,
          totalCorrect: submission ? submission.totalCorrect : 0,
          totalWrong: submission ? submission.totalWrong : 0,
          totalQuestions: examPaper?.questions?.length || 0
        },
        questions: questionsWithFeedback,
        classGradebook
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Lấy toàn bộ lịch thi & tiến độ các môn thi của thí sinh (Hỗ trợ Sảnh thi & 2 môn liên tiếp)
exports.getStudentExamSchedule = async (req, res) => {
  try {
    const now = new Date();
    const currentUser = req.user;
    if (!currentUser) {
      return res.status(401).json({ success: false, message: 'Chưa xác thực người dùng!' });
    }

    const isStaff = isStaffOrAdminUser(currentUser);
    let studentId = isStaff ? req.query.studentId : null;
    let studentProfile = null;
    const queryEmail = isStaff ? req.query.email : null;
    const queryCode = isStaff ? req.query.studentCode : null;

    if (!studentId) {
      const StudentModel = mongoose.model('Student');
      const searchCriteria = [];
      if (isStaff) {
        if (queryEmail && queryEmail !== 'undefined') searchCriteria.push({ email: String(queryEmail) });
        if (queryCode && queryCode !== 'undefined') searchCriteria.push({ studentCode: String(queryCode) });
      }
      if (searchCriteria.length === 0) {
        if (currentUser._id) searchCriteria.push({ userId: currentUser._id });
        if (currentUser.email) searchCriteria.push({ email: currentUser.email });
      }

      if (searchCriteria.length > 0) {
        const st = await StudentModel.findOne({ $or: searchCriteria });
        if (st) {
          studentId = st._id;
          studentProfile = { name: st.fullName || st.name, studentCode: st.studentCode };
        }
      }
    }

    // NGUYÊN TẮC BẢO MẬT & TOÀN VẸN DỮ LIỆU:
    // Tuyệt đối KHÔNG query {} trả về toàn bộ 112 thí sinh của trường!
    if (!studentId || !mongoose.Types.ObjectId.isValid(studentId)) {
      return res.json({
        success: true,
        sessions: [],
        activeSession: null,
        nextUpcomingSession: null
      });
    }

    const globalCfg = await getGlobalProctorSettings(false);
    const candidateExams = await ExamStudent.find({ student: studentId })
      .populate({ path: 'session', populate: { path: 'room subject examPaper' } })
      .populate('student');

    const formattedSessions = candidateExams.map(item => {
      const s = item.session;
      if (!s || s.status === 'CANCELLED') return null;
      const sStart = s.startTime ? new Date(s.startTime) : new Date();
      const sEnd = computeCandidateEndTime(s, item, sStart);
      const isEnded = s.status === 'COMPLETED' || now >= sEnd || ['SUBMITTED', 'COMPLETED', 'ABSENT'].includes(item.status);
      const isUpcoming = !isEnded && now < sStart;
      const isHappening = !isEnded && !isUpcoming;
      const sCfg = mergeSessionWithGlobalConfig(globalCfg, s);
      const sEarlyMin = Number.isFinite(Number(sCfg.earlyCheckInMinutes)) ? Math.max(0, Number(sCfg.earlyCheckInMinutes)) : 30;
      const openEntryDate = sCfg.enableEarlyEntryLimit !== false && sEarlyMin > 0
        ? new Date(sStart.getTime() - sEarlyMin * 60000)
        : null;
      const isGateOpen = !isEnded && (!openEntryDate || now.getTime() >= openEntryDate.getTime());

      return {
        id: item._id,
        candidateCode: item.candidateCode,
        seatRow: item.seatRow,
        seatCol: item.seatCol,
        seatPin: item.seatPin,
        status: item.status,
        trustScore: item.trustScore,
        officialScore: item.officialScore !== null ? item.officialScore : item.adjustedScore,
        earlyCheckInMinutes: sEarlyMin,
        lateLockMinutes: Math.max(1, Number(sCfg.lateLockMinutes || 15)),
        enableEarlyEntryLimit: sCfg.enableEarlyEntryLimit !== false,
        openEntryAt: openEntryDate ? openEntryDate.toISOString() : null,
        isGateOpen,
        session: {
          id: s._id,
          code: s.code,
          title: s.title,
          subjectName: s.subject?.name || s.title,
          roomName: s.room?.name || s.room?.code || 'Chưa xếp phòng',
          startTime: sStart.toISOString(),
          endTime: sEnd.toISOString(),
          durationMinutes: s.durationMinutes || 60,
          status: s.status,
          gradingStatus: s.gradingStatus
        },
        isEnded,
        isUpcoming,
        isHappening,
        countdownSeconds: isUpcoming ? Math.max(0, Math.floor((sStart.getTime() - now.getTime()) / 1000)) : 0
      };
    }).filter(Boolean).sort((a, b) => new Date(a.session.startTime).getTime() - new Date(b.session.startTime).getTime());

    const activeSession = formattedSessions.find(s => s.isHappening) || null;
    const nextUpcomingSession = formattedSessions.find(s => s.isUpcoming) || null;

    return res.json({
      success: true,
      activeSession,
      serverTime: now.toISOString(),
      studentProfile,
      nextUpcomingSession,
      sessions: formattedSessions
    });
  } catch (error) {
    console.error('Lỗi getStudentExamSchedule:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};
