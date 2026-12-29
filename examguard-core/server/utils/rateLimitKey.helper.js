const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const jwtConfig = require('../configs/jwt');

/**
 * Xác thực nhẹ chữ ký JWT để phân tách bucket rate-limit theo từng người dùng thật
 * (giúp 30-100 thí sinh chung 1 IP NAT phòng máy không chặn lẫn nhau), đồng thời
 * token giả/hết hạn vẫn rơi về bucket theo IP để không thể qua mặt giới hạn.
 */
function extractVerifiedRateLimitUid(req) {
  if (req && req._rateLimitUserId !== undefined) {
    return req._rateLimitUserId;
  }

  let uid = null;
  try {
    const authHeader = req?.headers?.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    if (bearer) {
      const decoded = jwt.verify(bearer, jwtConfig.secret, { algorithms: ['HS256'] });
      const rawId = decoded?.id || decoded?.userId || decoded?._id;
      if (rawId) uid = String(rawId);
    } else if (req?.cookies?.refreshToken) {
      const decoded = jwt.verify(req.cookies.refreshToken, jwtConfig.refreshSecret, { algorithms: ['HS256'] });
      const rawId = decoded?.id || decoded?.userId || decoded?._id;
      if (rawId) uid = String(rawId);
    }
  } catch (_) {
    uid = null;
  }

  if (req) {
    req._rateLimitUserId = uid;
  }
  return uid;
}

/**
 * Khóa chống brute-force theo cặp (IP, tài khoản) cho /login và /register
 * để nhiều sinh viên khác nhau trên cùng IP NAT không khóa lẫn nhau.
 */
function buildAuthAccountRateKey(req) {
  const ipKey = ipKeyGenerator(req?.ip || '127.0.0.1');
  const rawIdent = String(
    req?.body?.email || req?.body?.identifier || req?.body?.username || req?.body?.studentCode || ''
  )
    .trim()
    .toLowerCase()
    .slice(0, 120);
  return rawIdent ? `${ipKey}:${rawIdent}` : `${ipKey}:anon`;
}

function createApiBaselineLimiter({ isTest = process.env.NODE_ENV === 'test' } = {}) {
  return rateLimit({
    windowMs: 60 * 1000,
    max: (req) => (isTest ? 5000 : (extractVerifiedRateLimitUid(req) ? 300 : 600)),
    keyGenerator: (req) => {
      const uid = extractVerifiedRateLimitUid(req);
      return uid ? `user:${uid}` : `ip:${ipKeyGenerator(req?.ip || '127.0.0.1')}`;
    },
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.path.startsWith('/proctor/inspect-frame') || req.path.startsWith('/proctor/webhook'),
    message: { success: false, message: 'Quá nhiều yêu cầu trong thời gian ngắn. Vui lòng thử lại sau.' },
  });
}

function createAuthLimiters({ isTest = process.env.NODE_ENV === 'test' } = {}) {
  const authMessage = {
    success: false,
    code: 'TOO_MANY_AUTH_ATTEMPTS',
    message: 'Quá nhiều yêu cầu xác thực. Vui lòng thử lại sau 15 phút.',
  };

  // Trần chống flood theo IP NAT (đủ cho phòng máy 30-150 sinh viên đăng nhập đồng thời)
  const authIpBurstLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: isTest ? 2000 : 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: authMessage,
  });

  // Trần chống brute-force mật khẩu theo từng cặp (IP, tài khoản)
  const authStrictLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: isTest ? 1000 : 20,
    keyGenerator: buildAuthAccountRateKey,
    standardHeaders: true,
    legacyHeaders: false,
    message: authMessage,
  });

  return { authIpBurstLimiter, authStrictLimiter };
}

module.exports = {
  extractVerifiedRateLimitUid,
  buildAuthAccountRateKey,
  createApiBaselineLimiter,
  createAuthLimiters,
};
