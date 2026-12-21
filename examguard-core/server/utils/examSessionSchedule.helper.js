/**
 * Pure helpers for ExamSession scheduling, seat capacity, disabled seats & conflict detection.
 */

function parseSeatKey(raw) {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim().toUpperCase();
  if (!s) return null;
  const match = s.match(/^[RH]?(\d+)\s*[-_:,C]\s*C?(\d+)$/i);
  if (!match) return null;
  const r = Number(match[1]);
  const c = Number(match[2]);
  if (!Number.isInteger(r) || !Number.isInteger(c) || r <= 0 || c <= 0) return null;
  return `${r}-${c}`;
}

function getDisabledSeatSet(room) {
  const disabled = new Set();
  if (!room) return disabled;

  const sources = [];
  if (Array.isArray(room.layoutConfig?.disabledSeats)) {
    sources.push(...room.layoutConfig.disabledSeats);
  }
  if (Array.isArray(room.disabledSeats)) {
    sources.push(...room.disabledSeats);
  }
  for (const raw of sources) {
    const key = parseSeatKey(raw);
    if (key) disabled.add(key);
  }

  if (Array.isArray(room.customSeats)) {
    for (const cs of room.customSeats) {
      if (String(cs?.status || '').toUpperCase() === 'DISABLED') {
        if (cs.row && cs.col) {
          disabled.add(`${Number(cs.row)}-${Number(cs.col)}`);
        } else {
          const key = parseSeatKey(cs.id || cs.label);
          if (key) disabled.add(key);
        }
      }
    }
  }

  return disabled;
}

function getEffectiveCapacity(room) {
  if (!room) {
    return {
      totalCapacity: null,
      disabledCount: 0,
      availableCapacity: null,
      rows: 10,
      cols: 10,
      isVirtual: true,
    };
  }

  const rows = Math.max(1, Number(room.rows) || 5);
  const cols = Math.max(1, Number(room.cols) || 8);
  const totalCapacity = rows * cols;
  const disabledSet = getDisabledSeatSet(room);
  const disabledCount = disabledSet.size;
  const availableCapacity = Math.max(0, totalCapacity - disabledCount);

  return {
    totalCapacity,
    disabledCount,
    availableCapacity,
    rows,
    cols,
    isVirtual: false,
  };
}

function validateSessionTimeRange({ startTime, endTime, durationMinutes }) {
  if (!startTime) {
    return { valid: false, error: 'Thời gian bắt đầu ca thi không được để trống.' };
  }
  const start = new Date(startTime);
  if (Number.isNaN(start.getTime())) {
    return { valid: false, error: 'Định dạng thời gian bắt đầu ca thi không hợp lệ.' };
  }

  let duration = Number(durationMinutes || 60);
  if (Number.isNaN(duration) || duration < 5 || duration > 360) {
    return { valid: false, error: 'Thời lượng ca thi phải nằm trong khoảng từ 5 đến 360 phút.' };
  }

  const end = endTime ? new Date(endTime) : new Date(start.getTime() + duration * 60000);
  if (Number.isNaN(end.getTime())) {
    return { valid: false, error: 'Định dạng thời gian kết thúc ca thi không hợp lệ.' };
  }

  if (end.getTime() <= start.getTime()) {
    return { valid: false, error: 'Thời gian kết thúc ca thi phải sau thời gian bắt đầu.' };
  }

  // Keep duration synced with explicit start/end if endTime provided
  if (endTime) {
    const computedDuration = Math.round((end.getTime() - start.getTime()) / 60000);
    if (computedDuration >= 5 && computedDuration <= 360) {
      duration = computedDuration;
    }
  }

  return { valid: true, error: null, start, end, duration };
}

function formatWindowVi(startDate, endDate) {
  const s = new Date(startDate);
  const e = new Date(endDate);
  const sStr = s.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  const eStr = e.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  const dStr = s.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
  return `${sStr}–${eStr} (${dStr})`;
}

