const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const authMiddleware = require('../middlewares/authMiddleware');
const adminMiddleware = require('../middlewares/adminMiddleware');
const { createAuthLimiters } = require('../utils/rateLimitKey.helper');

const { authIpBurstLimiter, authStrictLimiter } = createAuthLimiters();

router.post('/register', authIpBurstLimiter, authStrictLimiter, authController.register);
router.post('/login', authIpBurstLimiter, authStrictLimiter, authController.login);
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