const mongoose = require('mongoose');
const ExamSession = require('../models/examSession.model');
const ExamRoom = require('../models/examRoom.model');
const ExamStudent = require('../models/examStudent.model');
const ExamViolation = require('../models/examViolation.model');
const Course = require('../models/course.model');
const Student = require('../models/student.model');
const Teacher = require('../models/teacher.model');
const User = require('../models/user.model');
const faceAiService = require('./faceAi.service');
const socketService = require('./socket.service');
const {
  verifyCandidateOwnership,
  isExamOfficeUser,
  isUserAssignedToSession,
} = require('../middlewares/examAuth.middleware');

function canQueryModel(Model, method = 'findOne') {
  return Boolean(
    Model &&
      typeof Model[method] === 'function' &&
      (mongoose.connection.readyState === 1 || Model[method] !== mongoose.Model[method])
  );
}

async function buildAssignedSessionFilter(user) {
  if (!user) return { _id: null };
  const staffIds = [user._id, user.id, user.teacherId].filter(Boolean);
  if ((user._id || user.email) && canQueryModel(Teacher, 'findOne')) {
    try {
      const orConds = [];
      if (user._id) orConds.push({ userId: user._id });
      if (user.email) orConds.push({ email: user.email });
      if (orConds.length > 0) {
        const tDoc = await Teacher.findOne({ $or: orConds }).select('_id').lean();
        if (tDoc?._id) staffIds.push(tDoc._id);
      }
    } catch (_) {}
  }
  const uniqueIds = [...new Set(staffIds.map(String))];
  if (uniqueIds.length === 0) return { _id: null };
  return {
    $or: [
      { proctor1: { $in: uniqueIds } },
      { proctor2: { $in: uniqueIds } },
      { inspector: { $in: uniqueIds } },
    ],
  };
}
const { resolveEffectiveSessionConfig, getPenaltyForEvent } = require('../utils/proctorConfig.helper');

/**
 * =========================================================================
 * PROCTOR SERVICE — DỊCH VỤ GIÁM SÁT REALTIME, AN NINH & XỬ LÝ VI PHẠM
 * Tuân thủ Single Responsibility Principle (SRP) & Dependency Inversion (DIP)
 * =========================================================================
 */

const ANTI_CHEAT_RULES = {
  'DEVTOOLS_OPEN': {
    severity: 'CRITICAL',
    penalty: 30,
    title: 'Mở công cụ lập trình Developer Tools (F12/Inspect)',
    message: 'Phát hiện hành vi mở F12 hoặc kiểm tra mã nguồn trang thi'
  },
  'TAB_SWITCH': {
    severity: 'MEDIUM',
    penalty: 10,
    title: 'Rời màn hình làm bài / Chuyển Tab',
    message: 'Thí sinh chuyển sang tab hoặc ứng dụng khác ngoài phòng thi'
  },
  'WINDOW_BLUR': {
    severity: 'LOW',
    penalty: 5,
    title: 'Mất tiêu điểm cửa sổ bài thi',
    message: 'Thí sinh chuyển tiêu điểm ra ứng dụng khác / màn hình phụ quá thời gian cho phép'
  },
  'COPY_PASTE': {
    severity: 'MEDIUM',
    penalty: 10,
    title: 'Sao chép / Dán dữ liệu từ ngoài bài thi',
    message: 'Phát hiện thao tác sao chép/dán nội dung từ nguồn bên ngoài bài thi'
  },
  'FULLSCREEN_EXIT': {
    severity: 'MEDIUM',
    penalty: 10,
    title: 'Thoát chế độ toàn màn hình',
    message: 'Thí sinh thoát khỏi giao diện thi bảo mật'
  },
  'RIGHT_CLICK': {
    severity: 'LOW',
    penalty: 5,
    title: 'Chuột phải bị chặn',
    message: 'Thao tác menu ngữ cảnh bị vô hiệu hóa theo quy chế'
  },
  'LOOK_AWAY': {
    severity: 'LOW',
    penalty: 5,
    title: 'Nhìn lệch khỏi màn hình quá lâu',
    message: 'Camera AI phát hiện thí sinh liếc nhìn ra ngoài màn hình'
  },
  'EYE_GAZE_AWAY': {
    severity: 'LOW',
    penalty: 5,
    title: 'Đảo mắt / Liếc con ngươi bất thường',
    message: 'AI phát hiện con ngươi liếc lệch sang hướng khác dù đầu vẫn giữ thẳng'
  },
  'SPOOF_DETECTED': {
    severity: 'CRITICAL',
    penalty: 30,
    title: 'Giả mạo ảnh tĩnh / màn hình trước webcam',
    message: 'Hệ thống Liveness phát hiện nguy cơ dùng ảnh hoặc video giả mạo'
  },
  'NO_FACE': {
    severity: 'MEDIUM',
    penalty: 10,
    title: 'Rời khỏi vị trí ngồi thi',
    message: 'Không phát hiện khuôn mặt thí sinh trước webcam'
  },
  'MULTIPLE_FACES': {
    severity: 'HIGH',
    penalty: 15,
    title: 'Phát hiện nhiều người trước camera',
    message: 'Có người lạ xuất hiện trong khu vực làm bài của thí sinh'
  },
  'PHONE_DETECTED': {
    severity: 'HIGH',
    penalty: 20,
    title: 'Phát hiện sử dụng điện thoại di động',
    message: 'Camera AI phát hiện vật thể nghi vấn điện thoại trong phòng thi'
  },
  'EARPHONE_DETECTED': {
    severity: 'MEDIUM',
    penalty: 10,
    title: 'Phát hiện đeo tai nghe / thiết bị âm thanh',
    message: 'Hệ thống phát hiện thí sinh đang đeo hoặc kết nối tai nghe trong phòng thi'
  },
  'IMPERSONATION_DETECTED': {
    severity: 'CRITICAL',
    penalty: 50,
    title: 'Nghi vấn tráo người thi hộ',
    message: 'Khuôn mặt trước camera không khớp với Vector Căn cước Gốc'
  },
  'VIRTUAL_CAMERA_DETECTED': {
    severity: 'CRITICAL',
    penalty: 30,
    title: 'Phát hiện thiết bị camera ảo (OBS / ManyCam / DroidCam)',
    message: 'Hệ thống phát hiện nguồn video đến từ phần mềm giả lập camera thay vì webcam vật lý'
  },
  'SCREEN_SHARE_STOPPED': {
    severity: 'HIGH',
    penalty: 15,
    title: 'Dừng chia sẻ màn hình giám sát',
    message: 'Thí sinh đã tắt chia sẻ toàn màn hình trong khi đang làm bài'
  },
  'SCREEN_SHARE_NOT_FULL': {
    severity: 'MEDIUM',
    penalty: 10,
    title: 'Chỉ chia sẻ một cửa sổ thay vì toàn màn hình',
    message: 'Ca thi yêu cầu chia sẻ TOÀN BỘ màn hình, thí sinh chỉ chọn một cửa sổ/tab'
  },
  'UNAUTHORIZED_APP': {
    severity: 'HIGH',
    penalty: 10,
    title: 'Mở ứng dụng ngoài danh sách cho phép',
    message: 'ExamGuard Agent phát hiện ứng dụng không nằm trong danh sách được phép của ca thi'
  },
  'REMOTE_CONTROL_APP_DETECTED': {
    severity: 'CRITICAL',
    penalty: 30,
    title: 'Phát hiện công cụ điều khiển từ xa / quay màn hình',
    message: 'ExamGuard Agent phát hiện phần mềm điều khiển từ xa hoặc quay màn hình đang chạy'
  }
};

