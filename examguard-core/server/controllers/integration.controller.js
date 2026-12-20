const mongoose = require('mongoose');
const Department = require('../models/department.model');
const AcademicBatch = require('../models/academicBatch.model');
const ClassModel = require('../models/class.model');
const Course = require('../models/course.model');
const Student = require('../models/student.model');
const Teacher = require('../models/teacher.model');
const Campus = require('../models/campus.model');
const ExamRoom = require('../models/examRoom.model');
const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const ExamSubmission = require('../models/examSubmission.model');
const ExamViolation = require('../models/examViolation.model');
const {
  dispatchMasterEvent,
  getRecentDeliveries,
  getWebhookConfig
} = require('../services/masterWebhook.service');
const { maskStreamUrl } = require('../configs/envValidator');

function sanitizeIntegrationRoom(room) {
  if (!room) return room;
  const copy = { ...room };
  if (copy.rtspCameraUrl) copy.rtspCameraUrl = maskStreamUrl(copy.rtspCameraUrl);
  if (Array.isArray(copy.cameras)) {
    copy.cameras = copy.cameras.map((cam) => ({
      ...cam,
      streamUrl: cam.streamUrl ? maskStreamUrl(cam.streamUrl) : cam.streamUrl
    }));
  }
  return copy;
}

// =========================================================================
// HELPERS
// =========================================================================

function parsePagination(query, defaultLimit = 50, maxLimit = 500) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.max(1, Math.min(maxLimit, parseInt(query.limit, 10) || defaultLimit));
  const skip = (page - 1) * limit;
  return { page, limit, skip };
}

