const auditLogService = require('../services/auditLog.service');

exports.getLogs = async (req, res) => {
  try {
    const page = req.query.page;
    const limit = req.query.limit;
    const action = req.query.action || null;
    const startDate = req.query.startDate || null;
    const endDate = req.query.endDate || null;

    const data = await auditLogService.getLogs({ page, limit, action, startDate, endDate });

    res.json({ success: true, data });
  } catch (err) {
    const status = err.status || err.statusCode || 500;
    res.status(status).json({
      success: false,
      code: err.code || (status === 400 ? 'INVALID_QUERY' : 'AUDIT_LOG_ERROR'),
      message: status === 400 ? err.message : ('Lỗi khi lấy nhật ký: ' + err.message)
    });
  }
};
