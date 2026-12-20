const express = require('express');
const router = express.Router();

const userController = require('../controllers/user.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { checkPermission } = require('../middlewares/permission.middleware');
const { PERMISSIONS } = require('../constants/permissions');

router.use(authMiddleware);
router.use(checkPermission(PERMISSIONS.USERS.MANAGE));

router.post('/', userController.createUser);
router.get('/', userController.getUsers);
router.get('/:id', userController.getUserById);
router.put('/:id', userController.updateUser);
router.delete('/:id', userController.deleteUser);

// Face registration routes (Admin)
router.post('/:id/face', userController.registerFace);
router.delete('/:id/face', userController.deleteFace);

module.exports = router;
