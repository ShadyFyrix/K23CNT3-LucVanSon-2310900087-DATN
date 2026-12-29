const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const ExamPaper = require('../models/examPaper.model');
const { isWritableStaffOrAdminUser } = require('../middlewares/examAuth.middleware');

function isArenaHostAuthorized(socket) {
  if (!socket || !socket.isAuthenticated) return false;
  if (typeof socket.isWritableStaff === 'boolean') return socket.isWritableStaff;
  if (socket.user) return isWritableStaffOrAdminUser(socket.user);
  return Boolean(socket.isStaff);
}

// In-memory runtime state for active Quiz Arenas
// sessionId -> ArenaState
const activeArenas = new Map();

/**
 * Helper: Tính điểm tốc độ và chuỗi thắng
 */
function calculateScore(isCorrect, timeSpentMs, totalTimeSec, streak, rules) {
  if (!isCorrect) {
    return { points: 0, speedBonus: 0, newStreak: 0 };
  }

  const basePoints = 500;
  const maxSpeedBonus = 500;
  const timeLimitMs = Math.max(1000, (totalTimeSec || 30) * 1000);
  const clampedSpentMs = Math.min(timeLimitMs, Math.max(0, Number(timeSpentMs) || 0));
  const remainingMs = Math.min(timeLimitMs, Math.max(0, timeLimitMs - clampedSpentMs));
  const timeRatio = remainingMs / timeLimitMs;

  let speedBonus = 0;
  if (rules?.scoringType === 'SPEED_BONUS' || rules?.scoringType === 'STREAK_MULTIPLIER') {
    speedBonus = Math.round(maxSpeedBonus * timeRatio);
  }

  const newStreak = streak + 1;
  let multiplier = 1.0;
  if (rules?.scoringType === 'STREAK_MULTIPLIER' && newStreak >= 3) {
    multiplier = newStreak >= 8 ? 2.0 : newStreak >= 5 ? 1.5 : 1.2;
  }

  const rawScore = (basePoints + speedBonus) * multiplier;
  const points = Math.round(rawScore);

  return { points, speedBonus, newStreak, multiplier };
}

/**
 * Khởi tạo hoặc lấy trạng thái Arena từ DB / Cache
 */
async function getOrCreateArena(sessionId) {
  if (activeArenas.has(sessionId)) {
    return activeArenas.get(sessionId);
  }

  const session = await ExamSession.findById(sessionId)
    .populate('examPaper')
    .populate('subject');

  if (!session || !session.isGamifiedQuiz) return null;

  const questions = session.examPaper?.questions || [];
  const rules = session.gameRules || {
    scoringType: 'SPEED_BONUS',
    timerType: 'PER_QUESTION_TIMER',
    secondsPerQuestion: 30,
    enableHearts: true,
    maxHearts: 3,
    enablePowerUps: true,
    feedbackTiming: 'INSTANT_REVEAL',
    showLeaderboard: true
  };

  const arena = {
    sessionId,
    title: session.title,
    subjectName: session.subject?.name || 'Môn học',
    pin: session.quizPin || Math.floor(100000 + Math.random() * 900000).toString(),
    status: session.arenaStatus || 'LOBBY', // 'LOBBY', 'QUESTION_ACTIVE', 'QUESTION_REVEALED', 'FINISHED'
    currentQuestionIndex: session.currentQuestionIndex || 0,
    totalQuestions: questions.length,
    questions,
    rules,
    timeRemaining: rules.secondsPerQuestion || 30,
    questionStartedAt: null,
    isPaused: false,
    timerInterval: null,
    participants: new Map(), // studentId -> Participant
    distribution: { 0: 0, 1: 0, 2: 0, 3: 0 },
    validOptions: []
  };

  activeArenas.set(sessionId, arena);
  return arena;
}

/**
 * Đánh giá câu trả lời điền khuyết (FILL_IN_BLANK) không phân biệt hoa/thường & khoảng trắng thừa
 */
