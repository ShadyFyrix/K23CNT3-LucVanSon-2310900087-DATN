const express = require('express');
const router = express.Router();

const teacherController = require('../controllers/teacher.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { checkPermission } = require('../middlewares/permission.middleware');
const { requireStaffOrAdmin } = require('../middlewares/examAuth.middleware');
const { PERMISSIONS } = require('../constants/permissions');

/**
 * [PUBLIC] Giảng viên hiển thị trên Landing Page
 */
router.get('/landing', teacherController.getLandingTeachers);

// Các route bên dưới đều yêu cầu đăng nhập
router.use(authMiddleware);

router.get('/me', teacherController.getMyTeacherProfile);

router.put(
  '/landing/config',
  checkPermission(PERMISSIONS.SUPER_ADMIN),
  teacherController.updateLandingConfig
);

router.post('/bulk-create-accounts', checkPermission(PERMISSIONS.TEACHERS.MANAGE), teacherController.bulkCreateAccounts);
router.post('/', checkPermission(PERMISSIONS.TEACHERS.MANAGE), teacherController.createTeacher);
router.get('/', requireStaffOrAdmin, teacherController.getTeachers);
router.get('/:id', requireStaffOrAdmin, teacherController.getTeacherById);
router.put('/:id', checkPermission(PERMISSIONS.TEACHERS.MANAGE), teacherController.updateTeacher);
router.patch('/:id', checkPermission(PERMISSIONS.TEACHERS.MANAGE), teacherController.updateTeacher);
router.delete('/:id', checkPermission(PERMISSIONS.TEACHERS.MANAGE), teacherController.deleteTeacher);

module.exports = router;
