const express = require('express');
const router = express.Router();
const campusController = require('../controllers/campus.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { checkPermission } = require('../middlewares/permission.middleware');
const { PERMISSIONS } = require('../constants/permissions');

router.use(authMiddleware);
router.get('/', campusController.getCampuses);
router.post('/', checkPermission([PERMISSIONS.ROOMS.MANAGE, PERMISSIONS.ORG.MANAGE]), campusController.createCampus);
router.put('/:id', checkPermission([PERMISSIONS.ROOMS.MANAGE, PERMISSIONS.ORG.MANAGE]), campusController.updateCampus);
router.delete('/:id', checkPermission([PERMISSIONS.ROOMS.MANAGE, PERMISSIONS.ORG.MANAGE]), campusController.deleteCampus);

module.exports = router;
