const mongoose = require('mongoose');
const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const ExamViolation = require('../models/examViolation.model');

const ADMIN_ROLES = new Set(['admin', 'superadmin', 'system_admin', 'administrator']);
const INSPECTOR_ROLES = new Set(['inspector', 'thanh_tra']);
const WRITABLE_STAFF_OR_ADMIN_ROLES = new Set([
  'admin',
  'superadmin',
  'system_admin',
  'administrator',
  'teacher',
  'lecturer',
  'giang_vien',
  'proctor',
  'giam_thi',
  'staff',
  'academic',
  'giao_vu',
  'academic_staff',
  'dean',
  'department_head',
  'truong_khoa',
]);
const STAFF_OR_ADMIN_ROLES = new Set([
  ...WRITABLE_STAFF_OR_ADMIN_ROLES,
  ...INSPECTOR_ROLES,
]);

function extractUserRoles(user) {
  if (!user) return [];
  const raw = [];
  if (typeof user.role === 'string') raw.push(user.role);
  if (user.role && typeof user.role === 'object' && user.role.name) raw.push(user.role.name);
  if (typeof user.roleName === 'string') raw.push(user.roleName);
  if (Array.isArray(user.roles)) {
    for (const r of user.roles) {
      if (typeof r === 'string') raw.push(r);
      else if (r && r.name) raw.push(r.name);
    }
  }
  return raw.map((r) => String(r).trim().toLowerCase()).filter(Boolean);
}

function isAdminUser(user) {
  const roles = extractUserRoles(user);
  return roles.some((r) => ADMIN_ROLES.has(r));
}

function isStaffOrAdminUser(user) {
  const roles = extractUserRoles(user);
  return roles.some((r) => STAFF_OR_ADMIN_ROLES.has(r));
}

function isWritableStaffOrAdminUser(user) {
  const roles = extractUserRoles(user);
  return roles.some((r) => WRITABLE_STAFF_OR_ADMIN_ROLES.has(r));
}

function isInspectorOnlyUser(user) {
  const roles = extractUserRoles(user);
  return roles.some((r) => INSPECTOR_ROLES.has(r)) && !roles.some((r) => WRITABLE_STAFF_OR_ADMIN_ROLES.has(r));
}

function isReadOnlyHttpMethod(method) {
  return ['GET', 'HEAD', 'OPTIONS'].includes(String(method || 'GET').toUpperCase());
}

/**
 * RBAC Guard: Chặn thí sinh / người dùng không phải Cán bộ, Giảng viên hoặc Admin.
 * Riêng vai trò Thanh tra (inspector) chỉ được phép đọc (GET/HEAD/OPTIONS), bị chặn 403 trên mọi endpoint ghi.
 */
function requireStaffOrAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: 'Yêu cầu xác thực danh tính để truy cập chức năng này.'
    });
  }
  if (!isStaffOrAdminUser(req.user)) {
    return res.status(403).json({
      success: false,
      code: 'FORBIDDEN_ROLE',
      message: 'Truy cập bị từ chối: Chỉ Giảng viên, Giám thị hoặc Quản trị viên mới có quyền thực hiện.'
    });
  }
  if (!isReadOnlyHttpMethod(req.method) && isInspectorOnlyUser(req.user)) {
    return res.status(403).json({
      success: false,
      code: 'INSPECTOR_READ_ONLY',
      message: 'Vai trò Thanh tra Khảo thí chỉ có quyền giám sát đọc, không được phép thực hiện thao tác ghi hoặc can thiệp!'
    });
  }
  return next();
}

/**
 * RULE-SEC-03: Khóa quyền can thiệp phòng thi của Giám thị/Giảng viên
 * ngoài khung giờ [startTime - 15 phút, endTime + 15 phút]. Chỉ Admin được miễn trừ.
 */
