const express = require('express');
const router = express.Router();
const quizArenaController = require('../controllers/quizArena.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { requireStaffOrAdmin } = require('../middlewares/examAuth.middleware');

router.use(authMiddleware);

// Tra cứu sessionId từ mã PIN 6 chữ số (dành cho thí sinh nhập PIN)
router.get('/resolve-pin/:pin', quizArenaController.resolveArenaByPin);

// Lấy thông tin trạng thái và sảnh chờ đấu trường
router.get('/state/:sessionId', quizArenaController.getArenaState);

// Giảng viên tạo nhanh phòng Quiz
router.post('/create-room', requireStaffOrAdmin, quizArenaController.createQuickQuizRoom);

// Giảng viên tùy biến luật chơi
router.post('/rules/:sessionId', requireStaffOrAdmin, quizArenaController.updateGameRules);

// Đồng bộ điểm đấu trường vào cơ sở dữ liệu chính thức
router.post('/sync-grades/:sessionId', requireStaffOrAdmin, quizArenaController.syncArenaGrades);

module.exports = router;
