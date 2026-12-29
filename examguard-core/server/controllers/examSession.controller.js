/**
 * =========================================================================
 * EXAM SESSION CONTROLLER (Tuân thủ Single Responsibility Principle - SRP)
 * Quản lý vòng đời Ca thi, chống xung đột lịch, sơ đồ phòng thi, danh sách thí sinh,
 * nhập danh sách từ file, sinh SBD, phân bổ bàn thi và kết thúc ca thi.
 * =========================================================================
 */

const fs = require('fs');
const mongoose = require('mongoose');
const ExamSession = require('../models/examSession.model');
const ExamRoom = require('../models/examRoom.model');
const ExamStudent = require('../models/examStudent.model');
const ExamSubmission = require('../models/examSubmission.model');
const ExamPaper = require('../models/examPaper.model');
const Student = require('../models/student.model');
const Teacher = require('../models/teacher.model');
const Class = require('../models/class.model');
const socketService = require('../services/socket.service');
const { ScoringStrategyFactory } = require('../strategies/scoring.strategy');
const {
  parseSeatKey,
  getDisabledSeatSet,
  getEffectiveCapacity,
  validateSessionTimeRange,
  checkSessionConflicts,
} = require('../utils/examSessionSchedule.helper');
const {
  parseStudentListFile,
  buildStudentTemplateBuffer,
} = require('../utils/studentListFileParser');
const { escapeRegex, maskStreamUrl } = require('../configs/envValidator');
const { isAdminUser } = require('../middlewares/examAuth.middleware');
const { validateSafeCustomRegex } = require('../utils/submissionFile.helper');

function checkCustomRegexPolicy(proctorConfig) {
  const policy = proctorConfig?.submissionPolicy;
  if (!policy || String(policy.filenameRule || '').trim().toUpperCase() !== 'CUSTOM_REGEX') {
    return null;
  }
  const rawRegex = String(policy.customFilenameRegex || '').trim();
  if (!rawRegex) return null;
  const check = validateSafeCustomRegex(rawRegex);
  if (!check.safe) {
    return {
      code: check.code || 'UNSAFE_CUSTOM_REGEX',
      message: check.reason || 'Biểu thức chính quy customFilenameRegex không an toàn (nguy cơ ReDoS)!',
    };
  }
  return null;
}

function sanitizeRoomCredentials(roomObj, isAdmin) {
  if (!roomObj || isAdmin) return roomObj;
  const copy = typeof roomObj.toObject === 'function' ? roomObj.toObject() : { ...roomObj };
  if (copy.rtspCameraUrl) copy.rtspCameraUrl = maskStreamUrl(copy.rtspCameraUrl);
  if (Array.isArray(copy.cameras)) {
    copy.cameras = copy.cameras.map((cam) => ({
      ...(typeof cam.toObject === 'function' ? cam.toObject() : cam),
      streamUrl: cam.streamUrl ? maskStreamUrl(cam.streamUrl) : cam.streamUrl
    }));
  }
  return copy;
}

const DISCIPLINE_MULTIPLIERS = {
  NONE: 1.0,
  REPRIMAND_25: 0.75,
  WARNING_50: 0.5,
  SUSPENSION_0: 0.0
};

function remapShuffledOptionChoice(choice, perm) {
  if (!Array.isArray(perm) || perm.length === 0 || choice === undefined || choice === null || choice === '') {
    return choice;
  }
  if (Array.isArray(choice)) {
    return choice.map((v) => {
      const idx = Number(v);
      return Number.isInteger(idx) && perm[idx] !== undefined ? perm[idx] : v;
    });
  }
  const idx = Number(choice);
  return Number.isInteger(idx) && perm[idx] !== undefined ? perm[idx] : choice;
}

function buildProctorConfig(examType = 'LAB_PC', customConfig = {}) {
  const type = String(examType || 'LAB_PC').toUpperCase();
  const base = {
    enableFaceCheckIn: true,
    enableContinuousFaceVerify: true,
    enableHeadPoseTracking: true,
    enableFaceOcclusionCheck: true,
    enableEyeGazeTracking: true,
    enableLivenessCheck: true,
    livenessMode: 'OPENCV_MULTICUE',
    enableYoloForWebcam: false,
    enableCctvSurveillance: true,
    enableStaffWhitelist: true,
    enableMultipleFacesFilter: true,
    enableAntiCheatBrowser: true,
    allowInternalCopyPaste: true,
    enableWindowBlurCheck: true,
    enableEarlyEntryLimit: true,
    earlyCheckInMinutes: 30,
    enableLateLock15m: true,
    lateLockMinutes: 15,
    webcamCaptureFps: 15,
    proctorLiveFeedFps: 15,
    cctvAiTargetFps: 3,
    maxCheckInAttempts: 3,
    consecutiveNoFaceLimit: 3,
    consecutiveImpersonationLimit: 2,
  };
  if (type === 'ONLINE_EXAM') {
    base.enableCctvSurveillance = false;
    base.enableStaffWhitelist = false;
    base.enableYoloForWebcam = false;
  } else if (type === 'ONLINE_QUIZ') {
    base.enableFaceCheckIn = false;
    base.enableContinuousFaceVerify = false;
    base.enableHeadPoseTracking = false;
    base.enableFaceOcclusionCheck = false;
    base.enableEyeGazeTracking = false;
    base.enableLivenessCheck = false;
    base.enableCctvSurveillance = false;
    base.enableStaffWhitelist = false;
    base.enableWindowBlurCheck = false;
    base.enableLateLock15m = false;
  }
  return { ...base, ...(customConfig && typeof customConfig === 'object' ? customConfig : {}) };
}

