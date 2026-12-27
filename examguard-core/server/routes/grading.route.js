const express = require('express');
const router = express.Router();
const gradingController = require('../controllers/grading.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { requireStaffOrAdmin } = require('../middlewares/examAuth.middleware');
const { checkPermission } = require('../middlewares/permission.middleware');
const { PERMISSIONS } = require('../constants/permissions');

router.use(authMiddleware, requireStaffOrAdmin);

// L\u1edbp 5: So s\u00e1nh \u0111\u1ed9 gi\u1ed1ng b\u00e0i n\u1ed9p gi\u1eefa c\u00e1c th\u00ed sinh trong ca thi (\u1ea9n danh theo m\u00e3 ph\u00e1ch)
router.get('/similarity/:sessionId', checkPermission(PERMISSIONS.GRADING.REVIEW), gradingController.getSimilarityReport);

// Tự động chấm bài toàn ca thi
router.post('/auto-grade/:sessionId', checkPermission(PERMISSIONS.GRADING.REVIEW), gradingController.autoGradeSession);

// Workspace rà soát 1 lần của Giảng viên & Cảnh báo bất thường đề thi
router.get('/review/:sessionId', checkPermission(PERMISSIONS.GRADING.REVIEW), gradingController.getReviewWorkspace);

// Giảng viên can thiệp sửa đáp án / công nhận thêm đáp án đúng
router.post('/adjust-question', checkPermission(PERMISSIONS.GRADING.ADJUST), gradingController.adjustQuestion);

// Chấm lại tức thì toàn bộ ca thi sau khi sửa đáp án
router.post('/recalculate/:sessionId', checkPermission(PERMISSIONS.GRADING.ADJUST), gradingController.recalculateSession);

// Phê duyệt và khóa bảng điểm
router.post('/approve/:sessionId', checkPermission(PERMISSIONS.GRADING.APPROVE), gradingController.approveGrades);

// Ban Khảo thí công bố kết quả và đáp án cho sinh viên
router.post('/publish/:sessionId', checkPermission(PERMISSIONS.GRADING.APPROVE), gradingController.publishGrades);

// Giảng viên sửa kết quả Đúng/Sai của câu hoặc điều chỉnh điểm trực tiếp cho 1 thí sinh
router.post('/override-student-score', checkPermission(PERMISSIONS.GRADING.ADJUST), gradingController.overrideStudentScore);

// Áp dụng kỷ luật quy chế (Khiển trách -25%, Cảnh cáo -50%, Đình chỉ 0đ)
router.post('/apply-discipline', checkPermission(PERMISSIONS.GRADING.ADJUST), gradingController.applyDiscipline);

module.exports = router;
