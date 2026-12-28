const mongoose = require('mongoose');
const ProctorSetting = require('../models/proctorSetting.model');

const DEFAULT_PENALTIES = {
  LOOK_AWAY: 5,
  SUSPICIOUS_SIDE: 10,
  HEAD_POSE_PHONE: 10,
  EYE_GAZE_AWAY: 5,
  FACE_OCCLUDED: 5,
  NO_FACE: 10,
  MULTIPLE_FACES: 15,
  PHONE_DETECTED: 20,
  BOOK_DETECTED: 10,
  SUSPICIOUS_OBJECT: 10,
  SPOOF_DETECTED: 30,
  IMPERSONATION_DETECTED: 50,
  TAB_SWITCH: 10,
  WINDOW_BLUR: 5,
  COPY_PASTE: 10,
  RIGHT_CLICK: 5,
  DEVTOOLS_OPEN: 30,
  FULLSCREEN_EXIT: 10,
  MANUAL_WARNING: 5,
  SEB_INTEGRITY_BREACH: 30,
  PROLONGED_IMMOBILITY: 15,
  VIRTUAL_CAMERA_DETECTED: 30,
  SCREEN_SHARE_STOPPED: 15,
  SCREEN_SHARE_NOT_FULL: 10,
  UNAUTHORIZED_APP: 10,
  REMOTE_CONTROL_APP_DETECTED: 30,
};

const DEFAULT_PROCTOR_SETTINGS = {
  enableFaceCheckIn: true,
  enableContinuousFaceVerify: true,
  checkInSimilarityThreshold: 0.62,
  continuousVerifyThreshold: 0.56,
  impersonationAlertThreshold: 0.5,
  enableLivenessCheck: true,
  livenessMode: 'OPENCV_MULTICUE',
  livenessThreshold: 0.52,
  maxCheckInAttempts: 3,
  consecutiveImpersonationLimit: 2,
  consecutiveSpoofLimit: 2,

  enableHeadPoseTracking: true,
  yawSafeDeg: 18,
  yawSuspiciousDeg: 30,
  pitchLookDownDeg: -15,
  pitchPhoneDownDeg: -25,
  consecutivePoseLimit: 2,

  enableFaceOcclusionCheck: true,
  occlusionAsymmetryThreshold: 0.32,
  consecutiveOccludedLimit: 2,

  enableEyeGazeTracking: true,
  gazeHorizontalThreshold: 0.32,
  gazeVerticalDownThreshold: 0.36,
  consecutiveGazeLimit: 2,

  consecutiveNoFaceLimit: 3,
  enableMultipleFacesFilter: true,
  enableStaffWhitelist: true,

  enableYoloForWebcam: false,
  enableCctvSurveillance: true,
  immobilityTimeoutSec: 45,
  enableAntiCheatBrowser: true,
  allowInternalCopyPaste: true,
  enableWindowBlurCheck: true,
  windowBlurGraceSeconds: 4,
  kioskFullscreenLock: true,
  fullscreenGraceSeconds: 5,
  enableEarphoneDetection: true,
  exemptEarphoneForAudioExam: true,
  consecutiveEarphoneLimit: 2,
  defaultCameraMirror: false,
  tabLeaveLimit: 3,
  enableEarlyEntryLimit: true,
  earlyCheckInMinutes: 30,
  enableLateLock15m: true,
  webcamInspectIntervalSec: 20,
  faceTrackingIntervalMs: 380,
  screenSnapshotIntervalSec: 20,
  agentReportIntervalSec: 15,
  webcamCaptureFps: 15,
  proctorLiveFeedFps: 2,
  cctvAiTargetFps: 3,
  cctvPreviewFps: 12,
  suspiciousScoreThreshold: 50,
  autoSuspendOnZeroScore: true,

  // Thời gian nhận diện, chất lượng đạt chuẩn & thời gian xác nhận trừ điểm (chọn lọc)
  kycHoldFrames: 5,
  kycWarmupSeconds: 2,
  initialScanDelaySec: 4,
  lateLockMinutes: 15,
  proctorOverrideMinutes: 2,

  minFaceSizePx: 50,
  minBlurScore: 2.5,
  minBrightness: 28,
  maxBrightness: 240,
  maxLightingAsymmetry: 75,
  kycRequireStraightAngle: true,
  kycMinRequiredAngles: 5,
  kycStrictQualityCheck: true,
  kycRejectOcclusion: true,
  kycCheckCrossAngleConsistency: true,
  kycCrossAngleMinSim: 0.45,
  kycPreventDuplicateFace: true,
  kycDuplicateThreshold: 0.7,
  minSecondaryFaceRatioRoom: 0.25,
  minSecondaryFaceRatioHome: 0.15,

  violationConfirmDelaySec: 4,
  multiFaceConfirmSec: 4,
  webcamViolationCooldownSec: 30,
  browserViolationCooldownSec: 6,
  cctvViolationCooldownSec: 20,
  cctvPostureConfirmSec: 3,

  penalties: { ...DEFAULT_PENALTIES },

  orgProfile: {
    orgName: 'Trường Đại học Nguyễn Trãi · Trung tâm Khảo thí',
    orgCode: 'NTU-EXAMGUARD',
    orgEmail: 'khaothi@examguard.edu.vn',
    orgPhone: '0987 654 321',
    orgAddress: 'Tòa nhà Công nghệ, Hà Nội',
  },
  notifications: {
    soundAlert: true,
    webPush: true,
    emailReport: true,
    sosPopup: true,
  },
};

