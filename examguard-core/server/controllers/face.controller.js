const faceAiService = require('../services/faceAi.service');
const User = require('../models/user.model');
const Student = require('../models/student.model');
const Teacher = require('../models/teacher.model');
const ExamStudent = require('../models/examStudent.model');
const { getGlobalProctorSettings } = require('../utils/proctorConfig.helper');
const { isAdminUser, isStaffOrAdminUser } = require('../middlewares/examAuth.middleware');
const fs = require('fs');

/**
 * Helper trích xuất User đối chiếu từ Request (CHỈ sử dụng req.user đã xác thực qua authMiddleware).
 */
const getRequesterUser = async (req) => {
  return req.user || null;
};

/**
 * Helper kiểm tra user đã đăng ký khuôn mặt hay chưa
 */
const checkUserHasFaceRegistered = (user) => {
  if (!user) return false;
  if (user.isFaceRegistered === true) return true;
  if (Array.isArray(user.faceAngles?.straight) && user.faceAngles.straight.length > 0) return true;
  if (Array.isArray(user.faceDescriptor) && user.faceDescriptor.length > 0) return true;
  if (user.facePhoto && typeof user.facePhoto === 'string' && user.facePhoto.trim().length > 0) return true;
  return false;
};

/**
 * GET /api/face/health
 * Kiểm tra kết nối tới Python Face AI microservice
 */
