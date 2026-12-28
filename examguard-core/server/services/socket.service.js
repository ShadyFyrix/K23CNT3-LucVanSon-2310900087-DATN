const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/user.model');
const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const TokenBlacklist = require('../models/tokenBlacklist.model');
const {
  isStaffOrAdminUser,
  isWritableStaffOrAdminUser,
  isExamOfficeUser,
  isUserAssignedToSession,
  verifyCandidateOwnership,
} = require('../middlewares/examAuth.middleware');

async function canStaffAccessSession(user, sessionId) {
  if (!user || !isStaffOrAdminUser(user)) return false;
  if (isExamOfficeUser(user)) return true;
  if (!sessionId || !mongoose.Types.ObjectId.isValid(String(sessionId))) return false;
  try {
    const sess = await ExamSession.findById(sessionId)
      .select('proctor1 proctor2 inspector')
      .lean();
    if (!sess) return false;
    return await isUserAssignedToSession(user, sess);
  } catch (_) {
    return false;
  }
}

let io = null;
// Theo dõi các bàn thi đang được Giám thị mở soi camera trực tiếp: key = `${sessionId}:${examStudentId}`
const activeSeatWatchers = new Map();

function revokeProctorPrivilegesFromSocket(socket, reason = 'ROLE_DOWNGRADED') {
  if (!socket) return;
  socket.isStaff = false;
  socket.isWritableStaff = false;
  if (socket.userRole && socket.userRole !== 'student') {
    socket.userRole = 'student';
  }
  if (socket.rooms && typeof socket.leave === 'function') {
    for (const room of Array.from(socket.rooms)) {
      if (String(room).startsWith('proctors_')) {
        socket.leave(room);
      }
    }
  }
  for (const [key, watchers] of activeSeatWatchers.entries()) {
    if (watchers.delete(socket.id) && watchers.size === 0) {
      activeSeatWatchers.delete(key);
      const [sId, exId] = key.split(':');
      if (io && sId && exId) {
        io.to(`student_${exId}`).emit('student:live_feed_request', {
          enabled: false,
          examStudentId: exId,
        });
      }
    }
  }
  if (typeof socket.emit === 'function') {
    socket.emit('auth:role_changed', {
      reason,
      isStaff: false,
      timestamp: new Date(),
    });
  }
}

async function refreshSocketAuthState(socket) {
  if (!socket || !socket.isAuthenticated || !socket.userId) {
    return { ok: false, isStaff: false, user: null };
  }
  try {
    const canQueryUser =
      typeof User.findById === 'function' &&
      (mongoose.connection.readyState === 1 || User.findById !== mongoose.Model.findById);
    if (!canQueryUser) {
      const currentIsStaff = isStaffOrAdminUser(socket.user);
      const currentIsWritable = isWritableStaffOrAdminUser(socket.user);
      socket.isStaff = currentIsStaff;
      socket.isWritableStaff = currentIsWritable;
      return { ok: Boolean(socket.user), isStaff: currentIsStaff, isWritableStaff: currentIsWritable, user: socket.user };
    }

    let query = User.findById(socket.userId);
    if (query && typeof query.populate === 'function') {
      query = query.populate('role');
      if (query && typeof query.populate === 'function') {
        query = query.populate('roles');
      }
    }
    const freshUser = await query;
    if (!freshUser || freshUser.status !== 'active') {
      revokeProctorPrivilegesFromSocket(socket, 'ACCOUNT_INACTIVE');
      if (typeof socket.emit === 'function') {
        socket.emit('auth:force_logout', { reason: 'ACCOUNT_INACTIVE' });
      }
      if (typeof socket.disconnect === 'function') {
        socket.disconnect(true);
      }
      return { ok: false, isStaff: false, isWritableStaff: false, user: null };
    }

    const freshIsStaff = isStaffOrAdminUser(freshUser);
    const freshIsWritable = isWritableStaffOrAdminUser(freshUser);
    socket.user = freshUser;
    if (!freshIsStaff && socket.isStaff) {
      revokeProctorPrivilegesFromSocket(socket, 'ROLE_DOWNGRADED');
    }
    socket.isStaff = freshIsStaff;
    socket.isWritableStaff = freshIsWritable;
    return { ok: true, isStaff: freshIsStaff, isWritableStaff: freshIsWritable, user: freshUser };
  } catch (_) {
    return { ok: false, isStaff: false, isWritableStaff: false, user: null };
  }
}

