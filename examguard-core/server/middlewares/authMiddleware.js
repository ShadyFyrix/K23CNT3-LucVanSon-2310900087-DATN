const jwt = require('jsonwebtoken');
const User = require('../models/user.model');
const TokenBlacklist = require('../models/tokenBlacklist.model');

const STREAM_QUERY_TOKEN_RE = /\/cctv\/(stream|snapshot)\//i;

const authMiddleware = async (req, res, next) => {
    const authHeader = req.headers?.authorization || '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

    // Query ?token= chỉ được chấp nhận trên GET cho luồng CCTV stream/snapshot (hoặc short-lived stream ticket)
    const reqUrl = String(req.originalUrl || req.path || '');
    const allowQueryToken = req.method === 'GET' && (!reqUrl || STREAM_QUERY_TOKEN_RE.test(reqUrl));
    const queryToken = allowQueryToken ? req.query?.token : null;

    const token = bearerToken || queryToken;

    if (!token) {
        return res.status(401).json({
            success: false,
            message: 'Truy cập bị từ chối. Vui lòng đăng nhập.'
        });
    }

    try {
        const jwtConfig = require('../configs/jwt');
        const decoded = jwt.verify(token, jwtConfig.secret, { algorithms: ['HS256'] });

        // Nếu là stream ticket ngắn hạn, chỉ cho phép đúng route CCTV stream/snapshot
        if (decoded.scope === 'cctv_stream' && !STREAM_QUERY_TOKEN_RE.test(reqUrl)) {
            return res.status(403).json({
                success: false,
                code: 'INVALID_TOKEN_SCOPE',
                message: 'Token stream chỉ có hiệu lực cho luồng camera CCTV.'
            });
        }

        const userId = decoded.id || decoded.userId || decoded._id;
        if (!userId) {
            return res.status(401).json({
                success: false,
                message: 'Token không hợp lệ.'
            });
        }

        const currentUser = await User.findById(userId).populate('role').populate('roles');

        if (!currentUser) {
            return res.status(401).json({
                success: false,
                message: 'Người dùng không còn tồn tại.'
            });
        }

        if (currentUser.status && currentUser.status !== 'active') {
            return res.status(403).json({
                success: false,
                message: 'Tài khoản của bạn đã bị khóa.'
            });
        }

        const tokenIssuedAt = decoded.iatMs
            ? new Date(decoded.iatMs)
            : (decoded.iat ? new Date(decoded.iat * 1000) : new Date(0));
        const blacklistEntry = await TokenBlacklist.findOne({
            userId: currentUser._id,
            invalidatedBefore: { $gt: tokenIssuedAt }
        }).lean();

        if (blacklistEntry) {
            return res.status(401).json({
                success: false,
                code: 'FORCE_LOGGED_OUT',
                message: 'Phiên đăng nhập của bạn đã bị thu hồi. Vui lòng đăng nhập lại.'
            });
        }

        req.user = currentUser;
        return next();
    } catch (error) {
        console.error('❌ [authMiddleware Error]:', error.message);
        let message = 'Token không hợp lệ';
        if (error.name === 'TokenExpiredError') {
            message = 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
        }

        return res.status(401).json({
            success: false,
            message
        });
    }
};

module.exports = authMiddleware;