exports.getHealth = async (req, res) => {
  try {
    const health = await faceAiService.checkHealth();
    return res.json({ success: true, data: health });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/face/detect-pose
 * Nhận diện tư thế đầu 3D (Yaw/Pitch/Roll) & toạ độ khuôn mặt realtime từ webcam
 */
exports.detectPose = async (req, res) => {
  try {
    let imageBuffer = null;

    if (req.file && req.file.buffer) {
      imageBuffer = req.file.buffer;
    } else if (req.file && req.file.path) {
      imageBuffer = fs.readFileSync(req.file.path);
    } else if (req.body && req.body.image_base64) {
      let b64 = req.body.image_base64;
      if (b64.includes(',')) b64 = b64.split(',')[1];
      imageBuffer = Buffer.from(b64, 'base64');
    }

    if (!imageBuffer || imageBuffer.length === 0) {
      return res.status(400).json({
        face_detected: false,
        code: 'EMPTY_IMAGE',
        message: 'Không tìm thấy dữ liệu ảnh frame hợp lệ (hoặc tệp 0 byte).',
      });
    }

    const result = await faceAiService.detectPose(imageBuffer, 'frame.jpg');
    return res.json(result);
  } catch (err) {
    const upstreamStatus = Number(err?.response?.status || err?.status || 0);
    const statusCode =
      upstreamStatus >= 400 && upstreamStatus < 500
        ? upstreamStatus
        : (/invalid image|corrupt|decode|không thể đọc.*ảnh|định dạng ảnh/i.test(String(err?.message || '')) ? 400 : 500);
    const detailMsg =
      err?.response?.data?.detail ||
      err?.response?.data?.message ||
      err.message;
    console.error('detectPose error:', detailMsg);
    return res.status(statusCode).json({
      face_detected: false,
      error: detailMsg,
    });
  }
};

/**
 * POST /api/face/enroll-multi-angle
 * Đăng ký 5 góc khuôn mặt (chính diện, trái, phải, ngước lên, cúi xuống)
 * Đồng bộ cả Face AI Vector DB và User trong MongoDB CRM
 */
exports.enrollMultiAngle = async (req, res) => {
  try {
    const employeeId = req.body.employee_id || req.body.userId;
    const fullName = req.body.full_name;
    const department = req.body.department;

    if (!employeeId) {
      return res.status(400).json({
        success: false,
        message: 'Thiếu mã nhân viên hoặc ID người dùng (employee_id).',
      });
    }

    const globalCfg = await getGlobalProctorSettings(false);
    // Luôn tuân thủ chính sách chất lượng của server (không cho client tự hạ check_quality=false)
    const checkQuality = globalCfg.kycStrictQualityCheck !== false;
    const requireStraight = globalCfg.kycRequireStraightAngle !== false;
    const minAngles = Math.max(1, Math.min(5, Number(globalCfg.kycMinRequiredAngles || 5)));
    const rejectOcclusion = globalCfg.kycRejectOcclusion !== false;
    const checkCrossAngle = globalCfg.kycCheckCrossAngleConsistency !== false;
    const crossAngleMinSim = Number(globalCfg.kycCrossAngleMinSim || 0.45);
    const preventDuplicate = globalCfg.kycPreventDuplicateFace !== false;
    const duplicateThreshold = Number(globalCfg.kycDuplicateThreshold || 0.70);

    // Thu thập buffer ảnh 5 góc từ req.files
    const images = {};
    const angles = ['straight', 'left', 'right', 'up', 'down'];

    if (req.files) {
      for (const ang of angles) {
        const fieldKey = `image_${ang}`;
        if (req.files[fieldKey] && req.files[fieldKey][0]) {
          const fileObj = req.files[fieldKey][0];
          images[ang] = fileObj.buffer || (fileObj.path ? fs.readFileSync(fileObj.path) : null);
        } else if (req.files[ang] && req.files[ang][0]) {
          const fileObj = req.files[ang][0];
          images[ang] = fileObj.buffer || (fileObj.path ? fs.readFileSync(fileObj.path) : null);
        }
      }
      // Hỗ trợ trường hợp gửi 1 ảnh duy nhất trong trường "image"
      if (!images.straight && req.files['image'] && req.files['image'][0]) {
        const f = req.files['image'][0];
        images.straight = f.buffer || (f.path ? fs.readFileSync(f.path) : null);
      }
    }

    // Hỗ trợ thêm ảnh base64 qua req.body (tuyệt đối không đọc đường dẫn tệp cục bộ từ body)
    for (const ang of angles) {
      if (!images[ang] && req.body && (req.body[`image_${ang}`] || req.body[ang])) {
        const val = req.body[`image_${ang}`] || req.body[ang];
        if (typeof val === 'string' && val.includes('base64,')) {
          const b64Part = val.split('base64,')[1];
          if (b64Part && b64Part.length <= 7 * 1024 * 1024) {
            images[ang] = Buffer.from(b64Part, 'base64');
          }
        }
      }
    }

    const providedAngleKeys = Object.entries(images)
      .filter(([, buf]) => Boolean(buf))
      .map(([k]) => k);

    if (requireStraight && !providedAngleKeys.includes('straight')) {
      return res.status(400).json({
        success: false,
        code: 'MISSING_STRAIGHT_ANGLE',
        message: 'Bắt buộc phải có ảnh góc Chính diện (1. Chính Diện) để đăng ký khuôn mặt!',
      });
    }

    if (providedAngleKeys.length < minAngles) {
      return res.status(400).json({
        success: false,
        code: 'MISSING_REQUIRED_ANGLES',
        message: `Yêu cầu tối thiểu ${minAngles}/5 góc khuôn mặt (hiện mới có ${providedAngleKeys.length} góc).`,
      });
    }

    // Tra cứu trước User / Student / Teacher để gom đủ excludeIds (chỉ bỏ qua chính chủ khi chống trùng người)
    const empStr = String(employeeId).trim();
    const isOid = empStr.match(/^[0-9a-fA-F]{24}$/);

    const studentFilters = [{ studentCode: empStr }, { email: empStr.toLowerCase() }];
    const teacherFilters = [{ teacherCode: empStr }, { email: empStr.toLowerCase() }];
    const userFilters = [{ email: empStr.toLowerCase() }];
    if (isOid) {
      studentFilters.unshift({ _id: empStr }, { userId: empStr }, { user: empStr });
      teacherFilters.unshift({ _id: empStr }, { userId: empStr }, { user: empStr });
      userFilters.unshift({ _id: empStr });
    }

    let [targetUser, targetStudent, targetTeacher] = await Promise.all([
      User.findOne({ $or: userFilters }),
      Student.findOne({ $or: studentFilters }),
      Teacher.findOne({ $or: teacherFilters }),
    ]);

    if (!targetUser && (targetStudent || targetTeacher)) {
      const linkedUserId = targetStudent?.userId || targetStudent?.user || targetTeacher?.userId || targetTeacher?.user;
      const linkedEmail = (targetStudent?.email || targetTeacher?.email || '').toLowerCase();
      if (linkedUserId || linkedEmail) {
        const extraUFilters = [];
        if (linkedUserId) extraUFilters.push({ _id: linkedUserId });
        if (linkedEmail) extraUFilters.push({ email: linkedEmail });
        targetUser = await User.findOne({ $or: extraUFilters });
      }
    }

    if (targetUser && !targetStudent) {
      targetStudent = await Student.findOne({
        $or: [
          { userId: targetUser._id },
          { user: targetUser._id },
          ...(targetUser.email ? [{ email: targetUser.email.toLowerCase() }] : []),
        ],
      });
    }
    if (targetUser && !targetTeacher) {
      targetTeacher = await Teacher.findOne({
        $or: [
          { userId: targetUser._id },
          { user: targetUser._id },
          ...(targetUser.email ? [{ email: targetUser.email.toLowerCase() }] : []),
        ],
      });
    }

    // Kiểm tra quyền sở hữu sinh trắc học (chống ghi đè khuôn mặt người khác / giám thị)
    const callerIsAdmin = isAdminUser(req.user);
    const callerIsStaff = isStaffOrAdminUser(req.user);
    const callerId = String(req.user?._id || req.user?.id || '');
    const callerEmail = String(req.user?.email || '').trim().toLowerCase();
    const isSelf = Boolean(
      (targetUser && String(targetUser._id) === callerId) ||
      (targetUser && targetUser.email && String(targetUser.email).toLowerCase() === callerEmail) ||
      (targetStudent && (String(targetStudent.userId || targetStudent.user || '') === callerId || String(targetStudent.email || '').toLowerCase() === callerEmail)) ||
      (targetTeacher && (String(targetTeacher.userId || targetTeacher.user || '') === callerId || String(targetTeacher.email || '').toLowerCase() === callerEmail)) ||
      empStr === callerId ||
      empStr.toLowerCase() === callerEmail
    );

    if (!isSelf && !callerIsAdmin) {
      return res.status(403).json({
        success: false,
        code: 'FACE_ENROLL_FORBIDDEN',
        message: 'Bạn chỉ được phép đăng ký sinh trắc học cho chính tài khoản của mình.',
      });
    }

    // Khóa ghi đè khuôn mặt đã đăng ký (yêu cầu Admin mở khóa) và chặn khi đang trong ca thi
    if (!callerIsAdmin && targetUser && checkUserHasFaceRegistered(targetUser)) {
      return res.status(403).json({
        success: false,
        code: 'FACE_ALREADY_REGISTERED',
        message: 'Hồ sơ khuôn mặt đã được khóa sau đăng ký eKYC. Vui lòng liên hệ Quản trị viên để đặt lại nếu cần cập nhật.',
      });
    }

    if (!callerIsStaff && targetStudent) {
      const activeExam = await ExamStudent.findOne({
        student: targetStudent._id,
        status: { $in: ['CHECKING_IN', 'IN_EXAM', 'SUSPICIOUS'] },
      }).lean();
      if (activeExam) {
        return res.status(403).json({
          success: false,
          code: 'FACE_ENROLL_LOCKED_IN_EXAM',
          message: 'Không thể cập nhật dữ liệu khuôn mặt trong khi đang tham gia ca thi.',
        });
      }
    }

    const excludeIds = [
      empStr,
      targetUser?._id,
      targetUser?.email,
      targetStudent?._id,
      targetStudent?.userId,
      targetStudent?.user,
      targetStudent?.studentCode,
      targetStudent?.email,
      targetTeacher?._id,
      targetTeacher?.userId,
      targetTeacher?.user,
      targetTeacher?.teacherCode,
      targetTeacher?.email,
    ]
      .filter(Boolean)
      .map(String);

    const canonicalAiEmployeeId = targetUser?._id ? String(targetUser._id) : empStr;

    // Gửi sang Python Face AI Microservice (Fail-Closed: hậu kiểm chất lượng, che mặt, đồng nhất & chống trùng)
    let aiResponse = null;
    try {
      aiResponse = await faceAiService.enrollMultiAngle({
        images,
        employeeId: canonicalAiEmployeeId,
        fullName: fullName || targetUser?.fullName || targetStudent?.fullName || targetTeacher?.fullName,
        department,
        checkQuality,
        requireStraight,
        minAngles,
        rejectOcclusion,
        checkCrossAngle,
        crossAngleMinSim,
        preventDuplicate,
        duplicateThreshold,
        excludeIds,
      });
    } catch (aiErr) {
      console.error('❌ Face AI microservice enrollment error:', aiErr.message);
      return res.status(503).json({
        success: false,
        code: 'FACE_AI_UNAVAILABLE',
        message: `Dịch vụ AI khuôn mặt chưa sẵn sàng hoặc từ chối ảnh: ${aiErr.message}`,
      });
    }

    const extractedVectors = aiResponse && aiResponse.embeddings && typeof aiResponse.embeddings === 'object'
      ? aiResponse.embeddings
      : {};
    const validAngles = Object.entries(extractedVectors)
      .filter(([, vec]) => Array.isArray(vec) && vec.length > 0)
      .map(([ang]) => ang);

    if (!aiResponse || aiResponse.success === false || validAngles.length === 0) {
      const reasonCode = aiResponse?.reason_code || 'NO_FACE_VECTOR_EXTRACTED';
      const statusCode = reasonCode === 'DUPLICATE_FACE_DETECTED' ? 409 : 422;
      return res.status(statusCode).json({
        success: false,
        code: reasonCode,
        reasons: aiResponse?.reasons || [],
        rejectedAngles: aiResponse?.rejected_angles || {},
        duplicateOf: aiResponse?.duplicate_of || null,
        message:
          aiResponse?.message ||
          'Không trích xuất được đặc trưng khuôn mặt hợp lệ từ ảnh gửi lên. Vui lòng chụp lại rõ nét hơn!',
      });
    }

    // Cập nhật User trong CRM MongoDB
    let updatedUser = targetUser;
    if (targetUser) {
      const vectors = extractedVectors;

      const updateFields = {
        faceAngles: {
          straight: Array.isArray(vectors.straight) ? vectors.straight : (Array.isArray(targetUser.faceAngles?.straight) ? targetUser.faceAngles.straight : []),
          left: Array.isArray(vectors.left) ? vectors.left : (Array.isArray(targetUser.faceAngles?.left) ? targetUser.faceAngles.left : []),
          right: Array.isArray(vectors.right) ? vectors.right : (Array.isArray(targetUser.faceAngles?.right) ? targetUser.faceAngles.right : []),
          up: Array.isArray(vectors.up) ? vectors.up : (Array.isArray(targetUser.faceAngles?.up) ? targetUser.faceAngles.up : []),
          down: Array.isArray(vectors.down) ? vectors.down : (Array.isArray(targetUser.faceAngles?.down) ? targetUser.faceAngles.down : []),
        },
        isFaceRegistered: true,
        faceRegisteredAt: new Date(),
      };

      if (vectors.straight && Array.isArray(vectors.straight) && vectors.straight.length > 0) {
        updateFields.faceDescriptor = vectors.straight;
      }

      updatedUser = await User.findByIdAndUpdate(
        targetUser._id,
        { $set: updateFields },
        { returnDocument: 'after' }
      );
    }

    // Đồng bộ sang Student & Teacher
    try {
      const vectors = extractedVectors;
      const straightVec = Array.isArray(vectors.straight) && vectors.straight.length > 0 ? vectors.straight : null;

      if (targetStudent) {
        await Student.findByIdAndUpdate(targetStudent._id, {
          $set: {
            isFaceKyc: true,
            ...(straightVec ? { faceEmbedding: straightVec } : {}),
            faceUpdatedAt: new Date()
          }
        });
      }

      if (targetTeacher) {
        await Teacher.findByIdAndUpdate(targetTeacher._id, {
          $set: {
            isFaceKyc: true,
            ...(straightVec ? { faceEmbedding: straightVec } : {}),
            faceUpdatedAt: new Date()
          }
        });
      }
    } catch (syncErr) {
      console.warn('⚠️ Student/Teacher sync warning:', syncErr.message);
    }

    return res.json({
      success: true,
      message: aiResponse?.message || `Đăng ký khuôn mặt ${validAngles.length} góc đạt chuẩn thành công!`,
      data: {
        aiResult: {
          success: aiResponse?.success,
          employee_id: aiResponse?.employee_id,
          registered_angles: aiResponse?.registered_angles || validAngles,
          message: aiResponse?.message,
        },
        user: updatedUser ? {
          _id: updatedUser._id,
          fullName: updatedUser.fullName,
          isFaceRegistered: updatedUser.isFaceRegistered,
          facePhoto: updatedUser.facePhoto,
        } : null,
      },
    });
  } catch (err) {
    console.error('enrollMultiAngle error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/face/verify
 * Xác thực 1:1 khuôn mặt người dùng
 */
exports.verifyFace = async (req, res) => {
  try {
    const employeeId = req.body.employee_id || req.body.userId;
    if (!employeeId) {
      return res.status(400).json({ success: false, message: 'Thiếu employee_id để đối chiếu' });
    }

    let imageBuffer = null;
    if (req.file && req.file.buffer) imageBuffer = req.file.buffer;
    else if (req.file && req.file.path) imageBuffer = fs.readFileSync(req.file.path);

    if (!imageBuffer) {
      return res.status(400).json({ success: false, message: 'Thiếu ảnh đối chiếu' });
    }

    const result = await faceAiService.verifyFace({
      imageBuffer,
      employeeId,
      threshold: req.query.threshold ? parseFloat(req.query.threshold) : 0.6,
      checkLiveness: req.query.check_liveness === 'true',
    });

    return res.json({ success: true, data: result });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/face/recognize
 * Nhận diện 1:N trong toàn bộ danh sách khuôn mặt
 */
exports.recognizeFace = async (req, res) => {
  try {
    let imageBuffer = null;
    if (req.file && req.file.buffer) imageBuffer = req.file.buffer;
    else if (req.file && req.file.path) imageBuffer = fs.readFileSync(req.file.path);

    if (!imageBuffer) {
      return res.status(400).json({ success: false, message: 'Thiếu ảnh để nhận diện' });
    }

    const result = await faceAiService.recognizeFace({
      imageBuffer,
      threshold: req.query.threshold ? parseFloat(req.query.threshold) : 0.58,
      checkLiveness: req.query.check_liveness === 'true',
    });

    return res.json({ success: true, data: result });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * DELETE /api/face/faces/:employeeId
 * Xoá dữ liệu khuôn mặt theo ID
 */
exports.deleteFace = async (req, res) => {
  try {
    const { employeeId } = req.params;
    let aiResult = null;
    try {
      aiResult = await faceAiService.deleteFace(employeeId);
    } catch (_) {
      aiResult = { deleted: false };
    }
    try {
      await faceAiService.clearAllFaces();
    } catch (_) {}
    return res.json({ success: true, data: aiResult });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/face/clear-cache
 * Dọn sạch cache và nạp lại chuẩn từ users MongoDB
 */
exports.clearCache = async (req, res) => {
  try {
    const aiResult = await faceAiService.clearAllFaces();
    const currentFaces = await faceAiService.listFaces();
    return res.json({
      success: true,
      message: 'Đã dọn sạch cache nhận diện khuôn mặt và đồng bộ lại danh sách nhân sự thực tế!',
      data: {
        aiResult,
        facesCount: currentFaces.length,
        faces: currentFaces.map(f => ({ employee_id: f.employee_id, full_name: f.full_name, registered_angles: f.registered_angles })),
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/face/registration-status
 * GET /api/face/registration-status/:employeeId
 * Kiểm tra tài khoản đã đăng ký khuôn mặt hay chưa
 */
exports.getRegistrationStatus = async (req, res) => {
  try {
    const user = await getRequesterUser(req);
    if (!user) {
      return res.status(404).json({
        success: false,
        isRegistered: false,
        message: 'Không tìm thấy tài khoản người dùng.'
      });
    }

    const isRegistered = checkUserHasFaceRegistered(user);
    return res.json({
      success: true,
      isRegistered,
      user: {
        _id: user._id,
        fullName: user.fullName,
        email: user.email,
        isFaceRegistered: isRegistered,
        faceRegisteredAt: user.faceRegisteredAt,
        facePhoto: user.facePhoto,
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};


