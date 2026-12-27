const crypto = require('crypto');

/**
 * =========================================================================
 * SAFE EXAM BROWSER (SEB) LOCKDOWN VERIFICATION
 *
 * SEB gắn vào MỌI request của nó 2 header băm:
 *   - X-SafeExamBrowser-ConfigKeyHash  = SHA256( <URL tuyệt đối> + ConfigKey )
 *   - X-SafeExamBrowser-RequestHash    = SHA256( <URL tuyệt đối> + BrowserExamKey )
 * Server chỉ tin SEB thật khi băm khớp với khóa do Giảng viên khai báo cho ca thi.
 * Mở bằng Chrome thường (kể cả giả User-Agent) sẽ không có / không khớp header → bị chặn.
 *
 * Lưu ý trung thực: ConfigKey KHÔNG thể tự tính từ tệp .seb vì SEB trộn thêm toàn bộ
 * thiết lập mặc định trước khi băm. Giảng viên phải copy Config Key hiển thị trong
 * SEB Config Tool / SEB (Hash Keys) dán vào ca thi.
 * =========================================================================
 */

const HEX64 = /^[a-f0-9]{64}$/;

function sha256Hex(input) {
  return crypto.createHash('sha256').update(String(input), 'utf8').digest('hex');
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a.trim().toLowerCase(), 'utf8');
  const bufB = Buffer.from(b.trim().toLowerCase(), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function normalizeKeyList(list) {
  const arr = Array.isArray(list)
    ? list
    : typeof list === 'string'
    ? list.split(/[\s,;]+/)
    : [];
  return Array.from(
    new Set(
      arr
        .map((k) => String(k || '').trim().toLowerCase())
        .filter((k) => HEX64.test(k))
    )
  );
}

function getPublicBaseUrl(req) {
  const fromEnv = String(process.env.PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');
  if (fromEnv) return fromEnv;
  const host = typeof req.get === 'function' ? req.get('host') : (req.headers?.host || '');
  return `${req.protocol || 'http'}://${host}`;
}

function buildAbsoluteRequestUrl(req) {
  const original = String(req.originalUrl || req.url || '').split('#')[0];
  return `${getPublicBaseUrl(req)}${original}`;
}

function readHeader(req, name) {
  const h = req.headers || {};
  const v = h[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
}

const SEB_UA_REGEX = /(SEB|SafeExamBrowser)\/\d/i;

/**
 * @returns {{ ok: boolean, mode: 'CONFIG_KEY'|'BROWSER_EXAM_KEY'|'UA_ONLY'|'NONE', reason: string }}
 */
function verifySebRequest(req, { configKeys = [], browserExamKeys = [] } = {}) {
  const cks = normalizeKeyList(configKeys);
  const beks = normalizeKeyList(browserExamKeys);
  const url = buildAbsoluteRequestUrl(req);

  const cfgHeader = readHeader(req, 'x-safeexambrowser-configkeyhash');
  const bekHeader = readHeader(req, 'x-safeexambrowser-requesthash');

  if (cks.length > 0 || beks.length > 0) {
    if (cfgHeader && cks.some((k) => safeEqualHex(sha256Hex(url + k), cfgHeader))) {
      return { ok: true, mode: 'CONFIG_KEY', reason: 'Config Key hợp lệ' };
    }
    if (bekHeader && beks.some((k) => safeEqualHex(sha256Hex(url + k), bekHeader))) {
      return { ok: true, mode: 'BROWSER_EXAM_KEY', reason: 'Browser Exam Key hợp lệ' };
    }
    return {
      ok: false,
      mode: 'NONE',
      reason: cfgHeader || bekHeader
        ? 'Băm Safe Exam Browser không khớp khóa của ca thi (sai cấu hình .seb hoặc bị can thiệp).'
        : 'Không nhận được chữ ký Safe Exam Browser. Hãy mở ca thi bằng đúng tệp .seb của ca.',
    };
  }

  // Chưa khai báo khóa → chỉ kiểm tra User-Agent (YẾU: có thể bị giả mạo)
  const ua = String(readHeader(req, 'user-agent') || '');
  if (SEB_UA_REGEX.test(ua)) {
    return { ok: true, mode: 'UA_ONLY', reason: 'Chỉ kiểm tra User-Agent (chưa khai báo Config Key — mức bảo đảm thấp).' };
  }
  return {
    ok: false,
    mode: 'NONE',
    reason: 'Ca thi yêu cầu Safe Exam Browser nhưng trình duyệt hiện tại không phải SEB.',
  };
}

function checkSebLockdown(req, sessionDoc, effectiveConfig) {
  if (!effectiveConfig || !effectiveConfig.requireSebLockdown) {
    return { required: false, ok: true, mode: 'NONE', reason: '' };
  }
  const raw = (sessionDoc && sessionDoc.proctorConfig) || {};
  const res = verifySebRequest(req, {
    configKeys: raw.sebConfigKeys,
    browserExamKeys: raw.sebBrowserExamKeys,
  });
  return { required: true, ...res };
}

module.exports = {
  sha256Hex,
  normalizeKeyList,
  buildAbsoluteRequestUrl,
  verifySebRequest,
  checkSebLockdown,
};
