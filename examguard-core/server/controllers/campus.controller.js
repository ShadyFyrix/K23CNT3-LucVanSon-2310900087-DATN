const mongoose = require('mongoose');
const campusService = require('../services/campus.service');
const { sendControllerError } = require('../utils/httpError.helper');

function isValidObjectId(id) {
  return Boolean(id) && mongoose.Types.ObjectId.isValid(String(id));
}

function handleCampusError(res, err) {
  return sendControllerError(res, err, {
    castCode: 'INVALID_CAMPUS_INPUT',
    duplicateMessage: 'Tên cơ sở đào tạo đã tồn tại trong hệ thống!',
  });
}

exports.createCampus = async (req, res) => {
  try {
    const data = await campusService.createCampus(req.body || {});
    res.json({ success: true, data });
  } catch (err) {
    handleCampusError(res, err);
  }
};

exports.getCampuses = async (req, res) => {
  try {
    const data = await campusService.getCampuses();
    res.json({ success: true, data });
  } catch (err) {
    handleCampusError(res, err);
  }
};

exports.updateCampus = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_CAMPUS_ID',
        message: 'ID cơ sở đào tạo không hợp lệ!',
      });
    }
    const data = await campusService.updateCampus(req.params.id, req.body || {});
    if (!data) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy cơ sở!' });
    }
    res.json({ success: true, data });
  } catch (err) {
    handleCampusError(res, err);
  }
};

exports.deleteCampus = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_CAMPUS_ID',
        message: 'ID cơ sở đào tạo không hợp lệ!',
      });
    }
    const deleted = await campusService.deleteCampus(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy cơ sở!' });
    }
    res.json({ success: true, message: 'Đã xóa cơ sở đào tạo thành công!' });
  } catch (err) {
    handleCampusError(res, err);
  }
};