function getArenaBlankSlotCount(q) {
  const expectedList = Array.isArray(q?.blankAnswers)
    ? q.blankAnswers.map((a) => String(a ?? '').trim()).filter(Boolean)
    : [];
  if (expectedList.length === 0) return 0;

  const tpl = String(q?.blankTemplate || q?.content || '');
  const numberedMatches = tpl.match(/\[blank_\d+\]/gi);
  if (numberedMatches && numberedMatches.length > 0) {
    return new Set(numberedMatches.map((m) => m.toLowerCase())).size;
  }
  const underscoreMatches = tpl.match(/_{3,}/g);
  if (underscoreMatches && underscoreMatches.length > 0) {
    return underscoreMatches.length;
  }
  return expectedList.length;
}

function evaluateArenaFillInBlank(q, { textAnswer, blankValues, selectedOption } = {}) {
  const expectedList = Array.isArray(q?.blankAnswers)
    ? q.blankAnswers.map((a) => String(a ?? '').trim()).filter(Boolean)
    : [];
  if (expectedList.length === 0) return false;

  const slotCount = getArenaBlankSlotCount(q);

  const normalize = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const matchesSlot = (candidate, expectedPattern) => {
    const normCand = normalize(candidate);
    if (!normCand) return false;
    const accepted = String(expectedPattern || '')
      .split('|')
      .map((alt) => normalize(alt))
      .filter(Boolean);
    return accepted.includes(normCand);
  };

  // Khi câu hỏi chỉ có 1 chỗ trống nhưng danh sách blankAnswers chứa nhiều từ đồng nghĩa (VD: ['HTTPS', 'https'])
  if (slotCount === 1) {
    const singleInput =
      Array.isArray(blankValues) && blankValues.length > 0
        ? blankValues[0]
        : typeof textAnswer === 'string'
        ? textAnswer
        : typeof selectedOption === 'string'
        ? selectedOption
        : '';
    if (!String(singleInput || '').trim()) return false;
    return expectedList.some((exp) => matchesSlot(singleInput, exp));
  }

  if (Array.isArray(blankValues) && blankValues.length > 0) {
    if (blankValues.length < expectedList.length) return false;
    return expectedList.every((exp, i) => matchesSlot(blankValues[i], exp));
  }

  const rawText =
    typeof textAnswer === 'string'
      ? textAnswer
      : typeof selectedOption === 'string'
      ? selectedOption
      : '';
  if (!rawText.trim()) return false;

  if (expectedList.length === 1) {
    return matchesSlot(rawText, expectedList[0]);
  }
  const parts = rawText.split(/[,;\n]+/).map((p) => p.trim());
  if (parts.length < expectedList.length) return false;
  return expectedList.every((exp, i) => matchesSlot(parts[i], exp));
}

/**
 * Đăng ký các sự kiện Socket cho Quiz Arena
 */
