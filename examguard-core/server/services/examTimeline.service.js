/**
 * Exam Timeline & Canonical 3-Sheet Dataset Service
 *
 * Provides:
 *   1. recordSessionEvent() — idempotent append-only event writer with deterministic per-session seq
 *      and real-time Socket.IO emission (`session:timeline_event`).
 *   2. buildCanonicalDatasetForSessions() — produces the exact 3 synchronized tables
 *      (scheduleRows, eventRows, studentTrackingRows) shared by Web Timeline & Excel Export.
 *      Handles legacy data missing timestamps explicitly as "Chưa có dữ liệu".
 */
const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const ExamViolation = require('../models/examViolation.model');
const ExamSessionEvent = require('../models/examSessionEvent.model');
const ExamReportVersion = require('../models/examReportVersion.model');
const socketService = require('./socket.service');

const MISSING_DATA_LABEL = 'Chưa có dữ liệu';

function formatVnDateTime(value) {
  if (!value) return MISSING_DATA_LABEL;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return MISSING_DATA_LABEL;
  const parts = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value || '00';
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

function formatVnTimeRange(start, end) {
  if (!start || !end) return MISSING_DATA_LABEL;
  const s = formatVnDateTime(start);
  const e = formatVnDateTime(end);
  if (s === MISSING_DATA_LABEL || e === MISSING_DATA_LABEL) return MISSING_DATA_LABEL;
  const [sDate, sTime] = s.split(' ');
  const [eDate, eTime] = e.split(' ');
  if (sDate === eDate) {
    return `${sDate} ${sTime.slice(0, 5)} - ${eTime.slice(0, 5)}`;
  }
  return `${s} - ${e}`;
}

async function getNextSeqForSession(sessionId) {
  const last = await ExamSessionEvent.findOne({ session: sessionId })
    .sort({ seq: -1 })
    .select('seq')
    .lean();
  return (last?.seq || 0) + 1;
}

/**
 * Append a normalized event to ExamSessionEvent with idempotency support.
 * Returns { event, deduplicated: boolean }.
 */
async function recordSessionEvent({
  sessionId,
  sessionCode,
  eventType,
  category = 'LIFECYCLE',
  severity = 'INFO',
  occurredAt = new Date(),
  examStudentId = null,
  studentId = null,
  candidateCode = '',
  studentCode = '',
  studentName = '',
  actorId = null,
  actorName = 'Hệ thống',
  actorRole = '',
  violationId = null,
  reportVersionId = null,
  summary = '',
  source = 'SYSTEM',
  snapshotUrl = '',
  metadata = {},
  idempotencyKey = undefined,
  emitSocket = true,
}) {
  if (!sessionId || !eventType) return { event: null, deduplicated: false };

  let resolvedCode = sessionCode;
  if (!resolvedCode) {
    const sess = await ExamSession.findById(sessionId).select('code').lean();
    resolvedCode = sess?.code || String(sessionId);
  }

  if (idempotencyKey) {
    const existing = await ExamSessionEvent.findOne({
      session: sessionId,
      idempotencyKey: String(idempotencyKey),
    }).lean();
    if (existing) {
      return { event: existing, deduplicated: true };
    }
  }

  const seq = await getNextSeqForSession(sessionId);
  const docPayload = {
    session: sessionId,
    sessionCode: String(resolvedCode).toUpperCase(),
    seq,
    eventType: String(eventType).toUpperCase(),
    category,
    severity,
    occurredAt: occurredAt ? new Date(occurredAt) : new Date(),
    examStudent: examStudentId || null,
    student: studentId || null,
    candidateCode: candidateCode || '',
    studentCode: studentCode || '',
    studentName: studentName || '',
    actor: actorId || null,
    actorName: actorName || 'Hệ thống',
    actorRole: actorRole || '',
    violation: violationId || null,
    reportVersion: reportVersionId || null,
    summary: summary || '',
    source: source || 'SYSTEM',
    snapshotUrl: snapshotUrl || '',
    metadata: metadata || {},
  };
  if (idempotencyKey) {
    docPayload.idempotencyKey = String(idempotencyKey);
  }

  let created;
  try {
    created = await ExamSessionEvent.create(docPayload);
  } catch (err) {
    if (err && err.code === 11000 && idempotencyKey) {
      const existing = await ExamSessionEvent.findOne({
        session: sessionId,
        idempotencyKey: String(idempotencyKey),
      }).lean();
      return { event: existing, deduplicated: true };
    }
    throw err;
  }

  const plain = created.toObject ? created.toObject() : created;

  if (emitSocket) {
    try {
      socketService.emitRoomBroadcast(sessionId, 'session:timeline_event', {
        sessionId: String(sessionId),
        sessionCode: plain.sessionCode,
        event: {
          id: String(plain._id),
          seq: plain.seq,
          sessionId: String(sessionId),
          sessionCode: plain.sessionCode,
          eventType: plain.eventType,
          category: plain.category,
          severity: plain.severity,
          occurredAt: plain.occurredAt ? new Date(plain.occurredAt).toISOString() : null,
          occurredAtVn: formatVnDateTime(plain.occurredAt),
          candidateCode: plain.candidateCode,
          studentCode: plain.studentCode,
          studentName: plain.studentName,
          actorName: plain.actorName,
          actorRole: plain.actorRole,
          summary: plain.summary,
          source: plain.source,
          snapshotUrl: plain.snapshotUrl,
          metadata: plain.metadata,
        },
      });
    } catch (_) {}
  }

  return { event: plain, deduplicated: false };
}

/**
 * Helper to record a violation into ExamSessionEvent (idempotent by violation._id).
 */
async function syncViolationToSessionEvent(violation, sessionCode = '', studentInfo = {}) {
  if (!violation || !violation.session) return null;
  const sevMap = {
    NONE: 'INFO',
    LOW: 'LOW',
    MEDIUM: 'MEDIUM',
    HIGH: 'HIGH',
    CRITICAL: 'CRITICAL',
  };
  const sev = sevMap[String(violation.severity || 'LOW').toUpperCase()] || 'LOW';
  const cat =
    violation.type === 'FORCE_CHECKIN_OVERRIDE' || violation.type === 'CHECKIN_LOCKED'
      ? 'CHECKIN'
      : 'ALERT';

  return recordSessionEvent({
    sessionId: violation.session,
    sessionCode,
    eventType: violation.type,
    category: cat,
    severity: sev,
    occurredAt: violation.timestamp || violation.createdAt || new Date(),
    examStudentId: violation.examStudent || null,
    studentId: violation.student || null,
    candidateCode: studentInfo.candidateCode || '',
    studentCode: studentInfo.studentCode || '',
    studentName: studentInfo.studentName || '',
    actorName: violation.proctorName || violation.source || 'AI Proctor',
    violationId: violation._id,
    summary:
      violation.metadata?.reason ||
      violation.metadata?.message ||
      `Cảnh báo ${violation.type} (trừ ${Number(violation.penalty || 0)} điểm uy tín)`,
    source: violation.source || 'PROCTOR_AI',
    snapshotUrl: violation.snapshotUrl || '',
    metadata: {
      penalty: violation.penalty || 0,
      isDismissed: Boolean(violation.isDismissed),
      dismissReason: violation.dismissReason || '',
      cameraId: violation.cameraId || '',
      ...(violation.metadata || {}),
    },
    idempotencyKey: `violation:${String(violation._id)}`,
    emitSocket: true,
  });
}

function getStudentCheckinStatusLabel(es) {
  if (es.forceCheckIn?.isForced) return `Đặc cách (${es.forceCheckIn.reasonCategory || 'OTHER'})`;
  if (es.checkinAt) {
    const sim =
      es.checkinFaceSimilarity !== undefined && es.checkinFaceSimilarity !== null
        ? ` (${Math.round(Number(es.checkinFaceSimilarity) * 100)}%)`
        : '';
    return `Đã xác thực${sim}`;
  }
  if (es.isCheckInLocked) return 'Bị khóa Check-in';
  if (['IN_EXAM', 'SUSPICIOUS', 'SUBMITTED', 'COMPLETED'].includes(es.status)) {
    return 'Đã vào thi (không qua KYC)';
  }
  return 'Chưa xác thực';
}

function getStudentStatusLabel(status) {
  const map = {
    ASSIGNED: 'Chưa vào thi',
    CHECKED_IN: 'Đã check-in',
    IN_EXAM: 'Đang làm bài',
    SUSPICIOUS: 'Nghi vấn gian lận',
    SUBMITTED: 'Đã nộp bài',
    COMPLETED: 'Hoàn thành',
    SUSPENDED: 'Đình chỉ thi',
    ABSENT: 'Vắng thi',
  };
  return map[status] || status || MISSING_DATA_LABEL;
}

/**
 * Build the canonical 3-sheet dataset for 1 or more sessions.
 * Shared by:
 *   - Web Timeline 3 tabs (real-time view)
 *   - Session Report Excel export (1 session)
 *   - Consolidated Report Excel export (multiple published sessions)
 */
async function buildCanonicalDatasetForSessions(sessionIds = []) {
  const uniqueIds = [...new Set(sessionIds.map(String).filter(Boolean))];
  if (uniqueIds.length === 0) {
    return { scheduleRows: [], eventRows: [], studentTrackingRows: [], generatedAt: new Date().toISOString() };
  }

  const sessions = await ExamSession.find({ _id: { $in: uniqueIds } })
    .populate('subject', 'code name')
    .populate('room', 'code name roomType')
    .populate('proctor1', 'fullName name email')
    .populate('proctor2', 'fullName name email')
    .populate('inspector', 'fullName name email')
    .sort({ startTime: 1, code: 1 })
    .lean();

  const sessionMap = new Map(sessions.map((s) => [String(s._id), s]));

  const [examStudents, normalizedEvents, violations, latestReports] = await Promise.all([
    ExamStudent.find({ session: { $in: uniqueIds } })
      .populate('student', 'studentCode fullName name email')
      .sort({ session: 1, seatRow: 1, seatCol: 1, candidateCode: 1 })
      .lean(),
    ExamSessionEvent.find({ session: { $in: uniqueIds } })
      .sort({ occurredAt: 1, seq: 1, createdAt: 1 })
      .lean(),
    ExamViolation.find({ session: { $in: uniqueIds } })
      .populate('examStudent', 'candidateCode seatRow seatCol')
      .populate('student', 'studentCode fullName name')
      .sort({ createdAt: 1 })
      .lean(),
    ExamReportVersion.find({ session: { $in: uniqueIds }, reportKind: 'SESSION_MINUTES' })
      .sort({ versionNumber: -1 })
      .lean(),
  ]);

  const latestReportBySession = new Map();
  for (const r of latestReports) {
    const key = String(r.session);
    if (!latestReportBySession.has(key)) latestReportBySession.set(key, r);
  }

  // Index violations per examStudent for counts
  const violationCountByAttempt = new Map();
  for (const v of violations) {
    const key = String(v.examStudent?._id || v.examStudent || '');
    if (!key) continue;
    if (!v.isDismissed && v.type !== 'PROCTOR_INSPECTION' && v.type !== 'PEER_MOVEMENT_IGNORED') {
      violationCountByAttempt.set(key, (violationCountByAttempt.get(key) || 0) + 1);
    }
  }

  // 1. Sheet 1: Lịch thi (1 row per session)
  const scheduleRows = sessions.map((s) => {
    const sid = String(s._id);
    const sStudents = examStudents.filter((es) => String(es.session) === sid);
    const submittedCount = sStudents.filter((es) => ['SUBMITTED', 'COMPLETED'].includes(es.status)).length;
    const suspendedCount = sStudents.filter((es) => es.status === 'SUSPENDED').length;
    const absentCount = sStudents.filter((es) => es.status === 'ABSENT' || es.status === 'ASSIGNED').length;
    const rep = latestReportBySession.get(sid);

    return {
      sessionId: sid,
      sessionCode: s.code,
      sessionTitle: s.title || MISSING_DATA_LABEL,
      subjectCode: s.subject?.code || MISSING_DATA_LABEL,
      subjectName: s.subject?.name || s.title || MISSING_DATA_LABEL,
      examType: s.examType || 'LAB_PC',
      roomCode: s.room?.code || (s.examType === 'ONLINE_EXAM' || s.examType === 'ONLINE_QUIZ' ? 'ONLINE' : MISSING_DATA_LABEL),
      roomName: s.room?.name || (s.examType === 'ONLINE_EXAM' || s.examType === 'ONLINE_QUIZ' ? 'Thi trực tuyến' : MISSING_DATA_LABEL),
      startTimeIso: s.startTime ? new Date(s.startTime).toISOString() : null,
      endTimeIso: s.endTime ? new Date(s.endTime).toISOString() : null,
      startTimeVn: formatVnDateTime(s.startTime),
      endTimeVn: formatVnDateTime(s.endTime),
      timeRangeVn: formatVnTimeRange(s.startTime, s.endTime),
      durationMinutes: s.durationMinutes || 0,
      proctor1Id: s.proctor1?._id ? String(s.proctor1._id) : null,
      proctor1Name: s.proctor1?.fullName || s.proctor1?.name || MISSING_DATA_LABEL,
      proctor1Email: s.proctor1?.email || '',
      proctor2Id: s.proctor2?._id ? String(s.proctor2._id) : null,
      proctor2Name: s.proctor2?.fullName || s.proctor2?.name || MISSING_DATA_LABEL,
      proctor2Email: s.proctor2?.email || '',
      inspectorName: s.inspector?.fullName || s.inspector?.name || 'Không phân công',
      status: s.status,
      totalStudents: sStudents.length,
      submittedCount,
      suspendedCount,
      absentCount,
      reportStatus: rep ? rep.status : 'NOT_CREATED',
      reportCode: rep ? rep.reportCode : MISSING_DATA_LABEL,
      reportVersion: rep ? rep.versionNumber : 0,
    };
  });

  // 2. Sheet 2: Nhật ký ca thi (1 row per event, merging normalized ExamSessionEvent + any legacy ExamViolation not yet mirrored)
  const mirroredViolationIds = new Set(
    normalizedEvents.map((e) => (e.violation ? String(e.violation) : null)).filter(Boolean)
  );

  const mergedEvents = [];
  for (const e of normalizedEvents) {
    const sess = sessionMap.get(String(e.session));
    mergedEvents.push({
      id: String(e._id),
      sessionId: String(e.session),
      sessionCode: e.sessionCode || sess?.code || MISSING_DATA_LABEL,
      seq: e.seq || 0,
      occurredAtMs: e.occurredAt ? new Date(e.occurredAt).getTime() : 0,
      occurredAtIso: e.occurredAt ? new Date(e.occurredAt).toISOString() : null,
      occurredAtVn: formatVnDateTime(e.occurredAt),
      eventType: e.eventType,
      category: e.category || 'LIFECYCLE',
      severity: e.severity || 'INFO',
      examStudentId: e.examStudent ? String(e.examStudent) : null,
      candidateCode: e.candidateCode || '',
      studentCode: e.studentCode || '',
      studentName: e.studentName || '',
      actorName: e.actorName || 'Hệ thống',
      actorRole: e.actorRole || '',
      summary: e.summary || e.eventType,
      source: e.source || 'SYSTEM',
      snapshotUrl: e.snapshotUrl || '',
      metadata: e.metadata || {},
    });
  }

  // Fallback for historical ExamViolation records created before ExamSessionEvent existed
  for (const v of violations) {
    if (mirroredViolationIds.has(String(v._id))) continue;
    const sess = sessionMap.get(String(v.session));
    const ts = v.timestamp || v.createdAt || null;
    mergedEvents.push({
      id: `legacy_v_${String(v._id)}`,
      sessionId: String(v.session),
      sessionCode: sess?.code || MISSING_DATA_LABEL,
      seq: 0,
      occurredAtMs: ts ? new Date(ts).getTime() : 0,
      occurredAtIso: ts ? new Date(ts).toISOString() : null,
      occurredAtVn: formatVnDateTime(ts),
      eventType: v.type,
      category: 'ALERT',
      severity: v.severity === 'NONE' ? 'INFO' : v.severity || 'LOW',
      examStudentId: v.examStudent?._id ? String(v.examStudent._id) : null,
      candidateCode: v.examStudent?.candidateCode || '',
      studentCode: v.student?.studentCode || '',
      studentName: v.student?.fullName || v.student?.name || '',
      actorName: v.proctorName || v.source || 'AI Proctor',
      actorRole: '',
      summary:
        v.metadata?.reason ||
        v.metadata?.message ||
        `Cảnh báo ${v.type} (trừ ${Number(v.penalty || 0)} điểm uy tín)`,
      source: v.source || 'PROCTOR_AI',
      snapshotUrl: v.snapshotUrl || '',
      metadata: {
        penalty: v.penalty || 0,
        isDismissed: Boolean(v.isDismissed),
        dismissReason: v.dismissReason || '',
        legacy: true,
      },
    });
  }

  mergedEvents.sort((a, b) => {
    if (a.occurredAtMs !== b.occurredAtMs) return a.occurredAtMs - b.occurredAtMs;
    if (a.seq !== b.seq) return a.seq - b.seq;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const eventRows = mergedEvents.map((ev, idx) => ({
    rowNo: idx + 1,
    ...ev,
  }));

  // 3. Sheet 3: Theo dõi thí sinh (1 row per attempt)
  const studentTrackingRows = examStudents.map((es) => {
    const sid = String(es.session);
    const sess = sessionMap.get(sid);
    const attemptId = String(es._id);
    const alertCount = violationCountByAttempt.get(attemptId) || 0;
    const studentCode = es.student?.studentCode ? String(es.student.studentCode) : MISSING_DATA_LABEL;
    const studentName = es.student?.fullName || es.student?.name || MISSING_DATA_LABEL;

    return {
      examStudentId: attemptId,
      sessionId: sid,
      sessionCode: sess?.code || MISSING_DATA_LABEL,
      candidateCode: es.candidateCode ? String(es.candidateCode) : MISSING_DATA_LABEL,
      studentCode, // Keep as string to preserve leading zeros in Excel
      studentName,
      seatLabel: es.seatRow && es.seatCol ? `D${es.seatRow}-C${es.seatCol}` : MISSING_DATA_LABEL,
      checkinAtIso: es.checkinAt ? new Date(es.checkinAt).toISOString() : null,
      checkinAtVn: formatVnDateTime(es.checkinAt),
      checkinStatus: getStudentCheckinStatusLabel(es),
      startedAtIso: es.startedAt ? new Date(es.startedAt).toISOString() : null,
      startedAtVn: formatVnDateTime(es.startedAt),
      alertCount,
      trustScore: es.trustScore !== undefined && es.trustScore !== null ? Number(es.trustScore) : 100,
      submittedAtIso: es.submittedAt ? new Date(es.submittedAt).toISOString() : null,
      submittedAtVn: formatVnDateTime(es.submittedAt),
      status: es.status,
      statusLabel: getStudentStatusLabel(es.status),
      disciplinePenalty: es.disciplinePenalty || 'NONE',
      disciplineReason: es.disciplineReason || '',
      extraTimeMinutes: Number(es.extraTimeMinutes || 0),
    };
  });

  return {
    scheduleRows,
    eventRows,
    studentTrackingRows,
    generatedAt: new Date().toISOString(),
    generatedAtVn: formatVnDateTime(new Date()),
  };
}

module.exports = {
  MISSING_DATA_LABEL,
  formatVnDateTime,
  formatVnTimeRange,
  recordSessionEvent,
  syncViolationToSessionEvent,
  buildCanonicalDatasetForSessions,
};
