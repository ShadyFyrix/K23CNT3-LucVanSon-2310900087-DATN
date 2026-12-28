const mongoose = require('mongoose');
const Role = require('../models/role.model');
const User = require('../models/user.model');
const { createHttpError } = require('../utils/httpError.helper');

const CORE_SYSTEM_ROLE_NAMES = new Set(['admin', 'academic', 'teacher', 'inspector', 'student']);

function canQueryModel(Model, method = 'countDocuments') {
  return Boolean(
    Model &&
      typeof Model[method] === 'function' &&
      (mongoose.connection.readyState === 1 || Model[method] !== mongoose.Model[method])
  );
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

exports.CORE_SYSTEM_ROLE_NAMES = CORE_SYSTEM_ROLE_NAMES;

exports.getAllRoles = async () => {
  const roles = await Role.find().sort({ createdAt: 1 });

  const rolesWithCount = await Promise.all(
    roles.map(async (role) => {
      const count = await User.countDocuments({ $or: [{ role: role._id }, { roles: role._id }] });
      return {
        ...role._doc,
        userCount: count,
      };
    })
  );

  return rolesWithCount;
};

exports.createRole = async (data = {}) => {
  const safeData = data || {};
  const name = typeof safeData.name === 'string' ? safeData.name.trim() : '';
  if (!name) {
    throw createHttpError(400, 'Tên vai trò không được để trống!', 'ROLE_NAME_REQUIRED');
  }

  const existing = await Role.findOne({ name: { $regex: new RegExp(`^${escapeRegExp(name)}$`, 'i') } });
  if (existing) {
    throw createHttpError(409, 'Vai trò đã tồn tại trong hệ thống!', 'DUPLICATE_ROLE');
  }

  const payload = {
    name,
    description: safeData.description || '',
    permissions: Array.isArray(safeData.permissions) ? safeData.permissions : [],
    isSystem: false,
  };
  return await Role.create(payload);
};

exports.updateRole = async (id, data = {}) => {
  if (!id || !mongoose.Types.ObjectId.isValid(String(id))) {
    throw createHttpError(400, 'ID vai trò không hợp lệ!', 'INVALID_ROLE_ID');
  }

  const safeData = data || {};
  const existing = await Role.findById(id);
  if (!existing) {
    throw createHttpError(404, 'Không tìm thấy vai trò', 'ROLE_NOT_FOUND');
  }

  const existingLower = String(existing.name || '').trim().toLowerCase();
  const isProtected = Boolean(existing.isSystem) || CORE_SYSTEM_ROLE_NAMES.has(existingLower);

  const payload = {};
  if (safeData.description !== undefined) payload.description = safeData.description;
  if (Array.isArray(safeData.permissions)) {
    if (existingLower === 'admin' && !safeData.permissions.includes('all')) {
      throw createHttpError(400, 'Không thể gỡ toàn quyền (all) khỏi vai trò hệ thống Admin.', 'ADMIN_ALL_REQUIRED');
    }
    payload.permissions = safeData.permissions;
  }
  if (!isProtected && safeData.name) {
    payload.name = String(safeData.name).trim();
  }
  return await Role.findByIdAndUpdate(id, { $set: payload }, { returnDocument: 'after' });
};

exports.deleteRole = async (id) => {
  if (!id || !mongoose.Types.ObjectId.isValid(String(id))) {
    throw createHttpError(400, 'ID vai trò không hợp lệ!', 'INVALID_ROLE_ID');
  }

  const role = await Role.findById(id);
  if (!role) {
    throw createHttpError(404, 'Không tìm thấy vai trò!', 'ROLE_NOT_FOUND');
  }

  const roleNameLower = String(role.name || '').trim().toLowerCase();
  if (role.isSystem || CORE_SYSTEM_ROLE_NAMES.has(roleNameLower)) {
    throw createHttpError(403, 'Không thể xóa vai trò hệ thống!', 'SYSTEM_ROLE_PROTECTED');
  }

  const assignedUserCount = canQueryModel(User, 'countDocuments')
    ? await User.countDocuments({ $or: [{ role: id }, { roles: id }] })
    : 0;
  if (assignedUserCount > 0) {
    throw createHttpError(
      409,
      `Không thể xóa vai trò "${role.name}" đang được gán cho ${assignedUserCount} tài khoản người dùng! Vui lòng chuyển vai trò cho các tài khoản liên quan trước.`,
      'ROLE_IN_USE'
    );
  }

  return await Role.findByIdAndDelete(id);
};
