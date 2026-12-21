const mongoose = require('mongoose');

/**
 * Unified, append-only Exam Session Event Log (Nhật ký ca thi).
 * Links session, candidate attempt (examStudent), violation alert (optional),
 * report version, and signing actions with deterministic ordering (seq) and deduplication (idempotencyKey).
 */
const ExamSessionEventSchema = new mongoose.Schema(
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
    seq: {
      type: Number,
      default: 0,
    },
    eventType: {
      type: String,
      required: true,
      trim: true,
      // Lifecycle events:
      //   SESSION_CREATED, PROCTOR_ASSIGNED, SESSION_OPEN_BLOCKED, SESSION_OPENED,
      //   CHECKIN_PASSED, CHECKIN_FAILED, FORCE_CHECKIN, PAPER_DELIVERED,
      //   EXAM_SUBMITTED, SESSION_ENDED,
      //   REPORT_VERSION_CREATED, REPORT_SIGNED, REPORT_SUPERSEDED, REPORT_PUBLISHED, AMENDMENT_CREATED
      // Plus all ExamViolation types (TAB_SWITCH, NO_FACE, MULTIPLE_FACES, ...)
    },
    category: {
      type: String,
      enum: ['LIFECYCLE', 'CHECKIN', 'DELIVERY', 'SUBMISSION', 'ALERT', 'DISCIPLINE', 'REPORT_SIGNING', 'SYSTEM'],
      default: 'LIFECYCLE',
    },
    severity: {
      type: String,
      enum: ['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
      default: 'INFO',
    },
    occurredAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    examStudent: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ExamStudent',
      default: null,
    },
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Student',
      default: null,
    },
    candidateCode: { type: String, default: '' },
    studentCode: { type: String, default: '' },
    studentName: { type: String, default: '' },
    actor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    actorName: { type: String, default: 'Hệ thống' },
    actorRole: { type: String, default: '' },
    violation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ExamViolation',
      default: null,
    },
    reportVersion: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ExamReportVersion',
      default: null,
    },
    summary: { type: String, default: '' },
    source: { type: String, default: 'SYSTEM' },
    snapshotUrl: { type: String, default: '' },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    idempotencyKey: {
      type: String,
      trim: true,
      default: undefined,
    },
  },
  { timestamps: true }
);

ExamSessionEventSchema.index({ session: 1, occurredAt: 1, seq: 1 });
ExamSessionEventSchema.index(
  { session: 1, idempotencyKey: 1 },
  { unique: true, sparse: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);
ExamSessionEventSchema.index({ violation: 1 }, { sparse: true });

module.exports = mongoose.model('ExamSessionEvent', ExamSessionEventSchema);
