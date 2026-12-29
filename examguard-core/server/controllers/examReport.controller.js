/**
 * Exam Report, Multi-Level Digital Signing, Versioning, Amendment & Consolidated Report Controller
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const ExamSession = require('../models/examSession.model');
const Teacher = require('../models/teacher.model');
const ExamReportVersion = require('../models/examReportVersion.model');
const ConsolidatedReport = require('../models/consolidatedReport.model');
const {
  isExamOfficeUser,
  isUserAssignedToSession,
} = require('../middlewares/examAuth.middleware');
const { evaluateProctorReadiness } = require('../utils/examSessionSchedule.helper');
const {
  buildCanonicalDatasetForSessions,
  recordSessionEvent,
  formatVnDateTime,
} = require('../services/examTimeline.service');
const { buildThreeSheetReportXlsx } = require('../services/examReportExcel.service');
const {
  signXlsxBuffer,
  verifyOoxmlSignatures,
  sha256Hex,
} = require('../services/ooxmlSignature.service');
const { getOrCreateTestCA, repairUtf8Mojibake } = require('../services/testCert.service');
const socketService = require('../services/socket.service');

const REPORTS_DIR = path.join(__dirname, '..', '..', 'uploads', 'exam-reports');

function ensureReportsDir() {
  if (!fs.existsSync(REPORTS_DIR)) {
    fs.mkdirSync(REPORTS_DIR, { recursive: true });
  }
}

function getVerifyBaseUrl(req) {
  if (process.env.PUBLIC_APP_URL) {
    return String(process.env.PUBLIC_APP_URL).replace(/\/+$/, '');
  }
  const origin = req?.headers?.origin;
  if (origin && /^https?:\/\//i.test(origin)) {
    return origin.replace(/\/+$/, '');
  }
  const proto = String(req?.headers?.['x-forwarded-proto'] || req?.protocol || 'http').split(',')[0].trim();
  const host = req?.headers?.host || 'localhost:5000';
  return `${proto}://${host}`;
}

function generateQrToken() {
  return crypto.randomBytes(16).toString('hex');
}

function userMatchesTarget(user, targetRef) {
  if (!user || !targetRef) return false;
  const targetId = String(typeof targetRef === 'object' && targetRef._id ? targetRef._id : targetRef);
  const userIds = [user._id, user.id, user.teacherId].filter(Boolean).map(String);
  if (userIds.includes(targetId)) return true;
  if (typeof targetRef === 'object' && targetRef.email && user.email) {
    return String(targetRef.email).trim().toLowerCase() === String(user.email).trim().toLowerCase();
  }
  return false;
}

/**
 * [GET] /api/reports/timeline?sessionId=... (or sessionIds=id1,id2)
 * Shared 3-tab canonical dataset for Web Timeline.
 * Enforces RBAC: Exam Office sees any session; proctors/inspectors see ONLY assigned sessions.
 */
