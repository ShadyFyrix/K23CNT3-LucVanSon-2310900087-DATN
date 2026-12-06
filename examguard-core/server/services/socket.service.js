const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const User = require('../models/user.model');
const { isStaffOrAdminUser } = require('../middlewares/examAuth.middleware');

let io = null;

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
function initSocket(server) {
  io = new Server(server, {
    cors: {
      origin: true,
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
        (socket.handshake.headers?.authorization && socket.handshake.headers.authorization.split(' ')[1]) ||
        parseSocketCookie(cookieStr, 'accessToken');
      const refreshCookieToken = parseSocketCookie(cookieStr, 'refreshToken');

      const jwtConfig = require('../configs/jwt');
      let decoded = null;
      if (authToken) {
        decoded = jwt.verify(authToken, jwtConfig.secret);
      } else if (refreshCookieToken) {
        decoded = jwt.verify(refreshCookieToken, process.env.JWT_REFRESH_SECRET || jwtConfig.secret);
      } else {
        // Cho phép khách Quiz Arena (PIN guest) kết nối; các event giám thị sẽ kiểm tra socket.isAuthenticated
        return next();
      }

      const userId = decoded?.id || decoded?.userId || decoded?._id;
      const user = userId
        ? await User.findById(userId).populate('role').populate('roles')
        : null;

      if (!user || user.status === 'inactive') {
        return next(new Error('Unauthorized: Invalid or inactive socket user'));
      }

      socket.isAuthenticated = true;
      socket.user = user;
      socket.userId = String(user._id);
      socket.isStaff = isStaffOrAdminUser(user);
      return next();
    } catch (err) {
      return next(new Error('Unauthorized: Invalid socket token'));
    }
  });

  const { registerQuizArenaHandlers } = require('./quizArenaSocket.service');

  io.on('connection', (socket) => {
    // 0. Tích hợp Đấu trường Quiz Gamification Realtime
    registerQuizArenaHandlers(io, socket);

    // 1. Thí sinh hoặc Giám thị tham gia vào phòng thi (phân tách room Giám thị & phòng chung)
    socket.on('join_session', ({ sessionId, role, studentId, examStudentId, candidateCode }) => {
      if (!sessionId || !socket.isAuthenticated) return;
      const room = `session_${sessionId}`;
      socket.join(room);
      socket.sessionId = sessionId;
      // Chỉ tin cậy role proctor/staff khi JWT đã xác thực isStaff
      const effectiveRole = socket.isStaff && role !== 'student' ? (role || 'proctor') : 'student';
      socket.userRole = effectiveRole;
      socket.studentId = studentId ? String(studentId) : null;
      socket.examStudentId = examStudentId ? String(examStudentId) : null;

      if (socket.isStaff) {
        socket.join(`proctors_${sessionId}`);
      } else if (socket.examStudentId) {
        socket.join(`student_${socket.examStudentId}`);
      }

      console.log(`🔌 [Socket.IO] ${effectiveRole} ${candidateCode || socket.userId || socket.id} joined ${room}`);

      // Thông báo cho Giám thị trong phòng biết có thí sinh vừa online
      if (effectiveRole === 'student') {
        io.to(`proctors_${sessionId}`).emit('student:online', {
          studentId: socket.studentId,
          examStudentId: socket.examStudentId,
          candidateCode,
          socketId: socket.id,
          timestamp: new Date()
        });
      }
    });

    // 2. Thí sinh gửi heartbeat / ping giữ kết nối
    socket.on('student:heartbeat', ({ sessionId, studentId, examStudentId, candidateCode, currentQuestion, trustScore }) => {
      if (!sessionId || !socket.isAuthenticated) return;
      io.to(`proctors_${sessionId}`).emit('proctor:student_heartbeat', {
        studentId,
        examStudentId: examStudentId || socket.examStudentId,
        candidateCode,
        currentQuestion,
        trustScore,
        lastActive: new Date()
      });
    });

    // 3. Giám thị gửi cảnh báo trực tiếp đến thí sinh (Chỉ Staff/Admin)
    socket.on('proctor:send_warning', ({ sessionId, studentId, message, penalty }) => {
      if (!sessionId || !socket.isStaff) return;
      io.to(`session_${sessionId}`).emit(`student:warning:${studentId}`, {
        message: message || 'Yêu cầu tập trung làm bài, nhìn thẳng vào màn hình!',
        penalty: penalty || 5,
        timestamp: new Date()
      });
    });

    // 3b. Giám thị bật/tắt luồng webcam trực tiếp theo yêu cầu (Chỉ Staff/Admin)
    socket.on('proctor:watch_student', ({ sessionId, studentId, examStudentId }) => {
      if (!sessionId || !socket.isStaff) return;
      io.to(`session_${sessionId}`).emit('student:live_feed_request', {
        enabled: true,
        studentId,
        examStudentId
      });
    });

    socket.on('proctor:unwatch_student', ({ sessionId, studentId, examStudentId }) => {
      if (!sessionId || !socket.isStaff) return;
      io.to(`session_${sessionId}`).emit('student:live_feed_request', {
        enabled: false,
        studentId,
        examStudentId
      });
    });

    // Khung hình webcam thí sinh CHỈ gửi tới room riêng của Giám thị (chống lộ webcam giữa các thí sinh)
    socket.on('student:live_frame', ({ sessionId, examStudentId, studentId, frameBase64, pose, timestamp }) => {
      if (!sessionId || !frameBase64 || !socket.isAuthenticated) return;
      io.to(`proctors_${sessionId}`).emit('proctor:student_live_frame', {
        examStudentId: examStudentId || socket.examStudentId,
        studentId: studentId || socket.studentId,
        frameBase64,
        pose: pose || null,
        timestamp: timestamp || Date.now()
      });
    });

    // 4. Ngắt kết nối
    socket.on('disconnect', () => {
      if (socket.sessionId && socket.userRole === 'student' && (socket.studentId || socket.examStudentId)) {
        io.to(`proctors_${socket.sessionId}`).emit('student:offline', {
          studentId: socket.studentId,
          examStudentId: socket.examStudentId,
          timestamp: new Date()
        });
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
 * Phát cảnh báo đích danh tới thí sinh qua Socket.IO
 */
function emitDirectWarning(sessionId, studentId, warningData) {
  if (!io || !sessionId) return;
  io.to(`session_${sessionId}`).emit(`student:warning:${studentId}`, warningData);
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

module.exports = {
  initSocket,
  getIO,
  emitViolation,
  emitStudentUpdate,
  emitDirectWarning,
  emitRoomBroadcast
};
