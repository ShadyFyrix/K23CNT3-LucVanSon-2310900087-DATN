const express = require('express');
const router = express.Router();

const userController = require('../controllers/user.controller');
const authMiddleware = require('../middlewares/authMiddleware');
const { checkPermission } = require('../middlewares/permission.middleware');
const { requireStaffOrAdmin } = require('../middlewares/examAuth.middleware');
const { PERMISSIONS } = require('../constants/permissions');

router.use(authMiddleware);

// Danh sách cán bộ/giảng viên tối giản phục vụ phân công Giám thị khi tạo ca thi
router.get('/staff-directory', requireStaffOrAdmin, userController.getStaffDirectory);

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
