const express = require('express');
const router = express.Router();
const { verifyIntegrationAuth } = require('../middlewares/integrationAuth.middleware');
const integrationController = require('../controllers/integration.controller');

/**
 * =========================================================================
 * EXAMGUARD AI — INTEGRATION API v1 (CHO HỆ THỐNG QUẢN LÝ TRƯỜNG HỌC TỔNG)
 * Base URL: /api/integration/v1
 * Auth: Header `x-api-key: <INTEGRATION_API_KEY>`
 * =========================================================================
 */

router.use(verifyIntegrationAuth);

// 1. Trạng thái & KPI tổng hợp
router.get('/health', integrationController.getIntegrationHealth);
router.get('/overview', integrationController.getOverview);

// 2. Danh mục đào tạo (Khoa, Khóa, Lớp, Môn học, Sinh viên, Giảng viên, Cơ sở, Phòng)
router.get('/academic/catalog', integrationController.getAcademicCatalog);

// 3. Ca thi & Điểm danh dự thi
router.get('/exam-sessions', integrationController.getExamSessions);
router.get('/exam-sessions/:sessionRef/attendance', integrationController.getSessionAttendance);

// 4. Bảng điểm & Lịch sử khảo thí sinh viên
router.get('/grades', integrationController.getGrades);
router.get('/students/:studentCode/exam-history', integrationController.getStudentExamHistory);

// 5. Vi phạm & Giám sát AI
router.get('/violations', integrationController.getViolations);

// 6. Đồng bộ trọn gói (Snapshot / Incremental Delta theo updatedSince)
router.get('/export/snapshot', integrationController.exportSnapshot);

// 7. Quản lý & Test Webhook Push sang Hệ thống Tổng
router.get('/webhooks/deliveries', integrationController.getWebhookDeliveries);
router.post('/webhooks/test', integrationController.testWebhookPush);

module.exports = router;
