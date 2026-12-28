const express = require('express');
const router = express.Router();
const multer = require('multer');
const faceController = require('../controllers/face.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { requireAdmin, requireStaffOrAdmin } = require('../middlewares/examAuth.middleware');

// Bắt buộc xác thực JWT cho toàn bộ tuyến sinh trắc học
router.use(authMiddleware);

// Memory storage để xử lý nhanh không cần ghi file tạm khi detect pose
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB per image
});

const wrapFaceUploadSingle = (fieldName) => (req, res, next) => {
  upload.single(fieldName)(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        success: false,
        face_detected: false,
        code: 'LIMIT_FILE_SIZE',
        message: 'Dung lượng ảnh vượt quá giới hạn tối đa 5MB!'
      });
    }
    return res.status(400).json({
      success: false,
      face_detected: false,
      code: err.code || 'UPLOAD_ERROR',
      message: err.message || 'Tệp ảnh không hợp lệ!'
    });
  });
};

// Endpoint kiểm tra sức khoẻ dịch vụ Face AI
router.get('/health', faceController.getHealth);

// Endpoint kiểm tra trạng thái đã đăng ký khuôn mặt của người dùng
router.get('/registration-status', faceController.getRegistrationStatus);
router.get('/registration-status/:employeeId', faceController.getRegistrationStatus);

// Endpoint nhận diện tư thế đầu 3D & toạ độ khuôn mặt realtime
router.post('/detect-pose', wrapFaceUploadSingle('image'), faceController.detectPose);

// Endpoint đăng ký 5 góc khuôn mặt
router.post(
  '/enroll-multi-angle',
  upload.fields([
    { name: 'image_straight', maxCount: 1 },
    { name: 'image_left', maxCount: 1 },
    { name: 'image_right', maxCount: 1 },
    { name: 'image_up', maxCount: 1 },
    { name: 'image_down', maxCount: 1 },
    { name: 'image', maxCount: 1 },
    { name: 'straight', maxCount: 1 },
    { name: 'left', maxCount: 1 },
    { name: 'right', maxCount: 1 },
    { name: 'up', maxCount: 1 },
    { name: 'down', maxCount: 1 },
  ]),
  faceController.enrollMultiAngle
);

// Endpoint xác thực 1:1
router.post('/verify', upload.single('image'), faceController.verifyFace);

// Endpoint nhận diện 1:N (chỉ Cán bộ / Admin)
router.post('/recognize', requireStaffOrAdmin, upload.single('image'), faceController.recognizeFace);

// Endpoint xóa khuôn mặt (chỉ Admin)
router.delete('/faces/:employeeId', requireAdmin, faceController.deleteFace);

// Endpoint dọn sạch cache nhận diện khuôn mặt (chỉ Admin)
router.post('/clear-cache', requireAdmin, faceController.clearCache);

module.exports = router;