// Các sự kiện toàn vẹn thiết bị luôn được ghi nhận kể cả khi tắt "Chống chuyển thẻ trình duyệt"
// (ca thi App ngoài tắt anti-cheat trình duyệt nhưng vẫn phải bắt camera ảo / màn hình / tiến trình)
const ALWAYS_ON_EVENT_TYPES = new Set([
  'VIRTUAL_CAMERA_DETECTED',
  'SCREEN_SHARE_STOPPED',
  'SCREEN_SHARE_NOT_FULL',
  'UNAUTHORIZED_APP',
  'REMOTE_CONTROL_APP_DETECTED',
]);

/**
 * Cập nhật nguyên tử (Atomic) điểm uy tín trustScore & trạng thái status bằng Aggregation Pipeline
 * trong MongoDB findOneAndUpdate — triệt tiêu hoàn toàn Race Condition / Lost Update khi nhiều
 * nguồn vi phạm (Webcam AI, CCTV, Browser Anti-Cheat, Dismiss) ghi đồng thời.
 */
async function applyAtomicTrustDelta(
  examStudentId,
  {
    delta = 0,
    suspThresh = 50,
    autoSuspendOnZero = true,
    forceSuspend = false,
    allowReopenFromSuspended = false,
    extraSet = null,
  } = {}
) {
  const numDelta = Number(delta) || 0;
  const numSuspThresh = Number(suspThresh) || 50;

  const stage1Set = {
    ...(extraSet && typeof extraSet === 'object' ? extraSet : {}),
    trustScore: {
      $min: [100, { $max: [0, { $add: [{ $ifNull: ['$trustScore', 100] }, numDelta] }] }],
    },
  };

  let statusExpr = '$status';
  if (forceSuspend) {
    statusExpr = 'SUSPENDED';
  } else if (numDelta < 0) {
    statusExpr = {
      $cond: [
        { $and: [{ $lte: ['$trustScore', 0] }, { $literal: Boolean(autoSuspendOnZero) }] },
        'SUSPENDED',
        {
          $cond: [
            {
              $and: [
                { $lt: ['$trustScore', numSuspThresh] },
                { $in: ['$status', ['IN_EXAM', 'CHECKED_IN']] },
              ],
            },
            'SUSPICIOUS',
            '$status',
          ],
        },
      ],
    };
  } else if (numDelta > 0 && allowReopenFromSuspended) {
    statusExpr = {
      $cond: [
        {
          $and: [
            { $ne: ['$disciplinePenalty', 'SUSPENSION_0'] },
            { $gt: ['$trustScore', 0] },
            { $in: ['$status', ['SUSPENDED', 'SUSPICIOUS']] },
          ],
        },
        {
          $cond: [{ $gte: ['$trustScore', numSuspThresh] }, 'IN_EXAM', 'SUSPICIOUS'],
        },
        '$status',
      ],
    };
  }

  return ExamStudent.findOneAndUpdate(
    { _id: examStudentId },
    [{ $set: stage1Set }, { $set: { status: statusExpr } }],
    // updatePipeline: B\u1eaft bu\u1ed9c \u0111\u1ec3 Mongoose ch\u1ea5p nh\u1eadn c\u1eadp nh\u1eadt b\u1eb1ng aggregation pipeline (thi\u1ebfu s\u1ebd n\u00e9m l\u1ed7i)
    { returnDocument: 'after', updatePipeline: true }
  );
}

