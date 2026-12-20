const crypto = require('crypto');

/**
 * Middleware xác thực Integration API cho Hệ thống Quản lý Tổng (Master System)
 *
 * Cách xác thực:
 *   1. Bắt buộc: Header `x-api-key: <INTEGRATION_API_KEY>`
 *      (hoặc `Authorization: ApiKey <INTEGRATION_API_KEY>`)
 *   2. Tùy chọn (khi INTEGRATION_REQUIRE_HMAC=true):
 *      - `x-integration-timestamp`: Unix ms hoặc ISO string (chống replay trong 5 phút)
 *      - `x-integration-signature`: hex HMAC-SHA256 của `${timestamp}.${method}.${originalUrl}`
 */

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractApiKey(req) {
  const direct = req.headers['x-api-key'] || req.headers['x-integration-key'];
  if (direct) return String(direct).trim();

  const auth = req.headers.authorization || '';
  if (auth.startsWith('ApiKey ')) return auth.slice(7).trim();
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return '';
}

function verifyIntegrationAuth(req, res, next) {
  const configuredKey = (process.env.INTEGRATION_API_KEY || '').trim();
  if (!configuredKey) {
    return res.status(503).json({
      success: false,
      code: 'INTEGRATION_NOT_CONFIGURED',
      message: 'Integration API chưa được cấu hình INTEGRATION_API_KEY trên máy chủ.'
    });
  }

  const providedKey = extractApiKey(req);
  if (!providedKey || !timingSafeEqualStr(providedKey, configuredKey)) {
    return res.status(401).json({
      success: false,
      code: 'INVALID_API_KEY',
      message: 'Thiếu hoặc sai x-api-key khi gọi ExamGuard Integration API.'
    });
  }

  const requireHmac = String(process.env.INTEGRATION_REQUIRE_HMAC || 'false').toLowerCase() === 'true';
  if (requireHmac) {
    const secret = (process.env.INTEGRATION_HMAC_SECRET || configuredKey).trim();
    const tsHeader = String(req.headers['x-integration-timestamp'] || '').trim();
    const sigHeader = String(req.headers['x-integration-signature'] || '').trim().replace(/^sha256=/i, '');

    if (!tsHeader || !sigHeader) {
      return res.status(401).json({
        success: false,
        code: 'MISSING_HMAC_HEADERS',
        message: 'Yêu cầu header x-integration-timestamp và x-integration-signature.'
      });
    }

    const tsMs = /^\d+$/.test(tsHeader) ? Number(tsHeader) : Date.parse(tsHeader);
    if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
      return res.status(401).json({
        success: false,
        code: 'EXPIRED_HMAC_TIMESTAMP',
        message: 'Timestamp HMAC không hợp lệ hoặc quá hạn 5 phút.'
      });
    }

    const method = req.method.toUpperCase();
    const hasMutatingMethod = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
    const rawBody = typeof req.rawBody === 'string'
      ? req.rawBody
      : (hasMutatingMethod && req.body && Object.keys(req.body).length > 0 ? JSON.stringify(req.body) : '');

    let signatureMatched = false;
    if (hasMutatingMethod) {
      const bodyHash = crypto.createHash('sha256').update(rawBody).digest('hex');
      const canonicalWithBody = `${tsHeader}.${method}.${req.originalUrl}.${bodyHash}`;
      const expectedWithBody = crypto.createHmac('sha256', secret).update(canonicalWithBody).digest('hex');
      signatureMatched = timingSafeEqualStr(sigHeader.toLowerCase(), expectedWithBody.toLowerCase());

      if (!signatureMatched && process.env.NODE_ENV !== 'production' && !rawBody) {
        const legacyCanonical = `${tsHeader}.${method}.${req.originalUrl}`;
        const legacyExpected = crypto.createHmac('sha256', secret).update(legacyCanonical).digest('hex');
        signatureMatched = timingSafeEqualStr(sigHeader.toLowerCase(), legacyExpected.toLowerCase());
      }
    } else {
      const canonical = `${tsHeader}.${method}.${req.originalUrl}`;
      const expectedSig = crypto.createHmac('sha256', secret).update(canonical).digest('hex');
      signatureMatched = timingSafeEqualStr(sigHeader.toLowerCase(), expectedSig.toLowerCase());
    }

    if (!signatureMatched) {
      return res.status(401).json({
        success: false,
        code: 'INVALID_HMAC_SIGNATURE',
        message: 'Chữ ký HMAC không hợp lệ.'
      });
    }
  }

  req.integrationClient = {
    source: req.headers['x-client-system'] || 'master-system',
    authenticatedAt: new Date().toISOString()
  };

  return next();
}

module.exports = {
  verifyIntegrationAuth
};
