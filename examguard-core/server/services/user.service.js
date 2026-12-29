const mongoose = require('mongoose');
const User = require('../models/user.model');
const Role = require('../models/role.model');
const Student = require('../models/student.model');
const Teacher = require('../models/teacher.model');
const ExamSession = require('../models/examSession.model');
const Department = require('../models/department.model');
const Campus = require('../models/campus.model');
const bcrypt = require('bcryptjs');
const { escapeRegex, normalizePagination } = require('../configs/envValidator');
const { createHttpError } = require('../utils/httpError.helper');

function canQueryModel(Model, method = 'countDocuments') {
  return Boolean(
    Model &&
      typeof Model[method] === 'function' &&
      (mongoose.connection.readyState === 1 || Model[method] !== mongoose.Model[method])
  );
}

const ALLOWED_USER_FIELDS = [
  'fullName', 'email', 'password', 'phone', 'avatar', 'department',
  'status', 'role', 'roles', 'studentCode', 'teacherCode', 'employee_id',
];

function pickAllowedUserFields(raw = {}) {
  const out = {};
  for (const k of ALLOWED_USER_FIELDS) {
    if (raw[k] !== undefined) out[k] = raw[k];
  }
  return out;
}

const resolveRoleIds = async (rolesInput, singleRoleInput) => {
  let rawList = [];

  const parseItem = (val) => {
    if (!val) return [];
    if (Array.isArray(val)) return val;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        try {
          const jsonStr = trimmed.replace(/'/g, '"');
          const parsed = JSON.parse(jsonStr);
          if (Array.isArray(parsed)) return parsed;
        } catch (_) {
          return trimmed.slice(1, -1).split(',').map(s => s.replace(/['"]/g, '').trim()).filter(Boolean);
        }
      }
      return [trimmed];
    }
    return [val];
  };

  rawList = [...parseItem(rolesInput), ...parseItem(singleRoleInput)].filter(Boolean);

  if (rawList.length === 0) return { roles: [], role: undefined };

  const allRoles = await Role.find({});
  const roleMapByName = new Map();
  for (const r of allRoles) {
    roleMapByName.set(r.name.toLowerCase(), r._id);
  }

  const resolvedIds = [];
  for (let item of rawList) {
    if (typeof item === 'object' && item._id) {
      item = item._id;
    }
    const str = String(item).replace(/[\[\]'"`]/g, '').trim();
    if (/^[0-9a-fA-F]{24}$/.test(str)) {
      resolvedIds.push(new mongoose.Types.ObjectId(str));
    } else if (roleMapByName.has(str.toLowerCase())) {
      resolvedIds.push(roleMapByName.get(str.toLowerCase()));
    }
  }

  const uniqueIds = Array.from(new Set(resolvedIds.map(id => String(id))))
    .map(id => new mongoose.Types.ObjectId(id));

  return {
    roles: uniqueIds,
    role: uniqueIds.length > 0 ? uniqueIds[0] : undefined
  };
};

exports.createUser = async (rawData = {}) => {
  const data = pickAllowedUserFields(rawData || {});
  const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw createHttpError(400, 'Email không hợp lệ hoặc bị bỏ trống!', 'INVALID_EMAIL');
  }
  if (typeof data.password !== 'string' || data.password.trim() === '') {
    throw createHttpError(400, 'Mật khẩu là bắt buộc!', 'PASSWORD_REQUIRED');
  }
  data.email = email;

  const existing = await User.findOne({ email: data.email });

  if (existing) {
    throw createHttpError(409, 'Email đã tồn tại trong hệ thống', 'DUPLICATE_EMAIL');
  }

  const salt = await bcrypt.genSalt(10);
  data.password = await bcrypt.hash(data.password, salt);

  // Xử lý chuẩn hóa và đồng bộ roles
  if (data.roles || data.role) {
    const resolved = await resolveRoleIds(data.roles, data.role);
    data.roles = resolved.roles;
    if (resolved.role) data.role = resolved.role;
  }

  const newDoc = await User.create(data);
  return await User.findById(newDoc._id)
    .populate('role', 'name description permissions')
    .populate('roles', 'name description permissions')
    .select('-password -faceAngles -faceDescriptor');
};

exports.getUsers = async (query = {}) => {
  const { search = '' } = query;
  const { page, limit, skip } = normalizePagination(query.page, query.limit, {
    defaultLimit: 1000,
    maxLimit: 1000,
  });
  const filter = {};

  if (search && typeof search === 'string') {
    const safeSearch = escapeRegex(search.trim());
    if (safeSearch) {
      filter.$or = [
        { fullName: { $regex: safeSearch, $options: 'i' } },
        { email: { $regex: safeSearch, $options: 'i' } }
      ];
    }
  }

  const users = await User
    .find(filter)
    .populate('role', 'name description permissions')
    .populate('roles', 'name description permissions')
    .select('-password -faceAngles -faceDescriptor')
    .skip(skip)
    .limit(limit)
    .sort({ createdAt: -1 });

  const total = await User.countDocuments(filter);

  return {
    data: users,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit)
  };
};

exports.getUserById = async (id) => {
  const user = await User.findById(id)
    .populate('role', 'name description permissions')
    .populate('roles', 'name description permissions')
    .select('-password -faceAngles -faceDescriptor');
  return user;
};

exports.updateUser = async (id, rawData = {}) => {
  const data = pickAllowedUserFields(rawData || {});

  if (data.email !== undefined) {
    const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw createHttpError(400, 'Email không hợp lệ!', 'INVALID_EMAIL');
    }
    const dup = await User.findOne({ email, _id: { $ne: id } });
    if (dup) {
      throw createHttpError(409, 'Email đã tồn tại trong hệ thống', 'DUPLICATE_EMAIL');
    }
    data.email = email;
  }

  if (data.password !== undefined) {
    if (typeof data.password !== 'string') {
      throw createHttpError(400, 'Mật khẩu không hợp lệ!', 'INVALID_PASSWORD');
    }
    if (data.password.trim() === '') {
      delete data.password;
    } else {
      const salt = await bcrypt.genSalt(10);
      data.password = await bcrypt.hash(data.password, salt);
    }
  }

  // Xử lý chuẩn hóa và đồng bộ roles
  if (data.roles !== undefined || data.role !== undefined) {
    const resolved = await resolveRoleIds(data.roles, data.role);
    data.roles = resolved.roles;
    if (resolved.role) data.role = resolved.role;
  }

  const updated = await User
    .findByIdAndUpdate(id, { $set: data }, { returnDocument: 'after', runValidators: true })
    .populate('role', 'name description permissions')
    .populate('roles', 'name description permissions')
    .select('-password -faceAngles -faceDescriptor');

  if (updated) {
    try {
      const socketService = require('./socket.service');
      if (typeof socketService.syncUserSockets === 'function') {
        await socketService.syncUserSockets(id);
      }
    } catch (_) {}
  }

  return updated;
};

exports.deleteUser = async (id) => {
  const [sessionCount, studentCount, teacherCount] = await Promise.all([
    canQueryModel(ExamSession, 'countDocuments')
      ? ExamSession.countDocuments({ $or: [{ proctor1: id }, { proctor2: id }, { inspector: id }] })
      : 0,
    canQueryModel(Student, 'countDocuments') ? Student.countDocuments({ userId: id }) : 0,
    canQueryModel(Teacher, 'countDocuments') ? Teacher.countDocuments({ userId: id }) : 0,
  ]);

  if (sessionCount > 0) {
    throw createHttpError(
      409,
      `Không thể xóa tài khoản đang được phân công coi thi / thanh tra trong ${sessionCount} ca thi!`,
      'USER_IN_USE'
    );
  }
  if (studentCount > 0 || teacherCount > 0) {
    const linkedParts = [];
    if (studentCount > 0) linkedParts.push(`${studentCount} hồ sơ sinh viên`);
    if (teacherCount > 0) linkedParts.push(`${teacherCount} hồ sơ giảng viên`);
    throw createHttpError(
      409,
      `Không thể xóa tài khoản đang liên kết với ${linkedParts.join(' và ')}! Vui lòng xóa hoặc gỡ hồ sơ đào tạo trước.`,
      'USER_LINKED_PROFILE'
    );
  }

  const deleted = await User.findByIdAndDelete(id);
  if (deleted) {
    try {
      if (canQueryModel(Department, 'updateMany')) {
        await Department.updateMany({ head: id }, { $unset: { head: 1 } });
        await Department.updateMany({ members: id }, { $pull: { members: id } });
      }
      if (canQueryModel(Campus, 'updateMany')) {
        await Campus.updateMany({ manager: id }, { $unset: { manager: 1 } });
      }
    } catch (_) {}
    try {
      const socketService = require('./socket.service');
      if (typeof socketService.disconnectUserSockets === 'function') {
        socketService.disconnectUserSockets(id, 'USER_DELETED');
      }
    } catch (_) {}
  }
  return deleted;
};

// Đăng ký hoặc cập nhật dữ liệu khuôn mặt
exports.registerFace = async (id, faceData) => {
  const { facePhoto, faceAngles, faceAnglePhotos, faceDescriptor } = faceData;
  const updateFields = {
    isFaceRegistered: true,
    faceRegisteredAt: new Date()
  };

  // Lưu vector 5 góc khuôn mặt (512D) vào trường faceAngles
  if (faceAngles && typeof faceAngles === 'object') {
    const isVectorObject = Object.values(faceAngles).some(v => Array.isArray(v) && v.length > 0 && typeof v[0] === 'number');
    if (isVectorObject) {
      updateFields.faceAngles = {
        straight: Array.isArray(faceAngles.straight) ? faceAngles.straight : [],
        left: Array.isArray(faceAngles.left) ? faceAngles.left : [],
        right: Array.isArray(faceAngles.right) ? faceAngles.right : [],
        up: Array.isArray(faceAngles.up) ? faceAngles.up : [],
        down: Array.isArray(faceAngles.down) ? faceAngles.down : [],
      };
    } else {
      // Nếu là chuỗi URL ảnh, chuyển sang lưu vào faceAnglePhotos để tránh hỏng trường vector
      updateFields.faceAnglePhotos = faceAngles;
    }
  }

  if (faceAnglePhotos && typeof faceAnglePhotos === 'object') {
    updateFields.faceAnglePhotos = faceAnglePhotos;
  }

  if (facePhoto) {
    updateFields.facePhoto = facePhoto;
  }

  if (faceDescriptor && Array.isArray(faceDescriptor)) {
    updateFields.faceDescriptor = faceDescriptor;
  }

  const updated = await User.findByIdAndUpdate(
    id,
    { $set: updateFields },
    { returnDocument: 'after' }
  )
    .populate('role', 'name description permissions')
    .populate('roles', 'name description permissions')
    .select('-password');
  return updated;
};

// Xóa dữ liệu khuôn mặt (Hủy đăng ký đồng bộ trên User, Student và Teacher)
exports.deleteFace = async (id) => {
  const idStr = String(id || '').trim();
  const isOid = mongoose.Types.ObjectId.isValid(idStr);

  let targetUser = isOid && canQueryModel(User, 'findById') ? await User.findById(idStr) : null;
  let targetStudent =
    isOid && canQueryModel(Student, 'findOne')
      ? await Student.findOne({ $or: [{ _id: idStr }, { userId: idStr }] })
      : null;
  let targetTeacher =
    isOid && canQueryModel(Teacher, 'findOne')
      ? await Teacher.findOne({ $or: [{ _id: idStr }, { userId: idStr }] })
      : null;

  // Cross-link: nếu gọi từ Student._id hoặc Teacher._id thì truy ngược sang User tương ứng
  if (!targetUser && (targetStudent || targetTeacher) && canQueryModel(User, 'findOne')) {
    const linkedUserId = targetStudent?.userId || targetTeacher?.userId;
    const linkedEmail = String(targetStudent?.email || targetTeacher?.email || '').trim().toLowerCase();
    const userOr = [];
    if (linkedUserId && mongoose.Types.ObjectId.isValid(String(linkedUserId))) {
      userOr.push({ _id: linkedUserId });
    }
    if (linkedEmail) userOr.push({ email: linkedEmail });
    if (userOr.length > 0) {
      targetUser = await User.findOne({ $or: userOr });
    }
  }

  // Cross-link ngược: nếu gọi từ User._id thì truy sang Student / Teacher tương ứng
  if (targetUser && !targetStudent && canQueryModel(Student, 'findOne')) {
    const stOr = [{ userId: targetUser._id }];
    if (targetUser.email) stOr.push({ email: String(targetUser.email).trim().toLowerCase() });
    targetStudent = await Student.findOne({ $or: stOr });
  }
  if (targetUser && !targetTeacher && canQueryModel(Teacher, 'findOne')) {
    const tcOr = [{ userId: targetUser._id }];
    if (targetUser.email) tcOr.push({ email: String(targetUser.email).trim().toLowerCase() });
    targetTeacher = await Teacher.findOne({ $or: tcOr });
  }

  if (!targetUser && !targetStudent && !targetTeacher) {
    throw createHttpError(
      404,
      'Không tìm thấy hồ sơ người dùng để xóa dữ liệu khuôn mặt!',
      'FACE_PROFILE_NOT_FOUND'
    );
  }

  let updatedUser = null;
  if (targetUser && canQueryModel(User, 'findByIdAndUpdate')) {
    const q = User.findByIdAndUpdate(
      targetUser._id,
      {
        $set: {
          isFaceRegistered: false,
          faceRegisteredAt: null,
          facePhoto: '',
          faceAngles: { straight: [], left: [], right: [], up: [], down: [] },
          faceAnglePhotos: { straight: '', left: '', right: '', up: '', down: '' },
          faceDescriptor: []
        }
      },
      { returnDocument: 'after' }
    );
    updatedUser = typeof q?.populate === 'function'
      ? await q
          .populate('role', 'name description permissions')
          .populate('roles', 'name description permissions')
          .select('-password')
      : await q;
  }

  let updatedStudent = null;
  if (targetStudent && canQueryModel(Student, 'findByIdAndUpdate')) {
    updatedStudent = await Student.findByIdAndUpdate(
      targetStudent._id,
      {
        $set: {
          isFaceKyc: false,
          faceEmbedding: [],
          facePhoto: '',
          faceUpdatedAt: null
        }
      },
      { returnDocument: 'after' }
    );
  }

  let updatedTeacher = null;
  if (targetTeacher && canQueryModel(Teacher, 'findByIdAndUpdate')) {
    updatedTeacher = await Teacher.findByIdAndUpdate(
      targetTeacher._id,
      {
        $set: {
          isFaceKyc: false,
          faceEmbedding: [],
          facePhoto: '',
          faceUpdatedAt: null
        }
      },
      { returnDocument: 'after' }
    );
  }

  const aliases = Array.from(
    new Set(
      [
        idStr,
        targetUser?._id,
        targetUser?.email,
        targetStudent?._id,
        targetStudent?.studentCode,
        targetStudent?.email,
        targetTeacher?._id,
        targetTeacher?.teacherCode,
        targetTeacher?.email
      ]
        .filter(Boolean)
        .map(String)
    )
  );

  return {
    user: updatedUser,
    student: updatedStudent,
    teacher: updatedTeacher,
    aliases
  };
};