exports.getTimelineData = async (req, res) => {
  try {
    const rawIds = req.query.sessionIds
      ? String(req.query.sessionIds).split(',').map((s) => s.trim()).filter(Boolean)
      : req.query.sessionId
      ? [String(req.query.sessionId).trim()]
      : [];

    let targetSessionIds = [];

    if (rawIds.length > 0) {
      const invalidIds = rawIds.filter((id) => !mongoose.Types.ObjectId.isValid(id));
      if (invalidIds.length > 0) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_SESSION_ID',
          message: 'Mã định danh ca thi trên đường dẫn không hợp lệ!',
        });
      }

      const foundSessions = await ExamSession.find({ _id: { $in: rawIds } })
        .select('proctor1 proctor2 inspector code')
        .lean();

      if (foundSessions.length === 0) {
        return res.status(404).json({
          success: false,
          code: 'SESSION_NOT_FOUND',
          message: 'Không tìm thấy ca thi tương ứng với mã định danh yêu cầu!',
        });
      }

      if (!isExamOfficeUser(req.user)) {
        for (const s of foundSessions) {
          const ok = await isUserAssignedToSession(req.user, s);
          if (!ok) {
            return res.status(403).json({
              success: false,
              code: 'PROCTOR_NOT_ASSIGNED',
              message: `Bạn không được phân công vào ca thi ${s.code} nên không có quyền xem dữ liệu chi tiết.`,
            });
          }
        }
      }

      targetSessionIds = foundSessions.map((s) => String(s._id));
    } else {
      // Default (không truyền sessionId): liệt kê tối đa 10 ca thi gần nhất mà người dùng có quyền xem
      let filter = {};
      if (!isExamOfficeUser(req.user)) {
        const candidateIds = [req.user?._id, req.user?.id, req.user?.teacherId]
          .filter((x) => x && mongoose.Types.ObjectId.isValid(x))
          .map((x) => new mongoose.Types.ObjectId(String(x)));
        try {
          if (req.user) {
            const teacherOr = [];
            if (req.user._id && mongoose.Types.ObjectId.isValid(req.user._id)) {
              teacherOr.push({ userId: req.user._id });
            }
            if (req.user.email) {
              teacherOr.push({ email: String(req.user.email).trim().toLowerCase() });
              teacherOr.push({ email: req.user.email });
            }
            if (teacherOr.length > 0) {
              const tDoc = await Teacher.findOne({ $or: teacherOr }).select('_id').lean();
              if (tDoc?._id) candidateIds.push(new mongoose.Types.ObjectId(String(tDoc._id)));
            }
          }
        } catch (_) {}

        filter = {
          $or: [
            { proctor1: { $in: candidateIds } },
            { proctor2: { $in: candidateIds } },
            { inspector: { $in: candidateIds } },
          ],
        };
      }
      const recent = await ExamSession.find(filter)
        .sort({ startTime: -1 })
        .limit(10)
        .select('_id')
        .lean();
      targetSessionIds = recent.map((s) => String(s._id));
    }

    const dataset = await buildCanonicalDatasetForSessions(targetSessionIds);

    // Attach proctor readiness & latest report versions per session
    const sessionsFull = await ExamSession.find({ _id: { $in: targetSessionIds } })
      .populate('proctor1', 'fullName name email')
      .populate('proctor2', 'fullName name email')
      .lean();
    const readinessBySession = {};
    for (const s of sessionsFull) {
      readinessBySession[String(s._id)] = evaluateProctorReadiness(s);
    }

    const versions = await ExamReportVersion.find({ session: { $in: targetSessionIds } })
      .sort({ versionNumber: -1, createdAt: -1 })
      .select('-snapshotData')
      .lean();

    return res.json({
      success: true,
      data: {
        ...dataset,
        readinessBySession,
        reportVersions: versions,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * [GET] /api/reports/sessions/:sessionId/versions
 */
exports.listSessionReportVersions = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const versions = await ExamReportVersion.find({ session: sessionId })
      .sort({ reportKind: 1, versionNumber: -1, createdAt: -1 })
      .select('-snapshotData')
      .lean();

    const normalizedVersions = versions.map((v) => ({
      ...v,
      signatures: (v.signatures || []).map((s) => ({
        ...s,
        certSubject: repairUtf8Mojibake(s.certSubject),
        certIssuer: repairUtf8Mojibake(s.certIssuer),
      })),
    }));

    const session = await ExamSession.findById(sessionId)
      .populate('proctor1', 'fullName name email')
      .populate('proctor2', 'fullName name email')
      .select('code title status examType proctor1 proctor2 startTime endTime')
      .lean();

    return res.json({
      success: true,
      data: {
        session,
        readiness: evaluateProctorReadiness(session),
        versions: normalizedVersions,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * [POST] /api/reports/sessions/:sessionId/versions
 * Freeze canonical 3-sheet snapshot into a new .xlsx version BEFORE signature 1.
 * If an unpublished version already exists, mark it SUPERSEDED (requires revisionReason) and reset to 0 signatures.
 */
exports.createSessionReportVersion = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { revisionReason = '' } = req.body || {};

    const session = await ExamSession.findById(sessionId)
      .populate('proctor1', 'fullName name email')
      .populate('proctor2', 'fullName name email');

    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }
    if (session.status !== 'COMPLETED') {
      return res.status(400).json({
        success: false,
        code: 'SESSION_NOT_COMPLETED',
        message: 'Quy trình chốt và ký biên bản chỉ bắt đầu sau khi ca thi đã KẾT THÚC (COMPLETED).',
      });
    }

    const readiness = evaluateProctorReadiness(session);
    if (!readiness.isReady) {
      return res.status(409).json({
        success: false,
        code: readiness.code,
        message: readiness.message,
      });
    }

    // Check if an official published version already exists
    const publishedVersion = await ExamReportVersion.findOne({
      session: session._id,
      reportKind: 'SESSION_MINUTES',
      status: 'PUBLISHED',
    });
    if (publishedVersion) {
      return res.status(409).json({
        success: false,
        code: 'ALREADY_PUBLISHED_USE_AMENDMENT',
        message:
          'Biên bản ca thi đã được ký đủ 3 cấp và phát hành. Không thể sửa bản gốc — vui lòng lập Biên bản đính chính liên kết với bản gốc!',
      });
    }

    // Check active unpublished version
    const activePrev = await ExamReportVersion.findOne({
      session: session._id,
      reportKind: 'SESSION_MINUTES',
      status: { $in: ['LOCKED_FOR_SIGNING', 'SIGNED_P1', 'SIGNED_P2'] },
    }).sort({ versionNumber: -1 });

    if (activePrev && !String(revisionReason || '').trim()) {
      return res.status(400).json({
        success: false,
        code: 'REVISION_REASON_REQUIRED',
        message:
          'Đã có phiên bản biên bản đang chờ ký. Khi tạo phiên bản mới trước phát hành, bắt buộc phải ghi rõ lý do!',
      });
    }

    const latestAny = await ExamReportVersion.findOne({
      session: session._id,
      reportKind: 'SESSION_MINUTES',
    })
      .sort({ versionNumber: -1 })
      .select('versionNumber')
      .lean();

    const nextVersionNumber = (latestAny?.versionNumber || 0) + 1;

    // Supersede previous unpublished version (locks it from further signing or publishing)
    if (activePrev) {
      activePrev.status = 'SUPERSEDED';
      activePrev.supersededAt = new Date();
      activePrev.supersededBy = req.user?._id || null;
      await activePrev.save();

      await recordSessionEvent({
        sessionId: session._id,
        sessionCode: session.code,
        eventType: 'REPORT_SUPERSEDED',
        category: 'REPORT_SIGNING',
        severity: 'MEDIUM',
        actorId: req.user?._id || null,
        actorName: req.user?.fullName || req.user?.name || req.user?.email || 'Cán bộ',
        reportVersionId: activePrev._id,
        summary: `Hủy hiệu lực biên bản ${activePrev.reportCode} (v${activePrev.versionNumber}) để lập bản mới v${nextVersionNumber}. Lý do: ${String(revisionReason).trim()}`,
        source: 'REPORT_WORKFLOW',
      });
    }

    // Build canonical 3-sheet dataset (always full session scope, completely independent of web UI filters)
    const dataset = await buildCanonicalDatasetForSessions([session._id]);
    const qrToken = generateQrToken();
    const reportCode = `BB-${session.code}-V${nextVersionNumber}`;
    const verifyUrl = `${getVerifyBaseUrl(req)}/verify-report/${qrToken}`;

    const xlsxBuffer = await buildThreeSheetReportXlsx({
      dataset,
      reportMeta: {
        reportCode,
        reportKind: 'SESSION_MINUTES',
        title: `BIÊN BẢN CA THI ${session.code}`,
        versionNumber: nextVersionNumber,
        revisionReason: String(revisionReason || '').trim(),
        signers: {
          proctor1Name: session.proctor1?.fullName || session.proctor1?.name || '',
          proctor1Email: session.proctor1?.email || '',
          proctor2Name: session.proctor2?.fullName || session.proctor2?.name || '',
          proctor2Email: session.proctor2?.email || '',
        },
      },
      qrUrl: verifyUrl,
    });

    ensureReportsDir();
    const fileName = `${reportCode.replace(/[^a-zA-Z0-9_-]/g, '_')}.xlsx`;
    const filePath = path.join(REPORTS_DIR, fileName);
    fs.writeFileSync(filePath, xlsxBuffer);

    const baseHash = sha256Hex(xlsxBuffer);
    const created = await ExamReportVersion.create({
      session: session._id,
      sessionCode: session.code,
      reportCode,
      reportKind: 'SESSION_MINUTES',
      versionNumber: nextVersionNumber,
      previousVersionId: activePrev ? activePrev._id : null,
      revisionReason: String(revisionReason || '').trim(),
      status: 'LOCKED_FOR_SIGNING',
      snapshotData: dataset,
      filePath,
      fileName,
      baseFileSha256: baseHash,
      fileSha256: baseHash,
      qrToken,
      qrActive: false, // Only activated once all 3 signatures complete!
      signatures: [],
      createdBy: req.user?._id || null,
    });

    await recordSessionEvent({
      sessionId: session._id,
      sessionCode: session.code,
      eventType: 'REPORT_VERSION_CREATED',
      category: 'REPORT_SIGNING',
      severity: 'INFO',
      actorId: req.user?._id || null,
      actorName: req.user?.fullName || req.user?.name || req.user?.email || 'Cán bộ',
      reportVersionId: created._id,
      summary: `Chốt biên bản ${reportCode} (v${nextVersionNumber}, 0/3 chữ ký) sẵn sàng cho Giám thị 1 ký.`,
      source: 'REPORT_WORKFLOW',
    });

    try {
      socketService.emitRoomBroadcast(session._id, 'report:status_changed', {
        sessionId: String(session._id),
        reportVersionId: String(created._id),
        reportCode: created.reportCode,
        status: created.status,
      });
    } catch (_) {}

    const plain = created.toObject();
    delete plain.snapshotData;

    return res.status(201).json({
      success: true,
      message: `Đã chốt biên bản ${reportCode} (0/3 chữ ký). Vui lòng ký theo thứ tự: Giám thị 1 → Giám thị 2 → Phòng khảo thí.`,
      data: plain,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * [POST] /api/reports/versions/:versionId/sign
 * Sequential 3-level OOXML signing:
 *   Level 1: PROCTOR_1  (LOCKED_FOR_SIGNING -> SIGNED_P1)
 *   Level 2: PROCTOR_2  (SIGNED_P1 -> SIGNED_P2)
 *   Level 3: EXAM_OFFICE (SIGNED_P2 -> PUBLISHED + qrActive=true)
 */
exports.signSessionReportVersion = async (req, res) => {
  try {
    const { versionId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(versionId)) {
      return res.status(400).json({ success: false, code: 'INVALID_VERSION_ID', message: 'Mã phiên bản biên bản không hợp lệ!' });
    }
    const { providerType = 'TEST_CERT', comment = '' } = req.body || {};

    const report = await ExamReportVersion.findById(versionId);
    if (!report) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy phiên bản biên bản!' });
    }

    if (report.status === 'SUPERSEDED') {
      return res.status(409).json({
        success: false,
        code: 'VERSION_SUPERSEDED',
        message: 'Phiên bản biên bản này đã bị thay thế bởi phiên bản mới hơn, không được phép ký tiếp hay phát hành!',
      });
    }
    if (report.status === 'PUBLISHED') {
      return res.status(409).json({
        success: false,
        code: 'VERSION_ALREADY_PUBLISHED',
        message: 'Biên bản này đã ký đủ 3 cấp và phát hành chính thức!',
      });
    }

    const session = await ExamSession.findById(report.session)
      .populate('proctor1', 'fullName name email')
      .populate('proctor2', 'fullName name email');
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi liên kết!' });
    }

    // Determine required next signer level from current status
    let expectedLevel;
    let expectedRoleCode;
    let expectedRoleLabel;
    let nextStatus;

    if (report.status === 'LOCKED_FOR_SIGNING') {
      expectedLevel = 1;
      expectedRoleCode = 'PROCTOR_1';
      expectedRoleLabel = 'Giám thị 1';
      nextStatus = 'SIGNED_P1';
      if (!userMatchesTarget(req.user, session.proctor1)) {
        return res.status(403).json({
          success: false,
          code: 'WRONG_SIGNING_ORDER_OR_SIGNER',
          message: `Lượt ký hiện tại là cấp 1 (Giám thị 1: ${session.proctor1?.fullName || session.proctor1?.email || 'Chưa gán'}). Bạn không được phép ký thay hoặc ký sai thứ tự!`,
        });
      }
    } else if (report.status === 'SIGNED_P1') {
      expectedLevel = 2;
      expectedRoleCode = 'PROCTOR_2';
      expectedRoleLabel = 'Giám thị 2';
      nextStatus = 'SIGNED_P2';
      if (!userMatchesTarget(req.user, session.proctor2)) {
        return res.status(403).json({
          success: false,
          code: 'WRONG_SIGNING_ORDER_OR_SIGNER',
          message: `Lượt ký hiện tại là cấp 2 (Giám thị 2: ${session.proctor2?.fullName || session.proctor2?.email || 'Chưa gán'}). Giám thị 2 chỉ ký sau Giám thị 1 và không được ký lặp!`,
        });
      }
    } else if (report.status === 'SIGNED_P2') {
      expectedLevel = 3;
      expectedRoleCode = 'EXAM_OFFICE';
      expectedRoleLabel = 'Phòng khảo thí';
      nextStatus = 'PUBLISHED';
      if (!isExamOfficeUser(req.user)) {
        return res.status(403).json({
          success: false,
          code: 'WRONG_SIGNING_ORDER_OR_SIGNER',
          message: 'Lượt ký hiện tại là cấp 3 (Phòng khảo thí kiểm tra và ký duyệt phát hành).',
        });
      }
    } else {
      return res.status(400).json({ success: false, message: `Trạng thái biên bản không hợp lệ: ${report.status}` });
    }

    // Prevent duplicate signing by the same user at same level
    if (report.signatures.some((s) => s.level === expectedLevel)) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_SIGNATURE',
        message: `Cấp ký ${expectedRoleLabel} đã được thực hiện trước đó!`,
      });
    }

    if (!report.filePath || !fs.existsSync(report.filePath)) {
      return res.status(500).json({ success: false, message: 'Không tìm thấy tệp Excel gốc của biên bản trên máy chủ!' });
    }

    const currentBuffer = fs.readFileSync(report.filePath);
    const signerName = req.user?.fullName || req.user?.name || req.user?.email || expectedRoleLabel;
    const signerEmail = req.user?.email || '';
    const now = new Date();

    const signOut = await signXlsxBuffer(currentBuffer, {
      signerIdentity: {
        signerKey: `${expectedRoleCode}_${String(req.user?._id || req.user?.id || signerEmail)}`,
        commonName: signerName,
        email: signerEmail,
        orgUnit: expectedRoleLabel,
      },
      signerRoleLabel: expectedRoleLabel,
      comment:
        String(comment || '').trim() ||
        `${expectedRoleLabel} (${signerName}) ký xác nhận ${report.reportCode}`,
      providerType,
      signedAt: now,
    });

    // Write signed buffer atomically
    const tmpPath = `${report.filePath}.tmp`;
    fs.writeFileSync(tmpPath, signOut.signedBuffer);
    fs.renameSync(tmpPath, report.filePath);

    const sigEntry = {
      level: expectedLevel,
      roleCode: expectedRoleCode,
      roleLabel: expectedRoleLabel,
      signerUser: req.user._id || req.user.id,
      signerName,
      signerEmail,
      signedAt: now,
      providerType: signOut.signResult.providerType,
      certSubject: signOut.signResult.certSubject,
      certIssuer: signOut.signResult.certIssuer,
      certSerial: signOut.signResult.certSerial,
      certThumbprint: signOut.signResult.certThumbprint,
      signaturePartPath: signOut.signaturePartPath,
      fileSha256AfterSign: signOut.fileSha256,
      comment: String(comment || '').trim(),
    };

    const prevStatus = report.status;
    const updateDoc = {
      $set: {
        status: nextStatus,
        fileSha256: signOut.fileSha256,
        ...(nextStatus === 'PUBLISHED' ? { qrActive: true, publishedAt: now } : {}),
      },
      $push: { signatures: sigEntry },
    };

    // Optimistic concurrency guard on previous status
    const updated = await ExamReportVersion.findOneAndUpdate(
      { _id: report._id, status: prevStatus },
      updateDoc,
      { new: true }
    ).select('-snapshotData');

    if (!updated) {
      return res.status(409).json({
        success: false,
        code: 'CONCURRENT_SIGN_CONFLICT',
        message: 'Trạng thái biên bản vừa thay đổi bởi thao tác khác. Vui lòng tải lại và kiểm tra.',
      });
    }

    await recordSessionEvent({
      sessionId: session._id,
      sessionCode: session.code,
      eventType: nextStatus === 'PUBLISHED' ? 'REPORT_PUBLISHED' : 'REPORT_SIGNED',
      category: 'REPORT_SIGNING',
      severity: 'INFO',
      occurredAt: now,
      actorId: req.user?._id || null,
      actorName: signerName,
      actorRole: expectedRoleLabel,
      reportVersionId: updated._id,
      summary:
        nextStatus === 'PUBLISHED'
          ? `${expectedRoleLabel} (${signerName}) đã ký duyệt cấp 3 và PHÁT HÀNH chính thức ${updated.reportCode} (đã kích hoạt mã QR).`
          : `${expectedRoleLabel} (${signerName}) đã ký số cấp ${expectedLevel}/3 cho biên bản ${updated.reportCode}.`,
      source: 'REPORT_WORKFLOW',
      metadata: {
        level: expectedLevel,
        providerType: sigEntry.providerType,
        signaturePartPath: sigEntry.signaturePartPath,
        fileSha256: signOut.fileSha256,
      },
    });

    try {
      socketService.emitRoomBroadcast(session._id, 'report:status_changed', {
        sessionId: String(session._id),
        reportVersionId: String(updated._id),
        reportCode: updated.reportCode,
        status: updated.status,
        signaturesCount: updated.signatures.length,
      });
    } catch (_) {}

    return res.json({
      success: true,
      message:
        nextStatus === 'PUBLISHED'
          ? `Đã ký duyệt cấp 3 và phát hành chính thức ${updated.reportCode}! Mã QR xác minh đã được kích hoạt.`
          : `Đã ký số thành công cấp ${expectedLevel}/3 (${expectedRoleLabel}) cho ${updated.reportCode}.`,
      data: updated,
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      code: error.code || null,
      message: error.message,
    });
  }
};

/**
 * [POST] /api/reports/versions/:versionId/amendments
 * Create a signed Amendment report linked to a PUBLISHED original report (never mutates the original file).
 */
exports.createAmendmentReport = async (req, res) => {
  try {
    const { versionId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(versionId)) {
      return res.status(400).json({ success: false, code: 'INVALID_VERSION_ID', message: 'Mã phiên bản biên bản không hợp lệ!' });
    }
    const { amendmentNote = '' } = req.body || {};

    if (!String(amendmentNote || '').trim()) {
      return res.status(400).json({
        success: false,
        message: 'Bắt buộc ghi rõ nội dung / lý do lập biên bản đính chính!',
      });
    }

    const parent = await ExamReportVersion.findById(versionId);
    if (!parent) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy biên bản gốc!' });
    }
    if (parent.status !== 'PUBLISHED') {
      return res.status(409).json({
        success: false,
        message: 'Chỉ lập biên bản đính chính sau khi biên bản gốc đã được phát hành (PUBLISHED). Trước phát hành hãy tạo phiên bản mới!',
      });
    }

    const session = await ExamSession.findById(parent.session);
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }

    const existingAmendments = await ExamReportVersion.countDocuments({
      parentReportId: parent._id,
      reportKind: 'AMENDMENT',
    });
    const amendIndex = existingAmendments + 1;

    const dataset = await buildCanonicalDatasetForSessions([session._id]);
    const qrToken = generateQrToken();
    const reportCode = `DC-${session.code}-A${amendIndex}`;
    const verifyUrl = `${getVerifyBaseUrl(req)}/verify-report/${qrToken}`;

    const xlsxBuffer = await buildThreeSheetReportXlsx({
      dataset,
      reportMeta: {
        reportCode,
        reportKind: 'AMENDMENT',
        title: `BIÊN BẢN ĐÍNH CHÍNH CA THI ${session.code}`,
        versionNumber: amendIndex,
        parentReportCode: parent.reportCode,
        amendmentNote: String(amendmentNote).trim(),
        signers: {
          proctor1Name: session.proctor1?.fullName || session.proctor1?.name || '',
          proctor1Email: session.proctor1?.email || '',
          proctor2Name: session.proctor2?.fullName || session.proctor2?.name || '',
          proctor2Email: session.proctor2?.email || '',
        },
      },
      qrUrl: verifyUrl,
    });

    ensureReportsDir();
    const fileName = `${reportCode.replace(/[^a-zA-Z0-9_-]/g, '_')}.xlsx`;
    const filePath = path.join(REPORTS_DIR, fileName);
    fs.writeFileSync(filePath, xlsxBuffer);

    const baseHash = sha256Hex(xlsxBuffer);
    const created = await ExamReportVersion.create({
      session: session._id,
      sessionCode: session.code,
      reportCode,
      reportKind: 'AMENDMENT',
      versionNumber: amendIndex,
      parentReportId: parent._id,
      amendmentNote: String(amendmentNote).trim(),
      status: 'LOCKED_FOR_SIGNING',
      snapshotData: dataset,
      filePath,
      fileName,
      baseFileSha256: baseHash,
      fileSha256: baseHash,
      qrToken,
      qrActive: false,
      signatures: [],
      createdBy: req.user?._id || null,
    });

    await recordSessionEvent({
      sessionId: session._id,
      sessionCode: session.code,
      eventType: 'AMENDMENT_CREATED',
      category: 'REPORT_SIGNING',
      severity: 'MEDIUM',
      actorId: req.user?._id || null,
      actorName: req.user?.fullName || req.user?.name || req.user?.email || 'Phòng khảo thí',
      reportVersionId: created._id,
      summary: `Lập Biên bản đính chính ${reportCode} liên kết bản gốc ${parent.reportCode}. Nội dung: ${String(amendmentNote).trim()}`,
      source: 'REPORT_WORKFLOW',
    });

    const plain = created.toObject();
    delete plain.snapshotData;

    return res.status(201).json({
      success: true,
      message: `Đã lập Biên bản đính chính ${reportCode} (giữ nguyên bản gốc ${parent.reportCode}). Vui lòng ký đủ 3 cấp để phát hành.`,
      data: plain,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * [GET] /api/reports/versions/:versionId/download
 */
exports.downloadReportVersion = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.versionId)) {
      return res.status(400).json({ success: false, code: 'INVALID_VERSION_ID', message: 'Mã phiên bản biên bản không hợp lệ!' });
    }
    const report = await ExamReportVersion.findById(req.params.versionId).lean();
    if (!report) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy biên bản!' });
    }
    if (!isExamOfficeUser(req.user)) {
      const session = await ExamSession.findById(report.session).select('proctor1 proctor2 inspector').lean();
      const allowed = await isUserAssignedToSession(req.user, session);
      if (!allowed) {
        return res.status(403).json({ success: false, message: 'Bạn không có quyền tải biên bản của ca thi này.' });
      }
    }
    if (!report.filePath || !fs.existsSync(report.filePath)) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tệp Excel biên bản trên máy chủ.' });
    }
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${report.fileName || `${report.reportCode}.xlsx`}"`);
    return res.sendFile(path.resolve(report.filePath));
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * [GET] /api/reports/versions/:versionId/inspect-signatures
 */
