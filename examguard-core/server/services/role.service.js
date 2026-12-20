const Role = require('../models/role.model');
const User = require('../models/user.model');

// exports.getAllRoles = async () => {
//   const roles = await Role.find().sort({ createdAt: 1 });
  
//   // Đếm số lượng user cho từng role
//   const rolesWithCount = await Promise.all(roles.map(async (role) => {
//     const count = await User.countDocuments({ roles: role.name.toLowerCase() });
//     return {
//       ...role._doc,
//       userCount: count
//     };
//   }));
  
//   return rolesWithCount;
// };




exports.getAllRoles = async () => {
  // Lấy tất cả các vai trò
  const roles = await Role.find().sort({ createdAt: 1 });
  
  // Đếm số lượng user cho từng role dựa trên trường 'role' (ObjectId) trong model User
  const rolesWithCount = await Promise.all(roles.map(async (role) => {
    // ĐỔI TẠI ĐÂY: Tìm theo trường 'role' (số ít) và dùng _id để đếm
    const count = await User.countDocuments({ role: role._id }); 
    
    return {
      ...role._doc,
      userCount: count
    };
  }));
  
  return rolesWithCount;
};

exports.createRole = async (data) => {
  const payload = {
    name: data.name,
    description: data.description,
    permissions: Array.isArray(data.permissions) ? data.permissions : [],
    isSystem: false,
  };
  return await Role.create(payload);
};

exports.updateRole = async (id, data) => {
  const existing = await Role.findById(id);
  if (!existing) throw new Error('Không tìm thấy vai trò');
  const payload = {};
  if (data.description !== undefined) payload.description = data.description;
  if (Array.isArray(data.permissions)) {
    // Không cho phép gỡ quyền 'all' khỏi vai trò hệ thống admin
    if (existing.name?.toLowerCase() === 'admin' && !data.permissions.includes('all')) {
      throw new Error('Không thể gỡ toàn quyền (all) khỏi vai trò hệ thống Admin.');
    }
    payload.permissions = data.permissions;
  }
  if (!existing.isSystem && data.name) {
    payload.name = data.name;
  }
  return await Role.findByIdAndUpdate(id, { $set: payload }, { returnDocument: 'after' });
};

exports.deleteRole = async (id) => {
  const role = await Role.findById(id);
  if (role && role.isSystem) throw new Error("Không thể xóa vai trò hệ thống");
  return await Role.findByIdAndDelete(id);
};