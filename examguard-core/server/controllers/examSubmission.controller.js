/**
 * =========================================================================
 * EXAM SUBMISSION CONTROLLER (Tuân thủ Single Responsibility Principle - SRP)
 * Quản lý không gian làm bài của Thí sinh (Candidate Workspace), Zero-Knowledge
 * đề thi bảo mật, tự động lưu tiến độ, nộp bài & kích hoạt chấm tự động,
 * tra cứu bảng điểm và lịch thi cá nhân.
 * =========================================================================
 */

const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const ExamSubmission = require('../models/examSubmission.model');
const ExamPaper = require('../models/examPaper.model');
const ExamViolation = require('../models/examViolation.model');
const Student = require('../models/student.model');
const User = require('../models/user.model');
const examService = require('../services/exam.service');
const {
  resolveEffectiveSessionConfig,
  getGlobalProctorSettings,
  mergeSessionWithGlobalConfig,
} = require('../utils/proctorConfig.helper');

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
      // Tìm sinh viên theo User đăng nhập (nếu có)
      let studentFilter = {};
      if (req.user && req.user.email) {
        const StudentModel = mongoose.model('Student');
        const st = await StudentModel.findOne({ email: req.user.email });
        if (st) studentFilter = { student: st._id };
      }

      // Lấy toàn bộ các ca thi của thí sinh
      const candidates = await ExamStudent.find(studentFilter)
        .populate('session')
        .populate({ path: 'student', populate: { path: 'class' } });

      // Ưu tiên 1: Ca thi ĐANG DIỄN RA (chưa nộp bài và now nằm trong thời gian thi)
      const happeningCandidate = candidates.find(c => {
        if (!c.session || c.session.status === 'COMPLETED' || c.session.status === 'CANCELLED') return false;
        if (c.status === 'SUBMITTED') return false;
        const sStart = new Date(c.session.startTime);
        const sEnd = c.session.endTime ? new Date(c.session.endTime) : new Date(sStart.getTime() + (c.session.durationMinutes || 60) * 60000);
        return now.getTime() <= sEnd.getTime();
      });

      if (happeningCandidate) {
        examStudent = happeningCandidate;
      } else {
        // Ưu tiên 2: Ca thi SẮP DIỄN RA tiếp theo (UPCOMING)
        const upcomingCandidate = candidates
          .filter(c => {
            if (!c.session || c.session.status === 'COMPLETED' || c.session.status === 'CANCELLED') return false;
            if (c.status === 'SUBMITTED') return false;
            const sStart = new Date(c.session.startTime);
            return now.getTime() < sStart.getTime();
          })
          .sort((a, b) => new Date(a.session.startTime).getTime() - new Date(b.session.startTime).getTime())[0];

        if (upcomingCandidate) {
          examStudent = upcomingCandidate;
        } else {
          // Fallback: Lấy ca thi cập nhật gần nhất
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

    const session = await ExamSession.findById(examStudent.session._id)
      .populate('room')
      .populate('subject');
    const examPaper = await ExamPaper.findById(session.examPaper);

    if (!examPaper) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đề thi của ca này!' });
    }

    const startTime = session.startTime ? new Date(session.startTime) : new Date();
    const durationMinutes = (session.durationMinutes || 60) + (examStudent.extraTimeMinutes || 0);
    const durationMs = durationMinutes * 60 * 1000;
    const endTime = session.endTime ? new Date(session.endTime) : new Date(startTime.getTime() + durationMs);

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
          roomName: s.room?.name || 'Phòng P302',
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
      if (examStudent.status !== 'SUBMITTED') {
        examStudent.status = 'SUBMITTED';
        examStudent.submittedAt = now;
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
            roomName: session.room?.name || 'Phòng P302',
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
            roomName: session.room?.name || 'Phòng P302',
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
            roomName: session.room?.name || 'Phòng P302',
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
    let questionsPayload = examPaper.questions.map((q, idx) => {
      let safeGeometry = null;
      if (q.geometryData) {
        const gObj = typeof q.geometryData.toObject === 'function' ? q.geometryData.toObject() : { ...q.geometryData };
        const { expectedAnswer, proofGuidelines, ...restGeom } = gObj;
        safeGeometry = restGeom;
      }

      return {
        stt: q.stt || (idx + 1),
        _id: q._id,
        type: q.type,
        content: q.content,
        image: q.image,
        imageCaption: q.imageCaption || '',
        score: q.score,
        options: q.options || [],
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

    const hideOriginalFile = Boolean(examPaper.hideOriginalFileFromCandidate || examPaper.containsEmbeddedAnswers);

    // Cập nhật trạng thái bắt đầu làm nếu đã CHECKED_IN (hoặc ASSIGNED khi ca thi tắt Face Check-in)
    if (examStudent.status === 'CHECKED_IN' || (!requireCheckInEnabled && examStudent.status === 'ASSIGNED')) {
      examStudent.status = 'IN_EXAM';
      if (!examStudent.startedAt) examStudent.startedAt = new Date();
      if (incomingDeviceId && !examStudent.deviceSessionId) {
        examStudent.deviceSessionId = String(incomingDeviceId);
      }
      await examStudent.save();
    }

    // Lấy bài làm dở đã lưu trước đó nếu có
    const existingSubmission = await ExamSubmission.findOne({ examStudent: examStudent._id });

    return res.json({
      success: true,
      data: {
        todaySessions,
        nextSession,
        hasActiveExamNow,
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
          name: examStudent.student.fullName || examStudent.student.name || 'Lục Văn Sơn',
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
          roomName: session.room?.name || 'Phòng P302',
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

    const examStudent = await ExamStudent.findById(sessionStudentId);
    if (!examStudent) {
      return res.status(404).json({ success: false, message: 'Thí sinh không hợp lệ!' });
    }

    if (examStudent.status === 'SUBMITTED' || examStudent.status === 'SUSPENDED') {
      return res.status(400).json({ success: false, message: 'Bài thi đã nộp hoặc bị khóa!' });
    }

    let submission = await ExamSubmission.findOne({ examStudent: sessionStudentId });
    if (!submission) {
      submission = new ExamSubmission({
        examStudent: sessionStudentId,
        session: examStudent.session,
        student: examStudent.student,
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

const { emitMasterEventAsync } = require('../services/masterWebhook.service');

// Nộp bài thi & Kích hoạt Chấm Tự Động Trắc Nghiệm Tức Thì (Ủy quyền cho ExamService - SRP & Strategy Pattern)
exports.submitExam = async (req, res) => {
  try {
    const { sessionStudentId, answers } = req.body;
    const result = await examService.submitExam(sessionStudentId, answers);
    emitMasterEventAsync('exam.submitted', {
      sessionStudentId: String(sessionStudentId || ''),
      submittedAt: new Date().toISOString(),
      autoGradeScore: result?.autoGradeScore ?? result?.score ?? null,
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

    // Trích xuất thông tin user từ Token nếu có để nhận diện đúng danh tính sinh viên
    let currentUser = req.user;
    if (!currentUser) {
      const token = (req.headers.authorization && req.headers.authorization.split(' ')[1]) || req.cookies?.accessToken;
      if (token) {
        try {
          const decoded = jwt.verify(token, process.env.JWT_SECRET || 'examguard_default_secret');
          const userId = decoded?.id || decoded?.userId || decoded?._id;
          if (userId) {
            currentUser = await User.findById(userId).populate('role').populate('roles');
          }
        } catch (e) {
          try {
            const decoded = jwt.decode(token);
            const userId = decoded?.id || decoded?.userId || decoded?._id;
            if (userId) {
              currentUser = await User.findById(userId).populate('role').populate('roles');
            }
          } catch (err) {}
        }
      }
    }

    let examStudent;
    if (!sessionStudentId || sessionStudentId === 'fallback_student' || !mongoose.Types.ObjectId.isValid(sessionStudentId)) {
      // 1. Ưu tiên tìm ExamStudent của chính tài khoản đang đăng nhập
      if (currentUser) {
        const studentDoc = await Student.findOne({
          $or: [
            { userId: currentUser._id },
            { email: currentUser.email },
            { fullName: currentUser.fullName }
          ]
        });

        if (studentDoc) {
          examStudent = await ExamStudent.findOne({
            student: studentDoc._id,
            status: { $in: ['SUBMITTED', 'GRADED', 'ASSIGNED', 'IN_EXAM'] }
          })
          .sort({ updatedAt: -1 })
          .populate('session')
          .populate('student');
        }

        if (!examStudent) {
          examStudent = await ExamStudent.findOne({
            user: currentUser._id,
            status: { $in: ['SUBMITTED', 'GRADED', 'ASSIGNED', 'IN_EXAM'] }
          })
          .sort({ updatedAt: -1 })
          .populate('session')
          .populate('student');
        }
      }

      // 2. Fallback nếu không xác định được user
      if (!examStudent) {
        examStudent = await ExamStudent.findOne({ status: { $in: ['SUBMITTED', 'GRADED', 'ASSIGNED', 'IN_EXAM'] } })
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

    const sessionId = examStudent.session?._id || examStudent.session;
    const session = sessionId ? await ExamSession.findById(sessionId)
      .populate('subject', 'name courseCode')
      .populate('examPaper') : null;

    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi tương ứng!' });
    }

    // Kiểm tra quyền công bố hoặc quyền Giảng viên xem trước
    const isPublished = session.gradingStatus === 'PUBLISHED';
    const asLecturer = req.query.asLecturer === 'true' || (currentUser && ['teacher', 'admin', 'superadmin', 'giảng viên', 'quản trị viên'].includes((currentUser.role?.name || currentUser.role || '').toLowerCase()));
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

    // Lấy danh sách bảng điểm toàn ca thi (khi ca thi đã công bố kết quả)
    let classGradebook = [];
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
    let studentId = req.query.studentId;
    const queryEmail = req.query.email;
    const queryCode = req.query.studentCode;

    // Trích xuất danh tính user từ JWT Token nếu có trong Authorization header hoặc cookie
    let currentUser = req.user;
    if (!currentUser) {
      const token = (req.headers.authorization && req.headers.authorization.split(' ')[1]) || req.cookies?.accessToken;
      if (token) {
        try {
          const decoded = jwt.verify(token, process.env.JWT_SECRET || 'examguard_default_secret');
          const userId = decoded?.id || decoded?.userId || decoded?._id;
          if (userId) {
            currentUser = await User.findById(userId);
          }
        } catch (e) {
          try {
            const decoded = jwt.decode(token);
            const userId = decoded?.id || decoded?.userId || decoded?._id;
            if (userId) {
              currentUser = await User.findById(userId);
            }
          } catch (err) {}
        }
      }
    }

    if (!studentId) {
      const StudentModel = mongoose.model('Student');
      const searchCriteria = [];
      if (queryEmail && queryEmail !== 'undefined') searchCriteria.push({ email: queryEmail });
      if (queryCode && queryCode !== 'undefined') searchCriteria.push({ studentCode: queryCode });
      if (currentUser?.email) searchCriteria.push({ email: currentUser.email });
      if (currentUser?._id) searchCriteria.push({ userId: currentUser._id });
      if (currentUser?.fullName) searchCriteria.push({ fullName: currentUser.fullName });

      if (searchCriteria.length > 0) {
        const st = await StudentModel.findOne({ $or: searchCriteria });
        if (st) studentId = st._id;
      }

      // Fallback bảo vệ: Nếu là sinh viên mặc định (ví dụ Lục Văn Sơn)
      if (!studentId) {
        const defaultStudent = await StudentModel.findOne({ fullName: /Lục Văn Sơn/i });
        if (defaultStudent) studentId = defaultStudent._id;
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
          roomName: s.room?.name || 'Phòng P302',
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
      nextUpcomingSession,
      sessions: formattedSessions
    });
  } catch (error) {
    console.error('Lỗi getStudentExamSchedule:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};
