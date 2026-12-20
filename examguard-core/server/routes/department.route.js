const express = require('express');
const router = express.Router();
const departmentController = require('../controllers/department.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { checkPermission } = require('../middlewares/permission.middleware');
const { PERMISSIONS } = require('../constants/permissions');

router.use(authMiddleware);
router.get('/', departmentController.getDepartments);
router.post('/', checkPermission([PERMISSIONS.DEPARTMENTS.MANAGE, PERMISSIONS.ORG.MANAGE]), departmentController.createDepartment);
router.put('/:id', checkPermission([PERMISSIONS.DEPARTMENTS.MANAGE, PERMISSIONS.ORG.MANAGE]), departmentController.updateDepartment);
router.delete('/:id', checkPermission([PERMISSIONS.DEPARTMENTS.MANAGE, PERMISSIONS.ORG.MANAGE]), departmentController.deleteDepartment);
router.post('/:id/members', checkPermission([PERMISSIONS.DEPARTMENTS.MANAGE, PERMISSIONS.ORG.MANAGE]), departmentController.addMember);

module.exports = router;
