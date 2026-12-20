const express = require('express');
const router = express.Router();
const roleController = require('../controllers/role.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { requireAdmin } = require('../middlewares/examAuth.middleware');
const { checkPermission } = require('../middlewares/permission.middleware');
const { PERMISSIONS } = require('../constants/permissions');

router.use(authMiddleware);
router.get('/', checkPermission([PERMISSIONS.PERMISSIONS.MANAGE, PERMISSIONS.USERS.MANAGE]), roleController.getRoles);
router.post('/', requireAdmin, roleController.saveRole);
router.delete('/:id', requireAdmin, roleController.deleteRole);

module.exports = router;
