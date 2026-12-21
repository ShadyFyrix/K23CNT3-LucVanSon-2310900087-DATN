const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const ExamViolation = require('../models/examViolation.model');
const { autoSubmitRemainingStudents } = require('../controllers/examSession.controller');
const { evaluateProctorReadiness } = require('../utils/examSessionSchedule.helper');
const { recordSessionEvent } = require('./examTimeline.service');
const socketService = require('./socket.service');

let schedulerTimer = null;

/**
 * Chạy 1 nhịp đồng bộ trạng thái ca thi & tự động thu bài khi hết giờ:
 * - SCHEDULED -> CHECKING_IN (trước giờ thi 15 phút) -> IN_PROGRESS (đến giờ thi)
 *   (CHẶN mở ca nếu ca thi chính thức chưa đủ 2 giám thị khác nhau!)
 * - CHECKING_IN / IN_PROGRESS quá endTime (+ extraTimeMinutes tối đa của thí sinh) -> tự thu bài & COMPLETED
 */
async function runSchedulerTick(now = new Date()) {
  const nowMs = now.getTime();
  const checkInLeadMs = 15 * 60 * 1000;

  try {
    // 1. Mở cổng CHECKING_IN / IN_PROGRESS đúng giờ (có kiểm tra điều kiện đủ 2 giám thị)
    const scheduledSessions = await ExamSession.find({
      status: { $in: ['SCHEDULED', 'CHECKING_IN'] },
      startTime: { $lte: new Date(nowMs + checkInLeadMs) },
    });

    for (const session of scheduledSessions) {
      const readiness = evaluateProctorReadiness(session);
      if (!readiness.isReady) {
        // Chặn tự động mở ca khi thiếu hoặc trùng giám thị; giữ SCHEDULED & phát cảnh báo
        try {
          const bucket10m = Math.floor(nowMs / (10 * 60 * 1000));
          await recordSessionEvent({
            sessionId: session._id,
            sessionCode: session.code,
            eventType: 'SESSION_OPEN_BLOCKED',
            category: 'LIFECYCLE',
            severity: 'HIGH',
            occurredAt: now,
            actorName: 'Bộ lập lịch hệ thống',
            summary: readiness.message,
            source: 'SESSION_SCHEDULER',
            metadata: { missingRoles: readiness.missingRoles, reasonCode: readiness.code },
            idempotencyKey: `open_blocked:${String(session._id)}:${bucket10m}`,
          });
          socketService.emitRoomBroadcast(session._id, 'session:proctor_missing', {
            sessionId: String(session._id),
            sessionCode: session.code,
            missingRoles: readiness.missingRoles,
            code: readiness.code,
            message: readiness.message,
          });
        } catch (_) {}
        continue;
      }

      const startMs = new Date(session.startTime).getTime();
      const targetStatus = nowMs >= startMs ? 'IN_PROGRESS' : 'CHECKING_IN';
      if (session.status !== targetStatus) {
        const prevStatus = session.status;
        session.status = targetStatus;
        await session.save();
        try {
          await recordSessionEvent({
            sessionId: session._id,
            sessionCode: session.code,
            eventType: 'SESSION_OPENED',
            category: 'LIFECYCLE',
            severity: 'INFO',
            occurredAt: now,
            actorName: 'Bộ lập lịch hệ thống',
            summary:
              targetStatus === 'IN_PROGRESS'
                ? `Mở ca thi ${session.code} (chuyển ${prevStatus} → IN_PROGRESS)`
                : `Mở cổng điểm danh ca thi ${session.code} (chuyển ${prevStatus} → CHECKING_IN)`,
            source: 'SESSION_SCHEDULER',
            metadata: { prevStatus, targetStatus },
            idempotencyKey: `session_opened:${String(session._id)}:${targetStatus}`,
          });
          socketService.emitRoomBroadcast(session._id, 'session:status_changed', {
            sessionId: session._id,
            status: targetStatus,
          });
        } catch (_) {}
      }
    }

    // 2. Thu bài tự động các ca thi đã hết giờ (+ bù extraTimeMinutes cao nhất trong phòng)
    const activeSessions = await ExamSession.find({
      status: { $in: ['CHECKING_IN', 'IN_PROGRESS'] },
      endTime: { $lte: now },
    });

    for (const session of activeSessions) {
      const students = await ExamStudent.find({ session: session._id }).select('extraTimeMinutes');
      const maxExtraMinutes = students.reduce(
        (maxVal, st) => Math.max(maxVal, Number(st.extraTimeMinutes || 0)),
        0
      );
      const effectiveEndMs = new Date(session.endTime).getTime() + maxExtraMinutes * 60 * 1000;

      if (nowMs > effectiveEndMs) {
        await autoSubmitRemainingStudents(session._id, 'AUTO_TIME_EXPIRED');
      }
    }

    // 3. Camera Telemetry Watchdog: phát hiện thí sinh đang thi nhưng dừng gửi frame webcam > 90s
    const inProgressSessions = await ExamSession.find({
      status: 'IN_PROGRESS',
    }).select('_id code proctorConfig examType');

    for (const session of inProgressSessions) {
      if (session.examType === 'ONLINE_QUIZ') continue;
      if (session.proctorConfig?.enableContinuousFaceVerify === false && session.proctorConfig?.enableHeadPoseTracking === false) {
        continue;
      }

      const activeCandidates = await ExamStudent.find({
        session: session._id,
        status: { $in: ['IN_EXAM', 'SUSPICIOUS'] },
        biometricMonitorMode: { $ne: 'MANUAL_PROCTOR_ONLY' },
      }).populate('student', 'fullName name studentCode');

      for (const st of activeCandidates) {
        if (st.proctorOverrideUntil && new Date(st.proctorOverrideUntil).getTime() > nowMs) {
          continue;
        }
        const refTs = st.lastProctorFrameAt || st.startedAt || st.checkinAt;
        if (!refTs) continue;
        const silentMs = nowMs - new Date(refTs).getTime();
        if (silentMs < 90_000) continue;

        const lastAlertMs = st.lastTelemetryLostAlertAt ? new Date(st.lastTelemetryLostAlertAt).getTime() : 0;
        if (lastAlertMs && nowMs - lastAlertMs < 60_000) continue;

        st.lastTelemetryLostAlertAt = now;
        await st.save();

        try {
          const violation = await ExamViolation.create({
            session: session._id,
            examStudent: st._id,
            student: st.student?._id || st.student,
            type: 'CAMERA_TELEMETRY_LOST',
            severity: 'HIGH',
            penalty: 0,
            source: 'TELEMETRY_WATCHDOG',
            metadata: {
              silentSeconds: Math.round(silentMs / 1000),
              lastProctorFrameAt: st.lastProctorFrameAt || null,
            },
            timestamp: now,
          });

          socketService.emitViolation(session._id, {
            violationId: violation._id,
            examStudentId: st._id,
            studentId: st.student?._id || st.student,
            candidateCode: st.candidateCode,
            studentName: st.student?.fullName || st.student?.name || 'Thí sinh',
            seatRow: st.seatRow,
            seatCol: st.seatCol,
            type: 'CAMERA_TELEMETRY_LOST',
            severity: 'HIGH',
            penalty: 0,
            newTrustScore: st.trustScore,
            newStatus: st.status,
            createdAt: violation.createdAt,
          });
        } catch (vErr) {
          console.warn('[SessionScheduler] Lỗi ghi CAMERA_TELEMETRY_LOST:', vErr.message);
        }
      }
    }
  } catch (err) {
    console.warn('[SessionScheduler] Lỗi chu kỳ quét ca thi:', err.message);
  }
}

function startSessionScheduler(intervalMs = 30000) {
  if (schedulerTimer || process.env.NODE_ENV === 'test') return;
  schedulerTimer = setInterval(() => {
    runSchedulerTick().catch(() => {});
  }, intervalMs);
  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
  console.log(`⏱️ [SessionScheduler] Đã khởi động bộ lập lịch thu bài tự động (${intervalMs / 1000}s).`);
}

function stopSessionScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

module.exports = {
  runSchedulerTick,
  startSessionScheduler,
  stopSessionScheduler,
};
