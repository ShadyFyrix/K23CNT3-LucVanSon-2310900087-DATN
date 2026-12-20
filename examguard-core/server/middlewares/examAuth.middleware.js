const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const ExamViolation = require('../models/examViolation.model');

const ADMIN_ROLES = new Set(['admin', 'superadmin', 'system_admin', 'administrator']);
const STAFF_OR_ADMIN_ROLES = new Set([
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
  'inspector',
  'thanh_tra',
  'dean',
  'department_head',
  'truong_khoa',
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

/**
 * RBAC Guard: Chặn thí sinh / người dùng không phải Cán bộ, Giảng viên hoặc Admin.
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

module.exports = {
  isAdminUser,
  isStaffOrAdminUser,
  requireStaffOrAdmin,
  requireAdmin,
  verifyCandidateOwnership,
  enforceProctorTimeWindow,
};
