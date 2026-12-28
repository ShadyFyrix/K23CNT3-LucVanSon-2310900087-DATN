const crypto = require('crypto');

// Cấu hình URL endpoint Face AI Microservice (mặc định 127.0.0.1:8000 nội bộ)
const FACE_AI_URL = (process.env.FACE_AI_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');

// Khóa bí mật nội bộ Node.js <-> Python Face AI
// Trên môi trường production, bắt buộc phải có INTERNAL_AI_SECRET hợp lệ trong .env
const WEAK_INTERNAL_SECRETS = new Set([
  '',
  'ExamGuard_AI_Internal_Microservice_Secret_Key_999',
  'ChangeMe_Internal_Secret_2026!',
]);
const rawInternalSecret = String(process.env.INTERNAL_AI_SECRET || '').trim();
if (process.env.NODE_ENV === 'production' && WEAK_INTERNAL_SECRETS.has(rawInternalSecret)) {
  throw new Error('❌ BẢO MẬT: Bắt buộc cấu hình biến INTERNAL_AI_SECRET mạnh (không dùng giá trị mặc định) trên Production!');
}
const INTERNAL_AI_SECRET = rawInternalSecret || 'ExamGuard_AI_Internal_Microservice_Secret_Key_999';

/**
 * Tạo Header Canonical HMAC SHA-256 bảo mật kết nối nội bộ Node.js <-> Python Face AI.
 * Chuỗi quy chuẩn Canonical: METHOD:PATH:QUERY:TIMESTAMP:REQUEST_ID
 */
function getHmacHeaders(method = 'GET', path = '/', query = '') {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const requestId = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : crypto.randomBytes(16).toString('hex');
  const normalizedQuery = String(query || '').replace(/^\?/, '');

  const canonicalPayload = `${method.toUpperCase()}:${path}:${normalizedQuery}:${timestamp}:${requestId}`;

  const signature = crypto
    .createHmac('sha256', INTERNAL_AI_SECRET)
    .update(canonicalPayload)
    .digest('hex');

  return {
    'x-internal-timestamp': timestamp,
    'x-internal-signature': signature,
    'x-internal-request-id': requestId,
  };
}

/**
 * Kiểm tra trạng thái hoạt động của Python Face AI Microservice
 */
async function checkHealth() {
  const path = '/health';
  try {
    const res = await fetch(`${FACE_AI_URL}${path}`, {
      method: 'GET',
      headers: { ...getHmacHeaders('GET', path) },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return { healthy: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    return { healthy: true, ...data };
  } catch (err) {
    return { healthy: false, error: err.message };
  }
}

/**
 * Phát hiện tư thế (Pose 3D: yaw, pitch, roll), chất lượng & toạ độ khuôn mặt realtime
 * @param {Buffer} imageBuffer - Buffer ảnh frame
 * @param {string} filename - Tên file tạm
 */
async function detectPose(imageBuffer, filename = 'frame.jpg') {
  const path = '/v1/face/detect-pose';
  const formData = new FormData();
  formData.append('image', new Blob([imageBuffer], { type: 'image/jpeg' }), filename);

  const res = await fetch(`${FACE_AI_URL}${path}`, {
    method: 'POST',
    headers: { ...getHmacHeaders('POST', path) },
    body: formData,
    signal: AbortSignal.timeout(6000),
  });

  if (!res.ok) {
    const errText = await res.text();
    const err = new Error(`Face AI detect-pose failed: ${res.status} ${errText}`);
    err.status = res.status;
    throw err;
  }

  return await res.json();
}

/**
 * Đăng ký 5 góc khuôn mặt vào Face AI Vector DB (Straight, Left, Right, Up, Down)
 */
async function enrollMultiAngle({
  images, // Object: { straight: Buffer, left: Buffer, right: Buffer, up: Buffer, down: Buffer }
  employeeId,
  fullName,
  department,
  checkQuality = true,
  requireStraight = true,
  minAngles = 5,
  rejectOcclusion = true,
  checkCrossAngle = true,
  crossAngleMinSim = 0.45,
  preventDuplicate = true,
  duplicateThreshold = 0.70,
  excludeIds = [],
}) {
  const path = '/v1/face/enroll-multi-angle';
  const formData = new FormData();
  formData.append('employee_id', String(employeeId));
  if (fullName) formData.append('full_name', String(fullName));
  if (department) formData.append('department', String(department));
  if (Array.isArray(excludeIds) && excludeIds.length > 0) {
    formData.append('exclude_ids', JSON.stringify([...new Set(excludeIds.filter(Boolean).map(String))]));
  }

  const angles = ['straight', 'left', 'right', 'up', 'down'];
  for (const ang of angles) {
    if (images && images[ang]) {
      formData.append(
        `image_${ang}`,
        new Blob([images[ang]], { type: 'image/jpeg' }),
        `${ang}.jpg`
      );
    }
  }

  const qs = new URLSearchParams({
    check_quality: checkQuality ? 'true' : 'false',
    require_straight: requireStraight ? 'true' : 'false',
    min_angles: String(Math.max(1, Math.min(5, Number(minAngles) || 5))),
    reject_occlusion: rejectOcclusion ? 'true' : 'false',
    check_cross_angle: checkCrossAngle ? 'true' : 'false',
    cross_angle_min_sim: String(Number(crossAngleMinSim) || 0.45),
    prevent_duplicate: preventDuplicate ? 'true' : 'false',
    duplicate_threshold: String(Number(duplicateThreshold) || 0.70),
  });
  const queryStr = qs.toString();
  const url = `${FACE_AI_URL}${path}?${queryStr}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { ...getHmacHeaders('POST', path, queryStr) },
    body: formData,
    signal: AbortSignal.timeout(18000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Face AI enroll-multi-angle failed: ${res.status} ${errText}`);
  }

  return await res.json();
}

/**
 * Xác thực khuôn mặt 1:1 theo Employee ID
 */
async function verifyFace({ imageBuffer, employeeId, threshold = 0.7, checkLiveness = false }) {
  const path = '/v1/face/verify';
  const formData = new FormData();
  formData.append('image', new Blob([imageBuffer], { type: 'image/jpeg' }), 'verify.jpg');
  formData.append('employee_id', String(employeeId));

  const queryStr = `threshold=${threshold}&check_liveness=${checkLiveness ? 'true' : 'false'}`;
  const url = `${FACE_AI_URL}${path}?${queryStr}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { ...getHmacHeaders('POST', path, queryStr) },
    body: formData,
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Face AI verify failed: ${res.status} ${errText}`);
  }

  return await res.json();
}

