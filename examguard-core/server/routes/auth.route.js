const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const authController = require('../controllers/authController');
const authMiddleware = require('../middlewares/authMiddleware');
const adminMiddleware = require('../middlewares/adminMiddleware');

const authStrictLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === 'test' ? 1000 : 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: 'TOO_MANY_AUTH_ATTEMPTS',
    message: 'Quá nhiều yêu cầu xác thực. Vui lòng thử lại sau 15 phút.'
  },
});

router.post('/register', authStrictLimiter, authController.register);
router.post('/login', authStrictLimiter, authController.login);
router.get('/ip-location', authController.getIpLocation);
router.get('/me', authMiddleware, authController.getMe);
router.put('/profile', authMiddleware, authController.updateProfile);
router.put('/change-password', authMiddleware, authController.changePassword);

// Chỉ Admin mới xem được danh sách và xóa
router.get('/users', authMiddleware, adminMiddleware, authController.getAllUsers);
router.delete('/users/:id', authMiddleware, adminMiddleware, authController.deleteUserById);

router.post('/refresh', authController.refresh);
router.post('/logout', authController.logout);

// Force Logout API - Admin Only
router.post('/force-logout-all', authMiddleware, adminMiddleware, authController.forceLogoutAll);
router.post('/force-logout/:userId', authMiddleware, adminMiddleware, authController.forceLogoutUser);

module.exports = router;