const PROCTOR_PRESETS = {
  STRICT_OFFICIAL: {
    id: 'STRICT_OFFICIAL',
    name: 'Thi Chính quy Nghiêm ngặt',
    desc: 'Phù hợp thi học kỳ / chứng chỉ: ảnh chuẩn cao, xác nhận trừ điểm nhanh (3s), siết chặt góc đầu & ánh nhìn.',
    overrides: {
      checkInSimilarityThreshold: 0.68,
      continuousVerifyThreshold: 0.60,
      impersonationAlertThreshold: 0.54,
      livenessThreshold: 0.58,
      yawSafeDeg: 14,
      yawSuspiciousDeg: 24,
      pitchLookDownDeg: -12,
      pitchPhoneDownDeg: -21,
      gazeHorizontalThreshold: 0.27,
      gazeVerticalDownThreshold: 0.30,
      webcamInspectIntervalSec: 12,
      kycHoldFrames: 6,
      initialScanDelaySec: 3,
      enableEarlyEntryLimit: true,
      earlyCheckInMinutes: 30,
      lateLockMinutes: 10,
      webcamCaptureFps: 20,
      proctorLiveFeedFps: 3,
      cctvAiTargetFps: 4,
      cctvPreviewFps: 15,
      minFaceSizePx: 64,
      minBlurScore: 5.0,
      minBrightness: 32,
      maxBrightness: 235,
      maxLightingAsymmetry: 60,
      kycRequireStraightAngle: true,
      kycMinRequiredAngles: 5,
      kycStrictQualityCheck: true,
      kycRejectOcclusion: true,
      kycCheckCrossAngleConsistency: true,
      kycCrossAngleMinSim: 0.50,
      kycPreventDuplicateFace: true,
      kycDuplicateThreshold: 0.68,
      violationConfirmDelaySec: 3,
      multiFaceConfirmSec: 3,
      webcamViolationCooldownSec: 20,
      browserViolationCooldownSec: 4,
      cctvPostureConfirmSec: 2.5,
    },
  },
  STANDARD_LAB: {
    id: 'STANDARD_LAB',
    name: 'Phòng Lab Tiêu chuẩn',
    desc: 'Cấu hình cân bằng khuyến nghị cho phòng máy trường có Giám thị & camera CCTV hỗ trợ.',
    overrides: {
      ...DEFAULT_PROCTOR_SETTINGS,
    },
  },
  FLEXIBLE_ONLINE: {
    id: 'FLEXIBLE_ONLINE',
    name: 'Thi Online Linh hoạt',
    desc: 'Chống bắt nhầm cho laptop cá nhân, webcam bình dân, cho phép cúi gõ phím/nháp và thời gian xác nhận rộng rãi hơn.',
    overrides: {
      checkInSimilarityThreshold: 0.58,
      continuousVerifyThreshold: 0.52,
      impersonationAlertThreshold: 0.46,
      livenessThreshold: 0.45,
      yawSafeDeg: 22,
      yawSuspiciousDeg: 35,
      pitchLookDownDeg: -20,
      pitchPhoneDownDeg: -30,
      gazeHorizontalThreshold: 0.38,
      gazeVerticalDownThreshold: 0.42,
      webcamInspectIntervalSec: 25,
      kycHoldFrames: 4,
      initialScanDelaySec: 5,
      enableEarlyEntryLimit: true,
      earlyCheckInMinutes: 45,
      lateLockMinutes: 20,
      webcamCaptureFps: 12,
      proctorLiveFeedFps: 1,
      cctvAiTargetFps: 2,
      cctvPreviewFps: 10,
      minFaceSizePx: 40,
      minBlurScore: 1.5,
      minBrightness: 20,
      maxBrightness: 245,
      maxLightingAsymmetry: 95,
      kycRequireStraightAngle: true,
      kycMinRequiredAngles: 3,
      kycStrictQualityCheck: true,
      kycRejectOcclusion: true,
      kycCheckCrossAngleConsistency: true,
      kycCrossAngleMinSim: 0.40,
      kycPreventDuplicateFace: true,
      kycDuplicateThreshold: 0.72,
      violationConfirmDelaySec: 6,
      multiFaceConfirmSec: 6,
      webcamViolationCooldownSec: 45,
      browserViolationCooldownSec: 8,
      cctvPostureConfirmSec: 4.5,
    },
  },
};

