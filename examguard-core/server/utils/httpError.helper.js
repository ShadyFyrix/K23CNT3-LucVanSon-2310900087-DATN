function createHttpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

function sendControllerError(res, err, options = {}) {
  if (Number.isInteger(err?.status) && err.status >= 400 && err.status < 600) {
    return res.status(err.status).json({
      success: false,
      ...(err.code ? { code: err.code } : {}),
      message: err.message,
    });
  }

  if (err?.name === 'ValidationError' || err?.name === 'CastError') {
    return res.status(400).json({
      success: false,
      code: err.name === 'CastError' ? (options.castCode || 'INVALID_ID_OR_TYPE') : 'VALIDATION_ERROR',
      message: err.message,
    });
  }

  if (err?.code === 11000 || String(err?.message || '').includes('E11000')) {
    return res.status(409).json({
      success: false,
      code: 'DUPLICATE_KEY',
      message: options.duplicateMessage || 'Dữ liệu đã tồn tại trong hệ thống!',
    });
  }

  return res.status(500).json({
    success: false,
    message: err?.message || 'Lỗi máy chủ nội bộ!',
  });
}

module.exports = {
  createHttpError,
  sendControllerError,
};