function generateCode(prefix = 'PHACH', len = 6) {
  const chars = '0123456789ABCDEF';
  let res = '';
  for (let i = 0; i < len; i++) {
    res += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `${prefix}_${res}`;
}

function generatePin() {
  return Math.floor(1000 + Math.random() * 9000).toString();
}

function getSessionTimeWindowMs(session) {
  const startMs = new Date(session.startTime).getTime();
  const durationMs = (Number(session.durationMinutes) || 60) * 60000;
  const endMs = session.endTime ? new Date(session.endTime).getTime() : (startMs + durationMs);
  return { startMs, endMs };
}

/**
 * Kiểm tra xem một sinh viên có bị trùng giờ thi với ca nào khác ngoài excludeSessionId không
 */
async function findStudentScheduleConflicts(studentIds, targetStartMs, targetEndMs, excludeSessionId = null) {
  const conflictMap = new Map(); // studentId -> string description
  if (!Array.isArray(studentIds) || studentIds.length === 0) return conflictMap;

  const otherAssignments = await ExamStudent.find({
    student: { $in: studentIds },
    ...(excludeSessionId ? { session: { $ne: excludeSessionId } } : {}),
  })
    .populate('session', 'title code startTime endTime durationMinutes status')
    .populate('student', 'fullName studentCode');

  for (const es of otherAssignments) {
    if (!es.session || es.session.status === 'CANCELLED') continue;
    const { startMs: oStart, endMs: oEnd } = getSessionTimeWindowMs(es.session);
    if (targetStartMs < oEnd && targetEndMs > oStart) {
      const sId = String(es.student?._id || es.student);
      if (!conflictMap.has(sId)) {
        const oStartStr = new Date(oStart).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
        const oEndStr = new Date(oEnd).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
        const studentLabel = es.student?.fullName
          ? `${es.student.fullName}${es.student.studentCode ? ` (${es.student.studentCode})` : ''}`
          : sId;
        conflictMap.set(
          sId,
          `${studentLabel} trùng ca "${es.session.title}" (${oStartStr}–${oEndStr})`
        );
      }
    }
  }
  return conflictMap;
}

/**
 * Phân bổ danh sách { studentId, candidateCode?, seatRow?, seatCol? } vào 1 ca thi:
 * - Bỏ qua sinh viên đã có trong ca
 * - Bỏ qua và báo rõ sinh viên trùng lịch thi
 * - Tự tránh ghế hỏng (`disabledSeats` từ layoutConfig & customSeats)
 * - Tránh trùng Số Báo Danh & vị trí ghế
 */
async function assignStudentEntriesToSession(session, room, rawEntries = []) {
  const existingStudents = await ExamStudent.find({ session: session._id });
  const existingStudentIds = new Set(existingStudents.map((s) => String(s.student)));
  const occupiedSeats = new Set(existingStudents.map((s) => `${s.seatRow}-${s.seatCol}`));
  const usedCandidateCodes = new Set(
    existingStudents.map((s) => String(s.candidateCode || '').trim().toUpperCase()).filter(Boolean)
  );

  // Deduplicate incoming entries by studentId
  const dedupEntries = [];
  const skippedAlreadyInSession = [];
  const seenIncomingIds = new Set();

  for (const entry of rawEntries) {
    const sId = entry?.studentId ? String(entry.studentId) : '';
    if (!sId || seenIncomingIds.has(sId)) continue;
    seenIncomingIds.add(sId);

    if (existingStudentIds.has(sId)) {
      skippedAlreadyInSession.push(sId);
      continue;
    }
    dedupEntries.push({
      studentId: sId,
      candidateCode: entry.candidateCode ? String(entry.candidateCode).trim().toUpperCase() : '',
      seatRow: entry.seatRow ? Number(entry.seatRow) : null,
      seatCol: entry.seatCol ? Number(entry.seatCol) : null,
    });
  }

  if (dedupEntries.length === 0) {
    return {
      addedList: [],
      skippedConflicts: [],
      skippedAlreadyInSession,
      capacityExceeded: false,
      availableSeatsCount: 0,
    };
  }

  const { startMs, endMs } = getSessionTimeWindowMs(session);
  const conflictMap = await findStudentScheduleConflicts(
    dedupEntries.map((e) => e.studentId),
    startMs,
    endMs,
    session._id
  );

  const validEntries = [];
  const skippedConflicts = [];
  for (const entry of dedupEntries) {
    if (conflictMap.has(entry.studentId)) {
      skippedConflicts.push(conflictMap.get(entry.studentId));
    } else {
      validEntries.push(entry);
    }
  }

  if (validEntries.length === 0) {
    return {
      addedList: [],
      skippedConflicts,
      skippedAlreadyInSession,
      capacityExceeded: false,
      availableSeatsCount: 0,
    };
  }

  const disabledSet = getDisabledSeatSet(room);
  const isVirtualRoom = !room;
  const maxCols = isVirtualRoom ? 10 : Math.max(1, Number(room.cols) || 8);
  const baseRows = isVirtualRoom
    ? Math.max(10, Math.ceil((existingStudents.length + validEntries.length) / maxCols))
    : Math.max(1, Number(room.rows) || 5);

  const freeSeats = [];
  for (let r = 1; r <= baseRows; r++) {
    for (let c = 1; c <= maxCols; c++) {
      const key = `${r}-${c}`;
      if (!occupiedSeats.has(key) && !disabledSet.has(key)) {
        freeSeats.push({ row: r, col: c });
      }
    }
  }

  if (!isVirtualRoom && validEntries.length > freeSeats.length) {
    return {
      addedList: [],
      skippedConflicts,
      skippedAlreadyInSession,
      capacityExceeded: true,
      availableSeatsCount: freeSeats.length,
      requestedCount: validEntries.length,
      disabledCount: disabledSet.size,
    };
  }

  const takeSeat = (preferredRow, preferredCol) => {
    if (
      preferredRow &&
      preferredCol &&
      preferredRow >= 1 &&
      preferredRow <= baseRows &&
      preferredCol >= 1 &&
      preferredCol <= maxCols
    ) {
      const key = `${preferredRow}-${preferredCol}`;
      if (!occupiedSeats.has(key) && !disabledSet.has(key)) {
        occupiedSeats.add(key);
        const idx = freeSeats.findIndex((s) => s.row === preferredRow && s.col === preferredCol);
        if (idx >= 0) freeSeats.splice(idx, 1);
        return { row: preferredRow, col: preferredCol };
      }
    }
    while (freeSeats.length > 0) {
      const next = freeSeats.shift();
      const key = `${next.row}-${next.col}`;
      if (!occupiedSeats.has(key) && !disabledSet.has(key)) {
        occupiedSeats.add(key);
        return next;
      }
    }
    return { row: 1, col: 1 };
  };

  let seq = existingStudents.length;
  const nextUniqueSbd = (preferredCode) => {
    if (preferredCode && !usedCandidateCodes.has(preferredCode)) {
      usedCandidateCodes.add(preferredCode);
      return preferredCode;
    }
    do {
      seq++;
      const gen = `${session.code}-${String(seq).padStart(3, '0')}`;
      if (!usedCandidateCodes.has(gen)) {
        usedCandidateCodes.add(gen);
        return gen;
      }
    } while (true);
  };

  const docsToCreate = validEntries.map((entry) => {
    const seat = takeSeat(entry.seatRow, entry.seatCol);
    const candidateCode = nextUniqueSbd(entry.candidateCode);
    return {
      session: session._id,
      student: entry.studentId,
      candidateCode,
      blindCode: generateCode('PHACH', 6),
      seatRow: seat.row,
      seatCol: seat.col,
      seatPin: generatePin(),
      status: 'ASSIGNED',
      trustScore: 100,
    };
  });

  const addedList = await ExamStudent.insertMany(docsToCreate);
  return {
    addedList,
    skippedConflicts,
    skippedAlreadyInSession,
    capacityExceeded: false,
    availableSeatsCount: freeSeats.length,
  };
}

/**
 * Tự động thu bài và chấm toàn bộ 8 dạng câu hỏi qua ScoringStrategyFactory
 */
async function autoSubmitRemainingStudents(sessionId, reason = 'AUTO_TIME_EXPIRED', options = {}) {
  try {
    const session = await ExamSession.findById(sessionId);
    if (!session) return;
    const examPaper = await ExamPaper.findById(session.examPaper);

    if (examPaper && Array.isArray(examPaper.questions)) {
      const activePending = await ExamStudent.find({
        session: sessionId,
        status: { $in: ['IN_EXAM', 'SUSPICIOUS', 'CHECKED_IN'] },
      });

      for (const examStudent of activePending) {
        let existingSub = await ExamSubmission.findOne({ examStudent: examStudent._id });
        let submittedAnswers = {};
        if (existingSub && existingSub.answers) {
          if (existingSub.answers instanceof Map) {
            existingSub.answers.forEach((v, k) => { submittedAnswers[k] = v; });
          } else {
            submittedAnswers = existingSub.answers;
          }
        }

        let autoGradeTotal = 0;
        let totalCorrect = 0;
        let totalWrong = 0;
        let totalSkipped = 0;
        const questionResults = [];

        for (let i = 0; i < examPaper.questions.length; i++) {
          const q = examPaper.questions[i];
          const qKey = q._id ? q._id.toString() : String(i);
          const rawChoice = submittedAnswers[qKey] !== undefined
            ? submittedAnswers[qKey]
            : submittedAnswers[i];
          const perm = examStudent.shuffleMapping
            ? (typeof examStudent.shuffleMapping.get === 'function'
                ? examStudent.shuffleMapping.get(qKey)
                : examStudent.shuffleMapping[qKey])
            : null;
          const studentChoice = remapShuffledOptionChoice(rawChoice, perm);

          const qType = q.type || 'MULTIPLE_CHOICE';
          const qScore = Number(q.score) || 1;
          let result = { isCorrect: null, scoreEarned: 0, status: 'SKIPPED', feedback: '' };

          try {
            const strategy = ScoringStrategyFactory.getStrategy(qType);
            result = typeof strategy.evaluateAsync === 'function'
              ? await strategy.evaluateAsync(q, studentChoice)
              : strategy.evaluate(q, studentChoice);
          } catch (evalErr) {
            console.warn(`Lỗi chấm câu ${i + 1} (${qType}) trong autoSubmit:`, evalErr.message);
          }

          const scoreEarned = Number(result?.scoreEarned) || 0;
          autoGradeTotal += scoreEarned;

          if (result?.status === 'CORRECT' || result?.isCorrect === true) {
            totalCorrect++;
          } else if (result?.status === 'SKIPPED') {
            totalSkipped++;
          } else if (result?.status === 'WRONG' || result?.isCorrect === false) {
            totalWrong++;
          }

          questionResults.push({
            stt: q.stt || i + 1,
            questionId: qKey,
            type: qType,
            studentAnswer: studentChoice !== undefined ? studentChoice : null,
            correctAnswer: q.correctAnswer ?? q.correctAnswers ?? q.acceptedAnswers ?? null,
            isCorrect: result?.isCorrect ?? null,
            scoreEarned,
            maxScore: qScore,
            explanation: q.explanation || result?.feedback || '',
          });
        }

        const calculatedScore = parseFloat(autoGradeTotal.toFixed(2));
        const nowTs = new Date();

        if (!existingSub) {
          existingSub = new ExamSubmission({
            examStudent: examStudent._id,
            session: sessionId,
            student: examStudent.student,
            answers: submittedAnswers,
            submittedAt: nowTs,
            isAutoSubmitted: true,
            autoGradeTotal: calculatedScore,
            totalCorrect,
            totalWrong,
            totalSkipped,
            questionResults,
          });
        } else {
          existingSub.submittedAt = existingSub.submittedAt || nowTs;
          existingSub.isAutoSubmitted = true;
          existingSub.autoGradeTotal = calculatedScore;
          existingSub.totalCorrect = totalCorrect;
          existingSub.totalWrong = totalWrong;
          existingSub.totalSkipped = totalSkipped;
          existingSub.questionResults = questionResults;
        }
        await existingSub.save();

        const mult = DISCIPLINE_MULTIPLIERS[examStudent.disciplinePenalty || 'NONE'] ?? 1.0;
        const penalizedScore = parseFloat((calculatedScore * mult).toFixed(2));
        examStudent.status = examStudent.disciplinePenalty === 'SUSPENSION_0' ? 'SUSPENDED' : 'SUBMITTED';
        examStudent.submittedAt = examStudent.submittedAt || nowTs;
        examStudent.autoGradeScore = calculatedScore;
        examStudent.adjustedScore = penalizedScore;
        if (examStudent.officialScore === null || examStudent.officialScore === undefined) {
          examStudent.officialScore = penalizedScore;
        }
        await examStudent.save();
      }
    }

    await ExamStudent.updateMany(
      { session: sessionId, status: 'ASSIGNED' },
      { $set: { status: 'ABSENT', autoGradeScore: 0, officialScore: 0 } }
    );

    session.status = 'COMPLETED';
    if (session.gradingStatus === 'NOT_GRADED') {
      session.gradingStatus = 'AUTO_GRADED';
    }
    await session.save();

    if (!options?.skipBroadcast) {
      try {
        socketService.emitRoomBroadcast(sessionId, 'session:ended', {
          sessionId,
          status: 'COMPLETED',
          reason,
          endedAt: new Date().toISOString(),
          message: 'Ca thi đã hết giờ và tự động đóng buồng làm bài. Toàn bộ bài thi đã được thu nhận!',
        });
        if (global.io) {
          global.io.emit('session:status_changed', { sessionId, status: 'COMPLETED' });
        }
      } catch (_) {}
    }
  } catch (err) {
    console.error('Lỗi autoSubmitRemainingStudents:', err.message);
  }
}

exports.autoSubmitRemainingStudents = autoSubmitRemainingStudents;

// Lấy danh sách phòng thi
exports.getExamRooms = async (req, res) => {
  try {
    const rooms = await ExamRoom.find({ isActive: { $ne: false } }).sort({ code: 1 });
    return res.json({ success: true, data: rooms });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Tạo phòng thi mới
exports.createExamRoom = async (req, res) => {
  try {
    const { code, name, roomType, rows, cols, allowedIpSubnet, rtspCameraUrl } = req.body || {};
    if (!code || !String(code).trim() || !name || !String(name).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp đầy đủ Mã phòng và Tên phòng thi!',
      });
    }
    const existing = await ExamRoom.findOne({ code: String(code).trim().toUpperCase() });
    if (existing) {
      return res.status(400).json({ success: false, message: `Mã phòng "${code}" đã tồn tại!` });
    }

    const room = await ExamRoom.create({
      code: String(code).trim().toUpperCase(),
      name: String(name).trim(),
      roomType: roomType || 'LAB_PC',
      rows: rows || 5,
      cols: cols || 8,
      allowedIpSubnet: allowedIpSubnet || '',
      rtspCameraUrl: rtspCameraUrl || '',
    });

    return res.status(201).json({ success: true, message: 'Tạo phòng thi thành công!', data: room });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// API kiểm tra xung đột thời gian thực trước khi tạo/cập nhật ca thi
exports.checkSessionConflictsEndpoint = async (req, res) => {
  try {
    const {
      excludeSessionId,
      room,
      examType,
      startTime,
      endTime,
      durationMinutes,
      proctor1,
      proctor2,
      inspector,
      examPaper,
    } = req.body || {};

    if (!startTime) {
      return res.json({ success: true, hasConflicts: false, conflicts: [] });
    }

    const timeCheck = validateSessionTimeRange({ startTime, endTime, durationMinutes });
    if (!timeCheck.valid) {
      return res.json({
        success: true,
        hasConflicts: true,
        conflicts: [{ type: 'TIME', code: 'INVALID_TIME_RANGE', message: timeCheck.error }],
      });
    }

    const result = await checkSessionConflicts({
      ExamSessionModel: ExamSession,
      ExamPaperModel: ExamPaper,
      excludeSessionId,
      roomId: room,
      examType,
      startTime: timeCheck.start,
      endTime: timeCheck.end,
      proctor1,
      proctor2,
      inspector,
      examPaperId: examPaper,
    });

    return res.json({ success: true, ...result });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Tải file Excel mẫu nhập danh sách thí sinh
exports.downloadStudentImportTemplate = async (req, res) => {
  try {
    const buf = buildStudentTemplateBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="mau_danh_sach_thi_sinh.xlsx"');
    return res.send(buf);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Đọc & đối chiếu file danh sách thí sinh (.xlsx, .xls, .csv, .txt) với Database
exports.parseStudentImportFile = async (req, res) => {
  const uploadedPath = req.file?.path;
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        code: 'MISSING_FILE',
        message: 'Vui lòng chọn tệp danh sách sinh viên (.xlsx, .xls, .csv hoặc .txt)!',
      });
    }

    const parsed = parseStudentListFile(uploadedPath, req.file.originalname);
    if (!parsed.isValid) {
      return res.status(422).json({
        success: false,
        code: parsed.errorCode,
        message: parsed.errorMessage,
      });
    }

    const codeVariants = [];
    const emailList = [];
    for (const entry of parsed.entries) {
      if (entry.studentCode) {
        const raw = entry.studentCode.trim();
        codeVariants.push(raw, raw.toUpperCase(), raw.toLowerCase());
      }
      if (entry.email) {
        emailList.push(entry.email.trim().toLowerCase());
      }
    }

    const orFilters = [];
    if (codeVariants.length > 0) orFilters.push({ studentCode: { $in: [...new Set(codeVariants)] } });
    if (emailList.length > 0) orFilters.push({ email: { $in: [...new Set(emailList)] } });

    const foundStudents = orFilters.length > 0
      ? await Student.find({ $or: orFilters })
          .populate('class', 'code name')
          .select('studentCode fullName email isFaceKyc class')
      : [];

    const byCode = new Map();
    const byEmail = new Map();
    for (const st of foundStudents) {
      if (st.studentCode) byCode.set(st.studentCode.trim().toUpperCase(), st);
      if (st.email) byEmail.set(st.email.trim().toLowerCase(), st);
    }

    const { sessionId, roomId, startTime, endTime, durationMinutes } = req.body || {};

    let existingInSessionIds = new Set();
    let targetRoom = null;
    let existingCountInSession = 0;
    let windowStartMs = null;
    let windowEndMs = null;

    if (sessionId && mongoose.Types.ObjectId.isValid(sessionId)) {
      const targetSession = await ExamSession.findById(sessionId).populate('room');
      if (targetSession) {
        targetRoom = targetSession.room || null;
        const win = getSessionTimeWindowMs(targetSession);
        windowStartMs = win.startMs;
        windowEndMs = win.endMs;
        const curStudents = await ExamStudent.find({ session: sessionId }).select('student');
        existingCountInSession = curStudents.length;
        existingInSessionIds = new Set(curStudents.map((s) => String(s.student)));
      }
    } else {
      if (roomId && mongoose.Types.ObjectId.isValid(roomId)) {
        targetRoom = await ExamRoom.findById(roomId);
      }
      if (startTime) {
        const tc = validateSessionTimeRange({ startTime, endTime, durationMinutes });
        if (tc.valid) {
          windowStartMs = tc.start.getTime();
          windowEndMs = tc.end.getTime();
        }
      }
    }

    const matchedRaw = [];
    const notFound = [];
    const seenMatchedStudentIds = new Set();

    for (const entry of parsed.entries) {
      const st =
        (entry.studentCode && byCode.get(entry.studentCode.toUpperCase())) ||
        (entry.email && byEmail.get(entry.email.toLowerCase())) ||
        null;

      if (!st) {
        notFound.push({
          rowNumber: entry.rowNumber,
          studentCode: entry.studentCode,
          email: entry.email,
          fullName: entry.fullName,
          reason: 'Không tìm thấy sinh viên trong hệ thống',
        });
        continue;
      }

      const sId = String(st._id);
      if (seenMatchedStudentIds.has(sId)) continue;
      seenMatchedStudentIds.add(sId);

      matchedRaw.push({ entry, st, sId });
    }

    let conflictMap = new Map();
    if (windowStartMs !== null && windowEndMs !== null && matchedRaw.length > 0) {
      conflictMap = await findStudentScheduleConflicts(
        matchedRaw.map((m) => m.sId),
        windowStartMs,
        windowEndMs,
        sessionId || null
      );
    }

    const matched = [];
    const alreadyInSession = [];
    const scheduleConflicts = [];

    for (const { entry, st, sId } of matchedRaw) {
      const isAlready = existingInSessionIds.has(sId);
      const conflictReason = conflictMap.get(sId) || null;
      const item = {
        studentId: sId,
        rowNumber: entry.rowNumber,
        studentCode: st.studentCode,
        fullName: st.fullName,
        email: st.email,
        className: st.class?.code || st.class?.name || '',
        isFaceKyc: Boolean(st.isFaceKyc),
        candidateCode: entry.candidateCode || '',
        seatRow: entry.seatRow || null,
        seatCol: entry.seatCol || null,
        alreadyInSession: isAlready,
        conflictReason,
      };

      if (isAlready) {
        alreadyInSession.push(item);
      } else if (conflictReason) {
        scheduleConflicts.push(item);
      } else {
        matched.push(item);
      }
    }

    const capInfo = getEffectiveCapacity(targetRoom);
    const remainingSeats = capInfo.isVirtual
      ? null
      : Math.max(0, capInfo.availableCapacity - existingCountInSession);

    return res.json({
      success: true,
      data: {
        fileName: req.file.originalname,
        totalRows: parsed.totalDataRows,
        matched,
        notFound,
        alreadyInSession,
        scheduleConflicts,
        duplicatesInFile: parsed.duplicatesInFile,
        roomCapacityInfo: {
          ...capInfo,
          existingCountInSession,
          remainingSeats,
          exceedsCapacity: remainingSeats !== null && matched.length > remainingSeats,
        },
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  } finally {
    if (uploadedPath && fs.existsSync(uploadedPath)) {
      fs.unlink(uploadedPath, () => {});
    }
  }
};

// Tạo ca thi mới (có kiểm tra xung đột & hỗ trợ xếp nhanh sinh viên theo lớp / file)
exports.createExamSession = async (req, res) => {
  try {
    const {
      code,
      title,
      subject,
      examPaper,
      room,
      startTime,
      endTime,
      durationMinutes,
      examType,
      proctor1,
      proctor2,
      inspector,
      classIds,
      studentIds,
      studentAssignments,
    } = req.body || {};

    if (!code || !title || !examPaper || !startTime) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp đầy đủ Mã ca thi, Tên ca thi, Đề thi và Thời gian bắt đầu!',
      });
    }

    const timeCheck = validateSessionTimeRange({ startTime, endTime, durationMinutes });
    if (!timeCheck.valid) {
      return res.status(400).json({ success: false, message: timeCheck.error });
    }

    const normalizedCode = code.trim().toUpperCase();
    const existing = await ExamSession.findOne({ code: normalizedCode });
    if (existing) {
      return res.status(400).json({ success: false, message: `Mã ca thi "${normalizedCode}" đã tồn tại!` });
    }

    const paper = await ExamPaper.findById(examPaper).select('subject createdBy author title code');
    if (!paper) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đề thi đã chọn!' });
    }
    const resolvedSubject = subject || paper.subject;
    if (!resolvedSubject) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn Học phần / Môn học cho ca thi!' });
    }

    const resolvedExamType = examType || 'LAB_PC';
    const isRoomOptional = resolvedExamType === 'ONLINE_EXAM' || resolvedExamType === 'ONLINE_QUIZ';
    if (!isRoomOptional && !room) {
      return res.status(400).json({
        success: false,
        message: 'Hình thức thi tại phòng máy (LAB_PC / BYOD_LAPTOP) bắt buộc phải chọn Phòng thi!',
      });
    }

    const conflictResult = await checkSessionConflicts({
      ExamSessionModel: ExamSession,
      ExamPaperModel: ExamPaper,
      roomId: room || null,
      examType: resolvedExamType,
      startTime: timeCheck.start,
      endTime: timeCheck.end,
      proctor1: proctor1 || null,
      proctor2: proctor2 || null,
      inspector: inspector || null,
      examPaperId: examPaper,
    });

    if (conflictResult.hasConflicts) {
      return res.status(409).json({
        success: false,
        code: conflictResult.conflicts[0].code,
        message: conflictResult.conflicts[0].message,
        conflicts: conflictResult.conflicts,
      });
    }

    const regexErr = checkCustomRegexPolicy(req.body?.proctorConfig);
    if (regexErr) {
      return res.status(400).json({ success: false, code: regexErr.code, message: regexErr.message });
    }

    const session = await ExamSession.create({
      code: normalizedCode,
      title: title.trim(),
      subject: resolvedSubject,
      examPaper,
      room: room || null,
      startTime: timeCheck.start,
      endTime: timeCheck.end,
      durationMinutes: timeCheck.duration,
      examType: resolvedExamType,
      proctorConfig: buildProctorConfig(resolvedExamType, req.body?.proctorConfig),
      proctor1: proctor1 || null,
      proctor2: proctor2 || null,
      inspector: inspector || null,
      status: 'SCHEDULED',
      gradingStatus: 'NOT_GRADED',
    });

    // Tùy chọn xếp nhanh thí sinh theo lớp và/hoặc danh sách từ file ngay lúc tạo ca
    let assignmentSummary = null;
    const rawEntries = [];
    if (Array.isArray(studentAssignments) && studentAssignments.length > 0) {
      rawEntries.push(...studentAssignments);
    } else if (Array.isArray(studentIds) && studentIds.length > 0) {
      for (const sId of studentIds) {
        rawEntries.push({ studentId: sId });
      }
    }

    if (Array.isArray(classIds) && classIds.length > 0) {
      const validClassIds = classIds.filter((id) => mongoose.Types.ObjectId.isValid(id));
      if (validClassIds.length > 0) {
        const [studentsInClass, classDocs] = await Promise.all([
          Student.find({ class: { $in: validClassIds }, status: { $ne: 'suspended' } }).select('_id'),
          Class.find({ _id: { $in: validClassIds } }).select('students'),
        ]);
        for (const st of studentsInClass) rawEntries.push({ studentId: String(st._id) });
        for (const cls of classDocs) {
          for (const stId of cls.students || []) rawEntries.push({ studentId: String(stId) });
        }
      }
    }

    if (rawEntries.length > 0) {
      const populatedRoom = room ? await ExamRoom.findById(room) : null;
      const result = await assignStudentEntriesToSession(session, populatedRoom, rawEntries);
      assignmentSummary = {
        addedCount: result.addedList.length,
        skippedConflicts: result.skippedConflicts,
        capacityExceeded: result.capacityExceeded,
        availableSeatsCount: result.availableSeatsCount,
      };
    }

    let message = 'Lên lịch ca thi thành công!';
    if (assignmentSummary) {
      if (assignmentSummary.capacityExceeded) {
        message = `Đã tạo ca thi "${normalizedCode}", nhưng phòng không đủ chỗ (${assignmentSummary.availableSeatsCount} ghế khả dụng) để xếp tự động toàn bộ danh sách sinh viên.`;
      } else {
        message = `Lên lịch ca thi thành công và đã xếp ${assignmentSummary.addedCount} thí sinh!`;
        if (assignmentSummary.skippedConflicts.length > 0) {
          message += ` (Bỏ qua ${assignmentSummary.skippedConflicts.length} SV do trùng lịch thi)`;
        }
      }
    }

    return res.status(201).json({
      success: true,
      message,
      data: session,
      assignmentSummary,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Sửa thông tin ca thi
exports.updateExamSession = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, code: 'INVALID_SESSION_ID', message: 'Mã ca thi không hợp lệ!' });
    }
    const session = await ExamSession.findById(id);
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }
    if (session.status === 'COMPLETED') {
      return res.status(400).json({
        success: false,
        message: 'Không thể chỉnh sửa ca thi đã kết thúc!',
      });
    }

    const {
      code,
      title,
      subject,
      examPaper,
      room,
      startTime,
      endTime,
      durationMinutes,
      examType,
      proctor1,
      proctor2,
      inspector,
      proctorConfig,
    } = req.body || {};

    const isOngoing = session.status === 'CHECKING_IN' || session.status === 'IN_PROGRESS';

    // Nếu đang thi, chỉ cho phép sửa tiêu đề, giám thị, thanh tra, cấu hình giám sát & gia hạn giờ kết thúc
    if (isOngoing) {
      const nextP1 = proctor1 !== undefined ? (proctor1 || null) : session.proctor1;
      const nextP2 = proctor2 !== undefined ? (proctor2 || null) : session.proctor2;
      const nextInsp = inspector !== undefined ? (inspector || null) : session.inspector;
      const nextDuration = durationMinutes !== undefined ? Number(durationMinutes) : session.durationMinutes;
      const timeCheck = validateSessionTimeRange({
        startTime: session.startTime,
        endTime: endTime || new Date(new Date(session.startTime).getTime() + nextDuration * 60000),
        durationMinutes: nextDuration,
      });
      if (!timeCheck.valid) {
        return res.status(400).json({ success: false, message: timeCheck.error });
      }

      const conflictResult = await checkSessionConflicts({
        ExamSessionModel: ExamSession,
        ExamPaperModel: ExamPaper,
        excludeSessionId: id,
        roomId: session.room,
        examType: session.examType,
        startTime: session.startTime,
        endTime: timeCheck.end,
        proctor1: nextP1,
        proctor2: nextP2,
        inspector: nextInsp,
        examPaperId: session.examPaper,
      });

      if (conflictResult.hasConflicts) {
        return res.status(409).json({
          success: false,
          code: conflictResult.conflicts[0].code,
          message: conflictResult.conflicts[0].message,
          conflicts: conflictResult.conflicts,
        });
      }

      if (title) session.title = title.trim();
      session.proctor1 = nextP1;
      session.proctor2 = nextP2;
      session.inspector = nextInsp;
      session.durationMinutes = timeCheck.duration;
      session.endTime = timeCheck.end;
      if (proctorConfig) {
        const regexErr = checkCustomRegexPolicy(proctorConfig);
        if (regexErr) {
          return res.status(400).json({ success: false, code: regexErr.code, message: regexErr.message });
        }
        const curCfg = session.proctorConfig?.toObject ? session.proctorConfig.toObject() : (session.proctorConfig || {});
        session.proctorConfig = buildProctorConfig(session.examType, { ...curCfg, ...proctorConfig });
      }
      await session.save();
    } else {
      const nextCode = code ? code.trim().toUpperCase() : session.code;
      if (nextCode !== session.code) {
        const dup = await ExamSession.findOne({ code: nextCode, _id: { $ne: id } });
        if (dup) {
          return res.status(400).json({ success: false, message: `Mã ca thi "${nextCode}" đã tồn tại!` });
        }
      }

      const nextExamType = examType || session.examType;
      const nextRoomId = room !== undefined ? (room || null) : session.room;
      const isRoomOptional = nextExamType === 'ONLINE_EXAM' || nextExamType === 'ONLINE_QUIZ';
      if (!isRoomOptional && !nextRoomId) {
        return res.status(400).json({
          success: false,
          message: 'Hình thức thi tại phòng máy (LAB_PC / BYOD_LAPTOP) bắt buộc phải chọn Phòng thi!',
        });
      }

      const nextStartTime = startTime || session.startTime;
      const nextDuration = durationMinutes !== undefined ? Number(durationMinutes) : session.durationMinutes;
      const timeCheck = validateSessionTimeRange({
        startTime: nextStartTime,
        endTime: endTime || new Date(new Date(nextStartTime).getTime() + nextDuration * 60000),
        durationMinutes: nextDuration,
      });
      if (!timeCheck.valid) {
        return res.status(400).json({ success: false, message: timeCheck.error });
      }

      const nextPaperId = examPaper || session.examPaper;
      const nextP1 = proctor1 !== undefined ? (proctor1 || null) : session.proctor1;
      const nextP2 = proctor2 !== undefined ? (proctor2 || null) : session.proctor2;
      const nextInsp = inspector !== undefined ? (inspector || null) : session.inspector;

      const conflictResult = await checkSessionConflicts({
        ExamSessionModel: ExamSession,
        ExamPaperModel: ExamPaper,
        excludeSessionId: id,
        roomId: nextRoomId,
        examType: nextExamType,
        startTime: timeCheck.start,
        endTime: timeCheck.end,
        proctor1: nextP1,
        proctor2: nextP2,
        inspector: nextInsp,
        examPaperId: nextPaperId,
      });
      if (conflictResult.hasConflicts) {
        return res.status(409).json({
          success: false,
          code: conflictResult.conflicts[0].code,
          message: conflictResult.conflicts[0].message,
          conflicts: conflictResult.conflicts,
        });
      }

      // Kiểm tra sức chứa phòng mới & trùng lịch của các thí sinh đã xếp trong ca
      const currentStudents = await ExamStudent.find({ session: id }).select('student');
      if (nextRoomId && currentStudents.length > 0) {
        const nextRoomDoc = await ExamRoom.findById(nextRoomId);
        const capInfo = getEffectiveCapacity(nextRoomDoc);
        if (!capInfo.isVirtual && currentStudents.length > capInfo.availableCapacity) {
          return res.status(400).json({
            success: false,
            message: `Phòng mới chỉ có ${capInfo.availableCapacity} ghế khả dụng, không đủ chứa ${currentStudents.length} thí sinh đã xếp trong ca!`,
          });
        }
      }

      if (currentStudents.length > 0) {
        const stuConflictMap = await findStudentScheduleConflicts(
          currentStudents.map((s) => s.student),
          timeCheck.start.getTime(),
          timeCheck.end.getTime(),
          id
        );
        if (stuConflictMap.size > 0) {
          const sampleConflicts = Array.from(stuConflictMap.values()).slice(0, 3);
          return res.status(409).json({
            success: false,
            code: 'STUDENT_SCHEDULE_CONFLICT',
            message: `Đổi khung giờ làm trùng lịch thi của ${stuConflictMap.size} thí sinh đã xếp: ${sampleConflicts.join('; ')}`,
          });
        }
      }

      session.code = nextCode;
      if (title) session.title = title.trim();
      if (subject) session.subject = subject;
      if (nextPaperId) session.examPaper = nextPaperId;
      session.room = nextRoomId;
      session.startTime = timeCheck.start;
      session.endTime = timeCheck.end;
      session.durationMinutes = timeCheck.duration;
      session.examType = nextExamType;
      session.proctor1 = nextP1;
      session.proctor2 = nextP2;
      session.inspector = nextInsp;
      if (proctorConfig) {
        const regexErr = checkCustomRegexPolicy(proctorConfig);
        if (regexErr) {
          return res.status(400).json({ success: false, code: regexErr.code, message: regexErr.message });
        }
        const curCfg = session.proctorConfig?.toObject ? session.proctorConfig.toObject() : (session.proctorConfig || {});
        session.proctorConfig = buildProctorConfig(nextExamType, { ...curCfg, ...proctorConfig });
      } else if (examType && examType !== session.examType) {
        session.proctorConfig = buildProctorConfig(nextExamType);
      }

      await session.save();
    }

    try {
      socketService.emitRoomBroadcast(id, 'session:updated', { sessionId: id, session });
    } catch (_) {}

    return res.json({
      success: true,
      message: `Đã cập nhật ca thi "${session.code}" thành công!`,
      data: session,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Hủy ca thi (giải phóng phòng thi & lịch giám thị nhưng vẫn giữ lịch sử)
exports.cancelExamSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const session = await ExamSession.findById(sessionId);
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }
    if (session.status === 'COMPLETED') {
      return res.status(400).json({ success: false, message: 'Không thể hủy ca thi đã kết thúc!' });
    }
    if (session.status === 'CANCELLED') {
      return res.status(400).json({ success: false, message: 'Ca thi này đã được hủy trước đó!' });
    }

    session.status = 'CANCELLED';
    await session.save();

    try {
      socketService.emitRoomBroadcast(sessionId, 'session:status_changed', {
        sessionId,
        status: 'CANCELLED',
      });
      if (global.io) {
        global.io.emit('session:status_changed', { sessionId, status: 'CANCELLED' });
      }
    } catch (_) {}

    return res.json({
      success: true,
      message: `Đã hủy ca thi "${session.code}". Phòng thi và lịch giám thị đã được giải phóng!`,
      data: session,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Xóa vĩnh viễn ca thi (chỉ khi ở SCHEDULED/CANCELLED và chưa có bài nộp)
exports.deleteExamSession = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, code: 'INVALID_SESSION_ID', message: 'Mã ca thi không hợp lệ!' });
    }
    const session = await ExamSession.findById(id);
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }
    if (!['SCHEDULED', 'CANCELLED'].includes(session.status)) {
      return res.status(400).json({
        success: false,
        message: 'Chỉ có thể xóa ca thi ở trạng thái Lên lịch hoặc Đã hủy. Ca đang thi/đã kết thúc vui lòng sử dụng Kết thúc hoặc Hủy ca!',
      });
    }

    const submissionCount = await ExamSubmission.countDocuments({ session: id });
    if (submissionCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Ca thi đã có ${submissionCount} bài nộp của thí sinh, không thể xóa vĩnh viễn!`,
      });
    }

    await ExamStudent.deleteMany({ session: id });
    await ExamSession.findByIdAndDelete(id);

    return res.json({
      success: true,
      message: `Đã xóa vĩnh viễn ca thi "${session.code}"!`,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Lấy danh sách ca thi kèm tự động đánh giá vòng đời ca thi (Lifecycle Evaluation)
exports.getExamSessions = async (req, res) => {
  try {
    const { status, gradingStatus, search, proctorId, assignedToMe } = req.query;
    const filter = {};
    if (status && status !== 'ALL') filter.status = status;
    if (gradingStatus && gradingStatus !== 'ALL') filter.gradingStatus = gradingStatus;

    const wantAssignedToMe = assignedToMe === '1' || assignedToMe === 'true';
    if (wantAssignedToMe && req.user) {
      const candidateSet = new Set();
      [req.user._id, req.user.id, req.user.teacherId].forEach((val) => {
        if (val && mongoose.Types.ObjectId.isValid(val)) {
          candidateSet.add(String(val));
        }
      });
      try {
        const teacherOr = [];
        if (req.user._id && mongoose.Types.ObjectId.isValid(req.user._id)) {
          teacherOr.push({ userId: req.user._id });
        }
        if (req.user.email) {
          teacherOr.push({ email: String(req.user.email).trim().toLowerCase() });
          teacherOr.push({ email: req.user.email });
        }
        if (teacherOr.length > 0) {
          const linkedTeacher = await Teacher.findOne({ $or: teacherOr })
            .select('_id userId')
            .lean();
          if (linkedTeacher) {
            if (linkedTeacher._id && mongoose.Types.ObjectId.isValid(linkedTeacher._id)) {
              candidateSet.add(String(linkedTeacher._id));
            }
            if (linkedTeacher.userId && mongoose.Types.ObjectId.isValid(linkedTeacher.userId)) {
              candidateSet.add(String(linkedTeacher.userId));
            }
          }
        }
      } catch (_) {}

      const candidateIds = Array.from(candidateSet).map((id) => new mongoose.Types.ObjectId(id));
      if (candidateIds.length === 0) {
        return res.json({ success: true, data: [] });
      }
      filter.$or = [
        { proctor1: { $in: candidateIds } },
        { proctor2: { $in: candidateIds } },
        { inspector: { $in: candidateIds } },
      ];
    } else if (proctorId) {
      if (!mongoose.Types.ObjectId.isValid(proctorId)) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_PROCTOR_ID',
          message: 'Mã định danh cán bộ coi thi không hợp lệ!',
        });
      }
      filter.$or = [
        { proctor1: proctorId },
        { proctor2: proctorId },
        { inspector: proctorId },
      ];
    }
    if (search) {
      const safeSearch = escapeRegex(search);
      if (safeSearch) {
        const searchConditions = [
          { code: { $regex: safeSearch, $options: 'i' } },
          { title: { $regex: safeSearch, $options: 'i' } },
        ];
        if (filter.$or) {
          filter.$and = [{ $or: filter.$or }, { $or: searchConditions }];
          delete filter.$or;
        } else {
          filter.$or = searchConditions;
        }
      }
    }

    const sessions = await ExamSession.find(filter)
      .populate('subject', 'name courseCode')
      .populate('examPaper', 'code title durationMinutes totalScore')
      .populate({ path: 'room', populate: { path: 'campus', select: 'name address' } })
      .populate('proctor1', 'fullName email')
      .populate('proctor2', 'fullName email')
      .populate('inspector', 'fullName email')
      .sort({ startTime: -1 });

    // Tổng hợp studentCount & maxExtraMinutes trong 1 truy vấn aggregate duy nhất
    const sessionIds = sessions.map((s) => s._id);
    const statsList = sessionIds.length > 0
      ? await ExamStudent.aggregate([
          { $match: { session: { $in: sessionIds } } },
          {
            $group: {
              _id: '$session',
              studentCount: { $sum: 1 },
              maxExtraMinutes: { $max: { $ifNull: ['$extraTimeMinutes', 0] } },
            },
          },
        ])
      : [];

    const statsMap = new Map();
    for (const st of statsList) {
      statsMap.set(String(st._id), st);
    }

    const isAdmin = isAdminUser(req.user);
    const enriched = sessions.map((s) => {
      const plain = s.toObject();
      plain.studentCount = statsMap.get(String(s._id))?.studentCount || 0;
      if (plain.room) plain.room = sanitizeRoomCredentials(plain.room, isAdmin);
      return plain;
    });

    return res.json({ success: true, count: enriched.length, data: enriched });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Kết thúc ca thi & Đóng buồng thi thủ công
exports.openExamSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(String(sessionId))) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_SESSION_ID',
        message: 'Mã định danh ca thi không hợp lệ!',
      });
    }
    const { targetStatus } = req.body || {};
    const session = await ExamSession.findById(sessionId)
      .populate('proctor1', 'fullName name email')
      .populate('proctor2', 'fullName name email');
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }
    if (['COMPLETED', 'CANCELLED'].includes(session.status)) {
      return res.status(400).json({ success: false, message: 'Ca thi đã kết thúc hoặc đã hủy, không thể mở lại!' });
    }

    const { evaluateProctorReadiness } = require('../utils/examSessionSchedule.helper');
    const readiness = evaluateProctorReadiness(session);
    if (!readiness.isReady) {
      return res.status(409).json({
        success: false,
        code: readiness.code,
        missingRoles: readiness.missingRoles,
        message: readiness.message,
      });
    }

    const nextStatus = targetStatus === 'CHECKING_IN' ? 'CHECKING_IN' : 'IN_PROGRESS';
    const prevStatus = session.status;
    session.status = nextStatus;
    await session.save();

    try {
      const { recordSessionEvent } = require('../services/examTimeline.service');
      await recordSessionEvent({
        sessionId: session._id,
        sessionCode: session.code,
        eventType: 'SESSION_OPENED',
        category: 'LIFECYCLE',
        severity: 'INFO',
        occurredAt: new Date(),
        actorId: req.user?._id || null,
        actorName: req.user?.fullName || req.user?.name || req.user?.email || 'Cán bộ khảo thí',
        summary: `Mở ca thi ${session.code} thủ công (${prevStatus} → ${nextStatus})`,
        source: 'MANUAL_OPEN',
        metadata: { prevStatus, nextStatus },
      });
      socketService.emitRoomBroadcast(session._id, 'session:status_changed', {
        sessionId: session._id,
        status: nextStatus,
      });
    } catch (_) {}

    return res.json({
      success: true,
      message: `Đã mở ca thi ${session.code} thành công (${nextStatus}).`,
      data: session,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.endExamSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const session = await ExamSession.findById(sessionId);
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }

    const now = new Date();
    session.status = 'COMPLETED';
    session.endTime = now;
    if (session.gradingStatus === 'NOT_GRADED') {
      session.gradingStatus = 'AUTO_GRADED';
    }
    await session.save();

    await autoSubmitRemainingStudents(sessionId, 'MANUAL_END', { skipBroadcast: true });

    try {
      const { recordSessionEvent } = require('../services/examTimeline.service');
      await recordSessionEvent({
        sessionId: session._id,
        sessionCode: session.code,
        eventType: 'SESSION_ENDED',
        category: 'LIFECYCLE',
        severity: 'INFO',
        occurredAt: now,
        actorId: req.user?._id || null,
        actorName: req.user?.fullName || req.user?.name || req.user?.email || 'Cán bộ coi thi',
        summary: `Kết thúc ca thi ${session.code} và thu toàn bộ bài thi còn lại`,
        source: 'MANUAL_END',
        idempotencyKey: `session_ended:${String(session._id)}`,
      });
    } catch (_) {}

    try {
      socketService.emitRoomBroadcast(sessionId, 'session:ended', {
        sessionId,
        status: 'COMPLETED',
        endedAt: now.toISOString(),
        message: 'Cán bộ coi thi đã KẾT THÚC ca thi và đóng buồng làm bài. Toàn bộ bài thi đã được thu và tự động chấm điểm!',
      });
      const io = req.app.get('io') || global.io;
      if (io) {
        io.emit('session:status_changed', {
          sessionId,
          status: 'COMPLETED',
        });
      }
    } catch (sockErr) {
      console.warn('Lỗi emit socket session:ended:', sockErr.message);
    }

    try {
      const { emitMasterEventAsync } = require('../services/masterWebhook.service');
      emitMasterEventAsync('session.completed', {
        sessionId: String(session._id),
        sessionCode: session.code,
        title: session.title,
        status: 'COMPLETED',
        gradingStatus: session.gradingStatus,
        endedAt: now.toISOString()
      });
    } catch (_) {}

    return res.json({
      success: true,
      message: `Đã kết thúc ca thi ${session.code} thành công! Toàn bộ bài thi đã được thu nhận và chấm tự động.`,
      data: session,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Cập nhật cấu hình AI & Anti-Cheat trực tiếp trong ca thi
exports.updateProctorConfig = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const session = await ExamSession.findById(sessionId);
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }

    const incomingCfg = req.body?.proctorConfig || req.body || {};
    const regexErr = checkCustomRegexPolicy(incomingCfg);
    if (regexErr) {
      return res.status(400).json({ success: false, code: regexErr.code, message: regexErr.message });
    }
    const currentConfig = session.proctorConfig?.toObject ? session.proctorConfig.toObject() : (session.proctorConfig || {});
    session.proctorConfig = buildProctorConfig(session.examType, {
      ...currentConfig,
      ...incomingCfg,
    });
    await session.save();

    socketService.emitRoomBroadcast(sessionId, 'session:config_updated', {
      sessionId,
      proctorConfig: session.proctorConfig,
    });

    return res.json({
      success: true,
      message: 'Đã cập nhật cấu hình giám sát ca thi thành công!',
      data: session.proctorConfig,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Lấy chi tiết ca thi kèm danh sách thí sinh và chỗ ngồi
exports.getExamSessionDetail = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id))) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_SESSION_ID',
        message: 'Mã định danh ca thi không hợp lệ!',
      });
    }
    const session = await ExamSession.findById(req.params.id)
      .populate('subject', 'name courseCode')
      .populate('examPaper', 'code title durationMinutes totalScore subject createdBy author questions.stt questions.type questions.score')
      .populate('room', 'code name capacity rows cols allowedIpSubnet rtspCameraUrl cameras roomType layoutConfig customSeats roomPhoto viewMode')
      .populate('proctor1', 'fullName email')
      .populate('proctor2', 'fullName email')
      .populate('inspector', 'fullName email');

    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }

    const studentsRaw = await ExamStudent.find({ session: session._id })
      .select('-sessionAnchorEmbedding')
      .populate('student', 'fullName name studentCode email phone faceImage isFaceKyc avatar')
      .sort({ seatRow: 1, seatCol: 1 });

    const isAdmin = isAdminUser(req.user);
    const canRevealBlindCode = isAdmin || ['APPROVED', 'PUBLISHED'].includes(session.gradingStatus);

    const sessionObj = session.toObject();
    if (sessionObj.room) {
      sessionObj.room = sanitizeRoomCredentials(sessionObj.room, isAdmin);
    }

    const students = studentsRaw.map((st) => {
      const obj = st.toObject();
      if (!canRevealBlindCode) {
        obj.blindCode = '[ẨN PHÁCH]';
      }
      return obj;
    });

    return res.json({
      success: true,
      data: {
        session: sessionObj,
        students,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Xếp chỗ sinh viên vào ca thi (Tự động, ghi đè danh sách cũ)
exports.assignStudentsToSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { studentIds } = req.body || {};

    if (!Array.isArray(studentIds)) {
      return res.status(400).json({ success: false, message: 'Danh sách sinh viên không hợp lệ!' });
    }

    const session = await ExamSession.findById(sessionId).populate('room');
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }

    const room = session.room;
    const isVirtualRoom = !room;
    const maxCols = isVirtualRoom ? 10 : Math.max(1, Number(room.cols) || 8);
    const maxRows = isVirtualRoom
      ? Math.max(10, Math.ceil(studentIds.length / maxCols))
      : Math.max(1, Number(room.rows) || 5);
    const disabledSet = getDisabledSeatSet(room);

    const availableSeats = [];
    for (let r = 1; r <= maxRows; r++) {
      for (let c = 1; c <= maxCols; c++) {
        if (!disabledSet.has(`${r}-${c}`)) {
          availableSeats.push({ row: r, col: c });
        }
      }
    }

    if (!isVirtualRoom && studentIds.length > availableSeats.length) {
      return res.status(400).json({
        success: false,
        message: `Phòng ${room?.code || 'Online'} còn ${availableSeats.length} ghế khả dụng (đã trừ ${disabledSet.size} ghế hỏng), danh sách chọn có ${studentIds.length} sinh viên!`,
      });
    }

    await ExamStudent.deleteMany({ session: sessionId });

    const assigned = [];
    for (let i = 0; i < studentIds.length; i++) {
      const sId = studentIds[i];
      const seat = availableSeats[i];
      const candidateCode = `${session.code}-${String(i + 1).padStart(3, '0')}`;
      const blindCode = generateCode('PHACH', 6);
      const seatPin = generatePin();

      const item = await ExamStudent.create({
        session: sessionId,
        student: sId,
        candidateCode,
        blindCode,
        seatRow: seat.row,
        seatCol: seat.col,
        seatPin,
        status: 'ASSIGNED',
        trustScore: 100,
      });

      assigned.push(item);
    }

    return res.json({
      success: true,
      message: `Đã xếp chỗ thành công cho ${assigned.length} sinh viên vào phòng ${room?.code || 'Online'}!`,
      count: assigned.length,
      data: assigned,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Cập nhật Số Báo Danh (SBD) hoặc chỗ ngồi của thí sinh trong ca thi
exports.updateExamStudent = async (req, res) => {
  try {
    const { sessionId, examStudentId } = req.params;
    const { candidateCode, seatRow, seatCol, status } = req.body || {};

    const [examStudent, session] = await Promise.all([
      ExamStudent.findOne({ _id: examStudentId, session: sessionId }),
      ExamSession.findById(sessionId).populate('room'),
    ]);

    if (!examStudent) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy thí sinh trong ca thi!' });
    }

    if (candidateCode && candidateCode.trim() !== examStudent.candidateCode) {
      const existed = await ExamStudent.findOne({
        session: sessionId,
        candidateCode: candidateCode.trim(),
        _id: { $ne: examStudentId },
      });
      if (existed) {
        return res.status(400).json({
          success: false,
          message: `Số báo danh "${candidateCode.trim()}" đã được sử dụng bởi thí sinh khác trong ca thi này!`,
        });
      }
      examStudent.candidateCode = candidateCode.trim();
    }

    const nextRow = seatRow !== undefined ? Number(seatRow) : examStudent.seatRow;
    const nextCol = seatCol !== undefined ? Number(seatCol) : examStudent.seatCol;

    if (seatRow !== undefined || seatCol !== undefined) {
      const room = session?.room || null;
      if (room) {
        const maxRows = Math.max(1, Number(room.rows) || 5);
        const maxCols = Math.max(1, Number(room.cols) || 8);
        if (nextRow < 1 || nextRow > maxRows || nextCol < 1 || nextCol > maxCols) {
          return res.status(400).json({
            success: false,
            message: `Vị trí bàn H${nextRow}-C${nextCol} vượt quá kích thước phòng ${room.code} (${maxRows} hàng × ${maxCols} cột)!`,
          });
        }
        const disabledSet = getDisabledSeatSet(room);
        if (disabledSet.has(`${nextRow}-${nextCol}`)) {
          return res.status(400).json({
            success: false,
            message: `Bàn H${nextRow}-C${nextCol} đang bị đánh dấu hỏng (không sử dụng), vui lòng chọn bàn khác!`,
          });
        }
      }

      const occupiedByOther = await ExamStudent.findOne({
        session: sessionId,
        seatRow: nextRow,
        seatCol: nextCol,
        _id: { $ne: examStudentId },
      }).populate('student', 'fullName studentCode');

      if (occupiedByOther) {
        return res.status(409).json({
          success: false,
          message: `Bàn H${nextRow}-C${nextCol} đã được xếp cho thí sinh ${occupiedByOther.student?.fullName || occupiedByOther.candidateCode}!`,
        });
      }

      examStudent.seatRow = nextRow;
      examStudent.seatCol = nextCol;
    }

    if (status) examStudent.status = status;

    await examStudent.save();

    const populated = await ExamStudent.findById(examStudent._id)
      .populate('student', 'fullName name studentCode email phone faceImage isFaceKyc avatar');

    return res.json({
      success: true,
      message: `Đã cập nhật Số Báo Danh (${examStudent.candidateCode}) & bàn H${examStudent.seatRow}-C${examStudent.seatCol} thành công!`,
      data: populated,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Giảng viên sinh Số Báo Danh (SBD) hàng loạt theo quy tắc tùy chọn
exports.bulkGenerateCandidateCodes = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const body = req.body || {};
    const { prefix, startNum = 1, sortBy = 'seat' } = body;
    const effectivePadding = Math.max(1, Math.min(8, Number(body.padding ?? body.padLength ?? 3) || 3));
    const effectiveStartNum = Number(startNum) || 1;
    const normalizedSort = String(sortBy || 'seat').trim().toLowerCase();

    const session = await ExamSession.findById(sessionId);
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }

    const defaultPrefix = prefix || `${session.code}-`;

    const examStudents = await ExamStudent.find({ session: sessionId })
      .populate('student', 'fullName name studentCode');

    if (normalizedSort === 'name') {
      examStudents.sort((a, b) => {
        const nameA = (a.student?.fullName || a.student?.name || '').toLowerCase();
        const nameB = (b.student?.fullName || b.student?.name || '').toLowerCase();
        return nameA.localeCompare(nameB, 'vi');
      });
    } else if (normalizedSort === 'studentcode' || normalizedSort === 'student_code') {
      examStudents.sort((a, b) => {
        const codeA = (a.student?.studentCode || '').toLowerCase();
        const codeB = (b.student?.studentCode || '').toLowerCase();
        return codeA.localeCompare(codeB);
      });
    } else {
      examStudents.sort((a, b) => {
        if (a.seatRow !== b.seatRow) return a.seatRow - b.seatRow;
        return a.seatCol - b.seatCol;
      });
    }

    const updatedList = [];
    for (let i = 0; i < examStudents.length; i++) {
      const st = examStudents[i];
      const seq = effectiveStartNum + i;
      const newSbd = `${defaultPrefix}${String(seq).padStart(effectivePadding, '0')}`;
      st.candidateCode = newSbd;
      await st.save();
      updatedList.push({
        _id: st._id,
        candidateCode: newSbd,
        studentName: st.student?.fullName || st.student?.name,
        seat: `R${st.seatRow}-C${st.seatCol}`,
      });
    }

    return res.json({
      success: true,
      message: `Đã sinh thành công ${updatedList.length} Số Báo Danh theo quy tắc tiền tố "${defaultPrefix}"!`,
      data: updatedList,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Thêm sinh viên đơn lẻ vào ca thi
exports.addStudentToSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { studentId, candidateCode, seatRow, seatCol } = req.body || {};
    if (!studentId) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn sinh viên cần thêm vào ca thi!' });
    }

    const session = await ExamSession.findById(sessionId).populate('room');
    if (!session) return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });

    const existed = await ExamStudent.findOne({ session: sessionId, student: studentId });
    if (existed) {
      return res.status(400).json({ success: false, message: 'Sinh viên này đã có trong danh sách ca thi!' });
    }

    const { startMs, endMs } = getSessionTimeWindowMs(session);
    const conflictMap = await findStudentScheduleConflicts([studentId], startMs, endMs, sessionId);
    if (conflictMap.has(String(studentId))) {
      return res.status(400).json({
        success: false,
        message: `Xung đột lịch thi! ${conflictMap.get(String(studentId))}. Quy chế khảo thí chỉ cho phép sinh viên thi 1 bài trong cùng một khoảng thời gian!`,
      });
    }

    const disabledSet = getDisabledSeatSet(session.room);
    const isVirtualRoom = !session.room;
    const existingCount = await ExamStudent.countDocuments({ session: sessionId });
    const maxCols = isVirtualRoom ? 10 : Math.max(1, Number(session.room.cols) || 8);
    const maxRows = isVirtualRoom
      ? Math.max(10, Math.ceil((existingCount + 1) / maxCols))
      : Math.max(1, Number(session.room.rows) || 5);

    let row = seatRow ? Number(seatRow) : 1;
    let col = seatCol ? Number(seatCol) : 1;
    if (seatRow && seatCol && disabledSet.has(`${row}-${col}`)) {
      return res.status(400).json({
        success: false,
        message: `Ghế H${row}-C${col} đang bị đánh dấu hỏng (disabledSeats), vui lòng chọn ghế khác!`,
      });
    }
    if (!seatRow || !seatCol) {
      const allAssigned = await ExamStudent.find({ session: sessionId });
      const occupied = new Set(allAssigned.map((s) => `${s.seatRow}-${s.seatCol}`));
      let found = false;
      for (let r = 1; r <= maxRows; r++) {
        for (let c = 1; c <= maxCols; c++) {
          if (!occupied.has(`${r}-${c}`) && !disabledSet.has(`${r}-${c}`)) {
            row = r; col = c; found = true; break;
          }
        }
        if (found) break;
      }
      if (!found) {
        return res.status(400).json({ success: false, message: 'Phòng thi đã hết ghế khả dụng!' });
      }
    }

    const sbd = candidateCode?.trim() || `${session.code}-${String(existingCount + 1).padStart(3, '0')}`;

    const newExamStudent = await ExamStudent.create({
      session: sessionId,
      student: studentId,
      candidateCode: sbd,
      blindCode: generateCode('PHACH', 6),
      seatRow: row,
      seatCol: col,
      seatPin: generatePin(),
      status: 'ASSIGNED',
      trustScore: 100,
    });

    const populated = await ExamStudent.findById(newExamStudent._id)
      .populate('student', 'fullName name studentCode email phone faceImage isFaceKyc avatar');

    return res.json({
      success: true,
      message: `Đã thêm thí sinh ${populated.student?.fullName || 'thí sinh'} (SBD: ${sbd}) vào ca thi!`,
      data: populated,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Thêm danh sách nhiều sinh viên (theo lớp hoặc từ file) vào ca thi mà không xóa các thí sinh hiện tại
exports.bulkAddStudentsToSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { studentIds, studentAssignments } = req.body || {};

    const entries = Array.isArray(studentAssignments) && studentAssignments.length > 0
      ? studentAssignments
      : (Array.isArray(studentIds) ? studentIds.map((id) => ({ studentId: id })) : []);

    if (entries.length === 0) {
      return res.status(400).json({ success: false, message: 'Danh sách sinh viên không hợp lệ!' });
    }

    const session = await ExamSession.findById(sessionId).populate('room');
    if (!session) return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });

    const result = await assignStudentEntriesToSession(session, session.room, entries);

    if (result.skippedAlreadyInSession.length === entries.length) {
      return res.status(400).json({
        success: false,
        message: 'Tất cả sinh viên được chọn đều đã có mặt trong ca thi này!',
      });
    }

    if (result.addedList.length === 0 && result.skippedConflicts.length > 0 && !result.capacityExceeded) {
      return res.status(400).json({
        success: false,
        message: `Không thể xếp lịch! Tất cả sinh viên được chọn đều bị trùng giờ thi với môn khác: ${result.skippedConflicts.join('; ')}`,
        skippedConflicts: result.skippedConflicts,
      });
    }

    if (result.capacityExceeded) {
      return res.status(400).json({
        success: false,
        message: `Phòng ${session.room?.code || 'Online'} chỉ còn ${result.availableSeatsCount} chỗ khả dụng (đã trừ ${result.disabledCount} ghế hỏng), không đủ cho ${result.requestedCount} sinh viên mới!`,
      });
    }

    let message = `Đã thêm thành công ${result.addedList.length} sinh viên vào ca thi!`;
    if (result.skippedConflicts.length > 0) {
      message += ` (Đã bỏ qua ${result.skippedConflicts.length} sinh viên bị trùng giờ thi)`;
    }

    return res.json({
      success: true,
      message,
      count: result.addedList.length,
      data: result.addedList,
      skippedConflicts: result.skippedConflicts,
      skippedAlreadyInSession: result.skippedAlreadyInSession,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Xóa sinh viên khỏi ca thi
exports.removeStudentFromSession = async (req, res) => {
  try {
    const { sessionId, examStudentId } = req.params;
    await ExamStudent.findOneAndDelete({ _id: examStudentId, session: sessionId });
    return res.json({ success: true, message: 'Đã xóa thí sinh khỏi danh sách ca thi!' });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