let cachedSettings = null;
let cachedAtMs = 0;
const CACHE_TTL_MS = 10 * 1000;

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeProctorSettingsPayload(raw = {}, base = DEFAULT_PROCTOR_SETTINGS) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const basePen = (base && base.penalties) || DEFAULT_PENALTIES;
  const rawPen = src.penalties && typeof src.penalties === 'object' ? src.penalties : {};

  const penalties = {};
  for (const key of Object.keys(DEFAULT_PENALTIES)) {
    penalties[key] = Math.round(
      clampNum(
        rawPen[key] !== undefined ? rawPen[key] : basePen[key],
        0,
        100,
        DEFAULT_PENALTIES[key]
      )
    );
  }

  const yawSafeDeg = clampNum(src.yawSafeDeg ?? base.yawSafeDeg, 8, 40, 18);
  const yawSuspiciousDeg = Math.max(
    yawSafeDeg + 4,
    clampNum(src.yawSuspiciousDeg ?? base.yawSuspiciousDeg, 15, 60, 30)
  );
  const pitchLookDownDeg = clampNum(src.pitchLookDownDeg ?? base.pitchLookDownDeg, -35, -6, -15);
  const pitchPhoneDownDeg = Math.min(
    pitchLookDownDeg - 4,
    clampNum(src.pitchPhoneDownDeg ?? base.pitchPhoneDownDeg, -50, -12, -25)
  );

  const livenessModeRaw = String(src.livenessMode ?? base.livenessMode ?? 'OPENCV_MULTICUE').toUpperCase();
  const livenessMode = ['OPENCV_MULTICUE', 'ONNX_MINIFASNET', 'OFF'].includes(livenessModeRaw)
    ? livenessModeRaw
    : 'OPENCV_MULTICUE';

  const minBrightness = Math.round(clampNum(src.minBrightness ?? base.minBrightness, 5, 120, 28));
  const maxBrightness = Math.max(
    minBrightness + 60,
    Math.round(clampNum(src.maxBrightness ?? base.maxBrightness, 160, 254, 240))
  );

  const pickBool = (k) =>
    src[k] !== undefined ? Boolean(src[k]) : Boolean(base[k] !== undefined ? base[k] : DEFAULT_PROCTOR_SETTINGS[k]);

  return {
    enableFaceCheckIn: pickBool('enableFaceCheckIn'),
    enableContinuousFaceVerify: pickBool('enableContinuousFaceVerify'),
    checkInSimilarityThreshold: Number(
      clampNum(src.checkInSimilarityThreshold ?? base.checkInSimilarityThreshold, 0.4, 0.9, 0.62).toFixed(2)
    ),
    continuousVerifyThreshold: Number(
      clampNum(src.continuousVerifyThreshold ?? base.continuousVerifyThreshold, 0.4, 0.9, 0.56).toFixed(2)
    ),
    impersonationAlertThreshold: Number(
      clampNum(src.impersonationAlertThreshold ?? base.impersonationAlertThreshold, 0.3, 0.85, 0.5).toFixed(2)
    ),
    enableLivenessCheck: pickBool('enableLivenessCheck'),
    livenessMode,
    livenessThreshold: Number(clampNum(src.livenessThreshold ?? base.livenessThreshold, 0.2, 0.9, 0.52).toFixed(2)),
    maxCheckInAttempts: Math.round(clampNum(src.maxCheckInAttempts ?? base.maxCheckInAttempts, 1, 10, 3)),
    consecutiveImpersonationLimit: Math.round(
      clampNum(src.consecutiveImpersonationLimit ?? base.consecutiveImpersonationLimit, 1, 10, 2)
    ),
    consecutiveSpoofLimit: Math.round(
      clampNum(src.consecutiveSpoofLimit ?? base.consecutiveSpoofLimit, 1, 10, 2)
    ),

    enableHeadPoseTracking: pickBool('enableHeadPoseTracking'),
    yawSafeDeg,
    yawSuspiciousDeg,
    pitchLookDownDeg,
    pitchPhoneDownDeg,
    consecutivePoseLimit: Math.round(
      clampNum(src.consecutivePoseLimit ?? base.consecutivePoseLimit, 1, 10, 2)
    ),

    enableFaceOcclusionCheck: pickBool('enableFaceOcclusionCheck'),
    occlusionAsymmetryThreshold: Number(
      clampNum(src.occlusionAsymmetryThreshold ?? base.occlusionAsymmetryThreshold, 0.15, 0.7, 0.32).toFixed(2)
    ),
    consecutiveOccludedLimit: Math.round(
      clampNum(src.consecutiveOccludedLimit ?? base.consecutiveOccludedLimit, 1, 10, 2)
    ),

    enableEyeGazeTracking: pickBool('enableEyeGazeTracking'),
    gazeHorizontalThreshold: Number(
      clampNum(src.gazeHorizontalThreshold ?? base.gazeHorizontalThreshold, 0.15, 0.7, 0.32).toFixed(2)
    ),
    gazeVerticalDownThreshold: Number(
      clampNum(src.gazeVerticalDownThreshold ?? base.gazeVerticalDownThreshold, 0.15, 0.75, 0.36).toFixed(2)
    ),
    consecutiveGazeLimit: Math.round(
      clampNum(src.consecutiveGazeLimit ?? base.consecutiveGazeLimit, 1, 10, 2)
    ),

    consecutiveNoFaceLimit: Math.round(
      clampNum(src.consecutiveNoFaceLimit ?? base.consecutiveNoFaceLimit, 1, 10, 3)
    ),
    enableMultipleFacesFilter: pickBool('enableMultipleFacesFilter'),
    enableStaffWhitelist: pickBool('enableStaffWhitelist'),

    enableYoloForWebcam: pickBool('enableYoloForWebcam'),
    enableCctvSurveillance: pickBool('enableCctvSurveillance'),
    immobilityTimeoutSec: Math.round(clampNum(src.immobilityTimeoutSec ?? base.immobilityTimeoutSec, 15, 300, 45)),
    enableAntiCheatBrowser: pickBool('enableAntiCheatBrowser'),
    allowInternalCopyPaste: pickBool('allowInternalCopyPaste'),
    enableWindowBlurCheck: pickBool('enableWindowBlurCheck'),
    windowBlurGraceSeconds: Math.round(
      clampNum(src.windowBlurGraceSeconds ?? base.windowBlurGraceSeconds, 1, 30, 4)
    ),
    kioskFullscreenLock: pickBool('kioskFullscreenLock'),
    fullscreenGraceSeconds: Math.round(
      clampNum(src.fullscreenGraceSeconds ?? base.fullscreenGraceSeconds, 0, 30, 5)
    ),
    enableEarphoneDetection: pickBool('enableEarphoneDetection'),
    exemptEarphoneForAudioExam: pickBool('exemptEarphoneForAudioExam'),
    consecutiveEarphoneLimit: Math.round(
      clampNum(src.consecutiveEarphoneLimit ?? base.consecutiveEarphoneLimit, 1, 10, 2)
    ),
    defaultCameraMirror: pickBool('defaultCameraMirror'),
    tabLeaveLimit: Math.round(clampNum(src.tabLeaveLimit ?? base.tabLeaveLimit, 0, 20, 3)),
    enableEarlyEntryLimit: pickBool('enableEarlyEntryLimit'),
    earlyCheckInMinutes: Math.round(clampNum(src.earlyCheckInMinutes ?? base.earlyCheckInMinutes, 0, 240, 30)),
    enableLateLock15m: pickBool('enableLateLock15m'),
    webcamInspectIntervalSec: Math.round(
      clampNum(src.webcamInspectIntervalSec ?? base.webcamInspectIntervalSec, 5, 60, 20)
    ),
    faceTrackingIntervalMs: Math.round(
      clampNum(src.faceTrackingIntervalMs ?? base.faceTrackingIntervalMs, 200, 1500, 380)
    ),
    screenSnapshotIntervalSec: Math.round(
      clampNum(src.screenSnapshotIntervalSec ?? base.screenSnapshotIntervalSec, 10, 60, 20)
    ),
    agentReportIntervalSec: Math.round(
      clampNum(src.agentReportIntervalSec ?? base.agentReportIntervalSec, 5, 60, 15)
    ),
    webcamCaptureFps: Math.round(clampNum(src.webcamCaptureFps ?? base.webcamCaptureFps, 5, 30, 15)),
    proctorLiveFeedFps: Math.round(clampNum(src.proctorLiveFeedFps ?? base.proctorLiveFeedFps, 1, 30, 15)),
    cctvAiTargetFps: Number(clampNum(src.cctvAiTargetFps ?? base.cctvAiTargetFps, 0.5, 10, 3).toFixed(1)),
    cctvPreviewFps: Math.round(clampNum(src.cctvPreviewFps ?? base.cctvPreviewFps, 5, 25, 12)),
    suspiciousScoreThreshold: Math.round(
      clampNum(src.suspiciousScoreThreshold ?? base.suspiciousScoreThreshold, 10, 95, 50)
    ),
    autoSuspendOnZeroScore: pickBool('autoSuspendOnZeroScore'),

    kycHoldFrames: Math.round(clampNum(src.kycHoldFrames ?? base.kycHoldFrames, 2, 15, 5)),
    kycWarmupSeconds: Math.round(clampNum(src.kycWarmupSeconds ?? base.kycWarmupSeconds, 0, 5, 2)),
    initialScanDelaySec: Math.round(clampNum(src.initialScanDelaySec ?? base.initialScanDelaySec, 1, 30, 4)),
    lateLockMinutes: Math.round(clampNum(src.lateLockMinutes ?? base.lateLockMinutes, 1, 120, 15)),
    proctorOverrideMinutes: Math.round(clampNum(src.proctorOverrideMinutes ?? base.proctorOverrideMinutes, 1, 15, 2)),

    minFaceSizePx: Math.round(clampNum(src.minFaceSizePx ?? base.minFaceSizePx, 30, 160, 50)),
    minBlurScore: Number(clampNum(src.minBlurScore ?? base.minBlurScore, 0.5, 35, 2.5).toFixed(1)),
    minBrightness,
    maxBrightness,
    maxLightingAsymmetry: Math.round(
      clampNum(src.maxLightingAsymmetry ?? base.maxLightingAsymmetry, 25, 140, 75)
    ),
    kycRequireStraightAngle: pickBool('kycRequireStraightAngle'),
    kycMinRequiredAngles: Math.round(
      clampNum(src.kycMinRequiredAngles ?? base.kycMinRequiredAngles, 1, 5, 5)
    ),
    kycStrictQualityCheck: pickBool('kycStrictQualityCheck'),
    kycRejectOcclusion: pickBool('kycRejectOcclusion'),
    kycCheckCrossAngleConsistency: pickBool('kycCheckCrossAngleConsistency'),
    kycCrossAngleMinSim: Number(
      clampNum(src.kycCrossAngleMinSim ?? base.kycCrossAngleMinSim, 0.3, 0.8, 0.45).toFixed(2)
    ),
    kycPreventDuplicateFace: pickBool('kycPreventDuplicateFace'),
    kycDuplicateThreshold: Number(
      clampNum(src.kycDuplicateThreshold ?? base.kycDuplicateThreshold, 0.55, 0.92, 0.70).toFixed(2)
    ),
    minSecondaryFaceRatioRoom: Number(
      clampNum(src.minSecondaryFaceRatioRoom ?? base.minSecondaryFaceRatioRoom, 0.08, 0.65, 0.25).toFixed(2)
    ),
    minSecondaryFaceRatioHome: Number(
      clampNum(src.minSecondaryFaceRatioHome ?? base.minSecondaryFaceRatioHome, 0.05, 0.55, 0.15).toFixed(2)
    ),

    violationConfirmDelaySec: Math.round(
      clampNum(src.violationConfirmDelaySec ?? base.violationConfirmDelaySec, 2, 20, 4)
    ),
    multiFaceConfirmSec: Math.round(clampNum(src.multiFaceConfirmSec ?? base.multiFaceConfirmSec, 2, 15, 4)),
    webcamViolationCooldownSec: Math.round(
      clampNum(src.webcamViolationCooldownSec ?? base.webcamViolationCooldownSec, 5, 180, 30)
    ),
    browserViolationCooldownSec: Math.round(
      clampNum(src.browserViolationCooldownSec ?? base.browserViolationCooldownSec, 2, 60, 6)
    ),
    cctvViolationCooldownSec: Math.round(
      clampNum(src.cctvViolationCooldownSec ?? base.cctvViolationCooldownSec, 5, 180, 20)
    ),
    cctvPostureConfirmSec: Number(
      clampNum(src.cctvPostureConfirmSec ?? base.cctvPostureConfirmSec, 1, 15, 3.0).toFixed(1)
    ),

    penalties,

    orgProfile: {
      orgName: String(src.orgProfile?.orgName ?? base.orgProfile?.orgName ?? DEFAULT_PROCTOR_SETTINGS.orgProfile.orgName).trim().slice(0, 160),
      orgCode: String(src.orgProfile?.orgCode ?? base.orgProfile?.orgCode ?? DEFAULT_PROCTOR_SETTINGS.orgProfile.orgCode).trim().slice(0, 60),
      orgEmail: String(src.orgProfile?.orgEmail ?? base.orgProfile?.orgEmail ?? DEFAULT_PROCTOR_SETTINGS.orgProfile.orgEmail).trim().slice(0, 120),
      orgPhone: String(src.orgProfile?.orgPhone ?? base.orgProfile?.orgPhone ?? DEFAULT_PROCTOR_SETTINGS.orgProfile.orgPhone).trim().slice(0, 40),
      orgAddress: String(src.orgProfile?.orgAddress ?? base.orgProfile?.orgAddress ?? DEFAULT_PROCTOR_SETTINGS.orgProfile.orgAddress).trim().slice(0, 240),
    },

    notifications: {
      soundAlert: src.notifications?.soundAlert !== undefined ? Boolean(src.notifications.soundAlert) : Boolean(base.notifications?.soundAlert ?? true),
      webPush: src.notifications?.webPush !== undefined ? Boolean(src.notifications.webPush) : Boolean(base.notifications?.webPush ?? true),
      emailReport: src.notifications?.emailReport !== undefined ? Boolean(src.notifications.emailReport) : Boolean(base.notifications?.emailReport ?? true),
      sosPopup: src.notifications?.sosPopup !== undefined ? Boolean(src.notifications.sosPopup) : Boolean(base.notifications?.sosPopup ?? true),
    },
  };
}

