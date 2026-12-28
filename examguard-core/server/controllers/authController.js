// controllers/authController.js
const mongoose = require('mongoose');
const authService = require('../services/authService');
const userService = require('../services/user.service');
const { sendControllerError } = require('../utils/httpError.helper');
const User = require('../models/user.model');
const AuditLog = require('../models/auditLog.model');
const jwt = require('jsonwebtoken');
const jwtConfig = require('../configs/jwt');

const isSecureRequest = (req) => {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;
  const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return Boolean(req?.secure || forwardedProto === 'https');
};

const getCookieOptions = (req, maxAge) => ({
  httpOnly: true,
  secure: isSecureRequest(req),
  sameSite: 'lax',
  path: '/',
  domain: process.env.COOKIE_DOMAIN || undefined,
  maxAge
});

const getClearCookieOptions = (req) => ({
  httpOnly: true,
  secure: isSecureRequest(req),
  sameSite: 'lax',
  path: '/',
  domain: process.env.COOKIE_DOMAIN || undefined
});

const register = async (req, res) => {
    try {
        await authService.registerUser(req.body || {});
        res.status(201).json({ success: true, message: 'Đăng ký thành công!' });
    } catch (error) {
        res.status(error.status || 400).json({ success: false, message: error.message });
    }
};



const login = async (req, res) => {
  const { email, password } = req.body || {};

  try {
    const result = await authService.loginUser(email, password);
    console.log(`✅ [ExamGuard AI Auth] Đăng nhập thành công: ${result.user.email} (${result.user.role?.name || 'User'})`);

    // Refresh token → httpOnly Cookie (JS không thể đọc được)
    res.cookie('refreshToken', result.refreshToken, getCookieOptions(req, 7 * 24 * 60 * 60 * 1000));
    // KHÔNG set accessToken cookie - lưu trong RAM phía client (Zustand)

    res.json({
      success: true,
      data: { 
        user: result.user,
        // Access token trả về để client lưu vào RAM (Zustand) - KHÔNG localStorage
        accessToken: result.accessToken
      }
    });
  } catch (error) {
    console.warn(`⚠️ [ExamGuard AI Auth] Đăng nhập thất bại cho [${email}]:`, error.message);

    res.status(error.status || 401).json({
      success: false,
      ...(error.code ? { code: error.code } : {}),
      message: error.message
    });
  }
};


// const getMe = async (req, res) => {
//     try {
//         const user = await authService.getUserById(req.user.userId);
//         res.json(user);
//     } catch (error) {
//         res.status(500).json({ message: 'Lỗi server' });
//     }
// };

// controllers/authController.js

const getMe = async (req, res) => {
    try {
        // Log để kiểm tra req.user có tồn tại không (do middleware gán vào)
        // console.log("User from middleware:", req.user);

        // QUAN TRỌNG: Phải dùng req.user.id hoặc req.user._id tùy theo cách bạn gán ở Middleware
        const userId = req.user.id || req.user._id; 
        
        if (!userId) {
            return res.status(400).json({ success: false, message: "Không tìm thấy ID người dùng" });
        }

        const user = await authService.getUserById(userId);
        
        // Trả về theo cấu trúc { success: true, data: user }
        res.json({
            success: true,
            data: user
        });
    } catch (error) {
        console.error("🔥 Lỗi tại getMe Controller:", error.message);
        res.status(500).json({ success: false, message: 'Lỗi server' });
    }
};


// Thêm vào controllers/authController.js

// [GET] Lấy danh sách users (Trừ password)
const getAllUsers = async (req, res) => {
    try {
        const users = await User.find()
            .select('-password -faceAngles -faceDescriptor')
            .populate('role', 'name description')
            .sort({ createdAt: -1 });
        res.json(users);
    } catch (error) {
        res.status(500).json({ message: 'Lỗi lấy danh sách user' });
    }
};

// [DELETE] Xóa user theo ID
const deleteUserById = async (req, res) => {
    try {
        if (!req.params.id || !mongoose.Types.ObjectId.isValid(String(req.params.id))) {
            return res.status(400).json({ success: false, code: 'INVALID_USER_ID', message: 'ID người dùng không hợp lệ!' });
        }
        const user = await userService.deleteUser(req.params.id, req.user?._id || req.user?.id || null);
        if (!user) return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng!' });
        res.json({ success: true, message: 'Đã xóa tài khoản người dùng thành công!' });
    } catch (error) {
        return sendControllerError(res, error, { castCode: 'INVALID_USER_ID' });
    }
};