async function enforceProctorTimeWindow(req, res, next) {
  try {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Chưa xác thực tài khoản.' });
    }
    if (isInspectorOnlyUser(req.user)) {
      return res.status(403).json({
        success: false,
        code: 'INSPECTOR_READ_ONLY',
        message: 'Vai trò Thanh tra Khảo thí chỉ có quyền giám sát đọc, không được phép can thiệp phòng thi!'
      });
    }
    if (isAdminUser(req.user)) {
      return next();
    }

    let session = null;
    const studentRefId =
      req.params?.examStudentId ||
      req.body?.examStudentId ||
      req.body?.sessionStudentId ||
      null;
    const violationRefId =
      req.params?.violationId ||
      req.body?.violationId ||
      null;
    const paramSessionId = req.params?.sessionId || null;
    const paramId = req.params?.id || null;

    // Ưu tiên truy vết từ bản ghi mục tiêu (student / violation) để ngăn tham số ?sessionId= giả vượt rào
    if (studentRefId) {
      const es = await ExamStudent.findById(studentRefId).populate(
        'session',
        'startTime endTime status code title proctorConfig proctor1 proctor2 inspector'
      );
      session = es?.session || null;
    } else if (violationRefId) {
      const v = await ExamViolation.findById(violationRefId).populate(
        'session',
        'startTime endTime status code title proctorConfig proctor1 proctor2 inspector'
      );
      session = v?.session || null;
    } else if (paramSessionId) {
      session = await ExamSession.findById(paramSessionId).select(
        'startTime endTime status code title proctorConfig proctor1 proctor2 inspector'
      );
    } else if (paramId) {
      session = await ExamSession.findById(paramId).select(
        'startTime endTime status code title proctorConfig proctor1 proctor2 inspector'
      );
      if (!session) {
        const es = await ExamStudent.findById(paramId).populate(
          'session',
          'startTime endTime status code title proctorConfig proctor1 proctor2 inspector'
        );
        if (es?.session) session = es.session;
      }
      if (!session) {
        const v = await ExamViolation.findById(paramId).populate(
          'session',
          'startTime endTime status code title proctorConfig proctor1 proctor2 inspector'
        );
        if (v?.session) session = v.session;
      }
    } else if (req.body?.sessionId) {
      session = await ExamSession.findById(req.body.sessionId).select(
        'startTime endTime status code title proctorConfig proctor1 proctor2 inspector'
      );
    }

    // Fail-closed: nếu tuyến can thiệp không truy ra được ca thi mục tiêu -> từ chối
    if (!session || !session.startTime || !session.endTime) {
      return res.status(404).json({
        success: false,
        code: 'PROCTOR_SESSION_NOT_FOUND',
        message: 'RULE-SEC-03: Không xác định được ca thi hợp lệ để thực hiện quyền coi thi.'
      });
    }

    // Kiểm tra phân công coi thi nếu ca thi có gán danh sách giám thị/thanh tra cụ thể
    const assignedStaff = [session.proctor1, session.proctor2, session.inspector]
      .filter(Boolean)
      .map((x) => String(typeof x === 'object' && x._id ? x._id : x));
    if (assignedStaff.length > 0) {
      const reqUserIds = new Set(
        [req.user._id, req.user.id, req.user.teacherId].filter(Boolean).map(String)
      );
      let isAssigned = assignedStaff.some((sid) => reqUserIds.has(sid));
      if (!isAssigned && req.user.email) {
        try {
          const Teacher = require('../models/teacher.model');
          const tDoc = await Teacher.findOne({
            $or: [{ userId: req.user._id }, { email: req.user.email }]
          }).select('_id').lean();
          if (tDoc && assignedStaff.includes(String(tDoc._id))) {
            isAssigned = true;
          }
        } catch (_) {}
      }
      if (!isAssigned) {
        return res.status(403).json({
          success: false,
          code: 'PROCTOR_NOT_ASSIGNED',
          message: 'RULE-SEC-03: Bạn không được phân công coi thi / thanh tra cho ca thi này.'
        });
      }
    }

    const { resolveEffectiveSessionConfig } = require('../utils/proctorConfig.helper');
    const effCfg = await resolveEffectiveSessionConfig(session);
    const rawEarly =
      effCfg.earlyCheckInMinutes !== undefined && Number.isFinite(Number(effCfg.earlyCheckInMinutes))
        ? Number(effCfg.earlyCheckInMinutes)
        : 30;
    const preMin = effCfg.enableEarlyEntryLimit !== false && rawEarly > 0 ? Math.max(15, rawEarly) : 30;
    const postMin = Math.max(15, Number(effCfg.lateLockMinutes || 15));

    const nowMs = Date.now();
    const startMs = new Date(session.startTime).getTime() - preMin * 60 * 1000;
    const endMs = new Date(session.endTime).getTime() + postMin * 60 * 1000;

    if (nowMs < startMs || nowMs > endMs) {
      return res.status(403).json({
        success: false,
        code: 'PROCTOR_WINDOW_CLOSED',
        message: `RULE-SEC-03: Cán bộ coi thi không được phép can thiệp ngoài khung giờ [startTime - ${preMin} phút, endTime + ${postMin} phút]. Liên hệ Quản trị viên nếu cần đặc cách.`
      });
    }

    return next();
  } catch (err) {
    if (err && err.name === 'CastError') {
      return res.status(400).json({
        success: false,
        code: 'INVALID_SESSION_ID',
        message: 'Mã định danh ca thi không hợp lệ!',
      });
    }
    return res.status(500).json({
      success: false,
      message: 'Lỗi kiểm tra khung giờ coi thi.'
    });
  }
}

