const mongoose = require('mongoose');
const Teacher = require('../models/teacher.model');
const User = require('../models/user.model');
const Role = require('../models/role.model');
const ClassModel = require('../models/class.model');
const ExamSession = require('../models/examSession.model');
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

const ADMIN_ROLE_NAMES = new Set(['admin', 'superadmin', 'system_admin', 'administrator']);
async function isPrivilegedUser(userDoc) {
  if (!userDoc) return false;
  const populated = userDoc.role && typeof userDoc.role === 'object'
    ? userDoc
    : await User.findById(userDoc._id).populate('role', 'name permissions');
  const rName = populated?.role?.name?.toLowerCase() || '';
  return ADMIN_ROLE_NAMES.has(rName) || (populated?.role?.permissions || []).includes('all');
}

exports.createTeacher = async (rawData = {}) => {
  const payload = { ...(rawData || {}) };

  // Xóa các trường tùy chọn rỗng để tránh CastError (birthday, department)
  if (!payload.birthday || (typeof payload.birthday === 'string' && payload.birthday.trim() === '')) {
    delete payload.birthday;
  }
  if (!payload.department || (typeof payload.department === 'string' && payload.department.trim() === '')) {
    delete payload.department;
  }

  // Validate schema Teacher & kiểm tra trùng mã/email TRƯỚC KHI tạo User (tránh User mồ côi & bản ghi trùng)
  const probePayload = { ...payload };
  delete probePayload.password;
  const probeTeacher = new Teacher(probePayload);
  await probeTeacher.validate();

  if (probeTeacher.teacherCode) {
    const dupCode = await Teacher.findOne({ teacherCode: probeTeacher.teacherCode });
    if (dupCode) {
      throw createHttpError(409, 'Mã giảng viên đã tồn tại trong hệ thống!', 'DUPLICATE_TEACHER_CODE');
    }
  }
  if (probeTeacher.email) {
    const dupEmail = await Teacher.findOne({ email: probeTeacher.email });
    if (dupEmail) {
      throw createHttpError(409, 'Email giảng viên đã tồn tại trong hệ thống!', 'DUPLICATE_TEACHER_EMAIL');
    }
  }

  const teacherEmail = payload.email?.toLowerCase().trim();
  const passwordToSet = payload.password && payload.password.trim()
    ? payload.password.trim()
    : crypto.randomBytes(12).toString('base64url');

  if (teacherEmail) {
    let teacherRole = await Role.findOne({ name: { $regex: /^teacher$/i } });
    if (!teacherRole) {
      teacherRole = await Role.findOne({ code: 'teacher' });
    }
    let existingUser = await User.findOne({ email: teacherEmail }).populate('role', 'name permissions');
    if (!existingUser) {
      const salt = await bcrypt.genSalt(10);
      const hashedPassword = await bcrypt.hash(passwordToSet, salt);
      const teacherUser = await User.create({
        fullName: payload.fullName || payload.name,
        email: teacherEmail,
        password: hashedPassword,
        role: teacherRole ? teacherRole._id : null,
        roles: teacherRole ? [teacherRole._id] : [],
        department: payload.department || 'Giảng viên',
        status: 'active'
      });
      payload.userId = teacherUser._id;
    } else {
      // Tuyệt đối không ghi đè mật khẩu tài khoản đã tồn tại (ngăn chiếm quyền Admin qua trùng email)
      if (await isPrivilegedUser(existingUser)) {
        const err = new Error('Email đã thuộc tài khoản Quản trị hệ thống; không thể liên kết hoặc đổi mật khẩu qua hồ sơ giảng viên.');
        err.status = 409;
        throw err;
      }
      payload.userId = existingUser._id;
    }
  }
  delete payload.password;

  return await Teacher.create(payload);
};

exports.getTeachers = async (query = {}) => {
  const { limit: rawLimit = 20, search = '' } = query;
  const { page, limit, skip } = normalizePagination(query.page, rawLimit, {
    defaultLimit: 20,
    maxLimit: 200,
  });
  const filter = {};

  if (search && typeof search === 'string' && search.trim()) {
    const safePattern = escapeRegex(search.trim());
    if (safePattern) {
      const safeRegex = { $regex: safePattern, $options: 'i' };
      filter.$or = [
        { fullName: safeRegex },
        { teacherCode: safeRegex },
        { email: safeRegex },
        { specialization: safeRegex }
      ];
    }
  }

  const queryBuilder = Teacher.find(filter)
    .select('-faceEmbedding -faceAngles')
    .populate('userId', 'fullName email avatar status isFaceRegistered')
    .populate('department')
    .sort({ createdAt: -1 });

  if (rawLimit !== 'all') {
    queryBuilder.skip(skip).limit(limit);
  }

  const teachers = await queryBuilder;
  const total = await Teacher.countDocuments(filter);

  return {
    data: teachers,
    total,
    page,
    limit: rawLimit === 'all' ? total : limit,
    totalPages: rawLimit === 'all' ? (total > 0 ? 1 : 0) : Math.ceil(total / limit)
  };
};

exports.getTeacherById = async (id) => {
  return await Teacher.findById(id)
    .select('-faceEmbedding -faceAngles')
    .populate('userId', 'fullName email avatar status isFaceRegistered')
    .populate('department');
};