const refresh = async (req, res) => {
  try {
    const refreshToken = req.cookies?.refreshToken || req.body?.refreshToken;

    if (!refreshToken) {
      return res.status(400).json({
        success: false,
        message: 'Refresh Token là bắt buộc'
      });
    }

    const result = await authService.refreshToken(refreshToken);

    // KHÔNG ghi accessToken vào cookie (chỉ giữ trong RAM phía client để chống CSRF)
    res.json({
      success: true,
      data: {
        accessToken: result.accessToken,
        user: result.user,
      }
    });
  } catch (err) {
    res.status(err.status || 401).json({
      success: false,
      ...(err.code ? { code: err.code } : {}),
      message: err.message
    });
  }
};
const logout = async (req, res) => {
  try {
    const authHeader = req.headers?.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const rawRefresh = req.cookies?.refreshToken || req.body?.refreshToken || null;
    let userId = null;
    let userEmail = '';

    if (bearer) {
      try {
        const dec = jwt.verify(bearer, jwtConfig.secret, { algorithms: ['HS256'] });
        userId = dec.id || dec.userId || dec._id;
        userEmail = dec.email || '';
      } catch (_) {}
    }
    if (!userId && rawRefresh) {
      try {
        const dec = jwt.verify(rawRefresh, jwtConfig.refreshSecret, { algorithms: ['HS256'] });
        userId = dec.userId || dec.id || dec._id;
      } catch (_) {}
    }
    if (userId) {
      await TokenBlacklist.create({
        userId,
        userEmail: userEmail || 'self-logout',
        type: 'ALL_TOKENS',
        invalidatedBefore: new Date(),
        reason: 'User logged out',
      }).catch(() => {});
    }
  } catch (_) {}

  const clearOpts = getClearCookieOptions(req);
  res.clearCookie('accessToken', clearOpts);
  res.clearCookie('refreshToken', clearOpts);
  res.json({ success: true });
};

const TokenBlacklist = require('../models/tokenBlacklist.model');

/**
 * [POST] /api/auth/force-logout/:userId
 * Admin buộc đăng xuất 1 tài khoản cụ thể - vô hiệu hoá toàn bộ session của user đó
 */
const forceLogoutUser = async (req, res) => {
  try {
    const { userId } = req.params;
    const { reason } = req.body || {};

    if (!userId || !mongoose.Types.ObjectId.isValid(String(userId))) {
      return res.status(400).json({ success: false, message: 'ID tài khoản không hợp lệ' });
    }

    const targetUser = await User.findById(userId).select('email fullName');
    if (!targetUser) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản' });
    }

    // Thêm vào blacklist - vô hiệu hoá tất cả token được issue trước thời điểm này
    await TokenBlacklist.create({
      userId: targetUser._id,
      userEmail: targetUser.email,
      type: 'ALL_TOKENS',
      invalidatedBefore: new Date(),
      revokedBy: req.user._id,
      revokedByEmail: req.user.email,
      reason: reason || `Force logout by admin ${req.user.email}`
    });

    // Ghi nhật ký kiểm toán AuditLog
    try {
      await AuditLog.create({
        user: req.user._id,
        userEmail: req.user.email,
        userName: req.user.fullName || req.user.email,
        action: 'FORCE_LOGOUT_USER',
        module: 'AUTH',
        targetId: String(targetUser._id),
        details: {
          targetEmail: targetUser.email,
          reason: reason || 'Quản trị viên thu hồi quyền truy cập',
        },
        ipAddress: String(req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '').trim(),
      });
    } catch (auditErr) {
      console.warn('forceLogoutUser AuditLog warning:', auditErr.message);
    }

    try {
      const socketService = require('../services/socket.service');
      if (typeof socketService.disconnectUserSockets === 'function') {
        socketService.disconnectUserSockets(targetUser._id, 'FORCE_LOGOUT');
      }
    } catch (_) {}

    res.json({
      success: true,
      message: `Đã buộc đăng xuất tài khoản: ${targetUser.email}`
    });
  } catch (err) {
    console.error('forceLogoutUser error:', err.message);
    res.status(500).json({ success: false, message: 'Lỗi máy chủ khi force logout' });
  }
};