/**
 * RBAC Guard: Chỉ cho phép Quản trị viên (Admin).
 */
function requireAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: 'Yêu cầu xác thực danh tính để truy cập chức năng này.'
    });
  }
  if (!isAdminUser(req.user)) {
    return res.status(403).json({
      success: false,
      code: 'ADMIN_ONLY',
      message: 'Truy cập bị từ chối: Chỉ Quản trị viên (Admin) mới được phép thay đổi cấu hình hệ thống.'
    });
  }
  return next();
}

/**
 * Chống IDOR: Kiểm tra req.user có phải chính chủ của examStudent hoặc là Cán bộ/Admin không.
 */
function verifyCandidateOwnership(user, examStudent, options = { allowStaff: true }) {
  if (!user || !examStudent) return false;
  if (options?.allowStaff !== false && isStaffOrAdminUser(user)) return true;

  const reqUserId = user._id ? String(user._id) : null;
  const reqEmail = user.email ? String(user.email).trim().toLowerCase() : null;
  const studentDoc = examStudent.student;

  const ownerIds = new Set(
    [
      examStudent.user ? String(examStudent.user) : null,
      studentDoc && typeof studentDoc === 'object' ? (studentDoc.user ? String(studentDoc.user) : null) : null,
      studentDoc && typeof studentDoc === 'object' ? (studentDoc.userId ? String(studentDoc.userId) : null) : null,
      studentDoc && typeof studentDoc === 'object' ? (studentDoc._id ? String(studentDoc._id) : null) : null,
      typeof studentDoc === 'string' || studentDoc?._bsontype ? String(studentDoc) : null,
    ].filter(Boolean)
  );

  if (reqUserId && ownerIds.has(reqUserId)) {
    return true;
  }

  const studentEmail =
    studentDoc && typeof studentDoc === 'object' && studentDoc.email
      ? String(studentDoc.email).trim().toLowerCase()
      : null;
  if (reqEmail && studentEmail && reqEmail === studentEmail) {
    return true;
  }

  if (user.studentCode && studentDoc && typeof studentDoc === 'object' && studentDoc.studentCode) {
    if (String(user.studentCode).trim().toUpperCase() === String(studentDoc.studentCode).trim().toUpperCase()) {
      return true;
    }
  }

  return false;
}

const EXAM_OFFICE_ROLES = new Set([
  'admin',
  'superadmin',
  'system_admin',
  'administrator',
  'academic',
  'giao_vu',
  'academic_staff',
]);

function isExamOfficeUser(user) {
  const roles = extractUserRoles(user);
  return roles.some((r) => EXAM_OFFICE_ROLES.has(r));
}

