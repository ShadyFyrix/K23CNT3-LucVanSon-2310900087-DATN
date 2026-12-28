const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const jwtConfig = require('../configs/jwt');
const { timingSafeCompare } = require('../configs/envValidator');
const ExamSession = require('../models/examSession.model');
const ExamRoom = require('../models/examRoom.model');
const ExamStudent = require('../models/examStudent.model');
const ExamViolation = require('../models/examViolation.model');
const AiPoseSurveillanceLog = require('../models/aiPoseSurveillanceLog.model');
const Course = require('../models/course.model');
const Student = require('../models/student.model');
const Teacher = require('../models/teacher.model');
const User = require('../models/user.model');
const faceAiService = require('../services/faceAi.service');
const surveillanceService = require('../services/surveillance.service');
const socketService = require('../services/socket.service');

const VALID_POSTURE_STATES = new Set([
  'NORMAL_SITTING',
  'STANDING',
  'ABSENT',
  'COLLAPSE',
  'IRREGULAR_POSTURE',
  'TURN_SIDE',
  'HAND_RAISE',
  'HEAD_DOWN',
  'PHONE_DETECTED',
  'BOOK_DETECTED',
  'CROWDING_DETECTED',
  'PROLONGED_IMMOBILITY',
  'UNKNOWN',
]);

function normalizePostureState(eventType) {
  const cleaned = String(eventType || '').replace(/^POSTURE_/, '').toUpperCase();
  return VALID_POSTURE_STATES.has(cleaned) ? cleaned : 'UNKNOWN';
}

function resolveUploadRoot() {
  const raw = process.env.UPLOAD_DIR;
  if (!raw) return path.join(__dirname, '..', '..', 'uploads');
  return path.isAbsolute(raw) ? raw : path.resolve(__dirname, '..', '..', raw);
}

function saveEvidenceImage(bufferOrBase64, prefix = 'evidence') {
  try {
    if (!bufferOrBase64) return '';
    let buf = null;
    if (Buffer.isBuffer(bufferOrBase64)) {
      buf = bufferOrBase64;
    } else if (typeof bufferOrBase64 === 'string' && bufferOrBase64.trim()) {
      const cleaned = bufferOrBase64.includes(',') ? bufferOrBase64.split(',')[1] : bufferOrBase64;
      buf = Buffer.from(cleaned, 'base64');
    }
    if (!buf || buf.length < 100) return '';

    const dir = path.join(resolveUploadRoot(), 'violations');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const safePrefix = String(prefix || 'evidence').replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `${safePrefix}_${Date.now()}_${Math.round(Math.random() * 1e4)}.jpg`;
    fs.writeFileSync(path.join(dir, filename), buf);
    return `/uploads/violations/${filename}`;
  } catch (err) {
    console.warn('saveEvidenceImage error:', err.message);
    return '';
  }
}

function maskStreamUrl(url) {
  if (!url) return '';
  return String(url).replace(/(rtsps?:\/\/)([^:@/]+):([^@/]+)@/i, '$1***:***@');
}

/**
 * =========================================================================
 * PROCTOR CONTROLLER — GIÁM SÁT REALTIME, FACE AI & XỬ LÝ GIÁM THỊ ĐI LẠI
 * Nâng cấp Tuân thủ Section 13 của SYSTEM_BLUEPRINT.md
 * Hỗ trợ Socket.IO Realtime, Debounce vi phạm 30s, Phân loại Severity
 * =========================================================================
 */

const proctorService = require('../services/proctor.service');
const ProctorSetting = require('../models/proctorSetting.model');
const { verifyCandidateOwnership, isStaffOrAdminUser, isExamOfficeUser, isUserAssignedToSession } = require('../middlewares/examAuth.middleware');
const lockdownRuntime = require('../services/lockdownRuntime.service');
const {
  DEFAULT_PROCTOR_SETTINGS,
  sanitizeProctorSettingsPayload,
  getGlobalProctorSettings,
  invalidateProctorSettingsCache,
  resolveEffectiveSessionConfig,
  getPenaltyForEvent,
} = require('../utils/proctorConfig.helper');

// 1. Lấy trạng thái Realtime Phòng thi (Sơ đồ bàn, thí sinh & vi phạm)
exports.getLiveRoomState = async (req, res) => {
  try {
    const data = await proctorService.getLiveRoomState(req.params.sessionId, req.user);
    return res.json({ success: true, data });
  } catch (error) {
    const status = error.status || (error.name === 'CastError' ? 400 : 500);
    return res.status(status).json({
      success: false,
      code: error.code || (status === 400 ? 'INVALID_SESSION_ID' : 'LIVE_ROOM_ERROR'),
      message: error.message
    });
  }
};

