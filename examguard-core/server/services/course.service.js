

const mongoose = require('mongoose');
const Course = require('../models/course.model');
const ClassModel = require('../models/class.model');
const ExamPaper = require('../models/examPaper.model');
const ExamSession = require('../models/examSession.model');
const { escapeRegex, normalizePagination } = require('../configs/envValidator');
const { createHttpError } = require('../utils/httpError.helper');

function canQueryModel(Model, method = 'countDocuments') {
  return Boolean(
    Model &&
      typeof Model[method] === 'function' &&
      (mongoose.connection.readyState === 1 || Model[method] !== mongoose.Model[method])
  );
}

function sanitizeCoursePayload(raw = {}) {
  const data = { ...(raw || {}) };
  if (data.department === '' || (typeof data.department === 'string' && data.department.trim() === '')) {
    delete data.department;
  }
  return data;
}

exports.createCourse = async (data) => {
  return await Course.create(sanitizeCoursePayload(data));
};

exports.getCourses = async(query = {})=>{
  const { search = '', status, category } = query;
  const { page, limit, skip } = normalizePagination(query.page, query.limit, {
    defaultLimit: 20,
    maxLimit: 200,
  });

  const filter = {};

  // 1. Tìm kiếm theo Tên HOẶC Mã khóa học
  if (search) {
    const safeSearch = escapeRegex(search);
    if (safeSearch) {
      filter.$or = [
        { name: { $regex: safeSearch, $options: 'i' } },
        { courseCode: { $regex: safeSearch, $options: 'i' } }
      ];
    }
  }

  // 2. Lọc theo trạng thái (active/inactive)
  if (status) {
    filter.status = status;
  }

  // 3. Lọc theo danh mục
  if (category) {
    filter.category = category;
  }

  const courses = await Course
    .find(filter)
    .skip(skip)
    .limit(limit)
    .sort({ createdAt: -1 });

  const total = await Course.countDocuments(filter);

  return {
    data: courses,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit)
    }
  };
};

exports.getCourseById = async(id)=>{
  return await Course.findById(id);
};

exports.updateCourse = async (id, data) => {
  return await Course.findByIdAndUpdate(id, sanitizeCoursePayload(data), { returnDocument: 'after', runValidators: true });
};

exports.deleteCourse = async (id) => {
  const [classCount, paperCount, sessionCount] = await Promise.all([
    canQueryModel(ClassModel, 'countDocuments') ? ClassModel.countDocuments({ course: id }) : 0,
    canQueryModel(ExamPaper, 'countDocuments')
      ? ExamPaper.countDocuments({ $or: [{ subject: id }, { course: id }] })
      : 0,
    canQueryModel(ExamSession, 'countDocuments') ? ExamSession.countDocuments({ subject: id }) : 0,
  ]);

  const reasons = [];
  if (classCount > 0) reasons.push(`${classCount} lớp học`);
  if (paperCount > 0) reasons.push(`${paperCount} đề thi`);
  if (sessionCount > 0) reasons.push(`${sessionCount} ca thi`);
  if (reasons.length > 0) {
    throw createHttpError(
      409,
      `Không thể xóa học phần đang được tham chiếu bởi ${reasons.join(', ')}! Vui lòng gỡ hoặc xóa dữ liệu liên quan trước.`,
      'COURSE_IN_USE'
    );
  }

  return await Course.findByIdAndDelete(id);
};