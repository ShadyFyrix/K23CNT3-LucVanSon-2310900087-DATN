const mongoose = require('mongoose');
const Student = require('../models/student.model');
const Class = require('../models/class.model');
const User = require('../models/user.model');
const Role = require('../models/role.model');
const ExamStudent = require('../models/examStudent.model');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { escapeRegex, normalizePagination } = require('../configs/envValidator');
const { createHttpError } = require('../utils/httpError.helper');

function canQueryModel(Model, method = 'countDocuments') {
  return Boolean(
    Model &&
      typeof Model[method] === 'function' &&
      (mongoose.connection.readyState === 1 || Model[method] !== mongoose.Model[method])
  );
}

const PROTECTED_ROLES = new Set(['admin', 'superadmin', 'system_admin', 'administrator', 'teacher', 'academic']);
async function isNonStudentUser(userDoc) {
  if (!userDoc) return false;
  const populated = userDoc.role && typeof userDoc.role === 'object'
    ? userDoc
    : await User.findById(userDoc._id).populate('role', 'name permissions');
  const rName = populated?.role?.name?.toLowerCase() || '';
  return PROTECTED_ROLES.has(rName) || (populated?.role?.permissions || []).includes('all');
}

exports.createStudent = async (rawData = {}) => {
  const data = { ...(rawData || {}) };
  for (const field of ['department', 'batch', 'class', 'birthday']) {
    if (data[field] === '' || (typeof data[field] === 'string' && data[field].trim() === '')) {
      delete data[field];
    }
  }

  // Validate Student schema & check duplicate BEFORE creating a User doc (prevents orphan Users)
  const probePayload = { ...data };
  delete probePayload.password;
  const probeStudent = new Student(probePayload);
  await probeStudent.validate();

  const dupConditions = [];
  if (probeStudent.studentCode) dupConditions.push({ studentCode: probeStudent.studentCode });
  if (probeStudent.email) dupConditions.push({ email: probeStudent.email });
  if (dupConditions.length > 0) {
    const dupStudent = await Student.findOne({ $or: dupConditions });
    if (dupStudent) {
      throw createHttpError(409, 'Mã sinh viên hoặc email đã tồn tại trong hệ thống!', 'DUPLICATE_STUDENT');
    }
  }

  const studentEmail = data.email?.toLowerCase().trim();
  const passwordToSet = data.password && data.password.trim()
    ? data.password.trim()
    : crypto.randomBytes(12).toString('base64url');

  if (studentEmail) {
    let studentRole = await Role.findOne({ name: { $regex: /^student$/i } });
    let existingUser = await User.findOne({ email: studentEmail }).populate('role', 'name permissions');
    if (!existingUser) {
      const salt = await bcrypt.genSalt(10);
      const hashedPassword = await bcrypt.hash(passwordToSet, salt);
      const studentUser = await User.create({
        fullName: data.fullName,
        email: studentEmail,
        password: hashedPassword,
        role: studentRole ? studentRole._id : null,
        roles: studentRole ? [studentRole._id] : [],
        department: 'student',
        status: 'active'
      });
      data.userId = studentUser._id;
    } else {
      if (await isNonStudentUser(existingUser)) {
        const err = new Error('Email đã thuộc tài khoản cán bộ/quản trị viên; không thể gán hoặc đổi mật khẩu qua hồ sơ sinh viên.');
        err.status = 409;
        throw err;
      }
      data.userId = existingUser._id;
    }
  }
  delete data.password;

  const student = await Student.create(data);

  // Nếu có gán lớp học trực tiếp lúc tạo, thêm sinh viên vào danh sách lớp
  if (student.class) {
    await Class.findByIdAndUpdate(student.class, {
      $addToSet: { students: student._id }
    });
  }

  return student;
};