async function checkSessionConflicts({
  ExamSessionModel,
  ExamPaperModel,
  excludeSessionId,
  roomId,
  examType,
  startTime,
  endTime,
  proctor1,
  proctor2,
  inspector,
  examPaperId,
}) {
  const conflicts = [];
  const p1 = proctor1 ? String(proctor1) : '';
  const p2 = proctor2 ? String(proctor2) : '';
  const insp = inspector ? String(inspector) : '';
  const rId = roomId ? String(roomId) : '';

  // 1. Check proctor1 === proctor2 or same staff in duplicate role
  if (p1 && p2 && p1 === p2) {
    conflicts.push({
      type: 'SAME_PROCTOR',
      code: 'SAME_PROCTOR_CONFLICT',
      message: 'Giám thị 1 (Chính) và Giám thị 2 (Phụ) không được là cùng một người.',
    });
  }
  if (insp && ((p1 && insp === p1) || (p2 && insp === p2))) {
    conflicts.push({
      type: 'SAME_PROCTOR',
      code: 'SAME_INSPECTOR_CONFLICT',
      message: 'Cán bộ thanh tra nên độc lập, không nên kiêm nhiệm làm Giám thị trong cùng một ca thi.',
    });
  }

  // 2. RULE-SEC-01: Exam paper creator cannot be proctor1 or proctor2
  if (examPaperId && ExamPaperModel && (p1 || p2)) {
    const paper = await ExamPaperModel.findById(examPaperId).select('createdBy author title code');
    if (paper) {
      const creatorIds = [
        paper.createdBy ? String(paper.createdBy) : null,
        paper.author ? String(paper.author) : null,
      ].filter(Boolean);
      const assignedProctors = [p1, p2].filter(Boolean);
      if (assignedProctors.some((pid) => creatorIds.includes(pid))) {
        conflicts.push({
          type: 'RULE_SEC_01',
          code: 'RULE_SEC_01_CONFLICT',
          message: `RULE-SEC-01: Giảng viên ra đề (${paper.code || paper.title || 'đề thi'}) không được phân công làm Cán bộ coi thi cho cùng ca thi!`,
        });
      }
    }
  }

  // 3 & 4. Check room and staff overlap in active sessions
  if (ExamSessionModel && startTime && endTime) {
    const start = new Date(startTime);
    const end = new Date(endTime);
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
      const query = {
        status: { $ne: 'CANCELLED' },
        startTime: { $lt: end },
        endTime: { $gt: start },
      };
      if (excludeSessionId) {
        query._id = { $ne: excludeSessionId };
      }

      const overlapping = await ExamSessionModel.find(query)
        .populate('room', 'code name')
        .populate('proctor1', 'fullName email')
        .populate('proctor2', 'fullName email')
        .populate('inspector', 'fullName email');

      const seenStaffConflictKeys = new Set();

      for (const other of overlapping) {
        const otherRoomId = other.room?._id ? String(other.room._id) : (other.room ? String(other.room) : '');
        const windowStr = formatWindowVi(other.startTime, other.endTime);

        if (rId && otherRoomId && rId === otherRoomId) {
          const roomLabel = other.room?.code ? `${other.room.code} (${other.room.name || ''})` : rId;
          conflicts.push({
            type: 'ROOM',
            code: 'ROOM_CONFLICT',
            message: `Trùng phòng thi ${roomLabel}: Đã có ca "${other.title}" (${other.code}) vào khung giờ ${windowStr}.`,
            conflictingSession: {
              _id: other._id,
              code: other.code,
              title: other.title,
              startTime: other.startTime,
              endTime: other.endTime,
              examType: other.examType,
            },
          });
        }

        const otherStaffEntries = [
          { role: 'Giám thị 1', doc: other.proctor1 },
          { role: 'Giám thị 2', doc: other.proctor2 },
          { role: 'Thanh tra', doc: other.inspector },
        ];

        const candidateStaff = [
          { roleLabel: 'Giám thị 1', id: p1 },
          { roleLabel: 'Giám thị 2', id: p2 },
          { roleLabel: 'Cán bộ thanh tra', id: insp },
        ].filter((s) => s.id);

        for (const cand of candidateStaff) {
          for (const os of otherStaffEntries) {
            const osId = os.doc?._id ? String(os.doc._id) : (os.doc ? String(os.doc) : '');
            if (osId && osId === cand.id) {
              const dedupKey = `${cand.id}:${String(other._id)}`;
              if (seenStaffConflictKeys.has(dedupKey)) continue;
              seenStaffConflictKeys.add(dedupKey);
              const staffName = os.doc?.fullName || os.doc?.email || 'Cán bộ';
              conflicts.push({
                type: 'PROCTOR',
                code: 'PROCTOR_CONFLICT',
                message: `Trùng lịch cán bộ (${cand.roleLabel}): ${staffName} đang làm ${os.role} tại ca "${other.title}" (${other.code}) lúc ${windowStr}.`,
                conflictingSession: {
                  _id: other._id,
                  code: other.code,
                  title: other.title,
                  startTime: other.startTime,
                  endTime: other.endTime,
                },
              });
            }
          }
        }
      }
    }
  }

  return {
    hasConflicts: conflicts.length > 0,
    conflicts,
  };
}