function parseDateSafe(val) {
  if (!val) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

function toGradeLetter(score) {
  if (score === null || score === undefined || Number.isNaN(Number(score))) return null;
  const s = Number(score);
  if (s >= 8.5) return 'A';
  if (s >= 7.0) return 'B';
  if (s >= 5.5) return 'C';
  if (s >= 4.0) return 'D';
  return 'F';
}

function computeFinalScore(examStudent) {
  if (examStudent.officialScore !== null && examStudent.officialScore !== undefined) {
    return Number(examStudent.officialScore);
  }
  if (examStudent.adjustedScore !== null && examStudent.adjustedScore !== undefined) {
    return Number(examStudent.adjustedScore);
  }
  if (examStudent.autoGradeScore !== null && examStudent.autoGradeScore !== undefined) {
    return Number(examStudent.autoGradeScore);
  }
  return null;
}

function buildUpdatedFilter(query, field = 'updatedAt') {
  const since = parseDateSafe(query.updatedSince);
  const from = parseDateSafe(query.from);
  const to = parseDateSafe(query.to);
  const cond = {};
  if (since) cond.$gte = since;
  if (from) cond.$gte = since && since > from ? since : from;
  if (to) cond.$lte = to;
  return Object.keys(cond).length ? { [field]: cond } : {};
}

function formatGradeRecord(es, violationCountMap = new Map()) {
  const st = es.student || {};
  const sess = es.session || {};
  const course = sess.subject || {};
  const cls = st.class || {};
  const batch = st.batch || {};
  const dept = st.department || course.department || {};

  const finalScore = computeFinalScore(es);
  const passed = finalScore !== null ? finalScore >= 4.0 : null;

  return {
    examStudentId: String(es._id),
    candidateCode: es.candidateCode,
    status: es.status,
    student: {
      id: st._id ? String(st._id) : null,
      studentCode: st.studentCode || null,
      fullName: st.fullName || null,
      email: st.email || null,
      classCode: cls.code || null,
      className: cls.name || null,
      batchCode: batch.code || null,
      batchName: batch.name || null,
      departmentCode: dept.code || null,
      departmentName: dept.name || null
    },
    course: {
      id: course._id ? String(course._id) : null,
      courseCode: course.courseCode || null,
      name: course.name || null,
      credits: course.credits ?? null
    },
    session: {
      id: sess._id ? String(sess._id) : null,
      code: sess.code || null,
      title: sess.title || null,
      examType: sess.examType || null,
      startTime: sess.startTime || null,
      endTime: sess.endTime || null,
      status: sess.status || null,
      gradingStatus: sess.gradingStatus || null,
      approvedAt: sess.approvedAt || null,
      publishedAt: sess.publishedAt || null
    },
    scores: {
      autoGradeScore: es.autoGradeScore ?? null,
      adjustedScore: es.adjustedScore ?? null,
      officialScore: es.officialScore ?? null,
      finalScore,
      gradeLetter: toGradeLetter(finalScore),
      passed
    },
    integrity: {
      trustScore: es.trustScore ?? 100,
      violationCount: violationCountMap.get(String(es._id)) || 0,
      disciplinePenalty: es.disciplinePenalty || 'NONE',
      disciplineReason: es.disciplineReason || '',
      checkinFaceSimilarity: es.checkinFaceSimilarity ?? null,
      isForceCheckIn: Boolean(es.forceCheckIn?.isForced)
    },
    timestamps: {
      checkinAt: es.checkinAt || null,
      startedAt: es.startedAt || null,
      submittedAt: es.submittedAt || null,
      updatedAt: es.updatedAt || null
    }
  };
}

// =========================================================================
// 1. HEALTH & SYSTEM STATUS
// =========================================================================

exports.getIntegrationHealth = async (req, res) => {
  try {
    const mongoReady = mongoose.connection.readyState === 1;
    let mysqlReady = false;
    try {
      const { mysqlPool } = require('../configs/mysql');
      await mysqlPool.query('SELECT 1');
      mysqlReady = true;
    } catch (_) {
      mysqlReady = false;
    }

    const webhookCfg = getWebhookConfig();

    const [departments, batches, classes, courses, students, sessions, submissions] = await Promise.all([
      Department.countDocuments(),
      AcademicBatch.countDocuments(),
      ClassModel.countDocuments(),
      Course.countDocuments(),
      Student.countDocuments(),
      ExamSession.countDocuments(),
      ExamSubmission.countDocuments()
    ]);

    return res.json({
      success: true,
      service: 'examguard-ai',
      apiVersion: 'v1',
      serverTime: new Date().toISOString(),
      databases: {
        mongodb: mongoReady ? 'connected' : 'disconnected',
        mysql: mysqlReady ? 'connected' : 'disconnected'
      },
      webhook: {
        enabled: webhookCfg.enabled,
        configured: Boolean(webhookCfg.url)
      },
      counts: {
        departments,
        batches,
        classes,
        courses,
        students,
        examSessions: sessions,
        examSubmissions: submissions
      }
    });
  } catch (err) {
    console.error('[Integration] getIntegrationHealth error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =========================================================================
// 2. OVERVIEW KPI (CHO DASHBOARD HỆ THỐNG QUẢN LÝ TRƯỜNG HỌC)
// =========================================================================

exports.getOverview = async (req, res) => {
  try {
    const [
      totalDepartments,
      totalBatches,
      totalClasses,
      totalCourses,
      totalStudents,
      kycStudents,
      totalTeachers,
      sessionsByStatus,
      gradedStats,
      violationsBySeverity
    ] = await Promise.all([
      Department.countDocuments(),
      AcademicBatch.countDocuments(),
      ClassModel.countDocuments(),
      Course.countDocuments(),
      Student.countDocuments(),
      Student.countDocuments({ isFaceKyc: true }),
      Teacher.countDocuments(),
      ExamSession.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ]),
      ExamStudent.aggregate([
        {
          $project: {
            status: 1,
            trustScore: 1,
            effectiveScore: {
              $ifNull: ['$officialScore', { $ifNull: ['$adjustedScore', '$autoGradeScore'] }]
            }
          }
        },
        {
          $group: {
            _id: null,
            totalAssignments: { $sum: 1 },
            submittedCount: {
              $sum: { $cond: [{ $in: ['$status', ['SUBMITTED', 'COMPLETED']] }, 1, 0] }
            },
            absentCount: {
              $sum: { $cond: [{ $eq: ['$status', 'ABSENT'] }, 1, 0] }
            },
            suspendedCount: {
              $sum: { $cond: [{ $eq: ['$status', 'SUSPENDED'] }, 1, 0] }
            },
            gradedCount: {
              $sum: { $cond: [{ $ne: ['$effectiveScore', null] }, 1, 0] }
            },
            passedCount: {
              $sum: { $cond: [{ $gte: ['$effectiveScore', 4.0] }, 1, 0] }
            },
            avgScore: { $avg: '$effectiveScore' },
            avgTrustScore: { $avg: '$trustScore' }
          }
        }
      ]),
      ExamViolation.aggregate([
        { $match: { isDismissed: { $ne: true } } },
        { $group: { _id: '$severity', count: { $sum: 1 } } }
      ])
    ]);

    const sessionMap = {};
    for (const row of sessionsByStatus) sessionMap[row._id || 'UNKNOWN'] = row.count;

    const violationMap = {};
    let totalViolations = 0;
    for (const row of violationsBySeverity) {
      violationMap[row._id || 'UNKNOWN'] = row.count;
      totalViolations += row.count;
    }

    const g = gradedStats[0] || {};

    return res.json({
      success: true,
      serverTime: new Date().toISOString(),
      data: {
        academic: {
          departments: totalDepartments,
          batches: totalBatches,
          classes: totalClasses,
          courses: totalCourses,
          students: totalStudents,
          studentsFaceKyc: kycStudents,
          faceKycRate: totalStudents ? Number(((kycStudents / totalStudents) * 100).toFixed(2)) : 0,
          teachers: totalTeachers
        },
        exams: {
          sessionsByStatus: sessionMap,
          totalAssignments: g.totalAssignments || 0,
          submittedCount: g.submittedCount || 0,
          absentCount: g.absentCount || 0,
          suspendedCount: g.suspendedCount || 0,
          gradedCount: g.gradedCount || 0,
          passedCount: g.passedCount || 0,
          passRate: g.gradedCount ? Number(((g.passedCount / g.gradedCount) * 100).toFixed(2)) : 0,
          averageScore: g.avgScore !== null && g.avgScore !== undefined ? Number(g.avgScore.toFixed(2)) : null,
          averageTrustScore: g.avgTrustScore !== null && g.avgTrustScore !== undefined ? Number(g.avgTrustScore.toFixed(2)) : 100
        },
        proctoring: {
          totalActiveViolations: totalViolations,
          bySeverity: violationMap
        }
      }
    });
  } catch (err) {
    console.error('[Integration] getOverview error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =========================================================================
// 3. DANH MỤC ĐÀO TẠO (KHOA, KHÓA, LỚP, MÔN HỌC, SINH VIÊN, GIẢNG VIÊN)
// =========================================================================

exports.getAcademicCatalog = async (req, res) => {
  try {
    const entity = String(req.query.entity || 'all').toLowerCase();
    const { page, limit, skip } = parsePagination(req.query, 100, 500);
    const updatedFilter = buildUpdatedFilter(req.query);

    const resolveDeptId = async () => {
      if (!req.query.departmentCode) return null;
      const d = await Department.findOne({ code: String(req.query.departmentCode).toUpperCase().trim() }).select('_id');
      return d ? d._id : new mongoose.Types.ObjectId();
    };
    const resolveBatchId = async () => {
      if (!req.query.batchCode) return null;
      const b = await AcademicBatch.findOne({ code: String(req.query.batchCode).toUpperCase().trim() }).select('_id');
      return b ? b._id : new mongoose.Types.ObjectId();
    };
    const resolveClassId = async () => {
      if (!req.query.classCode) return null;
      const c = await ClassModel.findOne({ code: String(req.query.classCode).toUpperCase().trim() }).select('_id');
      return c ? c._id : new mongoose.Types.ObjectId();
    };

    const [deptId, batchId, classId] = await Promise.all([resolveDeptId(), resolveBatchId(), resolveClassId()]);

    if (entity === 'all') {
      const [departments, batches, classes, courses, campuses, rooms, studentsCount, teachersCount] = await Promise.all([
        Department.find(updatedFilter).select('code name phone description updatedAt').lean(),
        AcademicBatch.find({ ...updatedFilter, ...(deptId ? { department: deptId } : {}) })
          .populate('department', 'code name')
          .select('code name startYear endYear status department updatedAt')
          .lean(),
        ClassModel.find({
          ...updatedFilter,
          ...(deptId ? { department: deptId } : {}),
          ...(batchId ? { batch: batchId } : {})
        })
          .populate('department', 'code name')
          .populate('batch', 'code name')
          .select('code name status department batch updatedAt')
          .lean(),
        Course.find({ ...updatedFilter, ...(deptId ? { department: deptId } : {}) })
          .populate('department', 'code name')
          .select('courseCode name credits status department updatedAt')
          .lean(),
        Campus.find(updatedFilter).lean(),
        ExamRoom.find(updatedFilter).lean(),
        Student.countDocuments(updatedFilter),
        Teacher.countDocuments(updatedFilter)
      ]);

      return res.json({
        success: true,
        serverTime: new Date().toISOString(),
        data: {
          departments,
          batches,
          classes,
          courses,
          campuses,
          rooms: rooms.map(sanitizeIntegrationRoom),
          summary: {
            studentsTotal: studentsCount,
            teachersTotal: teachersCount,
            note: 'Dùng ?entity=students hoặc ?entity=teachers kèm ?page=1&limit=100 để lấy danh sách chi tiết có phân trang.'
          }
        }
      });
    }

    let items = [];
    let total = 0;

    if (entity === 'departments') {
      [items, total] = await Promise.all([
        Department.find(updatedFilter).skip(skip).limit(limit).sort({ code: 1 }).lean(),
        Department.countDocuments(updatedFilter)
      ]);
    } else if (entity === 'batches') {
      const q = { ...updatedFilter, ...(deptId ? { department: deptId } : {}) };
      [items, total] = await Promise.all([
        AcademicBatch.find(q).populate('department', 'code name').skip(skip).limit(limit).sort({ startYear: -1 }).lean(),
        AcademicBatch.countDocuments(q)
      ]);
    } else if (entity === 'classes') {
      const q = {
        ...updatedFilter,
        ...(deptId ? { department: deptId } : {}),
        ...(batchId ? { batch: batchId } : {})
      };
      [items, total] = await Promise.all([
        ClassModel.find(q)
          .populate('department', 'code name')
          .populate('batch', 'code name')
          .select('-students')
          .skip(skip)
          .limit(limit)
          .sort({ code: 1 })
          .lean(),
        ClassModel.countDocuments(q)
      ]);
    } else if (entity === 'courses') {
      const q = { ...updatedFilter, ...(deptId ? { department: deptId } : {}) };
      [items, total] = await Promise.all([
        Course.find(q).populate('department', 'code name').skip(skip).limit(limit).sort({ courseCode: 1 }).lean(),
        Course.countDocuments(q)
      ]);
    } else if (entity === 'students') {
      const q = {
        ...updatedFilter,
        ...(deptId ? { department: deptId } : {}),
        ...(batchId ? { batch: batchId } : {}),
        ...(classId ? { class: classId } : {})
      };
      [items, total] = await Promise.all([
        Student.find(q)
          .select('-faceEmbedding')
          .populate('department', 'code name')
          .populate('batch', 'code name')
          .populate('class', 'code name')
          .skip(skip)
          .limit(limit)
          .sort({ studentCode: 1 })
          .lean(),
        Student.countDocuments(q)
      ]);
    } else if (entity === 'teachers') {
      const q = { ...updatedFilter, ...(deptId ? { department: deptId } : {}) };
      [items, total] = await Promise.all([
        Teacher.find(q)
          .select('-faceEmbedding')
          .populate('department', 'code name')
          .skip(skip)
          .limit(limit)
          .lean(),
        Teacher.countDocuments(q)
      ]);
    } else if (entity === 'campuses') {
      [items, total] = await Promise.all([
        Campus.find(updatedFilter).skip(skip).limit(limit).lean(),
        Campus.countDocuments(updatedFilter)
      ]);
    } else if (entity === 'rooms') {
      const [rawRooms, roomTotal] = await Promise.all([
        ExamRoom.find(updatedFilter).skip(skip).limit(limit).lean(),
        ExamRoom.countDocuments(updatedFilter)
      ]);
      items = rawRooms.map(sanitizeIntegrationRoom);
      total = roomTotal;
    } else {
      return res.status(400).json({
        success: false,
        message: 'entity không hợp lệ. Hỗ trợ: all, departments, batches, classes, courses, students, teachers, campuses, rooms.'
      });
    }

    return res.json({
      success: true,
      serverTime: new Date().toISOString(),
      entity,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      data: items
    });
  } catch (err) {
    console.error('[Integration] getAcademicCatalog error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =========================================================================
// 4. DANH SÁCH CA THI & SĨ SỐ DỰ THI
// =========================================================================

exports.getExamSessions = async (req, res) => {
  try {
    const { page, limit, skip } = parsePagination(req.query, 50, 200);
    const filter = { ...buildUpdatedFilter(req.query) };

    if (req.query.status) filter.status = String(req.query.status).toUpperCase().trim();
    if (req.query.gradingStatus) filter.gradingStatus = String(req.query.gradingStatus).toUpperCase().trim();

    if (req.query.courseCode) {
      const course = await Course.findOne({ courseCode: String(req.query.courseCode).toUpperCase().trim() }).select('_id');
      if (!course) {
        return res.json({ success: true, serverTime: new Date().toISOString(), pagination: { page, limit, total: 0, totalPages: 0 }, data: [] });
      }
      filter.subject = course._id;
    }

    const [sessions, total] = await Promise.all([
      ExamSession.find(filter)
        .populate({ path: 'subject', select: 'courseCode name credits department', populate: { path: 'department', select: 'code name' } })
        .populate('room', 'code name capacity')
        .sort({ startTime: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      ExamSession.countDocuments(filter)
    ]);

    const sessionIds = sessions.map((s) => s._id);
    const statRows = sessionIds.length
      ? await ExamStudent.aggregate([
          { $match: { session: { $in: sessionIds } } },
          {
            $group: {
              _id: '$session',
              assignedCount: { $sum: 1 },
              checkedInCount: { $sum: { $cond: [{ $ne: ['$checkinAt', null] }, 1, 0] } },
              submittedCount: { $sum: { $cond: [{ $in: ['$status', ['SUBMITTED', 'COMPLETED']] }, 1, 0] } },
              absentCount: { $sum: { $cond: [{ $eq: ['$status', 'ABSENT'] }, 1, 0] } },
              suspendedCount: { $sum: { $cond: [{ $eq: ['$status', 'SUSPENDED'] }, 1, 0] } }
            }
          }
        ])
      : [];

    const statsMap = new Map(statRows.map((r) => [String(r._id), r]));

    const data = sessions.map((s) => {
      const st = statsMap.get(String(s._id)) || {};
      return {
        id: String(s._id),
        code: s.code,
        title: s.title,
        examType: s.examType,
        status: s.status,
        gradingStatus: s.gradingStatus,
        startTime: s.startTime,
        endTime: s.endTime,
        durationMinutes: s.durationMinutes,
        approvedAt: s.approvedAt || null,
        publishedAt: s.publishedAt || null,
        course: s.subject
          ? {
              id: String(s.subject._id),
              courseCode: s.subject.courseCode,
              name: s.subject.name,
              credits: s.subject.credits,
              department: s.subject.department || null
            }
          : null,
        room: s.room || null,
        attendanceSummary: {
          assignedCount: st.assignedCount || 0,
          checkedInCount: st.checkedInCount || 0,
          submittedCount: st.submittedCount || 0,
          absentCount: st.absentCount || 0,
          suspendedCount: st.suspendedCount || 0
        },
        updatedAt: s.updatedAt
      };
    });

    return res.json({
      success: true,
      serverTime: new Date().toISOString(),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      data
    });
  } catch (err) {
    console.error('[Integration] getExamSessions error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =========================================================================
// 5. DANH SÁCH ĐIỂM DANH / THÍ SINH TRONG 1 CA THI
// =========================================================================

exports.getSessionAttendance = async (req, res) => {
  try {
    const ref = String(req.params.sessionRef || '').trim();
    const session = mongoose.Types.ObjectId.isValid(ref)
      ? await ExamSession.findById(ref).populate('subject', 'courseCode name credits').lean()
      : await ExamSession.findOne({ code: ref.toUpperCase() }).populate('subject', 'courseCode name credits').lean();

    if (!session) {
      return res.status(404).json({ success: false, message: `Không tìm thấy ca thi: ${ref}` });
    }

    const students = await ExamStudent.find({ session: session._id })
      .populate({
        path: 'student',
        select: 'studentCode fullName email isFaceKyc class batch department',
        populate: [
          { path: 'class', select: 'code name' },
          { path: 'batch', select: 'code name' },
          { path: 'department', select: 'code name' }
        ]
      })
      .sort({ candidateCode: 1 })
      .lean();

    const examStudentIds = students.map((e) => e._id);
    const vCounts = examStudentIds.length
      ? await ExamViolation.aggregate([
          { $match: { examStudent: { $in: examStudentIds }, isDismissed: { $ne: true } } },
          { $group: { _id: '$examStudent', count: { $sum: 1 } } }
        ])
      : [];
    const vMap = new Map(vCounts.map((v) => [String(v._id), v.count]));

    return res.json({
      success: true,
      serverTime: new Date().toISOString(),
      session: {
        id: String(session._id),
        code: session.code,
        title: session.title,
        status: session.status,
        gradingStatus: session.gradingStatus,
        course: session.subject || null,
        startTime: session.startTime,
        endTime: session.endTime
      },
      total: students.length,
      data: students.map((es) => formatGradeRecord({ ...es, session }, vMap))
    });
  } catch (err) {
    console.error('[Integration] getSessionAttendance error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =========================================================================
// 6. BẢNG ĐIỂM & KẾT QUẢ THI CHUẨN HÓA (CHO HỆ THỐNG ĐÀO TẠO)
// =========================================================================

exports.getGrades = async (req, res) => {
  try {
    const { page, limit, skip } = parsePagination(req.query, 100, 500);
    const filter = { ...buildUpdatedFilter(req.query) };

    // Lọc theo sinh viên (studentCode / classCode / batchCode / departmentCode)
    const studentFilter = {};
    if (req.query.studentCode) {
      studentFilter.studentCode = String(req.query.studentCode).trim();
    }
    if (req.query.classCode) {
      const cls = await ClassModel.findOne({ code: String(req.query.classCode).toUpperCase().trim() }).select('_id');
      if (!cls) return res.json({ success: true, serverTime: new Date().toISOString(), pagination: { page, limit, total: 0, totalPages: 0 }, data: [] });
      studentFilter.class = cls._id;
    }
    if (req.query.batchCode) {
      const batch = await AcademicBatch.findOne({ code: String(req.query.batchCode).toUpperCase().trim() }).select('_id');
      if (!batch) return res.json({ success: true, serverTime: new Date().toISOString(), pagination: { page, limit, total: 0, totalPages: 0 }, data: [] });
      studentFilter.batch = batch._id;
    }
    if (req.query.departmentCode) {
      const dept = await Department.findOne({ code: String(req.query.departmentCode).toUpperCase().trim() }).select('_id');
      if (!dept) return res.json({ success: true, serverTime: new Date().toISOString(), pagination: { page, limit, total: 0, totalPages: 0 }, data: [] });
      studentFilter.department = dept._id;
    }

    if (Object.keys(studentFilter).length > 0) {
      const matchedStudents = await Student.find(studentFilter).select('_id').lean();
      if (!matchedStudents.length) {
        return res.json({ success: true, serverTime: new Date().toISOString(), pagination: { page, limit, total: 0, totalPages: 0 }, data: [] });
      }
      filter.student = { $in: matchedStudents.map((s) => s._id) };
    }

    // Lọc theo ca thi / môn học / trạng thái duyệt điểm
    const sessionFilter = {};
    if (req.query.sessionCode) {
      sessionFilter.code = String(req.query.sessionCode).toUpperCase().trim();
    }
    if (req.query.courseCode) {
      const course = await Course.findOne({ courseCode: String(req.query.courseCode).toUpperCase().trim() }).select('_id');
      if (!course) return res.json({ success: true, serverTime: new Date().toISOString(), pagination: { page, limit, total: 0, totalPages: 0 }, data: [] });
      sessionFilter.subject = course._id;
    }
    if (String(req.query.onlyPublished || '').toLowerCase() === 'true') {
      sessionFilter.gradingStatus = 'PUBLISHED';
    } else if (String(req.query.onlyApproved || '').toLowerCase() === 'true') {
      sessionFilter.gradingStatus = { $in: ['APPROVED', 'PUBLISHED'] };
    }

    if (Object.keys(sessionFilter).length > 0) {
      const matchedSessions = await ExamSession.find(sessionFilter).select('_id').lean();
      if (!matchedSessions.length) {
        return res.json({ success: true, serverTime: new Date().toISOString(), pagination: { page, limit, total: 0, totalPages: 0 }, data: [] });
      }
      filter.session = { $in: matchedSessions.map((s) => s._id) };
    }

    const [records, total] = await Promise.all([
      ExamStudent.find(filter)
        .populate({
          path: 'student',
          select: 'studentCode fullName email class batch department',
          populate: [
            { path: 'class', select: 'code name' },
            { path: 'batch', select: 'code name' },
            { path: 'department', select: 'code name' }
          ]
        })
        .populate({
          path: 'session',
          select: 'code title examType startTime endTime status gradingStatus approvedAt publishedAt subject',
          populate: {
            path: 'subject',
            select: 'courseCode name credits department',
            populate: { path: 'department', select: 'code name' }
          }
        })
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      ExamStudent.countDocuments(filter)
    ]);

    const ids = records.map((r) => r._id);
    const vCounts = ids.length
      ? await ExamViolation.aggregate([
          { $match: { examStudent: { $in: ids }, isDismissed: { $ne: true } } },
          { $group: { _id: '$examStudent', count: { $sum: 1 } } }
        ])
      : [];
    const vMap = new Map(vCounts.map((v) => [String(v._id), v.count]));

    return res.json({
      success: true,
      serverTime: new Date().toISOString(),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      data: records.map((r) => formatGradeRecord(r, vMap))
    });
  } catch (err) {
    console.error('[Integration] getGrades error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =========================================================================
// 7. TRA CỨU HỒ SƠ KHẢO THÍ CỦA 1 SINH VIÊN THEO MSV
// =========================================================================

exports.getStudentExamHistory = async (req, res) => {
  try {
    const studentCode = String(req.params.studentCode || '').trim();
    const student = await Student.findOne({ studentCode })
      .select('-faceEmbedding')
      .populate('department', 'code name')
      .populate('batch', 'code name')
      .populate('class', 'code name')
      .lean();

    if (!student) {
      return res.status(404).json({ success: false, message: `Không tìm thấy sinh viên mã: ${studentCode}` });
    }

    const [examRecords, violations] = await Promise.all([
      ExamStudent.find({ student: student._id })
        .populate({
          path: 'session',
          select: 'code title examType startTime endTime status gradingStatus approvedAt publishedAt subject',
          populate: { path: 'subject', select: 'courseCode name credits' }
        })
        .sort({ createdAt: -1 })
        .lean(),
      ExamViolation.find({ student: student._id, isDismissed: { $ne: true } })
        .populate('session', 'code title')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean()
    ]);

    const vMap = new Map();
    for (const v of violations) {
      const key = String(v.examStudent);
      vMap.set(key, (vMap.get(key) || 0) + 1);
    }

    return res.json({
      success: true,
      serverTime: new Date().toISOString(),
      student: {
        id: String(student._id),
        studentCode: student.studentCode,
        fullName: student.fullName,
        email: student.email,
        phone: student.phone,
        status: student.status,
        isFaceKyc: student.isFaceKyc,
        biometricFlag: student.biometricFlag,
        faceUpdatedAt: student.faceUpdatedAt || null,
        department: student.department || null,
        batch: student.batch || null,
        class: student.class || null
      },
      examHistory: examRecords.map((r) => formatGradeRecord({ ...r, student }, vMap)),
      recentViolations: violations.map((v) => ({
        id: String(v._id),
        sessionCode: v.session?.code || null,
        type: v.type,
        severity: v.severity,
        penalty: v.penalty,
        source: v.source,
        createdAt: v.createdAt
      }))
    });
  } catch (err) {
    console.error('[Integration] getStudentExamHistory error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =========================================================================
// 8. NHẬT KÝ VI PHẠM & GIÁM SÁT AI
// =========================================================================

exports.getViolations = async (req, res) => {
  try {
    const { page, limit, skip } = parsePagination(req.query, 100, 500);
    const filter = { ...buildUpdatedFilter(req.query, 'createdAt') };

    if (String(req.query.includeDismissed || 'false').toLowerCase() !== 'true') {
      filter.isDismissed = { $ne: true };
    }
    if (req.query.severity) {
      filter.severity = String(req.query.severity).toUpperCase().trim();
    }
    if (req.query.type) {
      filter.type = String(req.query.type).toUpperCase().trim();
    }
    if (req.query.sessionCode) {
      const s = await ExamSession.findOne({ code: String(req.query.sessionCode).toUpperCase().trim() }).select('_id');
      if (!s) return res.json({ success: true, serverTime: new Date().toISOString(), pagination: { page, limit, total: 0, totalPages: 0 }, data: [] });
      filter.session = s._id;
    }
    if (req.query.studentCode) {
      const st = await Student.findOne({ studentCode: String(req.query.studentCode).trim() }).select('_id');
      if (!st) return res.json({ success: true, serverTime: new Date().toISOString(), pagination: { page, limit, total: 0, totalPages: 0 }, data: [] });
      filter.student = st._id;
    }

    const [rows, total] = await Promise.all([
      ExamViolation.find(filter)
        .populate('session', 'code title startTime')
        .populate('student', 'studentCode fullName')
        .populate('examStudent', 'candidateCode trustScore status')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      ExamViolation.countDocuments(filter)
    ]);

    return res.json({
      success: true,
      serverTime: new Date().toISOString(),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      data: rows.map((v) => ({
        id: String(v._id),
        type: v.type,
        severity: v.severity,
        penalty: v.penalty,
        source: v.source,
        cameraId: v.cameraId,
        isDismissed: v.isDismissed,
        dismissReason: v.dismissReason,
        snapshotUrl: v.snapshotUrl,
        session: v.session ? { id: String(v.session._id), code: v.session.code, title: v.session.title } : null,
        student: v.student ? { id: String(v.student._id), studentCode: v.student.studentCode, fullName: v.student.fullName } : null,
        examStudent: v.examStudent
          ? {
              id: String(v.examStudent._id),
              candidateCode: v.examStudent.candidateCode,
              trustScore: v.examStudent.trustScore,
              status: v.examStudent.status
            }
          : null,
        createdAt: v.createdAt
      }))
    });
  } catch (err) {
    console.error('[Integration] getViolations error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =========================================================================
// 9. DELTA / SNAPSHOT EXPORT (ĐỒNG BỘ TRỌN GÓI THEO MỐC updatedSince)
// =========================================================================

exports.exportSnapshot = async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(500, parseInt(req.query.limit, 10) || 200));
    const updatedFilter = buildUpdatedFilter(req.query);
    const createdFilter = buildUpdatedFilter(req.query, 'createdAt');

    const [departments, batches, classes, courses, students, examSessions, examStudents, violations] = await Promise.all([
      Department.find(updatedFilter).select('code name phone updatedAt').limit(limit).lean(),
      AcademicBatch.find(updatedFilter).populate('department', 'code').select('code name startYear endYear status department updatedAt').limit(limit).lean(),
      ClassModel.find(updatedFilter).populate('department', 'code').populate('batch', 'code').select('code name status department batch updatedAt').limit(limit).lean(),
      Course.find(updatedFilter).populate('department', 'code').select('courseCode name credits status department updatedAt').limit(limit).lean(),
      Student.find(updatedFilter)
        .select('studentCode fullName email phone status isFaceKyc biometricFlag faceUpdatedAt department batch class updatedAt')
        .populate('department', 'code')
        .populate('batch', 'code')
        .populate('class', 'code')
        .limit(limit)
        .lean(),
      ExamSession.find(updatedFilter)
        .populate('subject', 'courseCode name credits')
        .select('code title examType status gradingStatus startTime endTime durationMinutes approvedAt publishedAt subject updatedAt')
        .limit(limit)
        .lean(),
      ExamStudent.find(updatedFilter)
        .populate({
          path: 'student',
          select: 'studentCode fullName email class batch department',
          populate: [
            { path: 'class', select: 'code name' },
            { path: 'batch', select: 'code name' },
            { path: 'department', select: 'code name' }
          ]
        })
        .populate({
          path: 'session',
          select: 'code title examType startTime endTime status gradingStatus approvedAt publishedAt subject',
          populate: { path: 'subject', select: 'courseCode name credits' }
        })
        .sort({ updatedAt: -1 })
        .limit(limit)
        .lean(),
      ExamViolation.find({ ...createdFilter, isDismissed: { $ne: true } })
        .populate('session', 'code')
        .populate('student', 'studentCode fullName')
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean()
    ]);

    return res.json({
      success: true,
      syncCursor: new Date().toISOString(),
      updatedSince: req.query.updatedSince || null,
      limitPerCollection: limit,
      data: {
        departments,
        batches,
        classes,
        courses,
        students,
        examSessions,
        grades: examStudents.map((es) => formatGradeRecord(es)),
        violations: violations.map((v) => ({
          id: String(v._id),
          sessionCode: v.session?.code || null,
          studentCode: v.student?.studentCode || null,
          studentName: v.student?.fullName || null,
          type: v.type,
          severity: v.severity,
          penalty: v.penalty,
          createdAt: v.createdAt
        }))
      }
    });
  } catch (err) {
    console.error('[Integration] exportSnapshot error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// =========================================================================
// 10. WEBHOOK STATUS & TEST PUSH
// =========================================================================

exports.getWebhookDeliveries = async (req, res) => {
  const cfg = getWebhookConfig();
  return res.json({
    success: true,
    webhook: {
      enabled: cfg.enabled,
      urlConfigured: Boolean(cfg.url)
    },
    deliveries: getRecentDeliveries(req.query.limit || 20)
  });
};

exports.testWebhookPush = async (req, res) => {
  try {
    const overrideUrl = req.body?.targetUrl ? String(req.body.targetUrl).trim() : undefined;
    const result = await dispatchMasterEvent(
      'integration.test',
      {
        message: 'Test webhook từ ExamGuard AI tới Hệ thống Quản lý Trường học',
        requestedBy: req.integrationClient?.source || 'master-system',
        sampleGrade: {
          studentCode: '2310900087',
          courseCode: 'KTLT',
          officialScore: 9.0,
          gradeLetter: 'A',
          passed: true
        }
      },
      { overrideUrl, maxRetries: 0 }
    );

    if (result.skipped) {
      return res.status(400).json({
        success: false,
        message: result.reason,
        hint: 'Cấu hình MASTER_WEBHOOK_URL trong .env hoặc truyền { "targetUrl": "https://..." } trong body.'
      });
    }

    return res.status(result.ok ? 200 : 502).json({
      success: result.ok,
      delivery: result
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};