function registerQuizArenaHandlers(io, socket) {
  // 1. Tham gia phòng đấu trường (hỗ trợ cả người dùng đăng nhập và Khách nhập đúng mã PIN 6 số)
  socket.on('arena:join', async ({ sessionId, role, studentId, guestId, studentName, candidateCode, pin } = {}) => {
    try {
      if (!sessionId) {
        socket.emit('arena:error', { message: 'Thiếu mã phòng đấu trường Quiz!' });
        return;
      }
      const arena = await getOrCreateArena(sessionId);
      if (!arena) {
        socket.emit('arena:error', { message: 'Không tìm thấy phòng đấu trường Quiz hợp lệ!' });
        return;
      }

      const wantsHost = role === 'host';
      if (wantsHost && !isArenaHostAuthorized(socket)) {
        socket.emit('arena:error', { message: 'Chỉ Giảng viên/Quản trị viên có quyền điều hành mới được phép làm Host!' });
        return;
      }

      const effectiveRole = wantsHost && isArenaHostAuthorized(socket) ? 'host' : 'student';
      const isPinGuest = !socket.isAuthenticated;

      if (effectiveRole === 'student') {
        const providedPin = String(pin || '').trim();
        if (isPinGuest) {
          if (!providedPin || providedPin !== String(arena.pin)) {
            socket.emit('arena:error', { message: 'Khách tham gia bắt buộc nhập đúng mã PIN phòng đấu 6 chữ số!' });
            return;
          }
        } else if (providedPin && providedPin !== String(arena.pin)) {
          socket.emit('arena:error', { message: 'Mã PIN phòng đấu không chính xác!' });
          return;
        }
      }

      // Gắn định danh đã xác thực (User._id nếu đăng nhập, hoặc guestId bền vững từ sessionStorage nếu khách PIN)
      const safeGuestId =
        typeof guestId === 'string' && /^guest_[a-zA-Z0-9_-]{6,64}$/.test(guestId.trim())
          ? guestId.trim()
          : `guest_${String(socket.id || Date.now())}`;
      const verifiedStudentId = effectiveRole === 'student'
        ? (socket.isAuthenticated
            ? String(socket.userId || socket.user?._id || '')
            : safeGuestId)
        : null;
      const cleanGuestName = String(studentName || '').trim().slice(0, 60);
      const verifiedName = socket.isAuthenticated
        ? (socket.user?.fullName || cleanGuestName || 'Thí sinh')
        : (cleanGuestName || `Khách #${String(socket.id || '').slice(-4).toUpperCase()}`);

      const room = `arena_${sessionId}`;
      socket.join(room);
      socket.arenaSessionId = sessionId;
      socket.arenaRole = effectiveRole;
      socket.arenaStudentId = verifiedStudentId;

      if (effectiveRole === 'student' && verifiedStudentId) {
        if (!arena.participants.has(verifiedStudentId)) {
          arena.participants.set(verifiedStudentId, {
            studentId: verifiedStudentId,
            userId: socket.isAuthenticated ? verifiedStudentId : null,
            isGuest: isPinGuest,
            email: socket.isAuthenticated ? (socket.user?.email || '') : '',
            socketId: socket.id,
            name: verifiedName,
            candidateCode: candidateCode || (isPinGuest ? 'GUEST' : 'SBD-001'),
            score: 0,
            streak: 0,
            maxStreak: 0,
            hearts: arena.rules.maxHearts || 3,
            isKnockedOut: false,
            rank: arena.participants.size + 1,
            answeredCurrent: false,
            usedPowerUps: []
          });
        } else {
          const p = arena.participants.get(verifiedStudentId);
          p.socketId = socket.id;
          if (!p.email && socket.user?.email) p.email = socket.user.email;
        }

        io.to(room).emit('arena:participant_joined', {
          total: arena.participants.size,
          participants: Array.from(arena.participants.values()).map(p => ({
            studentId: p.studentId,
            name: p.name,
            candidateCode: p.candidateCode,
            score: p.score,
            hearts: p.hearts,
            rank: p.rank
          }))
        });
      }

      socket.emit('arena:sync_state', {
        status: arena.status,
        ...(effectiveRole === 'host' ? { pin: arena.pin } : {}),
        title: arena.title,
        subjectName: arena.subjectName,
        currentQuestionIndex: arena.currentQuestionIndex,
        totalQuestions: arena.totalQuestions,
        rules: arena.rules,
        timeRemaining: arena.timeRemaining,
        isPaused: arena.isPaused,
        currentQuestion: arena.status === 'QUESTION_ACTIVE' || arena.status === 'QUESTION_REVEALED'
          ? sanitizeArenaQuestion(arena.questions[arena.currentQuestionIndex], arena.status === 'QUESTION_REVEALED')
          : null,
        myStats: verifiedStudentId && arena.participants.get(verifiedStudentId)
      });
    } catch (err) {
      console.error('Lỗi arena:join:', err);
    }
  });

  // 2. Host phát lệnh Bắt đầu trận đấu
  socket.on('arena:host_start', async ({ sessionId } = {}) => {
    try {
      if (!isArenaHostAuthorized(socket)) return;
      const arena = activeArenas.get(sessionId);
      if (!arena) return;

      arena.status = 'QUESTION_ACTIVE';
      arena.currentQuestionIndex = 0;
      startQuestionTimer(io, arena);

      const room = `arena_${sessionId}`;
      io.to(room).emit('arena:state_changed', {
        status: 'QUESTION_ACTIVE',
        currentQuestionIndex: 0,
        totalQuestions: arena.totalQuestions,
        currentQuestion: sanitizeArenaQuestion(arena.questions[0], false),
        timeRemaining: arena.timeRemaining
      });

      // Lưu trạng thái vào MongoDB
      await ExamSession.findByIdAndUpdate(sessionId, {
        arenaStatus: 'QUESTION_ACTIVE',
        currentQuestionIndex: 0
      });
    } catch (err) {
      console.error('Lỗi arena:host_start:', err);
    }
  });

  // 3. Thí sinh (đăng nhập hoặc khách PIN đã xác thực arena:join) nộp đáp án cho câu hỏi hiện tại
  socket.on('arena:submit_answer', async ({ sessionId, questionIndex, selectedOption, textAnswer, blankValues } = {}) => {
    try {
      if (!socket.arenaStudentId) return;
      const targetSessionId = socket.arenaSessionId || sessionId;
      const arena = activeArenas.get(targetSessionId);
      if (!arena || arena.status !== 'QUESTION_ACTIVE') return;
      if (questionIndex !== arena.currentQuestionIndex) return;

      const participant = arena.participants.get(socket.arenaStudentId);
      if (!participant || participant.answeredCurrent || participant.isKnockedOut) return;

      participant.answeredCurrent = true;

      const q = arena.questions[arena.currentQuestionIndex];
      let isCorrect = false;
      if (q && q.type === 'FILL_IN_BLANK') {
        isCorrect = evaluateArenaFillInBlank(q, { textAnswer, blankValues, selectedOption });
      } else {
        const correctAnswers = arena.validOptions.length > 0
          ? arena.validOptions
          : (Array.isArray(q.correctAnswers) && q.correctAnswers.length > 0
              ? q.correctAnswers
              : [q.correctAnswer]);
        isCorrect = correctAnswers.includes(selectedOption);
        if (arena.distribution[selectedOption] !== undefined) {
          arena.distribution[selectedOption]++;
        }
      }

      // Tính thời gian trả lời thuần túy phía máy chủ (chống gian lận timeSpentMs âm)
      const totalTimeSec = arena.rules.secondsPerQuestion || 30;
      const serverElapsedMs = arena.questionStartedAt
        ? Math.max(0, Date.now() - arena.questionStartedAt)
        : totalTimeSec * 1000;

      const { points, speedBonus, newStreak, multiplier } = calculateScore(
        isCorrect,
        serverElapsedMs,
        totalTimeSec,
        participant.streak,
        arena.rules
      );

      participant.score += points;
      participant.streak = newStreak;
      if (newStreak > participant.maxStreak) participant.maxStreak = newStreak;

      if (!isCorrect && arena.rules.enableHearts) {
        participant.hearts = Math.max(0, participant.hearts - 1);
        if (participant.hearts === 0) {
          participant.isKnockedOut = true;
        }
      }

      // Cập nhật thứ hạng
      updateRanks(arena);

      // Phản hồi kết quả riêng cho thí sinh
      socket.emit('arena:answer_feedback', {
        isCorrect,
        pointsEarned: points,
        speedBonus,
        multiplier,
        currentScore: participant.score,
        currentStreak: participant.streak,
        heartsRemaining: participant.hearts,
        isKnockedOut: participant.isKnockedOut,
        rank: participant.rank
      });

      const room = `arena_${targetSessionId}`;
      // Gửi cập nhật phân bố và tiến độ nộp bài cho Giảng viên
      io.to(room).emit('arena:distribution_update', {
        distribution: arena.distribution,
        totalAnswered: Array.from(arena.participants.values()).filter(p => p.answeredCurrent).length,
        totalParticipants: arena.participants.size
      });

      // Phát bảng xếp hạng Top 10 mới nhất
      io.to(room).emit('arena:leaderboard_update', getLeaderboardData(arena));
    } catch (err) {
      console.error('Lỗi arena:submit_answer:', err);
    }
  });

  // 3b. Host chủ động mở đáp án (chuyển QUESTION_ACTIVE -> QUESTION_REVEALED) trước khi qua câu tiếp
  socket.on('arena:host_reveal', ({ sessionId } = {}) => {
    if (!isArenaHostAuthorized(socket)) return;
    const arena = activeArenas.get(sessionId);
    if (!arena || arena.status !== 'QUESTION_ACTIVE') return;

    if (arena.timerInterval) clearInterval(arena.timerInterval);
    arena.status = 'QUESTION_REVEALED';
    arena.timeRemaining = 0;

    const q = arena.questions[arena.currentQuestionIndex];
    if (!q) return;

    io.to(`arena_${arena.sessionId}`).emit('arena:question_timeup', {
      correctAnswer: q.correctAnswer,
      blankAnswers: Array.isArray(q.blankAnswers) ? q.blankAnswers : [],
      explanation: q.explanation || '',
      distribution: arena.distribution,
      leaderboard: getLeaderboardData(arena)
    });
  });

  // 4. Host phát lệnh Chuyển sang câu tiếp theo
  socket.on('arena:host_next', async ({ sessionId }) => {
    try {
      if (!isArenaHostAuthorized(socket)) return;
      const arena = activeArenas.get(sessionId);
      if (!arena) return;

      if (arena.timerInterval) clearInterval(arena.timerInterval);

      arena.currentQuestionIndex++;
      if (arena.currentQuestionIndex >= arena.totalQuestions) {
        // Kết thúc trận đấu
        arena.status = 'FINISHED';
        updateRanks(arena);

        const room = `arena_${sessionId}`;
        io.to(room).emit('arena:game_finished', {
          leaderboard: getLeaderboardData(arena),
          podium: getPodiumData(arena),
          summary: {
            totalQuestions: arena.totalQuestions,
            totalParticipants: arena.participants.size
          }
        });

        await ExamSession.findByIdAndUpdate(sessionId, { arenaStatus: 'FINISHED' });
        return;
      }

      // Khởi tạo câu hỏi mới
      arena.status = 'QUESTION_ACTIVE';
      arena.distribution = { 0: 0, 1: 0, 2: 0, 3: 0 };
      arena.validOptions = [];
      arena.participants.forEach(p => { p.answeredCurrent = false; });
      startQuestionTimer(io, arena);

      const room = `arena_${sessionId}`;
      io.to(room).emit('arena:state_changed', {
        status: 'QUESTION_ACTIVE',
        currentQuestionIndex: arena.currentQuestionIndex,
        totalQuestions: arena.totalQuestions,
        currentQuestion: sanitizeArenaQuestion(arena.questions[arena.currentQuestionIndex], false),
        timeRemaining: arena.timeRemaining
      });

      await ExamSession.findByIdAndUpdate(sessionId, {
        currentQuestionIndex: arena.currentQuestionIndex,
        arenaStatus: 'QUESTION_ACTIVE'
      });
    } catch (err) {
      console.error('Lỗi arena:host_next:', err);
    }
  });

  // 5. Host Tạm dừng / Tiếp tục đếm ngược
  socket.on('arena:host_toggle_pause', ({ sessionId }) => {
    if (!isArenaHostAuthorized(socket)) return;
    const arena = activeArenas.get(sessionId);
    if (!arena) return;

    arena.isPaused = !arena.isPaused;
    io.to(`arena_${sessionId}`).emit('arena:pause_toggled', { isPaused: arena.isPaused });
  });

  // 6. Host Cộng bù giờ cho cả lớp (+5s tới +120s)
  socket.on('arena:host_add_time', ({ sessionId, extraSeconds }) => {
    if (!isArenaHostAuthorized(socket)) return;
    const arena = activeArenas.get(sessionId);
    if (!arena || arena.status !== 'QUESTION_ACTIVE') return;

    const rawAdd = Number(extraSeconds);
    const addSec = Number.isFinite(rawAdd) ? Math.max(5, Math.min(120, Math.round(rawAdd))) : 15;
    arena.timeRemaining += addSec;
    io.to(`arena_${sessionId}`).emit('arena:time_added', {
      added: addSec,
      timeRemaining: arena.timeRemaining
    });
  });

  // 7. Host Sửa đề nóng (Hot-fix Answer) — Công nhận thêm đáp án hợp lệ (luôn giữ đáp án đúng gốc của câu hỏi)
  socket.on('arena:host_hotfix_answer', async ({ sessionId, questionIndex, validOptions, extraOptionIndex } = {}) => {
    try {
      if (!isArenaHostAuthorized(socket)) return;
      const arena = activeArenas.get(sessionId);
      if (!arena) return;

      const qIdx = Number.isInteger(questionIndex) ? questionIndex : arena.currentQuestionIndex;
      const q = arena.questions[qIdx];
      const merged = new Set();

      // Luôn bảo toàn đáp án đúng gốc của câu hỏi (tránh client gửi [undefined, opt] khi QUESTION_ACTIVE)
      if (q) {
        if (Array.isArray(q.correctAnswers) && q.correctAnswers.length > 0) {
          q.correctAnswers.forEach((v) => {
            if (Number.isInteger(Number(v))) merged.add(Number(v));
          });
        } else if (q.correctAnswer !== undefined && q.correctAnswer !== null && Number.isInteger(Number(q.correctAnswer))) {
          merged.add(Number(q.correctAnswer));
        }
      }
      if (Array.isArray(arena.validOptions)) {
        arena.validOptions.forEach((v) => {
          if (Number.isInteger(Number(v))) merged.add(Number(v));
        });
      }
      if (Array.isArray(validOptions)) {
        validOptions.forEach((v) => {
          if (v !== undefined && v !== null && Number.isInteger(Number(v))) merged.add(Number(v));
        });
      }
      if (extraOptionIndex !== undefined && extraOptionIndex !== null && Number.isInteger(Number(extraOptionIndex))) {
        merged.add(Number(extraOptionIndex));
      }

      arena.validOptions = Array.from(merged).sort((a, b) => a - b);
      io.to(`arena_${sessionId}`).emit('arena:hotfix_applied', {
        questionIndex: qIdx,
        validOptions: arena.validOptions,
        message: 'Giảng viên đã công nhận thêm đáp án hợp lệ cho câu hỏi này!'
      });
    } catch (err) {
      console.error('Lỗi arena:host_hotfix_answer:', err);
    }
  });

  // 8. Host Trục xuất / Cảnh báo Thí sinh
  socket.on('arena:host_moderate_student', ({ sessionId, studentId, action, reason }) => {
    if (!isArenaHostAuthorized(socket)) return;
    const arena = activeArenas.get(sessionId);
    if (!arena) return;

    const p = arena.participants.get(studentId);
    if (!p) return;

    if (action === 'KICK') {
      arena.participants.delete(studentId);
      io.to(p.socketId).emit('arena:kicked', { reason: reason || 'Bị trục xuất bởi Giảng viên' });
      io.to(`arena_${sessionId}`).emit('arena:participant_left', { studentId });
    } else if (action === 'PENALTY_HEART') {
      p.hearts = Math.max(0, p.hearts - 1);
      if (p.hearts <= 0) {
        p.isKnockedOut = true;
      }
      io.to(p.socketId).emit('arena:warned', {
        message: p.isKnockedOut
          ? 'Bạn bị phạt trừ 1 Tim và đã hết tim (chuyển sang chế độ khán giả)!'
          : 'Bạn bị phạt trừ 1 Tim do vi phạm nội quy!',
        hearts: p.hearts,
        isKnockedOut: p.isKnockedOut
      });
    }
  });

  // 9. Thí sinh (đăng nhập hoặc khách PIN đã xác thực arena:join) sử dụng Quyền trợ giúp (Power-up)
  socket.on('arena:use_powerup', ({ sessionId, powerUpType } = {}) => {
    if (!socket.arenaStudentId) return;
    const arena = activeArenas.get(socket.arenaSessionId || sessionId);
    if (!arena || !arena.rules.enablePowerUps || arena.status !== 'QUESTION_ACTIVE') return;

    const p = arena.participants.get(socket.arenaStudentId);
    if (!p || p.isKnockedOut || p.answeredCurrent || p.usedPowerUps.includes(powerUpType)) return;

    const q = arena.questions[arena.currentQuestionIndex];
    if (!q) return;

    if (powerUpType === '50_50') {
      if (q.type === 'FILL_IN_BLANK') return;
      const optCount = Array.isArray(q.options) && q.options.length > 0 ? q.options.length : 4;
      const correctSet = new Set(
        arena.validOptions.length > 0
          ? arena.validOptions.map(Number)
          : (Array.isArray(q.correctAnswers) && q.correctAnswers.length > 0
              ? q.correctAnswers.map(Number)
              : [Number(q.correctAnswer)])
      );
      const wrongOptions = Array.from({ length: optCount }, (_, idx) => idx).filter((idx) => !correctSet.has(idx));
      const eliminated = wrongOptions.sort(() => 0.5 - Math.random()).slice(0, Math.min(2, wrongOptions.length));
      p.usedPowerUps.push(powerUpType);
      socket.emit('arena:powerup_50_50_result', { eliminated });
    } else if (powerUpType === 'TIME_FREEZE') {
      p.usedPowerUps.push(powerUpType);
      socket.emit('arena:powerup_freeze_result', { extraSeconds: 10 });
    }
  });
}

