const express = require('express');
const router = express.Router();
const roomController = require('../controllers/room.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { requireStaffOrAdmin } = require('../middlewares/examAuth.middleware');
const { checkPermission } = require('../middlewares/permission.middleware');
const { PERMISSIONS } = require('../constants/permissions');

router.use(authMiddleware);
router.get('/', requireStaffOrAdmin, roomController.getRooms);
router.post('/', checkPermission(PERMISSIONS.ROOMS.MANAGE), roomController.createRoom);
router.post('/analyze-photo', checkPermission(PERMISSIONS.ROOMS.MANAGE), roomController.analyzeRoomPhoto);
router.put('/:id', checkPermission(PERMISSIONS.ROOMS.MANAGE), roomController.updateRoom);
router.delete('/:id', checkPermission(PERMISSIONS.ROOMS.MANAGE), roomController.deleteRoom);

module.exports = router;
