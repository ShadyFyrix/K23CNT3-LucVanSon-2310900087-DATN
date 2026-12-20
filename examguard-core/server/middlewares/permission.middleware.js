const { PERMISSIONS } = require('../constants/permissions');

function collectUserPermissions(user) {
  const permSet = new Set();
  if (!user) return permSet;
  if (user.role && typeof user.role === 'object' && Array.isArray(user.role.permissions)) {
    user.role.permissions.forEach((p) => permSet.add(p));
  }
  if (Array.isArray(user.roles)) {
    for (const r of user.roles) {
      if (r && typeof r === 'object' && Array.isArray(r.permissions)) {
        r.permissions.forEach((p) => permSet.add(p));
      }
    }
  }
  if (Array.isArray(user.permissions)) {
    user.permissions.forEach((p) => permSet.add(p));
  }
  return permSet;
}

exports.checkPermission = (requiredPermission) => {
  const requiredList = Array.isArray(requiredPermission) ? requiredPermission : [requiredPermission];
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Vui lòng đăng nhập để thực hiện thao tác này.' });
    }

    const permSet = collectUserPermissions(req.user);
    const primaryRoleName = (
      typeof req.user.role === 'object' ? req.user.role?.name : req.user.role
    )?.toLowerCase();

    const hasAccess =
      primaryRoleName === 'admin' ||
      permSet.has(PERMISSIONS.SUPER_ADMIN) ||
      requiredList.some((perm) => permSet.has(perm));

    if (!hasAccess) {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN_PERMISSION',
        message: `Bạn không có quyền thực hiện hành động: ${requiredList.join(' hoặc ')}`
      });
    }

    return next();
  };
};

exports.collectUserPermissions = collectUserPermissions;