exports.getStudents = async (query = {}) => {
  const { limit: rawLimit = query.limit || 50, search = '', department, batch, classId, isFaceKyc, status } = query;
  const { page, limit, skip } = normalizePagination(query.page, rawLimit, {
    defaultLimit: 50,
    maxLimit: 500,
  });

  const filter = {};

  if (search && typeof search === 'string') {
    const safeSearch = escapeRegex(search.trim());
    if (safeSearch) {
      filter.$or = [
        { fullName: { $regex: safeSearch, $options: 'i' } },
        { studentCode: { $regex: safeSearch, $options: 'i' } },
        { phone: { $regex: safeSearch, $options: 'i' } },
        { email: { $regex: safeSearch, $options: 'i' } }
      ];
    }
  }

  if (department) filter.department = department;
  if (batch) filter.batch = batch;
  if (classId) filter.class = classId;
  if (isFaceKyc !== undefined && isFaceKyc !== '') {
    filter.isFaceKyc = isFaceKyc === 'true' || isFaceKyc === true;
  }
  if (status) filter.status = status;

  const isLimitAll = rawLimit === 'all';
  const numLimit = isLimitAll ? 0 : limit;
  const numSkip = isLimitAll ? 0 : skip;

  let queryBuilder = Student
    .find(filter)
    .populate('department', 'name code')
    .populate('batch', 'batchCode name academicYear')
    .populate('class', 'name code')
    .populate('userId', 'fullName email avatar isFaceRegistered')
    .sort({ createdAt: -1 });

  if (numSkip > 0) queryBuilder = queryBuilder.skip(numSkip);
  if (numLimit > 0) queryBuilder = queryBuilder.limit(numLimit);

  const students = await queryBuilder;
  const total = await Student.countDocuments(filter);

  return {
    data: students,
    total,
    page,
    limit: isLimitAll ? total : limit,
    totalPages: isLimitAll ? (total > 0 ? 1 : 0) : Math.ceil(total / limit)
  };
};

exports.getStudentById = async (id) => {
  return await Student
    .findById(id)
    .populate('department', 'name code')
    .populate('batch', 'batchCode name academicYear')
    .populate('class', 'name code')
    .populate('userId', 'fullName email avatar isFaceRegistered');
};

