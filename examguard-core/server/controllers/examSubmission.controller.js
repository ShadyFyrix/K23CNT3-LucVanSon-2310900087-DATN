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
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const ExamSubmission = require('../models/examSubmission.model');
const ExamPaper = require('../models/examPaper.model');
const ExamViolation = require('../models/examViolation.model');
const Student = require('../models/student.model');
const examService = require('../services/exam.service');
const { getShufflePerm, remapShuffledOptionChoice } = examService;
const socketService = require('../services/socket.service');
const { ScoringStrategyFactory } = require('../strategies/scoring.strategy');
const { isStaffOrAdminUser, verifyCandidateOwnership, isUserAssignedToSession, isExamOfficeUser } = require('../middlewares/examAuth.middleware');
const { evaluateProctorReadiness } = require('../utils/examSessionSchedule.helper');
const { recordSessionEvent } = require('../services/examTimeline.service');
const {
  resolveEffectiveSessionConfig,
  getGlobalProctorSettings,
  mergeSessionWithGlobalConfig,
} = require('../utils/proctorConfig.helper');
const {
  SUBMISSION_UPLOAD_DIR,
  WHOLE_EXAM_FILE_KEY,
  MAX_WHOLE_EXAM_FILES,
  normalizeWholeExamFiles,
  SYSTEM_MAX_FILE_MB,
  getSessionSubmissionSubdir,
  resolveSafeSubmissionPath,
  safeUnlinkFile,
  isAllowedExtension,
  computeFileSha256,
  inspectUploadedSubmissionFile,
  validateFilenameRule,
  buildBlindFileName,
  maskSubmissionAnswerForRole,
  checkDiskCapacity,
  computeDirectoryStats,
  withInspectionConcurrencyGuard,
  buildSebConfigXml,
} = require('../utils/submissionFile.helper');

const { checkSebLockdown } = require('../utils/sebLockdown.helper');
const { buildLockdownKitZip, buildAllowlistPac } = require('../utils/lockdownKit.helper');
const lockdownRuntime = require('../services/lockdownRuntime.service');

/**
 * CỔNG KHÓA MÔI TRƯỜNG THI (Lockdown Gates) — đánh giá phía server, không tin client:
 *  1. Safe Exam Browser: xác thực ConfigKey/BrowserExamKey (SEB_REQUIRED, 403)
 *  2. Chia sẻ toàn màn hình: phải có snapshot còn mới (SCREEN_SHARE_REQUIRED, 428)
 *  3. ExamGuard Agent: phải có báo cáo tiến trình còn mới (AGENT_REQUIRED, 428)
 * Trả về null nếu đạt, hoặc {status, code, message, ...} nếu bị chặn.
 */
function evaluateLockdownGates({ req, session, examStudent, config }) {
  if (!config) return null;
  const seb = checkSebLockdown(req, session, config);
  if (seb.required && !seb.ok) {
    return {
      status: 403,
      code: 'SEB_REQUIRED',
      message: `Ca thi yêu cầu mở bằng Safe Exam Browser (tệp .seb của ca). ${seb.reason}`,
      mode: seb.mode,
    };
  }
  if (config.requireScreenShare) {
    const interval = config.screenSnapshotIntervalSec || 20;
    if (!lockdownRuntime.isScreenSnapshotFresh(examStudent._id, interval)) {
      return {
        status: 428,
        code: 'SCREEN_SHARE_REQUIRED',
        intervalSec: interval,
        message: 'Ca thi yêu cầu chia sẻ TOÀN BỘ màn hình. Vui lòng bật chia sẻ màn hình để tiếp tục làm bài.',
      };
    }
  }
  if (
    config.requireProcessAgent &&
    !lockdownRuntime.isAgentFresh(examStudent._id, lockdownRuntime.agentMaxAgeMs(config.agentReportIntervalSec))
  ) {
    return {
      status: 428,
      code: 'AGENT_REQUIRED',
      message: 'Ca thi yêu cầu chạy ExamGuard Agent trên máy thi. Vui lòng chạy Agent (xem hướng dẫn) rồi bấm Kiểm tra lại.',
    };
  }
  return null;
}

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

function isRetryableMongoWriteError(err) {
  return Boolean(
    err &&
      (err.code === 11000 ||
        err.code === 112 ||
        err.name === 'VersionError' ||
        String(err.message || '').includes('E11000'))
  );
}

