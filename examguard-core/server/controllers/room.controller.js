const mongoose = require('mongoose');
const roomService = require('../services/room.service');
const { isAdminUser } = require('../middlewares/examAuth.middleware');
const { sendControllerError } = require('../utils/httpError.helper');

function isValidObjectId(id) {
  return Boolean(id) && mongoose.Types.ObjectId.isValid(String(id));
}

exports.createRoom = async (req, res) => {
  try {
    const data = await roomService.createRoom(req.body || {});
    res.json({ success: true, data });
  } catch (err) {
    return sendControllerError(res, err, {
      castCode: 'INVALID_ROOM_ID',
      duplicateMessage: 'Mã phòng thi đã tồn tại trong hệ thống!',
    });
  }
};

exports.getRooms = async (req, res) => {
  try {
    const data = await roomService.getRooms(req.query || {}, { maskCredentials: !isAdminUser(req.user) });
    res.json({ success: true, data });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_ROOM_ID' });
  }
};

exports.updateRoom = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_ROOM_ID',
        message: 'ID phòng thi không hợp lệ!',
      });
    }
    const data = await roomService.updateRoom(req.params.id, req.body || {});
    if (!data) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy phòng thi!',
      });
    }
    res.json({ success: true, data });
  } catch (err) {
    return sendControllerError(res, err, {
      castCode: 'INVALID_ROOM_ID',
      duplicateMessage: 'Mã phòng thi đã tồn tại trong hệ thống!',
    });
  }
};

exports.deleteRoom = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_ROOM_ID',
        message: 'ID phòng thi không hợp lệ!',
      });
    }
    const deleted = await roomService.deleteRoom(req.params.id);
    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy phòng thi!',
      });
    }
    res.json({ success: true, message: 'Đã xóa phòng thi thành công!' });
  } catch (err) {
    return sendControllerError(res, err, { castCode: 'INVALID_ROOM_ID' });
  }
};

exports.analyzeRoomPhoto = async (req, res) => {
  try {
    const data = await roomService.analyzeRoomPhoto((req.body || {}).image);
    res.json({ success: true, data });
  } catch (err) {
    return sendControllerError(res, err);
  }
};
