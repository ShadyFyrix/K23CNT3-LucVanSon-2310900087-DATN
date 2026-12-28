/**
 * Express 5-compatible NoSQL Operator Sanitization Middleware.
 * NOTE: In Express 5, `req.query` is a getter-only property; never reassign `req.query = ...`.
 * - Mutates `req.body` and `req.params` in place to strip keys starting with `$` or containing `.`.
 * - Rejects overly deep nested JSON payloads (> MAX_BODY_DEPTH) with HTTP 400 PAYLOAD_TOO_DEEP instead of bypassing sanitization.
 * - Inspects `req.query` recursively and rejects requests containing MongoDB `$` operator keys or excessive nesting (HTTP 400).
 */

const MAX_BODY_DEPTH = 12;
const MAX_QUERY_DEPTH = 8;

function createDepthError() {
  const err = new Error(`Cấu trúc dữ liệu JSON lồng vượt quá độ sâu an toàn cho phép (tối đa ${MAX_BODY_DEPTH} tầng)!`);
  err.status = 400;
  err.code = 'PAYLOAD_TOO_DEEP';
  return err;
}

function stripDangerousKeysInPlace(target, depth = 0, seen = new WeakSet()) {
  if (!target || typeof target !== 'object') return;
  if (seen.has(target)) return;
  seen.add(target);

  if (depth > MAX_BODY_DEPTH) {
    throw createDepthError();
  }

  if (Array.isArray(target)) {
    for (let i = 0; i < target.length; i++) {
      stripDangerousKeysInPlace(target[i], depth + 1, seen);
    }
    return;
  }
  for (const key of Object.keys(target)) {
    if (key.startsWith('$') || key.includes('.') || key === '__proto__' || key === 'constructor' || key === 'prototype') {
      delete target[key];
      continue;
    }
    stripDangerousKeysInPlace(target[key], depth + 1, seen);
  }
}

function hasDangerousQueryOperator(obj, depth = 0, seen = new WeakSet()) {
  if (!obj || typeof obj !== 'object') return false;
  if (seen.has(obj)) return false;
  seen.add(obj);

  if (depth > MAX_QUERY_DEPTH) return true;
  if (Array.isArray(obj)) {
    return obj.some((item) => hasDangerousQueryOperator(item, depth + 1, seen));
  }
  for (const key of Object.keys(obj)) {
    if (key.startsWith('$') || key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return true;
    }
    const val = obj[key];
    if (val && typeof val === 'object' && hasDangerousQueryOperator(val, depth + 1, seen)) {
      return true;
    }
  }
  return false;
}

function inputSanitizeMiddleware(req, res, next) {
  try {
    if (req.query && hasDangerousQueryOperator(req.query)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_QUERY_OPERATOR',
        message: 'Tham số truy vấn chứa toán tử không hợp lệ.',
      });
    }
    if (req.body && typeof req.body === 'object') {
      stripDangerousKeysInPlace(req.body);
    }
    if (req.params && typeof req.params === 'object') {
      stripDangerousKeysInPlace(req.params);
    }
    return next();
  } catch (err) {
    if (err && err.code === 'PAYLOAD_TOO_DEEP') {
      return res.status(400).json({
        success: false,
        code: 'PAYLOAD_TOO_DEEP',
        message: err.message,
      });
    }
    return next(err);
  }
}

module.exports = {
  inputSanitizeMiddleware,
  stripDangerousKeysInPlace,
  hasDangerousQueryOperator,
  MAX_BODY_DEPTH,
  MAX_QUERY_DEPTH,
};
