const express = require('express');
const router = express.Router();
const postController = require('../controllers/post.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { requireStaffOrAdmin } = require('../middlewares/examAuth.middleware');
const jwt = require('jsonwebtoken');
const jwtConfig = require('../configs/jwt');
const User = require('../models/user.model');
const TokenBlacklist = require('../models/tokenBlacklist.model');

// Optional auth using centralized JWT secret + TokenBlacklist check
const optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers?.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    if (token) {
      const decoded = jwt.verify(token, jwtConfig.secret, { algorithms: ['HS256'] });
      const uid = decoded.id || decoded.userId || decoded._id;
      if (uid) {
        const user = await User.findById(uid).select('-password -faceAngles -faceDescriptor').populate('role').populate('roles');
        if (user && (!user.status || user.status === 'active')) {
          const iat = decoded.iat ? new Date(decoded.iat * 1000) : new Date(0);
          const bl = await TokenBlacklist.findOne({ userId: user._id, invalidatedBefore: { $gt: iat } }).lean();
          if (!bl) req.user = user;
        }
      }
    }
  } catch (_) {
    // continue as guest
  }
  next();
};

router.get('/', optionalAuth, postController.getPosts);
router.post('/', authMiddleware, requireStaffOrAdmin, postController.createPost);
router.put('/:id', authMiddleware, requireStaffOrAdmin, postController.updatePost);
router.delete('/:id', authMiddleware, requireStaffOrAdmin, postController.deletePost);

router.post('/:id/like', authMiddleware, postController.toggleLike);
router.post('/:id/comments', authMiddleware, postController.addComment);

module.exports = router;
