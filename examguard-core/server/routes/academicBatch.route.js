const express = require('express');
const router = express.Router();
const academicBatchController = require('../controllers/academicBatch.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { checkPermission } = require('../middlewares/permission.middleware');
const { PERMISSIONS } = require('../constants/permissions');

router.use(authMiddleware);
router.get('/', academicBatchController.getBatches);
router.post('/', checkPermission([PERMISSIONS.BATCHES.MANAGE, PERMISSIONS.ORG.MANAGE]), academicBatchController.createBatch);
router.put('/:id', checkPermission([PERMISSIONS.BATCHES.MANAGE, PERMISSIONS.ORG.MANAGE]), academicBatchController.updateBatch);
router.delete('/:id', checkPermission([PERMISSIONS.BATCHES.MANAGE, PERMISSIONS.ORG.MANAGE]), academicBatchController.deleteBatch);

module.exports = router;