/**
 * Shared Proctor Readiness Guard (dùng chung cho bộ lập lịch, thao tác mở ca và API phát đề).
 * - Ca thi chính thức (LAB_PC, BYOD_LAPTOP, ONLINE_EXAM) bắt buộc phải có đủ 2 giám thị khác nhau.
 * - ONLINE_QUIZ được miễn điều kiện 2 giám thị.
 */
function evaluateProctorReadiness(session) {
  if (!session) {
    return {
      isReady: false,
      requiresTwoProctors: true,
      missingRoles: ['proctor1', 'proctor2'],
      code: 'SESSION_NOT_FOUND',
      message: 'Không tìm thấy thông tin ca thi.',
    };
  }

  const examType = String(session.examType || 'LAB_PC').toUpperCase();
  if (examType === 'ONLINE_QUIZ') {
    return {
      isReady: true,
      requiresTwoProctors: false,
      missingRoles: [],
      code: 'READY',
      message: 'Ca Quiz trực tuyến không bắt buộc 2 giám thị.',
    };
  }

  const extractId = (val) => {
    if (!val) return '';
    if (typeof val === 'object' && val._id) return String(val._id).trim();
    return String(val).trim();
  };

  const p1 = extractId(session.proctor1);
  const p2 = extractId(session.proctor2);
  const missingRoles = [];
  if (!p1) missingRoles.push('proctor1');
  if (!p2) missingRoles.push('proctor2');

  if (missingRoles.length > 0) {
    const missingLabels = missingRoles.map((r) => (r === 'proctor1' ? 'Giám thị 1' : 'Giám thị 2')).join(' và ');
    return {
      isReady: false,
      requiresTwoProctors: true,
      missingRoles,
      code: 'MISSING_PROCTORS',
      message: `Ca thi chưa thể mở và phát đề do còn thiếu ${missingLabels}. Vui lòng liên hệ Phòng khảo thí bổ sung phân công.`,
    };
  }

  if (p1 === p2) {
    return {
      isReady: false,
      requiresTwoProctors: true,
      missingRoles: ['proctor2'],
      code: 'DUPLICATE_PROCTORS',
      message: 'Giám thị 1 và Giám thị 2 không được là cùng một người. Vui lòng phân công lại trước khi mở ca.',
    };
  }

  return {
    isReady: true,
    requiresTwoProctors: true,
    missingRoles: [],
    code: 'READY',
    message: 'Ca thi đã đủ 2 giám thị hợp lệ.',
  };
}

module.exports = {
  parseSeatKey,
  getDisabledSeatSet,
  getEffectiveCapacity,
  validateSessionTimeRange,
  checkSessionConflicts,
  evaluateProctorReadiness,
};
