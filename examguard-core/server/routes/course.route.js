const express = require('express');
const router = express.Router();
const courseController = require('../controllers/course.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { checkPermission } = require('../middlewares/permission.middleware');
const { PERMISSIONS } = require('../constants/permissions');

router.use(authMiddleware);
router.get('/', courseController.getCourses);
router.get('/:id', courseController.getCourseById);
router.post('/', checkPermission(PERMISSIONS.COURSES.MANAGE), courseController.createCourse);
router.put('/:id', checkPermission(PERMISSIONS.COURSES.MANAGE), courseController.updateCourse);
router.delete('/:id', checkPermission(PERMISSIONS.COURSES.MANAGE), courseController.deleteCourse);

module.exports = router;
