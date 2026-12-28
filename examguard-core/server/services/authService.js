const User = require('../models/user.model');
const TokenBlacklist = require('../models/tokenBlacklist.model');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const jwtConfig = require('../configs/jwt');

function stripSensitiveUserFields(userObj) {
  if (!userObj || typeof userObj !== 'object') return userObj;
  delete userObj.password;
  delete userObj.faceAngles;
  delete userObj.faceDescriptor;
  delete userObj.faceEmbedding;
  delete userObj.faceEmbeddings;
  delete userObj.face_embedding;
  delete userObj.face_embeddings;
  delete userObj.mean_embedding;
  return userObj;
}

function aggregateRolesAndPermissions(user) {
  const permSet = new Set();
  const roleNames = [];

  if (user.role) {
    if (user.role.name) roleNames.push(user.role.name);
    if (Array.isArray(user.role.permissions)) {
      user.role.permissions.forEach((p) => permSet.add(p));
    }
  }

  if (Array.isArray(user.roles)) {
    user.roles.forEach((r) => {
      if (r && r.name && !roleNames.includes(r.name)) {
        roleNames.push(r.name);
      }
      if (r && Array.isArray(r.permissions)) {
        r.permissions.forEach((p) => permSet.add(p));
      }
    });
  }

  return {
    permissions: Array.from(permSet),
    roleNames,
    primaryRoleName: roleNames.length > 0 ? roleNames[0] : 'No Role',
  };
}

const loginUser = async (email, password) => {
  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    throw new Error('Email và mật khẩu không hợp lệ');
  }

  const normalizedEmail = email.trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail }).populate('role').populate('roles');

  if (!user) {
    throw new Error('Sai email hoặc mật khẩu');
  }

  if (user.status && user.status !== 'active') {
    const err = new Error('Tài khoản đã bị khóa hoặc chưa được kích hoạt');
    err.status = 403;
    err.code = 'ACCOUNT_LOCKED';
    throw err;
  }

  const isMatch = await bcrypt.compare(password, user.password);
  if (!isMatch) {
    throw new Error('Sai email hoặc mật khẩu');
  }

  const { permissions, roleNames, primaryRoleName } = aggregateRolesAndPermissions(user);

  const issuedAtMs = Date.now();
  const accessToken = jwt.sign(
    {
      id: user._id,
      email: user.email,
      role: primaryRoleName,
      roles: roleNames,
      permissions,
      iatMs: issuedAtMs,
    },
    jwtConfig.secret,
    { expiresIn: jwtConfig.expiresIn, algorithm: 'HS256' }
  );

  const refreshToken = jwt.sign(
    { id: user._id, userId: user._id, iatMs: issuedAtMs },
    jwtConfig.refreshSecret,
    { expiresIn: jwtConfig.refreshExpiresIn, algorithm: 'HS256' }
  );

  const userObj = stripSensitiveUserFields(user.toObject());

  return {
    user: {
      ...userObj,
      role: user.role || { name: primaryRoleName },
      roles: user.roles && user.roles.length > 0 ? user.roles : [user.role].filter(Boolean),
      roleNames,
      permissions,
    },
    accessToken,
    refreshToken,
  };
};