/**
 * [POST] /api/auth/force-logout-all
 * Admin buộc đăng xuất TOÀN BỘ tài khoản (trừ admin đang thực hiện)
 */
const forceLogoutAll = async (req, res) => {
  try {
    const { reason } = req.body || {};

    // Tìm tất cả users trừ admin hiện tại
    const users = await User.find({ _id: { $ne: req.user._id } }).select('_id email fullName');

    const bulkInsert = users.map(u => ({
      userId: u._id,
      userEmail: u.email,
      type: 'ALL_TOKENS',
      invalidatedBefore: new Date(),
      revokedBy: req.user._id,
      revokedByEmail: req.user.email,
      reason: reason || `Force logout ALL by admin ${req.user.email}`
    }));

    if (bulkInsert.length > 0) {
      await TokenBlacklist.insertMany(bulkInsert, { ordered: false });
    }

    // Ghi nhật ký kiểm toán AuditLog
    try {
      await AuditLog.create({
        user: req.user._id,
        userEmail: req.user.email,
        userName: req.user.fullName || req.user.email,
        action: 'FORCE_LOGOUT_ALL',
        module: 'AUTH',
        details: {
          affectedCount: users.length,
          reason: reason || 'Thu hồi toàn bộ phiên đăng nhập',
        },
        ipAddress: String(req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '').trim(),
      });
    } catch (auditErr) {
      console.warn('forceLogoutAll AuditLog warning:', auditErr.message);
    }

    try {
      const socketService = require('../services/socket.service');
      if (typeof socketService.disconnectUserSockets === 'function') {
        for (const u of users) {
          socketService.disconnectUserSockets(u._id, 'FORCE_LOGOUT_ALL');
        }
      }
    } catch (_) {}

    res.json({
      success: true,
      message: `Đã buộc đăng xuất ${users.length} tài khoản khỏi hệ thống`
    });
  } catch (err) {
    console.error('forceLogoutAll error:', err.message);
    res.status(500).json({ success: false, message: 'Lỗi máy chủ khi force logout all' });
  }
};

/**
 * [GET] /api/auth/ip-location
 * Lấy tọa độ và địa chỉ từ IP của Client (Backend proxy tránh lỗi CORS/CSP và Mixed Content HTTP phía Browser)
 */
const getIpLocation = async (req, res) => {
  try {
    const rawIp = req.ip || req.socket?.remoteAddress || '';

    const cleanIp = String(rawIp).replace(/^::ffff:/, '').trim();

    // Kiểm tra IP private / localhost
    const isLocalOrPrivate = !cleanIp || 
      cleanIp === '127.0.0.1' || 
      cleanIp === '::1' || 
      cleanIp === 'localhost' || 
      cleanIp.startsWith('10.') || 
      cleanIp.startsWith('192.168.') || 
      /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(cleanIp);

    const targetQuery = isLocalOrPrivate ? '' : cleanIp;

    // 1. Thử ip-api.com từ Node.js (cực nhanh, hỗ trợ tên địa danh tiếng Việt)
    try {
      const url = targetQuery 
        ? `http://ip-api.com/json/${targetQuery}?lang=vi` 
        : `http://ip-api.com/json/?lang=vi`;
      
      const response = await fetch(url, { signal: AbortSignal.timeout(4000) });
      if (response.ok) {
        const data = await response.json();
        if (data && data.status === 'success' && data.lat && data.lon) {
          const addressParts = [data.city, data.regionName, data.country].filter(Boolean);
          return res.json({
            success: true,
            data: {
              latitude: data.lat,
              longitude: data.lon,
              address: `[IP] ${addressParts.join(', ')}`,
              ip: data.query || cleanIp,
              city: data.city,
              region: data.regionName,
              country: data.country
            }
          });
        }
      }
    } catch (e1) {
      console.warn('[IP Location] ip-api.com fallback warning:', e1.message);
    }

    // 2. Fallback thứ 2: freeipapi.com
    try {
      const url2 = targetQuery 
        ? `https://freeipapi.com/api/json/${targetQuery}` 
        : `https://freeipapi.com/api/json`;
      const response2 = await fetch(url2, { signal: AbortSignal.timeout(4000) });
      if (response2.ok) {
        const data2 = await response2.json();
        if (data2 && data2.latitude && data2.longitude) {
          const addressParts = [data2.cityName, data2.regionName, data2.countryName].filter(Boolean);
          return res.json({
            success: true,
            data: {
              latitude: data2.latitude,
              longitude: data2.longitude,
              address: `[IP] ${addressParts.join(', ')}`,
              ip: data2.ipAddress || cleanIp,
              city: data2.cityName,
              region: data2.regionName,
              country: data2.countryName
            }
          });
        }
      }
    } catch (e2) {
      console.warn('[IP Location] freeipapi.com fallback warning:', e2.message);
    }

    // 3. Fallback vị trí mặc định nếu mạng ngoài bị chặn hoàn toàn
    return res.json({
      success: true,
      data: {
        latitude: 21.0285,
        longitude: 105.8542,
        address: '[IP] Hà Nội, Việt Nam (Mặc định)',
        ip: cleanIp || '127.0.0.1',
        city: 'Hà Nội',
        country: 'Việt Nam'
      }
    });
  } catch (error) {
    console.error('[IP Location] Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Không thể xác định vị trí qua IP'
    });
  }
};

