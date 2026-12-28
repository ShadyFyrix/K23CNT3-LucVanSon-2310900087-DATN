const mongoose = require('mongoose');
const classService = require('../services/class.service');
const { sendControllerError } = require('../utils/httpError.helper');

function isValidObjectId(id) {
  return Boolean(id) && mongoose.Types.ObjectId.isValid(String(id));
}

exports.createClass = async (req, res) => {
  try {
    const data = await classService.createClass(req.body || {});
    res.json({
      success: true,
      data,
    });
  } catch (err) {
    return sendControllerError(res, err, {
      castCode: 'INVALID_CLASS_ID',
      duplicateMessage: 'Mã lớp học đã tồn tại trong hệ thống!',
    });
  }
};

exports.getClasses = async (req, res) => {
  try {
    const data = await classService.getClasses(req.query || {});
    res.json({
      success: true,
      ...data,
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_CLASS_ID' });
  }
};

exports.getClassById = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_CLASS_ID',
        message: 'ID lớp học không hợp lệ!',
      });
    }
    const data = await classService.getClassById(req.params.id);
    if (!data) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy lớp học!',
      });
    }
    res.json({
      success: true,
      data,
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_CLASS_ID' });
  }
};

exports.updateClass = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_CLASS_ID',
        message: 'ID lớp học không hợp lệ!',
      });
    }
    const data = await classService.updateClass(req.params.id, req.body || {});
    if (!data) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy lớp học!',
      });
    }
    res.json({
      success: true,
      data,
    });
  } catch (err) {
    return sendControllerError(res, err, {
      castCode: 'INVALID_CLASS_ID',
      duplicateMessage: 'Mã lớp học đã tồn tại trong hệ thống!',
    });
  }
};

exports.deleteClass = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_CLASS_ID',
        message: 'ID lớp học không hợp lệ!',
      });
    }
    const deleted = await classService.deleteClass(req.params.id);
    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy lớp học!',
      });
    }
    res.json({
      success: true,
      message: 'Đã xóa lớp học phần thành công!',
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_CLASS_ID' });
  }
};

// Thêm học sinh vào lớp
exports.addStudent = async (req, res) => {
  try {
    const { classId } = req.params;
    const { studentId } = req.body || {};

    if (!isValidObjectId(classId)) {
      return res.status(400).json({ success: false, code: 'INVALID_CLASS_ID', message: 'ID lớp học không hợp lệ!' });
    }
    if (!isValidObjectId(studentId)) {
      return res.status(400).json({ success: false, code: 'INVALID_STUDENT_ID', message: 'ID sinh viên không hợp lệ!' });
    }

    const updatedClass = await classService.addStudentToClass(classId, studentId);
    if (!updatedClass) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy lớp học!' });
    }

    res.json({
      success: true,
      message: 'Đã thêm học sinh vào lớp',
      data: updatedClass,
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_CLASS_ID' });
  }
};

// Xóa học sinh khỏi lớp
exports.removeStudent = async (req, res) => {
  try {
    const { classId } = req.params;
    const { studentId } = req.body || {};

    if (!isValidObjectId(classId)) {
      return res.status(400).json({ success: false, code: 'INVALID_CLASS_ID', message: 'ID lớp học không hợp lệ!' });
    }
    if (!isValidObjectId(studentId)) {
      return res.status(400).json({ success: false, code: 'INVALID_STUDENT_ID', message: 'ID sinh viên không hợp lệ!' });
    }

    const updatedClass = await classService.removeStudentFromClass(classId, studentId);
    if (!updatedClass) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy lớp học!' });
    }

    res.json({
      success: true,
      message: 'Đã xóa học sinh khỏi lớp',
      data: updatedClass,
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_CLASS_ID' });
  }
};

// Lấy danh sách học sinh của một lớp (với populate chi tiết và thống kê điểm danh)
exports.getClassStudents = async (req, res) => {
  try {
    const { classId } = req.params;
    if (!isValidObjectId(classId)) {
      return res.status(400).json({ success: false, code: 'INVALID_CLASS_ID', message: 'ID lớp học không hợp lệ!' });
    }
    const students = await classService.getClassStudentsWithAttendance(classId);

    res.json({
      success: true,
      data: students,
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_CLASS_ID' });
  }
};