async function ensureExamSubmissionDoc({ examStudentId, sessionId, studentId }) {
  let doc = await ExamSubmission.findOne({ examStudent: examStudentId });
  if (doc) return doc;
  try {
    doc = await ExamSubmission.findOneAndUpdate(
      { examStudent: examStudentId },
      {
        $setOnInsert: {
          examStudent: examStudentId,
          session: sessionId,
          student: studentId,
          answers: {},
        },
      },
      { upsert: true, returnDocument: 'after' }
    );
    return doc;
  } catch (err) {
    if (isRetryableMongoWriteError(err)) {
      return await ExamSubmission.findOne({ examStudent: examStudentId });
    }
    throw err;
  }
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

    // 2B. KIỂM TRA ĐỔI THIẾT BỊ / TRÌNH DUYỆT / ĐA TAB (Device Session Conflict) & CỔNG CHECK-IN ZERO-KNOWLEDGE
    const incomingDeviceId = String(req.headers['x-device-session-id'] || req.query?.deviceSessionId || '').trim();
    const takeoverRequested = req.query?.takeoverDevice === '1' || req.query?.takeoverDevice === 'true';
    const requireCheckInEnabled = config.enableFaceCheckIn !== false;
    const studentHasKyc = Boolean(
      examStudent.student &&
      (examStudent.student.isFaceKyc || (Array.isArray(examStudent.student.faceEmbedding) && examStudent.student.faceEmbedding.length > 0))
    );

    const isDeviceMismatch =
      Boolean(examStudent.deviceSessionId) &&
      Boolean(incomingDeviceId) &&
      incomingDeviceId !== String(examStudent.deviceSessionId) &&
      ['CHECKED_IN', 'IN_EXAM', 'SUSPICIOUS'].includes(examStudent.status);

    if (isDeviceMismatch) {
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
            takeoverRequested,
          },
        });
      } catch (_) {}

      if (requireCheckInEnabled) {
        examStudent.status = 'ASSIGNED';
        examStudent.deviceSessionId = '';
        await examStudent.save();

        socketService.emitSessionRevoked(examStudent._id, {
          candidateCode: examStudent.candidateCode,
          supersededByDeviceId: incomingDeviceId,
          requireFaceCheckIn: true,
          reason: 'Phát hiện mở bài thi trên tab/thiết bị mới! Phiên làm bài trên tab cũ đã bị thu hồi để xác thực khuôn mặt lại.',
        });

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

      // Chế độ tắt Face Check-in: chặn mở đề song song trên tab thứ 2 trừ khi xác nhận chuyển phiên (takeoverDevice=1)
      if (!takeoverRequested) {
        return res.json({
          success: true,
          data: {
            multiTabConflict: true,
            deviceChanged: true,
            proctorConfig: config,
            todaySessions,
            nextSession,
            hasActiveExamNow,
            message: 'Bài thi đang được mở trên một tab hoặc trình duyệt khác! Vui lòng quay lại tab cũ hoặc xác nhận chuyển phiên làm bài sang tab này (tab cũ sẽ bị khóa ngay lập tức).',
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

      // Người dùng xác nhận chuyển phiên sang tab mới -> cập nhật deviceSessionId & khóa tab cũ ngay qua Socket.IO
      examStudent.deviceSessionId = incomingDeviceId;
      await examStudent.save();
      socketService.emitSessionRevoked(examStudent._id, {
        candidateCode: examStudent.candidateCode,
        supersededByDeviceId: incomingDeviceId,
        requireFaceCheckIn: false,
        reason: 'Phiên làm bài đã được chuyển sang tab/thiết bị mới. Tab cũ đã bị khóa để chống làm bài song song.',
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
    // === CỔNG KHÓA MÔI TRƯỜNG (SEB / chia sẻ màn hình / Agent): không phát đề nếu chưa đạt ===
    if (!isStaffOrAdminUser(req.user)) {
      const lockGate = evaluateLockdownGates({ req, session, examStudent, config });
      if (lockGate) {
        return res.json({
          success: true,
          data: {
            lockdownBlock: {
              code: lockGate.code,
              message: lockGate.message,
              mode: lockGate.mode || null,
              intervalSec: lockGate.intervalSec || null,
            },
            proctorConfig: config,
            todaySessions,
            nextSession,
            hasActiveExamNow,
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
            },
            session: {
              id: session._id,
              code: session.code,
              title: session.title,
              examType: session.examType,
              proctorConfig: config,
              durationMinutes,
              startTime: startTime.toISOString(),
              endTime: endTime.toISOString(),
            },
            savedAnswers: {},
            questions: [], // ZERO-KNOWLEDGE: không phát đề khi môi trường chưa được khóa đúng quy định
          },
        });
      }
    }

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
        scoringMode: q.scoringMode || 'ALL_OR_NOTHING',
        minWords: q.minWords,
        submissionMethod: q.submissionMethod || 'TEXT_EDITOR',
        allowAttachment: Boolean(q.allowAttachment),
        attachments: Array.isArray(q.attachments)
          ? q.attachments
              .filter((att) => att && att.fileUrl && att.fileName)
              .map((att) => ({
                fileName: att.fileName,
                fileUrl: att.fileUrl,
                fileSize: att.fileSize || 0,
                mimeType: att.mimeType || ''
              }))
          : [],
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
      studentDocDirty = true;
    }
    if (incomingDeviceId && !examStudent.deviceSessionId) {
      examStudent.deviceSessionId = String(incomingDeviceId);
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
    const { sessionStudentId, answers } = req.body || {};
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

    let isGraceFinalFlush = false;
    if (
      req.body?.finalFlush === true &&
      examStudent.status === 'SUBMITTED' &&
      examStudent.session?.status === 'COMPLETED' &&
      examStudent.submittedAt &&
      Date.now() - new Date(examStudent.submittedAt).getTime() <= 10_000
    ) {
      const existingSubForFlush = await ExamSubmission.findOne({ examStudent: sessionStudentId })
        .select('isAutoSubmitted finalFlushed')
        .lean();
      // Chỉ cho phép flush 1 lần duy nhất cho bài bị auto-submit khi giám thị kết ca (CHẶN bài đã tự nộp thủ công)
      if (existingSubForFlush?.isAutoSubmitted === true && !existingSubForFlush.finalFlushed) {
        isGraceFinalFlush = true;
      }
    }

    if (!['IN_EXAM', 'SUSPICIOUS'].includes(examStudent.status) && !isGraceFinalFlush) {
      return res.status(403).json({
        success: false,
        code: 'EXAM_NOT_ACTIVE',
        status: examStudent.status,
        message: 'Bài thi chưa mở, đã nộp hoặc bị khóa!'
      });
    }

    const saveDeviceId = String(req.headers?.['x-device-session-id'] || req.body?.deviceSessionId || '').trim();
    if (
      saveDeviceId &&
      examStudent.deviceSessionId &&
      saveDeviceId !== String(examStudent.deviceSessionId)
    ) {
      return res.status(409).json({
        success: false,
        code: 'SESSION_SUPERSEDED',
        message: 'Phiên làm bài trên tab này đã bị thu hồi do bài thi đang mở trên tab/thiết bị khác!'
      });
    }

    const session = examStudent.session;
    if (session) {
      const startTime = session.startTime ? new Date(session.startTime) : new Date();
      const candidateEnd = computeCandidateEndTime(session, examStudent, startTime);
      if (Date.now() > candidateEnd.getTime() + 60_000) {
        return res.status(403).json({ success: false, message: 'Đã hết giờ làm bài, không thể lưu thêm!' });
      }

      // Chống tấn công Selective Telemetry Blocking (chặn riêng URL gửi ảnh giám sát nhưng vẫn lưu bài):
      // Nếu ca thi bật webcam AI và luồng giám sát đã từng khởi chạy nhưng mất nhịp tim quá 45 giây
      // (không nằm trong cửa sổ Proctor Override), trả 428 Precondition Required để đóng băng lưu đáp án.
      const isFormalWebcamExam =
        session.examType !== 'ONLINE_QUIZ' &&
        !session.isGamifiedQuiz &&
        session.proctorConfig?.enableWebcam !== false &&
        examStudent.biometricMonitorMode !== 'MANUAL_PROCTOR_ONLY';
      const inProctorOverride =
        examStudent.proctorOverrideUntil && new Date(examStudent.proctorOverrideUntil) > new Date();
      if (isFormalWebcamExam && !inProctorOverride && examStudent.lastProctorFrameAt) {
        const telemetryAgeMs = Date.now() - new Date(examStudent.lastProctorFrameAt).getTime();
        if (telemetryAgeMs > 45_000) {
          return res.status(428).json({
            success: false,
            code: 'PROCTOR_TELEMETRY_STALE',
            telemetryAgeSec: Math.round(telemetryAgeMs / 1000),
            message:
              'Kênh giám sát camera bị gián đoạn quá 45 giây. Vui lòng khôi phục kết nối camera/mạng để tiếp tục lưu bài!',
          });
        }
      }
    }

    // Cổng khóa môi trường: chặn lưu bài khi không còn trong SEB / mất chia sẻ màn hình / Agent offline
    if (session && !isStaffOrAdminUser(req.user)) {
      const lockCfg = await resolveEffectiveSessionConfig(session);
      const lockGate = evaluateLockdownGates({ req, session, examStudent, config: lockCfg });
      if (lockGate) {
        return res.status(lockGate.status).json({
          success: false,
          code: lockGate.code,
          message: lockGate.message,
        });
      }
    }

    const incomingAnswers = answers && typeof answers === 'object' ? answers : {};
    const sessionRef = examStudent.session?._id || examStudent.session;
    const studentRef = examStudent.student?._id || examStudent.student;

    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const submission = await ExamSubmission.findOne({ examStudent: sessionStudentId });
        let merged = incomingAnswers;

        if (submission) {
          // Bảo toàn các câu hỏi đã lưu trước đó khi client gửi payload cập nhật cục bộ (trừ khi replaceAll === true)
          const existingAnswersObj =
            submission.answers instanceof Map
              ? Object.fromEntries(submission.answers.entries())
              : submission.answers && typeof submission.answers === 'object'
              ? { ...submission.answers }
              : {};
          merged = req.body?.replaceAll === true ? {} : { ...existingAnswersObj };

          // Bảo toàn metadata tệp niêm phong trên server (storageName, sha256, blindFileName, uploadHistory)
          // nếu client gửi lại object đáp án tự luận kết hợp file
          for (const [k, v] of Object.entries(incomingAnswers)) {
            if (k === WHOLE_EXAM_FILE_KEY) continue;
            const prev = submission.answers?.get ? submission.answers.get(k) : submission.answers?.[k];
            if (
              prev &&
              typeof prev === 'object' &&
              prev.storageName &&
              v &&
              typeof v === 'object' &&
              v.fileUrl &&
              v.fileUrl === prev.fileUrl
            ) {
              merged[k] = {
                ...prev,
                ...v,
                storageName: prev.storageName,
                sha256: prev.sha256,
                blindFileName: prev.blindFileName,
                fileExt: prev.fileExt,
                filenameRuleMatched: prev.filenameRuleMatched,
                archiveSummary: prev.archiveSummary,
                uploadHistory: prev.uploadHistory,
              };
            } else {
              merged[k] = v;
            }
          }
          // Bảo toàn tệp chung toàn bài (__WHOLE_EXAM__) đã niêm phong trên server (cả 1 tệp lẫn mảng files[])
          // Việc thêm/gỡ tệp chung đi qua endpoint upload/delete riêng để tránh auto-save ghi đè mất storageName.
          const prevWhole = submission.answers?.get
            ? submission.answers.get(WHOLE_EXAM_FILE_KEY)
            : submission.answers?.[WHOLE_EXAM_FILE_KEY];
          if (normalizeWholeExamFiles(prevWhole).length > 0) {
            merged[WHOLE_EXAM_FILE_KEY] = prevWhole;
          }
        }

        const updateDoc = isGraceFinalFlush
          ? { answers: merged, finalFlushed: true }
          : { answers: merged };

        await ExamSubmission.findOneAndUpdate(
          { examStudent: sessionStudentId },
          {
            $set: updateDoc,
            $setOnInsert: {
              examStudent: sessionStudentId,
              session: sessionRef,
              student: studentRef,
            },
          },
          { upsert: true, returnDocument: 'after' }
        );

        // Nếu là finalFlush sau khi giám thị ép kết ca, chấm lại ngay điểm & questionResults để tránh lệch điểm với answers
        if (isGraceFinalFlush && session?.examPaper) {
          try {
            const examPaper = await ExamPaper.findById(session.examPaper);
            if (examPaper && Array.isArray(examPaper.questions)) {
              let autoGradeTotal = 0;
              let totalCorrect = 0;
              let totalWrong = 0;
              let totalSkipped = 0;
              const questionResults = [];

              for (let i = 0; i < examPaper.questions.length; i++) {
                const q = examPaper.questions[i];
                const qKey = q._id ? q._id.toString() : String(i);
                const rawChoice =
                  merged[qKey] !== undefined
                    ? merged[qKey]
                    : merged[i] !== undefined
                    ? merged[i]
                    : merged[q.stt];
                const perm = getShufflePerm(examStudent.shuffleMapping, qKey);
                const studentChoice = remapShuffledOptionChoice(rawChoice, perm);
                const strategy = ScoringStrategyFactory.getStrategy(q.type);
                const evalResult =
                  typeof strategy.evaluateAsync === 'function'
                    ? await strategy.evaluateAsync(q, studentChoice)
                    : strategy.evaluate(q, studentChoice);

                const scoreEarned = Number(evalResult?.scoreEarned) || 0;
                autoGradeTotal += scoreEarned;
                if (evalResult?.status === 'SKIPPED') totalSkipped++;
                else if (evalResult?.isCorrect) totalCorrect++;
                else if (evalResult?.isCorrect === false) totalWrong++;

                questionResults.push({
                  stt: q.stt || i + 1,
                  questionId: qKey,
                  type: q.type,
                  studentAnswer: studentChoice !== undefined ? studentChoice : null,
                  correctAnswer: q.correctAnswer ?? q.correctAnswers ?? q.blankAnswers ?? null,
                  isCorrect: evalResult?.isCorrect ?? null,
                  scoreEarned,
                  maxScore: q.score,
                  explanation: evalResult?.feedback || q.explanation || '',
                });
              }

              const calculatedScore = parseFloat(autoGradeTotal.toFixed(2));
              const DISCIPLINE_MULTIPLIERS = {
                NONE: 1.0,
                REPRIMAND_25: 0.75,
                WARNING_50: 0.5,
                SUSPENSION_0: 0.0,
              };
              const mult = DISCIPLINE_MULTIPLIERS[examStudent.disciplinePenalty || 'NONE'] ?? 1.0;
              const penalizedScore = parseFloat((calculatedScore * mult).toFixed(2));

              await ExamSubmission.updateOne(
                { examStudent: sessionStudentId },
                {
                  $set: {
                    autoGradeTotal: calculatedScore,
                    totalCorrect,
                    totalWrong,
                    totalSkipped,
                    questionResults,
                  },
                }
              );

              const studentUpdate = {
                autoGradeScore: calculatedScore,
                adjustedScore: penalizedScore,
              };
              if (session.gradingStatus !== 'PUBLISHED' && session.gradingStatus !== 'APPROVED') {
                studentUpdate.officialScore = penalizedScore;
              }
              await ExamStudent.updateOne({ _id: sessionStudentId }, { $set: studentUpdate });
            }
          } catch (regradeErr) {
            console.warn('⚠️ Lỗi chấm lại sau finalFlush:', regradeErr.message);
          }
        }
        break;
      } catch (writeErr) {
        if (isRetryableMongoWriteError(writeErr) && attempt < 4) {
          continue;
        }
        throw writeErr;
      }
    }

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

    const qKey = String(questionId).trim();
    if (!qKey || /[.$\0]/.test(qKey)) {
      return res.status(400).json({ success: false, message: 'questionId không hợp lệ!' });
    }

    await ensureExamSubmissionDoc({
      examStudentId: examStudent._id,
      sessionId: session?._id || examStudent.session,
      studentId: examStudent.student?._id || examStudent.student,
    });

    // Cập nhật điều kiện nguyên tử để chống race condition vượt quá playLimit khi gửi nhiều request song song
    const fieldPath = `audioPlayCounts.${qKey}`;
    const updatedSubmission = await ExamSubmission.findOneAndUpdate(
      {
        examStudent: examStudent._id,
        $or: [
          { [fieldPath]: { $exists: false } },
          { [fieldPath]: { $lt: playLimit } },
        ],
      },
      { $inc: { [fieldPath]: 1 } },
      { returnDocument: 'after' }
    );

    if (!updatedSubmission) {
      const latest = await ExamSubmission.findOne({ examStudent: examStudent._id });
      const currentCount =
        Number(
          latest?.audioPlayCounts?.get
            ? latest.audioPlayCounts.get(qKey)
            : latest?.audioPlayCounts?.[qKey]
        ) || playLimit;
      return res.status(400).json({
        success: false,
        code: 'AUDIO_PLAY_LIMIT_REACHED',
        playCount: currentCount,
        playLimit,
        message: `Bạn đã dùng hết ${playLimit} lượt nghe cho câu hỏi này!`,
      });
    }

    const nextCount =
      Number(
        updatedSubmission.audioPlayCounts?.get
          ? updatedSubmission.audioPlayCounts.get(qKey)
          : updatedSubmission.audioPlayCounts?.[qKey]
      ) || 1;

    return res.json({ success: true, playCount: nextCount, playLimit });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

const { emitMasterEventAsync } = require('../services/masterWebhook.service');

// Nộp bài thi & Kích hoạt Chấm Tự Động Trắc Nghiệm Tức Thì (Ủy quyền cho ExamService - SRP & Strategy Pattern)
exports.submitExam = async (req, res) => {
  try {
    const { sessionStudentId, answers } = req.body || {};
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
    // Áp dụng RULE-SEC-02: Khi Giảng viên xem bài lúc chưa APPROVED/PUBLISHED, tự động che tên tệp gốc bằng Mã phách!
    const examPaper = session.examPaper;
    const isIdentityRevealed = ['APPROVED', 'PUBLISHED'].includes(session.gradingStatus);
    const isOwnerStudent = !isStaff;
    const subAnswersObj = submission?.answers instanceof Map
      ? Object.fromEntries(submission.answers.entries())
      : (submission?.answers || {});
    const rawWholeExam = subAnswersObj[WHOLE_EXAM_FILE_KEY];
    const wholeExamFile =
      normalizeWholeExamFiles(rawWholeExam).length > 0
        ? maskSubmissionAnswerForRole(rawWholeExam, {
            isIdentityRevealed,
            blindCode: examStudent.blindCode,
            questionStt: 0,
            isOwnerStudent,
            isWholeExam: true,
          })
        : null;
    const uploadScope = ['PER_QUESTION', 'WHOLE_EXAM'].includes(
      String(session.proctorConfig?.submissionPolicy?.uploadScope || '').toUpperCase()
    )
      ? String(session.proctorConfig.submissionPolicy.uploadScope).toUpperCase()
      : (session.proctorConfig?.externalAppMode === true ? 'WHOLE_EXAM' : 'PER_QUESTION');
    let questionsWithFeedback = [];

    const resolveOfficialAnswers = (qType, qrCorrectAnswer, originalQ) => {
      const origCorrectAnswers =
        Array.isArray(originalQ?.correctAnswers) && originalQ.correctAnswers.length > 0
          ? originalQ.correctAnswers.map(Number).filter((n) => !Number.isNaN(n))
          : [];
      let resolvedCorrectAnswer = null;
      if (qType === 'ESSAY' || qType === 'CODING_PROBLEM') {
        resolvedCorrectAnswer = null;
      } else if (qType === 'FILL_IN_BLANK') {
        resolvedCorrectAnswer = qrCorrectAnswer ?? originalQ?.blankAnswers ?? null;
      } else if (
        origCorrectAnswers.length > 0 &&
        (originalQ?.selectionMode === 'MULTIPLE' ||
          originalQ?.selectionMode === 'ALTERNATIVE' ||
          qrCorrectAnswer === null ||
          qrCorrectAnswer === undefined)
      ) {
        resolvedCorrectAnswer = origCorrectAnswers;
      } else if (qrCorrectAnswer !== null && qrCorrectAnswer !== undefined) {
        resolvedCorrectAnswer = qrCorrectAnswer;
      } else if (origCorrectAnswers.length > 0) {
        resolvedCorrectAnswer = origCorrectAnswers;
      } else {
        resolvedCorrectAnswer = originalQ?.correctAnswer ?? null;
      }

      const resolvedCorrectAnswers =
        origCorrectAnswers.length > 0
          ? origCorrectAnswers
          : Array.isArray(resolvedCorrectAnswer) && qType !== 'FILL_IN_BLANK'
          ? resolvedCorrectAnswer.map(Number).filter((n) => !Number.isNaN(n))
          : [];

      return {
        correctAnswer: resolvedCorrectAnswer,
        correctAnswers: resolvedCorrectAnswers,
      };
    };

    if (submission && submission.questionResults && submission.questionResults.length > 0) {
      questionsWithFeedback = submission.questionResults.map((qr, idx) => {
        const originalQ = (examPaper?.questions || []).find(q => q._id && q._id.toString() === (qr.questionId ? qr.questionId.toString() : ''));
        const qStt = qr.stt || originalQ?.stt || idx + 1;
        const qType = qr.type || originalQ?.type || 'MULTIPLE_CHOICE';
        const maskedAnswer = maskSubmissionAnswerForRole(qr.studentAnswer, {
          isIdentityRevealed,
          blindCode: examStudent.blindCode,
          questionStt: qStt,
          isOwnerStudent,
        });
        const { correctAnswer, correctAnswers } = resolveOfficialAnswers(qType, qr.correctAnswer, originalQ);
        return {
          stt: qStt,
          questionId: qr.questionId || (originalQ?._id ? originalQ._id.toString() : ''),
          type: qType,
          content: originalQ ? originalQ.content : '',
          options: originalQ ? originalQ.options : [],
          selectionMode: originalQ?.selectionMode || 'SINGLE',
          scoringMode: originalQ?.scoringMode || 'ALL_OR_NOTHING',
          codeLanguage: originalQ?.codeLanguage || '',
          studentAnswer: maskedAnswer,
          correctAnswer,
          correctAnswers,
          isCorrect: qr.isCorrect,
          scoreEarned: qr.scoreEarned,
          maxScore: qr.maxScore,
          explanation: qr.explanation || (originalQ ? originalQ.explanation : '')
        };
      });
    } else if (examPaper && examPaper.questions && examPaper.questions.length > 0) {
      // Fallback: Tự động đối chiếu từ câu hỏi đề thi và mảng answers của thí sinh
      const subAnswers = submission?.answers instanceof Map
        ? Object.fromEntries(submission.answers.entries())
        : (submission?.answers || {});
      questionsWithFeedback = examPaper.questions.map((q, idx) => {
        const qId = q._id.toString();
        const qStt = q.stt || idx + 1;
        const rawChoice = subAnswers[qId] ?? subAnswers[idx.toString()] ?? subAnswers[qStt.toString()];
        const shufflePerm = getShufflePerm(examStudent.shuffleMapping, qId);
        const mappedChoice = remapShuffledOptionChoice(rawChoice, shufflePerm);
        const studentChoice = maskSubmissionAnswerForRole(mappedChoice, {
          isIdentityRevealed,
          blindCode: examStudent.blindCode,
          questionStt: qStt,
          isOwnerStudent,
        });
        let isCorrect = (q.type === 'ESSAY' || q.type === 'CODING_PROBLEM') ? null : false;
        let scoreEarned = 0;
        let evalFeedback = '';
        if (q.type !== 'ESSAY' && q.type !== 'CODING_PROBLEM') {
          try {
            const strategy = ScoringStrategyFactory.getStrategy(q.type);
            const evalResult = strategy.evaluate(q, mappedChoice);
            isCorrect = evalResult.isCorrect;
            scoreEarned = evalResult.scoreEarned;
            evalFeedback = evalResult.feedback || '';
          } catch (_) {
            isCorrect = false;
            scoreEarned = 0;
          }
        }
        const { correctAnswer, correctAnswers } = resolveOfficialAnswers(q.type, null, q);

        return {
          stt: qStt,
          questionId: qId,
          type: q.type,
          content: q.content,
          options: q.options || [],
          selectionMode: q.selectionMode || 'SINGLE',
          scoringMode: q.scoringMode || 'ALL_OR_NOTHING',
          codeLanguage: q.codeLanguage || '',
          studentAnswer: studentChoice,
          correctAnswer,
          correctAnswers,
          isCorrect,
          scoreEarned,
          maxScore: q.score || 0.25,
          explanation: evalFeedback || q.explanation || ''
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
          appealDeadline: session.appealDeadline,
          uploadScope,
        },
        wholeExamFile,
        student: {
          name: (isStaff && !isIdentityRevealed)
            ? `Thí sinh ẩn danh (${examStudent.blindCode || 'PHACH'})`
            : studentDisplayName,
          blindCode: examStudent.blindCode || '',
          isIdentityRevealed: isOwnerStudent || isIdentityRevealed,
          candidateCode: (isStaff && !isIdentityRevealed) ? (examStudent.blindCode || 'PHACH') : examStudent.candidateCode,
          studentCode: (isStaff && !isIdentityRevealed)
            ? (examStudent.blindCode || 'PHACH')
            : (examStudent.student?.studentCode || 'N/A'),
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

      const isPublished = s.gradingStatus === 'PUBLISHED';
      const resolvedScore =
        item.officialScore !== null && item.officialScore !== undefined
          ? item.officialScore
          : item.adjustedScore;

      return {
        id: item._id,
        candidateCode: item.candidateCode,
        seatRow: item.seatRow,
        seatCol: item.seatCol,
        seatPin: item.seatPin,
        status: item.status,
        trustScore: item.trustScore,
        officialScore: isPublished && resolvedScore !== undefined ? resolvedScore : null,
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

/**
 * [POST] /api/exam/upload-submission-file
 * Tải lên tệp bài làm thực hành nhị phân (<= 50MB / theo cấu hình ca thi)
 * - Chặn tệp 0 byte, văn bản rỗng, .zip rỗng/hỏng, Zip Bomb, giả mạo Magic Bytes (.exe đổi đuôi)
 * - Kiểm tra quy tắc đặt tên tệp (nếu ca thi cấu hình)
 * - Lưu phân cấp theo uploads/student-submissions/<YYYY-MM>/<sessionCode>/ với tên ngẫu nhiên
 * - Niêm phong SHA-256 bằng Stream & tự dọn tệp cũ khi nộp đè thành công
 */
exports.uploadSubmissionFile = async (req, res) => {
  const incomingTmpPath = req.file?.path || null;
  let movedFinalPath = null;
  let committed = false;

  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        code: 'NO_FILE_UPLOADED',
        message: 'Không tìm thấy tệp bài làm gửi lên!',
      });
    }

    const { sessionStudentId, questionId } = req.body || {};
    if (!sessionStudentId || !mongoose.Types.ObjectId.isValid(String(sessionStudentId)) || !questionId) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_PARAMS',
        message: 'Thiếu sessionStudentId hoặc questionId hợp lệ!',
      });
    }

    const examStudent = await ExamStudent.findById(sessionStudentId)
      .populate('session')
      .populate('student', 'studentCode fullName name email userId user');
    if (!examStudent) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thí sinh trong ca thi!' });
    }

    if (!verifyCandidateOwnership(req.user, examStudent, { allowStaff: false })) {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN_OWNER',
        message: 'Bạn không có quyền tải tệp vào bài thi của thí sinh khác!',
      });
    }

    if (!['IN_EXAM', 'SUSPICIOUS'].includes(examStudent.status)) {
      return res.status(403).json({
        success: false,
        code: 'EXAM_NOT_ACTIVE',
        message: 'Bài thi chưa mở, đã nộp hoặc đã bị khóa — không thể tải tệp lên!',
      });
    }

    const session = examStudent.session;
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }

    const startTime = session.startTime ? new Date(session.startTime) : new Date();
    const candidateEnd = computeCandidateEndTime(session, examStudent, startTime);
    if (Date.now() > candidateEnd.getTime() + 60_000) {
      return res.status(403).json({
        success: false,
        code: 'EXAM_TIME_EXPIRED',
        message: 'Đã hết thời gian làm bài, hệ thống từ chối nhận tệp mới!',
      });
    }

    const effectiveConfig = await resolveEffectiveSessionConfig(session);
    const lockGateUpload = evaluateLockdownGates({ req, session, examStudent, config: effectiveConfig });
    if (lockGateUpload) {
      return res.status(lockGateUpload.status).json({
        success: false,
        code: lockGateUpload.code,
        message: lockGateUpload.message,
      });
    }
    const subPolicy = effectiveConfig.submissionPolicy || {};
    const maxFileSizeMB = Math.min(SYSTEM_MAX_FILE_MB, Math.max(1, Number(subPolicy.maxFileSizeMB || 50)));
    const maxBytes = maxFileSizeMB * 1024 * 1024;

    if (req.file.size > maxBytes) {
      return res.status(413).json({
        success: false,
        code: 'FILE_TOO_LARGE',
        maxFileSizeMB,
        message: `Tệp vượt quá giới hạn dung lượng ${maxFileSizeMB} MB của ca thi này!`,
      });
    }

    // Giải mã UTF-8 cho tên file tiếng Việt từ multer (latin1 -> utf8 khi cần)
    let originalName = req.file.originalname || 'submission';
    try {
      const decoded = Buffer.from(originalName, 'latin1').toString('utf8');
      if (decoded && !decoded.includes('\uFFFD')) {
        originalName = decoded;
      }
    } catch {}
    originalName = path.basename(originalName).replace(/[\r\n]/g, '').slice(0, 180);

    const ext = path.extname(originalName).toLowerCase();
    if (!isAllowedExtension(ext, subPolicy.allowedExtensions)) {
      const allowedHint =
        Array.isArray(subPolicy.allowedExtensions) && subPolicy.allowedExtensions.length > 0
          ? subPolicy.allowedExtensions.join(', ')
          : 'các định dạng tài liệu/nén/mã nguồn an toàn';
      return res.status(400).json({
        success: false,
        code: 'EXTENSION_NOT_ALLOWED',
        message: `Định dạng tệp "${ext}" không được phép trong ca thi này! Cho phép: ${allowedHint}.`,
      });
    }

    // Kiểm tra chế độ nộp 1 tệp chung toàn bài (__WHOLE_EXAM__) hay nộp riêng từng câu hỏi
    const isWholeExamUpload = String(questionId) === WHOLE_EXAM_FILE_KEY;
    const effectiveUploadScope = subPolicy.uploadScope || (effectiveConfig.externalAppMode ? 'WHOLE_EXAM' : 'PER_QUESTION');
    if (isWholeExamUpload && effectiveUploadScope !== 'WHOLE_EXAM') {
      return res.status(400).json({
        success: false,
        code: 'UPLOAD_SCOPE_PER_QUESTION',
        message: 'Ca thi này yêu cầu nộp tệp riêng theo từng câu hỏi, không áp dụng nộp 1 tệp chung!',
      });
    }

    let questionStt = 0;
    if (!isWholeExamUpload) {
      const examPaper = await ExamPaper.findById(session.examPaper).select('questions').lean();
      const qList = examPaper?.questions || [];
      const qIdx = qList.findIndex((q) => String(q._id) === String(questionId));
      const qDoc = qIdx >= 0 ? qList[qIdx] : null;
      if (!qDoc) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy câu hỏi tương ứng trong đề thi!' });
      }
      questionStt = qDoc.stt || qIdx + 1;
    }

    // Kiểm tra quy tắc đặt tên tệp (nếu ca thi có quy định)
    const studentCode = examStudent.student?.studentCode || '';
    const fnRuleCheck = validateFilenameRule({
      originalName,
      studentCode,
      filenameRule: subPolicy.filenameRule || 'NONE',
      customFilenameRegex: subPolicy.customFilenameRegex || '',
    });
    if (!fnRuleCheck.matched && subPolicy.strictFilenameRule) {
      return res.status(400).json({
        success: false,
        code: 'FILENAME_RULE_VIOLATION',
        expectedHint: fnRuleCheck.expectedHint,
        message: `Tên tệp "${originalName}" chưa đúng quy định của ca thi. ${fnRuleCheck.expectedHint}`,
      });
    }

    // Kiểm tra nội dung thực tế (0 byte, Magic Bytes, văn bản rỗng, .zip rỗng/Zip Bomb/rác build) + tính SHA-256 trong concurrency guard
    const { inspection, sha256 } = await withInspectionConcurrencyGuard(async () => {
      const insp = await inspectUploadedSubmissionFile(incomingTmpPath, ext, {
        rejectBuildJunkInZip: Boolean(subPolicy.rejectBuildJunkInZip),
      });
      if (!insp.ok) {
        return { inspection: insp, sha256: null };
      }
      const hashHex = await computeFileSha256(incomingTmpPath);
      return { inspection: insp, sha256: hashHex };
    });

    if (!inspection.ok) {
      return res.status(400).json({
        success: false,
        code: inspection.code,
        message: inspection.message,
      });
    }

    // Di chuyển tệp từ _incoming sang thư mục phân cấp <YYYY-MM>/<sessionCode>/
    const { relDir, absDir } = getSessionSubmissionSubdir(session.code);
    const finalFileName = path.basename(incomingTmpPath);
    movedFinalPath = path.join(absDir, finalFileName);
    await fsp.rename(incomingTmpPath, movedFinalPath);
    const storageRelPath = `${relDir}/${finalFileName}`;
    const uploadedAt = new Date().toISOString();

    const submission = await ensureExamSubmissionDoc({
      examStudentId: examStudent._id,
      sessionId: session._id,
      studentId: examStudent.student?._id || examStudent.student,
    });
    if (!submission.answers) {
      submission.answers = new Map();
    }

    const prevAnswer = submission.answers.get(String(questionId));
    let prevStoragePathToUnlink = null;
    let responseData = null;

    if (isWholeExamUpload) {
      // Hỗ trợ đính kèm nhiều tệp rời (tối đa MAX_WHOLE_EXAM_FILES = 5 tệp kiểu Google Classroom)
      const existingFiles = normalizeWholeExamFiles(prevAnswer);
      const replaceIdx = existingFiles.findIndex(
        (f) => String(f.fileName || '').toLowerCase() === originalName.toLowerCase()
      );
      if (replaceIdx < 0 && existingFiles.length >= MAX_WHOLE_EXAM_FILES) {
        return res.status(400).json({
          success: false,
          code: 'MAX_FILES_EXCEEDED',
          maxFiles: MAX_WHOLE_EXAM_FILES,
          message: `Chỉ được đính kèm tối đa ${MAX_WHOLE_EXAM_FILES} tệp cho mỗi bài thi! Hãy gỡ bớt tệp cũ trước khi thêm tệp mới.`,
        });
      }

      const fileId = `f_${crypto.randomBytes(6).toString('hex')}`;
      const downloadUrl = `/api/exam/submission-files/${examStudent._id}/${WHOLE_EXAM_FILE_KEY}?fileId=${fileId}`;
      const newFileEntry = {
        fileId,
        storageName: storageRelPath,
        fileUrl: downloadUrl,
        fileName: originalName,
        blindFileName: '',
        fileExt: ext,
        fileSize: req.file.size,
        mimeType: req.file.mimetype || 'application/octet-stream',
        sha256,
        filenameRuleMatched: fnRuleCheck.matched,
        filenameRuleHint: fnRuleCheck.expectedHint,
        archiveSummary: inspection.archiveSummary || null,
        uploadedAt,
        scannedAt: uploadedAt,
      };

      const nextFiles = [...existingFiles];
      if (replaceIdx >= 0) {
        prevStoragePathToUnlink = existingFiles[replaceIdx].storageName || null;
        nextFiles[replaceIdx] = newFileEntry;
      } else {
        nextFiles.push(newFileEntry);
      }

      // Đánh số mã phách nhất quán: 1 tệp -> PHACH_xxx_BaiLamChung.ext; nhiều tệp -> PHACH_xxx_Tep1.ext, Tep2.ext...
      const reindexedFiles = nextFiles.map((f, idx) => ({
        ...f,
        blindFileName: buildBlindFileName({
          blindCode: examStudent.blindCode,
          questionStt: 0,
          ext: f.fileExt || path.extname(String(f.fileName || '')).toLowerCase(),
          isWholeExam: true,
          fileIndex: nextFiles.length > 1 ? idx + 1 : 0,
        }),
      }));

      const savedNewFile = reindexedFiles.find((f) => f.fileId === fileId) || reindexedFiles[reindexedFiles.length - 1];
      const firstFile = reindexedFiles[0];
      const nextWholeAnswer = {
        isWholeExam: true,
        files: reindexedFiles,
        storageName: firstFile.storageName,
        fileUrl: firstFile.fileUrl,
        fileName: firstFile.fileName,
        blindFileName: firstFile.blindFileName,
        fileExt: firstFile.fileExt,
        fileSize: firstFile.fileSize,
        mimeType: firstFile.mimeType,
        sha256: firstFile.sha256,
        filenameRuleMatched: reindexedFiles.every((f) => f.filenameRuleMatched !== false),
        archiveSummary: firstFile.archiveSummary || null,
        uploadedAt,
        scannedAt: uploadedAt,
      };

      submission.answers.set(WHOLE_EXAM_FILE_KEY, nextWholeAnswer);
      submission.markModified('answers');
      await submission.save();
      committed = true;

      const publicFiles = reindexedFiles.map(({ storageName: _s, ...rest }) => rest);
      responseData = {
        questionId: WHOLE_EXAM_FILE_KEY,
        isWholeExam: true,
        fileId: savedNewFile.fileId,
        fileUrl: savedNewFile.fileUrl,
        fileName: savedNewFile.fileName,
        blindFileName: savedNewFile.blindFileName,
        fileExt: savedNewFile.fileExt,
        fileSize: savedNewFile.fileSize,
        sha256: savedNewFile.sha256,
        filenameRuleMatched: savedNewFile.filenameRuleMatched,
        archiveSummary: savedNewFile.archiveSummary || null,
        uploadedAt,
        files: publicFiles,
      };
    } else {
      const blindFileName = buildBlindFileName({
        blindCode: examStudent.blindCode,
        questionStt,
        ext,
        isWholeExam: false,
      });
      const downloadUrl = `/api/exam/submission-files/${examStudent._id}/${questionId}`;
      prevStoragePathToUnlink = prevAnswer && typeof prevAnswer === 'object' ? prevAnswer.storageName : null;
      const prevHistory =
        prevAnswer && typeof prevAnswer === 'object' && Array.isArray(prevAnswer.uploadHistory)
          ? prevAnswer.uploadHistory.slice(-4)
          : [];
      if (prevAnswer && typeof prevAnswer === 'object' && prevAnswer.sha256) {
        prevHistory.push({
          fileName: prevAnswer.fileName || '',
          sha256: prevAnswer.sha256,
          replacedAt: uploadedAt,
        });
      }

      const nextAnswer = {
        ...(prevAnswer && typeof prevAnswer === 'object' ? prevAnswer : {}),
        text:
          typeof prevAnswer === 'string'
            ? prevAnswer
            : (prevAnswer && typeof prevAnswer === 'object' ? (prevAnswer.text || '') : ''),
        storageName: storageRelPath,
        fileUrl: downloadUrl,
        fileName: originalName,
        blindFileName,
        fileExt: ext,
        fileSize: req.file.size,
        mimeType: req.file.mimetype || 'application/octet-stream',
        sha256,
        filenameRuleMatched: fnRuleCheck.matched,
        filenameRuleHint: fnRuleCheck.expectedHint,
        archiveSummary: inspection.archiveSummary || null,
        uploadedAt,
        scannedAt: uploadedAt,
        isWholeExam: false,
        uploadHistory: prevHistory,
      };

      submission.answers.set(String(questionId), nextAnswer);
      submission.markModified('answers');
      await submission.save();
      committed = true;

      responseData = {
        questionId: String(questionId),
        isWholeExam: false,
        fileUrl: downloadUrl,
        fileName: originalName,
        blindFileName,
        fileExt: ext,
        fileSize: req.file.size,
        sha256,
        filenameRuleMatched: fnRuleCheck.matched,
        archiveSummary: inspection.archiveSummary || null,
        uploadedAt,
      };
    }

    // Xóa tệp cũ trên đĩa CHỈ SAU KHI bản mới đã lưu DB thành công (tránh mất bài khi lỗi giữa chừng)
    if (prevStoragePathToUnlink && prevStoragePathToUnlink !== storageRelPath) {
      const oldAbs = resolveSafeSubmissionPath(prevStoragePathToUnlink);
      if (oldAbs) safeUnlinkFile(oldAbs);
    }

    const warnings = [...(inspection.warnings || [])];
    if (!fnRuleCheck.matched && fnRuleCheck.expectedHint) {
      warnings.push(`Cảnh báo tên tệp: ${fnRuleCheck.expectedHint}`);
    }

    return res.status(201).json({
      success: true,
      message: 'Đã tải lên tệp bài làm thành công!',
      data: {
        ...responseData,
        warnings,
      },
    });
  } catch (error) {
    console.error('Lỗi uploadSubmissionFile:', error);
    return res.status(500).json({ success: false, message: error.message || 'Lỗi khi tải tệp bài làm!' });
  } finally {
    if (!committed) {
      safeUnlinkFile(movedFinalPath || incomingTmpPath);
    }
  }
};

