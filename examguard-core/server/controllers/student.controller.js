const studentService = require('../services/student.service');
const mongoose = require('mongoose');
const { sendControllerError } = require('../utils/httpError.helper');

function isValidObjectId(id) {
  return Boolean(id) && mongoose.Types.ObjectId.isValid(String(id));
}

exports.getMyStudentProfile = async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id;
    const email = req.user?.email;
    const Student = mongoose.model('Student');

    const conditions = [];
    if (userId) conditions.push({ userId });
    if (email) conditions.push({ email });

    const student = await Student.findOne(conditions.length > 0 ? { $or: conditions } : {})
      .populate('department')
      .populate('class')
      .populate('batch');

    if (!student) {
      return res.status(404).json({ success: false, message: 'Chưa tìm thấy hồ sơ sinh viên liên kết.' });
    }

    res.json({ success: true, data: student });
  } catch (err) {
    return sendControllerError(res, err);
  }
};

exports.createStudent = async (req, res) => {
  try {
    const student = await studentService.createStudent(req.body || {});
    res.json({
      success: true,
      data: student,
    });
  } catch (err) {
    return sendControllerError(res, err, {
      duplicateMessage: 'Mã sinh viên hoặc email đã tồn tại trong hệ thống!',
    });
  }
};

exports.getStudents = async (req, res) => {
  try {
    const data = await studentService.getStudents(req.query || {});
    res.json({
      success: true,
      ...data,
    });
  } catch (err) {
    return sendControllerError(res, err);
  }
};

exports.getStudentById = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_STUDENT_ID',
        message: 'ID sinh viên không hợp lệ!',
      });
    }
    const student = await studentService.getStudentById(req.params.id);
    if (!student) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy sinh viên',
      });
    }

    res.json({
      success: true,
      data: student,
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_STUDENT_ID' });
  }
};

exports.updateStudent = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_STUDENT_ID',
        message: 'ID sinh viên không hợp lệ!',
      });
    }
    const data = await studentService.updateStudent(req.params.id, req.body || {});

    res.json({
      success: true,
      data,
    });
  } catch (err) {
    return sendControllerError(res, err, {
      castCode: 'INVALID_STUDENT_ID',
      duplicateMessage: 'Mã sinh viên hoặc email đã tồn tại trong hệ thống!',
    });
  }
};

exports.deleteStudent = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_STUDENT_ID',
        message: 'ID sinh viên không hợp lệ!',
      });
    }
    await studentService.deleteStudent(req.params.id);
    res.json({
      success: true,
      message: 'Đã xóa hồ sơ sinh viên thành công!',
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_STUDENT_ID' });
  }
};

exports.bulkCreateAccounts = async (req, res) => {
  try {
    const result = await studentService.bulkCreateStudentAccounts();
    res.json({
      success: true,
      message: `Đã cấp tài khoản thành công cho sinh viên! Mật khẩu mặc định: ${result.defaultPassword}`,
      data: result,
    });
  } catch (err) {
    return sendControllerError(res, err);
  }
};
