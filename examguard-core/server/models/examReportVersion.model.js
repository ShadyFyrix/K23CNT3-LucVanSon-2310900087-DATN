const mongoose = require('mongoose');

const ReportSignatureSchema = new mongoose.Schema(
  {
    level: {
      type: Number,
      enum: [1, 2, 3],
      required: true,
    },
    roleCode: {
      type: String,
      enum: ['PROCTOR_1', 'PROCTOR_2', 'EXAM_OFFICE'],
      required: true,
    },
    roleLabel: { type: String, required: true },
    signerUser: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    signerName: { type: String, required: true },
    signerEmail: { type: String, default: '' },
    signedAt: { type: Date, required: true },
    providerType: {
      type: String,
      enum: ['TEST_CERT', 'USB_TOKEN', 'REMOTE_SIGNING'],
      default: 'TEST_CERT',
    },
    certSubject: { type: String, default: '' },
    certIssuer: { type: String, default: '' },
    certSerial: { type: String, default: '' },
    certThumbprint: { type: String, default: '' },
    signaturePartPath: { type: String, default: '' }, // e.g. _xmlsignatures/sig1.xml
    fileSha256AfterSign: { type: String, default: '' },
    comment: { type: String, default: '' },
  },
  { _id: false }
);

/**
 * ExamReportVersion — Biên bản từng ca theo phiên bản (v1, v2...) và Biên bản đính chính (AMENDMENT).
 */
const ExamReportVersionSchema = new mongoose.Schema(
  {
    session: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ExamSession',
      required: true,
      index: true,
    },
    sessionCode: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      index: true,
    },
    reportCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },
    reportKind: {
      type: String,
      enum: ['SESSION_MINUTES', 'AMENDMENT'],
      default: 'SESSION_MINUTES',
    },
    versionNumber: {
      type: Number,
      required: true,
      default: 1,
    },
    // Nếu tạo bản mới trước phát hành: trỏ tới bản cũ bị SUPERSEDED
    previousVersionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ExamReportVersion',
      default: null,
    },
    // Nếu là Biên bản đính chính sau phát hành: trỏ tới bản gốc đã PUBLISHED
    parentReportId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ExamReportVersion',
      default: null,
      index: true,
    },
    revisionReason: { type: String, default: '' },
    amendmentNote: { type: String, default: '' },
    status: {
      type: String,
      enum: ['LOCKED_FOR_SIGNING', 'SIGNED_P1', 'SIGNED_P2', 'PUBLISHED', 'SUPERSEDED'],
      default: 'LOCKED_FOR_SIGNING',
      index: true,
    },
    // Nội dung 3 bảng được chốt cứng trước chữ ký đầu tiên (không bị ảnh hưởng bộ lọc xem tạm)
    snapshotData: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    // Tệp Excel vật lý & mã băm SHA-256
    filePath: { type: String, default: '' },
    fileName: { type: String, default: '' },
    baseFileSha256: { type: String, default: '' },
    fileSha256: { type: String, default: '' },
    // QR xác minh (được nhúng sẵn từ đầu nhưng chỉ kích hoạt qrActive=true khi PUBLISHED)
    qrToken: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    qrActive: {
      type: Boolean,
      default: false,
    },
    signatures: {
      type: [ReportSignatureSchema],
      default: [],
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    publishedAt: {
      type: Date,
      default: null,
    },
    supersededAt: {
      type: Date,
      default: null,
    },
    supersededBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

ExamReportVersionSchema.index({ session: 1, reportKind: 1, versionNumber: -1 });

module.exports = mongoose.model('ExamReportVersion', ExamReportVersionSchema);
