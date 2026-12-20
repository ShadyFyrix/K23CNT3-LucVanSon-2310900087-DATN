const express = require('express');
const router = express.Router();
const authMiddleware = require('../middlewares/authMiddleware');
const { checkPermission } = require('../middlewares/permission.middleware');
const { requireStaffOrAdmin } = require('../middlewares/examAuth.middleware');
const { PERMISSIONS } = require('../constants/permissions');
const studentController = require('../controllers/student.controller');

router.use(authMiddleware);

router.get('/me', studentController.getMyStudentProfile);
router.post('/bulk-create-accounts', checkPermission(PERMISSIONS.STUDENTS.MANAGE), studentController.bulkCreateAccounts);
router.post('/', checkPermission(PERMISSIONS.STUDENTS.MANAGE), studentController.createStudent);
router.get('/', requireStaffOrAdmin, studentController.getStudents);
router.get('/:id', requireStaffOrAdmin, studentController.getStudentById);
router.put('/:id', checkPermission(PERMISSIONS.STUDENTS.MANAGE), studentController.updateStudent);
router.delete('/:id', checkPermission(PERMISSIONS.STUDENTS.MANAGE), studentController.deleteStudent);

module.exports = router;
