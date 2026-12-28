const mongoose = require('mongoose');
const userService = require('../services/user.service');
const { sendControllerError } = require('../utils/httpError.helper');

function isValidObjectId(id) {
  return Boolean(id) && mongoose.Types.ObjectId.isValid(String(id));
}

exports.createUser = async (req, res) => {
  try {
    const user = await userService.createUser(req.body || {});
    res.json({
      success: true,
      data: user,
    });
  } catch (err) {
    return sendControllerError(res, err, {
      duplicateMessage: 'Email đã tồn tại trong hệ thống',
    });
  }
};

exports.getStaffDirectory = async (req, res) => {
  try {
    const User = require('../models/user.model');
    const { isStaffOrAdminUser } = require('../middlewares/examAuth.middleware');
    const users = await User.find({ status: { $ne: 'inactive' } })
      .select('_id fullName email department status role roles')
      .populate('role', 'name description')
      .populate('roles', 'name description')
      .sort({ fullName: 1 })
      .lean();

    const staff = users.filter((u) => isStaffOrAdminUser(u));
    return res.json({
      success: true,
      data: staff,
    });
  } catch (err) {
    return sendControllerError(res, err);
  }
};

exports.getUsers = async (req, res) => {
  try {
    const data = await userService.getUsers(req.query || {});
    res.json({
      success: true,
      ...data,
    });
  } catch (err) {
    return sendControllerError(res, err);
  }
};

exports.getUserById = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_USER_ID',
        message: 'ID người dùng không hợp lệ!',
      });
    }
    const data = await userService.getUserById(req.params.id);
    if (!data) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy người dùng!',
      });
    }
    res.json({
      success: true,
      data,
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_USER_ID' });
  }
};

exports.updateUser = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_USER_ID',
        message: 'ID người dùng không hợp lệ!',
      });
    }
    const data = await userService.updateUser(req.params.id, req.body || {});
    if (!data) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy người dùng!',
      });
    }
    res.json({
      success: true,
      data,
    });
  } catch (err) {
    return sendControllerError(res, err, {
      castCode: 'INVALID_USER_ID',
      duplicateMessage: 'Email đã tồn tại trong hệ thống',
    });
  }
};

exports.deleteUser = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_USER_ID',
        message: 'ID người dùng không hợp lệ!',
      });
    }
    const deleted = await userService.deleteUser(req.params.id);
    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy người dùng!',
      });
    }
    res.json({
      success: true,
      message: 'Đã xóa tài khoản người dùng thành công!',
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_USER_ID' });
  }
};

exports.registerFace = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_USER_ID',
        message: 'ID người dùng không hợp lệ!',
      });
    }
    const data = await userService.registerFace(req.params.id, req.body || {});
    // Đồng bộ lại danh sách khuôn mặt trong bộ nhớ của Python Face AI
    try {
      const faceAiService = require('../services/faceAi.service');
      await faceAiService.clearAllFaces();
    } catch (_) {}
    res.json({
      success: true,
      message: 'Đăng ký khuôn mặt thành công',
      data,
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_USER_ID' });
  }
};

exports.deleteFace = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_USER_ID',
        message: 'ID người dùng không hợp lệ!',
      });
    }
    const result = await userService.deleteFace(req.params.id);
    // Đồng thời gọi sang faceAiService để xóa toàn bộ alias vector & đồng bộ lại bộ nhớ Python Face AI
    try {
      const faceAiService = require('../services/faceAi.service');
      const aliases = Array.isArray(result?.aliases) && result.aliases.length > 0 ? result.aliases : [req.params.id];
      for (const alias of aliases) {
        try {
          await faceAiService.deleteFace(alias);
        } catch (_) {}
      }
      await faceAiService.clearAllFaces();
    } catch (_) {}
    res.json({
      success: true,
      message: 'Đã xóa dữ liệu khuôn mặt thành công!',
      data: result?.user || result?.student || result?.teacher || null,
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_USER_ID' });
  }
};
