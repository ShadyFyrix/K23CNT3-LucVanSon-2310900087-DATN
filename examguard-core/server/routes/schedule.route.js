const express = require('express');
const router = express.Router();
const scheduleController = require('../controllers/schedule.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { checkPermission } = require('../middlewares/permission.middleware');
const { PERMISSIONS } = require('../constants/permissions');

router.use(authMiddleware);
router.get('/class/:classId', scheduleController.getSchedulesByClass);
router.post('/', checkPermission(PERMISSIONS.CLASSES.MANAGE), scheduleController.createSchedule);
router.delete('/class/:classId', checkPermission(PERMISSIONS.CLASSES.MANAGE), scheduleController.clearClassSchedules);

module.exports = router;
