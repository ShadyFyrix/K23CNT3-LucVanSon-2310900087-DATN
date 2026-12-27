const mongoose = require('mongoose');

const PenaltyMatrixSchema = new mongoose.Schema(
  {
    LOOK_AWAY: { type: Number, default: 5, min: 0, max: 100 },
    SUSPICIOUS_SIDE: { type: Number, default: 10, min: 0, max: 100 },
    HEAD_POSE_PHONE: { type: Number, default: 10, min: 0, max: 100 },
    EYE_GAZE_AWAY: { type: Number, default: 5, min: 0, max: 100 },
    FACE_OCCLUDED: { type: Number, default: 5, min: 0, max: 100 },
    NO_FACE: { type: Number, default: 10, min: 0, max: 100 },
    MULTIPLE_FACES: { type: Number, default: 15, min: 0, max: 100 },
    PHONE_DETECTED: { type: Number, default: 20, min: 0, max: 100 },
    EARPHONE_DETECTED: { type: Number, default: 10, min: 0, max: 100 },
    BOOK_DETECTED: { type: Number, default: 10, min: 0, max: 100 },
    SUSPICIOUS_OBJECT: { type: Number, default: 10, min: 0, max: 100 },
    SPOOF_DETECTED: { type: Number, default: 30, min: 0, max: 100 },
    IMPERSONATION_DETECTED: { type: Number, default: 50, min: 0, max: 100 },
    TAB_SWITCH: { type: Number, default: 10, min: 0, max: 100 },
    WINDOW_BLUR: { type: Number, default: 5, min: 0, max: 100 },
    COPY_PASTE: { type: Number, default: 10, min: 0, max: 100 },
    RIGHT_CLICK: { type: Number, default: 5, min: 0, max: 100 },
    DEVTOOLS_OPEN: { type: Number, default: 30, min: 0, max: 100 },
    FULLSCREEN_EXIT: { type: Number, default: 10, min: 0, max: 100 },
    MANUAL_WARNING: { type: Number, default: 5, min: 0, max: 100 },
    SEB_INTEGRITY_BREACH: { type: Number, default: 30, min: 0, max: 100 },
    PROLONGED_IMMOBILITY: { type: Number, default: 15, min: 0, max: 100 },
  },
  { _id: false }
);

const ProctorSettingSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      default: 'GLOBAL_PROCTOR_CONFIG',
    },

    // 1. Face Identity & Liveness
    enableFaceCheckIn: { type: Boolean, default: true },
    enableContinuousFaceVerify: { type: Boolean, default: true },
    checkInSimilarityThreshold: { type: Number, default: 0.62, min: 0.4, max: 0.9 },
    continuousVerifyThreshold: { type: Number, default: 0.56, min: 0.4, max: 0.9 },
    impersonationAlertThreshold: { type: Number, default: 0.5, min: 0.3, max: 0.85 },
    enableLivenessCheck: { type: Boolean, default: true },
    livenessMode: {
      type: String,
      enum: ['OPENCV_MULTICUE', 'ONNX_MINIFASNET', 'OFF'],
      default: 'OPENCV_MULTICUE',
    },
    livenessThreshold: { type: Number, default: 0.52, min: 0.2, max: 0.9 },
    maxCheckInAttempts: { type: Number, default: 3, min: 1, max: 10 },
    consecutiveImpersonationLimit: { type: Number, default: 2, min: 1, max: 10 },
    consecutiveSpoofLimit: { type: Number, default: 2, min: 1, max: 10 },

    // 2. 3D Head Pose, Face Occlusion & Eye Gaze
    enableHeadPoseTracking: { type: Boolean, default: true },
    yawSafeDeg: { type: Number, default: 18, min: 8, max: 40 },
    yawSuspiciousDeg: { type: Number, default: 30, min: 15, max: 60 },
    pitchLookDownDeg: { type: Number, default: -15, min: -35, max: -6 },
    pitchPhoneDownDeg: { type: Number, default: -25, min: -50, max: -12 },
    consecutivePoseLimit: { type: Number, default: 2, min: 1, max: 10 },

    enableFaceOcclusionCheck: { type: Boolean, default: true },
    occlusionAsymmetryThreshold: { type: Number, default: 0.32, min: 0.15, max: 0.7 },
    consecutiveOccludedLimit: { type: Number, default: 2, min: 1, max: 10 },

    enableEyeGazeTracking: { type: Boolean, default: true },
    gazeHorizontalThreshold: { type: Number, default: 0.32, min: 0.15, max: 0.7 },
    gazeVerticalDownThreshold: { type: Number, default: 0.36, min: 0.15, max: 0.75 },
    consecutiveGazeLimit: { type: Number, default: 2, min: 1, max: 10 },

    consecutiveNoFaceLimit: { type: Number, default: 3, min: 1, max: 10 },
    enableMultipleFacesFilter: { type: Boolean, default: true },
    enableStaffWhitelist: { type: Boolean, default: true },

    // 3. YOLO Behavior, Browser Anti-Cheat & Enforcement
    enableYoloForWebcam: { type: Boolean, default: false },
    enableCctvSurveillance: { type: Boolean, default: true },
    immobilityTimeoutSec: { type: Number, default: 45, min: 15, max: 300 },
    enableAntiCheatBrowser: { type: Boolean, default: true },
    allowInternalCopyPaste: { type: Boolean, default: true },
    enableWindowBlurCheck: { type: Boolean, default: true },
    windowBlurGraceSeconds: { type: Number, default: 4, min: 1, max: 30 },
    kioskFullscreenLock: { type: Boolean, default: true },
    fullscreenGraceSeconds: { type: Number, default: 5, min: 0, max: 30 },
    enableEarphoneDetection: { type: Boolean, default: true },
    exemptEarphoneForAudioExam: { type: Boolean, default: true },
    consecutiveEarphoneLimit: { type: Number, default: 2, min: 1, max: 10 },
    defaultCameraMirror: { type: Boolean, default: false },
    tabLeaveLimit: { type: Number, default: 3, min: 0, max: 20 },
    enableEarlyEntryLimit: { type: Boolean, default: true },
    earlyCheckInMinutes: { type: Number, default: 30, min: 0, max: 240 },
    enableLateLock15m: { type: Boolean, default: true },
    webcamInspectIntervalSec: { type: Number, default: 20, min: 5, max: 60 },
    faceTrackingIntervalMs: { type: Number, default: 380, min: 200, max: 1500 },
    screenSnapshotIntervalSec: { type: Number, default: 20, min: 10, max: 60 },
    agentReportIntervalSec: { type: Number, default: 15, min: 5, max: 60 },
    webcamCaptureFps: { type: Number, default: 15, min: 5, max: 30 },
    proctorLiveFeedFps: { type: Number, default: 15, min: 1, max: 30 },
    cctvAiTargetFps: { type: Number, default: 3, min: 0.5, max: 10 },
    cctvPreviewFps: { type: Number, default: 12, min: 5, max: 25 },
    suspiciousScoreThreshold: { type: Number, default: 50, min: 10, max: 95 },
    autoSuspendOnZeroScore: { type: Boolean, default: true },

    // 3B. Chọn lọc Thời gian Nhận diện, Ảnh Đạt chuẩn & Thời gian Xác nhận Trừ điểm
    kycHoldFrames: { type: Number, default: 5, min: 2, max: 15 },
    kycWarmupSeconds: { type: Number, default: 2, min: 0, max: 5 },
    initialScanDelaySec: { type: Number, default: 4, min: 1, max: 30 },
    lateLockMinutes: { type: Number, default: 15, min: 1, max: 120 },
    proctorOverrideMinutes: { type: Number, default: 2, min: 1, max: 15 },

    minFaceSizePx: { type: Number, default: 50, min: 30, max: 160 },
    minBlurScore: { type: Number, default: 2.5, min: 0.5, max: 35 },
    minBrightness: { type: Number, default: 28, min: 5, max: 120 },
    maxBrightness: { type: Number, default: 240, min: 160, max: 254 },
    maxLightingAsymmetry: { type: Number, default: 75, min: 25, max: 140 },
    kycRequireStraightAngle: { type: Boolean, default: true },
    kycMinRequiredAngles: { type: Number, default: 5, min: 1, max: 5 },
    kycStrictQualityCheck: { type: Boolean, default: true },
    kycRejectOcclusion: { type: Boolean, default: true },
    kycCheckCrossAngleConsistency: { type: Boolean, default: true },
    kycCrossAngleMinSim: { type: Number, default: 0.45, min: 0.3, max: 0.8 },
    kycPreventDuplicateFace: { type: Boolean, default: true },
    kycDuplicateThreshold: { type: Number, default: 0.7, min: 0.55, max: 0.92 },
    minSecondaryFaceRatioRoom: { type: Number, default: 0.25, min: 0.08, max: 0.65 },
    minSecondaryFaceRatioHome: { type: Number, default: 0.15, min: 0.05, max: 0.55 },

    violationConfirmDelaySec: { type: Number, default: 4, min: 2, max: 20 },
    multiFaceConfirmSec: { type: Number, default: 4, min: 2, max: 15 },
    webcamViolationCooldownSec: { type: Number, default: 30, min: 5, max: 180 },
    browserViolationCooldownSec: { type: Number, default: 6, min: 2, max: 60 },
    cctvViolationCooldownSec: { type: Number, default: 20, min: 5, max: 180 },
    cctvPostureConfirmSec: { type: Number, default: 3.0, min: 1, max: 15 },

    // 4. Penalty Matrix
    penalties: { type: PenaltyMatrixSchema, default: () => ({}) },

    // 5. Thông tin Trung tâm Khảo thí & Cấu hình Thông báo Giám sát
    orgProfile: {
      orgName: { type: String, default: 'Trường Đại học Nguyễn Trãi · Trung tâm Khảo thí' },
      orgCode: { type: String, default: 'NTU-EXAMGUARD' },
      orgEmail: { type: String, default: 'khaothi@examguard.edu.vn' },
      orgPhone: { type: String, default: '0987 654 321' },
      orgAddress: { type: String, default: 'Tòa nhà Công nghệ, Hà Nội' },
    },
    notifications: {
      soundAlert: { type: Boolean, default: true },
      webPush: { type: Boolean, default: true },
      emailReport: { type: Boolean, default: true },
      sosPopup: { type: Boolean, default: true },
    },

    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('ProctorSetting', ProctorSettingSchema);