class ProctorService {
  /**
   * 1. Lấy trạng thái Realtime Phòng thi (Sơ đồ bàn, thí sinh & vi phạm)
   */
  async getLiveRoomState(sessionId, requestUser = null) {
    const isFallbackLookup = !sessionId || sessionId === 'fallback_session' || sessionId === 'latest';
    let session = null;

    if (!isFallbackLookup) {
      if (!mongoose.Types.ObjectId.isValid(sessionId)) {
        const err = new Error('Mã định danh ca thi trên đường dẫn không hợp lệ!');
        err.status = 400;
        err.code = 'INVALID_SESSION_ID';
        throw err;
      }
      session = await ExamSession.findById(sessionId)
        .populate('room')
        .populate('subject', 'name courseCode')
        .populate('proctor1', 'fullName email')
        .populate('proctor2', 'fullName email')
        .populate('inspector', 'fullName email');

      if (!session) {
        const err = new Error('Không tìm thấy ca thi yêu cầu hoặc ca thi đã bị xóa!');
        err.status = 404;
        err.code = 'SESSION_NOT_FOUND';
        throw err;
      }

      if (requestUser && !isExamOfficeUser(requestUser)) {
        const allowed = await isUserAssignedToSession(requestUser, session);
        if (!allowed) {
          const err = new Error('Truy cập bị từ chối: Bạn không được phân công coi thi hoặc thanh tra cho ca thi này!');
          err.status = 403;
          err.code = 'PROCTOR_NOT_ASSIGNED';
          throw err;
        }
      }
    } else if (requestUser && !isExamOfficeUser(requestUser)) {
      const assignedFilter = await buildAssignedSessionFilter(requestUser);
      session = await ExamSession.findOne(assignedFilter)
        .sort({ createdAt: -1 })
        .populate('room')
        .populate('subject', 'name courseCode')
        .populate('proctor1', 'fullName email')
        .populate('proctor2', 'fullName email')
        .populate('inspector', 'fullName email');

      if (!session) {
        const err = new Error('Truy cập bị từ chối: Bạn hiện chưa được phân công coi thi hoặc thanh tra cho ca thi nào!');
        err.status = 403;
        err.code = 'PROCTOR_NOT_ASSIGNED';
        throw err;
      }
    } else {
      session = await ExamSession.findOne()
        .sort({ createdAt: -1 })
        .populate('room')
        .populate('subject', 'name courseCode')
        .populate('proctor1', 'fullName email')
        .populate('proctor2', 'fullName email')
        .populate('inspector', 'fullName email');
    }

    if (!session) {
      const err = new Error('Chưa có ca thi nào trên hệ thống!');
      err.status = 404;
      err.code = 'NO_EXAM_SESSION';
      throw err;
    }

    const realSessionId = session._id;
    const students = await ExamStudent.find({ session: realSessionId })
      .populate('student', 'fullName name studentCode email phone faceImage')
      .sort({ seatRow: 1, seatCol: 1 });

    const recentViolations = await ExamViolation.find({ session: realSessionId })
      .populate('examStudent', 'candidateCode seatRow seatCol')
      .populate('student', 'fullName name studentCode')
      .sort({ createdAt: -1 })
      .limit(30);

    return {
      session,
      room: session.room,
      students,
      recentViolations
    };
  }

  buildAssignedSessionFilter(user) {
    return buildAssignedSessionFilter(user);
  }