const registerUser = async (userData) => {
  if (
    process.env.NODE_ENV === 'production' &&
    String(process.env.ALLOW_PUBLIC_REGISTER || 'false').toLowerCase() !== 'true'
  ) {
    const err = new Error('Chức năng tự đăng ký bị vô hiệu hóa trên môi trường chính thức. Vui lòng liên hệ Phòng Đào tạo / Quản trị viên.');
    err.status = 403;
    throw err;
  }

  const { email, password, fullName } = userData || {};
  if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || password.length < 6) {
    throw new Error('Email hợp lệ và mật khẩu tối thiểu 6 ký tự là bắt buộc');
  }

  const normalizedEmail = email.trim().toLowerCase();
  const existingUser = await User.findOne({ email: normalizedEmail });

  if (existingUser) {
    throw new Error('Email này đã được sử dụng');
  }

  const salt = await bcrypt.genSalt(10);
  const hashedPassword = await bcrypt.hash(password, salt);

  // Luôn khóa cứng vai trò 'student' cho tài khoản tự đăng ký
  const Role = require('../models/role.model');
  const studentRole = await Role.findOne({ name: 'student' });

  const newUser = new User({
    email: normalizedEmail,
    password: hashedPassword,
    fullName: typeof fullName === 'string' && fullName.trim() ? fullName.trim() : normalizedEmail.split('@')[0],
    status: 'active',
    ...(studentRole ? { role: studentRole._id, roles: [studentRole._id] } : {}),
  });

  const savedUser = await newUser.save();

  return {
    _id: savedUser._id,
    email: savedUser.email,
    fullName: savedUser.fullName,
    role: savedUser.role,
  };
};

const getUserById = async (userId) => {
  const user = await User.findById(userId)
    .select('-password -faceAngles -faceDescriptor')
    .populate('role')
    .populate('roles');

  if (!user) {
    throw new Error('User không tồn tại');
  }

  const { permissions, roleNames, primaryRoleName } = aggregateRolesAndPermissions(user);
  const userObj = stripSensitiveUserFields(user.toObject());

  return {
    ...userObj,
    role: user.role || { name: primaryRoleName },
    roles: user.roles && user.roles.length > 0 ? user.roles : [user.role].filter(Boolean),
    roleNames,
    permissions,
  };
};

const refreshToken = async (token) => {
  try {
    const decoded = jwt.verify(token, jwtConfig.refreshSecret, { algorithms: ['HS256'] });
    const userId = decoded.userId || decoded.id || decoded._id;
    if (!userId) {
      throw new Error('Token payload không hợp lệ');
    }

    const user = await User.findById(userId).populate('role').populate('roles');

    if (!user) {
      throw new Error('User không tồn tại');
    }

    if (user.status && user.status !== 'active') {
      const err = new Error('Tài khoản đã bị khóa');
      err.status = 403;
      err.code = 'ACCOUNT_LOCKED';
      throw err;
    }

    // Kiểm tra TokenBlacklist để đảm bảo phiên đã bị thu hồi / đổi mật khẩu / logout không thể làm mới
    const tokenIssuedAt = decoded.iatMs
      ? new Date(decoded.iatMs)
      : (decoded.iat ? new Date(decoded.iat * 1000) : new Date(0));
    const blacklistEntry = await TokenBlacklist.findOne({
      userId: user._id,
      invalidatedBefore: { $gt: tokenIssuedAt },
    }).lean();

    if (blacklistEntry) {
      throw new Error('Phiên đăng nhập đã bị thu hồi');
    }

    const { permissions, roleNames, primaryRoleName } = aggregateRolesAndPermissions(user);

    const newAccessToken = jwt.sign(
      {
        id: user._id,
        email: user.email,
        role: primaryRoleName,
        roles: roleNames,
        permissions,
        iatMs: Date.now(),
      },
      jwtConfig.secret,
      { expiresIn: jwtConfig.expiresIn, algorithm: 'HS256' }
    );

    const userObj = stripSensitiveUserFields(user.toObject());

    return {
      accessToken: newAccessToken,
      user: {
        ...userObj,
        role: user.role || { name: primaryRoleName },
        roles: user.roles && user.roles.length > 0 ? user.roles : [user.role].filter(Boolean),
        roleNames,
        permissions,
      },
    };
  } catch (err) {
    if (err && err.status === 403) throw err;
    throw new Error('Refresh Token không hợp lệ hoặc đã hết hạn');
  }
};

module.exports = {
  registerUser,
  loginUser,
  getUserById,
  refreshToken,
  stripSensitiveUserFields,
};
