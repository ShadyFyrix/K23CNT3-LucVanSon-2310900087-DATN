const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const { autoSubmitRemainingStudents } = require('../controllers/examSession.controller');
const socketService = require('./socket.service');

let schedulerTimer = null;

/**
 * Chạy 1 nhịp đồng bộ trạng thái ca thi & tự động thu bài khi hết giờ:
 * - SCHEDULED -> CHECKING_IN (trước giờ thi 15 phút) -> IN_PROGRESS (đến giờ thi)
 * - CHECKING_IN / IN_PROGRESS quá endTime (+ extraTimeMinutes tối đa của thí sinh) -> tự thu bài & COMPLETED
 */
async function runSchedulerTick(now = new Date()) {
  const nowMs = now.getTime();
  const checkInLeadMs = 15 * 60 * 1000;

  try {
    // 1. Mở cổng CHECKING_IN / IN_PROGRESS đúng giờ
    const scheduledSessions = await ExamSession.find({
      status: { $in: ['SCHEDULED', 'CHECKING_IN'] },
      startTime: { $lte: new Date(nowMs + checkInLeadMs) },
    });

    for (const session of scheduledSessions) {
      const startMs = new Date(session.startTime).getTime();
      const targetStatus = nowMs >= startMs ? 'IN_PROGRESS' : 'CHECKING_IN';
      if (session.status !== targetStatus) {
        session.status = targetStatus;
        await session.save();
        try {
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