  /**
   * 2. Quét & Xác thực Khuôn mặt Thí sinh lúc Check-in vào phòng thi (Face Check-In Gate - Fail-Closed)
   */
  async verifyCheckIn({ sessionStudentId, imageBuffer, deviceSessionId = '', requestUser = null }) {
    const examStudent = await ExamStudent.findById(sessionStudentId)
      .populate('session')
      .populate('student');

    if (!examStudent) {
      const err = new Error('Không tìm thấy thông tin thí sinh trong ca thi!');
      err.status = 404;
      throw err;
    }

    if (requestUser && !verifyCandidateOwnership(requestUser, examStudent)) {
      const err = new Error('Truy cập bị từ chối: Bạn không có quyền thực hiện check-in cho thí sinh khác!');
      err.status = 403;
      throw err;
    }

    const student = examStudent.student;
    const session = examStudent.session;
    const config = await resolveEffectiveSessionConfig(session);
    const maxAttempts = config.maxCheckInAttempts || 3;
    const checkInThreshold = Number(config.checkInSimilarityThreshold || 0.62);

    // 0. Kiểm tra cổng mở phòng chờ / điểm danh trước giờ thi (earlyCheckInMinutes)
    if (session?.startTime) {
      const startTimeMs = new Date(session.startTime).getTime();
      const nowMs = Date.now();
      const earlyLimitMin =
        config.earlyCheckInMinutes !== undefined && Number.isFinite(Number(config.earlyCheckInMinutes))
          ? Math.max(0, Number(config.earlyCheckInMinutes))
          : 30;
      if (config.enableEarlyEntryLimit !== false && earlyLimitMin > 0 && nowMs < startTimeMs) {
        const openAtMs = startTimeMs - earlyLimitMin * 60000;
        if (nowMs < openAtMs) {
          const openAtStr = new Date(openAtMs).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
          const err = new Error(`Cổng điểm danh chưa mở! Phòng thi chỉ mở trước giờ bắt đầu ${earlyLimitMin} phút (từ ${openAtStr}).`);
          err.status = 403;
          err.code = 'TOO_EARLY_CHECKIN';
          err.verified = false;
          throw err;
        }
      }
    }

    // 1. Nếu bàn thi đã bị khóa sau N lần thất bại -> Bắt buộc Giám thị Force Check-in
    if (examStudent.isCheckInLocked) {
      const err = new Error('Cổng Check-in đã bị khóa do xác thực khuôn mặt thất bại quá số lần quy định. Vui lòng liên hệ Giám thị để mở khóa đặc cách!');
      err.status = 403;
      err.code = 'CHECKIN_LOCKED';
      err.isCheckInLocked = true;
      err.attempts = examStudent.checkInAttemptCount || maxAttempts;
      err.maxAttempts = maxAttempts;
      err.verified = false;
      throw err;
    }

    const isBeforeStartTime = Boolean(session?.startTime && Date.now() < new Date(session.startTime).getTime());

    // 2. Nếu ca thi tắt cổng Face Check-in (ví dụ ONLINE_QUIZ / cấu hình giảng viên)
    if (config.enableFaceCheckIn === false) {
      examStudent.status = isBeforeStartTime ? 'CHECKED_IN' : 'IN_EXAM';
      examStudent.checkinAt = new Date();
      examStudent.checkinFaceSimilarity = 1.0;
      if (!isBeforeStartTime && !examStudent.startedAt) examStudent.startedAt = new Date();
      examStudent.checkInAttemptCount = 0;
      examStudent.isCheckInLocked = false;
      examStudent.biometricMonitorMode = 'POSE_AND_BROWSER_ONLY';
      if (deviceSessionId) examStudent.deviceSessionId = String(deviceSessionId);
      await examStudent.save();

      if (session?._id) {
        socketService.emitRoomBroadcast(session._id, 'proctor:student_checked_in', {
          examStudentId: examStudent._id,
          candidateCode: examStudent.candidateCode,
          biometricMonitorMode: examStudent.biometricMonitorMode,
        });
        socketService.emitStudentUpdate(session._id, {
          examStudentId: examStudent._id,
          candidateCode: examStudent.candidateCode,
          status: examStudent.status,
          trustScore: examStudent.trustScore,
          checkinAt: examStudent.checkinAt,
          checkinFaceSimilarity: examStudent.checkinFaceSimilarity,
          biometricMonitorMode: examStudent.biometricMonitorMode,
        });
      }
      return {
        verified: true,
        similarity: 100,
        biometricMonitorMode: examStudent.biometricMonitorMode,
        student: {
          name: student?.fullName || student?.name || 'Thí sinh',
          studentCode: student?.studentCode,
          candidateCode: examStudent.candidateCode,
          seatRow: examStudent.seatRow,
          seatCol: examStudent.seatCol,
          seatPin: examStudent.seatPin
        },
        message: 'Check-in thành công (Face Check-in đã tắt theo cấu hình ca thi).'
      };
    }

    if (!imageBuffer) {
      const err = new Error('Thiếu dữ liệu ảnh khuôn mặt từ webcam!');
      err.status = 400;
      err.verified = false;
      throw err;
    }

    // 3. Khóa tuyệt đối nếu sinh viên chưa hoàn thành KYC 5 góc (hoặc chưa được đặc cách Force Check-in)
    const hasKyc = Boolean(student && (student.isFaceKyc || (Array.isArray(student.faceEmbedding) && student.faceEmbedding.length > 0)));
    if (!hasKyc) {
      const err = new Error('Tài khoản chưa hoàn thành KYC khuôn mặt 5 góc. Vui lòng hoàn tất eKYC trong hồ sơ hoặc nhờ Giám thị Force Check-in đặc cách!');
      err.status = 403;
      err.code = 'KYC_REQUIRED';
      err.verified = false;
      err.kycRequired = true;
      throw err;
    }

    const candidateIdentifiers = [...new Set([
      student.studentCode,
      student._id ? student._id.toString() : null,
      student.userId ? student.userId.toString() : null,
      student.user ? student.user.toString() : null,
      student.email
    ].filter(Boolean))];

    let verifyResult = null;
    let verified = false;
    let similarity = 0;
    let aiReachable = false;

    for (const idToTry of candidateIdentifiers) {
      try {
        const resAI = await faceAiService.verifyFace({
          imageBuffer,
          employeeId: idToTry,
          threshold: checkInThreshold,
          checkLiveness: config.enableLivenessCheck !== false && config.livenessMode !== 'OFF'
        });
        aiReachable = true;
        if (resAI) {
          const curSim = Number(resAI.similarity || 0);
          if (!verifyResult || curSim >= Number(verifyResult.similarity || 0)) {
            verifyResult = resAI;
            similarity = curSim;
          }
          if (resAI.verified === true || resAI.matched === true) {
            verifyResult = resAI;
            verified = true;
            similarity = curSim || 0.9;
            break;
          }
          if (resAI.reason_code === 'IMPERSONATION_BLOCKED') {
            break;
          }
        }
      } catch (aiErr) {
        console.warn(`Face AI verifyCheckIn warning (${idToTry}):`, aiErr.message);
      }
    }

    // 4. Phát hiện nghi vấn Song sinh giống nhau -> Yêu cầu Giám thị xác nhận lớp 2
    if (verified && (verifyResult?.ambiguous_twin || student.biometricFlag === 'IDENTICAL_TWIN')) {
      await ExamViolation.create({
        session: session._id,
        examStudent: examStudent._id,
        student: student._id,
        type: 'TWIN_VERIFICATION_REQUIRED',
        severity: 'HIGH',
        penalty: 0,
        source: 'CHECKIN_GATE',
        metadata: {
          similarity,
          twinCandidateId: verifyResult?.twin_candidate_id || null,
          biometricFlag: student.biometricFlag,
        },
      });
      socketService.emitRoomBroadcast(session._id, 'proctor:twin_alert', {
        examStudentId: examStudent._id,
        studentName: student.fullName || student.name,
        studentCode: student.studentCode,
        candidateCode: examStudent.candidateCode,
        seatRow: examStudent.seatRow,
        seatCol: examStudent.seatCol,
        similarity: Math.round(similarity * 100),
      });

      const err = new Error('Hệ thống phát hiện độ tương đồng sát nhau (trường hợp song sinh). Cần Giám thị xác nhận lớp 2 (Force Check-in / Duyệt song sinh) để mở đề!');
      err.status = 403;
      err.code = 'TWIN_VERIFICATION_REQUIRED';
      err.requiresProctorTwinConfirm = true;
      err.verified = false;
      err.similarity = Math.round(similarity * 100);
      throw err;
    }

    // 5. Fail-Closed: Không bao giờ cho qua khi AI lỗi / không khớp -> tăng biến đếm & khóa ở ngưỡng 3
    if (!verified) {
      examStudent.checkInAttemptCount = (examStudent.checkInAttemptCount || 0) + 1;
      const lockedNow = examStudent.checkInAttemptCount >= maxAttempts;
      const reasonCode = !aiReachable
        ? 'AI_UNAVAILABLE'
        : (verifyResult?.reason_code || 'FACE_MISMATCH');

      if (lockedNow) {
        examStudent.isCheckInLocked = true;
        examStudent.checkInLockReason = reasonCode;
        await examStudent.save();

        await ExamViolation.create({
          session: session._id,
          examStudent: examStudent._id,
          student: student._id,
          type: 'CHECKIN_LOCKED',
          severity: 'CRITICAL',
          penalty: 0,
          source: 'CHECKIN_GATE',
          metadata: {
            attempts: examStudent.checkInAttemptCount,
            maxAttempts,
            similarity,
            reasonCode,
          },
        });

        socketService.emitRoomBroadcast(session._id, 'proctor:checkin_locked', {
          examStudentId: examStudent._id,
          studentId: student._id,
          studentName: student.fullName || student.name,
          candidateCode: examStudent.candidateCode,
          seatRow: examStudent.seatRow,
          seatCol: examStudent.seatCol,
          attempts: examStudent.checkInAttemptCount,
          reasonCode,
        });
        socketService.emitStudentUpdate(session._id, {
          examStudentId: examStudent._id,
          isCheckInLocked: true,
          checkInAttemptCount: examStudent.checkInAttemptCount,
          status: examStudent.status,
        });
      } else {
        await examStudent.save();
      }

      const reasonMessages = {
        EYE_OCCLUDED: 'Vui lòng tháo kính râm hoặc bỏ vật che mắt khi Check-in!',
        MOUTH_OCCLUDED: 'Vui lòng tháo khẩu trang hoặc bỏ vật che miệng khi Check-in!',
        LIVENESS_FAILED: 'Không đạt kiểm tra người thật (vui lòng tránh ánh sáng lóa hoặc ảnh tĩnh)!',
        IMPERSONATION_BLOCKED: 'CẢNH BÁO: Khuôn mặt trùng khớp với sinh viên khác trong hệ thống!',
        GREY_ZONE_MATCH: 'Khuôn mặt ở vùng xám, vui lòng nhìn thẳng rõ sáng hơn hoặc nhờ Giám thị đặc cách!',
        AI_UNAVAILABLE: 'Dịch vụ Face AI đang bận hoặc không phản hồi. Hệ thống từ chối mở cổng tự động!',
      };

      const msgPrefix = lockedNow
        ? `Cổng Check-in đã BỊ KHÓA sau ${examStudent.checkInAttemptCount}/${maxAttempts} lần thất bại. Vui lòng nhờ Giám thị Force Check-in! `
        : `Xác thực thất bại (Lần ${examStudent.checkInAttemptCount}/${maxAttempts}): `;

      const err = new Error(msgPrefix + (reasonMessages[reasonCode] || 'Khuôn mặt trước camera KHÔNG TRÙNG KHỚP với hồ sơ sinh viên!'));
      err.status = lockedNow ? 403 : 400;
      err.code = lockedNow ? 'CHECKIN_LOCKED' : reasonCode;
      err.verified = false;
      err.isCheckInLocked = lockedNow;
      err.attempts = examStudent.checkInAttemptCount;
      err.maxAttempts = maxAttempts;
      err.similarity = Math.round((similarity || 0) * 100);
      throw err;
    }

    // 6. Xác thực thành công -> Ghi nhận CHECKED_IN (nếu trước giờ thi) hoặc IN_EXAM (nếu đã tới giờ thi)
    const nowBeforeStart = Boolean(session?.startTime && Date.now() < new Date(session.startTime).getTime());
    examStudent.status = nowBeforeStart ? 'CHECKED_IN' : 'IN_EXAM';
    examStudent.checkinAt = new Date();
    examStudent.checkinFaceSimilarity = Math.round(similarity * 100) / 100;
    if (!nowBeforeStart && !examStudent.startedAt) examStudent.startedAt = new Date();
    examStudent.checkInAttemptCount = 0;
    examStudent.isCheckInLocked = false;
    examStudent.checkInLockReason = '';
    examStudent.biometricMonitorMode = 'KYC_1_TO_1';
    if (deviceSessionId) {
      examStudent.deviceSessionId = String(deviceSessionId);
    }
    await examStudent.save();

    if (session?._id) {
      socketService.emitRoomBroadcast(session._id, 'proctor:student_checked_in', {
        examStudentId: examStudent._id,
        candidateCode: examStudent.candidateCode,
        similarity: Math.round(similarity * 100),
        biometricMonitorMode: examStudent.biometricMonitorMode,
      });
      socketService.emitStudentUpdate(session._id, {
        examStudentId: examStudent._id,
        candidateCode: examStudent.candidateCode,
        status: examStudent.status,
        trustScore: examStudent.trustScore,
        checkinAt: examStudent.checkinAt,
        checkinFaceSimilarity: examStudent.checkinFaceSimilarity,
        isCheckInLocked: false,
        biometricMonitorMode: examStudent.biometricMonitorMode,
      });
    }

    return {
      verified: true,
      similarity: Math.round(similarity * 100),
      biometricMonitorMode: examStudent.biometricMonitorMode,
      student: {
        name: student.fullName || student.name || 'Thí sinh',
        studentCode: student.studentCode,
        candidateCode: examStudent.candidateCode,
        seatRow: examStudent.seatRow,
        seatCol: examStudent.seatCol,
        seatPin: examStudent.seatPin
      },
      message: 'Xác thực khuôn mặt & Chỗ ngồi thành công! Đang chuyển vào phòng thi...'
    };
  }

