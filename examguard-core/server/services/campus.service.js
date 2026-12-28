const mongoose = require('mongoose');
const Campus = require('../models/campus.model');
const ExamRoom = require('../models/examRoom.model');
const Room = require('../models/room.model');
const ClassModel = require('../models/class.model');
const { createHttpError } = require('../utils/httpError.helper');

function canQueryModel(Model, method = 'countDocuments') {
  return Boolean(
    Model &&
      typeof Model[method] === 'function' &&
      (mongoose.connection.readyState === 1 || Model[method] !== mongoose.Model[method])
  );
}

function normalizeCampusPayload(data = {}, { isUpdate = false } = {}) {
  const payload = { ...(data && typeof data === 'object' ? data : {}) };
  if (payload.manager === undefined) {
    delete payload.manager;
  } else if (payload.manager === null || (typeof payload.manager === 'string' && payload.manager.trim() === '')) {
    if (isUpdate) {
      payload.manager = null;
    } else {
      delete payload.manager;
    }
  } else if (typeof payload.manager === 'string') {
    payload.manager = payload.manager.trim();
  }
  return payload;
}

exports.createCampus = async (data) => {
  const payload = normalizeCampusPayload(data, { isUpdate: false });
  return await Campus.create(payload);
};

exports.getCampuses = async () => {
  return await Campus.find().populate('manager', 'fullName email');
};

exports.updateCampus = async (id, data) => {
  const payload = normalizeCampusPayload(data, { isUpdate: true });
  return await Campus.findByIdAndUpdate(id, payload, { returnDocument: 'after', runValidators: true });
};

exports.deleteCampus = async (id) => {
  const [examRoomCount, classCount] = await Promise.all([
    canQueryModel(ExamRoom, 'countDocuments')
      ? ExamRoom.countDocuments({ campus: id, isActive: { $ne: false } })
      : 0,
    canQueryModel(ClassModel, 'countDocuments') ? ClassModel.countDocuments({ campus: id }) : 0,
  ]);

  const reasons = [];
  if (examRoomCount > 0) reasons.push(`${examRoomCount} phòng thi`);
  if (classCount > 0) reasons.push(`${classCount} lớp học`);
  if (reasons.length > 0) {
    throw createHttpError(
      409,
      `Không thể xóa cơ sở đào tạo đang có ${reasons.join(', ')} trực thuộc! Vui lòng chuyển hoặc xóa dữ liệu liên quan trước.`,
      'CAMPUS_IN_USE'
    );
  }

  const deleted = await Campus.findByIdAndDelete(id);
  if (!deleted) return null;
  try {
    if (canQueryModel(Room, 'deleteMany')) {
      await Room.deleteMany({ campus: id });
    }
  } catch (e) {}
  return deleted;
};