exports.inspectVersionSignatures = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.versionId)) {
      return res.status(400).json({ success: false, code: 'INVALID_VERSION_ID', message: 'Mã phiên bản biên bản không hợp lệ!' });
    }
    const report = await ExamReportVersion.findById(req.params.versionId).lean();
    if (!report || !report.filePath || !fs.existsSync(report.filePath)) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tệp biên bản.' });
    }
    const buf = fs.readFileSync(report.filePath);
    const verification = await verifyOoxmlSignatures(buf);
    return res.json({ success: true, data: verification });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * [GET] /api/reports/sessions/:sessionId/export-preview
 * Export unsigned 3-sheet Excel preview of full canonical session data (independent of web UI filters).
 */
exports.exportSessionPreviewExcel = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const session = await ExamSession.findById(sessionId).select('code title').lean();
    if (!session) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy ca thi!' });
    }
    const dataset = await buildCanonicalDatasetForSessions([sessionId]);
    const buf = await buildThreeSheetReportXlsx({
      dataset,
      reportMeta: {
        reportCode: `PREVIEW-${session.code}`,
        reportKind: 'SESSION_MINUTES',
        title: `BẢN XEM TRƯỚC BIÊN BẢN CA THI ${session.code}`,
        versionNumber: 0,
      },
      qrUrl: '',
    });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="preview_${session.code}.xlsx"`);
    return res.send(buf);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * [GET] /api/reports/consolidated
 */
exports.listConsolidatedReports = async (req, res) => {
  try {
    const reports = await ConsolidatedReport.find()
      .sort({ createdAt: -1 })
      .select('-snapshotData')
      .populate('includedReportVersions', 'reportCode sessionCode versionNumber status publishedAt')
      .lean();

    // Also list eligible PUBLISHED session reports so Exam Office can pick them
    const eligibleSessionReports = await ExamReportVersion.find({
      reportKind: 'SESSION_MINUTES',
      status: 'PUBLISHED',
    })
      .sort({ publishedAt: -1 })
      .select('reportCode session sessionCode versionNumber publishedAt fileSha256 signatures')
      .populate('session', 'code title startTime endTime room subject')
      .lean();

    return res.json({
      success: true,
      data: {
        reports,
        eligibleSessionReports,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * [POST] /api/reports/consolidated
 * Create a Consolidated Report from strictly PUBLISHED (3-level signed) session reports.
 */
exports.createConsolidatedReport = async (req, res) => {
  try {
    const {
      title,
      periodType = 'DAILY',
      dateFrom,
      dateTo,
      reportVersionIds = [],
    } = req.body || {};

    const startDate = dateFrom ? new Date(dateFrom) : new Date(Date.now() - 24 * 3600 * 1000);
    const endDate = dateTo ? new Date(dateTo) : new Date();

    const query = {
      reportKind: 'SESSION_MINUTES',
      status: 'PUBLISHED',
    };
    if (Array.isArray(reportVersionIds) && reportVersionIds.length > 0) {
      query._id = { $in: reportVersionIds };
    } else {
      query.publishedAt = { $gte: startDate, $lte: endDate };
    }

    const publishedVersions = await ExamReportVersion.find(query).lean();
    if (publishedVersions.length === 0) {
      return res.status(400).json({
        success: false,
        code: 'NO_ELIGIBLE_PUBLISHED_REPORTS',
        message: 'Không có ca thi nào đã ký đủ 3 cấp (PUBLISHED) trong phạm vi đã chọn để tổng hợp!',
      });
    }

    // If caller passed specific IDs, verify NONE of them are unpublished
    if (Array.isArray(reportVersionIds) && reportVersionIds.length > 0) {
      if (publishedVersions.length !== reportVersionIds.length) {
        return res.status(400).json({
          success: false,
          code: 'UNPUBLISHED_SESSIONS_INCLUDED',
          message: 'Báo cáo tổng hợp chỉ được phép gồm các ca thi đã ký đủ 3 cấp (PUBLISHED)!',
        });
      }
    }

    // Merge canonical 3-sheet snapshots from the published versions
    const mergedDataset = {
      scheduleRows: [],
      eventRows: [],
      studentTrackingRows: [],
      generatedAt: new Date().toISOString(),
      generatedAtVn: formatVnDateTime(new Date()),
    };

    for (const pv of publishedVersions) {
      const snap = pv.snapshotData || {};
      if (Array.isArray(snap.scheduleRows)) mergedDataset.scheduleRows.push(...snap.scheduleRows);
      if (Array.isArray(snap.eventRows)) mergedDataset.eventRows.push(...snap.eventRows);
      if (Array.isArray(snap.studentTrackingRows)) {
        mergedDataset.studentTrackingRows.push(...snap.studentTrackingRows);
      }
    }

    const dTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
    const reportCode = `TH-${periodType === 'EXAM_WAVE' ? 'DOT' : 'NGAY'}-${dTag}-${rand}`;
    const qrToken = generateQrToken();
    const verifyUrl = `${getVerifyBaseUrl(req)}/verify-report/${qrToken}`;
    const reportTitle = String(title || `BÁO CÁO TỔNG HỢP KỲ THI (${publishedVersions.length} CA)`).trim();

    const xlsxBuffer = await buildThreeSheetReportXlsx({
      dataset: mergedDataset,
      reportMeta: {
        reportCode,
        reportKind: 'CONSOLIDATED',
        title: reportTitle,
      },
      qrUrl: verifyUrl,
    });

    ensureReportsDir();
    const fileName = `${reportCode}.xlsx`;
    const filePath = path.join(REPORTS_DIR, fileName);
    fs.writeFileSync(filePath, xlsxBuffer);

    const baseHash = sha256Hex(xlsxBuffer);
    const created = await ConsolidatedReport.create({
      reportCode,
      title: reportTitle,
      periodType,
      dateFrom: startDate,
      dateTo: endDate,
      includedReportVersions: publishedVersions.map((p) => p._id),
      includedSessionCodes: publishedVersions.map((p) => p.sessionCode),
      status: 'LOCKED_FOR_SIGNING',
      snapshotData: mergedDataset,
      filePath,
      fileName,
      baseFileSha256: baseHash,
      fileSha256: baseHash,
      qrToken,
      qrActive: false,
      createdBy: req.user?._id || null,
    });

    const plain = created.toObject();
    delete plain.snapshotData;

    return res.status(201).json({
      success: true,
      message: `Đã tạo Báo cáo tổng hợp ${reportCode} (${publishedVersions.length} ca đã đủ 3 chữ ký). Sẵn sàng cho Phòng khảo thí ký số phát hành.`,
      data: plain,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * [POST] /api/reports/consolidated/:id/sign
 * Exam Office signs Consolidated Report (.xlsx OOXML signature) and activates QR.
 */
exports.signConsolidatedReport = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, code: 'INVALID_REPORT_ID', message: 'Mã báo cáo tổng hợp không hợp lệ!' });
    }
    const { providerType = 'TEST_CERT', comment = '' } = req.body || {};

    const report = await ConsolidatedReport.findById(id);
    if (!report) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy báo cáo tổng hợp!' });
    }
    if (report.status === 'PUBLISHED') {
      return res.status(409).json({ success: false, message: 'Báo cáo tổng hợp này đã được ký và phát hành!' });
    }
    if (!report.filePath || !fs.existsSync(report.filePath)) {
      return res.status(500).json({ success: false, message: 'Không tìm thấy tệp Excel báo cáo tổng hợp!' });
    }

    const currentBuf = fs.readFileSync(report.filePath);
    const signerName = req.user?.fullName || req.user?.name || req.user?.email || 'Phòng khảo thí';
    const signerEmail = req.user?.email || '';
    const now = new Date();

    const signOut = await signXlsxBuffer(currentBuf, {
      signerIdentity: {
        signerKey: `EXAM_OFFICE_${String(req.user?._id || req.user?.id || signerEmail)}`,
        commonName: signerName,
        email: signerEmail,
        orgUnit: 'Phòng khảo thí',
      },
      signerRoleLabel: 'Phòng khảo thí',
      comment: String(comment || '').trim() || `Phòng khảo thí (${signerName}) ký phát hành báo cáo tổng hợp ${report.reportCode}`,
      providerType,
      signedAt: now,
    });

    const tmpPath = `${report.filePath}.tmp`;
    fs.writeFileSync(tmpPath, signOut.signedBuffer);
    fs.renameSync(tmpPath, report.filePath);

    report.status = 'PUBLISHED';
    report.fileSha256 = signOut.fileSha256;
    report.qrActive = true;
    report.publishedAt = now;
    report.signature = {
      signerUser: req.user._id || req.user.id,
      signerName,
      signerEmail,
      signedAt: now,
      providerType: signOut.signResult.providerType,
      certSubject: signOut.signResult.certSubject,
      certIssuer: signOut.signResult.certIssuer,
      certSerial: signOut.signResult.certSerial,
      certThumbprint: signOut.signResult.certThumbprint,
      signaturePartPath: signOut.signaturePartPath,
      comment: String(comment || '').trim(),
    };
    await report.save();

    const plain = report.toObject();
    delete plain.snapshotData;

    return res.json({
      success: true,
      message: `Đã ký số và phát hành Báo cáo tổng hợp ${report.reportCode}!`,
      data: plain,
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      code: error.code || null,
      message: error.message,
    });
  }
};

/**
 * [GET] /api/reports/consolidated/:id/download
 */
exports.downloadConsolidatedReport = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, code: 'INVALID_REPORT_ID', message: 'Mã báo cáo tổng hợp không hợp lệ!' });
    }
    const report = await ConsolidatedReport.findById(req.params.id).lean();
    if (!report || !report.filePath || !fs.existsSync(report.filePath)) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tệp báo cáo tổng hợp.' });
    }
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${report.fileName || `${report.reportCode}.xlsx`}"`);
    return res.sendFile(path.resolve(report.filePath));
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * [GET] /api/reports/public/verify/:qrToken
 * PUBLIC endpoint (no auth required) for QR verification & client-side SHA-256 matching.
 * Never returns student PII — only report metadata, signer names/timestamps, SHA-256 hash, and amendment links.
 */