exports.updateTeacher = async (id, rawData = {}) => {
  const payload = { ...(rawData || {}) };

  if (payload.teacherCode === '' || (typeof payload.teacherCode === 'string' && payload.teacherCode.trim() === '')) {
    delete payload.teacherCode;
  }
  if (payload.birthday === '' || (typeof payload.birthday === 'string' && payload.birthday.trim() === '')) {
    delete payload.birthday;
  }
  if (payload.department === '' || (typeof payload.department === 'string' && payload.department.trim() === '')) {
    delete payload.department;
  }

  const teacher = await Teacher.findById(id);
  if (!teacher) {
    throw createHttpError(404, 'Không tìm thấy giảng viên!', 'TEACHER_NOT_FOUND');
  }

  if (payload.teacherCode) {
    const dupCode = await Teacher.findOne({ teacherCode: String(payload.teacherCode).trim(), _id: { $ne: id } });
    if (dupCode) {
      throw createHttpError(409, 'Mã giảng viên đã tồn tại trong hệ thống!', 'DUPLICATE_TEACHER_CODE');
    }
  }
  if (payload.email) {
    const dupEmail = await Teacher.findOne({ email: String(payload.email).trim().toLowerCase(), _id: { $ne: id } });
    if (dupEmail) {
      throw createHttpError(409, 'Email giảng viên đã tồn tại trong hệ thống!', 'DUPLICATE_TEACHER_EMAIL');
    }
  }

  // Nếu Admin đổi mật khẩu hoặc cấp tài khoản
  if (payload.password && payload.password.trim()) {
    let teacherRole = await Role.findOne({ name: { $regex: /^teacher$/i } });
    if (!teacherRole) teacherRole = await Role.findOne({ code: 'teacher' });

    let user = null;
    if (teacher.userId) {
      user = await User.findById(teacher.userId);
    }
    if (!user && (payload.email || teacher.email)) {
      user = await User.findOne({ email: (payload.email || teacher.email).toLowerCase().trim() });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(payload.password.trim(), salt);

    if (user) {
      if (await isPrivilegedUser(user)) {
        const err = new Error('Không thể đổi mật khẩu tài khoản Quản trị hệ thống qua hồ sơ giảng viên.');
        err.status = 403;
        throw err;
      }
      user.password = hashedPassword;
      if (!user.role && teacherRole) user.role = teacherRole._id;
      await user.save();
      payload.userId = user._id;
    } else {
      const emailToUse = (payload.email || teacher.email).toLowerCase().trim();
      const newUser = await User.create({
        fullName: payload.fullName || teacher.fullName,
        email: emailToUse,
        password: hashedPassword,
        role: teacherRole ? teacherRole._id : null,
        roles: teacherRole ? [teacherRole._id] : [],
        department: 'Giảng viên',
        status: 'active'
      });
      payload.userId = newUser._id;
    }
  }

  return await Teacher.findByIdAndUpdate(
    id,
    payload,
    { returnDocument: 'after', runValidators: true }
  );
};

exports.deleteTeacher = async (id) => {
  const teacher = canQueryModel(Teacher, 'findById') ? await Teacher.findById(id) : null;
  if (canQueryModel(Teacher, 'findById') && !teacher) {
    throw createHttpError(404, 'Không tìm thấy giảng viên!', 'TEACHER_NOT_FOUND');
  }

  const refIds = [teacher?._id || id, teacher?.userId].filter(Boolean);
  const [classCount, sessionCount] = await Promise.all([
    canQueryModel(ClassModel, 'countDocuments')
      ? ClassModel.countDocuments({ $or: [{ teacher: { $in: refIds } }, { advisor: { $in: refIds } }] })
      : 0,
    canQueryModel(ExamSession, 'countDocuments')
      ? ExamSession.countDocuments({
          $or: [
            { proctor1: { $in: refIds } },
            { proctor2: { $in: refIds } },
            { inspector: { $in: refIds } }
          ]
        })
      : 0,
  ]);

  const reasons = [];
  if (classCount > 0) reasons.push(`${classCount} lớp học`);
  if (sessionCount > 0) reasons.push(`${sessionCount} ca thi`);
  if (reasons.length > 0) {
    throw createHttpError(
      409,
      `Không thể xóa giảng viên đang phụ trách hoặc được phân công trong ${reasons.join(' và ')}!`,
      'TEACHER_IN_USE'
    );
  }

  const deleted = await Teacher.findByIdAndDelete(id);
  if (!deleted) {
    throw createHttpError(404, 'Không tìm thấy giảng viên!', 'TEACHER_NOT_FOUND');
  }
  return deleted;
};

exports.bulkCreateTeacherAccounts = async () => {
  let teacherRole = await Role.findOne({ name: { $regex: /^teacher$/i } });
  if (!teacherRole) teacherRole = await Role.findOne({ code: 'teacher' });

  const teachers = await Teacher.find();
  let createdCount = 0;
  let linkedCount = 0;

  for (const t of teachers) {
    let user = null;
    if (t.userId) {
      user = await User.findById(t.userId);
    }
    if (!user && t.email) {
      user = await User.findOne({ email: t.email.toLowerCase().trim() });
    }

    if (!user && t.email) {
      const salt = await bcrypt.genSalt(10);
      const hashedPassword = await bcrypt.hash('123456', salt);
      user = await User.create({
        fullName: t.fullName || t.name,
        email: t.email.toLowerCase().trim(),
        password: hashedPassword,
        role: teacherRole ? teacherRole._id : null,
        roles: teacherRole ? [teacherRole._id] : [],
        department: 'Giảng viên',
        status: 'active'
      });
      t.userId = user._id;
      await t.save();
      createdCount++;
    } else if (user) {
      if (!t.userId || t.userId.toString() !== user._id.toString()) {
        t.userId = user._id;
        await t.save();
        linkedCount++;
      }
    }
  }

  return {
    totalTeachers: teachers.length,
    createdAccounts: createdCount,
    linkedAccounts: linkedCount,
    defaultPassword: '123456'
  };
};