function requireExamOffice(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Chưa xác thực tài khoản.' });
  }
  if (!isExamOfficeUser(req.user)) {
    return res.status(403).json({
      success: false,
      code: 'EXAM_OFFICE_ONLY',
      message: 'Truy cập bị từ chối: Chỉ Phòng khảo thí hoặc Quản trị viên mới có quyền thực hiện thao tác này.',
    });
  }
  return next();
}

async function isUserAssignedToSession(user, session) {
  if (!user || !session) return false;
  if (isExamOfficeUser(user)) return true;

  const assignedStaff = [session.proctor1, session.proctor2, session.inspector]
    .filter(Boolean)
    .map((x) => String(typeof x === 'object' && x._id ? x._id : x));

  if (assignedStaff.length === 0) return false;

  const reqUserIds = new Set(
    [user._id, user.id, user.teacherId].filter(Boolean).map(String)
  );
  if (assignedStaff.some((sid) => reqUserIds.has(sid))) {
    return true;
  }

  if (user.email) {
    try {
      const Teacher = require('../models/teacher.model');
      const tDoc = await Teacher.findOne({
        $or: [{ userId: user._id }, { email: user.email }],
      })
        .select('_id')
        .lean();
      if (tDoc && assignedStaff.includes(String(tDoc._id))) {
        return true;
      }
    } catch (_) {}
  }

  return false;
}

/**
 * RBAC Guard cho Timeline, Biên bản & Chi tiết thí sinh:
 * - Phòng khảo thí / Admin: xem mọi ca thi.
 * - Giám thị / Thanh tra: CHỈ xem và thao tác đúng ca thi được phân công (proctor1 / proctor2 / inspector).
 * - Thí sinh / Giảng viên ngoài phân công: 403.
 */
async function requireAssignedOrExamOffice(req, res, next) {
  try {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Chưa xác thực tài khoản.' });
    }
    if (!isStaffOrAdminUser(req.user)) {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN_ROLE',
        message: 'Truy cập bị từ chối: Chỉ Cán bộ coi thi được phân công hoặc Phòng khảo thí mới có quyền truy cập.',
      });
    }
    if (!isReadOnlyHttpMethod(req.method) && isInspectorOnlyUser(req.user)) {
      return res.status(403).json({
        success: false,
        code: 'INSPECTOR_READ_ONLY',
        message: 'Vai trò Thanh tra Khảo thí chỉ có quyền xem dữ liệu, không được phép mở ca thi hoặc tạo biên bản.',
      });
    }
    const sessionId = req.params?.sessionId || req.params?.id || req.query?.sessionId || req.body?.sessionId;
    if (sessionId !== undefined && sessionId !== null && String(sessionId).trim() !== '' && !mongoose.Types.ObjectId.isValid(String(sessionId))) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_SESSION_ID',
        message: 'Mã định danh ca thi không hợp lệ!',
      });
    }
    if (isExamOfficeUser(req.user)) {
      return next();
    }

    if (!sessionId) {
      return res.status(400).json({
        success: false,
        code: 'SESSION_ID_REQUIRED',
        message: 'Thiếu mã định danh ca thi để kiểm tra quyền truy cập.',
      });
    }

    const session = await ExamSession.findById(sessionId)
      .select('proctor1 proctor2 inspector code title')
      .lean();
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi.' });
    }

    const allowed = await isUserAssignedToSession(req.user, session);
    if (!allowed) {
      return res.status(403).json({
        success: false,
        code: 'PROCTOR_NOT_ASSIGNED',
        message: 'Truy cập bị từ chối: Bạn không được phân công vào ca thi này nên không thể xem chi tiết thí sinh hoặc nhật ký ca thi.',
      });
    }

    req.authorizedSession = session;
    return next();
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi kiểm tra quyền truy cập ca thi: ' + err.message,
    });
  }
}

module.exports = {
  isAdminUser,
  isStaffOrAdminUser,
  isWritableStaffOrAdminUser,
  isInspectorOnlyUser,
  isExamOfficeUser,
  isUserAssignedToSession,
  requireStaffOrAdmin,
  requireAdmin,
  requireExamOffice,
  requireAssignedOrExamOffice,
  verifyCandidateOwnership,
  enforceProctorTimeWindow,
};