  /**
   * 2B. Giám thị Force Check-in đặc cách (với 3 chế độ giám sát an toàn)
   */
  async forceCheckIn({
    examStudentId,
    proctorUserId,
    reason = '',
    reasonCategory = 'OTHER',
    biometricMonitorMode = null,
    imageBuffer = null,
    snapshotBase64 = '',
  }) {
    const examStudent = await ExamStudent.findById(examStudentId)
      .populate('session')
      .populate('student');

    if (!examStudent) {
      const err = new Error('Không tìm thấy thí sinh trong ca thi!');
      err.status = 404;
      throw err;
    }

    const validCategories = ['NONE', 'NO_KYC', 'CAMERA_ERROR', 'LIGHTING_FAIL', 'TWIN_AMBIGUITY', 'MEDICAL_BANDAGE', 'OTHER'];
    const resolvedCategory = validCategories.includes(reasonCategory) ? reasonCategory : 'OTHER';

    const validModes = ['SESSION_ANCHOR_1_TO_1', 'POSE_AND_BROWSER_ONLY', 'MANUAL_PROCTOR_ONLY'];
    let buf = imageBuffer;
    if (!buf && snapshotBase64 && typeof snapshotBase64 === 'string') {
      const cleanB64 = snapshotBase64.includes(',') ? snapshotBase64.split(',')[1] : snapshotBase64;
      if (cleanB64) buf = Buffer.from(cleanB64, 'base64');
    }

    let resolvedMode = validModes.includes(biometricMonitorMode) ? biometricMonitorMode : null;
    if (!resolvedMode) {
      if (resolvedCategory === 'CAMERA_ERROR') resolvedMode = 'MANUAL_PROCTOR_ONLY';
      else if (resolvedCategory === 'MEDICAL_BANDAGE') resolvedMode = 'POSE_AND_BROWSER_ONLY';
      else resolvedMode = buf ? 'SESSION_ANCHOR_1_TO_1' : 'POSE_AND_BROWSER_ONLY';
    }

    let anchorNote = '';
    if (resolvedMode === 'SESSION_ANCHOR_1_TO_1') {
      if (buf) {
        try {
          const anchorRes = await faceAiService.extractEmbedding(buf);
          if (anchorRes && anchorRes.success && Array.isArray(anchorRes.embedding) && anchorRes.embedding.length > 0) {
            examStudent.sessionAnchorEmbedding = anchorRes.embedding;
          } else {
            resolvedMode = 'POSE_AND_BROWSER_ONLY';
            anchorNote = 'Không trích xuất được vector Session Anchor từ ảnh chụp, tự động chuyển sang POSE_AND_BROWSER_ONLY.';
          }
        } catch (embErr) {
          resolvedMode = 'POSE_AND_BROWSER_ONLY';
          anchorNote = `Lỗi trích xuất Session Anchor (${embErr.message}), chuyển sang POSE_AND_BROWSER_ONLY.`;
        }
      } else {
        resolvedMode = 'POSE_AND_BROWSER_ONLY';
        anchorNote = 'Không có ảnh chụp hiện trường để tạo Session Anchor, áp dụng POSE_AND_BROWSER_ONLY.';
      }
    }

    examStudent.status = 'IN_EXAM';
    examStudent.isCheckInLocked = false;
    examStudent.checkInLockReason = '';
    examStudent.checkInAttemptCount = 0;
    examStudent.checkinAt = examStudent.checkinAt || new Date();
    if (!examStudent.startedAt) examStudent.startedAt = new Date();
    examStudent.biometricMonitorMode = resolvedMode;
    examStudent.forceCheckIn = {
      isForced: true,
      reason: (reason || `Đặc cách (${resolvedCategory})`).trim(),
      reasonCategory: resolvedCategory,
      approvedBy: proctorUserId || null,
      approvedAt: new Date(),
    };
    await examStudent.save();

    const auditViolation = await ExamViolation.create({
      session: examStudent.session._id,
      examStudent: examStudent._id,
      student: examStudent.student?._id,
      type: 'FORCE_CHECKIN_OVERRIDE',
      severity: 'NONE',
      penalty: 0,
      isProctorPresence: true,
      source: 'PROCTOR_MANUAL',
      metadata: {
        reason: examStudent.forceCheckIn.reason,
        reasonCategory: resolvedCategory,
        biometricMonitorMode: resolvedMode,
        approvedBy: proctorUserId || null,
        hasSessionAnchor: Array.isArray(examStudent.sessionAnchorEmbedding) && examStudent.sessionAnchorEmbedding.length > 0,
        anchorNote,
      },
    });

    if (examStudent.session?._id) {
      socketService.emitRoomBroadcast(examStudent.session._id, 'proctor:force_checkin_approved', {
        examStudentId: examStudent._id,
        studentId: examStudent.student?._id,
        candidateCode: examStudent.candidateCode,
        biometricMonitorMode: resolvedMode,
        reason: examStudent.forceCheckIn.reason,
        reasonCategory: resolvedCategory,
      });
      socketService.emitStudentUpdate(examStudent.session._id, {
        examStudentId: examStudent._id,
        candidateCode: examStudent.candidateCode,
        status: examStudent.status,
        trustScore: examStudent.trustScore,
        isCheckInLocked: false,
        biometricMonitorMode: resolvedMode,
        forceCheckIn: examStudent.forceCheckIn,
      });
    }

    return {
      verified: true,
      forced: true,
      biometricMonitorMode: resolvedMode,
      forceCheckIn: examStudent.forceCheckIn,
      auditViolationId: auditViolation._id,
      note: anchorNote,
      message: `Đã duyệt đặc cách Check-in (${resolvedMode}) cho thí sinh.`
    };
  }