async function getGlobalProctorSettings(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedSettings && now - cachedAtMs < CACHE_TTL_MS) {
    return cachedSettings;
  }

  // Fallback an toàn khi MongoDB chưa kết nối (ví dụ chạy unit test độc lập)
  if (!mongoose.connection || mongoose.connection.readyState !== 1) {
    return sanitizeProctorSettingsPayload({}, DEFAULT_PROCTOR_SETTINGS);
  }

  let doc = await ProctorSetting.findOne({ key: 'GLOBAL_PROCTOR_CONFIG' }).lean();
  if (!doc) {
    try {
      const created = await ProctorSetting.create({
        key: 'GLOBAL_PROCTOR_CONFIG',
        ...DEFAULT_PROCTOR_SETTINGS,
      });
      doc = created.toObject();
    } catch {
      doc = await ProctorSetting.findOne({ key: 'GLOBAL_PROCTOR_CONFIG' }).lean();
    }
  }

  const normalized = sanitizeProctorSettingsPayload(doc || {}, DEFAULT_PROCTOR_SETTINGS);
  cachedSettings = normalized;
  cachedAtMs = now;
  return normalized;
}

function invalidateProctorSettingsCache() {
  cachedSettings = null;
  cachedAtMs = 0;
}

function mergeSessionWithGlobalConfig(globalSettings, sessionDoc) {
  const globalCfg = globalSettings || DEFAULT_PROCTOR_SETTINGS;
  const sessionCfg = sessionDoc?.proctorConfig && typeof sessionDoc.proctorConfig === 'object'
    ? sessionDoc.proctorConfig
    : {};

  const pickSessionOverride = (key) =>
    sessionCfg[key] !== undefined && sessionCfg[key] !== null ? sessionCfg[key] : globalCfg[key];
  const pickSessionNum = (key, min, max, fallback) => {
    const raw = pickSessionOverride(key);
    if (raw === undefined || raw === null || raw === '') return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  };

  return {
    ...globalCfg,
    enableFaceCheckIn: pickSessionOverride('enableFaceCheckIn'),
    enableContinuousFaceVerify: pickSessionOverride('enableContinuousFaceVerify'),
    enableHeadPoseTracking: pickSessionOverride('enableHeadPoseTracking'),
    enableFaceOcclusionCheck: pickSessionOverride('enableFaceOcclusionCheck'),
    enableEyeGazeTracking: pickSessionOverride('enableEyeGazeTracking'),
    enableLivenessCheck: pickSessionOverride('enableLivenessCheck'),
    livenessMode: pickSessionOverride('livenessMode'),
    enableYoloForWebcam: pickSessionOverride('enableYoloForWebcam'),
    enableCctvSurveillance: pickSessionOverride('enableCctvSurveillance'),
    enableStaffWhitelist: pickSessionOverride('enableStaffWhitelist'),
    enableMultipleFacesFilter: pickSessionOverride('enableMultipleFacesFilter'),
    enableAntiCheatBrowser: pickSessionOverride('enableAntiCheatBrowser'),
    allowInternalCopyPaste: pickSessionOverride('allowInternalCopyPaste'),
    enableWindowBlurCheck: pickSessionOverride('enableWindowBlurCheck'),
    kioskFullscreenLock:
      sessionCfg.externalAppMode === true
        ? Boolean(sessionCfg.kioskFullscreenLock ?? false)
        : pickSessionOverride('kioskFullscreenLock'),
    tabLeaveLimit: Math.round(
      pickSessionNum(
        'tabLeaveLimit',
        0,
        20,
        sessionCfg.externalAppMode === true ? 0 : (globalCfg.tabLeaveLimit ?? 3)
      )
    ),
    externalAppMode: Boolean(sessionCfg.externalAppMode),
    // Chỉ trả cờ bật/tắt cho client. KHÔNG đưa Config Key / Browser Exam Key vào cấu hình trả về thí sinh.
    requireSebLockdown: Boolean(sessionCfg.requireSebLockdown),
    requireScreenShare: Boolean(sessionCfg.requireScreenShare),
    screenSnapshotIntervalSec: Math.round(
      clampNum(
        sessionCfg.screenSnapshotIntervalSec ?? globalCfg.screenSnapshotIntervalSec,
        10,
        60,
        globalCfg.screenSnapshotIntervalSec || 20
      )
    ),
    requireProcessAgent: Boolean(sessionCfg.requireProcessAgent),
    agentReportIntervalSec: Math.round(
      clampNum(globalCfg.agentReportIntervalSec, 5, 60, 15)
    ),
    faceTrackingIntervalMs: Math.round(
      clampNum(globalCfg.faceTrackingIntervalMs, 200, 1500, 380)
    ),
    allowedExternalApps: Array.isArray(sessionCfg.allowedExternalApps)
      ? sessionCfg.allowedExternalApps.map((x) => String(x || '').trim()).filter(Boolean)
      : [],
    prohibitedExternalApps: Array.isArray(sessionCfg.prohibitedExternalApps)
      ? sessionCfg.prohibitedExternalApps.map((x) => String(x || '').trim()).filter(Boolean)
      : [],
    allowedWebDomains: Array.isArray(sessionCfg.allowedWebDomains)
      ? sessionCfg.allowedWebDomains.map((x) => String(x || '').trim()).filter(Boolean)
      : [],
    submissionPolicy: {
      uploadScope: ['PER_QUESTION', 'WHOLE_EXAM'].includes(
        String(sessionCfg.submissionPolicy?.uploadScope || '').toUpperCase()
      )
        ? String(sessionCfg.submissionPolicy.uploadScope).toUpperCase()
        : (sessionCfg.externalAppMode === true ? 'WHOLE_EXAM' : 'PER_QUESTION'),
      maxFileSizeMB: Math.round(
        clampNum(sessionCfg.submissionPolicy?.maxFileSizeMB, 1, 200, 50)
      ),
      allowedExtensions: Array.isArray(sessionCfg.submissionPolicy?.allowedExtensions)
        ? sessionCfg.submissionPolicy.allowedExtensions.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
        : [],
      filenameRule: ['NONE', 'STARTS_WITH_MSSV', 'MSSV_UNDERSCORE', 'CUSTOM_REGEX'].includes(
        String(sessionCfg.submissionPolicy?.filenameRule || 'NONE').toUpperCase()
      )
        ? String(sessionCfg.submissionPolicy?.filenameRule || 'NONE').toUpperCase()
        : 'NONE',
      customFilenameRegex: String(sessionCfg.submissionPolicy?.customFilenameRegex || '').trim(),
      strictFilenameRule: Boolean(sessionCfg.submissionPolicy?.strictFilenameRule),
      rejectBuildJunkInZip: Boolean(sessionCfg.submissionPolicy?.rejectBuildJunkInZip),
    },
    enableEarlyEntryLimit: pickSessionOverride('enableEarlyEntryLimit') !== false,
    earlyCheckInMinutes: Math.round(
      pickSessionNum('earlyCheckInMinutes', 0, 240, globalCfg.earlyCheckInMinutes ?? 30)
    ),
    enableLateLock15m: pickSessionOverride('enableLateLock15m'),
    lateLockMinutes: Math.round(pickSessionNum('lateLockMinutes', 1, 120, globalCfg.lateLockMinutes || 15)),
    webcamCaptureFps: Math.round(pickSessionNum('webcamCaptureFps', 5, 30, globalCfg.webcamCaptureFps || 15)),
    proctorLiveFeedFps: Math.round(pickSessionNum('proctorLiveFeedFps', 1, 30, globalCfg.proctorLiveFeedFps || 15)),
    cctvAiTargetFps: Number(
      pickSessionNum('cctvAiTargetFps', 0.5, 10, globalCfg.cctvAiTargetFps || 3).toFixed(1)
    ),
    cctvPreviewFps: Math.round(pickSessionNum('cctvPreviewFps', 5, 25, globalCfg.cctvPreviewFps || 12)),
    maxCheckInAttempts: Number(pickSessionOverride('maxCheckInAttempts') || globalCfg.maxCheckInAttempts),
    consecutiveNoFaceLimit: Number(pickSessionOverride('consecutiveNoFaceLimit') || globalCfg.consecutiveNoFaceLimit),
    consecutiveImpersonationLimit: Number(
      pickSessionOverride('consecutiveImpersonationLimit') || globalCfg.consecutiveImpersonationLimit
    ),
    consecutivePoseLimit: Number(pickSessionOverride('consecutivePoseLimit') || globalCfg.consecutivePoseLimit),
    consecutiveGazeLimit: Number(pickSessionOverride('consecutiveGazeLimit') || globalCfg.consecutiveGazeLimit),
    consecutiveOccludedLimit: Number(
      pickSessionOverride('consecutiveOccludedLimit') || globalCfg.consecutiveOccludedLimit
    ),
    consecutiveSpoofLimit: Number(pickSessionOverride('consecutiveSpoofLimit') || globalCfg.consecutiveSpoofLimit),
  };
}

