const express = require('express');
const router = express.Router();
const quizArenaController = require('../controllers/quizArena.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { requireStaffOrAdmin } = require('../middlewares/examAuth.middleware');

// Tra cứu sessionId từ mã PIN 6 chữ số (hỗ trợ cả sinh viên đăng nhập và khách PIN)
router.get('/resolve-pin/:pin', quizArenaController.resolveArenaByPin);

// Lấy thông tin trạng thái và sảnh chờ đấu trường (chỉ trả metadata an toàn)
router.get('/state/:sessionId', quizArenaController.getArenaState);

// Các thao tác quản trị phòng đấu yêu cầu đăng nhập & quyền Giảng viên/Admin
router.post('/create-room', authMiddleware, requireStaffOrAdmin, quizArenaController.createQuickQuizRoom);
router.post('/rules/:sessionId', authMiddleware, requireStaffOrAdmin, quizArenaController.updateGameRules);
router.post('/sync-grades/:sessionId', authMiddleware, requireStaffOrAdmin, quizArenaController.syncArenaGrades);

module.exports = router;
