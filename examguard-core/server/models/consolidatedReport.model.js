const mongoose = require('mongoose');

/**
 * ConsolidatedReport — Báo cáo tổng hợp nhiều ca theo ngày hoặc đợt thi.
 * Chỉ được phép gộp các ExamReportVersion đã ký đủ 3 cấp (status === 'PUBLISHED').
 */
const ConsolidatedReportSchema = new mongoose.Schema(
  {
    reportCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    periodType: {
      type: String,
      enum: ['DAILY', 'EXAM_WAVE'],
      default: 'DAILY',
    },
    dateFrom: { type: Date, required: true },
    dateTo: { type: Date, required: true },
    includedReportVersions: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'ExamReportVersion',
        required: true,
      },
    ],
    includedSessionCodes: [{ type: String }],
    status: {
      type: String,
      enum: ['LOCKED_FOR_SIGNING', 'PUBLISHED'],
      default: 'LOCKED_FOR_SIGNING',
      index: true,
    },
    snapshotData: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    filePath: { type: String, default: '' },
    fileName: { type: String, default: '' },
    baseFileSha256: { type: String, default: '' },
    fileSha256: { type: String, default: '' },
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
    signature: {
      signerUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      signerName: { type: String, default: '' },
      signerEmail: { type: String, default: '' },
      signedAt: { type: Date, default: null },
      providerType: {
        type: String,
        enum: ['TEST_CERT', 'USB_TOKEN', 'REMOTE_SIGNING'],
        default: 'TEST_CERT',
      },
      certSubject: { type: String, default: '' },
      certIssuer: { type: String, default: '' },
      certSerial: { type: String, default: '' },
      certThumbprint: { type: String, default: '' },
      signaturePartPath: { type: String, default: '' },
      comment: { type: String, default: '' },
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
  },
  { timestamps: true }
);

module.exports = mongoose.model('ConsolidatedReport', ConsolidatedReportSchema);
