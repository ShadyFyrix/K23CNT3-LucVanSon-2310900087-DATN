const mongoose = require('mongoose');

const ExamStudentSchema = new mongoose.Schema({
  session: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'ExamSession', 
    required: true 
  },
  student: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Student', 
    required: true 
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  candidateCode: { 
    type: String, 
    required: true, 
    trim: true // Số báo danh (SBD): '20261015-001'
  },
  blindCode: { 
    type: String, 
    required: true, 
    trim: true // Mã phách ẩn danh: 'PHACH_9A2F81'
  },
  seatRow: { 
    type: Number, 
    required: true // Dãy 1..N
  },
  seatCol: { 
    type: Number, 
    required: true // Cột 1..M
  },
  seatPin: { 
    type: String, 
    required: true // Mã PIN bàn thi: '4821'
  },
  status: { 
    type: String, 
    enum: ['ASSIGNED', 'CHECKED_IN', 'IN_EXAM', 'SUSPICIOUS', 'SUBMITTED', 'COMPLETED', 'SUSPENDED', 'ABSENT'], 
    default: 'ASSIGNED' 
  },
  checkinAt: { type: Date },
  checkinFaceSimilarity: { type: Number },
  checkinPhoto: { type: String },

  // Check-in 1:1 Lock & Force Check-in đặc cách
  checkInAttemptCount: { type: Number, default: 0 },
  isCheckInLocked: { type: Boolean, default: false },
  checkInLockReason: { type: String, default: '' },
  deviceSessionId: { type: String, default: '' },
  forceCheckIn: {
    isForced: { type: Boolean, default: false },
    reason: { type: String, default: '' },
    reasonCategory: {
      type: String,
      enum: ['NONE', 'NO_KYC', 'CAMERA_ERROR', 'LIGHTING_FAIL', 'TWIN_AMBIGUITY', 'MEDICAL_BANDAGE', 'OTHER'],
      default: 'NONE'
    },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date }
  },
  biometricMonitorMode: {
    type: String,
    enum: ['KYC_1_TO_1', 'SESSION_ANCHOR_1_TO_1', 'POSE_AND_BROWSER_ONLY', 'MANUAL_PROCTOR_ONLY'],
    default: 'KYC_1_TO_1'
  },
  sessionAnchorEmbedding: [{ type: Number }],

  // Bộ đếm liên tiếp chống báo giả & kỷ luật quy chế
  consecutiveNoFaceCount: { type: Number, default: 0 },
  consecutiveImpersonationCount: { type: Number, default: 0 },
  consecutiveOccludedCount: { type: Number, default: 0 },
  consecutivePoseCount: { type: Number, default: 0 },
  consecutiveGazeCount: { type: Number, default: 0 },
  consecutiveSpoofCount: { type: Number, default: 0 },
  pendingMultiFaceSince: { type: Date, default: null },
  disciplinePenalty: {
    type: String,
    enum: ['NONE', 'REPRIMAND_25', 'WARNING_50', 'SUSPENSION_0'],
    default: 'NONE'
  },
  disciplineReason: { type: String, default: '' },
  disciplineBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  disciplineAt: { type: Date, default: null },
  
  trustScore: { 
    type: Number, 
    default: 100, 
    min: 0, 
    max: 100 // Điểm uy tín thời gian thực
  },
  startedAt: { type: Date },
  submittedAt: { type: Date },
  
  // Điểm số theo các giai đoạn rà soát và công bố
  autoGradeScore: { type: Number, default: null }, // Điểm máy tự chấm
  adjustedScore: { type: Number, default: null },  // Điểm GV điều chỉnh rà soát
  officialScore: { type: Number, default: null },  // Điểm chính thức công bố
  grader: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  gradingNotes: { type: String, default: '' },
  
  extraTimeMinutes: { type: Number, default: 0 },
  proctorOverrideUntil: { type: Date, default: null }, // Khi giám thị kiểm tra trực tiếp
  lastProctorFrameAt: { type: Date, default: null }, // Dấu thời gian frame webcam giám sát gần nhất
  lastTelemetryLostAlertAt: { type: Date, default: null }, // Chống spam cảnh báo mất tín hiệu camera
  webhookCooldowns: { type: Map, of: Date, default: {} }, // Khóa nguyên tử chống TOCTOU webhook theo loại vi phạm
  shuffleMapping: { type: Map, of: Array, default: {} }, // Lưu thứ tự đảo câu/đáp án
  
  // Quản lý thí sinh đến muộn & mở bàn đặc cách (>15 phút)
  isLateUnlocked: { type: Boolean, default: false },
  lateUnlockedAt: { type: Date, default: null },
  lateUnlockedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  lateUnlockReason: { type: String, default: '' },
  
  // ── CHỈ SỐ THI ĐẤU QUIZ ARENA THỜI GIAN THỰC ──
  arenaStats: {
    currentScore: { type: Number, default: 0 },
    currentStreak: { type: Number, default: 0 },
    maxStreak: { type: Number, default: 0 },
    heartsRemaining: { type: Number, default: 3 },
    totalSpeedBonus: { type: Number, default: 0 },
    currentRank: { type: Number, default: 1 },
    usedPowerUps: [{ type: String }],
    badgesEarned: [{ type: String }],
    answersPerQuestion: { type: Map, of: Object, default: {} }
  }
}, { timestamps: true });

// Index đảm bảo mỗi sinh viên chỉ có 1 chỗ ngồi trong 1 ca thi
ExamStudentSchema.index({ session: 1, student: 1 }, { unique: true });
ExamStudentSchema.index({ session: 1, seatRow: 1, seatCol: 1 }, { unique: true });

module.exports = mongoose.model('ExamStudent', ExamStudentSchema);
