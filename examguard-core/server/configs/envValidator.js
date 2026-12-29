const crypto = require('crypto');

const WEAK_PLACEHOLDERS = new Set([
  '',
  'examguard_default_secret',
  'examguard_default_refresh_secret',
  'examguard_super_secret_jwt_key_2026',
  'ExamGuard_AI_Internal_Microservice_Secret_Key_999',
  'ChangeMe_JWT_Secret_AtLeast32Chars!',
  'ChangeMe_Refresh_Secret_AtLeast32Chars!',
  'ChangeMe_Internal_Secret_2026!',
  'ChangeMe_MySQL_Root_2026!',
  'lvson2005',
]);

function isProduction() {
  return String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
}

function getSecret(envKey, devFallback) {
  const raw = String(process.env[envKey] || '').trim();
  if (isProduction()) {
    if (!raw || WEAK_PLACEHOLDERS.has(raw) || raw.length < 16) {
      throw new Error(
        `❌ SECURITY ERROR: Environment variable ${envKey} must be set to a strong non-default secret (>= 16 chars) in production.`
      );
    }
    return raw;
  }
  return raw || devFallback;
}

function escapeRegex(str = '') {
  return String(str).replace(/\0/g, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizePagination(rawPage, rawLimit, { defaultLimit = 20, maxLimit = 200 } = {}) {
  const parsedPage = Number.parseInt(rawPage, 10);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

  const parsedLimit = Number.parseInt(rawLimit, 10);
  const baseLimit = Number.isFinite(parsedLimit) && parsedLimit >= 1 ? parsedLimit : defaultLimit;
  const limit = Math.min(maxLimit, Math.max(1, baseLimit));

  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
}

function maskStreamUrl(url) {
  if (!url || typeof url !== 'string') return url;
  return url.replace(/^((?:rtsps?|https?):\/\/)([^:@/\s]+):([^@/\s]+)@/i, '$1***:***@');
}

function timingSafeCompare(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function validateStartupEnv() {
  if (!isProduction()) return;
  getSecret('JWT_SECRET', '');
  getSecret('JWT_REFRESH_SECRET', '');
  getSecret('INTERNAL_AI_SECRET', '');
}

module.exports = {
  isProduction,
  getSecret,
  escapeRegex,
  normalizePagination,
  maskStreamUrl,
  timingSafeCompare,
  validateStartupEnv,
};
