const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const router = express.Router();
const postController = require('../controllers/post.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { requireStaffOrAdmin } = require('../middlewares/examAuth.middleware');
const jwt = require('jsonwebtoken');
const jwtConfig = require('../configs/jwt');
const User = require('../models/user.model');
const TokenBlacklist = require('../models/tokenBlacklist.model');

const POST_ATTACHMENT_DIR = path.join(__dirname, '..', '..', 'uploads', 'post-attachments');
const ALLOWED_POST_ATTACHMENT_EXTS = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.txt', '.csv', '.png', '.jpg', '.jpeg', '.webp', '.zip'
]);

const postAttachmentStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    try {
      if (!fs.existsSync(POST_ATTACHMENT_DIR)) {
        fs.mkdirSync(POST_ATTACHMENT_DIR, { recursive: true });
      }
      cb(null, POST_ATTACHMENT_DIR);
    } catch (err) {
      cb(err);
    }
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeBase = path
      .basename(file.originalname || 'attachment', ext)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 48);
    cb(null, `post_${Date.now()}_${safeBase || 'file'}${ext}`);
  }
});

const uploadPostAttachmentMiddleware = multer({
  storage: postAttachmentStorage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_POST_ATTACHMENT_EXTS.has(ext)) {
      const err = new Error(`Định dạng tệp "${ext || 'không xác định'}" không được phép đính kèm trong bản tin!`);
      err.status = 422;
      err.code = 'INVALID_ATTACHMENT_TYPE';
      return cb(err);
    }
    return cb(null, true);
  }
});

function handlePostAttachmentUpload(req, res, next) {
  uploadPostAttachmentMiddleware.single('file')(req, res, (err) => {
    if (err) {
      const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 400);
      return res.status(status).json({
        success: false,
        code: err.code || 'UPLOAD_ATTACHMENT_ERROR',
        message: err.message || 'Không thể tải tệp đính kèm lên máy chủ!'
      });
    }
    return next();
  });
}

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
          const iat = decoded.iatMs
            ? new Date(decoded.iatMs)
            : (decoded.iat ? new Date(decoded.iat * 1000) : new Date(0));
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
router.post('/upload-attachment', authMiddleware, requireStaffOrAdmin, handlePostAttachmentUpload, postController.uploadPostAttachment);
router.post('/', authMiddleware, requireStaffOrAdmin, postController.createPost);
router.put('/:id', authMiddleware, requireStaffOrAdmin, postController.updatePost);
router.delete('/:id', authMiddleware, requireStaffOrAdmin, postController.deletePost);

router.post('/:id/like', authMiddleware, postController.toggleLike);
router.post('/:id/comments', authMiddleware, postController.addComment);

module.exports = router;