  /**
   * 3. Ghi nhận vi phạm chống gian lận trình duyệt (Anti-Cheat Event)
   */
  async logAntiCheatEvent({
    sessionStudentId,
    eventType,
    details,
    requestUser = null,
    penaltyOverride = null,
    sourceOverride = null,
    skipCooldown = false,
  }) {
    const examStudent = await ExamStudent.findById(sessionStudentId)
      .populate('session')
      .populate('student');

    if (!examStudent) {
      const err = new Error('Thí sinh không tồn tại!');
      err.status = 404;
      throw err;
    }

    if (requestUser && !verifyCandidateOwnership(requestUser, examStudent)) {
      const err = new Error('Truy cập bị từ chối: Bạn không có quyền gửi sự kiện cho thí sinh khác!');
      err.status = 403;
      throw err;
    }

    if (['SUBMITTED', 'COMPLETED', 'SUSPENDED', 'ABSENT'].includes(examStudent.status)) {
      return {
        success: false,
        message: 'Thí sinh đã nộp bài hoặc bị đình chỉ thi.',
        trustScore: examStudent.trustScore,
        penalty: 0
      };
    }

    const effectiveConfig = await resolveEffectiveSessionConfig(examStudent.session);
    const earlyNormalizedType = String(eventType || '').trim().toUpperCase();
    if (effectiveConfig.enableAntiCheatBrowser === false && !ALWAYS_ON_EVENT_TYPES.has(earlyNormalizedType)) {
      return {
        success: true,
        skipped: true,
        penalty: 0,
        trustScore: examStudent.trustScore,
        message: 'Giám sát Anti-Cheat trình duyệt đang tắt theo cấu hình.'
      };
    }

    if (examStudent.proctorOverrideUntil && new Date(examStudent.proctorOverrideUntil) > new Date()) {
      return {
        success: true,
        skipped: true,
        penalty: 0,
        trustScore: examStudent.trustScore,
        message: 'Proctor Override đang hoạt động.'
      };
    }

    const normalizedType = String(eventType || '').trim().toUpperCase();
    const rule = ANTI_CHEAT_RULES[normalizedType] || {
      severity: 'LOW',
      penalty: 5,
      title: 'Hành vi bất thường trên máy thi',
      message: 'Hệ thống AI ghi nhận thao tác không hợp lệ'
    };

    // Debounce chống trừ điểm lặp theo cấu hình Admin (mặc định 6s)
    const cooldownSec = Math.max(2, Number(effectiveConfig.browserViolationCooldownSec || 6));
    const cooldownAgo = new Date(Date.now() - cooldownSec * 1000);
    const recentEvent = skipCooldown
      ? null
      : await ExamViolation.findOne({
          examStudent: examStudent._id,
          type: normalizedType,
          createdAt: { $gte: cooldownAgo }
        });

    if (recentEvent) {
      return {
        success: true,
        debounced: true,
        penalty: 0,
        title: rule.title,
        message: `Hành vi "${rule.title}" đã được ghi nhận. Vui lòng tập trung làm bài!`,
        trustScore: examStudent.trustScore
      };
    }

    const severity = rule.severity;
    const penalty =
      penaltyOverride !== null && penaltyOverride !== undefined
        ? Math.max(0, Number(penaltyOverride) || 0)
        : getPenaltyForEvent(effectiveConfig, normalizedType, rule.penalty);
    let message = rule.message;

    // Kiểm tra giới hạn số lần rời tab thi (tabLeaveLimit: 0 = chỉ tính theo điểm uy tín)
    const tabLeaveLimit = Math.max(0, Number(effectiveConfig.tabLeaveLimit ?? 3));
    let tabSwitchCount = null;
    let suspendReason = '';
    let forceSuspend = false;

    if (normalizedType === 'TAB_SWITCH' && tabLeaveLimit > 0) {
      const prevTabSwitches = await ExamViolation.countDocuments({
        examStudent: examStudent._id,
        type: 'TAB_SWITCH',
        isDismissed: { $ne: true },
      });
      tabSwitchCount = prevTabSwitches + 1;
      if (tabSwitchCount >= tabLeaveLimit) {
        forceSuspend = true;
        suspendReason = `Vượt giới hạn rời tab thi (${tabSwitchCount}/${tabLeaveLimit} lần)`;
        message = `Bạn đã rời tab thi ${tabSwitchCount}/${tabLeaveLimit} lần — hệ thống đã tự động đình chỉ bài thi theo quy chế!`;
      } else {
        message = `${rule.message} (Cảnh báo rời tab ${tabSwitchCount}/${tabLeaveLimit} — đạt ${tabLeaveLimit} lần sẽ tự động đình chỉ thi)`;
      }
    }

    const suspThresh = Number(effectiveConfig.suspiciousScoreThreshold || 50);
    const updatedStudent = await applyAtomicTrustDelta(examStudent._id, {
      delta: -penalty,
      suspThresh,
      autoSuspendOnZero: effectiveConfig.autoSuspendOnZeroScore !== false,
      forceSuspend,
    });
    const newScore = updatedStudent ? updatedStudent.trustScore : Math.max(0, (examStudent.trustScore ?? 100) - penalty);
    examStudent.trustScore = newScore;
    examStudent.status = updatedStudent ? updatedStudent.status : examStudent.status;
    if (examStudent.status === 'SUSPENDED' && !suspendReason) {
      suspendReason = `Điểm uy tín giảm về 0 (${normalizedType})`;
    }

    const violation = await ExamViolation.create({
      session: examStudent.session._id,
      examStudent: examStudent._id,
      student: examStudent.student._id,
      type: normalizedType,
      severity,
      penalty,
      source: sourceOverride || 'BROWSER_ANTICHEAT',
      metadata: {
        ...(details || {}),
        ...(tabSwitchCount !== null ? { tabSwitchCount, tabLeaveLimit } : {}),
      },
      timestamp: new Date()
    });

    const violationPayload = {
      violationId: violation._id,
      examStudentId: examStudent._id,
      studentId: examStudent.student._id,
      candidateCode: examStudent.candidateCode,
      studentName: examStudent.student?.fullName || examStudent.student?.name || 'Thí sinh',
      seatRow: examStudent.seatRow,
      seatCol: examStudent.seatCol,
      type: normalizedType,
      severity,
      penalty,
      newTrustScore: newScore,
      newStatus: examStudent.status,
      title: rule.title,
      message,
      createdAt: violation.createdAt
    };

    const sessionIdStr = examStudent.session._id;
    socketService.emitViolation(sessionIdStr, violationPayload);
    socketService.emitStudentUpdate(sessionIdStr, {
      examStudentId: examStudent._id,
      candidateCode: examStudent.candidateCode,
      trustScore: newScore,
      status: examStudent.status
    });

    if (examStudent.status === 'SUSPENDED') {
      socketService.emitRoomBroadcast(sessionIdStr, 'proctor:suspended', {
        examStudentId: examStudent._id,
        studentId: examStudent.student._id,
        reason: suspendReason || `Điểm uy tín giảm về 0 (${normalizedType})`
      });
    }

    return {
      success: true,
      debounced: false,
      violationId: violation._id,
      eventType: normalizedType,
      severity,
      penalty,
      trustScore: newScore,
      status: examStudent.status,
      ...(tabSwitchCount !== null ? { tabSwitchCount, tabLeaveLimit } : {}),
      ...(suspendReason ? { suspendReason } : {}),
      title: rule.title,
      message
    };
  }