/**
 * Quản lý đồng hồ đếm ngược từng câu
 */
function startQuestionTimer(io, arena) {
  if (arena.timerInterval) clearInterval(arena.timerInterval);

  arena.timeRemaining = arena.rules.secondsPerQuestion || 30;
  arena.questionStartedAt = Date.now();
  arena.isPaused = false;

  arena.timerInterval = setInterval(() => {
    if (arena.isPaused) return;

    arena.timeRemaining--;

    // Broadcast tick mỗi 2s hoặc khi 5s cuối
    if (arena.timeRemaining <= 5 || arena.timeRemaining % 5 === 0) {
      io.to(`arena_${arena.sessionId}`).emit('arena:timer_tick', {
        timeRemaining: arena.timeRemaining
      });
    }

    if (arena.timeRemaining <= 0) {
      clearInterval(arena.timerInterval);
      arena.status = 'QUESTION_REVEALED';

      const q = arena.questions[arena.currentQuestionIndex];
      io.to(`arena_${arena.sessionId}`).emit('arena:question_timeup', {
        correctAnswer: q.correctAnswer,
        blankAnswers: Array.isArray(q.blankAnswers) ? q.blankAnswers : [],
        explanation: q.explanation || '',
        distribution: arena.distribution,
        leaderboard: getLeaderboardData(arena)
      });
    }
  }, 1000);
}

