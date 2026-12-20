const crypto = require('crypto');
const http = require('http');

const FLASK_SURVEILLANCE_URL = (
  process.env.FLASK_SURVEILLANCE_URL || process.env.FLASK_URL || 'http://127.0.0.1:5000'
).replace(/\/$/, '');

const WEAK_SECRETS = new Set([
  '',
  'ExamGuard_AI_Internal_Microservice_Secret_Key_999',
  'ChangeMe_Internal_Secret_2026!',
]);
const rawSecret = String(process.env.INTERNAL_AI_SECRET || '').trim();
if (process.env.NODE_ENV === 'production' && WEAK_SECRETS.has(rawSecret)) {
  throw new Error('❌ BẢO MẬT: Bắt buộc cấu hình INTERNAL_AI_SECRET mạnh trên Production (surveillance.service)!');
}
const INTERNAL_AI_SECRET = rawSecret || 'ExamGuard_AI_Internal_Microservice_Secret_Key_999';

function getInternalHeaders(method = 'GET', path = '/', extra = {}) {
  const cleanPath = String(path || '/').split('?')[0];
  const ts = Math.floor(Date.now() / 1000).toString();
  const signature = crypto
    .createHmac('sha256', INTERNAL_AI_SECRET)
    .update(`${String(method).toUpperCase()}:${cleanPath}:${ts}`)
    .digest('hex');
  return {
    'x-internal-timestamp': ts,
    'x-internal-signature': signature,
    ...extra,
  };
}

async function requestJson(path, options = {}, timeoutMs = 8000) {
  const method = (options.method || 'GET').toUpperCase();
  const res = await fetch(`${FLASK_SURVEILLANCE_URL}${path}`, {
    ...options,
    headers: getInternalHeaders(method, path, options.headers || {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(data?.message || data?.error || `Flask HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function checkHealth() {
  try {
    const data = await requestJson('/api/flask/health', { method: 'GET' }, 3000);
    return { healthy: true, ...data };
  } catch (err) {
    return { healthy: false, error: err.message };
  }
}

async function getMetrics() {
  try {
    const data = await requestJson('/api/surveillance/metrics', { method: 'GET' }, 3000);
    return { healthy: true, ...data };
  } catch (err) {
    return { healthy: false, error: err.message };
  }
}

async function testConnection(streamUrl) {
  return await requestJson(
    '/api/surveillance/cctv/test-connection',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ streamUrl }),
    },
    9000
  );
}

async function discoverOnvif() {
  return await requestJson('/api/surveillance/cctv/discover-onvif', { method: 'GET' }, 5000);
}

async function registerCamera(payload) {
  return await requestJson(
    '/api/surveillance/cctv/register',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    6000
  );
}

async function stopCamera(cameraId) {
  return await requestJson(
    '/api/surveillance/cctv/stop',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cameraId }),
    },
    5000
  );
}

async function stopRoomCameras(roomId) {
  return await requestJson(
    '/api/surveillance/cctv/stop-room',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId }),
    },
    5000
  );
}

async function updateCameraRois(cameraId, seatRois) {
  return await requestJson(
    '/api/surveillance/cctv/update-rois',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cameraId, seatRois }),
    },
    4000
  );
}

async function listStreams(roomId = null) {
  const q = roomId ? `?roomId=${encodeURIComponent(roomId)}` : '';
  return await requestJson(`/api/surveillance/cctv/streams${q}`, { method: 'GET' }, 4000);
}

async function inspectCandidateFrame(imageBuffer, sessionStudentId, filename = 'frame.jpg', options = {}) {
  const formData = new FormData();
  formData.append('sessionStudentId', String(sessionStudentId));
  if (options.skipWebhook !== false) {
    formData.append('skip_webhook', 'true');
  }
  formData.append('frame', new Blob([imageBuffer], { type: 'image/jpeg' }), filename);

  return await requestJson(
    '/api/surveillance/candidate/inspect-frame',
    {
      method: 'POST',
      body: formData,
    },
    2500
  );
}

function getStreamUpstreamUrl(cameraId, overlay = true) {
  const ov = overlay ? '1' : '0';
  return `${FLASK_SURVEILLANCE_URL}/api/surveillance/cctv/stream/${encodeURIComponent(cameraId)}?overlay=${ov}`;
}

async function getSnapshotBuffer(cameraId, overlay = true) {
  const ov = overlay ? '1' : '0';
  const reqPath = `/api/surveillance/cctv/snapshot/${encodeURIComponent(cameraId)}`;
  const url = `${FLASK_SURVEILLANCE_URL}${reqPath}?overlay=${ov}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: getInternalHeaders('GET', reqPath),
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) {
    throw new Error(`Snapshot HTTP ${res.status}`);
  }
  const arr = await res.arrayBuffer();
  return Buffer.from(arr);
}

function proxyMjpegStream(cameraId, overlay, req, res) {
  const reqPath = `/api/surveillance/cctv/stream/${encodeURIComponent(cameraId)}`;
  const upstreamUrl = getStreamUpstreamUrl(cameraId, overlay);
  const upstreamReq = http.get(upstreamUrl, { headers: getInternalHeaders('GET', reqPath) }, (upstreamRes) => {
    if (upstreamRes.statusCode >= 400) {
      res.status(upstreamRes.statusCode || 502).json({
        success: false,
        message: `Không thể mở luồng camera ${cameraId} (HTTP ${upstreamRes.statusCode})`,
      });
      upstreamRes.resume();
      return;
    }
    res.writeHead(200, {
      'Content-Type': upstreamRes.headers['content-type'] || 'multipart/x-mixed-replace; boundary=frame',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Connection: 'keep-alive',
      Pragma: 'no-cache',
    });
    upstreamRes.pipe(res);
  });

  upstreamReq.on('error', (err) => {
    if (!res.headersSent) {
      res.status(502).json({
        success: false,
        message: `Dịch vụ Flask CCTV chưa sẵn sàng: ${err.message}`,
      });
    } else {
      res.end();
    }
  });

  // Hủy kết nối về Flask ngay khi trình duyệt đóng tab / đổi chế độ xem
  req.on('close', () => {
    upstreamReq.destroy();
  });
}

async function syncRuntimeConfig(configPayload = {}) {
  try {
    return await requestJson(
      '/api/surveillance/runtime-config',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(configPayload),
      },
      3000
    );
  } catch (err) {
    return { success: false, error: err.message };
  }
}

module.exports = {
  FLASK_SURVEILLANCE_URL,
  checkHealth,
  getMetrics,
  testConnection,
  discoverOnvif,
  registerCamera,
  stopCamera,
  stopRoomCameras,
  updateCameraRois,
  listStreams,
  inspectCandidateFrame,
  getStreamUpstreamUrl,
  getSnapshotBuffer,
  proxyMjpegStream,
  syncRuntimeConfig,
};
