const mongoose = require('mongoose');
const Department = require('../models/department.model');
const AcademicBatch = require('../models/academicBatch.model');
const Course = require('../models/course.model');
const ClassModel = require('../models/class.model');
const Teacher = require('../models/teacher.model');
const Student = require('../models/student.model');
const { createHttpError } = require('../utils/httpError.helper');

function canQueryModel(Model, method = 'countDocuments') {
  return Boolean(
    Model &&
      typeof Model[method] === 'function' &&
      (mongoose.connection.readyState === 1 || Model[method] !== mongoose.Model[method])
  );
}

class DepartmentService {
  async getAllDepartments() {
    return await Department.find()
      .populate('head', 'fullName email avatar')
      .populate('members', 'fullName email avatar');
  }

  async getDepartmentById(id) {
    return await Department.findById(id)
      .populate('head', 'fullName email avatar')
      .populate('members', 'fullName email avatar');
  }

  async createDepartment(data) {
    return await new Department(data).save();
  }

  async updateDepartment(id, data) {
    return await Department.findByIdAndUpdate(id, data, { returnDocument: 'after' });
  }

  async deleteDepartment(id) {
    const [batchCount, courseCount, classCount, teacherCount, studentCount] = await Promise.all([
      canQueryModel(AcademicBatch, 'countDocuments') ? AcademicBatch.countDocuments({ department: id }) : 0,
      canQueryModel(Course, 'countDocuments') ? Course.countDocuments({ department: id }) : 0,
      canQueryModel(ClassModel, 'countDocuments') ? ClassModel.countDocuments({ department: id }) : 0,
      canQueryModel(Teacher, 'countDocuments') ? Teacher.countDocuments({ department: id }) : 0,
      canQueryModel(Student, 'countDocuments') ? Student.countDocuments({ department: id }) : 0,
    ]);

    const reasons = [];
    if (batchCount > 0) reasons.push(`${batchCount} khóa học`);
    if (courseCount > 0) reasons.push(`${courseCount} học phần`);
    if (classCount > 0) reasons.push(`${classCount} lớp học`);
    if (teacherCount > 0) reasons.push(`${teacherCount} giảng viên`);
    if (studentCount > 0) reasons.push(`${studentCount} sinh viên`);
    if (reasons.length > 0) {
      throw createHttpError(
        409,
        `Không thể xóa khoa/đơn vị đang có dữ liệu trực thuộc (${reasons.join(', ')})!`,
        'DEPARTMENT_IN_USE'
      );
    }

    return await Department.findByIdAndDelete(id);
  }

  async addMember(deptId, userId) {
    return await Department.findByIdAndUpdate(
      deptId,
      { $addToSet: { members: userId } },
      { returnDocument: 'after' }
    );
  }
}

module.exports = new DepartmentService();
