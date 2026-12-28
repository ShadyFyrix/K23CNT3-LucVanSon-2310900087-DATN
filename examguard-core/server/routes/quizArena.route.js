const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const jwtConfig = require('../configs/jwt');
const User = require('../models/user.model');
const TokenBlacklist = require('../models/tokenBlacklist.model');
const quizArenaController = require('../controllers/quizArena.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { requireStaffOrAdmin } = require('../middlewares/examAuth.middleware');

// Xác thực tùy chọn cho GET /state/:sessionId: khách PIN vẫn xem được metadata công khai,
// còn Giảng viên/Admin đã đăng nhập sẽ được gắn req.user để nhận đủ quizPin & danh sách thí sinh.
const optionalArenaAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers?.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    if (token) {
      const decoded = jwt.verify(token, jwtConfig.secret, { algorithms: ['HS256'] });
      const uid = decoded.id || decoded.userId || decoded._id;
      if (uid) {
        const user = await User.findById(uid).select('-password -faceAngles -faceDescriptor').populate('role').populate('roles');
        if (user && (!user.status || user.status === 'active')) {
          const iat = decoded.iatMs
            ? new Date(decoded.iatMs)
            : (decoded.iat ? new Date(decoded.iat * 1000) : new Date(0));
          const bl = await TokenBlacklist.findOne({ userId: user._id, invalidatedBefore: { $gt: iat } }).lean();
          if (!bl) req.user = user;
        }
      }
    }
  } catch (_) {
    // tiếp tục ở chế độ khách PIN
  }
  return next();
};

// Tra cứu sessionId từ mã PIN 6 chữ số (hỗ trợ cả sinh viên đăng nhập và khách PIN)
router.get('/resolve-pin/:pin', quizArenaController.resolveArenaByPin);

// Lấy thông tin trạng thái và sảnh chờ đấu trường (optionalAuth: khách xem an toàn, Host xem đầy đủ)
router.get('/state/:sessionId', optionalArenaAuth, quizArenaController.getArenaState);

// Các thao tác quản trị phòng đấu yêu cầu đăng nhập & quyền Giảng viên/Admin (chặn inspector chỉ-đọc)
router.post('/create-room', authMiddleware, requireStaffOrAdmin, quizArenaController.createQuickQuizRoom);
router.post('/rules/:sessionId', authMiddleware, requireStaffOrAdmin, quizArenaController.updateGameRules);
router.post('/sync-grades/:sessionId', authMiddleware, requireStaffOrAdmin, quizArenaController.syncArenaGrades);

module.exports = router;
