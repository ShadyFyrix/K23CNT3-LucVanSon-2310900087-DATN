/**
 * =========================================================================
 * SANITIZE ERROR RESPONSE MIDDLEWARE
 * Ngăn rò rỉ thông tin kỹ thuật nội bộ (ECONNREFUSED, stack trace, port,
 * MongoDB/MySQL, Flask/FastAPI, Gemini API key, timeout, v.v.) ra phản hồi API.
 * Các thông báo nghiệp vụ tiếng Việt hợp lệ (sai mật khẩu, trùng mã đề,
 * chưa mở phòng thi...) vẫn được giữ nguyên.
 * =========================================================================
 */

const TECHNICAL_LEAK_PATTERNS = [
  /\bECONNREFUSED\b/i,
  /\bECONNRESET\b/i,
  /\bETIMEDOUT\b/i,
  /\bENOTFOUND\b/i,
  /\bEAI_AGAIN\b/i,
  /\bERR_NETWORK\b/i,
  /\bsocket hang up\b/i,
  /\bnetwork error\b/i,
  /\bfetch failed\b/i,
  /\btimeout of \d+\s*ms\b/i,
  /\brequest failed with status code\b/i,
  /\b127\.0\.0\.1\b/,
  /\blocalhost:\d+\b/i,
  /\bport\s*\d{3,5}\b/i,
  /\b(?:flask|fastapi|uvicorn|gunicorn|onnx|yolo|docker|nginx|cloudflare)\b/i,
  /\b(?:mongodb|mongoose|mongoservererror|mongonetworkerror|cast to objectid|e11000|mysql|sqlstate|er_[a-z_]+)\b/i,
  /\b(?:gemini_api_key|api[_ ]?key|googlegenai|resource_exhausted|invalid_argument|rate limit|quota)\b/i,
  /\b(?:typeerror|referenceerror|syntaxerror|rangeerror|cannot read propert|is not defined|is not a function|unexpected token)\b/i,
  /\binternal server error\b/i,
  /không thể kết nối.*(?:api|máy chủ|server|dịch vụ|flask|fastapi|face ai|ai|cơ sở dữ liệu)/i,
  /lỗi kết nối\s*(?:máy chủ|mạng|server|api|csdl|database)/i,
  /lỗi\s*(?:server|máy chủ|api|hệ thống nội bộ|xử lý ai gemini)/i,
  /\.env\b/i
];

function isTechnicalMessage(msg) {
  if (!msg || typeof msg !== 'string') return false;
  return TECHNICAL_LEAK_PATTERNS.some((re) => re.test(msg));
}

function getFriendlyStatusMessage(statusCode) {
  if (statusCode === 401) return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
  if (statusCode === 403) return 'Bạn không có quyền thực hiện thao tác này.';
  if (statusCode === 404) return 'Không tìm thấy dữ liệu yêu cầu.';
  if (statusCode === 408 || statusCode === 504) return 'Yêu cầu xử lý quá lâu. Vui lòng thử lại sau giây lát.';
  if (statusCode === 429) return 'Hệ thống đang bận do có nhiều yêu cầu cùng lúc. Vui lòng thử lại sau ít phút.';
  if (statusCode >= 500) return 'Thao tác chưa thể hoàn tất lúc này. Vui lòng thử lại sau giây lát.';
  return 'Thông tin gửi lên chưa hợp lệ. Vui lòng kiểm tra và thử lại.';
}

function sanitizeErrorPayload(statusCode, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;

  const isErrorResponse = statusCode >= 400 || body.success === false;
  if (!isErrorResponse) return body;

  const cloned = { ...body };
  const fallback = getFriendlyStatusMessage(statusCode);

  if (typeof cloned.message === 'string' && isTechnicalMessage(cloned.message)) {
    console.warn(`🛡️ [Sanitized API ${statusCode}]`, cloned.message.slice(0, 240));
    cloned.message = fallback;
  } else if (statusCode >= 500 && (!cloned.message || typeof cloned.message !== 'string')) {
    cloned.message = fallback;
  }

  if (typeof cloned.error === 'string' && (statusCode >= 500 || isTechnicalMessage(cloned.error))) {
    console.warn(`🛡️ [Sanitized API error field ${statusCode}]`, cloned.error.slice(0, 240));
    if (!cloned.message) cloned.message = fallback;
    delete cloned.error;
  }

  if (cloned.stack) {
    delete cloned.stack;
  }

  return cloned;
}

function sanitizeErrorResponseMiddleware(req, res, next) {
  const originalJson = res.json.bind(res);
  res.json = function sanitizedJson(body) {
    try {
      const safeBody = sanitizeErrorPayload(res.statusCode || 200, body);
      return originalJson(safeBody);
    } catch (_) {
      return originalJson(body);
    }
  };
  next();
}

module.exports = {
  sanitizeErrorResponseMiddleware,
  sanitizeErrorPayload,
  isTechnicalMessage,
  getFriendlyStatusMessage
};
