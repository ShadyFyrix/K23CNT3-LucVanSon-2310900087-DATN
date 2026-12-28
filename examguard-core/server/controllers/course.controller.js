const mongoose = require('mongoose');
const courseService = require('../services/course.service');
const { sendControllerError } = require('../utils/httpError.helper');

function isValidObjectId(id) {
  return Boolean(id) && mongoose.Types.ObjectId.isValid(String(id));
}

exports.createCourse = async (req, res) => {
  try {
    const course = await courseService.createCourse(req.body || {});
    res.json({
      success: true,
      data: course,
    });
  } catch (err) {
    return sendControllerError(res, err, {
      castCode: 'INVALID_COURSE_ID',
      duplicateMessage: 'Mã học phần đã tồn tại trong hệ thống!',
    });
  }
};

exports.getCourses = async (req, res) => {
  try {
    const data = await courseService.getCourses(req.query || {});
    res.json({
      success: true,
      ...data,
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_COURSE_ID' });
  }
};

exports.getCourseById = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_COURSE_ID',
        message: 'ID học phần không hợp lệ!',
      });
    }
    const data = await courseService.getCourseById(req.params.id);
    if (!data) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy học phần!' });
    }
    res.json({
      success: true,
      data,
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_COURSE_ID' });
  }
};

exports.updateCourse = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_COURSE_ID',
        message: 'ID học phần không hợp lệ!',
      });
    }
    const data = await courseService.updateCourse(req.params.id, req.body || {});
    if (!data) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy học phần!' });
    }
    res.json({
      success: true,
      data,
    });
  } catch (err) {
    return sendControllerError(res, err, {
      castCode: 'INVALID_COURSE_ID',
      duplicateMessage: 'Mã học phần đã tồn tại trong hệ thống!',
    });
  }
};

exports.deleteCourse = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_COURSE_ID',
        message: 'ID học phần không hợp lệ!',
      });
    }
    const deleted = await courseService.deleteCourse(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy học phần!' });
    }
    res.json({
      success: true,
      message: 'Đã xóa học phần thành công!',
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_COURSE_ID' });
  }
};
