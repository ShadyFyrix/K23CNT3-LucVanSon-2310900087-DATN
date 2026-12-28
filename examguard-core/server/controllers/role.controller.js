const roleService = require('../services/role.service');
const { sendControllerError } = require('../utils/httpError.helper');

exports.getRoles = async (req, res) => {
  try {
    const data = await roleService.getAllRoles();
    res.json({ success: true, data });
  } catch (err) {
    return sendControllerError(res, err);
  }
};

exports.saveRole = async (req, res) => {
  try {
    const { id, ...body } = req.body || {};
    let data;
    if (id && String(id).length > 5) {
      data = await roleService.updateRole(id, body);
    } else {
      data = await roleService.createRole(body);
    }
    res.json({ success: true, data });
  } catch (err) {
    return sendControllerError(res, err, { duplicateMessage: 'Vai trò đã tồn tại trong hệ thống!' });
  }
};

exports.deleteRole = async (req, res) => {
  try {
    await roleService.deleteRole(req.params.id);
    res.json({ success: true, message: 'Đã xóa vai trò thành công!' });
  } catch (err) {
    return sendControllerError(res, err);
  }
};
