const express = require('express');
const router = express.Router();
const multer = require('multer');
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }
});
const proctorController = require('../controllers/proctor.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { requireStaffOrAdmin, requireAdmin, enforceProctorTimeWindow, requireAssignedOrExamOffice } = require('../middlewares/examAuth.middleware');

// Cấu hình AI & giám sát (Thí sinh đọc thông số công khai cho client loop; Admin quản trị toàn phần)
router.get('/config/public', authMiddleware, proctorController.getPublicProctorConfig);
router.get('/admin-config', authMiddleware, requireStaffOrAdmin, proctorController.getAdminProctorConfig);
router.put('/admin-config', authMiddleware, requireAdmin, proctorController.updateAdminProctorConfig);
router.post('/admin-config/reset', authMiddleware, requireAdmin, proctorController.resetAdminProctorConfig);

// Realtime trạng thái phòng thi
router.get('/live/:sessionId', authMiddleware, requireStaffOrAdmin, proctorController.getLiveRoomState);

// Kiểm tra frame webcam của thí sinh (AI phát hiện góc mặt, nhiều mặt, xác thực giám thị)
router.post('/inspect-frame', authMiddleware, upload.single('frame'), proctorController.inspectCameraFrame);

// Quét & Xác thực khuôn mặt thí sinh trước khi vào phòng thi (Face Check-In Gate)
router.post('/verify-checkin', authMiddleware, upload.single('frame'), proctorController.verifyCheckIn);

// Đặc cách Force Check-in cho thí sinh (Giám thị / Admin trong khung giờ RULE-SEC-03)
router.post('/force-checkin', authMiddleware, requireStaffOrAdmin, enforceProctorTimeWindow, proctorController.forceCheckIn);

// Giám thị gửi popup cảnh báo
router.post('/send-warning', authMiddleware, requireStaffOrAdmin, enforceProctorTimeWindow, proctorController.sendWarning);

// Giám thị tạm dừng giám sát AI bàn thi (2 phút override)
router.post('/override', authMiddleware, requireStaffOrAdmin, enforceProctorTimeWindow, proctorController.setProctorOverride);

// Cộng bù giờ cho thí sinh
router.post('/extra-time', authMiddleware, requireStaffOrAdmin, enforceProctorTimeWindow, proctorController.addExtraTime);

// Hủy bỏ vi phạm bắt nhầm (khôi phục điểm uy tín)
router.post('/dismiss-violation', authMiddleware, requireStaffOrAdmin, enforceProctorTimeWindow, proctorController.dismissViolation);

// Đình chỉ thi thí sinh gian lận
router.post('/suspend', authMiddleware, requireStaffOrAdmin, enforceProctorTimeWindow, proctorController.suspendCandidate);

// Giám thị mở bàn đặc cách cho thí sinh đi muộn quá 15 phút
router.post('/unlock-late-student', authMiddleware, requireStaffOrAdmin, enforceProctorTimeWindow, proctorController.unlockLateStudent);

// Ghi nhận vi phạm chống gian lận trình duyệt (Tab switch, DevTools, Copy paste, v.v.)
router.post('/anti-cheat-event', authMiddleware, proctorController.logAntiCheatEvent);

// L\u1edbp 4: Snapshot to\u00e0n m\u00e0n h\u00ecnh (th\u00ed sinh g\u1eedi, gi\u00e1m th\u1ecb xem theo y\u00eau c\u1ea7u)
router.post('/screen-snapshot', authMiddleware, upload.single('frame'), proctorController.submitScreenSnapshot);
router.get('/screen-snapshot/:examStudentId', authMiddleware, requireStaffOrAdmin, proctorController.getScreenSnapshotImage);
router.get('/lockdown-status/:examStudentId', authMiddleware, requireStaffOrAdmin, proctorController.getLockdownStatus);

// L\u1edbp 3: ExamGuard Agent b\u00e1o c\u00e1o ti\u1ebfn tr\u00ecnh (token ri\u00eang scope process_agent, kh\u00f4ng d\u00f9ng JWT \u0111\u0103ng nh\u1eadp)
router.post('/agent/token', authMiddleware, proctorController.issueAgentToken);
router.post('/agent/launcher', authMiddleware, proctorController.downloadAgentLauncher);
router.get('/agent/script', authMiddleware, proctorController.downloadAgentScript);
router.post('/agent/report', proctorController.receiveAgentReport);
router.post('/agent/review', authMiddleware, requireStaffOrAdmin, enforceProctorTimeWindow, proctorController.reviewAgentApp);

// Thống kê thời gian thực ca thi
router.get('/statistics/:sessionId', authMiddleware, requireStaffOrAdmin, proctorController.getLiveStatistics);

// Dòng thời gian sự kiện & vi phạm (chặn giảng viên ngoài phân công)
router.get('/timeline/:sessionId', authMiddleware, requireAssignedOrExamOffice, proctorController.getTimeline);

// Webhook nhận sự kiện vi phạm từ Flask Surveillance Microservice (Tư thế & Camera phòng thi)
router.post('/webhook', proctorController.handleSurveillanceWebhook);

// Kiểm tra sức khỏe cụm dịch vụ AI (FastAPI + Flask Surveillance ONNX CPU + Core)
router.get('/system-health', authMiddleware, requireStaffOrAdmin, proctorController.getSystemHealth);

// Lưu ảnh bằng chứng chụp trực tiếp từ màn hình giám thị
router.post('/save-snapshot', authMiddleware, requireStaffOrAdmin, proctorController.saveManualSnapshot);

// Quản lý & Proxy Multi-Camera CCTV phòng thi qua Flask Surveillance
router.post('/cctv/test', authMiddleware, requireStaffOrAdmin, proctorController.testCctvConnection);
router.get('/cctv/discover', authMiddleware, requireStaffOrAdmin, proctorController.discoverCctvOnvif);
router.get('/cctv/status', authMiddleware, requireStaffOrAdmin, proctorController.getCctvStatus);
router.post('/cctv/start-camera', authMiddleware, requireStaffOrAdmin, proctorController.startSingleCamera);
router.post('/cctv/stop-camera', authMiddleware, requireStaffOrAdmin, proctorController.stopSingleCamera);
router.post('/cctv/start-room/:roomId', authMiddleware, requireStaffOrAdmin, proctorController.startRoomCctv);
router.post('/cctv/stop-room/:roomId', authMiddleware, requireStaffOrAdmin, proctorController.stopRoomCctv);
router.post('/cctv/stream-ticket', authMiddleware, requireStaffOrAdmin, proctorController.issueCctvStreamTicket);
router.get('/cctv/stream/:cameraId', authMiddleware, requireStaffOrAdmin, proctorController.streamCctvProxy);
router.get('/cctv/snapshot/:cameraId', authMiddleware, requireStaffOrAdmin, proctorController.snapshotCctvProxy);

module.exports = router;