exports.updateStudent = async (id, rawData = {}) => {
  const data = { ...(rawData || {}) };
  for (const field of ['department', 'batch', 'class', 'birthday']) {
    if (data[field] === '' || (typeof data[field] === 'string' && data[field].trim() === '')) {
      delete data[field];
    }
  }

  const oldStudent = await Student.findById(id);
  if (!oldStudent) {
    throw createHttpError(404, 'Không tìm thấy sinh viên!', 'STUDENT_NOT_FOUND');
  }

  const dupConditions = [];
  if (data.studentCode) dupConditions.push({ studentCode: String(data.studentCode).trim() });
  if (data.email) dupConditions.push({ email: String(data.email).trim().toLowerCase() });
  if (dupConditions.length > 0) {
    const dupStudent = await Student.findOne({ $or: dupConditions, _id: { $ne: id } });
    if (dupStudent) {
      throw createHttpError(409, 'Mã sinh viên hoặc email đã tồn tại trong hệ thống!', 'DUPLICATE_STUDENT');
    }
  }

  // Đồng bộ hoặc tạo User account khi Admin cập nhật mật khẩu/email
  const targetEmail = (data.email || oldStudent?.email)?.toLowerCase().trim();
  if (targetEmail) {
    let userDoc = await User.findOne({
      $or: [
        ...(oldStudent?.userId ? [{ _id: oldStudent.userId }] : []),
        { email: targetEmail }
      ]
    });

    if (data.password && data.password.trim()) {
      const salt = await bcrypt.genSalt(10);
      const hashedPassword = await bcrypt.hash(data.password.trim(), salt);
      if (userDoc) {
        if (await isNonStudentUser(userDoc)) {
          const err = new Error('Không thể đổi mật khẩu tài khoản cán bộ/quản trị viên qua hồ sơ sinh viên.');
          err.status = 403;
          throw err;
        }
        userDoc.password = hashedPassword;
        if (data.fullName) userDoc.fullName = data.fullName;
        if (data.email) userDoc.email = targetEmail;
        await userDoc.save();
        data.userId = userDoc._id;
      } else {
        let studentRole = await Role.findOne({ name: { $regex: /^student$/i } });
        const newUser = await User.create({
          fullName: data.fullName || oldStudent?.fullName,
          email: targetEmail,
          password: hashedPassword,
          role: studentRole ? studentRole._id : null,
          roles: studentRole ? [studentRole._id] : [],
          department: 'student',
          status: 'active'
        });
        data.userId = newUser._id;
      }
    } else if (!userDoc && targetEmail) {
      let studentRole = await Role.findOne({ name: { $regex: /^student$/i } });
      const salt = await bcrypt.genSalt(10);
      const hashedPassword = await bcrypt.hash(crypto.randomBytes(12).toString('base64url'), salt);
      const newUser = await User.create({
        fullName: data.fullName || oldStudent?.fullName,
        email: targetEmail,
        password: hashedPassword,
        role: studentRole ? studentRole._id : null,
        roles: studentRole ? [studentRole._id] : [],
        department: 'student',
        status: 'active'
      });
      data.userId = newUser._id;
    } else if (userDoc) {
      if (!(await isNonStudentUser(userDoc))) {
        if (data.fullName) userDoc.fullName = data.fullName;
        if (data.email) userDoc.email = targetEmail;
        await userDoc.save();
        data.userId = userDoc._id;
      }
    }
    delete data.password;
  }

  const updatedStudent = await Student.findByIdAndUpdate(
    id,
    data,
    { returnDocument: 'after', runValidators: true }
  );

  // Đồng bộ thay đổi lớp học
  if (data.class && String(oldStudent?.class) !== String(data.class)) {
    if (oldStudent?.class) {
      await Class.findByIdAndUpdate(oldStudent.class, { $pull: { students: id } });
    }
    await Class.findByIdAndUpdate(data.class, { $addToSet: { students: id } });
  }

  return updatedStudent;
};

exports.bulkCreateStudentAccounts = async () => {
  const students = await Student.find({});
  let studentRole = await Role.findOne({ name: { $regex: /^student$/i } });
  const salt = await bcrypt.genSalt(10);
  const defaultHash = await bcrypt.hash('123456', salt);

  let createdCount = 0;
  let linkedCount = 0;

  for (const st of students) {
    if (!st.email) continue;
    const email = st.email.toLowerCase().trim();
    let user = await User.findOne({ email });

    if (!user) {
      user = await User.create({
        fullName: st.fullName,
        email,
        password: defaultHash,
        role: studentRole ? studentRole._id : null,
        roles: studentRole ? [studentRole._id] : [],
        department: 'student',
        status: 'active'
      });
      createdCount++;
    }

    if (!st.userId || String(st.userId) !== String(user._id)) {
      st.userId = user._id;
      await st.save();
      linkedCount++;
    }
  }

  return { total: students.length, createdCount, linkedCount, defaultPassword: '123456' };
};

exports.deleteStudent = async (id) => {
  const student = await Student.findById(id);
  if (!student) {
    throw createHttpError(404, 'Không tìm thấy sinh viên!', 'STUDENT_NOT_FOUND');
  }
  const examRecordCount = canQueryModel(ExamStudent, 'countDocuments')
    ? await ExamStudent.countDocuments({ student: id })
    : 0;
  if (examRecordCount > 0) {
    throw createHttpError(
      409,
      `Không thể xóa hồ sơ sinh viên đã có dữ liệu tham gia ${examRecordCount} ca thi trong hệ thống khảo thí!`,
      'STUDENT_IN_USE'
    );
  }
  if (student?.class) {
    await Class.findByIdAndUpdate(student.class, { $pull: { students: id } });
  }
  return await Student.findByIdAndDelete(id);
};