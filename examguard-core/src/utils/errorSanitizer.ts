/**
 * =========================================================================
 * FRONTEND USER-FRIENDLY ERROR SANITIZER
 * Chặn tuyệt đối các chuỗi lỗi kỹ thuật / hạ tầng (Network Error, timeout,
 * AxiosError, status code 500/502/503, Flask/FastAPI, Port, MongoDB/MySQL,
 * Gemini API, stack trace...) không cho hiển thị trong toast/popup người dùng.
 * =========================================================================
 */

const TECHNICAL_PATTERNS: RegExp[] = [
  /\bnetwork\s*error\b/i,
  /\berr_network\b/i,
  /\beconn(?:refused|reset|aborted)\b/i,
  /\betimedout\b/i,
  /\benotfound\b/i,
  /\baxioserror\b/i,
  /\bfailed to fetch\b/i,
  /\bload failed\b/i,
  /\btimeout of \d+\s*ms\b/i,
  /\brequest failed with status code\b/i,
  /\binternal server error\b/i,
  /\bbad gateway\b/i,
  /\bservice unavailable\b/i,
  /\bgateway timeout\b/i,
  /\b(?:500|502|503|504)\b/,
  /\b127\.0\.0\.1\b/,
  /\blocalhost(?::\d+)?\b/i,
  /\bport\s*\d{3,5}\b/i,
  /\b(?:flask|fastapi|uvicorn|onnx|mongodb|mongoose|mysql|sqlstate|redis|docker|nginx)\b/i,
  /\b(?:gemini_api_key|api[_ ]?key|googlegenai|quota|rate limit|resource_exhausted)\b/i,
  /\b(?:typeerror|referenceerror|syntaxerror|cannot read propert|is not defined|is not a function|unexpected token)\b/i,
  /không thể kết nối.*(?:api|máy chủ|server|dịch vụ|flask|fastapi|mạng)/i,
  /lỗi kết nối\s*(?:máy chủ|mạng|server|api|csdl)/i,
  /lỗi\s*(?:server|máy chủ|api|mạng|hệ thống nội bộ|xử lý ai gemini)/i,
  /mất kết nối\s*(?:mạng|server|máy chủ|api|ai)/i,
  /compiler trên máy chủ/i,
  /từ server\b/i,
  /\.env\b/i
];

export const DEFAULT_SAFE_ERROR =
  'Thao tác chưa thể hoàn tất lúc này. Vui lòng thử lại sau giây lát.';

export function isTechnicalErrorText(text?: string | null): boolean {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  return TECHNICAL_PATTERNS.some((re) => re.test(trimmed));
}

export function sanitizeUserMessage(
  rawMessage?: string | null,
  fallback: string = DEFAULT_SAFE_ERROR
): string {
  if (!rawMessage || typeof rawMessage !== 'string') return fallback;
  const trimmed = rawMessage.trim();
  if (!trimmed) return fallback;
  if (isTechnicalErrorText(trimmed)) {
    return fallback;
  }
  return trimmed;
}

export function getSafeErrorMessage(
  err: any,
  fallback: string = DEFAULT_SAFE_ERROR
): string {
  const status: number | undefined = err?.response?.status;
  const serverMsg =
    typeof err?.response?.data?.message === 'string'
      ? err.response.data.message
      : typeof err?.response?.data?.error === 'string'
      ? err.response.data.error
      : '';

  if (serverMsg && !isTechnicalErrorText(serverMsg)) {
    return serverMsg.trim();
  }

  // Không có response (mất mạng, timeout, proxy drop...) hoặc lỗi 5xx -> dùng thông điệp mềm
  if (!err?.response || (status && status >= 500)) {
    if (err?.code === 'ECONNABORTED' || status === 504 || status === 408) {
      return 'Yêu cầu xử lý lâu hơn dự kiến. Vui lòng thử lại sau giây lát.';
    }
    return fallback;
  }

  if (status === 401) {
    return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
  }
  if (status === 403) {
    return 'Bạn không có quyền thực hiện thao tác này.';
  }
  if (status === 404) {
    return 'Không tìm thấy dữ liệu yêu cầu.';
  }
  if (status === 429) {
    return 'Hệ thống đang bận do có nhiều yêu cầu cùng lúc. Vui lòng thử lại sau ít phút.';
  }

  const rawMsg = typeof err?.message === 'string' ? err.message : '';
  return sanitizeUserMessage(rawMsg, fallback);
}
