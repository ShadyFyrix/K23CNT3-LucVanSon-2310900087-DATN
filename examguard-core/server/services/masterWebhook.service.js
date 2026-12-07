const crypto = require('crypto');
const axios = require('axios');

/**
 * Master Webhook Push Service
 * Tự động đẩy các sự kiện quan trọng từ ExamGuard AI về Hệ thống Quản lý Trường học (Master System).
 *
 * Events hỗ trợ:
 *  - exam.submitted      : Sinh viên nộp bài (hoặc tự động thu bài)
 *  - grade.approved      : Giảng viên duyệt bảng điểm ca thi
 *  - grade.published     : Công bố điểm chính thức ca thi
 *  - session.completed   : Ca thi kết thúc
 *  - violation.detected  : Phát hiện vi phạm mức HIGH / CRITICAL
 *  - integration.test    : Sự kiện kiểm tra kết nối Webhook
 */

const MAX_HISTORY = 50;
const deliveryHistory = [];

function recordDelivery(entry) {
  deliveryHistory.unshift(entry);
  if (deliveryHistory.length > MAX_HISTORY) {
    deliveryHistory.length = MAX_HISTORY;
  }
}

function getWebhookConfig() {
  const url = (process.env.MASTER_WEBHOOK_URL || '').trim();
  const secret = (process.env.MASTER_WEBHOOK_SECRET || process.env.INTEGRATION_API_KEY || '').trim();
  const timeoutMs = Number(process.env.MASTER_WEBHOOK_TIMEOUT_MS || 8000);
  const enabled = Boolean(url) && String(process.env.MASTER_WEBHOOK_ENABLED || 'true').toLowerCase() !== 'false';
  return { url, secret, timeoutMs, enabled };
}

function buildSignature(rawBody, timestamp, secret) {
  if (!secret) return '';
  const hmac = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
  return `sha256=${hmac}`;
}

async function sendWithRetry(url, bodyObj, headers, timeoutMs, maxRetries = 2) {
  let lastError = null;
  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    try {
      const response = await axios.post(url, bodyObj, {
        headers,
        timeout: timeoutMs,
        validateStatus: (status) => status >= 200 && status < 300
      });
      return {
        ok: true,
        status: response.status,
        attempt,
        responseData: typeof response.data === 'object' ? response.data : String(response.data || '').slice(0, 300)
      };
    } catch (err) {
      lastError = err;
      const status = err.response?.status || 0;
      const shouldRetry = status === 0 || status >= 500 || status === 429;
      if (!shouldRetry || attempt > maxRetries) break;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }

  return {
    ok: false,
    status: lastError?.response?.status || 0,
    error: lastError?.message || 'Webhook delivery failed'
  };
}

/**
 * Gửi sự kiện Webhook (chạy async, có thể await nếu gọi từ endpoint /webhooks/test)
 */
async function dispatchMasterEvent(eventName, data, options = {}) {
  const cfg = getWebhookConfig();
  const targetUrl = (options.overrideUrl || cfg.url || '').trim();

  if (!targetUrl || (!cfg.enabled && !options.overrideUrl)) {
    return {
      skipped: true,
      reason: 'MASTER_WEBHOOK_URL chưa được cấu hình hoặc đang tắt'
    };
  }

  const deliveryId = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `evt_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const timestamp = new Date().toISOString();

  const envelope = {
    event: eventName,
    deliveryId,
    source: 'examguard-ai',
    version: '1.0',
    timestamp,
    data
  };

  const rawBody = JSON.stringify(envelope);
  const signature = buildSignature(rawBody, timestamp, cfg.secret);

  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': 'ExamGuard-AI-Webhook/1.0',
    'X-ExamGuard-Event': eventName,
    'X-ExamGuard-Delivery-Id': deliveryId,
    'X-ExamGuard-Timestamp': timestamp,
    ...(signature ? { 'X-ExamGuard-Signature': signature } : {})
  };

  const startedAt = Date.now();
  const result = await sendWithRetry(targetUrl, envelope, headers, cfg.timeoutMs, options.maxRetries ?? 2);
  const durationMs = Date.now() - startedAt;

  const logEntry = {
    deliveryId,
    event: eventName,
    targetUrl,
    ok: result.ok,
    status: result.status,
    durationMs,
    timestamp,
    error: result.error || null
  };
  recordDelivery(logEntry);

  if (!result.ok) {
    console.warn(`⚠️ [MasterWebhook] Failed event=${eventName} -> ${targetUrl} (${result.status || 'NET'}): ${result.error}`);
  } else {
    console.log(`📡 [MasterWebhook] Delivered event=${eventName} -> ${targetUrl} (${result.status}, ${durationMs}ms)`);
  }

  return { ...logEntry, responseData: result.responseData };
}

/**
 * Fire-and-forget helper để không làm chậm luồng thi / chấm thi
 */
function emitMasterEventAsync(eventName, data) {
  setImmediate(() => {
    dispatchMasterEvent(eventName, data).catch((err) => {
      console.warn(`⚠️ [MasterWebhook] Async error (${eventName}):`, err.message);
    });
  });
}

function getRecentDeliveries(limit = 20) {
  return deliveryHistory.slice(0, Math.max(1, Math.min(Number(limit) || 20, MAX_HISTORY)));
}

module.exports = {
  dispatchMasterEvent,
  emitMasterEventAsync,
  getRecentDeliveries,
  getWebhookConfig
};