/**
 * Tẩy dữ liệu nhạy cảm khỏi câu hỏi trước khi gửi xuống Client
 */
function sanitizeArenaQuestion(q, revealAnswer = false) {
  if (!q) return null;
  const base = {
    stt: q.stt,
    type: q.type,
    content: q.content,
    options: q.options || [],
    blankTemplate: q.blankTemplate || '',
    blankCount: getArenaBlankSlotCount(q),
    score: q.score || 0.5,
    imageUrl: q.imageUrl || null
  };

  if (revealAnswer) {
    base.correctAnswer = q.correctAnswer;
    base.blankAnswers = Array.isArray(q.blankAnswers) ? q.blankAnswers : [];
    base.explanation = q.explanation;
  }
  return base;
}

/**
 * Cập nhật thứ hạng người chơi
 */
function updateRanks(arena) {
  const sorted = Array.from(arena.participants.values())
    .sort((a, b) => b.score - a.score || b.streak - a.streak);

  sorted.forEach((p, idx) => {
    p.rank = idx + 1;
  });
}

/**
 * Lấy Top 10 Bảng xếp hạng
 */
function getLeaderboardData(arena) {
  const sorted = Array.from(arena.participants.values())
    .sort((a, b) => b.score - a.score || b.streak - a.streak)
    .slice(0, 10);

  return sorted.map(p => ({
    studentId: p.studentId,
    name: p.name,
    candidateCode: p.candidateCode,
    score: p.score,
    streak: p.streak,
    hearts: p.hearts,
    rank: p.rank,
    isKnockedOut: p.isKnockedOut
  }));
}

/**
 * Lấy Podium Top 1, Top 2, Top 3
 */
function getPodiumData(arena) {
  const sorted = Array.from(arena.participants.values())
    .sort((a, b) => b.score - a.score || b.streak - a.streak);

  return {
    top1: sorted[0] || null,
    top2: sorted[1] || null,
    top3: sorted[2] || null
  };
}

module.exports = {
  registerQuizArenaHandlers,
  getOrCreateArena,
  activeArenas,
  evaluateArenaFillInBlank,
  sanitizeArenaQuestion
};
