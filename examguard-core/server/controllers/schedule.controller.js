const mongoose = require('mongoose');
const Schedule = require('../models/schedule.model');
const Class = require('../models/class.model');
const { sendControllerError } = require('../utils/httpError.helper');

function isValidObjectId(id) {
  return Boolean(id) && mongoose.Types.ObjectId.isValid(String(id));
}

function buildFallbackSchedulesFromClass(cls) {
  if (!cls || !Array.isArray(cls.schedule) || cls.schedule.length === 0 || !cls.startDate) {
    return [];
  }
  const startBase = new Date(cls.startDate);
  if (Number.isNaN(startBase.getTime())) return [];

  const validSlots = cls.schedule
    .map((s) => ({
      day: Number(s.day),
      startTime: String(s.startTime || '08:00'),
      endTime: String(s.endTime || '10:00'),
    }))
    .filter((s) => Number.isInteger(s.day) && s.day >= 0 && s.day <= 6);

  if (validSlots.length === 0) return [];

  const credits = Number(cls.course?.credits || 3);
  const totalSessions = Math.min(30, Math.max(1, credits * 5));
  const roomName = cls.room?.name || cls.room?.code || 'Phòng học';
  const courseName = cls.course?.name || cls.name || 'Buổi học';
  const now = Date.now();

  const generated = [];
  const cursor = new Date(startBase);
  let guardDays = 0;

  while (generated.length < totalSessions && guardDays < 365) {
    guardDays++;
    const dow = cursor.getDay();
    const slot = validSlots.find((s) => s.day === dow);
    if (slot) {
      const sessionNumber = generated.length + 1;
      const [sh, sm] = slot.startTime.split(':').map((n) => Number(n) || 0);
      const [eh, em] = slot.endTime.split(':').map((n) => Number(n) || 0);
      const startTime = new Date(cursor);
      startTime.setHours(sh, sm, 0, 0);
      const endTime = new Date(cursor);
      endTime.setHours(eh, em, 0, 0);

      generated.push({
        _id: `computed-${String(cls._id)}-${sessionNumber}`,
        class: cls._id,
        sessionNumber,
        title: `Buổi ${sessionNumber}: ${courseName}`,
        teacher: cls.teacher || cls.advisor || null,
        startTime,
        endTime,
        room: roomName,
        status: endTime.getTime() < now ? 'Completed' : 'Scheduled',
      });
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  return generated;
}

exports.getSchedulesByClass = async (req, res) => {
  try {
    const { classId } = req.params;
    if (!isValidObjectId(classId)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_CLASS_ID',
        message: 'ID lớp học không hợp lệ!',
      });
    }

    const cls = await Class.findById(classId)
      .populate('course', 'name courseCode credits')
      .populate('room', 'name code')
      .lean();

    if (!cls) {
      return res.status(404).json({
        success: false,
        code: 'CLASS_NOT_FOUND',
        message: 'Không tìm thấy lớp học!',
      });
    }

    let schedules = await Schedule.find({ class: classId })
      .sort({ sessionNumber: 1, startTime: 1 })
      .lean();

    if (schedules.length === 0) {
      schedules = buildFallbackSchedulesFromClass(cls);
    }

    return res.json({
      success: true,
      data: schedules,
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_CLASS_ID' });
  }
};

exports.createSchedule = async (req, res) => {
  try {
    const body = req.body || {};
    if (!isValidObjectId(body.class)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_CLASS_ID',
        message: 'ID lớp học không hợp lệ!',
      });
    }

    const startTime = new Date(body.startTime);
    const endTime = new Date(body.endTime);
    if (Number.isNaN(startTime.getTime()) || Number.isNaN(endTime.getTime())) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_SCHEDULE_TIME',
        message: 'Thời gian bắt đầu hoặc kết thúc buổi học không hợp lệ!',
      });
    }

    const payload = {
      class: body.class,
      sessionNumber: Number(body.sessionNumber) || 1,
      title: String(body.title || `Buổi ${Number(body.sessionNumber) || 1}`).trim(),
      startTime,
      endTime,
      room: String(body.room || 'Phòng học').trim(),
      status: ['Scheduled', 'Completed', 'Cancelled'].includes(body.status) ? body.status : 'Scheduled',
    };

    if (isValidObjectId(body.teacher)) {
      payload.teacher = body.teacher;
    }

    const saved = await Schedule.findOneAndUpdate(
      { class: payload.class, sessionNumber: payload.sessionNumber },
      { $set: payload },
      { upsert: true, returnDocument: 'after', runValidators: true }
    );

    return res.json({
      success: true,
      data: saved,
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_CLASS_ID' });
  }
};

exports.clearClassSchedules = async (req, res) => {
  try {
    const { classId } = req.params;
    if (!isValidObjectId(classId)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_CLASS_ID',
        message: 'ID lớp học không hợp lệ!',
      });
    }

    await Schedule.deleteMany({ class: classId });
    return res.json({
      success: true,
    });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_CLASS_ID' });
  }
};

exports.buildFallbackSchedulesFromClass = buildFallbackSchedulesFromClass;