async function resolveEffectiveSessionConfig(sessionDoc) {
  const globalCfg = await getGlobalProctorSettings(false);
  return mergeSessionWithGlobalConfig(globalCfg, sessionDoc);
}

function getPenaltyForEvent(effectiveConfig, eventType, fallback = 5) {
  const penMap = effectiveConfig?.penalties || DEFAULT_PENALTIES;
  if (penMap[eventType] !== undefined && Number.isFinite(Number(penMap[eventType]))) {
    return Math.max(0, Number(penMap[eventType]));
  }
  return fallback;
}

const PRACTICAL_EXTERNAL_APP_PRESET = {
  externalAppMode: true,
  kioskFullscreenLock: false,
  enableAntiCheatBrowser: false,
  enableWindowBlurCheck: false,
  tabLeaveLimit: 0,
  allowInternalCopyPaste: true,
  enableFaceCheckIn: true,
  enableContinuousFaceVerify: true,
  enableHeadPoseTracking: true,
  enableMultipleFacesFilter: true,
  enableCctvSurveillance: true,
};

module.exports = {
  DEFAULT_PENALTIES,
  DEFAULT_PROCTOR_SETTINGS,
  PROCTOR_PRESETS,
  PRACTICAL_EXTERNAL_APP_PRESET,
  sanitizeProctorSettingsPayload,
  getGlobalProctorSettings,
  invalidateProctorSettingsCache,
  mergeSessionWithGlobalConfig,
  resolveEffectiveSessionConfig,
  getPenaltyForEvent,
};