// 2. Nhận frame từ camera thí sinh & Phân tích AI (Xác thực Giám thị vs Người lạ & Debounce)
exports.inspectCameraFrame = async (req, res) => {
  try {
    const { sessionStudentId } = req.body;
    const file = req.file;

    if (!file || !file.buffer || file.buffer.length === 0) {
      return res.status(400).json({
        success: false,
        code: 'MISSING_FRAME',
        message: 'Thiếu dữ liệu khung hình camera để phân tích!'
      });
    }

    const examStudent = await ExamStudent.findById(sessionStudentId)
      .populate('session')
      .populate('student');

    if (!examStudent) {
      return res.status(404).json({ success: false, message: 'Thí sinh không tồn tại!' });
    }

    if (req.user && !verifyCandidateOwnership(req.user, examStudent, { allowStaff: true })) {
      return res.status(403).json({
        success: false,
        message: 'Truy cập bị từ chối: Bạn không có quyền gửi khung hình cho thí sinh khác!'
      });
    }

    if (['SUBMITTED', 'COMPLETED', 'SUSPENDED', 'ABSENT'].includes(examStudent.status)) {
      return res.json({
        success: true,
        skipped: true,
        status: examStudent.status,
        trustScore: examStudent.trustScore,
        message: 'Thí sinh đã kết thúc hoặc bị đình chỉ thi.'
      });
    }

    // Ghi nhận nhịp heartbeat khung hình camera hợp lệ (dùng cho Camera Telemetry Watchdog)
    examStudent.lastProctorFrameAt = new Date();
    let countersDirty = true;

    // Kiểm tra Proctor Override: Nếu Giám thị đang đứng tại bàn trong khoảng thời gian override -> Miễn trừ AI
    if (examStudent.proctorOverrideUntil && new Date(examStudent.proctorOverrideUntil) > new Date()) {
      await examStudent.save();
      return res.json({
        success: true,
        proctorOverrideActive: true,
        trustScore: examStudent.trustScore,
        message: 'Bàn đang được Giám thị kiểm tra trực tiếp (Proctor Override Active).'
      });
    }

    const session = await ExamSession.findById(examStudent.session?._id || examStudent.session)
      .populate('proctor1', '_id email username')
      .populate('proctor2', '_id email username')
      .populate('inspector', '_id email username');

    const config = await resolveEffectiveSessionConfig(session);
    const monitorMode = examStudent.biometricMonitorMode || 'KYC_1_TO_1';

    // Nếu Giám thị Force Check-in với chế độ MANUAL_PROCTOR_ONLY (hỏng webcam) -> Miễn AI hình ảnh
    if (monitorMode === 'MANUAL_PROCTOR_ONLY') {
      return res.json({
        success: true,
        skipped: true,
        monitorMode,
        trustScore: examStudent.trustScore,
        message: 'Bàn thi đang giám sát thủ công qua Giám thị (MANUAL_PROCTOR_ONLY).'
      });
    }

    let detectedEvent = null;
    let severity = 'LOW';
    let penalty = 0;
    let isProctorPresence = false;
    let proctorName = '';
    let aiMetadata = { biometricMonitorMode: monitorMode };
    let earlyWarning = null;

    const student = examStudent.student;
    const candidateIds = [
      student?.studentCode,
      student?._id ? student._id.toString() : null,
      student?.userId ? student.userId.toString() : null,
      student?.email,
    ].filter(Boolean);

    const isAtHomeMode = session?.examType === 'ONLINE_EXAM' || session?.examType === 'ONLINE_QUIZ';
    const useStaffWhitelist = config.enableStaffWhitelist !== false && !isAtHomeMode;
    const staffIds = useStaffWhitelist
      ? [
          session?.proctor1?._id?.toString(),
          session?.proctor1?.email,
          session?.proctor2?._id?.toString(),
          session?.proctor2?.email,
          session?.inspector?._id?.toString(),
          session?.inspector?.email,
        ].filter(Boolean)
      : [];

    const enableLiveness = config.enableLivenessCheck !== false && config.livenessMode !== 'OFF';
    const enablePose = config.enableHeadPoseTracking !== false;
    const enableOcclusion = config.enableFaceOcclusionCheck !== false;
    const enableEyeGaze = config.enableEyeGazeTracking !== false;
    const enableFaceVerify =
      config.enableContinuousFaceVerify !== false &&
      (monitorMode === 'KYC_1_TO_1' || monitorMode === 'SESSION_ANCHOR_1_TO_1');
    const anchorEmbedding =
      monitorMode === 'SESSION_ANCHOR_1_TO_1' && Array.isArray(examStudent.sessionAnchorEmbedding)
        ? examStudent.sessionAnchorEmbedding
        : null;

    if (file) {
      try {
        const aiTasks = [
          faceAiService.inspectProctorFrame(file.buffer, student?.studentCode, file.originalname, {
            candidateIds,
            staffIds,
            deploymentMode: session?.examType || 'LAB_PC',
            enableLiveness,
            livenessMode: config.livenessMode || 'OPENCV_MULTICUE',
            enablePose,
            enableFaceVerify,
            enableOcclusion,
            enableEyeGaze,
            configOverrides: {
              continuousVerifyThreshold: config.continuousVerifyThreshold,
              impersonationAlertThreshold: config.impersonationAlertThreshold,
              livenessThreshold: config.livenessThreshold,
              yawSafeDeg: config.yawSafeDeg,
              yawSuspiciousDeg: config.yawSuspiciousDeg,
              pitchLookDownDeg: config.pitchLookDownDeg,
              pitchPhoneDownDeg: config.pitchPhoneDownDeg,
              occlusionAsymmetryThreshold: config.occlusionAsymmetryThreshold,
              gazeHorizontalThreshold: config.gazeHorizontalThreshold,
              gazeVerticalDownThreshold: config.gazeVerticalDownThreshold,
              minSecondaryFaceRatioRoom: config.minSecondaryFaceRatioRoom,
              minSecondaryFaceRatioHome: config.minSecondaryFaceRatioHome,
            },
            anchorEmbedding,
          }),
        ];

        // Chỉ gọi YOLO11 ONNX trên frame webcam khi giảng viên bật enableYoloForWebcam (skip_webhook=true tránh phạt kép)
        if (config.enableYoloForWebcam === true) {
          aiTasks.push(
            surveillanceService.inspectCandidateFrame(
              file.buffer,
              sessionStudentId,
              file.originalname || 'frame.jpg',
              { skipWebhook: true }
            )
          );
        }

        const settled = await Promise.allSettled(aiTasks);
        const faceSettled = settled[0];
        const survSettled = settled[1] || null;

        const proctorAnalysis = faceSettled.status === 'fulfilled' ? faceSettled.value : null;
        const survAnalysis = survSettled && survSettled.status === 'fulfilled' ? survSettled.value : null;

        if (proctorAnalysis) {
          aiMetadata = {
            ...aiMetadata,
            ...(proctorAnalysis.result || {}),
            multiFaceFilter: proctorAnalysis.multi_face_filter || null,
            occlusion: proctorAnalysis.occlusion || null,
            eyeGaze: proctorAnalysis.eye_gaze || null,
          };
          const violations = proctorAnalysis.violations || [];
          severity = proctorAnalysis.severity || 'LOW';

          // Reset/tính toán NO_FACE theo ngưỡng liên tiếp (chống giật lag khung hình)
          if (violations.includes('NO_FACE') || !proctorAnalysis.face_detected) {
            examStudent.consecutiveNoFaceCount = (examStudent.consecutiveNoFaceCount || 0) + 1;
            examStudent.consecutiveImpersonationCount = 0;
            examStudent.consecutiveOccludedCount = 0;
            examStudent.consecutiveSpoofCount = 0;
            examStudent.consecutivePoseCount = 0;
            examStudent.consecutiveGazeCount = 0;
            examStudent.pendingMultiFaceSince = null;
            countersDirty = true;

            const noFaceLimit = config.consecutiveNoFaceLimit || 3;
            const confirmDelayMs = Math.max(1500, Number(config.violationConfirmDelaySec || 4) * 1000);
            if (examStudent.consecutiveNoFaceCount >= noFaceLimit) {
              detectedEvent = 'NO_FACE';
              penalty = getPenaltyForEvent(config, 'NO_FACE', 10);
              severity = 'MEDIUM';
              examStudent.consecutiveNoFaceCount = 0;
            } else {
              await examStudent.save();
              return res.json({
                success: true,
                detectedEvent: 'NO_FACE_WARNING',
                warningOnly: true,
                pendingConfirmation: true,
                retryAfterMs: confirmDelayMs,
                consecutiveCount: examStudent.consecutiveNoFaceCount,
                limit: noFaceLimit,
                trustScore: examStudent.trustScore,
                message: `Cảnh báo mất khuôn mặt (${examStudent.consecutiveNoFaceCount}/${noFaceLimit}), chưa trừ điểm.`
              });
            }
          } else {
            if (examStudent.consecutiveNoFaceCount > 0) {
              examStudent.consecutiveNoFaceCount = 0;
              countersDirty = true;
            }

            // Kiểm tra Stage 3 & 4 MULTIPLE_FACES: Thời gian xác nhận Admin cấu hình + Đối chiếu bạn nộp bài trong 30s
            const mfConfirmSec = Math.max(2, Number(config.multiFaceConfirmSec || 4));
            const mfConfirmMs = mfConfirmSec * 1000;
            if (violations.includes('MULTIPLE_FACES')) {
              if (config.enableMultipleFacesFilter !== false) {
                if (!examStudent.pendingMultiFaceSince) {
                  examStudent.pendingMultiFaceSince = new Date();
                  await examStudent.save();
                  return res.json({
                    success: true,
                    detectedEvent: 'NORMAL',
                    pendingMultiFaceConfirm: true,
                    retryAfterMs: mfConfirmMs + 400,
                    trustScore: examStudent.trustScore,
                    message: `Phát hiện người thứ 2 tạm thời, đang xác nhận lại sau ${mfConfirmSec}s để loại trừ người đi ngang.`
                  });
                }

                const elapsedMs = Date.now() - new Date(examStudent.pendingMultiFaceSince).getTime();
                if (elapsedMs < mfConfirmMs) {
                  return res.json({
                    success: true,
                    detectedEvent: 'NORMAL',
                    pendingMultiFaceConfirm: true,
                    retryAfterMs: Math.max(1500, mfConfirmMs + 250 - elapsedMs),
                    trustScore: examStudent.trustScore,
                  });
                }

                // Tồn tại >= 4s -> Kiểm tra Stage 4 xem có sinh viên vừa nộp bài trong 30s qua không
                const thirtySecAgo = new Date(Date.now() - 30 * 1000);
                const recentPeerSubmits = session?._id
                  ? await ExamStudent.countDocuments({
                      session: session._id,
                      _id: { $ne: examStudent._id },
                      submittedAt: { $gte: thirtySecAgo },
                    })
                  : 0;

                if (recentPeerSubmits > 0) {
                  aiMetadata.contextHint = 'RECENT_PEER_SUBMISSION_IN_ROOM';
                  aiMetadata.recentPeerSubmits = recentPeerSubmits;
                }
                examStudent.pendingMultiFaceSince = null;
                countersDirty = true;
              }

              detectedEvent = 'MULTIPLE_FACES';
              penalty = getPenaltyForEvent(config, 'MULTIPLE_FACES', 15);
              severity = 'HIGH';
            } else {
              if (examStudent.pendingMultiFaceSince) {
                examStudent.pendingMultiFaceSince = null;
                countersDirty = true;
              }
              if ((proctorAnalysis.multi_face_filter?.matched_staff_faces || 0) > 0) {
                detectedEvent = 'PROCTOR_INSPECTION';
                penalty = 0;
                severity = 'NONE';
                isProctorPresence = true;
                proctorName = 'Giám thị (Staff Whitelist)';
              }
            }

            // Kiểm tra Thi hộ (Impersonation), Giả mạo Liveness (Spoof) & Che mặt / Tay che mặt (Face Occluded)
            const yoloHandNearFace = Boolean(survAnalysis?.hand_near_face);
            const hasOcclusion = Boolean(
              enableOcclusion &&
              (violations.includes('FACE_OCCLUDED') || proctorAnalysis.face_occluded || yoloHandNearFace)
            );
            const hasSpoof = Boolean(enableLiveness && violations.includes('SPOOF_DETECTED'));

            if (!detectedEvent) {
              if (violations.includes('IMPERSONATION_DETECTED')) {
                examStudent.consecutiveImpersonationCount = (examStudent.consecutiveImpersonationCount || 0) + 1;
                examStudent.consecutiveOccludedCount = 0;
                examStudent.consecutiveSpoofCount = 0;
                countersDirty = true;
                const impLimit = config.consecutiveImpersonationLimit || 2;
                if (examStudent.consecutiveImpersonationCount >= impLimit) {
                  detectedEvent = 'IMPERSONATION_DETECTED';
                  penalty = getPenaltyForEvent(config, 'IMPERSONATION_DETECTED', 50);
                  severity = 'CRITICAL';
                  examStudent.consecutiveImpersonationCount = 0;
                } else {
                  earlyWarning = {
                    detectedEvent: 'IMPERSONATION_WARNING',
                    message: `Khuôn mặt chưa khớp rõ với hồ sơ gốc (${examStudent.consecutiveImpersonationCount}/${impLimit}). Vui lòng nhìn thẳng vào camera!`
                  };
                }
              } else if (hasSpoof) {
                examStudent.consecutiveSpoofCount = (examStudent.consecutiveSpoofCount || 0) + 1;
                examStudent.consecutiveImpersonationCount = 0;
                examStudent.consecutiveOccludedCount = 0;
                countersDirty = true;
                const spoofLimit = config.consecutiveSpoofLimit || 2;
                if (examStudent.consecutiveSpoofCount >= spoofLimit) {
                  detectedEvent = 'SPOOF_DETECTED';
                  penalty = getPenaltyForEvent(config, 'SPOOF_DETECTED', 30);
                  severity = 'CRITICAL';
                  examStudent.consecutiveSpoofCount = 0;
                } else {
                  earlyWarning = {
                    detectedEvent: 'SPOOF_WARNING',
                    message: `Cảnh báo Liveness: vui lòng giữ ánh sáng tự nhiên và không đưa ảnh/màn hình trước camera (${examStudent.consecutiveSpoofCount}/${spoofLimit}).`
                  };
                }
              } else if (hasOcclusion) {
                examStudent.consecutiveOccludedCount = (examStudent.consecutiveOccludedCount || 0) + 1;
                examStudent.consecutiveImpersonationCount = 0;
                examStudent.consecutiveSpoofCount = 0;
                countersDirty = true;
                const occLimit = config.consecutiveOccludedLimit || 2;
                if (yoloHandNearFace) aiMetadata.handNearFace = true;
                if (examStudent.consecutiveOccludedCount >= occLimit) {
                  detectedEvent = 'FACE_OCCLUDED';
                  penalty = getPenaltyForEvent(config, 'FACE_OCCLUDED', 5);
                  severity = 'MEDIUM';
                  examStudent.consecutiveOccludedCount = 0;
                } else {
                  earlyWarning = {
                    detectedEvent: 'FACE_OCCLUDED_WARNING',
                    message: `Nhắc nhở: phát hiện có vật/tay che khuôn mặt (${examStudent.consecutiveOccludedCount}/${occLimit}). Vui lòng để lộ rõ mặt, chưa trừ điểm.`
                  };
                }
              } else if (
                config.enableEarphoneDetection !== false &&
                (violations.includes('EARPHONE_DETECTED') || proctorAnalysis.ear_accessory?.detected)
              ) {
                examStudent.consecutiveOccludedCount = (examStudent.consecutiveOccludedCount || 0) + 1;
                countersDirty = true;
                const earLimit = config.consecutiveEarphoneLimit || 2;
                aiMetadata.earAccessory = proctorAnalysis.ear_accessory || { detected: true };
                if (examStudent.consecutiveOccludedCount >= earLimit) {
                  detectedEvent = 'EARPHONE_DETECTED';
                  penalty = getPenaltyForEvent(config, 'EARPHONE_DETECTED', 10);
                  severity = 'MEDIUM';
                  examStudent.consecutiveOccludedCount = 0;
                } else {
                  earlyWarning = {
                    detectedEvent: 'EARPHONE_WARNING',
                    message: `Nhắc nhở: Camera AI nghi ngờ có tai nghe/thiết bị đeo vùng tai (${examStudent.consecutiveOccludedCount}/${earLimit}). Vui lòng tháo tai nghe nếu không phải bài thi Nghe.`
                  };
                }
              } else {
                if (
                  examStudent.consecutiveImpersonationCount > 0 ||
                  examStudent.consecutiveOccludedCount > 0 ||
                  examStudent.consecutiveSpoofCount > 0
                ) {
                  examStudent.consecutiveImpersonationCount = 0;
                  examStudent.consecutiveOccludedCount = 0;
                  examStudent.consecutiveSpoofCount = 0;
                  countersDirty = true;
                }
              }
            }

            // Kiểm tra Tư thế 3D (HEAD_POSE_PHONE / SUSPICIOUS_SIDE / LOOK_AWAY) & Ánh nhìn Con ngươi (EYE_GAZE_AWAY) theo bộ đếm liên tiếp
            if (!detectedEvent) {
              const poseViolation = violations.includes('HEAD_POSE_PHONE')
                ? 'HEAD_POSE_PHONE'
                : violations.includes('SUSPICIOUS_SIDE')
                ? 'SUSPICIOUS_SIDE'
                : violations.includes('LOOK_AWAY')
                ? 'LOOK_AWAY'
                : null;

              if (poseViolation && enablePose) {
                examStudent.consecutivePoseCount = (examStudent.consecutivePoseCount || 0) + 1;
                examStudent.consecutiveGazeCount = 0;
                countersDirty = true;
                const poseLimit = config.consecutivePoseLimit || 2;
                if (examStudent.consecutivePoseCount >= poseLimit) {
                  // Chỉ nâng lên PHONE_DETECTED (-20đ) nếu YOLO thực sự thấy điện thoại; ngược lại giữ HEAD_POSE_PHONE (-10đ)
                  if (poseViolation === 'HEAD_POSE_PHONE' && survAnalysis?.phone_detected) {
                    detectedEvent = 'PHONE_DETECTED';
                    penalty = getPenaltyForEvent(config, 'PHONE_DETECTED', 20);
                    severity = 'HIGH';
                  } else {
                    detectedEvent = poseViolation;
                    penalty = getPenaltyForEvent(
                      config,
                      poseViolation,
                      poseViolation === 'LOOK_AWAY' ? 5 : 10
                    );
                    severity = poseViolation === 'LOOK_AWAY' ? 'LOW' : 'MEDIUM';
                  }
                  examStudent.consecutivePoseCount = 0;
                } else if (!earlyWarning) {
                  earlyWarning = {
                    detectedEvent: 'POSE_WARNING',
                    message:
                      poseViolation === 'HEAD_POSE_PHONE'
                        ? `Nhắc nhở: bạn đang cúi đầu quá sâu (${examStudent.consecutivePoseCount}/${poseLimit}). Vui lòng nhìn thẳng vào màn hình, chưa trừ điểm.`
                        : `Nhắc nhở: bạn đang quay đầu lệch khỏi màn hình (${examStudent.consecutivePoseCount}/${poseLimit}). Vui lòng tập trung làm bài, chưa trừ điểm.`
                  };
                }
              } else if (
                config.enableEarphoneDetection !== false &&
                (violations.includes('EARPHONE_DETECTED') || proctorAnalysis.ear_accessory?.detected)
              ) {
                examStudent.consecutiveOccludedCount = (examStudent.consecutiveOccludedCount || 0) + 1;
                countersDirty = true;
                const earLimit = config.consecutiveEarphoneLimit || 2;
                aiMetadata.earAccessory = proctorAnalysis.ear_accessory || { detected: true };
                if (examStudent.consecutiveOccludedCount >= earLimit) {
                  detectedEvent = 'EARPHONE_DETECTED';
                  penalty = getPenaltyForEvent(config, 'EARPHONE_DETECTED', 10);
                  severity = 'MEDIUM';
                  examStudent.consecutiveOccludedCount = 0;
                } else {
                  earlyWarning = {
                    detectedEvent: 'EARPHONE_WARNING',
                    message: `Nhắc nhở: Camera AI nghi ngờ có tai nghe/thiết bị đeo vùng tai (${examStudent.consecutiveOccludedCount}/${earLimit}). Vui lòng tháo tai nghe nếu không phải bài thi Nghe.`
                  };
                }
              } else {
                if (examStudent.consecutivePoseCount > 0) {
                  examStudent.consecutivePoseCount = 0;
                  countersDirty = true;
                }

                if (enableEyeGaze && violations.includes('EYE_GAZE_AWAY')) {
                  examStudent.consecutiveGazeCount = (examStudent.consecutiveGazeCount || 0) + 1;
                  countersDirty = true;
                  const gazeLimit = config.consecutiveGazeLimit || 2;
                  if (examStudent.consecutiveGazeCount >= gazeLimit) {
                    detectedEvent = 'EYE_GAZE_AWAY';
                    penalty = getPenaltyForEvent(config, 'EYE_GAZE_AWAY', 5);
                    severity = 'LOW';
                    examStudent.consecutiveGazeCount = 0;
                  } else if (!earlyWarning) {
                    const dir = proctorAnalysis.eye_gaze?.direction || '';
                    earlyWarning = {
                      detectedEvent: 'EYE_GAZE_WARNING',
                      message: `Nhắc nhở ánh nhìn (${dir}): vui lòng nhìn vào màn hình làm bài (${examStudent.consecutiveGazeCount}/${gazeLimit}), chưa trừ điểm.`
                    };
                  }
                } else if (examStudent.consecutiveGazeCount > 0) {
                  examStudent.consecutiveGazeCount = 0;
                  countersDirty = true;
                }
              }
            }
          }
        } else {
          // Fallback sang detectPose nếu inspectProctorFrame lỗi
          try {
            const poseData = await faceAiService.detectPose(file.buffer, file.originalname);

            if (!poseData || !poseData.faces || poseData.faces.length === 0) {
              examStudent.consecutiveNoFaceCount = (examStudent.consecutiveNoFaceCount || 0) + 1;
              countersDirty = true;
              if (examStudent.consecutiveNoFaceCount >= (config.consecutiveNoFaceLimit || 3)) {
                detectedEvent = 'NO_FACE';
                penalty = getPenaltyForEvent(config, 'NO_FACE', 10);
                severity = 'MEDIUM';
                examStudent.consecutiveNoFaceCount = 0;
              }
            } else if (poseData.faces.length > 1) {
              detectedEvent = 'MULTIPLE_FACES';
              penalty = getPenaltyForEvent(config, 'MULTIPLE_FACES', 15);
              severity = 'HIGH';
            } else if (enablePose) {
              examStudent.consecutiveNoFaceCount = 0;
              const face = poseData.faces[0];
              const yaw = Math.abs(face.yaw || 0);
              const pitch = Math.abs(face.pitch || 0);

              if (yaw > 28 || pitch > 25) {
                examStudent.consecutivePoseCount = (examStudent.consecutivePoseCount || 0) + 1;
                countersDirty = true;
                if (examStudent.consecutivePoseCount >= (config.consecutivePoseLimit || 2)) {
                  detectedEvent = 'LOOK_AWAY';
                  penalty = getPenaltyForEvent(config, 'LOOK_AWAY', 5);
                  severity = 'LOW';
                  examStudent.consecutivePoseCount = 0;
                }
              }
            }
          } catch (poseErr) {
            console.warn('detectPose fallback failed:', poseErr.message);
          }
        }

        // Bổ sung phát hiện vật thể & tư thế từ YOLO11 ONNX CPU khi bật enableYoloForWebcam (đã tắt webhook để không phạt kép)
        if (survAnalysis && survAnalysis.success) {
          aiMetadata = {
            ...aiMetadata,
            postureState: survAnalysis.posture_state,
            engine: survAnalysis.engine,
            handNearFace: Boolean(survAnalysis.hand_near_face),
            detectedObjects: (survAnalysis.detected_objects || []).map((o) => o.label),
          };
          if (!detectedEvent || detectedEvent === 'NORMAL') {
            if (survAnalysis.phone_detected) {
              detectedEvent = 'PHONE_DETECTED';
              penalty = getPenaltyForEvent(config, 'PHONE_DETECTED', 20);
              severity = 'HIGH';
            } else if (survAnalysis.book_detected) {
              detectedEvent = 'BOOK_DETECTED';
              penalty = getPenaltyForEvent(config, 'BOOK_DETECTED', 10);
              severity = 'MEDIUM';
            } else if (survAnalysis.is_immobile) {
              detectedEvent = 'PROLONGED_IMMOBILITY';
              penalty = getPenaltyForEvent(config, 'PROLONGED_IMMOBILITY', 15);
              severity = 'HIGH';
            }
          }
        }
      } catch (aiErr) {
        console.warn('Inspect frame AI call error:', aiErr.message);
      }
    }

    // Nếu phát hiện Giám thị đi ngang qua (Staff Whitelist)
    if (detectedEvent === 'PROCTOR_INSPECTION') {
      if (countersDirty) await examStudent.save();
      return res.json({
        success: true,
        detectedEvent: 'PROCTOR_INSPECTION',
        severity: 'NONE',
        penalty: 0,
        isProctorPresence: true,
        proctorName,
        trustScore: examStudent.trustScore,
        message: 'Phát hiện Giám thị kiểm tra bàn (Miễn trừ phạt)'
      });
    }

    // Nếu có sự kiện vi phạm được phát hiện
    if (detectedEvent) {
      const wcCooldownSec = Math.max(5, Number(config.webcamViolationCooldownSec || 30));
      const cooldownAgo = new Date(Date.now() - wcCooldownSec * 1000);
      const recentDup = await ExamViolation.findOne({
        examStudent: examStudent._id,
        type: detectedEvent,
        createdAt: { $gte: cooldownAgo }
      });

      if (recentDup) {
        if (countersDirty) await examStudent.save();
        return res.json({
          success: true,
          detectedEvent,
          penalty: 0,
          severity,
          debounced: true,
          trustScore: examStudent.trustScore,
          message: `Vi phạm ${detectedEvent} đã được ghi nhận trong ${wcCooldownSec} giây gần nhất (Debounced).`
        });
      }

      const suspThresh = Number(config.suspiciousScoreThreshold || 50);
      const updatedStudent = await proctorService.applyAtomicTrustDelta(examStudent._id, {
        delta: -penalty,
        suspThresh,
        autoSuspendOnZero: config.autoSuspendOnZeroScore !== false,
        extraSet: {
          lastProctorFrameAt: examStudent.lastProctorFrameAt || new Date(),
          consecutiveNoFaceCount: examStudent.consecutiveNoFaceCount,
          consecutiveImpersonationCount: examStudent.consecutiveImpersonationCount,
          consecutiveOccludedCount: examStudent.consecutiveOccludedCount,
          consecutivePoseCount: examStudent.consecutivePoseCount,
          consecutiveGazeCount: examStudent.consecutiveGazeCount,
          consecutiveSpoofCount: examStudent.consecutiveSpoofCount,
          pendingMultiFaceSince: examStudent.pendingMultiFaceSince,
        },
      });
      const newScore = updatedStudent ? updatedStudent.trustScore : Math.max(0, (examStudent.trustScore ?? 100) - penalty);
      examStudent.trustScore = newScore;
      examStudent.status = updatedStudent ? updatedStudent.status : examStudent.status;

      const savedSnapshotUrl = file
        ? saveEvidenceImage(file.buffer, `cam_${examStudent.candidateCode || examStudent._id}`)
        : '';

      const violation = await ExamViolation.create({
        session: examStudent.session._id || examStudent.session,
        examStudent: examStudent._id,
        student: examStudent.student._id,
        type: detectedEvent,
        severity,
        penalty,
        isProctorPresence: false,
        proctorName: '',
        snapshotUrl: savedSnapshotUrl,
        source: 'CANDIDATE_WEBCAM',
        metadata: aiMetadata,
        timestamp: new Date()
      });

      const sessionIdStr = examStudent.session._id || examStudent.session;
      const violationPayload = {
        violationId: violation._id,
        examStudentId: examStudent._id,
        studentId: examStudent.student._id,
        candidateCode: examStudent.candidateCode,
        studentName: examStudent.student?.fullName || examStudent.student?.name || 'Thí sinh',
        seatRow: examStudent.seatRow,
        seatCol: examStudent.seatCol,
        type: detectedEvent,
        severity,
        penalty,
        newTrustScore: newScore,
        newStatus: examStudent.status,
        contextHint: aiMetadata.contextHint || null,
        snapshotUrl: violation.snapshotUrl,
        createdAt: violation.createdAt
      };

      socketService.emitViolation(sessionIdStr, violationPayload);
      socketService.emitStudentUpdate(sessionIdStr, {
        examStudentId: examStudent._id,
        candidateCode: examStudent.candidateCode,
        trustScore: newScore,
        status: examStudent.status,
        biometricMonitorMode: monitorMode,
      });

      if (examStudent.status === 'SUSPENDED') {
        socketService.emitRoomBroadcast(sessionIdStr, 'proctor:suspended', {
          examStudentId: examStudent._id,
          studentId: examStudent.student._id,
          reason: `Điểm uy tín giảm về 0 (${detectedEvent})`
        });
      }

      return res.json({
        success: true,
        detectedEvent,
        severity,
        penalty,
        isProctorPresence: false,
        trustScore: newScore,
        status: examStudent.status,
        contextHint: aiMetadata.contextHint || null,
        violationId: violation._id
      });
    }

    if (countersDirty) {
      await examStudent.save();
    }

    if (earlyWarning) {
      return res.json({
        success: true,
        detectedEvent: earlyWarning.detectedEvent,
        warningOnly: true,
        retryAfterMs: Math.max(1500, Number(config.violationConfirmDelaySec || 4) * 1000),
        severity: 'NONE',
        penalty: 0,
        trustScore: examStudent.trustScore,
        status: examStudent.status,
        message: earlyWarning.message,
      });
    }

    return res.json({
      success: true,
      detectedEvent: 'NORMAL',
      severity: 'NONE',
      penalty: 0,
      trustScore: examStudent.trustScore,
      status: examStudent.status,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 3. Giám thị gửi Cảnh báo nhắc nhở đến màn hình Thí sinh
exports.sendWarning = async (req, res) => {
  try {
    const { sessionStudentId, message } = req.body;

    const examStudent = await ExamStudent.findById(sessionStudentId).populate('student');
    if (!examStudent) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thí sinh!' });
    }

    const effWarnCfg = await getGlobalProctorSettings(false);
    const manualPenalty = getPenaltyForEvent(effWarnCfg, 'MANUAL_WARNING', 5);

    // Trừ điểm cảnh báo nguyên tử (Atomic) theo cấu hình Admin
    const updatedWarnStudent = await proctorService.applyAtomicTrustDelta(examStudent._id, {
      delta: -manualPenalty,
      suspThresh: Number(effWarnCfg.suspiciousScoreThreshold || 50),
      autoSuspendOnZero: effWarnCfg.autoSuspendOnZeroScore !== false,
    });
    if (updatedWarnStudent) {
      examStudent.trustScore = updatedWarnStudent.trustScore;
      examStudent.status = updatedWarnStudent.status;
    }

    const violation = await ExamViolation.create({
      session: examStudent.session,
      examStudent: examStudent._id,
      student: examStudent.student._id,
      type: 'MANUAL_WARNING',
      severity: 'MEDIUM',
      penalty: manualPenalty,
      metadata: { proctorMessage: message || 'Yêu cầu tập trung làm bài, nhìn thẳng vào màn hình.' }
    });

    const warningText = message || 'Yêu cầu tập trung làm bài, nhìn thẳng vào màn hình.';

    // Gửi trực tiếp tới thí sinh qua Socket.IO
    socketService.emitDirectWarning(examStudent.session, examStudent.student._id, {
      violationId: violation._id,
      message: warningText,
      penalty: manualPenalty,
      newTrustScore: examStudent.trustScore,
      timestamp: new Date()
    }, examStudent._id);

    // Cập nhật cho toàn bộ Giám thị
    socketService.emitStudentUpdate(examStudent.session, {
      examStudentId: examStudent._id,
      candidateCode: examStudent.candidateCode,
      trustScore: examStudent.trustScore
    });

    return res.json({
      success: true,
      message: `Đã gửi cảnh báo tới thí sinh ${examStudent.candidateCode}!`,
      trustScore: examStudent.trustScore
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 4. Giám thị Tạm dừng Giám sát Bàn (Proctor Override khi đứng kiểm tra)
exports.setProctorOverride = async (req, res) => {
  try {
    const { sessionStudentId, durationMinutes } = req.body;
    const globalCfg = await getGlobalProctorSettings(false);
    const minutes = Number(durationMinutes) || Number(globalCfg.proctorOverrideMinutes || 2);

    const examStudent = await ExamStudent.findById(sessionStudentId);
    if (!examStudent) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thí sinh!' });
    }
    if (['SUSPENDED', 'SUBMITTED', 'COMPLETED', 'ABSENT'].includes(examStudent.status)) {
      return res.status(409).json({
        success: false,
        code: examStudent.status === 'SUSPENDED' ? 'STUDENT_SUSPENDED' : 'EXAM_ALREADY_ENDED',
        message:
          examStudent.status === 'SUSPENDED'
            ? 'Không thể tạm dừng giám sát AI cho thí sinh đã bị đình chỉ thi!'
            : 'Không thể tạm dừng giám sát AI cho thí sinh đã nộp bài hoặc kết thúc thi!',
      });
    }

    const overrideUntil = new Date(Date.now() + minutes * 60 * 1000);
    if (
      typeof ExamStudent.findOneAndUpdate === 'function' &&
      (mongoose.connection.readyState === 1 || ExamStudent.findOneAndUpdate !== mongoose.Model.findOneAndUpdate)
    ) {
      const updated = await ExamStudent.findOneAndUpdate(
        { _id: examStudent._id, status: { $nin: ['SUSPENDED', 'SUBMITTED', 'COMPLETED', 'ABSENT'] } },
        { $set: { proctorOverrideUntil: overrideUntil } },
        { returnDocument: 'after' }
      );
      if (!updated) {
        return res.status(409).json({
          success: false,
          code: 'STUDENT_SUSPENDED',
          message: 'Không thể tạm dừng giám sát AI vì thí sinh vừa bị đình chỉ hoặc đã nộp bài!',
        });
      }
    } else {
      examStudent.proctorOverrideUntil = overrideUntil;
      await examStudent.save();
    }

    // Thông báo realtime cho UI giám thị
    socketService.emitRoomBroadcast(examStudent.session, 'proctor:override_update', {
      examStudentId: examStudent._id,
      candidateCode: examStudent.candidateCode,
      seatRow: examStudent.seatRow,
      seatCol: examStudent.seatCol,
      overrideUntil
    });

    return res.json({
      success: true,
      message: `Đã tạm dừng giám sát AI cho bàn ${examStudent.seatRow}-${examStudent.seatCol} trong ${minutes} phút.`,
      overrideUntil
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 5. Giám thị Cộng bù giờ (Extra Time) cho Thí sinh gặp sự cố mạng
exports.addExtraTime = async (req, res) => {
  try {
    const { sessionStudentId, extraMinutes, reason } = req.body;

    const examStudent = await ExamStudent.findById(sessionStudentId);
    if (!examStudent) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thí sinh!' });
    }
    if (['SUSPENDED', 'SUBMITTED', 'COMPLETED', 'ABSENT'].includes(examStudent.status)) {
      return res.status(409).json({
        success: false,
        code: examStudent.status === 'SUSPENDED' ? 'STUDENT_SUSPENDED' : 'EXAM_ALREADY_ENDED',
        message:
          examStudent.status === 'SUSPENDED'
            ? 'Không thể cộng bù giờ cho thí sinh đã bị đình chỉ thi!'
            : 'Không thể cộng bù giờ cho thí sinh đã nộp bài hoặc kết thúc thi!',
      });
    }

    const minutesToAdd = Math.max(1, Math.min(15, Number(extraMinutes) || 5));
    const currentExtra = Math.max(0, Number(examStudent.extraTimeMinutes) || 0);
    if (currentExtra >= 60) {
      return res.status(400).json({
        success: false,
        message: 'Thí sinh đã đạt giới hạn cộng bù giờ tối đa (60 phút) theo quy chế!'
      });
    }
    const appliedAdd = Math.min(minutesToAdd, 60 - currentExtra);
    const nextExtraTotal = currentExtra + appliedAdd;
    if (
      typeof ExamStudent.findOneAndUpdate === 'function' &&
      (mongoose.connection.readyState === 1 || ExamStudent.findOneAndUpdate !== mongoose.Model.findOneAndUpdate)
    ) {
      const updated = await ExamStudent.findOneAndUpdate(
        { _id: examStudent._id, status: { $nin: ['SUSPENDED', 'SUBMITTED', 'COMPLETED', 'ABSENT'] } },
        { $set: { extraTimeMinutes: nextExtraTotal } },
        { returnDocument: 'after' }
      );
      if (!updated) {
        return res.status(409).json({
          success: false,
          code: 'STUDENT_SUSPENDED',
          message: 'Không thể cộng bù giờ vì thí sinh vừa bị đình chỉ hoặc đã nộp bài!',
        });
      }
      examStudent.extraTimeMinutes = updated.extraTimeMinutes;
    } else {
      examStudent.extraTimeMinutes = nextExtraTotal;
      await examStudent.save();
    }

    socketService.emitRoomBroadcast(examStudent.session, 'student:extra_time', {
      examStudentId: examStudent._id,
      candidateCode: examStudent.candidateCode,
      extraMinutes: appliedAdd,
      totalExtraMinutes: examStudent.extraTimeMinutes,
      reason: reason || 'Sự cố đường truyền'
    });

    return res.json({
      success: true,
      message: `Đã cộng bù ${appliedAdd} phút làm bài cho thí sinh ${examStudent.candidateCode}.`,
      totalExtraMinutes: examStudent.extraTimeMinutes
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 6. Giám thị Bỏ qua Vi phạm Bắt nhầm (Dismiss Violation & Phục hồi điểm uy tín)
exports.dismissViolation = async (req, res) => {
  try {
    const { violationId, reason } = req.body;

    const violation = await ExamViolation.findById(violationId).populate('examStudent');
    if (!violation) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy vi phạm!' });
    }

    if (violation.isDismissed) {
      return res.json({ success: true, message: 'Vi phạm này đã được bỏ qua trước đó.' });
    }

    violation.isDismissed = true;
    violation.dismissReason = reason || 'Giám thị xác nhận bắt nhầm / không gian lận';
    await violation.save();

    // Khôi phục lại điểm uy tín nguyên tử (Atomic) và đồng bộ lại trạng thái làm bài (tự động mở khóa nếu bị AI trừ nhầm về 0)
    let unlocked = false;
    if (violation.examStudent) {
      const prevStatus = violation.examStudent.status;
      const effCfg = await getGlobalProctorSettings(false);
      const suspThresh = Number(effCfg.suspiciousScoreThreshold || 50);
      const updatedDismissStudent = await proctorService.applyAtomicTrustDelta(violation.examStudent._id, {
        delta: violation.penalty > 0 ? violation.penalty : 0,
        suspThresh,
        allowReopenFromSuspended: true,
      });
      if (updatedDismissStudent) {
        violation.examStudent.trustScore = updatedDismissStudent.trustScore;
        violation.examStudent.status = updatedDismissStudent.status;
        if (prevStatus === 'SUSPENDED' && updatedDismissStudent.status !== 'SUSPENDED') {
          unlocked = true;
        }
      }

      socketService.emitStudentUpdate(violation.session, {
        examStudentId: violation.examStudent._id,
        candidateCode: violation.examStudent.candidateCode,
        trustScore: violation.examStudent.trustScore,
        status: violation.examStudent.status,
        unlocked,
      });
    }

    socketService.emitRoomBroadcast(violation.session, 'proctor:violation_dismissed', {
      violationId: violation._id,
      examStudentId: violation.examStudent?._id,
      studentId: violation.student,
      newTrustScore: violation.examStudent ? violation.examStudent.trustScore : 100,
      newStatus: violation.examStudent ? violation.examStudent.status : 'IN_EXAM',
      unlocked,
    });

    return res.json({
      success: true,
      message: unlocked
        ? 'Đã hủy vi phạm, phục hồi điểm uy tín và mở khóa lại bài thi cho thí sinh.'
        : 'Đã hủy bỏ vi phạm và phục hồi điểm uy tín cho thí sinh.',
      newTrustScore: violation.examStudent ? violation.examStudent.trustScore : 100,
      newStatus: violation.examStudent ? violation.examStudent.status : 'IN_EXAM',
      unlocked,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 7. Giám thị Đình chỉ Thi (Suspend Candidate & Khóa bài làm)
exports.suspendCandidate = async (req, res) => {
  try {
    const { sessionStudentId, reason } = req.body;

    const examStudent = await ExamStudent.findById(sessionStudentId);
    if (!examStudent) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thí sinh!' });
    }

    examStudent.status = 'SUSPENDED';
    examStudent.trustScore = 0;
    examStudent.proctorOverrideUntil = null;
    examStudent.gradingNotes = `ĐÌNH CHỈ THI: ${reason || 'Vi phạm quy chế thi nghiêm trọng'}`;
    await examStudent.save();

    socketService.emitStudentUpdate(examStudent.session, {
      examStudentId: examStudent._id,
      studentId: examStudent.student,
      candidateCode: examStudent.candidateCode,
      trustScore: 0,
      status: 'SUSPENDED',
    });

    socketService.emitRoomBroadcast(examStudent.session, 'student:suspended', {
      examStudentId: examStudent._id,
      studentId: examStudent.student,
      candidateCode: examStudent.candidateCode,
      reason: reason || 'Vi phạm quy chế thi nghiêm trọng'
    });

    return res.json({
      success: true,
      message: `Đã đình chỉ thi và khóa bài làm của thí sinh ${examStudent.candidateCode}!`,
      status: 'SUSPENDED'
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 8. Ghi nhận vi phạm trình duyệt (Anti-Cheat Event: TAB_SWITCH, COPY_PASTE, DEVTOOLS, etc.)
// =========================================================================
// LỚP 3 & 4: GIÁM SÁT MÀN HÌNH (SNAPSHOT) & AGENT TIẾN TRÌNH
// =========================================================================
const AGENT_REPORT_INTERVAL_SEC = 15;
const AGENT_SCRIPT_PATH = path.join(__dirname, '..', 'assets', 'agent', 'ExamGuardAgent.ps1');
const ACTIVE_CANDIDATE_STATUSES = ['CHECKED_IN', 'IN_EXAM', 'SUSPICIOUS'];

async function loadExamStudentForStaff(req, res) {
  const id = req.params.examStudentId || req.body?.examStudentId || req.body?.sessionStudentId;
  if (!id || !mongoose.Types.ObjectId.isValid(String(id))) {
    res.status(400).json({ success: false, message: 'examStudentId không hợp lệ!' });
    return null;
  }
  const es = await ExamStudent.findById(id).populate('session');
  if (!es || !es.session) {
    res.status(404).json({ success: false, message: 'Không tìm thấy thí sinh / ca thi!' });
    return null;
  }
  if (!isStaffOrAdminUser(req.user)) {
    res.status(403).json({ success: false, message: 'Chỉ cán bộ coi thi mới được xem dữ liệu giám sát màn hình!' });
    return null;
  }
  if (!isExamOfficeUser(req.user) && !(await isUserAssignedToSession(req.user, es.session))) {
    res.status(403).json({ success: false, message: 'Bạn không được phân công ca thi này!' });
    return null;
  }
  return es;
}

// [POST] /api/proctor/screen-snapshot — Thí sinh gửi ảnh toàn màn hình đã nén (≈ 45 KB / 20 giây)
exports.submitScreenSnapshot = async (req, res) => {
  try {
    const { sessionStudentId, displaySurface, reason, width, height } = req.body || {};
    if (!sessionStudentId || !mongoose.Types.ObjectId.isValid(String(sessionStudentId))) {
      return res.status(400).json({ success: false, message: 'sessionStudentId không hợp lệ!' });
    }
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ success: false, message: 'Thiếu ảnh snapshot (frame)!' });
    }
    const examStudent = await ExamStudent.findById(sessionStudentId).populate(['session', 'student']);
    if (!examStudent || !examStudent.session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thí sinh!' });
    }
    if (!verifyCandidateOwnership(req.user, examStudent, { allowStaff: false })) {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền gửi snapshot cho thí sinh khác!' });
    }
    if (!ACTIVE_CANDIDATE_STATUSES.includes(examStudent.status)) {
      return res.status(403).json({ success: false, message: 'Bài thi không ở trạng thái đang làm!' });
    }
    const config = await resolveEffectiveSessionConfig(examStudent.session);
    if (!config.requireScreenShare) {
      return res.status(409).json({ success: false, code: 'SCREEN_SHARE_NOT_ENABLED', message: 'Ca thi không yêu cầu chia sẻ màn hình.' });
    }
    if (req.file.size > lockdownRuntime.SNAPSHOT_MAX_BYTES) {
      return res.status(413).json({ success: false, code: 'SNAPSHOT_TOO_LARGE', message: 'Ảnh snapshot vượt quá 400 KB.' });
    }
    const mime = lockdownRuntime.detectImageMime(req.file.buffer);
    if (!mime) {
      return res.status(400).json({ success: false, code: 'INVALID_IMAGE', message: 'Ảnh snapshot không hợp lệ (chỉ WEBP/JPEG/PNG).' });
    }

    // Phải là TOÀN MÀN HÌNH (monitor). Nếu trình duyệt báo cửa sổ/tab → từ chối + ghi vi phạm
    const surface = String(displaySurface || '').toLowerCase();
    if (surface && surface !== 'monitor') {
      try {
        await proctorService.logAntiCheatEvent({
          sessionStudentId: String(examStudent._id),
          eventType: 'SCREEN_SHARE_NOT_FULL',
          details: { displaySurface: surface },
          requestUser: null,
        });
      } catch (e) {
        console.warn('[ScreenShare] Không ghi được vi phạm SCREEN_SHARE_NOT_FULL:', e.message);
      }
      return res.status(409).json({
        success: false,
        code: 'SCREEN_SHARE_NOT_FULL',
        message: 'Chỉ chấp nhận chia sẻ TOÀN BỘ màn hình (Entire screen), không chấp nhận cửa sổ hoặc tab.',
      });
    }

    const prev = lockdownRuntime.getScreenSnapshot(examStudent._id);
    if (prev && Date.now() - prev.at < 2000 && String(reason || '') !== 'BLUR') {
      return res.status(429).json({ success: false, code: 'SNAPSHOT_TOO_FREQUENT', message: 'Gửi snapshot quá dày.' });
    }

    lockdownRuntime.putScreenSnapshot(examStudent._id, {
      buf: req.file.buffer,
      mime,
      displaySurface: surface,
      width,
      height,
      reason,
    });
    return res.json({ success: true, intervalSec: config.screenSnapshotIntervalSec || 20 });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// [GET] /api/proctor/screen-snapshot/:examStudentId — Giám thị xem ảnh màn hình mới nhất (theo yêu cầu)
exports.getScreenSnapshotImage = async (req, res) => {
  try {
    const es = await loadExamStudentForStaff(req, res);
    if (!es) return;
    const snap = lockdownRuntime.getScreenSnapshot(es._id);
    if (!snap) {
      return res.status(404).json({ success: false, message: 'Chưa có snapshot màn hình nào của thí sinh này.' });
    }
    res.setHeader('Content-Type', snap.mime);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Snapshot-At', new Date(snap.at).toISOString());
    res.setHeader('X-Display-Surface', snap.displaySurface || '');
    return res.send(snap.buf);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// [GET] /api/proctor/lockdown-status/:examStudentId — Tóm tắt trạng thái khóa môi trường cho Giám thị
exports.getLockdownStatus = async (req, res) => {
  try {
    const es = await loadExamStudentForStaff(req, res);
    if (!es) return;
    const config = await resolveEffectiveSessionConfig(es.session);
    const snap = lockdownRuntime.getScreenSnapshot(es._id);
    const agent = lockdownRuntime.getAgentReport(es._id);
    const now = Date.now();
    return res.json({
      success: true,
      data: {
        requireSebLockdown: Boolean(config.requireSebLockdown),
        requireScreenShare: Boolean(config.requireScreenShare),
        requireProcessAgent: Boolean(config.requireProcessAgent),
        allowedExternalApps: config.allowedExternalApps || [],
        prohibitedExternalApps: config.prohibitedExternalApps || [],
        studentStatus: es.status,
        trustScore: es.trustScore,
        disciplinePenalty: es.disciplinePenalty || 'NONE',
        screen: snap
          ? {
              at: new Date(snap.at).toISOString(),
              ageSec: Math.round((now - snap.at) / 1000),
              fresh: lockdownRuntime.isScreenSnapshotFresh(es._id, config.screenSnapshotIntervalSec),
              displaySurface: snap.displaySurface,
              reason: snap.reason,
            }
          : null,
        agent: agent
          ? {
              at: new Date(agent.at).toISOString(),
              ageSec: Math.round((now - agent.at) / 1000),
              fresh: lockdownRuntime.isAgentFresh(es._id, lockdownRuntime.agentMaxAgeMs(config.agentReportIntervalSec)),
              host: agent.host || '',
              agentVersion: agent.agentVersion || '',
              windowedCount: agent.windowedCount || 0,
              allowed: agent.allowed || [],
              prohibited: agent.prohibited || [],
              unauthorized: agent.unauthorized || [],
              remote: agent.remote || [],
              ignored: agent.ignored || [],
              decisions: lockdownRuntime.getAgentDecisions(es._id),
            }
          : null,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// [POST] /api/proctor/agent/token — Thí sinh xin token riêng (scope process_agent) để chạy ExamGuard Agent
exports.issueAgentToken = async (req, res) => {
  try {
    const { sessionStudentId } = req.body || {};
    if (!sessionStudentId || !mongoose.Types.ObjectId.isValid(String(sessionStudentId))) {
      return res.status(400).json({ success: false, message: 'sessionStudentId không hợp lệ!' });
    }
    const examStudent = await ExamStudent.findById(sessionStudentId).populate(['session', 'student']);
    if (!examStudent || !examStudent.session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thí sinh!' });
    }
    if (!verifyCandidateOwnership(req.user, examStudent, { allowStaff: false })) {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền xin token Agent cho thí sinh khác!' });
    }
    const config = await resolveEffectiveSessionConfig(examStudent.session);
    if (!config.requireProcessAgent) {
      return res.status(409).json({ success: false, code: 'AGENT_NOT_ENABLED', message: 'Ca thi không yêu cầu ExamGuard Agent.' });
    }
    const sessionEnd = examStudent.session.endTime ? new Date(examStudent.session.endTime).getTime() : Date.now() + 3 * 3600 * 1000;
    const extra = Math.max(0, Number(examStudent.extraTimeMinutes) || 0) * 60 * 1000;
    const expiresAtMs = Math.max(Date.now() + 10 * 60 * 1000, sessionEnd + extra + 15 * 60 * 1000);
    const token = lockdownRuntime.signAgentToken({
      examStudentId: examStudent._id,
      sessionId: examStudent.session._id,
      expiresAtMs,
    });
    const serverUrl = String(process.env.PUBLIC_APP_URL || '').trim().replace(/\/+$/, '')
      || `${req.protocol}://${req.get('host')}`;
    return res.json({
      success: true,
      token,
      serverUrl,
      intervalSec: config.agentReportIntervalSec || AGENT_REPORT_INTERVAL_SEC,
      expiresAt: new Date(expiresAtMs).toISOString(),
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// [GET] /api/proctor/agent/script — Tải ExamGuardAgent.ps1
exports.downloadAgentScript = (req, res) => {
  try {
    if (!fs.existsSync(AGENT_SCRIPT_PATH)) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tệp ExamGuardAgent.ps1 trên máy chủ.' });
    }
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="ExamGuardAgent.ps1"');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return fs.createReadStream(AGENT_SCRIPT_PATH).pipe(res);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// [POST] /api/proctor/agent/launcher — Sinh tệp chạy nhanh 1-click (.cmd) nhúng sẵn Server + Token + Script
exports.downloadAgentLauncher = async (req, res) => {
  try {
    const { sessionStudentId } = req.body || {};
    if (!sessionStudentId || !mongoose.Types.ObjectId.isValid(String(sessionStudentId))) {
      return res.status(400).json({ success: false, message: 'sessionStudentId không hợp lệ!' });
    }
    const examStudent = await ExamStudent.findById(sessionStudentId).populate(['session', 'student']);
    if (!examStudent || !examStudent.session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thí sinh!' });
    }
    if (!verifyCandidateOwnership(req.user, examStudent, { allowStaff: false })) {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền tải Agent cho thí sinh khác!' });
    }
    const config = await resolveEffectiveSessionConfig(examStudent.session);
    if (!config.requireProcessAgent) {
      return res.status(409).json({ success: false, code: 'AGENT_NOT_ENABLED', message: 'Ca thi không yêu cầu ExamGuard Agent.' });
    }
    if (!fs.existsSync(AGENT_SCRIPT_PATH)) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tệp ExamGuardAgent.ps1 trên máy chủ.' });
    }

    const sessionEnd = examStudent.session.endTime ? new Date(examStudent.session.endTime).getTime() : Date.now() + 3 * 3600 * 1000;
    const extra = Math.max(0, Number(examStudent.extraTimeMinutes) || 0) * 60 * 1000;
    const expiresAtMs = Math.max(Date.now() + 10 * 60 * 1000, sessionEnd + extra + 15 * 60 * 1000);
    const token = lockdownRuntime.signAgentToken({
      examStudentId: examStudent._id,
      sessionId: examStudent.session._id,
      expiresAtMs,
    });
    const serverUrl = String(process.env.PUBLIC_APP_URL || '').trim().replace(/\/+$/, '')
      || `${req.protocol}://${req.get('host')}`;
    const psScriptSource = fs.readFileSync(AGENT_SCRIPT_PATH, 'utf8');
    const cmdContent = lockdownRuntime.buildAgentLauncherCmd({ serverUrl, token, psScriptSource });

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="Chay_ExamGuard_Agent.cmd"');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(cmdContent);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

function clipStr(v, max) {
  return String(v === undefined || v === null ? '' : v).slice(0, max);
}

// [POST] /api/proctor/agent/report — Agent gửi danh sách tiến trình (chỉ ghi log cảnh báo chờ Giám thị xét duyệt, KHÔNG tự trừ điểm oan)
exports.receiveAgentReport = async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const decoded = lockdownRuntime.verifyAgentToken(token);
    if (!decoded) {
      return res.status(401).json({ success: false, stop: true, message: 'Token Agent không hợp lệ hoặc đã hết hạn.' });
    }
    const examStudent = await ExamStudent.findById(decoded.esid).populate('session');
    if (!examStudent || !examStudent.session) {
      return res.status(404).json({ success: false, stop: true, message: 'Không tìm thấy thí sinh.' });
    }
    if (['SUBMITTED', 'COMPLETED', 'ABSENT', 'SUSPENDED'].includes(examStudent.status)) {
      return res.json({ success: true, stop: true, message: 'Bài thi đã kết thúc — Agent tự dừng.' });
    }

    const body = req.body || {};
    const processes = (Array.isArray(body.processes) ? body.processes : [])
      .slice(0, 300)
      .map((p) => ({ name: clipStr(p?.name, 120), title: clipStr(p?.title, 200) }))
      .filter((p) => p.name);
    const allNames = (Array.isArray(body.allNames) ? body.allNames : [])
      .slice(0, 800)
      .map((n) => clipStr(n, 120))
      .filter(Boolean);

    const config = await resolveEffectiveSessionConfig(examStudent.session);
    const ignoredExes = lockdownRuntime.getIgnoredExes(examStudent.session._id, examStudent._id);
    const evalRes = lockdownRuntime.evaluateAgentReport({ processes, allNames }, config, ignoredExes);
    lockdownRuntime.putAgentReport(examStudent._id, {
      host: clipStr(body.host, 80),
      agentVersion: clipStr(body.agentVersion, 20),
      ...evalRes,
    });

    // Chỉ ghi LOG cảnh báo chờ Giám thị/Giảng viên xem bằng mắt (penaltyOverride = 0, không tự trừ điểm oan)
    const freshProhibited = lockdownRuntime.selectNewlyPenalizable(examStudent._id, evalRes.prohibited || []);
    const freshRemote = lockdownRuntime.selectNewlyPenalizable(examStudent._id, evalRes.remote);
    const freshUnauth = lockdownRuntime.selectNewlyPenalizable(examStudent._id, evalRes.unauthorized);
    if (config.requireProcessAgent) {
      try {
        if (freshProhibited.length > 0) {
          await proctorService.logAntiCheatEvent({
            sessionStudentId: String(examStudent._id),
            eventType: 'UNAUTHORIZED_APP',
            penaltyOverride: 0,
            sourceOverride: 'PROCESS_AGENT',
            skipCooldown: true,
            details: {
              apps: freshProhibited.map((a) => ({ name: a.name, title: a.title })),
              source: 'PROCESS_AGENT',
              isProhibited: true,
              reviewStatus: 'PENDING_REVIEW',
              autoPenalty: false,
            },
            requestUser: null,
          });
        }
        if (freshRemote.length > 0) {
          await proctorService.logAntiCheatEvent({
            sessionStudentId: String(examStudent._id),
            eventType: 'REMOTE_CONTROL_APP_DETECTED',
            penaltyOverride: 0,
            sourceOverride: 'PROCESS_AGENT',
            details: {
              apps: freshRemote.map((a) => ({ name: a.name, title: a.title })),
              source: 'PROCESS_AGENT',
              reviewStatus: 'PENDING_REVIEW',
              autoPenalty: false,
            },
            requestUser: null,
          });
        }
        if (freshUnauth.length > 0) {
          await proctorService.logAntiCheatEvent({
            sessionStudentId: String(examStudent._id),
            eventType: 'UNAUTHORIZED_APP',
            penaltyOverride: 0,
            sourceOverride: 'PROCESS_AGENT',
            details: {
              apps: freshUnauth.map((a) => ({ name: a.name, title: a.title })),
              source: 'PROCESS_AGENT',
              reviewStatus: 'PENDING_REVIEW',
              autoPenalty: false,
            },
            requestUser: null,
          });
        }
      } catch (e) {
        console.warn('[Agent] Không ghi được log cảnh báo:', e.message);
      }
    }

    return res.json({
      success: true,
      stop: false,
      intervalSec: config.agentReportIntervalSec || AGENT_REPORT_INTERVAL_SEC,
      prohibited: (evalRes.prohibited || []).map((a) => a.name),
      unauthorized: evalRes.unauthorized.map((a) => a.name),
      remote: evalRes.remote.map((a) => a.name),
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// [POST] /api/proctor/agent/review — Giám thị/Giảng viên xem trực tiếp app từ Agent rồi quyết định:
//   - IGNORE: Bỏ qua app vô hại (theo thí sinh hoặc cả ca thi), không báo động lại
//   - FLAG: Đánh dấu bài khả nghi & ghi nhận vi phạm chính thức
//   - SUSPEND: Xác nhận dùng app cấm → Đình chỉ thi (0 điểm - SUSPENSION_0) & khóa bài ngay lập tức
exports.reviewAgentApp = async (req, res) => {
  try {
    const es = await loadExamStudentForStaff(req, res);
    if (!es) return;

    const { appName, appTitle = '', action, scope = 'STUDENT', note = '' } = req.body || {};
    const normApp = lockdownRuntime.normalizeExeName(appName);
    const normAction = String(action || '').trim().toUpperCase();
    if (!normApp) {
      return res.status(400).json({ success: false, message: 'Thiếu tên ứng dụng cần xử lý (appName).' });
    }
    if (!['IGNORE', 'FLAG', 'SUSPEND'].includes(normAction)) {
      return res.status(400).json({ success: false, message: 'Hành động không hợp lệ (chỉ nhận IGNORE, FLAG, SUSPEND).' });
    }

    const reviewerName = req.user?.fullName || req.user?.name || req.user?.email || 'Giám thị';
    const cleanTitle = clipStr(appTitle, 200);
    const cleanNote = clipStr(note, 300);
    const isRemote = lockdownRuntime.matchesRemoteTool(normApp);
    const eventType = isRemote ? 'REMOTE_CONTROL_APP_DETECTED' : 'UNAUTHORIZED_APP';

    const decision = lockdownRuntime.recordAgentDecision({
      sessionId: es.session._id,
      examStudentId: es._id,
      appName: normApp,
      appTitle: cleanTitle,
      action: normAction,
      by: req.user?._id,
      byName: reviewerName,
      note: cleanNote,
      scope: scope === 'SESSION' ? 'SESSION' : 'STUDENT',
    });

    if (normAction === 'IGNORE') {
      // Đánh dấu bỏ qua các log chờ duyệt chỉ chứa app vừa bỏ qua
      const pendingLogs = await ExamViolation.find({
        examStudent: es._id,
        type: { $in: ['UNAUTHORIZED_APP', 'REMOTE_CONTROL_APP_DETECTED'] },
        isDismissed: { $ne: true },
        'metadata.reviewStatus': 'PENDING_REVIEW',
      });
      const ignoredSet = lockdownRuntime.getIgnoredExes(es.session._id, es._id);
      for (const v of pendingLogs) {
        const apps = Array.isArray(v.metadata?.apps) ? v.metadata.apps : [];
        if (apps.length > 0 && apps.every((a) => ignoredSet.has(lockdownRuntime.normalizeExeName(a?.name)))) {
          v.isDismissed = true;
          v.dismissReason = `Giám thị (${reviewerName}) bỏ qua ứng dụng hợp lệ: ${normApp}`;
          await v.save();
        }
      }
      return res.json({
        success: true,
        action: 'IGNORE',
        decision,
        message:
          scope === 'SESSION'
            ? `Đã bỏ qua "${normApp}" cho toàn bộ ca thi.`
            : `Đã bỏ qua "${normApp}" cho thí sinh ${es.candidateCode}.`,
      });
    }

    if (normAction === 'FLAG') {
      const logRes = await proctorService.logAntiCheatEvent({
        sessionStudentId: String(es._id),
        eventType,
        sourceOverride: 'PROCTOR_MANUAL',
        skipCooldown: true,
        details: {
          apps: [{ name: normApp, title: cleanTitle }],
          appName: normApp,
          appTitle: cleanTitle,
          reviewStatus: 'CONFIRMED_FLAG',
          reviewedBy: reviewerName,
          note: cleanNote,
        },
        requestUser: null,
      });

      const refreshed = await ExamStudent.findById(es._id);
      if (refreshed) {
        const stamp = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
        const flagLine = `[ĐÁNH DẤU APP - ${stamp}] ${normApp}${cleanTitle ? ` (${cleanTitle})` : ''}${cleanNote ? ` — ${cleanNote}` : ''} (bởi ${reviewerName})`;
        refreshed.gradingNotes = [refreshed.gradingNotes, flagLine].filter(Boolean).join('\n');
        if (refreshed.status === 'IN_EXAM' || refreshed.status === 'CHECKED_IN') {
          refreshed.status = 'SUSPICIOUS';
        }
        await refreshed.save();
        socketService.emitStudentUpdate(es.session._id, {
          examStudentId: refreshed._id,
          candidateCode: refreshed.candidateCode,
          trustScore: refreshed.trustScore,
          status: refreshed.status,
        });
      }

      return res.json({
        success: true,
        action: 'FLAG',
        decision,
        trustScore: refreshed?.trustScore ?? logRes.trustScore,
        status: refreshed?.status ?? logRes.status,
        message: `Đã đánh dấu bài thi ${es.candidateCode} do mở ứng dụng khả nghi "${normApp}".`,
      });
    }

    // normAction === 'SUSPEND' — Xác nhận dùng app cấm → Đình chỉ thi (0 điểm) & khóa bài ngay
    const reasonText =
      cleanNote ||
      `Sử dụng ứng dụng bị cấm trong giờ thi: ${normApp}${cleanTitle ? ` (${cleanTitle})` : ''}`;

    es.status = 'SUSPENDED';
    es.trustScore = 0;
    es.disciplinePenalty = 'SUSPENSION_0';
    es.disciplineReason = reasonText;
    es.disciplineBy = req.user?._id || null;
    es.disciplineAt = new Date();
    es.gradingNotes = [
      es.gradingNotes,
      `ĐÌNH CHỈ THI (0 ĐIỂM - APP CẤM): ${reasonText} (xác nhận bởi ${reviewerName})`,
    ]
      .filter(Boolean)
      .join('\n');
    await es.save();

    await ExamViolation.create({
      session: es.session._id,
      examStudent: es._id,
      student: es.student,
      type: eventType,
      severity: 'CRITICAL',
      penalty: 100,
      source: 'PROCTOR_MANUAL',
      metadata: {
        apps: [{ name: normApp, title: cleanTitle }],
        appName: normApp,
        appTitle: cleanTitle,
        reviewStatus: 'CONFIRMED_SUSPEND',
        reviewedBy: reviewerName,
        reason: reasonText,
      },
    });

    socketService.emitRoomBroadcast(es.session._id, 'student:suspended', {
      examStudentId: es._id,
      studentId: es.student,
      candidateCode: es.candidateCode,
      reason: reasonText,
    });
    socketService.emitRoomBroadcast(es.session._id, 'proctor:suspended', {
      examStudentId: es._id,
      studentId: es.student,
      candidateCode: es.candidateCode,
      reason: reasonText,
    });
    socketService.emitStudentUpdate(es.session._id, {
      examStudentId: es._id,
      candidateCode: es.candidateCode,
      trustScore: 0,
      status: 'SUSPENDED',
    });

    return res.json({
      success: true,
      action: 'SUSPEND',
      decision,
      status: 'SUSPENDED',
      disciplinePenalty: 'SUSPENSION_0',
      trustScore: 0,
      message: `Đã đình chỉ thi (0 điểm) thí sinh ${es.candidateCode} do sử dụng "${normApp}"!`,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.logAntiCheatEvent = async (req, res) => {
  try {
    const { sessionStudentId, eventType, details } = req.body;
    const result = await proctorService.logAntiCheatEvent({
      sessionStudentId,
      eventType,
      details,
      requestUser: req.user,
    });
    return res.json(result);
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
};

// 9. Thống kê thời gian thực phòng thi (Live Room Statistics)
exports.getLiveStatistics = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const isFallbackLookup = !sessionId || sessionId === 'fallback_session' || sessionId === 'latest';

    let targetSessionId = null;
    if (!isFallbackLookup) {
      if (!mongoose.Types.ObjectId.isValid(sessionId)) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_SESSION_ID',
          message: 'Mã định danh ca thi trên đường dẫn không hợp lệ!'
        });
      }
      const existingSession = await ExamSession.findById(sessionId)
        .select('_id proctor1 proctor2 inspector')
        .lean();
      if (!existingSession) {
        return res.status(404).json({
          success: false,
          code: 'SESSION_NOT_FOUND',
          message: 'Không tìm thấy ca thi yêu cầu!'
        });
      }
      if (req.user && !isExamOfficeUser(req.user)) {
        const allowed = await isUserAssignedToSession(req.user, existingSession);
        if (!allowed) {
          return res.status(403).json({
            success: false,
            code: 'PROCTOR_NOT_ASSIGNED',
            message: 'Truy cập bị từ chối: Bạn không được phân công coi thi hoặc thanh tra cho ca thi này!'
          });
        }
      }
      targetSessionId = existingSession._id;
    } else if (req.user && !isExamOfficeUser(req.user)) {
      const assignedFilter = await proctorService.buildAssignedSessionFilter(req.user);
      const latest = await ExamSession.findOne(assignedFilter).sort({ createdAt: -1 }).select('_id').lean();
      if (!latest) {
        return res.status(403).json({
          success: false,
          code: 'PROCTOR_NOT_ASSIGNED',
          message: 'Truy cập bị từ chối: Bạn hiện chưa được phân công coi thi hoặc thanh tra cho ca thi nào!'
        });
      }
      targetSessionId = latest._id;
    } else {
      const latest = await ExamSession.findOne().sort({ createdAt: -1 }).select('_id').lean();
      if (latest) targetSessionId = latest._id;
    }

    if (!targetSessionId) {
      return res.json({
        success: true,
        data: {
          totalStudents: 0,
          activeStudents: 0,
          completedStudents: 0,
          suspendedStudents: 0,
          flaggedStudents: 0,
          avgTrustScore: 100,
          severityCounts: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 },
          typeCounts: {}
        }
      });
    }

    const students = await ExamStudent.find({ session: targetSessionId });
    const totalStudents = students.length;
    const activeStudents = students.filter(s => s.status === 'IN_EXAM' || s.status === 'IN_PROGRESS').length;
    const completedStudents = students.filter(s => s.status === 'SUBMITTED' || s.status === 'COMPLETED').length;
    const suspendedStudents = students.filter(s => s.status === 'SUSPENDED').length;
    const flaggedStudents = students.filter(s => s.trustScore < 70).length;

    const avgTrustScore = totalStudents > 0
      ? Math.round(students.reduce((acc, s) => acc + (s.trustScore !== undefined ? s.trustScore : 100), 0) / totalStudents)
      : 100;

    const violations = await ExamViolation.find({ session: targetSessionId, isDismissed: false });

    const severityCounts = {
      CRITICAL: 0,
      HIGH: 0,
      MEDIUM: 0,
      LOW: 0
    };

    const typeCounts = {};

    violations.forEach(v => {
      const sev = v.severity || 'LOW';
      if (severityCounts[sev] !== undefined) {
        severityCounts[sev]++;
      }
      typeCounts[v.type] = (typeCounts[v.type] || 0) + 1;
    });

    return res.json({
      success: true,
      data: {
        totalStudents,
        activeStudents,
        completedStudents,
        suspendedStudents,
        flaggedStudents,
        avgTrustScore,
        totalViolations: violations.length,
        severityCounts,
        typeCounts
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 10. Lấy dòng thời gian giám sát (Audit Timeline)
exports.getTimeline = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const limit = parseInt(req.query.limit) || 50;

    const violations = await ExamViolation.find({ session: sessionId })
      .populate('examStudent', 'candidateCode seatRow seatCol trustScore')
      .populate('student', 'name studentCode')
      .sort({ createdAt: -1 })
      .limit(limit);

    return res.json({
      success: true,
      data: violations
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 11. Giám thị Mở Bàn Cho Thí Sinh Đi Muộn (Đặc cách với điều kiện chậm ít nhất 15 phút)
exports.unlockLateStudent = async (req, res) => {
  try {
    const { sessionStudentId, reason, extraMinutes, forceUnlock } = req.body;

    const examStudent = await ExamStudent.findById(sessionStudentId)
      .populate('session')
      .populate('student');

    if (!examStudent) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thông tin thí sinh!' });
    }

    const session = await ExamSession.findById(examStudent.session._id || examStudent.session);
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }

    const now = new Date();
    const startTime = session.startTime ? new Date(session.startTime) : now;
    const lateMinutes = Math.max(0, Math.floor((now.getTime() - startTime.getTime()) / 60000));

    const effLateCfg = await resolveEffectiveSessionConfig(session);
    const lateLimitMin = Math.max(1, Number(effLateCfg.lateLockMinutes || 15));

    // Kiểm tra điều kiện: Chậm ít nhất lateLimitMin phút (trừ khi forceUnlock)
    if (lateMinutes < lateLimitMin && !forceUnlock) {
      return res.status(400).json({
        success: false,
        message: `Thí sinh mới đến muộn ${lateMinutes} phút (chưa đủ ${lateLimitMin} phút). Theo quy chế, thí sinh dưới ${lateLimitMin} phút vẫn được tự do đăng nhập và làm bài bình thường, không cần mở bàn đặc cách!`
      });
    }

    examStudent.isLateUnlocked = true;
    examStudent.lateUnlockedAt = now;
    examStudent.lateUnlockReason = reason || `Giám thị mở bàn đặc cách thí sinh đi muộn (${lateMinutes} phút)`;
    examStudent.lateUnlockedBy = req.user?._id || null;

    if (extraMinutes && Number(extraMinutes) > 0) {
      examStudent.extraTimeMinutes = (examStudent.extraTimeMinutes || 0) + Number(extraMinutes);
    }

    if (examStudent.status === 'ASSIGNED' || examStudent.status === 'ABSENT') {
      examStudent.status = 'CHECKED_IN';
    }
    await examStudent.save();

    // Ghi nhật ký vào Timeline vi phạm / sự kiện
    try {
      await ExamViolation.create({
        session: session._id,
        examStudent: examStudent._id,
        student: examStudent.student._id,
        type: 'PROCTOR_INSPECTION',
        severity: 'LOW',
        penalty: 0,
        snapshotUrl: '',
        isProctorPresence: true,
        proctorName: req.user?.fullName || 'Cán bộ coi thi',
        isDismissed: true,
        dismissReason: `Giám thị mở bàn đặc cách lúc ${now.toLocaleTimeString('vi-VN')} (Muộn ${lateMinutes}p: ${examStudent.lateUnlockReason})`
      });
    } catch (logErr) {
      console.warn('Lỗi ghi audit log mở bàn đặc cách:', logErr.message);
    }

    // Phát Socket.IO Realtime: Thông báo cho thí sinh & phòng thi
    socketService.emitRoomBroadcast(session._id, 'student:late_unlocked', {
      examStudentId: examStudent._id,
      candidateCode: examStudent.candidateCode,
      studentId: examStudent.student._id,
      studentName: examStudent.student.fullName || examStudent.student.name,
      seatRow: examStudent.seatRow,
      seatCol: examStudent.seatCol,
      lateMinutes,
      extraMinutes: Number(extraMinutes) || 0,
      reason: examStudent.lateUnlockReason
    });

    socketService.emitStudentUpdate(session._id, {
      examStudentId: examStudent._id,
      candidateCode: examStudent.candidateCode,
      status: examStudent.status,
      isLateUnlocked: true,
      extraTimeMinutes: examStudent.extraTimeMinutes
    });

    return res.json({
      success: true,
      message: `Đã mở bàn thi đặc cách cho thí sinh ${examStudent.candidateCode} (Đi muộn ${lateMinutes} phút)!`,
      data: {
        examStudentId: examStudent._id,
        isLateUnlocked: true,
        lateMinutes,
        extraTimeMinutes: examStudent.extraTimeMinutes
      }
    });
  } catch (error) {
    console.error('Lỗi unlockLateStudent:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 10. Quét & Xác thực Khuôn mặt Thí sinh lúc Check-in vào phòng thi (Face Check-In Gate)
exports.verifyCheckIn = async (req, res) => {
  try {
    const { sessionStudentId } = req.body;
    const deviceSessionId = req.headers['x-device-session-id'] || req.body?.deviceSessionId || '';
    let imageBuffer = null;

    if (req.file && req.file.buffer) {
      imageBuffer = req.file.buffer;
    } else if (req.body && (req.body.image_base64 || req.body.image)) {
      let b64 = req.body.image_base64 || req.body.image;
      if (b64.includes(',')) b64 = b64.split(',')[1];
      imageBuffer = Buffer.from(b64, 'base64');
    }

    // Chặn Check-in nếu ca thi chính thức chưa đủ 2 giám thị khác nhau
    let esForLog = null;
    if (sessionStudentId && mongoose.Types.ObjectId.isValid(String(sessionStudentId))) {
      esForLog = await ExamStudent.findById(sessionStudentId)
        .populate('session', 'code examType proctor1 proctor2 status')
        .populate('student', 'studentCode fullName name')
        .lean();
      if (esForLog?.session) {
        const { evaluateProctorReadiness } = require('../utils/examSessionSchedule.helper');
        const readiness = evaluateProctorReadiness(esForLog.session);
        if (!readiness.isReady) {
          return res.status(409).json({
            success: false,
            verified: false,
            code: readiness.code,
            missingRoles: readiness.missingRoles,
            message: readiness.message,
          });
        }
      }
    }

    const result = await proctorService.verifyCheckIn({
      sessionStudentId,
      imageBuffer,
      deviceSessionId,
      requestUser: req.user,
    });

    if (esForLog?.session) {
      try {
        const { recordSessionEvent } = require('../services/examTimeline.service');
        await recordSessionEvent({
          sessionId: esForLog.session._id,
          sessionCode: esForLog.session.code,
          eventType: 'CHECKIN_PASSED',
          category: 'CHECKIN',
          severity: 'INFO',
          occurredAt: new Date(),
          examStudentId: esForLog._id,
          studentId: esForLog.student?._id || null,
          candidateCode: esForLog.candidateCode,
          studentCode: esForLog.student?.studentCode || '',
          studentName: esForLog.student?.fullName || esForLog.student?.name || '',
          actorName: esForLog.student?.fullName || esForLog.student?.name || 'Thí sinh',
          summary: `Check-in khuôn mặt 1:1 thành công (độ khớp ${Math.round(Number(result?.similarity || 0) * 100)}%)`,
          source: 'FACE_CHECKIN',
          metadata: { similarity: result?.similarity ?? null },
        });
      } catch (_) {}
    }

    return res.json({ success: true, ...result });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      verified: error.verified ?? false,
      similarity: error.similarity ?? 0,
      code: error.code || null,
      attempts: error.attempts ?? null,
      maxAttempts: error.maxAttempts ?? 3,
      isCheckInLocked: Boolean(error.isCheckInLocked),
      kycRequired: Boolean(error.kycRequired),
      requiresProctorTwinConfirm: Boolean(error.requiresProctorTwinConfirm),
      message: error.message
    });
  }
};

// 10B. Giám thị Force Check-in đặc cách (SESSION_ANCHOR_1_TO_1 / POSE_AND_BROWSER_ONLY / MANUAL_PROCTOR_ONLY)
exports.forceCheckIn = async (req, res) => {
  try {
    const {
      examStudentId,
      sessionStudentId,
      reason,
      reasonCategory,
      biometricMonitorMode,
      snapshotBase64,
    } = req.body || {};

    const targetId = examStudentId || sessionStudentId;
    if (!targetId) {
      return res.status(400).json({ success: false, message: 'Thiếu examStudentId!' });
    }

    const result = await proctorService.forceCheckIn({
      examStudentId: targetId,
      proctorUserId: req.user?.id || req.user?._id || null,
      reason,
      reasonCategory,
      biometricMonitorMode,
      imageBuffer: req.file?.buffer || null,
      snapshotBase64: snapshotBase64 || '',
    });

    return res.json({ success: true, ...result });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.message
    });
  }
};

async function claimWebhookViolationCooldown(examStudentId, eventType, cooldownSec) {
  const safeEventKey = String(eventType || 'UNKNOWN')
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .slice(0, 64) || 'UNKNOWN';
  const now = new Date();
  const cooldownAgo = new Date(now.getTime() - Math.max(1, Number(cooldownSec) || 15) * 1000);

  if (typeof ExamViolation.findOne === 'function') {
    const recentDup = await ExamViolation.findOne({
      examStudent: examStudentId,
      type: eventType,
      createdAt: { $gte: cooldownAgo },
    });
    if (recentDup) {
      return { claimed: false, reason: 'RECENT_VIOLATION' };
    }
  }

  if (typeof ExamStudent.findOneAndUpdate === 'function') {
    const fieldPath = `webhookCooldowns.${safeEventKey}`;
    const claimedDoc = await ExamStudent.findOneAndUpdate(
      {
        _id: examStudentId,
        status: { $nin: ['SUBMITTED', 'COMPLETED', 'SUSPENDED', 'ABSENT'] },
        $and: [
          {
            $or: [
              { proctorOverrideUntil: null },
              { proctorOverrideUntil: { $exists: false } },
              { proctorOverrideUntil: { $lte: now } },
            ],
          },
          {
            $or: [
              { [fieldPath]: { $exists: false } },
              { [fieldPath]: null },
              { [fieldPath]: { $lte: cooldownAgo } },
            ],
          },
        ],
      },
      { $set: { [fieldPath]: now } },
      { new: true }
    );
    if (!claimedDoc) {
      return { claimed: false, reason: 'COOLDOWN_OR_INACTIVE' };
    }
    return { claimed: true, studentDoc: claimedDoc };
  }

  return { claimed: true, studentDoc: null };
}
exports.claimWebhookViolationCooldown = claimWebhookViolationCooldown;

// 11. Nhận Webhook từ Flask Surveillance Microservice (Giám sát Tư thế, Hành vi & Multi-Camera CCTV)
exports.handleSurveillanceWebhook = async (req, res) => {
  try {
    const { entity_id, event_type, severity, penalty, source, metadata, timestamp } = req.body;

    // Kiểm tra xác thực nội bộ (HMAC-SHA256 ưu tiên; chỉ cho phép static key fallback ở môi trường dev/test)
    const expectedSecret = (process.env.INTERNAL_AI_SECRET || '').trim() ||
      (process.env.NODE_ENV === 'production' ? '' : 'ExamGuard_AI_Internal_Microservice_Secret_Key_999');
    if (!expectedSecret) {
      return res.status(503).json({ success: false, message: 'INTERNAL_AI_SECRET chưa được cấu hình' });
    }

    const tsHeader = String(req.headers['x-internal-timestamp'] || '').trim();
    const sigHeader = String(req.headers['x-internal-signature'] || '').trim().replace(/^sha256=/i, '');
    let webhookAuthorized = false;

    if (tsHeader && sigHeader) {
      const tsSec = Number(tsHeader);
      const nowSec = Math.floor(Date.now() / 1000);
      if (Number.isFinite(tsSec) && Math.abs(nowSec - tsSec) <= 60) {
        const rawPayload = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(req.body || {});
        const expectedSig = crypto
          .createHmac('sha256', expectedSecret)
          .update(`${tsHeader}.${rawPayload}`)
          .digest('hex');
        if (timingSafeCompare(sigHeader.toLowerCase(), expectedSig.toLowerCase())) {
          webhookAuthorized = true;
        }
      }
    } else if (process.env.NODE_ENV !== 'production') {
      const internalKey = String(req.headers['x-internal-ai-key'] || '').trim();
      if (internalKey && timingSafeCompare(internalKey, expectedSecret)) {
        webhookAuthorized = true;
      }
    }

    if (!webhookAuthorized) {
      return res.status(403).json({ success: false, message: 'Forbidden: Missing or invalid internal webhook signature' });
    }

    if (!entity_id || !event_type) {
      return res.status(400).json({ success: false, message: 'Missing entity_id or event_type' });
    }

    const cleanMeta = metadata && typeof metadata === 'object' ? { ...metadata } : {};
    let savedSnapshotUrl = cleanMeta.snapshotUrl || '';
    if (!savedSnapshotUrl && cleanMeta.snapshot_base64) {
      savedSnapshotUrl = saveEvidenceImage(
        cleanMeta.snapshot_base64,
        `cctv_${cleanMeta.camera_id || entity_id}`
      );
      delete cleanMeta.snapshot_base64;
    }

    // A. Nếu là vi phạm từ camera phòng thi (CCTV Multi-Cam)
    if (source === 'CCTV_SURVEILLANCE' || entity_id.startsWith('room_') || entity_id.startsWith('cam_')) {
      const roomIdentifier = String(cleanMeta.room_id || entity_id.replace(/^room_/, '')).trim();
      const cameraId = cleanMeta.camera_id || '';
      const cameraName = cleanMeta.camera_name || cameraId || 'CCTV Camera';
      const seatKey = cleanMeta.seat_key || '';
      const peopleCount = Number(cleanMeta.people_count || 0);
      const detectedObjects = Array.isArray(cleanMeta.detected_objects) ? cleanMeta.detected_objects : [];

      let roomDoc = null;
      if (mongoose.Types.ObjectId.isValid(roomIdentifier)) {
        roomDoc = await ExamRoom.findById(roomIdentifier).select('_id code name');
      }
      if (!roomDoc) {
        roomDoc = await ExamRoom.findOne({ code: roomIdentifier.toUpperCase() }).select('_id code name');
      }

      let targetSessions = [];
      if (roomDoc) {
        targetSessions = await ExamSession.find({
          room: roomDoc._id,
          status: { $in: ['IN_PROGRESS', 'CHECKING_IN'] }
        }).select('_id code room');

        if (targetSessions.length === 0) {
          const latestSession = await ExamSession.findOne({
            room: roomDoc._id,
            status: { $ne: 'CANCELLED' }
          })
            .sort({ createdAt: -1 })
            .select('_id code room');
          if (latestSession) targetSessions = [latestSession];
        }
      } else if (mongoose.Types.ObjectId.isValid(roomIdentifier)) {
        const directSession = await ExamSession.findById(roomIdentifier).select('_id code room');
        if (directSession) targetSessions = [directSession];
      }

      let mappedViolationsLogged = 0;

      for (const sess of targetSessions) {
        const sessionIdStr = sess._id.toString();
        const cctvAlertPayload = {
          roomId: roomDoc ? roomDoc.code : roomIdentifier,
          cameraId,
          cameraName,
          seatKey,
          eventType: event_type,
          severity: severity || 'HIGH',
          peopleCount,
          detectedObjects,
          snapshotUrl: savedSnapshotUrl,
          metadata: cleanMeta,
          timestamp: timestamp || new Date()
        };

        let mappedStudent = null;
        if (seatKey && /^\d+-\d+$/.test(seatKey)) {
          const [seatRow, seatCol] = seatKey.split('-').map(Number);
          mappedStudent = await ExamStudent.findOne({
            session: sess._id,
            seatRow,
            seatCol
          }).populate('student');
        }

        if (!mappedStudent) {
          socketService.emitRoomBroadcast(sessionIdStr, 'proctor:cctv_alert', cctvAlertPayload);
        }

        if (mappedStudent && !(mappedStudent.proctorOverrideUntil && new Date(mappedStudent.proctorOverrideUntil) > new Date())) {
          const effCfg = await resolveEffectiveSessionConfig(sess);
          const cctvCooldownSec = Math.max(5, Number(effCfg.cctvViolationCooldownSec || 20));
          // Khóa nguyên tử theo (examStudentId, event_type) chống TOCTOU khi nhiều camera/request gửi đồng thời
          const cooldownClaim = await claimWebhookViolationCooldown(mappedStudent._id, event_type, cctvCooldownSec);

          if (cooldownClaim.claimed) {
            socketService.emitRoomBroadcast(sessionIdStr, 'proctor:cctv_alert', cctvAlertPayload);
            const noPenaltyTypes = new Set(['POSTURE_HAND_RAISE', 'POSTURE_COLLAPSE']);
            const appliedPenalty = noPenaltyTypes.has(event_type)
              ? 0
              : getPenaltyForEvent(effCfg, event_type, Number(penalty) || 0);
            const suspThresh = Number(effCfg.suspiciousScoreThreshold || 50);
            const updatedCctvStudent = await proctorService.applyAtomicTrustDelta(mappedStudent._id, {
              delta: -appliedPenalty,
              suspThresh,
              autoSuspendOnZero: effCfg.autoSuspendOnZeroScore !== false,
            });
            const newScore = updatedCctvStudent
              ? updatedCctvStudent.trustScore
              : Math.max(0, (mappedStudent.trustScore ?? 100) - appliedPenalty);
            mappedStudent.trustScore = newScore;
            mappedStudent.status = updatedCctvStudent ? updatedCctvStudent.status : mappedStudent.status;

            const violation = await ExamViolation.create({
              session: sess._id,
              examStudent: mappedStudent._id,
              student: mappedStudent.student?._id,
              type: event_type,
              severity: severity || 'MEDIUM',
              penalty: appliedPenalty,
              isProctorPresence: false,
              proctorName: '',
              snapshotUrl: savedSnapshotUrl,
              cameraId,
              source: 'CCTV_SURVEILLANCE',
              metadata: cleanMeta,
              timestamp: new Date()
            });
            mappedViolationsLogged += 1;

            const violationPayload = {
              violationId: violation._id,
              examStudentId: mappedStudent._id,
              studentId: mappedStudent.student?._id,
              candidateCode: mappedStudent.candidateCode,
              studentName: mappedStudent.student?.fullName || mappedStudent.student?.name || 'Thí sinh',
              seatRow: mappedStudent.seatRow,
              seatCol: mappedStudent.seatCol,
              type: event_type,
              severity: severity || 'MEDIUM',
              penalty: appliedPenalty,
              newTrustScore: newScore,
              newStatus: mappedStudent.status,
              snapshotUrl: savedSnapshotUrl,
              cameraId,
              createdAt: violation.createdAt
            };

            socketService.emitViolation(sessionIdStr, violationPayload);
            socketService.emitStudentUpdate(sessionIdStr, {
              examStudentId: mappedStudent._id,
              candidateCode: mappedStudent.candidateCode,
              trustScore: newScore,
              status: mappedStudent.status
            });
            if (mappedStudent.status === 'SUSPENDED') {
              socketService.emitRoomBroadcast(sessionIdStr, 'proctor:suspended', {
                examStudentId: mappedStudent._id,
                studentId: mappedStudent.student?._id,
                reason: `Điểm uy tín giảm về 0 (${event_type})`
              });
            }
            socketService.emitRoomBroadcast(sessionIdStr, 'proctor:posture_alert', {
              examStudentId: mappedStudent._id.toString(),
              candidateCode: mappedStudent.candidateCode,
              seatRow: mappedStudent.seatRow,
              seatCol: mappedStudent.seatCol,
              postureEvent: event_type,
              severity: severity || 'MEDIUM',
              penalty: appliedPenalty,
              newTrustScore: newScore,
              cameraId,
              timestamp: new Date()
            });
          }
        }

        // Luôn lưu telemetry vào ai_pose_surveillance_logs
        try {
          await AiPoseSurveillanceLog.create({
            sessionId: sess._id,
            examStudentId: mappedStudent?._id,
            roomId: roomDoc ? roomDoc._id.toString() : roomIdentifier,
            cameraId,
            seatKey,
            source: 'CCTV_SURVEILLANCE',
            postureState: normalizePostureState(event_type),
            isImmobile: event_type === 'PROLONGED_IMMOBILITY',
            immobileDurationSec: cleanMeta.immobile_duration || 0,
            motionEnergy: cleanMeta.motion_energy || 0,
            confidence: cleanMeta.confidence || 0,
            peopleCount,
            detectedObjects,
            snapshotUrl: savedSnapshotUrl,
            angles: {
              torsoTilt: cleanMeta.angles?.torso_tilt,
              hipAngle: cleanMeta.angles?.hip_angle,
              kneeAngle: cleanMeta.angles?.knee_angle
            },
            engine: cleanMeta.engine || 'YOLO11_ONNX_CPU',
            inferenceMs: cleanMeta.inference_ms
          });
        } catch (logErr) {
          console.warn('Lỗi ghi AiPoseSurveillanceLog (CCTV):', logErr.message);
        }
      }

      return res.json({
        success: true,
        processed: 'CCTV_ALERT_BROADCASTED',
        sessionsNotified: targetSessions.length,
        mappedViolationsLogged
      });
    }

    // B. Nếu là vi phạm từ máy thí sinh (Candidate Webcam)
    if (!mongoose.Types.ObjectId.isValid(entity_id)) {
      return res.status(400).json({ success: false, message: 'entity_id không hợp lệ' });
    }
    const examStudent = await ExamStudent.findById(entity_id).populate('session').populate('student');
    if (!examStudent) {
      return res.status(404).json({ success: false, message: 'Thí sinh không tồn tại' });
    }

    if (examStudent.proctorOverrideUntil && new Date(examStudent.proctorOverrideUntil) > new Date()) {
      return res.json({ success: true, message: 'Proctor Override đang hoạt động, bỏ qua vi phạm.' });
    }

    if (['SUBMITTED', 'COMPLETED', 'SUSPENDED', 'ABSENT'].includes(examStudent.status)) {
      return res.json({ success: true, skipped: true, message: 'Thí sinh đã kết thúc hoặc bị đình chỉ.' });
    }

    const effCfg = await resolveEffectiveSessionConfig(examStudent.session);
    const branchCooldownSec = Math.max(5, Math.min(30, Number(effCfg.webcamViolationCooldownSec || 15)));

    // Khóa nguyên tử chống TOCTOU khi nhiều webhook gửi đồng thời (ngăn phạt kép & bảo vệ cooldown)
    const cooldownClaim = await claimWebhookViolationCooldown(examStudent._id, event_type, branchCooldownSec);
    if (!cooldownClaim.claimed) {
      return res.json({
        success: true,
        debounced: true,
        message: `Sự kiện ${event_type} đã được ghi nhận trong ${branchCooldownSec}s gần nhất hoặc thí sinh đang bị khóa/tạm miễn.`
      });
    }

    const appliedPenalty = getPenaltyForEvent(effCfg, event_type, Number(penalty) || 0);
    const suspThresh = Number(effCfg.suspiciousScoreThreshold || 50);
    const updatedWebcamStudent = await proctorService.applyAtomicTrustDelta(examStudent._id, {
      delta: -appliedPenalty,
      suspThresh,
      autoSuspendOnZero: effCfg.autoSuspendOnZeroScore !== false,
    });
    const newScore = updatedWebcamStudent
      ? updatedWebcamStudent.trustScore
      : Math.max(0, (examStudent.trustScore ?? 100) - appliedPenalty);
    examStudent.trustScore = newScore;
    examStudent.status = updatedWebcamStudent ? updatedWebcamStudent.status : examStudent.status;

    const violation = await ExamViolation.create({
      session: examStudent.session._id,
      examStudent: examStudent._id,
      student: examStudent.student._id,
      type: event_type,
      severity: severity || 'MEDIUM',
      penalty: appliedPenalty,
      isProctorPresence: false,
      proctorName: '',
      snapshotUrl: savedSnapshotUrl,
      source: source || 'CANDIDATE_WEBCAM',
      metadata: cleanMeta,
      timestamp: new Date()
    });

    try {
      await AiPoseSurveillanceLog.create({
        sessionId: examStudent.session._id,
        examStudentId: examStudent._id,
        roomId: examStudent.session?.room?.toString() || 'ONLINE_ROOM',
        source: source === 'CCTV_SURVEILLANCE' ? 'CCTV_SURVEILLANCE' : 'CANDIDATE_WEBCAM',
        postureState: normalizePostureState(event_type),
        isImmobile: event_type === 'PROLONGED_IMMOBILITY',
        immobileDurationSec: cleanMeta.immobile_duration || 0,
        motionEnergy: cleanMeta.motion_energy || 0,
        confidence: cleanMeta.confidence || 0,
        peopleCount: cleanMeta.people_count || 1,
        detectedObjects: cleanMeta.detected_objects || [],
        snapshotUrl: savedSnapshotUrl,
        angles: {
          torsoTilt: cleanMeta.angles?.torso_tilt,
          hipAngle: cleanMeta.angles?.hip_angle,
          kneeAngle: cleanMeta.angles?.knee_angle
        },
        engine: cleanMeta.engine || 'YOLO11_ONNX_CPU'
      });
    } catch (logErr) {
      console.warn('Lỗi ghi AiPoseSurveillanceLog:', logErr.message);
    }

    const violationPayload = {
      violationId: violation._id,
      examStudentId: examStudent._id,
      studentId: examStudent.student._id,
      candidateCode: examStudent.candidateCode,
      studentName: examStudent.student?.fullName || examStudent.student?.name || 'Thí sinh',
      seatRow: examStudent.seatRow,
      seatCol: examStudent.seatCol,
      type: event_type,
      severity: severity || 'MEDIUM',
      penalty: appliedPenalty,
      newTrustScore: newScore,
      newStatus: examStudent.status,
      snapshotUrl: violation.snapshotUrl,
      createdAt: violation.createdAt
    };

    const sessionIdStr = examStudent.session._id.toString();
    socketService.emitViolation(sessionIdStr, violationPayload);
    socketService.emitStudentUpdate(sessionIdStr, {
      examStudentId: examStudent._id,
      candidateCode: examStudent.candidateCode,
      trustScore: newScore,
      status: examStudent.status
    });
    if (examStudent.status === 'SUSPENDED') {
      const suspPayload = {
        examStudentId: examStudent._id,
        studentId: examStudent.student._id,
        candidateCode: examStudent.candidateCode,
        reason: `Điểm uy tín giảm về 0 (${event_type})`
      };
      socketService.emitRoomBroadcast(sessionIdStr, 'proctor:suspended', suspPayload);
      socketService.emitRoomBroadcast(sessionIdStr, 'student:suspended', suspPayload);
    }

    socketService.emitRoomBroadcast(sessionIdStr, 'proctor:posture_alert', {
      examStudentId: examStudent._id.toString(),
      candidateCode: examStudent.candidateCode,
      seatRow: examStudent.seatRow,
      seatCol: examStudent.seatCol,
      postureEvent: event_type,
      severity: severity || 'MEDIUM',
      penalty: appliedPenalty,
      newTrustScore: newScore,
      timestamp: new Date()
    });

    return res.json({
      success: true,
      processed: 'CANDIDATE_VIOLATION_LOGGED',
      newTrustScore: newScore
    });
  } catch (error) {
    console.error('Lỗi handleSurveillanceWebhook:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 12. Kiểm tra kết nối Camera thật (RTSP / HTTP / USB Webcam / Video) qua Flask
exports.testCctvConnection = async (req, res) => {
  try {
    const { streamUrl } = req.body;
    if (!streamUrl) {
      return res.status(400).json({ success: false, message: 'Vui lòng cung cấp địa chỉ streamUrl!' });
    }
    const result = await surveillanceService.testConnection(streamUrl);
    return res.json(result);
  } catch (error) {
    return res.status(error.status || 502).json({
      success: false,
      message: error.message || 'Không thể kết nối tới camera'
    });
  }
};

// 13. Quét Camera ONVIF trên mạng LAN
exports.discoverCctvOnvif = async (req, res) => {
  try {
    const result = await surveillanceService.discoverOnvif();
    return res.json(result);
  } catch (error) {
    return res.status(502).json({ success: false, message: error.message, cameras: [] });
  }
};

// 14. Lấy trạng thái các luồng Camera CCTV đang chạy
exports.getCctvStatus = async (req, res) => {
  try {
    const { roomId } = req.query;
    const data = await surveillanceService.listStreams(roomId);
    const streams = (data.streams || []).map((cam) => ({
      ...cam,
      stream_url: maskStreamUrl(cam.stream_url)
    }));
    return res.json({ success: true, total_active_cameras: streams.length, streams });
  } catch (error) {
    return res.json({
      success: false,
      total_active_cameras: 0,
      streams: [],
      error: error.message
    });
  }
};

// 15. Bật toàn bộ Camera đã cấu hình của 1 phòng thi
exports.startRoomCctv = async (req, res) => {
  try {
    const { roomId } = req.params;
    let room = null;
    if (mongoose.Types.ObjectId.isValid(roomId)) {
      room = await ExamRoom.findById(roomId);
    }
    if (!room) {
      room = await ExamRoom.findOne({ code: String(roomId).toUpperCase() });
    }
    if (!room) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy phòng thi!' });
    }

    let cameras = Array.isArray(room.cameras) ? room.cameras.filter((c) => c.isActive !== false && c.streamUrl) : [];
    if (cameras.length === 0 && room.rtspCameraUrl) {
      cameras = [
        {
          cameraId: `${room.code}_CAM1`,
          name: `Camera ${room.code}`,
          position: 'CENTER_CEILING',
          streamUrl: room.rtspCameraUrl,
          targetFps: 3,
          seatRois: Array.isArray(room.polygonRoi) ? room.polygonRoi : []
        }
      ];
    }

    if (cameras.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Phòng thi chưa có camera nào được cấu hình URL!'
      });
    }

    const globalCfg = await getGlobalProctorSettings(false);
    const defaultTargetFps = Number(globalCfg.cctvAiTargetFps || 3);

    const started = [];
    const errors = [];
    for (const cam of cameras) {
      try {
        const resp = await surveillanceService.registerCamera({
          cameraId: cam.cameraId,
          roomId: room._id.toString(),
          cameraName: cam.name || cam.cameraId,
          position: cam.position || 'CENTER_CEILING',
          streamUrl: cam.streamUrl,
          targetFps: Number(cam.targetFps) || defaultTargetFps,
          seatRois: cam.seatRois || []
        });
        if (resp?.camera) {
          started.push({ ...resp.camera, stream_url: maskStreamUrl(resp.camera.stream_url) });
        }
      } catch (e) {
        errors.push({ cameraId: cam.cameraId, error: e.message });
      }
    }

    return res.json({
      success: started.length > 0,
      message: `Đã kích hoạt ${started.length}/${cameras.length} camera cho phòng ${room.code}`,
      cameras: started,
      errors
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 16. Dừng toàn bộ Camera của 1 phòng thi
exports.stopRoomCctv = async (req, res) => {
  try {
    const { roomId } = req.params;
    const result = await surveillanceService.stopRoomCameras(roomId);
    return res.json(result);
  } catch (error) {
    return res.status(502).json({ success: false, message: error.message });
  }
};

// 17. Bật 1 Camera cụ thể (hỗ trợ cả Quick Test Camera mà chưa cần lưu trước vào phòng)
exports.startSingleCamera = async (req, res) => {
  try {
    const { cameraId, roomId, cameraName, position, streamUrl, targetFps, seatRois } = req.body;
    if (!roomId || !streamUrl) {
      return res.status(400).json({ success: false, message: 'Yêu cầu cung cấp roomId và streamUrl!' });
    }
    const globalCfg = await getGlobalProctorSettings(false);
    const cid = cameraId || `${roomId}_CAM_${Date.now()}`;
    const result = await surveillanceService.registerCamera({
      cameraId: cid,
      roomId: String(roomId),
      cameraName: cameraName || cid,
      position: position || 'CENTER_CEILING',
      streamUrl,
      targetFps: Number(targetFps) || Number(globalCfg.cctvAiTargetFps) || 3,
      seatRois: Array.isArray(seatRois) ? seatRois : []
    });
    if (result?.camera) {
      result.camera.stream_url = maskStreamUrl(result.camera.stream_url);
    }
    return res.json(result);
  } catch (error) {
    return res.status(error.status || 502).json({ success: false, message: error.message });
  }
};

// 18. Dừng 1 Camera cụ thể
exports.stopSingleCamera = async (req, res) => {
  try {
    const { cameraId } = req.body;
    if (!cameraId) {
      return res.status(400).json({ success: false, message: 'Thiếu cameraId!' });
    }
    const result = await surveillanceService.stopCamera(cameraId);
    return res.json(result);
  } catch (error) {
    return res.status(error.status || 502).json({ success: false, message: error.message });
  }
};

// 19. Cấp vé ngắn hạn (60s) để trình duyệt mở luồng <img> MJPEG CCTV mà không lộ accessToken chính
exports.issueCctvStreamTicket = (req, res) => {
  try {
    if (!req.user?._id) {
      return res.status(401).json({ success: false, message: 'Chưa xác thực người dùng!' });
    }
    const ticket = jwt.sign(
      { id: String(req.user._id), scope: 'cctv_stream' },
      jwtConfig.secret,
      { algorithm: 'HS256', expiresIn: '60s' }
    );
    return res.json({ success: true, ticket, expiresInSeconds: 60 });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 19b. Proxy luồng video MJPEG trực tiếp về trình duyệt Giám thị (kèm hủy kết nối sạch khi đóng)
exports.streamCctvProxy = (req, res) => {
  const { cameraId } = req.params;
  const overlay = req.query.overlay !== '0';
  surveillanceService.proxyMjpegStream(cameraId, overlay, req, res);
};

// 20. Proxy ảnh Snapshot JPEG từ Camera CCTV
exports.snapshotCctvProxy = async (req, res) => {
  try {
    const { cameraId } = req.params;
    const overlay = req.query.overlay !== '0';
    const buf = await surveillanceService.getSnapshotBuffer(cameraId, overlay);
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'no-store');
    return res.send(buf);
  } catch (error) {
    return res.status(502).json({ success: false, message: error.message });
  }
};

// 21. Lưu ảnh bằng chứng thủ công từ màn hình Giám thị (Webcam thí sinh hoặc CCTV)
exports.saveManualSnapshot = async (req, res) => {
  try {
    const { sessionStudentId, imageBase64, cameraId, note } = req.body;
    if (!imageBase64) {
      return res.status(400).json({ success: false, message: 'Chưa có dữ liệu ảnh để chụp bằng chứng!' });
    }
    let targetExamStudent = null;
    if (sessionStudentId && mongoose.Types.ObjectId.isValid(sessionStudentId)) {
      targetExamStudent = await ExamStudent.findById(sessionStudentId)
        .populate('student')
        .populate('session', 'proctor1 proctor2 inspector');
      if (targetExamStudent && req.user && !isExamOfficeUser(req.user)) {
        const allowed = await isUserAssignedToSession(req.user, targetExamStudent.session);
        if (!allowed) {
          return res.status(403).json({
            success: false,
            code: 'PROCTOR_NOT_ASSIGNED',
            message: 'Truy cập bị từ chối: Bạn không được phân công coi thi cho ca thi của thí sinh này!'
          });
        }
      }
    }

    const snapshotUrl = saveEvidenceImage(imageBase64, `manual_${cameraId || sessionStudentId || 'snap'}`);
    if (!snapshotUrl) {
      return res.status(400).json({ success: false, message: 'Dữ liệu ảnh không hợp lệ!' });
    }

    if (targetExamStudent) {
      const examStudent = targetExamStudent;
      if (examStudent) {
        const violation = await ExamViolation.create({
          session: examStudent.session?._id || examStudent.session,
          examStudent: examStudent._id,
          student: examStudent.student?._id,
          type: 'PROCTOR_INSPECTION',
          severity: 'NONE',
          penalty: 0,
          isProctorPresence: true,
          proctorName: req.user?.fullName || 'Cán bộ coi thi',
          snapshotUrl,
          cameraId: cameraId || 'WEBCAM',
          source: 'MANUAL_SNAPSHOT',
          metadata: { note: note || 'Giám thị chụp ảnh lưu trữ bằng chứng trực tiếp' },
          timestamp: new Date()
        });
        return res.json({
          success: true,
          snapshotUrl,
          violationId: violation._id,
          message: 'Đã chụp và lưu ảnh bằng chứng thành công!'
        });
      }
    }

    return res.json({
      success: true,
      snapshotUrl,
      message: 'Đã lưu ảnh chụp bằng chứng thành công!'
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 22. Kiểm tra sức khỏe cụm dịch vụ AI (FastAPI + Flask Surveillance + Node Core)
exports.getSystemHealth = async (req, res) => {
  try {
    const [faceHealth, survMetrics] = await Promise.all([
      faceAiService.checkHealth(),
      surveillanceService.getMetrics()
    ]);

    return res.json({
      success: true,
      services: {
        core: {
          healthy: true,
          port: Number(process.env.PORT) || 3011,
          mongodbReady: mongoose.connection.readyState === 1
        },
        faceAi: {
          healthy: Boolean(faceHealth?.healthy),
          port: 8000,
          details: faceHealth
        },
        surveillance: {
          healthy: Boolean(survMetrics?.healthy),
          port: 5000,
          engine: survMetrics?.engine || 'OFFLINE',
          poseReady: Boolean(survMetrics?.pose_ready),
          detectReady: Boolean(survMetrics?.detect_ready),
          cpuThreads: survMetrics?.cpu_threads || 0,
          activeCctvStreams: survMetrics?.active_cctv_streams || 0,
          totalPeopleDetected: survMetrics?.total_people_detected || 0,
          error: survMetrics?.error || null
        }
      },
      checkedAt: new Date().toISOString()
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 23. Cấu hình AI & Giám sát Toàn cục (Admin Panel + Public Read cho client làm bài)
exports.getPublicProctorConfig = async (req, res) => {
  try {
    const config = await getGlobalProctorSettings(false);
    return res.json({
      success: true,
      config: {
        enableFaceCheckIn: config.enableFaceCheckIn,
        enableContinuousFaceVerify: config.enableContinuousFaceVerify,
        enableHeadPoseTracking: config.enableHeadPoseTracking,
        enableFaceOcclusionCheck: config.enableFaceOcclusionCheck,
        enableEyeGazeTracking: config.enableEyeGazeTracking,
        enableLivenessCheck: config.enableLivenessCheck,
        livenessMode: config.livenessMode,
        enableYoloForWebcam: config.enableYoloForWebcam,
        enableCctvSurveillance: config.enableCctvSurveillance,
        enableStaffWhitelist: config.enableStaffWhitelist,
        enableMultipleFacesFilter: config.enableMultipleFacesFilter,
        enableAntiCheatBrowser: config.enableAntiCheatBrowser,
        allowInternalCopyPaste: config.allowInternalCopyPaste,
        enableWindowBlurCheck: config.enableWindowBlurCheck,
        windowBlurGraceSeconds: config.windowBlurGraceSeconds,
        kioskFullscreenLock: config.kioskFullscreenLock,
        fullscreenGraceSeconds: config.fullscreenGraceSeconds ?? 5,
        enableEarphoneDetection: config.enableEarphoneDetection !== false,
        exemptEarphoneForAudioExam: config.exemptEarphoneForAudioExam !== false,
        defaultCameraMirror: Boolean(config.defaultCameraMirror),
        tabLeaveLimit: config.tabLeaveLimit,
        orgProfile: config.orgProfile,
        notifications: config.notifications,
        enableEarlyEntryLimit: config.enableEarlyEntryLimit,
        earlyCheckInMinutes: config.earlyCheckInMinutes,
        enableLateLock15m: config.enableLateLock15m,
        webcamInspectIntervalSec: config.webcamInspectIntervalSec,
        faceTrackingIntervalMs: config.faceTrackingIntervalMs,
        screenSnapshotIntervalSec: config.screenSnapshotIntervalSec,
        agentReportIntervalSec: config.agentReportIntervalSec,
        webcamCaptureFps: config.webcamCaptureFps,
        proctorLiveFeedFps: config.proctorLiveFeedFps,
        cctvAiTargetFps: config.cctvAiTargetFps,
        cctvPreviewFps: config.cctvPreviewFps,
        initialScanDelaySec: config.initialScanDelaySec,
        violationConfirmDelaySec: config.violationConfirmDelaySec,
        kycHoldFrames: config.kycHoldFrames,
        kycWarmupSeconds: config.kycWarmupSeconds,
        kycRequireStraightAngle: config.kycRequireStraightAngle,
        kycMinRequiredAngles: config.kycMinRequiredAngles,
        kycStrictQualityCheck: config.kycStrictQualityCheck,
        kycRejectOcclusion: config.kycRejectOcclusion,
        kycCheckCrossAngleConsistency: config.kycCheckCrossAngleConsistency,
        kycPreventDuplicateFace: config.kycPreventDuplicateFace,
        minFaceSizePx: config.minFaceSizePx,
        minBlurScore: config.minBlurScore,
        minBrightness: config.minBrightness,
        maxBrightness: config.maxBrightness,
        maxLightingAsymmetry: config.maxLightingAsymmetry,
        lateLockMinutes: config.lateLockMinutes,
        proctorOverrideMinutes: config.proctorOverrideMinutes,
        maxCheckInAttempts: config.maxCheckInAttempts,
        consecutiveNoFaceLimit: config.consecutiveNoFaceLimit,
        consecutiveImpersonationLimit: config.consecutiveImpersonationLimit,
        consecutivePoseLimit: config.consecutivePoseLimit,
        consecutiveGazeLimit: config.consecutiveGazeLimit,
        consecutiveOccludedLimit: config.consecutiveOccludedLimit,
        consecutiveSpoofLimit: config.consecutiveSpoofLimit,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.getAdminProctorConfig = async (req, res) => {
  try {
    const config = await getGlobalProctorSettings(true);
    return res.json({
      success: true,
      config,
      defaults: DEFAULT_PROCTOR_SETTINGS,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateAdminProctorConfig = async (req, res) => {
  try {
    const current = await getGlobalProctorSettings(true);
    const nextConfig = sanitizeProctorSettingsPayload(req.body || {}, current);

    const savedDoc = await ProctorSetting.findOneAndUpdate(
      { key: 'GLOBAL_PROCTOR_CONFIG' },
      {
        $set: {
          ...nextConfig,
          updatedBy: req.user?._id || null,
        },
      },
      { upsert: true, new: true }
    ).lean();

    invalidateProctorSettingsCache();
    const resolved = sanitizeProctorSettingsPayload(savedDoc, DEFAULT_PROCTOR_SETTINGS);

    // Đồng bộ nóng sang cả Python Face AI (8000) và Flask Surveillance (5000)
    const [aiSyncRes, survSyncRes] = await Promise.allSettled([
      faceAiService.syncRuntimeConfig(resolved),
      surveillanceService.syncRuntimeConfig(resolved),
    ]);

    return res.json({
      success: true,
      message: 'Đã lưu cấu hình thông số AI & Giám sát phòng thi!',
      config: resolved,
      aiSync: aiSyncRes.status === 'fulfilled' ? aiSyncRes.value : { success: false },
      survSync: survSyncRes.status === 'fulfilled' ? survSyncRes.value : { success: false },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.resetAdminProctorConfig = async (req, res) => {
  try {
    const savedDoc = await ProctorSetting.findOneAndUpdate(
      { key: 'GLOBAL_PROCTOR_CONFIG' },
      {
        $set: {
          ...DEFAULT_PROCTOR_SETTINGS,
          updatedBy: req.user?._id || null,
        },
      },
      { upsert: true, new: true }
    ).lean();

    invalidateProctorSettingsCache();
    const resolved = sanitizeProctorSettingsPayload(savedDoc, DEFAULT_PROCTOR_SETTINGS);
    const [aiSyncRes, survSyncRes] = await Promise.allSettled([
      faceAiService.syncRuntimeConfig(resolved),
      surveillanceService.syncRuntimeConfig(resolved),
    ]);

    return res.json({
      success: true,
      message: 'Đã khôi phục thông số AI & Giám sát về mặc định!',
      config: resolved,
      aiSync: aiSyncRes.status === 'fulfilled' ? aiSyncRes.value : { success: false },
      survSync: survSyncRes.status === 'fulfilled' ? survSyncRes.value : { success: false },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

