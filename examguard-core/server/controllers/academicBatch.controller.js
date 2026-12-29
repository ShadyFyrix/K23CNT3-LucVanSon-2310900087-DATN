const mongoose = require('mongoose');
const AcademicBatch = require('../models/academicBatch.model');
const ClassModel = require('../models/class.model');
const Student = require('../models/student.model');

function isValidObjectId(id) {
  return Boolean(id) && mongoose.Types.ObjectId.isValid(String(id));
}

function canQueryModel(Model, method = 'countDocuments') {
  return Boolean(
    Model &&
      typeof Model[method] === 'function' &&
      (mongoose.connection.readyState === 1 || Model[method] !== mongoose.Model[method])
  );
}

exports.getBatches = async (req, res) => {
  try {
    const batches = await AcademicBatch.find().populate('department').sort({ startYear: -1 });
    res.json({ success: true, data: batches });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.createBatch = async (req, res) => {
  try {
    const { code, name, startYear, endYear, department, status } = req.body || {};
    const batch = await AcademicBatch.create({
      code,
      name,
      startYear,
      endYear,
      department: department || undefined,
      status: status || 'active',
    });
    res.status(201).json({ success: true, data: batch });
  } catch (error) {
    if (error && error.code === 11000) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_BATCH',
        message: 'Mã hoặc tên khóa/niên khóa đã tồn tại trong hệ thống!'
      });
    }
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.updateBatch = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, code: 'INVALID_BATCH_ID', message: 'ID khóa học không hợp lệ!' });
    }
    const batch = await AcademicBatch.findByIdAndUpdate(req.params.id, req.body || {}, { returnDocument: 'after', runValidators: true });
    if (!batch) return res.status(404).json({ success: false, message: 'Khóa học không tồn tại' });
    res.json({ success: true, data: batch });
  } catch (error) {
    if (error && error.code === 11000) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_BATCH',
        message: 'Mã hoặc tên khóa/niên khóa đã tồn tại trong hệ thống!'
      });
    }
    res.status(400).json({ success: false, message: error.message });
  }
};

exports.deleteBatch = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, code: 'INVALID_BATCH_ID', message: 'ID khóa học không hợp lệ!' });
    }
    const [classCount, studentCount] = await Promise.all([
      canQueryModel(ClassModel, 'countDocuments') ? ClassModel.countDocuments({ batch: req.params.id }) : 0,
      canQueryModel(Student, 'countDocuments') ? Student.countDocuments({ batch: req.params.id }) : 0,
    ]);
    const reasons = [];
    if (classCount > 0) reasons.push(`${classCount} lớp học`);
    if (studentCount > 0) reasons.push(`${studentCount} sinh viên`);
    if (reasons.length > 0) {
      return res.status(409).json({
        success: false,
        code: 'BATCH_IN_USE',
        message: `Không thể xóa khóa/niên khóa đang có ${reasons.join(' và ')} trực thuộc!`,
      });
    }
    const batch = await AcademicBatch.findByIdAndDelete(req.params.id);
    if (!batch) return res.status(404).json({ success: false, message: 'Khóa học không tồn tại' });
    res.json({ success: true, message: 'Đã xóa khóa học thành công!' });
  } catch (error) {
    res.status(error.status || (error.name === 'CastError' ? 400 : 500)).json({
      success: false,
      ...(error.code ? { code: error.code } : {}),
      message: error.message
    });
  }
};
