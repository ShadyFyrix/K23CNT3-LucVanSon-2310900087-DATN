/**
 * Express 5-compatible NoSQL Operator Sanitization Middleware.
 * NOTE: In Express 5, `req.query` is a getter-only property; never reassign `req.query = ...`.
 * - Mutates `req.body` and `req.params` in place to strip keys starting with `$` or containing `.`.
 * - Inspects `req.query` recursively and rejects requests containing MongoDB `$` operator keys (HTTP 400).
 */

function stripDangerousKeysInPlace(target, depth = 0) {
  if (!target || typeof target !== 'object' || depth > 12) return;
  if (Array.isArray(target)) {
    for (let i = 0; i < target.length; i++) {
      stripDangerousKeysInPlace(target[i], depth + 1);
    }
    return;
  }
  for (const key of Object.keys(target)) {
    if (key.startsWith('$') || key.includes('.') || key === '__proto__' || key === 'constructor' || key === 'prototype') {
      delete target[key];
      continue;
    }
    stripDangerousKeysInPlace(target[key], depth + 1);
  }
}

function hasDangerousQueryOperator(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 8) return false;
  if (Array.isArray(obj)) {
    return obj.some((item) => hasDangerousQueryOperator(item, depth + 1));
  }
  for (const key of Object.keys(obj)) {
    if (key.startsWith('$') || key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return true;
    }
    const val = obj[key];
    if (val && typeof val === 'object' && hasDangerousQueryOperator(val, depth + 1)) {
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
    return next(err);
  }
}

module.exports = {
  inputSanitizeMiddleware,
  stripDangerousKeysInPlace,
  hasDangerousQueryOperator,
};