function parseSocketCookie(cookieHeader = '', name = 'accessToken') {
  const parts = String(cookieHeader || '').split(';');
  for (const part of parts) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

/**
 * Socket.IO Manager for ExamGuard AI Realtime Proctoring
 */
function initSocket(server, corsOptions) {
  io = new Server(server, {
    cors: corsOptions || {
      origin: false,
      methods: ['GET', 'POST'],
      credentials: true
    },
    transports: ['websocket', 'polling'],
    maxHttpBufferSize: 5e6 // 5MB for frame transmissions if needed
  });

  // JWT Handshake Authentication (gắn userId & quyền Giám thị/Admin từ token thật;
  // hỗ trợ Quiz Arena guest không token nhưng vẫn khóa proctors_* và proctor events)
  io.use(async (socket, next) => {
    socket.isAuthenticated = false;
    socket.isStaff = false;
    socket.user = null;
    socket.userId = null;

    try {
      const cookieStr = socket.handshake.headers?.cookie || '';
      const authToken =
        socket.handshake.auth?.token ||
        (socket.handshake.headers?.authorization && socket.handshake.headers.authorization.split(' ')[1]);
      const refreshCookieToken = parseSocketCookie(cookieStr, 'refreshToken');

      const jwtConfig = require('../configs/jwt');
      let decoded = null;
      let tokenUsed = null;
      if (authToken) {
        try {
          decoded = jwt.verify(authToken, jwtConfig.secret, { algorithms: ['HS256'] });
          tokenUsed = authToken;
        } catch (accessErr) {
          if (refreshCookieToken) {
            decoded = jwt.verify(refreshCookieToken, jwtConfig.refreshSecret, { algorithms: ['HS256'] });
            tokenUsed = refreshCookieToken;
          } else {
            throw accessErr;
          }
        }
      } else if (refreshCookieToken) {
        decoded = jwt.verify(refreshCookieToken, jwtConfig.refreshSecret, { algorithms: ['HS256'] });
        tokenUsed = refreshCookieToken;
      } else {
        // Cho phép khách Quiz Arena (PIN guest) kết nối; các event giám thị sẽ kiểm tra socket.isAuthenticated
        return next();
      }

      const userId = decoded?.id || decoded?.userId || decoded?._id;
      if (tokenUsed) {
        const tokenIssuedAt = decoded?.iatMs
          ? new Date(decoded.iatMs)
          : (decoded?.iat ? new Date(decoded.iat * 1000) : new Date(0));
        const orConds = [{ token: tokenUsed }];
        if (userId) {
          orConds.push({ userId, invalidatedBefore: { $gt: tokenIssuedAt } });
        }
        const blacklisted = await TokenBlacklist.findOne({ $or: orConds }).lean();
        if (blacklisted) {
          return next(new Error('Unauthorized: Token revoked'));
        }
      }

      const user = userId
        ? await User.findById(userId).populate('role').populate('roles')
        : null;

      if (!user || user.status !== 'active') {
        return next(new Error('Unauthorized: Invalid or inactive socket user'));
      }

      socket.isAuthenticated = true;
      socket.user = user;
      socket.userId = String(user._id);
      socket.isStaff = isStaffOrAdminUser(user);
      socket.isWritableStaff = isWritableStaffOrAdminUser(user);
      return next();
    } catch (err) {
      return next(new Error('Unauthorized: Invalid socket token'));
    }
  });

  const { registerQuizArenaHandlers } = require('./quizArenaSocket.service');
  // Theo dõi thí sinh đang trực tuyến theo ca thi: sessionId -> Map<examStudentId, Set<socketId>>
  const onlineStudentsBySession = new Map();

  const markStudentOnline = (sessionId, examStudentId, socketId) => {
    if (!sessionId || !examStudentId) return;
    const sKey = String(sessionId);
    const eKey = String(examStudentId);
    if (!onlineStudentsBySession.has(sKey)) onlineStudentsBySession.set(sKey, new Map());
    const seatMap = onlineStudentsBySession.get(sKey);
    if (!seatMap.has(eKey)) seatMap.set(eKey, new Set());
    seatMap.get(eKey).add(socketId);
  };

  const markStudentOffline = (sessionId, examStudentId, socketId) => {
    if (!sessionId || !examStudentId) return true;
    const sKey = String(sessionId);
    const eKey = String(examStudentId);
    const seatMap = onlineStudentsBySession.get(sKey);
    if (!seatMap || !seatMap.has(eKey)) return true;
    const sockets = seatMap.get(eKey);
    sockets.delete(socketId);
    if (sockets.size === 0) {
      seatMap.delete(eKey);
      if (seatMap.size === 0) onlineStudentsBySession.delete(sKey);
      return true;
    }
    return false;
  };

  io.on('connection', (socket) => {
    // 0. Tích hợp Đấu trường Quiz Gamification Realtime
    registerQuizArenaHandlers(io, socket);

    // 1. Thí sinh hoặc Giám thị tham gia vào phòng thi (phân tách room Giám thị & phòng chung)
    socket.on('join_session', async ({ sessionId, role, studentId, examStudentId, candidateCode } = {}) => {
      if (!sessionId || !socket.isAuthenticated) return;
      const auth = await refreshSocketAuthState(socket);
      if (!auth.ok) return;
      const effectiveRole = auth.isStaff && role !== 'student' ? (role || 'proctor') : 'student';

      let verifiedExamStudentId = null;
      let verifiedStudentId = null;
      let verifiedCandidateCode = candidateCode || null;

      if (effectiveRole === 'student') {
        if (!examStudentId || !mongoose.Types.ObjectId.isValid(String(examStudentId))) {
          return;
        }
        try {
          const examStudent = await ExamStudent.findById(examStudentId).populate('student');
          if (!examStudent || String(examStudent.session) !== String(sessionId)) {
            return;
          }
          if (!verifyCandidateOwnership(socket.user, examStudent, { allowStaff: false })) {
            return;
          }
          verifiedExamStudentId = String(examStudent._id);
          verifiedStudentId = String(examStudent.student?._id || examStudent.student || '');
          verifiedCandidateCode = examStudent.candidateCode || null;
        } catch (_) {
          return;
        }
      } else {
        const staffAllowed = await canStaffAccessSession(socket.user, sessionId);
        if (!staffAllowed) {
          socket.emit('proctor:error', {
            code: 'PROCTOR_NOT_ASSIGNED',
            message: 'Truy cập bị từ chối: Bạn không được phân công coi thi cho ca thi này!',
          });
          return;
        }
        verifiedExamStudentId = examStudentId ? String(examStudentId) : null;
        verifiedStudentId = studentId ? String(studentId) : null;
      }

      const room = `session_${sessionId}`;
      socket.join(room);
      socket.sessionId = String(sessionId);
      socket.userRole = effectiveRole;
      socket.studentId = verifiedStudentId;
      socket.examStudentId = verifiedExamStudentId;
      socket.candidateCode = verifiedCandidateCode;

      if (effectiveRole !== 'student' && socket.isStaff) {
        socket.join(`proctors_${sessionId}`);
        // Gửi ngay danh sách thí sinh đang online trong ca này cho giám thị vừa vào
        const seatMap = onlineStudentsBySession.get(String(sessionId));
        if (seatMap && seatMap.size > 0) {
          socket.emit('proctor:online_snapshot', {
            sessionId: String(sessionId),
            onlineExamStudentIds: Array.from(seatMap.keys())
          });
        }
      } else if (socket.examStudentId) {
        socket.join(`student_${socket.examStudentId}`);
        if (socket.studentId) {
          socket.join(`student_uid_${socket.studentId}`);
        }
      }

      console.log(`🔌 [Socket.IO] ${effectiveRole} ${socket.candidateCode || socket.userId || socket.id} joined ${room}`);

      // Thông báo cho Giám thị trong phòng biết có thí sinh vừa online
      if (effectiveRole === 'student') {
        if (socket.examStudentId) {
          markStudentOnline(sessionId, socket.examStudentId, socket.id);
        }
        io.to(`proctors_${sessionId}`).emit('student:online', {
          studentId: socket.studentId,
          examStudentId: socket.examStudentId,
          candidateCode: socket.candidateCode,
          socketId: socket.id,
          timestamp: new Date()
        });

        // Nếu có Giám thị đang mở modal soi bàn này sẵn, tự động kích hoạt stream ngay
        const watchKey = socket.examStudentId ? `${sessionId}:${socket.examStudentId}` : null;
        if (watchKey && activeSeatWatchers.has(watchKey) && activeSeatWatchers.get(watchKey).size > 0) {
          socket.emit('student:live_feed_request', {
            enabled: true,
            studentId: socket.studentId,
            examStudentId: socket.examStudentId
          });
        }
      }
    });

    // 2. Thí sinh gửi heartbeat / ping giữ kết nối (bỏ qua ID & trustScore do client tự gửi)
    socket.on('student:heartbeat', ({ currentQuestion } = {}) => {
      if (!socket.isAuthenticated || !socket.sessionId || !socket.examStudentId) return;
      io.to(`proctors_${socket.sessionId}`).emit('proctor:student_heartbeat', {
        studentId: socket.studentId,
        examStudentId: socket.examStudentId,
        candidateCode: socket.candidateCode,
        currentQuestion,
        lastActive: new Date()
      });
    });

    // 3. Giám thị gửi cảnh báo trực tiếp đến thí sinh (Chỉ Staff/Admin có quyền ghi, chặn Thanh tra chỉ-đọc)
    socket.on('proctor:send_warning', async ({ sessionId, studentId, examStudentId, message, penalty } = {}) => {
      if (!sessionId || !socket.isAuthenticated) return;
      const auth = await refreshSocketAuthState(socket);
      if (!auth.ok || !auth.isWritableStaff) {
        socket.emit('proctor:error', {
          code: auth.isStaff ? 'INSPECTOR_READ_ONLY' : 'FORBIDDEN_ROLE',
          message: auth.isStaff
            ? 'Vai trò Thanh tra Khảo thí chỉ có quyền giám sát đọc, không được phép gửi cảnh báo!'
            : 'Truy cập bị từ chối: Quyền giám thị của bạn đã thay đổi hoặc không hợp lệ!',
        });
        return;
      }
      if (!(await canStaffAccessSession(auth.user, sessionId))) {
        socket.emit('proctor:error', {
          code: 'PROCTOR_NOT_ASSIGNED',
          message: 'Truy cập bị từ chối: Bạn không được phân công coi thi cho ca thi này!',
        });
        return;
      }
      const targetRoom = examStudentId
        ? `student_${String(examStudentId)}`
        : (studentId ? `student_uid_${String(studentId)}` : null);
      if (!targetRoom) return;
      io.to(targetRoom).emit(`student:warning:${studentId}`, {
        message: message || 'Yêu cầu tập trung làm bài, nhìn thẳng vào màn hình!',
        penalty: penalty || 5,
        timestamp: new Date()
      });
    });

    // 3b. Giám thị bật/tắt luồng webcam trực tiếp theo yêu cầu (Chỉ Staff/Admin có quyền ghi, chặn Thanh tra chỉ-đọc)
    socket.on('proctor:watch_student', async ({ sessionId, studentId, examStudentId } = {}) => {
      if (!sessionId || !socket.isAuthenticated) return;
      const auth = await refreshSocketAuthState(socket);
      if (!auth.ok || !auth.isWritableStaff) {
        socket.emit('proctor:error', {
          code: auth.isStaff ? 'INSPECTOR_READ_ONLY' : 'FORBIDDEN_ROLE',
          message: auth.isStaff
            ? 'Vai trò Thanh tra Khảo thí chỉ có quyền giám sát đọc, không được phép kích hoạt luồng soi trực tiếp!'
            : 'Truy cập bị từ chối: Quyền giám thị của bạn đã thay đổi hoặc không hợp lệ!',
        });
        return;
      }
      if (!(await canStaffAccessSession(auth.user, sessionId))) {
        socket.emit('proctor:error', {
          code: 'PROCTOR_NOT_ASSIGNED',
          message: 'Truy cập bị từ chối: Bạn không được phân công coi thi cho ca thi này!',
        });
        return;
      }
      socket.join(`session_${sessionId}`);
      socket.join(`proctors_${sessionId}`);
      if (examStudentId) {
        const key = `${sessionId}:${String(examStudentId)}`;
        if (!activeSeatWatchers.has(key)) activeSeatWatchers.set(key, new Set());
        activeSeatWatchers.get(key).add(socket.id);
      }
      const targetRoom = examStudentId
        ? `student_${String(examStudentId)}`
        : (studentId ? `student_uid_${String(studentId)}` : `session_${sessionId}`);
      io.to(targetRoom).emit('student:live_feed_request', {
        enabled: true,
        studentId: studentId ? String(studentId) : undefined,
        examStudentId: examStudentId ? String(examStudentId) : undefined
      });
    });

    socket.on('proctor:unwatch_student', async ({ sessionId, studentId, examStudentId } = {}) => {
      if (!sessionId || !socket.isAuthenticated) return;
      const auth = await refreshSocketAuthState(socket);
      if (!auth.ok) return;
      let stillWatched = false;
      if (examStudentId) {
        const key = `${sessionId}:${String(examStudentId)}`;
        const watchers = activeSeatWatchers.get(key);
        if (watchers) {
          watchers.delete(socket.id);
          if (watchers.size === 0) {
            activeSeatWatchers.delete(key);
          } else {
            stillWatched = true;
          }
        }
      }
      if (!stillWatched) {
        const targetRoom = examStudentId
          ? `student_${String(examStudentId)}`
          : (studentId ? `student_uid_${String(studentId)}` : `session_${sessionId}`);
        io.to(targetRoom).emit('student:live_feed_request', {
          enabled: false,
          studentId: studentId ? String(studentId) : undefined,
          examStudentId: examStudentId ? String(examStudentId) : undefined
        });
      }
    });

    // Khung hình webcam thí sinh CHỈ gửi tới room riêng của Giám thị (ID lấy từ phiên xác thực)
    socket.on('student:live_frame', ({ frameBase64, pose, timestamp } = {}) => {
      if (!frameBase64 || !socket.isAuthenticated || !socket.sessionId || !socket.examStudentId) return;
      io.volatile.to(`proctors_${socket.sessionId}`).emit('proctor:student_live_frame', {
        examStudentId: socket.examStudentId,
        studentId: socket.studentId,
        frameBase64,
        pose: pose || null,
        timestamp: timestamp || Date.now()
      });
    });

    // 4. Ngắt kết nối
    socket.on('disconnect', () => {
      // Dọn dẹp danh sách proctor đang soi bàn thi nếu giám thị ngắt kết nối
      if (socket.isStaff) {
        for (const [key, watchers] of activeSeatWatchers.entries()) {
          if (watchers.delete(socket.id) && watchers.size === 0) {
            activeSeatWatchers.delete(key);
            const [sId, exId] = key.split(':');
            if (sId && exId) {
              io.to(`student_${exId}`).emit('student:live_feed_request', {
                enabled: false,
                examStudentId: exId
              });
            }
          }
        }
      }
      if (socket.sessionId && socket.userRole === 'student' && (socket.studentId || socket.examStudentId)) {
        const becameOffline = socket.examStudentId
          ? markStudentOffline(socket.sessionId, socket.examStudentId, socket.id)
          : true;
        if (becameOffline) {
          io.to(`proctors_${socket.sessionId}`).emit('student:offline', {
            studentId: socket.studentId,
            examStudentId: socket.examStudentId,
            timestamp: new Date()
          });
        }
      }
    });
  });

  console.log('✅ [Socket.IO] Realtime Proctoring Server initialized');
  return io;
}

function getIO() {
  return io;
}

/**
 * Phát tín hiệu vi phạm ngay lập tức đến toàn bộ Giám thị trong phòng thi
 */
function emitViolation(sessionId, violationData) {
  if (!io || !sessionId) return;
  io.to(`proctors_${sessionId}`).emit('proctor:violation', violationData);
}

/**
 * Phát tín hiệu cập nhật điểm uy tín hoặc trạng thái thí sinh
 */
function emitStudentUpdate(sessionId, studentData) {
  if (!io || !sessionId) return;
  io.to(`session_${sessionId}`).emit('proctor:student_update', studentData);
}

/**
 * Phát cảnh báo đích danh tới thí sinh qua Socket.IO (riêng room thí sinh)
 */
function emitDirectWarning(sessionId, studentId, warningData, examStudentId = null) {
  if (!io || !sessionId) return;
  if (examStudentId) {
    io.to(`student_${String(examStudentId)}`).emit(`student:warning:${studentId}`, warningData);
  }
  if (studentId) {
    io.to(`student_uid_${String(studentId)}`).emit(`student:warning:${studentId}`, warningData);
  }
}

/**
 * Phát thông báo toàn phòng thi hoặc riêng cho Giám thị
 */
function emitRoomBroadcast(sessionId, event, data) {
  if (!io || !sessionId) return;
  if (['proctor:cctv_alert', 'proctor:posture_alert', 'proctor:checkin_locked', 'proctor:twin_alert'].includes(event)) {
    io.to(`proctors_${sessionId}`).emit(event, data);
    return;
  }
  io.to(`session_${sessionId}`).emit(event, data);
}

/**
 * Thu hồi phiên thi trên tab/thiết bị cũ của thí sinh ngay lập tức qua Socket.IO
 */
function emitSessionRevoked(examStudentId, payload = {}) {
  if (!io || !examStudentId) return;
  io.to(`student_${String(examStudentId)}`).emit('student:session_revoked', {
    examStudentId: String(examStudentId),
    timestamp: new Date(),
    ...payload,
  });
}

/**
 * Đồng bộ ngay quyền/trạng thái của mọi kết nối Socket.IO đang mở của một user sau khi đổi vai trò/khóa tài khoản
 */
async function syncUserSockets(userId) {
  if (!io || !userId) return;
  const targetId = String(userId);
  const matching = [];
  for (const s of io.sockets.sockets.values()) {
    if (String(s.userId || '') === targetId) {
      matching.push(s);
    }
  }
  await Promise.all(matching.map((s) => refreshSocketAuthState(s)));
}

/**
 * Ngắt kết nối toàn bộ Socket.IO đang mở của một user khi bị buộc đăng xuất / đổi mật khẩu / xóa tài khoản
 */
function disconnectUserSockets(userId, reason = 'SESSION_REVOKED') {
  if (!io || !userId) return;
  const targetId = String(userId);
  for (const s of io.sockets.sockets.values()) {
    if (String(s.userId || '') === targetId) {
      revokeProctorPrivilegesFromSocket(s, reason);
      try {
        s.emit('auth:force_logout', { reason, timestamp: new Date() });
      } catch (_) {}
      try {
        s.disconnect(true);
      } catch (_) {}
    }
  }
}

module.exports = {
  initSocket,
  getIO,
  emitViolation,
  emitStudentUpdate,
  emitDirectWarning,
  emitRoomBroadcast,
  emitSessionRevoked,
  syncUserSockets,
  disconnectUserSockets,
  refreshSocketAuthState
};
