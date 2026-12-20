// middlewares/adminMiddleware.js
const adminMiddleware = (req, res, next) => {
    if (!req.user) {
        return res.status(403).json({ success: false, message: 'Không có quyền truy cập. Yêu cầu quyền Admin.' });
    }

    const ADMIN_NAMES = new Set(['admin', 'superadmin', 'system_admin', 'administrator']);
    const roleNames = [];
    const userPermissions = [];

    if (typeof req.user.role === 'object' && req.user.role !== null) {
        if (req.user.role.name) roleNames.push(String(req.user.role.name).trim().toLowerCase());
        if (Array.isArray(req.user.role.permissions)) userPermissions.push(...req.user.role.permissions);
    } else if (typeof req.user.role === 'string') {
        roleNames.push(req.user.role.trim().toLowerCase());
    }

    if (Array.isArray(req.user.roles)) {
        for (const r of req.user.roles) {
            if (typeof r === 'string') roleNames.push(r.trim().toLowerCase());
            else if (r && typeof r === 'object') {
                if (r.name) roleNames.push(String(r.name).trim().toLowerCase());
                if (Array.isArray(r.permissions)) userPermissions.push(...r.permissions);
            }
        }
    }

    const isAdmin = roleNames.some((n) => ADMIN_NAMES.has(n)) || userPermissions.includes('all');
    if (isAdmin) {
        return next();
    }
    return res.status(403).json({ success: false, code: 'ADMIN_ONLY', message: 'Không có quyền truy cập. Yêu cầu quyền Admin.' });
};

module.exports = adminMiddleware;
