const mongoose = require('mongoose');

const ExamSessionSchema = new mongoose.Schema({
  code: { 
    type: String, 
    required: true, 
    unique: true, 
    uppercase: true, 
    trim: true // VD: 'CA-20261015-01'
  },
  title: { 
    type: String, 
    required: true, 
    trim: true // VD: 'Thi kết thúc học phần: Kỹ thuật lập trình - Ca 1'
  },
  subject: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Course',
    required: true 
  },
  examPaper: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'ExamPaper',
    required: true 
  },
  room: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'ExamRoom',
    required: false // Không bắt buộc với các phòng Quiz trực tuyến
  },
  startTime: { 
    type: Date, 
    required: true 
  },
  endTime: { 
    type: Date, 
    required: true 
  },
  durationMinutes: { 
    type: Number, 
    required: true, 
    default: 60 
  },
  examType: { 
    type: String, 
    enum: ['LAB_PC', 'BYOD_LAPTOP', 'ONLINE_EXAM', 'ONLINE_QUIZ'], 
    default: 'ONLINE_QUIZ' 
  },
  proctorConfig: {
    enableFaceCheckIn: { type: Boolean, default: true },
    enableContinuousFaceVerify: { type: Boolean, default: true },
    enableHeadPoseTracking: { type: Boolean, default: true },
    enableFaceOcclusionCheck: { type: Boolean, default: true },
    enableEyeGazeTracking: { type: Boolean, default: true },
    enableLivenessCheck: { type: Boolean, default: true },
    livenessMode: { type: String, enum: ['ONNX_MINIFASNET', 'OPENCV_MULTICUE', 'OFF'], default: 'OPENCV_MULTICUE' },
    enableYoloForWebcam: { type: Boolean, default: false },
    enableCctvSurveillance: { type: Boolean, default: true },
    enableStaffWhitelist: { type: Boolean, default: true },
    enableMultipleFacesFilter: { type: Boolean, default: true },
    enableAntiCheatBrowser: { type: Boolean, default: true },
    allowInternalCopyPaste: { type: Boolean, default: true },
    enableWindowBlurCheck: { type: Boolean, default: true },
    kioskFullscreenLock: { type: Boolean, default: true },
    tabLeaveLimit: { type: Number, default: 3 },
    externalAppMode: { type: Boolean, default: false },
    // ── Lớp 2: Ép Safe Exam Browser (xác thực Config Key / Browser Exam Key ở server) ──
    requireSebLockdown: { type: Boolean, default: false },
    sebConfigKeys: [{ type: String, trim: true }],
    sebBrowserExamKeys: [{ type: String, trim: true }],
    // ── Lớp 4: Bắt buộc chia sẻ toàn màn hình + snapshot nén định kỳ ──
    requireScreenShare: { type: Boolean, default: false },
    screenSnapshotIntervalSec: { type: Number, default: 20, min: 10, max: 60 },
    // ── Lớp 3: Bắt buộc chạy ExamGuard Agent báo cáo tiến trình ──
    requireProcessAgent: { type: Boolean, default: false },
    allowedExternalApps: [{ type: String, trim: true }],
    prohibitedExternalApps: [{ type: String, trim: true }],
    allowedWebDomains: [{ type: String, trim: true }],
    submissionPolicy: {
      uploadScope: {
        type: String,
        enum: ['PER_QUESTION', 'WHOLE_EXAM'],
        default: 'PER_QUESTION',
      },
      maxFileSizeMB: { type: Number, default: 50, min: 1, max: 200 },
      allowedExtensions: [{ type: String, trim: true }],
      filenameRule: {
        type: String,
        enum: ['NONE', 'STARTS_WITH_MSSV', 'MSSV_UNDERSCORE', 'CUSTOM_REGEX'],
        default: 'NONE',
      },
      customFilenameRegex: { type: String, default: '' },
      strictFilenameRule: { type: Boolean, default: false },
      rejectBuildJunkInZip: { type: Boolean, default: false },
    },
    enableEarlyEntryLimit: { type: Boolean, default: true },
    earlyCheckInMinutes: { type: Number, default: 30 },
    enableLateLock15m: { type: Boolean, default: true },
    lateLockMinutes: { type: Number, default: 15 },
    webcamCaptureFps: { type: Number, default: 15 },
    proctorLiveFeedFps: { type: Number, default: 15 },
    cctvAiTargetFps: { type: Number, default: 3 },
    maxCheckInAttempts: { type: Number, default: 3 },
    consecutiveNoFaceLimit: { type: Number, default: 3 },
    consecutiveImpersonationLimit: { type: Number, default: 2 },
    consecutivePoseLimit: { type: Number, default: 2 },
    consecutiveGazeLimit: { type: Number, default: 2 },
    consecutiveOccludedLimit: { type: Number, default: 2 },
    consecutiveSpoofLimit: { type: Number, default: 2 }
  },
  status: { 
    type: String, 
    enum: ['SCHEDULED', 'CHECKING_IN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'], 
    default: 'SCHEDULED' 
  },
  gradingStatus: { 
    type: String, 
    enum: ['NOT_GRADED', 'AUTO_GRADED', 'REVIEWING', 'APPROVED', 'PUBLISHED'], 
    default: 'NOT_GRADED' 
  },
  proctor1: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'User' // Cán bộ coi thi 1
  },
  proctor2: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'User' // Cán bộ coi thi 2
  },
  inspector: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'User' // Cán bộ thanh tra
  },
  approvedBy: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'User' 
  },
  approvedAt: { 
    type: Date 
  },
  publishedBy: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'User' 
  },
  publishedAt: { 
    type: Date 
  },
  appealDeadline: { 
    type: Date // Hạn chót nộp đơn phúc khảo
  },
  reviewNotes: { 
    type: String, 
    default: '' // Ghi chú rà soát của giảng viên chấm thi
  },
  
  // ── ĐẤU TRƯỜNG QUIZ GAMIFICATION (ARENA MODE) ──
  isGamifiedQuiz: { 
    type: Boolean, 
    default: false 
  },
  quizPin: { 
    type: String, 
    trim: true, 
    default: null // Mã PIN phòng đấu 6 số (VD: '839201')
  },
  currentQuestionIndex: { 
    type: Number, 
    default: 0 // Câu hỏi đang được trình chiếu
  },
  arenaStatus: { 
    type: String, 
    enum: ['LOBBY', 'QUESTION_ACTIVE', 'QUESTION_REVEALED', 'FINISHED'], 
    default: 'LOBBY' 
  },
  gameRules: {
    scoringType: { 
      type: String, 
      enum: ['CLASSIC', 'STANDARD', 'SPEED_BONUS', 'STREAK_MULTIPLIER'], 
      default: 'SPEED_BONUS' 
    },
    timerType: { 
      type: String, 
      enum: ['PER_EXAM_TIMER', 'PER_QUESTION_TIMER', 'MANUAL_HOST'], 
      default: 'PER_QUESTION_TIMER' 
    },
    secondsPerQuestion: { 
      type: Number, 
      default: 30 
    },
    enableHearts: { 
      type: Boolean, 
      default: true 
    },
    maxHearts: { 
      type: Number, 
      default: 3 
    },
    enablePowerUps: { 
      type: Boolean, 
      default: true 
    },
    feedbackTiming: { 
      type: String, 
      enum: ['INSTANT_REVEAL', 'POST_EXAM_REVEAL'], 
      default: 'INSTANT_REVEAL' 
    },
    showLeaderboard: { 
      type: Boolean, 
      default: true 
    }
  }
}, { timestamps: true });

ExamSessionSchema.index({ room: 1, startTime: 1, endTime: 1, status: 1 });
ExamSessionSchema.index({ startTime: 1, endTime: 1, status: 1 });

module.exports = mongoose.model('ExamSession', ExamSessionSchema);
