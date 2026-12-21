const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const examReportController = require('../controllers/examReport.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const {
  requireStaffOrAdmin,
  requireExamOffice,
  requireAssignedOrExamOffice,
} = require('../middlewares/examAuth.middleware');

const publicVerifyLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: process.env.NODE_ENV === 'test' ? 1000 : 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: 'VERIFY_RATE_LIMITED',
    message: 'Bạn đang tra cứu quá nhiều lần. Vui lòng thử lại sau 1 phút.',
  },
});

// 1. Public QR Verification (không cần đăng nhập, chỉ trả metadata không chứa PII thí sinh)
router.get('/public/verify/:qrToken', publicVerifyLimiter, examReportController.publicVerifyByQrToken);

// 2. Test CA Certificate download (Giai đoạn 1 — Demo bảo vệ)
router.get('/test-ca-cert', authMiddleware, requireStaffOrAdmin, examReportController.downloadTestCaCert);

// 3. Bảng Timeline 3 tab dùng chung (có RBAC chặn giảng viên ngoài phân công)
router.get('/timeline', authMiddleware, requireStaffOrAdmin, examReportController.getTimelineData);

// 4. Biên bản từng ca, phiên bản, ký số 3 cấp & biên bản đính chính
router.get(
  '/sessions/:sessionId/versions',
  authMiddleware,
  requireAssignedOrExamOffice,
  examReportController.listSessionReportVersions
);
router.post(
  '/sessions/:sessionId/versions',
  authMiddleware,
  requireAssignedOrExamOffice,
  examReportController.createSessionReportVersion
);
router.get(
  '/sessions/:sessionId/export-preview',
  authMiddleware,
  requireAssignedOrExamOffice,
  examReportController.exportSessionPreviewExcel
);
router.post(
  '/versions/:versionId/sign',
  authMiddleware,
  requireStaffOrAdmin,
  examReportController.signSessionReportVersion
);
router.post(
  '/versions/:versionId/amendments',
  authMiddleware,
  requireExamOffice,
  examReportController.createAmendmentReport
);
router.get(
  '/versions/:versionId/download',
  authMiddleware,
  requireStaffOrAdmin,
  examReportController.downloadReportVersion
);
router.get(
  '/versions/:versionId/inspect-signatures',
  authMiddleware,
  requireStaffOrAdmin,
  examReportController.inspectVersionSignatures
);

// 5. Báo cáo tổng hợp nhiều ca (chỉ Phòng khảo thí)
router.get('/consolidated', authMiddleware, requireExamOffice, examReportController.listConsolidatedReports);
router.post('/consolidated', authMiddleware, requireExamOffice, examReportController.createConsolidatedReport);
router.post('/consolidated/:id/sign', authMiddleware, requireExamOffice, examReportController.signConsolidatedReport);
router.get('/consolidated/:id/download', authMiddleware, requireExamOffice, examReportController.downloadConsolidatedReport);

module.exports = router;
