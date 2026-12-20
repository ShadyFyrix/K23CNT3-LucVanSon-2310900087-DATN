const ExamSession = require('../models/examSession.model');
const ExamStudent = require('../models/examStudent.model');
const ExamPaper = require('../models/examPaper.model');
const ExamRoom = require('../models/examRoom.model');
const ExamViolation = require('../models/examViolation.model');
const Student = require('../models/student.model');
const Teacher = require('../models/teacher.model');

// [GET] /api/dashboard/stats — Thống kê Trung tâm Khảo thí & Giám sát ExamGuard AI
exports.getDashboardStats = async (req, res) => {
  try {
    const days = req.query.days ?? 'all';
    if (!['all', '1', '7', '30'].includes(days)) {
      return res.status(400).json({ success: false, message: 'Khoảng thời gian không hợp lệ.' });
    }
    const now = new Date();
    const filter = {};
    if (days !== 'all') {
      // Calendar days in Vietnam (UTC+7), including today.
      const day = 86400000;
      const offset = 7 * 3600000;
      const tomorrow = (Math.floor((now.getTime() + offset) / day) + 1) * day - offset;
      filter.startTime = { $gte: new Date(tomorrow - Number(days) * day), $lt: new Date(tomorrow) };
    }
    const scope = days === 'all' ? {} : { session: { $in: await ExamSession.distinct('_id', filter) } };
    const alerts = { ...scope, isDismissed: false, isProctorPresence: { $ne: true } };
    const started = {
      startTime: { ...filter.startTime, $lte: now },
      status: { $ne: 'CANCELLED' }
    };
    const sessionQuery = criteria => ExamSession.find(criteria)
      .select('subject title code room startTime endTime durationMinutes status gradingStatus examPaper')
      .populate('subject', 'name code')
      .populate('room', 'name code rows cols capacity')
      .populate('examPaper', 'title durationMinutes totalScore')
      .sort({ startTime: -1, _id: -1 }).lean();

    const [
      totalSessions, activeSessions, scheduledSessions, completedSessions, approvedSessions,
      totalStudents, kycStudents, totalTeachers, kycTeachers, totalRooms, totalPapers,
      totalCandidates, inExamCandidates, submittedCandidates, totalViolations, proctorPresences,
      trust, violationBreakdown, recentSessions, live
    ] = await Promise.all([
      ExamSession.countDocuments(filter),
      ExamSession.countDocuments({ ...filter, status: 'IN_PROGRESS' }),
      ExamSession.countDocuments({ ...filter, status: 'SCHEDULED' }),
      ExamSession.countDocuments({ ...filter, status: 'COMPLETED' }),
      ExamSession.countDocuments({ ...filter, gradingStatus: { $in: ['APPROVED', 'PUBLISHED'] }, status: { $ne: 'CANCELLED' } }),
      Student.countDocuments(), Student.countDocuments({ isFaceKyc: true }),
      Teacher.countDocuments(), Teacher.countDocuments({ isFaceKyc: true }),
      ExamRoom.countDocuments({ isActive: true }), ExamPaper.countDocuments(),
      ExamStudent.countDocuments(scope),
      ExamStudent.countDocuments({ ...scope, status: 'IN_EXAM' }),
      ExamStudent.countDocuments({ ...scope, status: 'SUBMITTED' }),
      ExamViolation.countDocuments(scope),
      ExamViolation.countDocuments({ ...scope, isProctorPresence: true }),
      ExamStudent.aggregate([
        { $match: { ...scope, status: { $in: ['IN_EXAM', 'SUBMITTED', 'COMPLETED', 'SUSPICIOUS', 'SUSPENDED'] } } },
        { $group: { _id: null, avgScore: { $avg: '$trustScore' } } }
      ]),
      ExamViolation.aggregate([
        { $match: alerts },
        { $group: { _id: '$type', count: { $sum: 1 } } },
        { $sort: { count: -1, _id: 1 } },
        { $project: { _id: 0, type: '$_id', count: 1 } }
      ]),
      sessionQuery(started).limit(6),
      sessionQuery({ ...started, status: 'IN_PROGRESS' }).limit(1)
    ]);
    const activeViolations = violationBreakdown.reduce((sum, item) => sum + item.count, 0);
    const avgTrustScore = trust[0]?.avgScore == null ? null : Math.round(trust[0].avgScore * 10) / 10;
    const featuredSession = live[0] || recentSessions[0] || null;
    if (featuredSession) {
      const session = featuredSession._id;
      const [candidates, checkedIn, violations] = await Promise.all([
        ExamStudent.countDocuments({ session }),
        ExamStudent.countDocuments({ session, checkinAt: { $type: 'date' } }),
        ExamViolation.countDocuments({ ...alerts, session })
      ]);
      Object.assign(featuredSession, { candidates, checkedIn, violations });
    }

    res.set('Cache-Control', 'no-store');
    return res.status(200).json({
      success: true,
      data: {
        syncedAt: new Date().toISOString(),
        featuredSession,
        summary: {
          approvedSessions,
          totalSessions,
          activeSessions,
          scheduledSessions,
          completedSessions,
          totalStudents,
          kycStudents,
          totalTeachers,
          kycTeachers,
          totalRooms,
          totalPapers,
          totalCandidates,
          inExamCandidates,
          submittedCandidates,
          totalViolations,
          activeViolations,
          proctorPresences,
          avgTrustScore
        },
        violationBreakdown,
        recentSessions
      }
    });

  } catch (error) {
    console.error('Lỗi tính toán ExamGuard Dashboard:', error);
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi tải báo cáo Khảo thí',
      error: error.message
    });
  }
};