exports.publicVerifyByQrToken = async (req, res) => {
  try {
    const { qrToken } = req.params;
    if (!qrToken || qrToken.length < 16) {
      return res.status(404).json({
        success: false,
        code: 'INVALID_QR_TOKEN',
        message: 'Mã QR không hợp lệ hoặc không tồn tại trên hệ thống ExamGuard.',
      });
    }

    // 1. Check Session Minutes / Amendment
    const sessionReport = await ExamReportVersion.findOne({ qrToken })
      .select(
        'reportCode reportKind sessionCode versionNumber status qrActive publishedAt fileSha256 fileName signatures parentReportId amendmentNote'
      )
      .populate('parentReportId', 'reportCode qrToken publishedAt')
      .lean();

    if (sessionReport) {
      if (!sessionReport.qrActive || sessionReport.status !== 'PUBLISHED') {
        return res.status(404).json({
          success: false,
          code: 'QR_NOT_ACTIVATED',
          message: 'Biên bản này chưa ký đủ 3 cấp hoặc chưa được phát hành chính thức nên mã QR chưa kích hoạt.',
        });
      }

      // Find any published amendments linked to this original report
      const amendments = await ExamReportVersion.find({
        parentReportId: sessionReport._id,
        reportKind: 'AMENDMENT',
        status: 'PUBLISHED',
        qrActive: true,
      })
        .sort({ publishedAt: -1 })
        .select('reportCode qrToken publishedAt amendmentNote versionNumber')
        .lean();

      return res.json({
        success: true,
        data: {
          documentCategory: sessionReport.reportKind === 'AMENDMENT' ? 'AMENDMENT' : 'SESSION_MINUTES',
          reportCode: sessionReport.reportCode,
          sessionCodes: [sessionReport.sessionCode],
          versionNumber: sessionReport.versionNumber,
          status: sessionReport.status,
          publishedAt: sessionReport.publishedAt,
          publishedAtVn: formatVnDateTime(sessionReport.publishedAt),
          fileName: sessionReport.fileName,
          fileSha256: sessionReport.fileSha256,
          amendmentNote: sessionReport.amendmentNote || '',
          parentReport: sessionReport.parentReportId
            ? {
                reportCode: sessionReport.parentReportId.reportCode,
                qrToken: sessionReport.parentReportId.qrToken,
                publishedAtVn: formatVnDateTime(sessionReport.parentReportId.publishedAt),
              }
            : null,
          amendments: amendments.map((a) => ({
            reportCode: a.reportCode,
            qrToken: a.qrToken,
            versionNumber: a.versionNumber,
            amendmentNote: a.amendmentNote,
            publishedAtVn: formatVnDateTime(a.publishedAt),
          })),
          signatures: (sessionReport.signatures || []).map((s) => ({
            level: s.level,
            roleCode: s.roleCode,
            roleLabel: s.roleLabel,
            signerName: s.signerName,
            signedAt: s.signedAt,
            signedAtVn: formatVnDateTime(s.signedAt),
            providerType: s.providerType,
            certSubject: repairUtf8Mojibake(s.certSubject),
            certSerial: s.certSerial,
          })),
        },
      });
    }

    // 2. Check Consolidated Report
    const consolidated = await ConsolidatedReport.findOne({ qrToken })
      .select('reportCode title periodType dateFrom dateTo includedSessionCodes status qrActive publishedAt fileSha256 fileName signature')
      .lean();

    if (consolidated) {
      if (!consolidated.qrActive || consolidated.status !== 'PUBLISHED') {
        return res.status(404).json({
          success: false,
          code: 'QR_NOT_ACTIVATED',
          message: 'Báo cáo tổng hợp này chưa được Phòng khảo thí ký phát hành.',
        });
      }
      return res.json({
        success: true,
        data: {
          documentCategory: 'CONSOLIDATED',
          reportCode: consolidated.reportCode,
          title: consolidated.title,
          periodType: consolidated.periodType,
          sessionCodes: consolidated.includedSessionCodes || [],
          versionNumber: 1,
          status: consolidated.status,
          publishedAt: consolidated.publishedAt,
          publishedAtVn: formatVnDateTime(consolidated.publishedAt),
          fileName: consolidated.fileName,
          fileSha256: consolidated.fileSha256,
          amendments: [],
          signatures: consolidated.signature?.signedAt
            ? [
                {
                  level: 3,
                  roleCode: 'EXAM_OFFICE',
                  roleLabel: 'Phòng khảo thí',
                  signerName: consolidated.signature.signerName,
                  signedAt: consolidated.signature.signedAt,
                  signedAtVn: formatVnDateTime(consolidated.signature.signedAt),
                  providerType: consolidated.signature.providerType,
                  certSubject: repairUtf8Mojibake(consolidated.signature.certSubject),
                  certSerial: consolidated.signature.certSerial,
                },
              ]
            : [],
        },
      });
    }

    return res.status(404).json({
      success: false,
      code: 'QR_NOT_FOUND',
      message: 'Không tìm thấy biên bản hoặc báo cáo tương ứng với mã QR này.',
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * [GET] /api/reports/test-ca-cert
 * Download the Phase 1 Test Root CA certificate (.crt) for optional Excel demo trust setup.
 */
exports.downloadTestCaCert = async (req, res) => {
  try {
    const ca = getOrCreateTestCA();
    res.setHeader('Content-Type', 'application/x-x509-ca-cert');
    res.setHeader('Content-Disposition', 'attachment; filename="ExamGuard-Test-Root-CA.crt"');
    return res.send(ca.certPem);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