/**
 * Nhận diện khuôn mặt 1:N trong toàn bộ Vector DB
 */
async function recognizeFace({ imageBuffer, threshold = 0.58, checkLiveness = false, checkQuality = false }) {
  const path = '/v1/face/recognize';
  const formData = new FormData();
  formData.append('image', new Blob([imageBuffer], { type: 'image/jpeg' }), 'recognize.jpg');

  const queryStr = `threshold=${threshold}&check_liveness=${checkLiveness ? 'true' : 'false'}&check_quality=${checkQuality ? 'true' : 'false'}`;
  const url = `${FACE_AI_URL}${path}?${queryStr}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { ...getHmacHeaders('POST', path, queryStr) },
    body: formData,
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Face AI recognize failed: ${res.status} ${errText}`);
  }

  return await res.json();
}

/**
 * Xóa dữ liệu khuôn mặt theo Employee ID
 */
async function deleteFace(employeeId) {
  const path = `/v1/faces/${encodeURIComponent(employeeId)}`;
  try {
    const res = await fetch(`${FACE_AI_URL}${path}`, {
      method: 'DELETE',
      headers: { ...getHmacHeaders('DELETE', path) },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { success: false };
    return await res.json();
  } catch (err) {
    return { success: false, error: err.message };
  }
}

/**
 * Danh sách hồ sơ khuôn mặt đang lưu trong Face AI Vector DB
 */
async function listFaces() {
  const path = '/v1/faces/list';
  const res = await fetch(`${FACE_AI_URL}${path}`, {
    method: 'GET',
    headers: { ...getHmacHeaders('GET', path) },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Face AI list failed: ${res.status}`);
  return await res.json();
}

/**
 * Xóa sạch toàn bộ cache và reload từ ExamGuard DB
 */
async function clearAllFaces() {
  const path = '/v1/faces/clear-all';
  const queryStr = 'delete_images=false';
  const res = await fetch(`${FACE_AI_URL}${path}?${queryStr}`, {
    method: 'DELETE',
    headers: { ...getHmacHeaders('DELETE', path, queryStr) },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Face AI clear-all failed: ${res.status}`);
  return await res.json();
}

/**
 * Phân tích chuyên sâu frame phòng thi (Face count, Pose, Gian lận, Phone detection)
 */
async function extractEmbedding(imageBuffer, filename = 'anchor.jpg') {
  const path = '/v1/face/extract-embedding';
  const formData = new FormData();
  formData.append('image', new Blob([imageBuffer], { type: 'image/jpeg' }), filename);

  const res = await fetch(`${FACE_AI_URL}${path}`, {
    method: 'POST',
    headers: { ...getHmacHeaders('POST', path) },
    body: formData,
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Face AI extract-embedding failed: ${res.status} ${errText}`);
  }

  return await res.json();
}

/**
 * Phân tích chuyên sâu frame phòng thi (Face count, Pose, Gian lận, Phone detection)
 */
async function inspectProctorFrame(imageBuffer, studentId = null, filename = 'frame.jpg', options = {}) {
  const path = '/v1/proctor/inspect-frame';
  const formData = new FormData();
  formData.append('image', new Blob([imageBuffer], { type: 'image/jpeg' }), filename);
  if (studentId) {
    formData.append('student_id', String(studentId));
  }
  if (Array.isArray(options.candidateIds) && options.candidateIds.length > 0) {
    formData.append('candidate_ids', JSON.stringify(options.candidateIds));
  }
  if (Array.isArray(options.staffIds) && options.staffIds.length > 0) {
    formData.append('staff_ids', JSON.stringify(options.staffIds));
  }
  if (options.deploymentMode) {
    formData.append('deployment_mode', String(options.deploymentMode));
  }
  if (options.enableLiveness !== undefined) {
    formData.append('enable_liveness', String(Boolean(options.enableLiveness)));
  }
  if (options.livenessMode) {
    formData.append('liveness_mode', String(options.livenessMode));
  }
  if (options.enablePose !== undefined) {
    formData.append('enable_pose', String(Boolean(options.enablePose)));
  }
  if (options.enableFaceVerify !== undefined) {
    formData.append('enable_face_verify', String(Boolean(options.enableFaceVerify)));
  }
  if (options.enableOcclusion !== undefined) {
    formData.append('enable_occlusion', String(Boolean(options.enableOcclusion)));
  }
  if (options.enableEyeGaze !== undefined) {
    formData.append('enable_eye_gaze', String(Boolean(options.enableEyeGaze)));
  }
  if (options.configOverrides && typeof options.configOverrides === 'object') {
    formData.append('config_json', JSON.stringify(options.configOverrides));
  }
  if (Array.isArray(options.anchorEmbedding) && options.anchorEmbedding.length > 0) {
    formData.append('anchor_embedding', JSON.stringify(options.anchorEmbedding));
  }

  const res = await fetch(`${FACE_AI_URL}${path}`, {
    method: 'POST',
    headers: { ...getHmacHeaders('POST', path) },
    body: formData,
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Face AI inspect-frame failed: ${res.status} ${errText}`);
  }

  return await res.json();
}

/**
 * Phân tích hàng loạt frames trong phòng thi (Batch)
 */
async function analyzeBatch(frames = []) {
  const path = '/v1/proctor/analyze-batch';
  const res = await fetch(`${FACE_AI_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getHmacHeaders('POST', path)
    },
    body: JSON.stringify({ frames }),
    signal: AbortSignal.timeout(12000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Face AI analyze-batch failed: ${res.status} ${errText}`);
  }

  return await res.json();
}

/**
 * Đánh giá vi phạm trình duyệt (Anti-Cheat Event)
 */
async function evaluateAntiCheat({ sessionId, studentId, eventType, details = {} }) {
  const path = '/v1/proctor/anti-cheat-event';
  const res = await fetch(`${FACE_AI_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getHmacHeaders('POST', path)
    },
    body: JSON.stringify({
      session_id: sessionId,
      student_id: studentId,
      event_type: eventType,
      details
    }),
    signal: AbortSignal.timeout(4000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Face AI anti-cheat-event failed: ${res.status} ${errText}`);
  }

  return await res.json();
}

/**
 * Đồng bộ ngưỡng cấu hình Admin sang bộ nhớ của Python Face AI Microservice
 */
async function syncRuntimeConfig(configPayload = {}) {
  const path = '/v1/proctor/runtime-config';
  try {
    const res = await fetch(`${FACE_AI_URL}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getHmacHeaders('POST', path),
      },
      body: JSON.stringify(configPayload),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return { success: false, status: res.status };
    return await res.json();
  } catch (err) {
    return { success: false, error: err.message };
  }
}

module.exports = {
  getHmacHeaders,
  checkHealth,
  detectPose,
  enrollMultiAngle,
  verifyFace,
  recognizeFace,
  deleteFace,
  listFaces,
  clearAllFaces,
  inspectProctorFrame,
  extractEmbedding,
  analyzeBatch,
  evaluateAntiCheat,
  syncRuntimeConfig,
};