  /**
   * 4. Thống kê phòng thi thời gian thực
   */
  async getLiveStatistics(sessionId) {
    const isFallbackLookup = !sessionId || sessionId === 'fallback_session' || sessionId === 'latest';
    let targetSessionId = null;

    if (!isFallbackLookup) {
      if (!mongoose.Types.ObjectId.isValid(sessionId)) {
        const err = new Error('Mã định danh ca thi trên đường dẫn không hợp lệ!');
        err.status = 400;
        err.code = 'INVALID_SESSION_ID';
        throw err;
      }
      const exists = await ExamSession.findById(sessionId).select('_id').lean();
      if (!exists) {
        const err = new Error('Không tìm thấy ca thi yêu cầu!');
        err.status = 404;
        err.code = 'SESSION_NOT_FOUND';
        throw err;
      }
      targetSessionId = exists._id;
    } else {
      const latest = await ExamSession.findOne().sort({ createdAt: -1 }).select('_id').lean();
      if (latest) targetSessionId = latest._id;
    }

    if (!targetSessionId) {
      return {
        totalStudents: 0,
        activeStudents: 0,
        completedStudents: 0,
        suspendedStudents: 0,
        flaggedStudents: 0,
        avgTrustScore: 100,
        severityCounts: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 },
        typeCounts: {}
      };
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
    const severityCounts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
    const typeCounts = {};

    violations.forEach(v => {
      const sev = v.severity || 'LOW';
      if (severityCounts[sev] !== undefined) {
        severityCounts[sev]++;
      }
      typeCounts[v.type] = (typeCounts[v.type] || 0) + 1;
    });

    return {
      totalStudents,
      activeStudents,
      completedStudents,
      suspendedStudents,
      flaggedStudents,
      avgTrustScore,
      severityCounts,
      typeCounts
    };
  }
}

const proctorServiceInstance = new ProctorService();
proctorServiceInstance.applyAtomicTrustDelta = applyAtomicTrustDelta;
module.exports = proctorServiceInstance;