/**
 * [GET] /api/exam/submission-files/:examStudentId/:questionId
 * Tải xuống tệp bài làm có xác thực:
 * - Chặn Path Traversal, ép Content-Disposition: attachment & X-Content-Type-Options: nosniff
 * - Kiểm chứng toàn vẹn SHA-256 trực tiếp trên đĩa (X-Integrity-Verified)
 * - RULE-SEC-02: Nếu Giảng viên tải trước khi APPROVED/PUBLISHED -> đổi tên tải thành PHACH_<blindCode>_Cau<stt>.<ext>
 */
exports.downloadSubmissionFile = async (req, res) => {
  try {
    const { examStudentId, questionId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(String(examStudentId)) || !questionId) {
      return res.status(400).json({ success: false, message: 'Tham số tệp bài nộp không hợp lệ!' });
    }

    const examStudent = await ExamStudent.findById(examStudentId).populate(['session', 'student']);
    if (!examStudent || !examStudent.session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bài thi của thí sinh!' });
    }

    const isStaff = isStaffOrAdminUser(req.user);
    const isOwner = verifyCandidateOwnership(req.user, examStudent, { allowStaff: false });

    if (!isOwner) {
      if (!isStaff) {
        return res.status(403).json({ success: false, message: 'Bạn không có quyền tải bài làm của thí sinh khác!' });
      }
      if (!isExamOfficeUser(req.user) && !(await isUserAssignedToSession(req.user, examStudent.session))) {
        return res.status(403).json({
          success: false,
          message: 'Chỉ Giảng viên/Giám thị được phân công ca thi này hoặc Phòng Khảo thí mới được tải tệp bài nộp!',
        });
      }
    }

    const submission = await ExamSubmission.findOne({ examStudent: examStudent._id }).lean();
    if (!submission) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy dữ liệu bài nộp!' });
    }

    const ansMap = submission.answers || {};
    let fileEntry = ansMap[String(questionId)];
    if (!fileEntry && Array.isArray(submission.questionResults)) {
      const qr = submission.questionResults.find((item) => String(item.questionId) === String(questionId));
      fileEntry = qr?.studentAnswer;
    }

    const isWholeExamDownload = String(questionId) === WHOLE_EXAM_FILE_KEY;
    let resolvedFile = fileEntry;
    let matchedIdx = 0;
    let totalFilesInGroup = 1;
    if (fileEntry && typeof fileEntry === 'object' && Array.isArray(fileEntry.files) && fileEntry.files.length > 0) {
      const reqFileId = req.query.fileId ? String(req.query.fileId) : '';
      const foundIdx = reqFileId
        ? fileEntry.files.findIndex((f) => String(f.fileId) === reqFileId)
        : 0;
      if (reqFileId && foundIdx < 0) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy tệp tương ứng trong danh sách bài nộp!' });
      }
      matchedIdx = foundIdx >= 0 ? foundIdx : 0;
      resolvedFile = fileEntry.files[matchedIdx];
      totalFilesInGroup = fileEntry.files.length;
    }

    if (!resolvedFile || typeof resolvedFile !== 'object' || !resolvedFile.storageName) {
      return res.status(404).json({ success: false, message: 'Không có tệp đính kèm trên máy chủ!' });
    }

    const fullPath = resolveSafeSubmissionPath(resolvedFile.storageName);
    if (!fullPath || !fs.existsSync(fullPath)) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tệp vật lý trên máy chủ lưu trữ!' });
    }

    const currentSha256 = await computeFileSha256(fullPath);
    const integrityVerified = resolvedFile.sha256 ? currentSha256 === resolvedFile.sha256 : true;

    const isIdentityRevealed = ['APPROVED', 'PUBLISHED'].includes(examStudent.session.gradingStatus);
    const ext = resolvedFile.fileExt || path.extname(String(resolvedFile.fileName || '')) || '';
    const blindName = resolvedFile.blindFileName || buildBlindFileName({
      blindCode: examStudent.blindCode,
      questionStt: 1,
      ext,
      isWholeExam: isWholeExamDownload,
      fileIndex: isWholeExamDownload && totalFilesInGroup > 1 ? matchedIdx + 1 : 0,
    });
    const downloadName = isOwner || isIdentityRevealed
      ? (resolvedFile.fileName || blindName)
      : blindName;

    const safeAsciiName = downloadName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
    const encodedUtf8Name = encodeURIComponent(downloadName);

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeAsciiName}"; filename*=UTF-8''${encodedUtf8Name}`
    );
    res.setHeader('X-Submission-SHA256', currentSha256);
    res.setHeader('X-Integrity-Verified', String(integrityVerified));
    res.setHeader('X-Filename-Masked', String(!isOwner && !isIdentityRevealed));

    return fs.createReadStream(fullPath).pipe(res);
  } catch (error) {
    console.error('Lỗi downloadSubmissionFile:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * [DELETE] /api/exam/submission-files/:examStudentId/:questionId/:fileId
 * Gỡ 1 tệp đã đính kèm (hỗ trợ gỡ từng tệp rời trong chế độ WHOLE_EXAM kiểu Google Classroom)
 * và xóa tệp vật lý cũ trên đĩa ngay khi DB cập nhật xong.
 */
exports.deleteSubmissionFile = async (req, res) => {
  try {
    const { examStudentId, questionId, fileId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(String(examStudentId)) || !questionId || !fileId) {
      return res.status(400).json({ success: false, message: 'Tham số xóa tệp không hợp lệ!' });
    }

    const examStudent = await ExamStudent.findById(examStudentId).populate(['session', 'student']);
    if (!examStudent || !examStudent.session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bài thi của thí sinh!' });
    }

    if (!verifyCandidateOwnership(req.user, examStudent, { allowStaff: false })) {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền gỡ tệp của thí sinh khác!' });
    }

    if (!['IN_EXAM', 'SUSPICIOUS'].includes(examStudent.status)) {
      return res.status(403).json({ success: false, message: 'Bài thi đã nộp hoặc đã bị khóa, không thể gỡ tệp!' });
    }

    const session = examStudent.session;
    const startTime = session.startTime ? new Date(session.startTime) : new Date();
    const candidateEnd = computeCandidateEndTime(session, examStudent, startTime);
    if (Date.now() > candidateEnd.getTime() + 60_000) {
      return res.status(403).json({ success: false, message: 'Đã hết thời gian làm bài!' });
    }

    const submission = await ExamSubmission.findOne({ examStudent: examStudent._id });
    if (!submission) {
      return res.json({ success: true, data: { files: [] } });
    }

    const key = String(questionId);
    const prevAnswer = submission.answers?.get ? submission.answers.get(key) : submission.answers?.[key];
    if (!prevAnswer || typeof prevAnswer !== 'object') {
      return res.json({ success: true, data: { files: [] } });
    }

    let removedStoragePath = null;
    if (key === WHOLE_EXAM_FILE_KEY) {
      const existingFiles = normalizeWholeExamFiles(prevAnswer);
      const target = existingFiles.find((f) => String(f.fileId) === String(fileId));
      if (!target) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy tệp cần gỡ!' });
      }
      removedStoragePath = target.storageName || null;
      const remaining = existingFiles
        .filter((f) => String(f.fileId) !== String(fileId))
        .map((f, idx, arr) => ({
          ...f,
          blindFileName: buildBlindFileName({
            blindCode: examStudent.blindCode,
            questionStt: 0,
            ext: f.fileExt || path.extname(String(f.fileName || '')).toLowerCase(),
            isWholeExam: true,
            fileIndex: arr.length > 1 ? idx + 1 : 0,
          }),
        }));

      if (remaining.length === 0) {
        submission.answers.delete(WHOLE_EXAM_FILE_KEY);
      } else {
        const first = remaining[0];
        submission.answers.set(WHOLE_EXAM_FILE_KEY, {
          isWholeExam: true,
          files: remaining,
          storageName: first.storageName,
          fileUrl: first.fileUrl,
          fileName: first.fileName,
          blindFileName: first.blindFileName,
          fileExt: first.fileExt,
          fileSize: first.fileSize,
          mimeType: first.mimeType,
          sha256: first.sha256,
          filenameRuleMatched: remaining.every((f) => f.filenameRuleMatched !== false),
          archiveSummary: first.archiveSummary || null,
          uploadedAt: first.uploadedAt,
          scannedAt: first.scannedAt || first.uploadedAt,
        });
      }
      submission.markModified('answers');
      await submission.save();

      if (removedStoragePath) {
        const abs = resolveSafeSubmissionPath(removedStoragePath);
        if (abs) safeUnlinkFile(abs);
      }

      const publicFiles = remaining.map(({ storageName: _s, ...rest }) => rest);
      return res.json({
        success: true,
        message: 'Đã gỡ tệp khỏi bài làm!',
        data: { files: publicFiles },
      });
    }

    // Câu hỏi đơn lẻ
    removedStoragePath = prevAnswer.storageName || null;
    if (prevAnswer.text) {
      submission.answers.set(key, { text: prevAnswer.text });
    } else {
      submission.answers.delete(key);
    }
    submission.markModified('answers');
    await submission.save();

    if (removedStoragePath) {
      const abs = resolveSafeSubmissionPath(removedStoragePath);
      if (abs) safeUnlinkFile(abs);
    }

    return res.json({ success: true, message: 'Đã gỡ tệp đính kèm!', data: { files: [] } });
  } catch (error) {
    console.error('Lỗi deleteSubmissionFile:', error);
    return res.status(500).json({ success: false, message: error.message || 'Lỗi khi gỡ tệp bài làm!' });
  }
};

/**
 * [GET] /api/exam/sessions/:id/seb-config
 * Xuất tự động tệp cấu hình Safe Exam Browser (.seb XML) từ danh sách App & Web cho phép của ca thi
 */
exports.exportSessionSebConfig = async (req, res) => {
  try {
    const sessionId = req.params.id;
    if (!mongoose.Types.ObjectId.isValid(String(sessionId))) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_SESSION_ID',
        message: 'Mã định danh ca thi không hợp lệ!',
      });
    }
    const session = await ExamSession.findById(sessionId).lean();
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }
    const effectiveConfig = await resolveEffectiveSessionConfig(session);
    const origin =
      process.env.PUBLIC_APP_URL ||
      `${req.protocol}://${req.get('host')}`;
    const examUrl = `${String(origin).replace(/\/+$/, '')}/exam/take`;
    const xml = buildSebConfigXml({
      examUrl,
      sessionCode: session.code,
      allowedExternalApps: effectiveConfig.allowedExternalApps || [],
      prohibitedExternalApps: effectiveConfig.prohibitedExternalApps || [],
      allowedWebDomains: effectiveConfig.allowedWebDomains || [],
    });

    const filename = `ExamGuard_${String(session.code || 'SESSION').replace(/[^a-zA-Z0-9_-]/g, '_')}.seb`;
    res.setHeader('Content-Type', 'application/seb+xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(xml);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * [GET] /api/exam/sessions/:id/lockdown-kit
 * Lớp 1: Bộ khóa phòng máy (.zip) gồm AppLocker XML + PAC allowlist + script áp dụng/gỡ bỏ
 */
function getServerBaseUrl(req) {
  return String(process.env.PUBLIC_APP_URL || '').trim().replace(/\/+$/, '') || `${req.protocol}://${req.get('host')}`;
}

exports.exportLockdownKit = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id))) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_SESSION_ID',
        message: 'Mã định danh ca thi không hợp lệ!',
      });
    }
    const session = await ExamSession.findById(req.params.id).lean();
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }
    const effectiveConfig = await resolveEffectiveSessionConfig(session);
    const serverUrl = getServerBaseUrl(req);
    const pacUrl = `${serverUrl}/api/exam/sessions/${session._id}/allowlist.pac`;
    const buf = await buildLockdownKitZip({ session, effectiveConfig, serverUrl, pacUrl });
    const safeCode = String(session.code || 'SESSION').replace(/[^a-zA-Z0-9_-]/g, '_');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="ExamGuard_Lockdown_${safeCode}.zip"`);
    return res.send(buf);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * [GET] /api/exam/sessions/:id/allowlist.pac  (KHÔNG cần đăng nhập — proxy hệ thống không gửi JWT)
 * Chỉ chứa danh sách tên miền được phép (vốn đã hiển thị công khai cho thí sinh), không chứa bí mật.
 */
exports.exportAllowlistPac = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id))) {
      return res.status(400).type('text/plain').send('invalid session id');
    }
    const session = await ExamSession.findById(req.params.id).lean();
    if (!session) return res.status(404).type('text/plain').send('not found');
    const effectiveConfig = await resolveEffectiveSessionConfig(session);
    const pac = buildAllowlistPac({
      allowedWebDomains: effectiveConfig.allowedWebDomains || [],
      examServerUrl: getServerBaseUrl(req),
    });
    res.setHeader('Content-Type', 'application/x-ns-proxy-autoconfig; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return res.send(pac);
  } catch (error) {
    return res.status(500).type('text/plain').send(error.message);
  }
};

/**
 * [GET] /api/exam/storage-health
 * Báo cáo dung lượng ổ đĩa trống & thống kê thư mục bài nộp cho Admin/Giảng viên
 */
exports.getSubmissionStorageHealth = async (req, res) => {
  try {
    const [disk, dirStats] = await Promise.all([
      checkDiskCapacity(0),
      computeDirectoryStats(SUBMISSION_UPLOAD_DIR),
    ]);
    return res.json({
      success: true,
      data: {
        uploadDir: SUBMISSION_UPLOAD_DIR,
        systemMaxFileMB: SYSTEM_MAX_FILE_MB,
        disk,
        submissions: {
          fileCount: dirStats.fileCount,
          totalBytes: dirStats.totalBytes,
          totalMB: Math.round((dirStats.totalBytes / (1024 * 1024)) * 100) / 100,
        },
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