// [PUT] Cập nhật thông tin cá nhân (Họ tên, SĐT)
const updateProfile = async (req, res) => {
  try {
    const userId = req.user.id || req.user._id;
    const { fullName, phone } = req.body || {};
    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ success: false, message: 'Người dùng không tồn tại' });
    if (fullName) user.fullName = fullName;
    await user.save();

    // Đồng bộ sang model Student nếu người dùng là sinh viên
    const Student = require('../models/student.model');
    await Student.findOneAndUpdate(
      { $or: [{ userId }, { email: user.email }] },
      { $set: { ...(fullName ? { fullName } : {}), ...(phone ? { phone } : {}) } }
    );

    const safeUser = authService.stripSensitiveUserFields(user.toObject());
    res.json({ success: true, message: 'Cập nhật thông tin thành công!', data: safeUser });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Không thể cập nhật thông tin cá nhân.' });
  }
};

// [PUT] Đổi mật khẩu cá nhân
const changePassword = async (req, res) => {
  try {
    const userId = req.user.id || req.user._id;
    const { currentPassword, newPassword } = req.body || {};
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || !currentPassword || !newPassword) {
      return res.status(400).json({ success: false, message: 'Vui lòng cung cấp mật khẩu cũ và mới hợp lệ.' });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({ success: false, message: 'Mật khẩu mới phải có tối thiểu 8 ký tự.' });
    }
    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ success: false, message: 'Người dùng không tồn tại' });

    const bcrypt = require('bcryptjs');
    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) {
      return res.status(400).json({ success: false, message: 'Mật khẩu hiện tại không chính xác' });
    }

    const salt = await bcrypt.genSalt(10);
    user.password = await bcrypt.hash(newPassword, salt);
    await user.save();

    // Thu hồi toàn bộ token cũ sau khi đổi mật khẩu
    await TokenBlacklist.create({
      userId: user._id,
      userEmail: user.email,
      type: 'ALL_TOKENS',
      invalidatedBefore: new Date(),
      reason: 'Password changed by user',
    }).catch(() => {});

    try {
      const socketService = require('../services/socket.service');
      if (typeof socketService.disconnectUserSockets === 'function') {
        socketService.disconnectUserSockets(user._id, 'PASSWORD_CHANGED');
      }
    } catch (_) {}

    res.json({ success: true, message: 'Đổi mật khẩu thành công! Vui lòng đăng nhập lại trên các thiết bị khác.' });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Không thể đổi mật khẩu lúc này.' });
  }
};

module.exports = {
  register,
  login,
  getMe,
  getAllUsers,
  deleteUserById,
  refresh,
  logout,
  forceLogoutUser,
  forceLogoutAll,
  getIpLocation,
  updateProfile,
  changePassword
};