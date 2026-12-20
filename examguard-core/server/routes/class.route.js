const express = require('express');
const router = express.Router();
const classController = require('../controllers/class.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { requireStaffOrAdmin } = require('../middlewares/examAuth.middleware');
const { checkPermission } = require('../middlewares/permission.middleware');
const { PERMISSIONS } = require('../constants/permissions');

router.use(authMiddleware);
router.get('/', classController.getClasses);
router.get('/:id', classController.getClassById);
router.get('/:classId/students', requireStaffOrAdmin, classController.getClassStudents);
router.post('/', checkPermission(PERMISSIONS.CLASSES.MANAGE), classController.createClass);
router.put('/:id', checkPermission(PERMISSIONS.CLASSES.MANAGE), classController.updateClass);
router.delete('/:id', checkPermission(PERMISSIONS.CLASSES.MANAGE), classController.deleteClass);
router.post('/:classId/students', checkPermission(PERMISSIONS.CLASSES.MANAGE), classController.addStudent);
router.delete('/:classId/students', checkPermission(PERMISSIONS.CLASSES.MANAGE), classController.removeStudent);

module.exports = router;
