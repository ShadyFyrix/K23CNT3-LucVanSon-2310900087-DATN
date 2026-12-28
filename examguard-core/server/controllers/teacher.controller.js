const mongoose = require('mongoose');
const teacherService = require('../services/teacher.service');
const Teacher = require('../models/teacher.model');
const { sendControllerError } = require('../utils/httpError.helper');

function isValidObjectId(id) {
  return Boolean(id) && mongoose.Types.ObjectId.isValid(String(id));
}

exports.getMyTeacherProfile = async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id;
    const email = req.user?.email;

    const conditions = [];
    if (userId) conditions.push({ userId });
    if (email) conditions.push({ email });

    const teacher = await Teacher.findOne(conditions.length > 0 ? { $or: conditions } : {})
      .populate('department');

    if (!teacher) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy hồ sơ giảng viên liên kết với tài khoản này.' });
    }
    res.json({ success: true, data: teacher });
  } catch (err) {
    return sendControllerError(res, err);
  }
};

exports.createTeacher = async (req, res) => {
  try {
    const teacher = await teacherService.createTeacher(req.body || {});
    res.json({
      success: true,
      data: teacher,
    });
  } catch (err) {
    return sendControllerError(res, err, {
      duplicateMessage: 'Mã giảng viên hoặc email đã tồn tại trong hệ thống!',
    });
  }
};

exports.getTeachers = async (req, res) => {
  try {
    const data = await teacherService.getTeachers(req.query || {});
    res.json({
      success: true,
      ...data,
    });
  } catch (err) {
    return sendControllerError(res, err);
  }
};

exports.getTeacherById = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_TEACHER_ID',
        message: 'ID giảng viên không hợp lệ!',
      });
    }
    const data = await teacherService.getTeacherById(req.params.id);
    if (!data) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy giảng viên!',
      });
    }
    res.json({
      success: true,
      data,
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_TEACHER_ID' });
  }
};

exports.updateTeacher = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_TEACHER_ID',
        message: 'ID giảng viên không hợp lệ!',
      });
    }
    const data = await teacherService.updateTeacher(req.params.id, req.body || {});
    res.json({
      success: true,
      data,
    });
  } catch (err) {
    return sendControllerError(res, err, {
      castCode: 'INVALID_TEACHER_ID',
      duplicateMessage: 'Mã giảng viên hoặc email đã tồn tại trong hệ thống!',
    });
  }
};

exports.deleteTeacher = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_TEACHER_ID',
        message: 'ID giảng viên không hợp lệ!',
      });
    }
    await teacherService.deleteTeacher(req.params.id);
    res.json({
      success: true,
      message: 'Đã xóa hồ sơ giảng viên thành công!',
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_TEACHER_ID' });
  }
};

// ─── LANDING PAGE ──────────────────────────────────────────────────────────────

/**
 * [PUBLIC] GET /api/public/teachers/landing
 * Lấy danh sách giảng viên hiển thị trên Landing Page
 */
exports.getLandingTeachers = async (req, res) => {
  try {
    const teachers = await Teacher
      .find({ showOnLandingPage: true })
      .sort({ landingOrder: 1 })
      .select('fullName avatar biography featuredSkills specialization landingOrder');

    res.json({ success: true, data: teachers });
  } catch (err) {
    return sendControllerError(res, err);
  }
};

/**
 * [PROTECTED - Admin] PUT /api/admin/teachers/landing/config
 * Cập nhật hàng loạt cấu hình hiển thị Landing Page cho các giảng viên
 * Body: [{ _id, showOnLandingPage, landingOrder, biography, featuredSkills }]
 */
exports.updateLandingConfig = async (req, res) => {
  try {
    const updates = req.body;

    if (!Array.isArray(updates) || updates.length === 0) {
      return res.status(400).json({ success: false, message: 'Payload phải là một mảng các object cập nhật.' });
    }

    const bulkOps = updates.map(({ _id, showOnLandingPage, landingOrder, biography, featuredSkills }) => ({
      updateOne: {
        filter: { _id },
        update: {
          $set: {
            ...(showOnLandingPage !== undefined && { showOnLandingPage }),
            ...(landingOrder !== undefined && { landingOrder }),
            ...(biography !== undefined && { biography }),
            ...(featuredSkills !== undefined && { featuredSkills }),
          },
        },
      },
    }));

    const result = await Teacher.bulkWrite(bulkOps);

    res.json({
      success: true,
      data: {
        matched: result.matchedCount,
        modified: result.modifiedCount,
      },
    });
  } catch (err) {
    return sendControllerError(res, err);
  }
};

exports.bulkCreateAccounts = async (req, res) => {
  try {
    const result = await teacherService.bulkCreateTeacherAccounts();
    res.json({
      success: true,
      message: `Đã cấp tài khoản thành công cho toàn bộ Giảng viên! Mật khẩu mặc định: ${result.defaultPassword}`,
      data: result,
    });
  } catch (err) {
    return sendControllerError(res, err);
  }
};
