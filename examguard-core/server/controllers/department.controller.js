const mongoose = require('mongoose');
const departmentService = require('../services/department.service');

function isValidObjectId(id) {
  return Boolean(id) && mongoose.Types.ObjectId.isValid(String(id));
}

exports.getDepartments = async (req, res) => {
  try {
    const departments = await departmentService.getAllDepartments();
    res.json({ success: true, data: departments });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.createDepartment = async (req, res) => {
  try {
    const department = await departmentService.createDepartment(req.body || {});
    res.status(201).json({ success: true, data: department });
  } catch (error) {
    if (error && error.code === 11000) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_DEPARTMENT',
        message: 'Mã hoặc tên khoa/đơn vị đã tồn tại trong hệ thống!'
      });
    }
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.updateDepartment = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, code: 'INVALID_DEPARTMENT_ID', message: 'ID khoa/đơn vị không hợp lệ!' });
    }
    const department = await departmentService.updateDepartment(req.params.id, req.body || {});
    if (!department) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy khoa/đơn vị!' });
    }
    res.json({ success: true, data: department });
  } catch (error) {
    if (error && error.code === 11000) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_DEPARTMENT',
        message: 'Mã hoặc tên khoa/đơn vị đã tồn tại trong hệ thống!'
      });
    }
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.deleteDepartment = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, code: 'INVALID_DEPARTMENT_ID', message: 'ID khoa/đơn vị không hợp lệ!' });
    }
    const deleted = await departmentService.deleteDepartment(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy khoa/đơn vị!' });
    }
    res.json({ success: true, message: 'Đã xóa khoa/đơn vị thành công!' });
  } catch (error) {
    const status = error.status || (error.name === 'CastError' ? 400 : 500);
    res.status(status).json({
      success: false,
      ...(error.code ? { code: error.code } : {}),
      message: error.message
    });
  }
};

exports.addMember = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, code: 'INVALID_DEPARTMENT_ID', message: 'ID khoa/đơn vị không hợp lệ!' });
    }
    const department = await departmentService.addMember(req.params.id, (req.body || {}).userId);
    res.json({ success: true, data: department });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};
