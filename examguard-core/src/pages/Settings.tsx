import React, { useEffect, useState } from 'react';
import {
  Building2,
  Mail,
  Phone,
  MapPin,
  Save,
  Bell,
  Lock,
  Palette,
  Database,
  Check,
  Sun,
  Moon,
  Monitor,
  ShieldCheck,
  RefreshCw,
  Sliders,
  RotateCcw,
  Eye,
  ScanFace,
  ShieldAlert,
  ChevronDown,
  Clock,
  Sparkles
} from 'lucide-react';
import { motion } from 'motion/react';
import { toast } from 'react-hot-toast';
import { useTheme, ACCENT_THEMES } from '../context/ThemeContext';
import { AceternityPageBanner } from '@/components/ui/aceternity-examguard';
import { Button as StatefulButton } from '@/components/ui/stateful-button';
import { apiClient } from '../api/apiClient';
import { useAuthStore } from '../store/useAuthStore';

interface AdminProctorConfig {
  enableFaceCheckIn: boolean;
  enableContinuousFaceVerify: boolean;
  checkInSimilarityThreshold: number;
  continuousVerifyThreshold: number;
  impersonationAlertThreshold: number;
  enableLivenessCheck: boolean;
  livenessMode: 'OPENCV_MULTICUE' | 'ONNX_MINIFASNET' | 'OFF';
  livenessThreshold: number;
  maxCheckInAttempts: number;
  consecutiveImpersonationLimit: number;
  consecutiveSpoofLimit: number;

  enableHeadPoseTracking: boolean;
  yawSafeDeg: number;
  yawSuspiciousDeg: number;
  pitchLookDownDeg: number;
  pitchPhoneDownDeg: number;
  consecutivePoseLimit: number;

  enableFaceOcclusionCheck: boolean;
  occlusionAsymmetryThreshold: number;
  consecutiveOccludedLimit: number;

  enableEyeGazeTracking: boolean;
  gazeHorizontalThreshold: number;
  gazeVerticalDownThreshold: number;
  consecutiveGazeLimit: number;

  consecutiveNoFaceLimit: number;
  enableMultipleFacesFilter: boolean;
  enableStaffWhitelist: boolean;

  enableYoloForWebcam: boolean;
  enableCctvSurveillance: boolean;
  immobilityTimeoutSec: number;
  enableAntiCheatBrowser: boolean;
  allowInternalCopyPaste: boolean;
  enableWindowBlurCheck: boolean;
  windowBlurGraceSeconds: number;
  kioskFullscreenLock: boolean;
  fullscreenGraceSeconds: number;
  enableEarphoneDetection: boolean;
  exemptEarphoneForAudioExam: boolean;
  consecutiveEarphoneLimit: number;
  defaultCameraMirror: boolean;
  enableEarlyEntryLimit: boolean;
  earlyCheckInMinutes: number;
  enableLateLock15m: boolean;
  webcamInspectIntervalSec: number;
  faceTrackingIntervalMs: number;
  screenSnapshotIntervalSec: number;
  agentReportIntervalSec: number;
  webcamCaptureFps: number;
  proctorLiveFeedFps: number;
  cctvAiTargetFps: number;
  cctvPreviewFps: number;
  suspiciousScoreThreshold: number;
  autoSuspendOnZeroScore: boolean;

  kycHoldFrames: number;
  kycWarmupSeconds: number;
  initialScanDelaySec: number;
  lateLockMinutes: number;
  proctorOverrideMinutes: number;

  minFaceSizePx: number;
  minBlurScore: number;
  minBrightness: number;
  maxBrightness: number;
  maxLightingAsymmetry: number;
  kycRequireStraightAngle: boolean;
  kycMinRequiredAngles: number;
  kycStrictQualityCheck: boolean;
  kycRejectOcclusion: boolean;
  kycCheckCrossAngleConsistency: boolean;
  kycCrossAngleMinSim: number;
  kycPreventDuplicateFace: boolean;
  kycDuplicateThreshold: number;
  minSecondaryFaceRatioRoom: number;
  minSecondaryFaceRatioHome: number;

  violationConfirmDelaySec: number;
  multiFaceConfirmSec: number;
  webcamViolationCooldownSec: number;
  browserViolationCooldownSec: number;
  cctvViolationCooldownSec: number;
  cctvPostureConfirmSec: number;
  tabLeaveLimit?: number;
  orgProfile?: {
    orgName: string;
    orgCode: string;
    orgEmail: string;
    orgPhone: string;
    orgAddress: string;
  };
  notifications?: {
    soundAlert: boolean;
    webPush: boolean;
    emailReport: boolean;
    sosPopup: boolean;
  };

  penalties: Record<string, number>;
}

const DEFAULT_ADMIN_PROCTOR_CONFIG: AdminProctorConfig = {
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
  kycDuplicateThreshold: 0.70,
  minSecondaryFaceRatioRoom: 0.25,
  minSecondaryFaceRatioHome: 0.15,

  violationConfirmDelaySec: 4,
  multiFaceConfirmSec: 4,
  webcamViolationCooldownSec: 30,
  browserViolationCooldownSec: 6,
  cctvViolationCooldownSec: 20,
  cctvPostureConfirmSec: 3,

  penalties: {
    LOOK_AWAY: 5,
    SUSPICIOUS_SIDE: 10,
    HEAD_POSE_PHONE: 10,
    EYE_GAZE_AWAY: 5,
    FACE_OCCLUDED: 5,
    NO_FACE: 10,
    MULTIPLE_FACES: 15,
    PHONE_DETECTED: 20,
    EARPHONE_DETECTED: 10,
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
  },
};

const ADMIN_PROCTOR_PRESETS: Array<{
  id: string;
  name: string;
  badge: string;
  desc: string;
  overrides: Partial<AdminProctorConfig>;
}> = [
  {
    id: 'STRICT_OFFICIAL',
    name: 'Thi Chính quy Nghiêm ngặt',
    badge: 'Siết chặt',
    desc: 'Ảnh chuẩn nét cao, xác nhận trừ điểm nhanh (3s), góc quay đầu và liếc mắt chặt.',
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
      faceTrackingIntervalMs: 300,
      screenSnapshotIntervalSec: 15,
      agentReportIntervalSec: 10,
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
  {
    id: 'STANDARD_LAB',
    name: 'Phòng Lab Tiêu chuẩn',
    badge: 'Khuyến nghị',
    desc: 'Cân bằng độ chính xác & chống bắt nhầm cho phòng máy trường có Giám thị trực.',
    overrides: {
      ...DEFAULT_ADMIN_PROCTOR_CONFIG,
    },
  },
  {
    id: 'FLEXIBLE_ONLINE',
    name: 'Thi Online Linh hoạt',
    badge: 'Tại nhà',
    desc: 'Tương thích webcam laptop phổ thông, cho phép cúi gõ phím & chờ xác nhận lâu hơn (6s).',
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
      faceTrackingIntervalMs: 600,
      screenSnapshotIntervalSec: 30,
      agentReportIntervalSec: 20,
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
];

const PENALTY_LABELS: Array<{ key: string; label: string }> = [
  { key: 'LOOK_AWAY', label: 'Nhìn lệch nhẹ' },
  { key: 'SUSPICIOUS_SIDE', label: 'Nghiêng đầu liếc bài' },
  { key: 'HEAD_POSE_PHONE', label: 'Cúi đầu sâu (chưa thấy ĐT)' },
  { key: 'EYE_GAZE_AWAY', label: 'Đảo mắt / Liếc con ngươi' },
  { key: 'FACE_OCCLUDED', label: 'Che mặt / Vật lạ / Tay che' },
  { key: 'NO_FACE', label: 'Mất khuôn mặt khỏi camera' },
  { key: 'MULTIPLE_FACES', label: 'Nhiều người trước camera' },
  { key: 'PHONE_DETECTED', label: 'Phát hiện điện thoại (YOLO)' },
  { key: 'EARPHONE_DETECTED', label: 'Đeo tai nghe / Thiết bị âm thanh (Camera + Audio)' },
  { key: 'BOOK_DETECTED', label: 'Phát hiện tài liệu / sách' },
  { key: 'SPOOF_DETECTED', label: 'Giả mạo ảnh / màn hình' },
  { key: 'IMPERSONATION_DETECTED', label: 'Thi hộ / Sai danh tính' },
  { key: 'PROLONGED_IMMOBILITY', label: 'Đóng băng hình quá lâu' },
  { key: 'TAB_SWITCH', label: 'Chuyển tab trình duyệt' },
  { key: 'WINDOW_BLUR', label: 'Mất tiêu điểm cửa sổ' },
  { key: 'COPY_PASTE', label: 'Dán nội dung từ ngoài bài thi' },
  { key: 'RIGHT_CLICK', label: 'Click chuột phải trái phép' },
  { key: 'FULLSCREEN_EXIT', label: 'Thoát toàn màn hình' },
  { key: 'DEVTOOLS_OPEN', label: 'Mở F12 / DevTools' },
];

interface SystemSettingsState {
  orgName: string;
  orgCode: string;
  orgEmail: string;
  orgPhone: string;
  orgAddress: string;
  soundAlert: boolean;
  webPush: boolean;
  emailReport: boolean;
  sosPopup: boolean;
  arcfaceThreshold: number;
  tabLeaveLimit: string;
  kioskLock: boolean;
}

const DEFAULT_SYSTEM_SETTINGS: SystemSettingsState = {
  orgName: 'Học viện Công nghệ ExamGuard',
  orgCode: 'EXAMGUARD-AI',
  orgEmail: 'contact@examguard.edu.vn',
  orgPhone: '0987 654 321',
  orgAddress: 'Tòa nhà Công nghệ, Hà Nội',
  soundAlert: true,
  webPush: true,
  emailReport: true,
  sosPopup: true,
  arcfaceThreshold: 68,
  tabLeaveLimit: '3',
  kioskLock: true,
};

function loadInitialSettings(): SystemSettingsState {
  try {
    const raw = window.localStorage.getItem('examguard_system_settings');
    if (!raw) return DEFAULT_SYSTEM_SETTINGS;
    return { ...DEFAULT_SYSTEM_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SYSTEM_SETTINGS;
  }
}

export default function Settings() {
  const [activeTab, setActiveTab] = useState('appearance');
  const { theme, accentTheme, setTheme, setAccentTheme } = useTheme();
  const [settings, setSettings] = useState<SystemSettingsState>(loadInitialSettings);

  const [savedSuccess, setSavedSuccess] = useState(false);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [systemHealth, setSystemHealth] = useState<any>(null);

  const authUser = useAuthStore((s) => s.user);
  const hasAuthRole = useAuthStore((s) => s.hasRole);
  const collectedRoles = [
    typeof authUser?.role === 'string' ? authUser.role : (authUser?.role as any)?.name,
    ...(Array.isArray(authUser?.roles)
      ? authUser.roles.map((r: any) => (typeof r === 'string' ? r : r?.name))
      : []),
    ...(Array.isArray(authUser?.roleNames) ? authUser.roleNames : []),
  ]
    .filter(Boolean)
    .map((r) => String(r).trim().toLowerCase());
  const isAdmin =
    collectedRoles.some((r) => ['admin', 'superadmin', 'system_admin', 'administrator'].includes(r)) ||
    hasAuthRole('admin') ||
    hasAuthRole('superadmin') ||
    hasAuthRole('system_admin');

  const [aiConfig, setAiConfig] = useState<AdminProctorConfig>(DEFAULT_ADMIN_PROCTOR_CONFIG);
  const [loadingAiConfig, setLoadingAiConfig] = useState(false);
  const [savingAiConfig, setSavingAiConfig] = useState(false);
  const [showAdvancedTuning, setShowAdvancedTuning] = useState(false);

  const fetchAdminAiConfig = async () => {
    setLoadingAiConfig(true);
    try {
      const res = await apiClient.get('/proctor/admin-config');
      if (res.data?.success && res.data?.config) {
        const cfg = res.data.config;
        setAiConfig({
          ...DEFAULT_ADMIN_PROCTOR_CONFIG,
          ...cfg,
          penalties: {
            ...DEFAULT_ADMIN_PROCTOR_CONFIG.penalties,
            ...(cfg.penalties || {}),
          },
        });
        setSettings((prev) => ({
          ...prev,
          orgName: cfg.orgProfile?.orgName || prev.orgName,
          orgCode: cfg.orgProfile?.orgCode || prev.orgCode,
          orgEmail: cfg.orgProfile?.orgEmail || prev.orgEmail,
          orgPhone: cfg.orgProfile?.orgPhone || prev.orgPhone,
          orgAddress: cfg.orgProfile?.orgAddress || prev.orgAddress,
          soundAlert: cfg.notifications?.soundAlert !== undefined ? Boolean(cfg.notifications.soundAlert) : prev.soundAlert,
          webPush: cfg.notifications?.webPush !== undefined ? Boolean(cfg.notifications.webPush) : prev.webPush,
          emailReport: cfg.notifications?.emailReport !== undefined ? Boolean(cfg.notifications.emailReport) : prev.emailReport,
          sosPopup: cfg.notifications?.sosPopup !== undefined ? Boolean(cfg.notifications.sosPopup) : prev.sosPopup,
          arcfaceThreshold: Math.round(Number(cfg.checkInSimilarityThreshold ?? 0.62) * 100),
          tabLeaveLimit: String(cfg.tabLeaveLimit ?? prev.tabLeaveLimit ?? '3'),
          kioskLock: Boolean(cfg.kioskFullscreenLock ?? prev.kioskLock),
        }));
      }
    } catch {
      // Fallback to defaults if non-staff or offline
    } finally {
      setLoadingAiConfig(false);
    }
  };

  const handleSaveAiConfig = async () => {
    if (!isAdmin) {
      toast.error('Chỉ Quản trị viên (Admin) mới có quyền lưu thông số AI toàn hệ thống.');
      return;
    }
    setSavingAiConfig(true);
    try {
      const res = await apiClient.put('/proctor/admin-config', aiConfig);
      if (res.data?.success && res.data?.config) {
        setAiConfig(res.data.config);
        setSavedSuccess(true);
        toast.success('Đã lưu & đồng bộ thông số AI Giám sát xuống toàn hệ thống!');
        setTimeout(() => setSavedSuccess(false), 2500);
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Lỗi lưu thông số AI giám sát');
    } finally {
      setSavingAiConfig(false);
    }
  };

  const handleResetAiConfig = async () => {
    if (!isAdmin) {
      toast.error('Chỉ Quản trị viên (Admin) mới có quyền khôi phục mặc định.');
      return;
    }
    setSavingAiConfig(true);
    try {
      const res = await apiClient.post('/proctor/admin-config/reset');
      if (res.data?.success && res.data?.config) {
        setAiConfig(res.data.config);
        toast.success('Đã khôi phục thông số AI về mặc định chuẩn!');
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Lỗi khôi phục mặc định');
    } finally {
      setSavingAiConfig(false);
    }
  };

  const fetchSystemHealth = async () => {
    setCheckingHealth(true);
    try {
      const res = await apiClient.get('/proctor/system-health');
      if (res.data?.success) {
        setSystemHealth(res.data.services);
      }
    } catch {
      // ignore
    } finally {
      setCheckingHealth(false);
    }
  };

  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotalPages, setAuditTotalPages] = useState(1);
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditStartDate, setAuditStartDate] = useState('');
  const [auditEndDate, setAuditEndDate] = useState('');

  const fetchAuditLogs = async (
    pageNum = 1,
    overrides?: { action?: string; startDate?: string; endDate?: string }
  ) => {
    const act = overrides?.action !== undefined ? overrides.action : auditActionFilter;
    const sDate = overrides?.startDate !== undefined ? overrides.startDate : auditStartDate;
    const eDate = overrides?.endDate !== undefined ? overrides.endDate : auditEndDate;
    if (sDate && eDate && sDate > eDate) {
      toast.error('Ngày bắt đầu không được lớn hơn ngày kết thúc!');
      return;
    }
    setAuditLoading(true);
    try {
      const params = new URLSearchParams({ page: String(pageNum), limit: '20' });
      if (act) params.set('action', act);
      if (sDate) params.set('startDate', sDate);
      if (eDate) params.set('endDate', eDate);
      const res = await apiClient.get(`/audit-logs?${params.toString()}`);
      if (res.data?.success) {
        const d = res.data.data || {};
        setAuditLogs(d.logs || []);
        setAuditPage(d.page || pageNum);
        setAuditTotalPages(Math.max(1, d.totalPages || 1));
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Không thể tải nhật ký kiểm toán');
    } finally {
      setAuditLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'system') {
      fetchSystemHealth();
    } else if (activeTab === 'audit_logs') {
      fetchAuditLogs(1);
    } else if (['ai_proctor', 'security', 'general', 'notifications'].includes(activeTab)) {
      fetchAdminAiConfig();
    }
  }, [activeTab]);

  const tabs = [
    { id: 'appearance', name: 'Giao diện & Màu sắc', icon: Palette },
    { id: 'ai_proctor', name: 'Thông số AI & Giám sát', icon: Sliders },
    { id: 'general', name: 'Thông tin chung', icon: Building2 },
    { id: 'notifications', name: 'Thông báo', icon: Bell },
    { id: 'security', name: 'Bảo mật & Xác thực', icon: Lock },
    { id: 'audit_logs', name: 'Nhật ký kiểm toán', icon: ShieldCheck },
    { id: 'system', name: 'Trạng thái hệ thống', icon: Database },
  ];

  const playTestAlertSound = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.setValueAtTime(1180, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.14, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.32);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.34);
      toast.success('Đã phát âm thanh cảnh báo mẫu!');
    } catch {
      toast.error('Trình duyệt đang chặn tự phát âm thanh.');
    }
  };

  const handleSaveSettings = async (syncToServer: boolean = false) => {
    try {
      window.localStorage.setItem('examguard_system_settings', JSON.stringify(settings));
    } catch {
      // ignore storage quota errors
    }

    if (syncToServer && isAdmin) {
      setSavingAiConfig(true);
      try {
        const nextCfg: AdminProctorConfig = {
          ...aiConfig,
          checkInSimilarityThreshold: Number((settings.arcfaceThreshold / 100).toFixed(2)),
          kioskFullscreenLock: settings.kioskLock,
          tabLeaveLimit: Math.max(0, Number(settings.tabLeaveLimit) || 0),
          orgProfile: {
            orgName: settings.orgName,
            orgCode: settings.orgCode,
            orgEmail: settings.orgEmail,
            orgPhone: settings.orgPhone,
            orgAddress: settings.orgAddress,
          },
          notifications: {
            soundAlert: settings.soundAlert,
            webPush: settings.webPush,
            emailReport: settings.emailReport,
            sosPopup: settings.sosPopup,
          },
        };
        const res = await apiClient.put('/proctor/admin-config', nextCfg);
        if (res.data?.success && res.data?.config) {
          setAiConfig(res.data.config);
        }
        setSavedSuccess(true);
        toast.success('Đã lưu & đồng bộ cấu hình lên máy chủ thành công!');
        setTimeout(() => setSavedSuccess(false), 2500);
        return;
      } catch (err: any) {
        toast.error(err?.response?.data?.message || 'Lỗi đồng bộ cấu hình lên máy chủ');
        return;
      } finally {
        setSavingAiConfig(false);
      }
    }

    setSavedSuccess(true);
    toast.success('Đã lưu cấu hình hệ thống thành công!');
    setTimeout(() => setSavedSuccess(false), 2500);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      {/* ── HEADER BENTO ── */}
      <AceternityPageBanner
        icon={<Palette className="w-6 h-6" />}
        title="Cài đặt"
        description="Tùy chỉnh giao diện, màu nhấn và thông số bảo mật phòng thi."
        actions={
          savedSuccess && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="flex items-center gap-2 px-4 py-2 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold shadow-md"
            >
              <Check className="w-4 h-4" />
              <span>Đã lưu cấu hình thành công!</span>
            </motion.div>
          )
        }
      />

      <div className="flex flex-col lg:flex-row gap-6">
        {/* ── SIDEBAR TABS ── */}
        <aside className="lg:w-72 flex-shrink-0">
          <div
            role="tablist"
            aria-label="Danh mục cấu hình"
            aria-orientation="vertical"
            className="eg-cyber-card p-3 space-y-1"
          >
            <div className="px-3 py-2 text-[11px] font-mono font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Danh mục cấu hình
            </div>
            {tabs.map((tab, idx) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(e) => {
                    let nextIdx = -1;
                    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
                      nextIdx = (idx + 1) % tabs.length;
                    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
                      nextIdx = (idx - 1 + tabs.length) % tabs.length;
                    } else if (e.key === 'Home') {
                      nextIdx = 0;
                    } else if (e.key === 'End') {
                      nextIdx = tabs.length - 1;
                    }
                    if (nextIdx >= 0) {
                      e.preventDefault();
                      setActiveTab(tabs[nextIdx].id);
                      const tabButtons = e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
                      tabButtons?.[nextIdx]?.focus();
                    }
                  }}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-2xl text-xs font-bold transition-all cursor-pointer ${
                    isActive
                      ? 'eg-nav-active'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate flex-1 text-left">{tab.name}</span>
                </button>
              );
            })}
          </div>

          {/* Quick System Telemetry Card */}
          <div className="mt-4 eg-cyber-card p-4 space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
              <span className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
                Bộ giao diện
              </span>
              <span className="font-mono text-[11px] text-emerald-800 dark:text-emerald-300 bg-emerald-500/10 px-2 py-0.5 rounded-full font-bold">
                Tùy biến tức thì
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Mọi thay đổi về chế độ sáng/tối và bộ màu chủ đạo sẽ được áp dụng tức thì trên toàn bộ các trang và buồng giám thị 3D.
            </p>
          </div>
        </aside>

        {/* ── CONTENT AREA ── */}
        <div className="flex-1 min-w-0">
          {activeTab === 'appearance' && (
            <motion.div
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="space-y-6"
            >
              {/* 1. CHỌN CHẾ ĐỘ SÁNG / TỐI / TỰ ĐỘNG */}
              <div className="eg-cyber-card p-6 space-y-4">
                <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-100 dark:border-white/10 pb-3">
                  <div>
                    <h2 className="text-base font-black text-slate-900 dark:text-white">
                      Chế độ hiển thị
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Chọn giao diện tối để giảm chói mắt trong ca giám sát đêm hoặc giao diện sáng làm việc văn phòng.
                    </p>
                  </div>
                  <span className="text-[11px] font-mono font-bold px-3 py-1 rounded-full eg-glass-pill text-slate-700 dark:text-slate-200">
                    Hiện tại: {theme === 'dark' ? 'Chế độ Tối' : theme === 'light' ? 'Chế độ Sáng' : 'Tự động'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {/* Tối */}
                  <button
                    type="button"
                    aria-pressed={theme === 'dark'}
                    onClick={() => setTheme('dark')}
                    className={`p-4 rounded-2xl border-2 transition-all cursor-pointer flex flex-col justify-between h-32 text-left ${
                      theme === 'dark'
                        ? 'border-[var(--color-electric)] bg-slate-900/95 text-white shadow-xl shadow-[var(--color-electric)]/20'
                        : 'border-slate-200 dark:border-white/10 bg-slate-900/75 text-slate-200 hover:border-slate-400 dark:hover:border-white/25'
                    }`}
                  >
                    <span className="w-full flex items-center justify-between">
                      <span className="p-2 rounded-xl bg-slate-800 text-amber-400">
                        <Moon className="w-5 h-5" />
                      </span>
                      {theme === 'dark' && (
                        <span className="w-5 h-5 rounded-full bg-[var(--color-electric)] text-white flex items-center justify-center shadow-md">
                          <Check className="w-3 h-3 stroke-[3]" />
                        </span>
                      )}
                    </span>
                    <span className="block">
                      <span className="block font-extrabold text-sm text-white">Chế độ Tối</span>
                      <span className="block text-[11px] text-slate-300">Nền tối dịu mắt, tương phản cao</span>
                    </span>
                  </button>

                  {/* Sáng */}
                  <button
                    type="button"
                    aria-pressed={theme === 'light'}
                    onClick={() => setTheme('light')}
                    className={`p-4 rounded-2xl border-2 transition-all cursor-pointer flex flex-col justify-between h-32 text-left ${
                      theme === 'light'
                        ? 'border-[var(--color-electric)] bg-white text-slate-900 shadow-xl shadow-[var(--color-electric)]/20'
                        : 'border-slate-200 dark:border-white/10 bg-white/80 dark:bg-slate-800/40 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-white/20'
                    }`}
                  >
                    <span className="w-full flex items-center justify-between">
                      <span className="p-2 rounded-xl bg-amber-50 text-amber-600 border border-amber-200/50">
                        <Sun className="w-5 h-5" />
                      </span>
                      {theme === 'light' && (
                        <span className="w-5 h-5 rounded-full bg-[var(--color-electric)] text-white flex items-center justify-center shadow-md">
                          <Check className="w-3 h-3 stroke-[3]" />
                        </span>
                      )}
                    </span>
                    <span className="block">
                      <span className={`block font-extrabold text-sm ${theme === 'light' ? 'text-slate-900' : 'text-slate-900 dark:text-white'}`}>Chế độ Sáng</span>
                      <span className={`block text-[11px] ${theme === 'light' ? 'text-slate-600' : 'text-slate-600 dark:text-slate-400'}`}>Tương phản cao, chữ sắc nét</span>
                    </span>
                  </button>

                  {/* Theo hệ thống */}
                  <button
                    type="button"
                    aria-pressed={theme === 'system'}
                    onClick={() => setTheme('system')}
                    className={`p-4 rounded-2xl border-2 transition-all cursor-pointer flex flex-col justify-between h-32 text-left ${
                      theme === 'system'
                        ? 'border-[var(--color-electric)] bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white shadow-xl shadow-[var(--color-electric)]/20'
                        : 'border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-slate-800/30 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-white/20'
                    }`}
                  >
                    <span className="w-full flex items-center justify-between">
                      <span className="p-2 rounded-xl bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400">
                        <Monitor className="w-5 h-5" />
                      </span>
                      {theme === 'system' && (
                        <span className="w-5 h-5 rounded-full bg-[var(--color-electric)] text-white flex items-center justify-center shadow-md">
                          <Check className="w-3 h-3 stroke-[3]" />
                        </span>
                      )}
                    </span>
                    <span className="block">
                      <span className="block font-extrabold text-sm text-slate-900 dark:text-white">Tự động theo hệ thống</span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">Đồng bộ theo hệ điều hành</span>
                    </span>
                  </button>
                </div>
              </div>

              {/* 2. CHỌN MÀU CHỦ ĐẠO TOÀN HỆ THỐNG (5 DYNAMIC ACCENT PALETTES) */}
              <div className="eg-cyber-card p-6 space-y-4">
                <div className="border-b border-slate-100 dark:border-white/10 pb-3">
                  <div className="flex items-center gap-2">
                    <Palette className="w-4 h-4 text-[var(--color-electric)]" />
                    <h2 className="text-base font-black text-slate-900 dark:text-white">
                      Màu nhấn giao diện
                    </h2>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Thanh điều hướng, nút bấm và thẻ nội dung sẽ đổi theo màu bạn chọn.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {ACCENT_THEMES.map((item) => {
                    const isSelected = accentTheme === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setAccentTheme(item.id)}
                        className={`p-4 rounded-2xl border-2 transition-all cursor-pointer relative overflow-hidden group text-left ${
                          isSelected
                            ? 'border-[var(--color-electric)] bg-white/90 dark:bg-slate-900/80 shadow-xl'
                            : 'border-slate-200 dark:border-white/10 bg-slate-50/60 dark:bg-slate-900/30 hover:border-slate-300 dark:hover:border-white/20'
                        }`}
                        style={{
                          boxShadow: isSelected ? `0 10px 30px -5px ${item.primary}33` : undefined
                        }}
                      >
                        {isSelected && (
                          <span
                            className="absolute top-0 right-0 w-12 h-12 rounded-bl-full flex items-start justify-end p-2 text-white shadow-sm"
                            style={{ backgroundColor: item.primary }}
                          >
                            <Check className="w-3.5 h-3.5 stroke-[3]" />
                          </span>
                        )}

                        <span className="flex items-center gap-3 mb-3">
                          <span
                            className="w-6 h-6 rounded-full shadow-md flex items-center justify-center shrink-0 border border-white/40"
                            style={{ backgroundColor: item.primary }}
                          />
                          <span className="font-black text-sm text-slate-900 dark:text-white tracking-tight">
                            {item.name}
                          </span>
                        </span>

                        {/* Tri-color Swatch Bar */}
                        <span className="h-3 rounded-full flex overflow-hidden shadow-inner border border-black/5 dark:border-white/10">
                          <span className="h-full flex-1" style={{ backgroundColor: item.royal }} />
                          <span className="h-full flex-1" style={{ backgroundColor: item.primary }} />
                          <span className="h-full flex-1" style={{ backgroundColor: item.azure }} />
                        </span>

                        {/* Live mini sample pill */}
                        <span className="mt-3 flex items-center justify-between text-[11px]">
                          <span className="text-slate-500 dark:text-slate-400 font-mono">{item.primary}</span>
                          <span
                            className="px-2.5 py-0.5 rounded-full font-bold text-[11px] uppercase shadow-sm"
                            style={{
                              backgroundColor: item.id === 'ochre' ? item.royal : item.primary,
                              color: '#ffffff',
                              border: `1px solid ${item.royal}`
                            }}
                          >
                            Mẫu hiển thị
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. BẢNG XEM TRƯỚC THỊ GIÁC THỜI GIAN THỰC (LIVE PREVIEW SHOWCASE) */}
              <div className="eg-cyber-card p-6 space-y-4 relative overflow-hidden">
                <div className="relative z-10 border-b border-slate-100 dark:border-white/10 pb-3">
                  <h2 className="text-base font-black text-slate-900 dark:text-white">
                    Xem trước giao diện
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Kiểm tra màu nhấn và chế độ sáng/tối vừa chọn.
                  </p>
                </div>

                <div className="relative z-10 grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Sample Bento Card */}
                  <div className="p-5 rounded-2xl eg-hero-card space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="eg-glass-pill px-3 py-1 text-xs font-bold">
                        Nhãn Trạng Thái Hệ Thống
                      </span>
                      <span className="text-xs font-mono font-bold text-slate-500 dark:text-slate-400">Xem thử</span>
                    </div>
                    <h3 className="text-lg font-black text-slate-900 dark:text-white">
                      Tiêu đề <span className="eg-text-gradient">Điểm Nhấn Thương Hiệu</span>
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      Màu chữ nhấn thay đổi đồng bộ theo bảng màu đã chọn.
                    </p>
                    <div className="flex items-center gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => toast('Đang xem trước tương tác nút bấm', { duration: 1500 })}
                        className="eg-btn-gradient px-4 py-2 text-xs font-bold rounded-xl shadow-md cursor-pointer"
                      >
                        Nút chính
                      </button>
                      <button
                        type="button"
                        onClick={() => toast('Đang xem trước tương tác nút bấm', { duration: 1500 })}
                        className="eg-btn-proctor px-4 py-2 text-xs font-bold rounded-xl shadow-md cursor-pointer"
                      >
                        Nút Giám Thị Online
                      </button>
                    </div>
                  </div>

                  {/* Sample Navigation Item & Telemetry */}
                  <div className="p-5 rounded-2xl eg-cyber-card space-y-3 flex flex-col justify-between">
                    <div>
                      <span className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-2">
                        Mục Menu Sidebar Đang Được Chọn:
                      </span>
                      <div className="eg-nav-active px-4 py-3 rounded-2xl flex items-center justify-between text-xs font-bold">
                        <span className="flex items-center gap-2">
                          <Palette className="w-4 h-4" />
                          Giao diện & Màu sắc
                        </span>
                        <span className="text-[11px] font-mono uppercase bg-white/20 px-2 py-0.5 rounded-full">Active</span>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-200 dark:border-white/10 flex items-center justify-between">
                      <StatefulButton
                        type="button"
                        onClick={async () => {
                          handleSaveSettings();
                        }}
                        className="px-6 py-2.5 text-xs font-extrabold shadow-lg"
                      >
                        <Save className="w-4 h-4" />
                        <span>Lưu Cấu Hình Giao Diện</span>
                      </StatefulButton>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">Tự động lưu vào bộ nhớ</span>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          )}

          {activeTab === 'ai_proctor' && (
            <motion.div
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="space-y-6"
            >
              <div className="eg-cyber-card p-6 space-y-6">
                <div className="flex items-center justify-between gap-3 flex-wrap border-b border-slate-100 dark:border-white/10 pb-4">
                  <div>
                    <h2 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                      <Sliders className="w-4 h-4 text-[var(--color-azure)]" />
                      Tham số AI Khuôn mặt, Ánh nhìn &amp; Quy chế Giám sát (Admin)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Hiệu chỉnh độ nhạy góc đầu, che mặt/vật lạ, liếc con ngươi, liveness và bảng điểm trừ áp dụng trực tiếp vào MongoDB &amp; Python AI.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleResetAiConfig}
                      disabled={savingAiConfig || !isAdmin}
                      className="eg-glass-pill px-3.5 py-2 rounded-full text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Mặc định</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveAiConfig}
                      disabled={savingAiConfig || !isAdmin}
                      className="eg-btn-gradient px-4 py-2 rounded-full text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{savingAiConfig ? 'Đang lưu...' : 'Lưu thông số AI'}</span>
                    </button>
                  </div>
                </div>

                {!isAdmin && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 font-medium">
                    Bạn đang xem ở chế độ chỉ đọc. Chỉ tài khoản Quản trị viên (Admin) mới được phép cập nhật thông số toàn hệ thống.
                  </div>
                )}

                {loadingAiConfig ? (
                  <div className="py-10 text-center text-xs text-slate-500">Đang tải cấu hình thông số AI từ máy chủ...</div>
                ) : (
                  <div className="space-y-6">
                    {/* Bộ Chế độ Mẫu (Quick Presets) */}
                    <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 space-y-3">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <span className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-2">
                          <Sparkles className="w-4 h-4 text-[var(--color-electric)]" />
                          <span>Chọn nhanh Cấu hình Mẫu (Sau đó có thể tinh chỉnh tự do bên dưới)</span>
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        {ADMIN_PROCTOR_PRESETS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            disabled={!isAdmin}
                            onClick={() => {
                              setAiConfig((prev) => ({
                                ...prev,
                                ...preset.overrides,
                                penalties: prev.penalties,
                              }));
                              toast.success(`Đã nạp mẫu "${preset.name}". Nhớ bấm Lưu để áp dụng!`);
                            }}
                            className="p-3.5 rounded-xl bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-white/10 hover:border-[var(--color-electric)] text-left transition cursor-pointer disabled:opacity-50"
                          >
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="text-xs font-extrabold text-slate-900 dark:text-white">{preset.name}</span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--color-electric)]/10 text-[var(--color-azure)] shrink-0">
                                {preset.badge}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">{preset.desc}</p>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Nhóm 0: Thời gian vào thi, đi muộn & Tốc độ khung hình Camera (FPS) */}
                    <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 space-y-4">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-2">
                          <Clock className="w-4 h-4 text-[var(--color-electric)]" />
                          <span>0. Thời gian Vào thi, Khóa đi muộn &amp; Lượng FPS Camera</span>
                        </h3>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          Đồng bộ tức thì tới Buồng thi &amp; Camera giám sát
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        <div className="p-3 rounded-xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 space-y-2">
                          <label htmlFor="ai-enable-early" className="flex items-center justify-between gap-2 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer">
                            <span>Giới hạn giờ vào phòng sớm</span>
                            <input
                              id="ai-enable-early"
                              type="checkbox"
                              disabled={!isAdmin}
                              checked={Boolean(aiConfig.enableEarlyEntryLimit)}
                              onChange={(e) => setAiConfig((p) => ({ ...p, enableEarlyEntryLimit: e.target.checked }))}
                              className="w-4 h-4 accent-[var(--color-electric)] cursor-pointer shrink-0"
                            />
                          </label>
                          <label htmlFor="ai-early-min" className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block">
                            Mở phòng trước giờ thi (phút, 0 = tự do)
                          </label>
                          <input
                            id="ai-early-min"
                            type="number"
                            min={0}
                            max={240}
                            disabled={!isAdmin || !aiConfig.enableEarlyEntryLimit}
                            value={aiConfig.earlyCheckInMinutes}
                            onChange={(e) => setAiConfig((p) => ({ ...p, earlyCheckInMinutes: Math.max(0, Number(e.target.value) || 0) }))}
                            className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white disabled:opacity-50"
                          />
                        </div>

                        <div className="p-3 rounded-xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 space-y-2">
                          <label htmlFor="ai-enable-late" className="flex items-center justify-between gap-2 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer">
                            <span>Khóa thí sinh vào muộn</span>
                            <input
                              id="ai-enable-late"
                              type="checkbox"
                              disabled={!isAdmin}
                              checked={Boolean(aiConfig.enableLateLock15m)}
                              onChange={(e) => setAiConfig((p) => ({ ...p, enableLateLock15m: e.target.checked }))}
                              className="w-4 h-4 accent-[var(--color-electric)] cursor-pointer shrink-0"
                            />
                          </label>
                          <label htmlFor="ai-late-min-main" className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block">
                            Thời gian vào muộn tối đa (phút)
                          </label>
                          <input
                            id="ai-late-min-main"
                            type="number"
                            min={1}
                            max={120}
                            disabled={!isAdmin || !aiConfig.enableLateLock15m}
                            value={aiConfig.lateLockMinutes}
                            onChange={(e) => setAiConfig((p) => ({ ...p, lateLockMinutes: Math.max(1, Number(e.target.value) || 15) }))}
                            className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white disabled:opacity-50"
                          />
                        </div>

                        <div className="p-3 rounded-xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 space-y-2">
                          <label htmlFor="ai-wc-fps" className="text-xs font-bold text-slate-700 dark:text-slate-200 flex justify-between">
                            <span>FPS Webcam thí sinh</span>
                            <span className="font-mono text-[var(--color-azure)]">{aiConfig.webcamCaptureFps} FPS</span>
                          </label>
                          <input
                            id="ai-wc-fps"
                            type="range"
                            min={5}
                            max={30}
                            step={1}
                            disabled={!isAdmin}
                            value={aiConfig.webcamCaptureFps}
                            onChange={(e) => setAiConfig((p) => ({ ...p, webcamCaptureFps: Number(e.target.value) }))}
                            className="w-full accent-[var(--color-electric)] cursor-pointer"
                          />
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Thu hình làm bài &amp; KYC (5–30 FPS)
                          </p>
                        </div>

                        <div className="p-3 rounded-xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 space-y-2">
                          <label htmlFor="ai-live-fps" className="text-xs font-bold text-slate-700 dark:text-slate-200 flex justify-between">
                            <span>FPS Truyền Giám thị</span>
                            <span className="font-mono text-[var(--color-azure)]">{aiConfig.proctorLiveFeedFps} FPS</span>
                          </label>
                          <input
                            id="ai-live-fps"
                            type="range"
                            min={1}
                            max={30}
                            step={1}
                            disabled={!isAdmin}
                            value={aiConfig.proctorLiveFeedFps}
                            onChange={(e) => setAiConfig((p) => ({ ...p, proctorLiveFeedFps: Number(e.target.value) }))}
                            className="w-full accent-[var(--color-electric)] cursor-pointer"
                          />
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Khi Giám thị xem trực tiếp webcam (1–30 FPS, khuyến nghị 15–20 FPS)
                          </p>
                        </div>

                        <div className="p-3 rounded-xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 space-y-2 sm:col-span-2">
                          <label htmlFor="ai-cctv-fps" className="text-xs font-bold text-slate-700 dark:text-slate-200 flex justify-between">
                            <span>FPS Phân tích AI Camera CCTV Phòng thi</span>
                            <span className="font-mono text-[var(--color-azure)]">{Number(aiConfig.cctvAiTargetFps).toFixed(1)} FPS</span>
                          </label>
                          <input
                            id="ai-cctv-fps"
                            type="range"
                            min={0.5}
                            max={10}
                            step={0.5}
                            disabled={!isAdmin}
                            value={aiConfig.cctvAiTargetFps}
                            onChange={(e) => setAiConfig((p) => ({ ...p, cctvAiTargetFps: Number(e.target.value) }))}
                            className="w-full accent-[var(--color-electric)] cursor-pointer"
                          />
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Tốc độ lấy mẫu suy luận YOLO11 trên mỗi luồng RTSP/USB (khuyến nghị 2.5–3.0 FPS cho CPU)
                          </p>
                        </div>

                        <div className="p-3 rounded-xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 space-y-2 sm:col-span-2">
                          <label htmlFor="ai-cctv-preview-fps" className="text-xs font-bold text-slate-700 dark:text-slate-200 flex justify-between">
                            <span>FPS Hiển thị Luồng MJPEG CCTV</span>
                            <span className="font-mono text-[var(--color-azure)]">{aiConfig.cctvPreviewFps} FPS</span>
                          </label>
                          <input
                            id="ai-cctv-preview-fps"
                            type="range"
                            min={5}
                            max={25}
                            step={1}
                            disabled={!isAdmin}
                            value={aiConfig.cctvPreviewFps}
                            onChange={(e) => setAiConfig((p) => ({ ...p, cctvPreviewFps: Number(e.target.value) }))}
                            className="w-full accent-[var(--color-electric)] cursor-pointer"
                          />
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Độ mượt video xem trực tiếp trên tường Camera Giám thị (5–25 FPS)
                          </p>
                        </div>

                        <div className="p-3 rounded-xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 space-y-2 sm:col-span-2">
                          <label htmlFor="ai-face-track-ms" className="text-xs font-bold text-slate-700 dark:text-slate-200 flex justify-between">
                            <span>Nhịp bám khung mặt cổng Check-in đầu giờ</span>
                            <span className="font-mono text-[var(--color-azure)]">{aiConfig.faceTrackingIntervalMs} ms</span>
                          </label>
                          <input
                            id="ai-face-track-ms"
                            type="range"
                            min={200}
                            max={1500}
                            step={50}
                            disabled={!isAdmin}
                            value={aiConfig.faceTrackingIntervalMs}
                            onChange={(e) => setAiConfig((p) => ({ ...p, faceTrackingIntervalMs: Number(e.target.value) }))}
                            className="w-full accent-[var(--color-electric)] cursor-pointer"
                          />
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Chu kỳ gửi khung hình nhận diện tư thế tại cổng Check-in (200–1500 ms; tăng lên 600–1000 ms khi đông thí sinh vào thi cùng lúc để giảm tải CPU Face AI)
                          </p>
                        </div>

                        <div className="p-3 rounded-xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 space-y-2">
                          <label htmlFor="ai-screen-snap-sec" className="text-xs font-bold text-slate-700 dark:text-slate-200 flex justify-between">
                            <span>Chu kỳ chụp màn hình mặc định (Lớp 4)</span>
                            <span className="font-mono text-[var(--color-azure)]">{aiConfig.screenSnapshotIntervalSec} giây</span>
                          </label>
                          <input
                            id="ai-screen-snap-sec"
                            type="range"
                            min={10}
                            max={60}
                            step={5}
                            disabled={!isAdmin}
                            value={aiConfig.screenSnapshotIntervalSec}
                            onChange={(e) => setAiConfig((p) => ({ ...p, screenSnapshotIntervalSec: Number(e.target.value) }))}
                            className="w-full accent-[var(--color-electric)] cursor-pointer"
                          />
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Áp dụng mặc định cho ca thi mới bật Chia sẻ toàn màn hình (10–60 giây/ảnh)
                          </p>
                        </div>

                        <div className="p-3 rounded-xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 space-y-2">
                          <label htmlFor="ai-agent-interval-sec" className="text-xs font-bold text-slate-700 dark:text-slate-200 flex justify-between">
                            <span>Chu kỳ báo cáo ExamGuard Agent (Lớp 3)</span>
                            <span className="font-mono text-[var(--color-azure)]">{aiConfig.agentReportIntervalSec} giây</span>
                          </label>
                          <input
                            id="ai-agent-interval-sec"
                            type="range"
                            min={5}
                            max={60}
                            step={5}
                            disabled={!isAdmin}
                            value={aiConfig.agentReportIntervalSec}
                            onChange={(e) => setAiConfig((p) => ({ ...p, agentReportIntervalSec: Number(e.target.value) }))}
                            className="w-full accent-[var(--color-electric)] cursor-pointer"
                          />
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Tự động đồng bộ nóng xuống ExamGuard Agent đang chạy trên máy thí sinh (5–60 giây)
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Nhóm 1: Nhận diện 1:1 & Liveness */}
                    <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 space-y-4">
                      <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-2">
                        <ScanFace className="w-4 h-4 text-[var(--color-electric)]" />
                        <span>1. Định danh Khuôn mặt &amp; Chống giả mạo (Liveness)</span>
                      </h3>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="space-y-1.5">
                          <label htmlFor="ai-checkin-sim" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex justify-between">
                            <span>Ngưỡng khớp Check-in</span>
                            <span className="font-mono text-[var(--color-azure)]">{aiConfig.checkInSimilarityThreshold.toFixed(2)}</span>
                          </label>
                          <input
                            id="ai-checkin-sim"
                            type="range"
                            min={0.45}
                            max={0.85}
                            step={0.01}
                            disabled={!isAdmin}
                            value={aiConfig.checkInSimilarityThreshold}
                            onChange={(e) => setAiConfig((p) => ({ ...p, checkInSimilarityThreshold: Number(e.target.value) }))}
                            className="w-full accent-[var(--color-electric)] cursor-pointer"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label htmlFor="ai-cont-sim" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex justify-between">
                            <span>Ngưỡng khớp trong giờ thi</span>
                            <span className="font-mono text-[var(--color-azure)]">{aiConfig.continuousVerifyThreshold.toFixed(2)}</span>
                          </label>
                          <input
                            id="ai-cont-sim"
                            type="range"
                            min={0.45}
                            max={0.85}
                            step={0.01}
                            disabled={!isAdmin}
                            value={aiConfig.continuousVerifyThreshold}
                            onChange={(e) => setAiConfig((p) => ({ ...p, continuousVerifyThreshold: Number(e.target.value) }))}
                            className="w-full accent-[var(--color-electric)] cursor-pointer"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label htmlFor="ai-imp-sim" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex justify-between">
                            <span>Ngưỡng báo Thi hộ</span>
                            <span className="font-mono text-rose-500">{aiConfig.impersonationAlertThreshold.toFixed(2)}</span>
                          </label>
                          <input
                            id="ai-imp-sim"
                            type="range"
                            min={0.3}
                            max={0.75}
                            step={0.01}
                            disabled={!isAdmin}
                            value={aiConfig.impersonationAlertThreshold}
                            onChange={(e) => setAiConfig((p) => ({ ...p, impersonationAlertThreshold: Number(e.target.value) }))}
                            className="w-full accent-rose-500 cursor-pointer"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label htmlFor="ai-liveness-mode" className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                            Chế độ Liveness
                          </label>
                          <select
                            id="ai-liveness-mode"
                            disabled={!isAdmin}
                            value={aiConfig.livenessMode}
                            onChange={(e) => setAiConfig((p) => ({ ...p, livenessMode: e.target.value as any }))}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-semibold text-slate-900 dark:text-white"
                          >
                            <option value="OPENCV_MULTICUE">OpenCV Multi-Cue (Khuyến nghị)</option>
                            <option value="ONNX_MINIFASNET">ONNX MiniFASNetV2 (Nếu có model)</option>
                            <option value="OFF">Tắt kiểm tra Liveness</option>
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <label htmlFor="ai-liveness-thresh" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex justify-between">
                            <span>Ngưỡng điểm người thật</span>
                            <span className="font-mono text-[var(--color-azure)]">{aiConfig.livenessThreshold.toFixed(2)}</span>
                          </label>
                          <input
                            id="ai-liveness-thresh"
                            type="range"
                            min={0.25}
                            max={0.85}
                            step={0.01}
                            disabled={!isAdmin}
                            value={aiConfig.livenessThreshold}
                            onChange={(e) => setAiConfig((p) => ({ ...p, livenessThreshold: Number(e.target.value) }))}
                            className="w-full accent-[var(--color-electric)] cursor-pointer"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label htmlFor="ai-max-checkin" className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                            Số lần sai Check-in tối đa
                          </label>
                          <input
                            id="ai-max-checkin"
                            type="number"
                            min={1}
                            max={10}
                            disabled={!isAdmin}
                            value={aiConfig.maxCheckInAttempts}
                            onChange={(e) => setAiConfig((p) => ({ ...p, maxCheckInAttempts: Number(e.target.value) || 3 }))}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Nhóm 1B: Tiêu chuẩn Đăng ký Khuôn mặt (eKYC) & Chất lượng Ánh sáng */}
                    <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 space-y-4">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-2">
                          <ShieldCheck className="w-4 h-4 text-[var(--color-electric)]" />
                          <span>1B. Tiêu chuẩn Đăng ký Khuôn mặt (eKYC) &amp; Chất lượng Ánh sáng</span>
                        </h3>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">Preset ánh sáng:</span>
                          <button
                            type="button"
                            disabled={!isAdmin}
                            onClick={() =>
                              setAiConfig((p) => ({
                                ...p,
                                kycMinRequiredAngles: 5,
                                kycStrictQualityCheck: true,
                                kycRejectOcclusion: true,
                                minFaceSizePx: 50,
                                minBlurScore: 2.5,
                                minBrightness: 28,
                                maxBrightness: 240,
                                maxLightingAsymmetry: 75,
                              }))
                            }
                            className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 hover:border-blue-500 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                          >
                            Phòng Lab chuẩn
                          </button>
                          <button
                            type="button"
                            disabled={!isAdmin}
                            onClick={() =>
                              setAiConfig((p) => ({
                                ...p,
                                kycMinRequiredAngles: 3,
                                kycStrictQualityCheck: false,
                                kycRejectOcclusion: true,
                                minFaceSizePx: 42,
                                minBlurScore: 1.5,
                                minBrightness: 18,
                                maxBrightness: 245,
                                maxLightingAsymmetry: 95,
                              }))
                            }
                            className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 hover:border-amber-500 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                          >
                            Phòng tối / Laptop
                          </button>
                          <button
                            type="button"
                            disabled={!isAdmin}
                            onClick={() =>
                              setAiConfig((p) => ({
                                ...p,
                                kycMinRequiredAngles: 5,
                                kycStrictQualityCheck: true,
                                kycRejectOcclusion: true,
                                kycCheckCrossAngleConsistency: true,
                                kycPreventDuplicateFace: true,
                                minFaceSizePx: 65,
                                minBlurScore: 4.0,
                                minBrightness: 40,
                                maxBrightness: 225,
                                maxLightingAsymmetry: 55,
                              }))
                            }
                            className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 hover:border-emerald-500 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                          >
                            Nghiêm ngặt
                          </button>
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Mẹo chọn nhanh: <b>Phòng tối / Laptop</b> giảm báo lỗi thiếu sáng cho webcam độ phân giải thấp; <b>Nghiêm ngặt</b> yêu cầu đủ 5 góc nét rõ và ánh sáng đều 2 bên mặt.
                      </p>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        {[
                          { key: 'kycRequireStraightAngle', label: 'Bắt buộc có góc Chính diện (Straight)' },
                          { key: 'kycStrictQualityCheck', label: 'Hậu kiểm nghiêm ngặt Ánh sáng & Độ nét' },
                          { key: 'kycRejectOcclusion', label: 'Chặn che mặt (khẩu trang, kính râm, tay)' },
                          { key: 'kycCheckCrossAngleConsistency', label: 'Kiểm tra đồng nhất 1 người giữa các góc' },
                          { key: 'kycPreventDuplicateFace', label: 'Chống đăng ký trùng với sinh viên khác' },
                        ].map((tog) => (
                          <label
                            key={tog.key}
                            htmlFor={`ai-kyc-${tog.key}`}
                            className="p-3 rounded-xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">{tog.label}</span>
                            <input
                              id={`ai-kyc-${tog.key}`}
                              type="checkbox"
                              disabled={!isAdmin}
                              checked={Boolean((aiConfig as any)[tog.key])}
                              onChange={(e) => setAiConfig((p) => ({ ...p, [tog.key]: e.target.checked }))}
                              className="w-4 h-4 accent-[var(--color-electric)] cursor-pointer shrink-0"
                            />
                          </label>
                        ))}
                        <div className="p-3 rounded-xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 flex items-center justify-between gap-2">
                          <label htmlFor="ai-kyc-min-angles" className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            Số góc tối thiểu bắt buộc (1–5)
                          </label>
                          <input
                            id="ai-kyc-min-angles"
                            type="number"
                            min={1}
                            max={5}
                            disabled={!isAdmin}
                            value={aiConfig.kycMinRequiredAngles}
                            onChange={(e) => setAiConfig((p) => ({ ...p, kycMinRequiredAngles: Math.max(1, Math.min(5, Number(e.target.value) || 5)) }))}
                            className="w-16 px-2 py-1 text-right bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-lg text-xs font-mono font-bold text-slate-900 dark:text-white"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-slate-200/70 dark:border-white/10">
                        <div className="space-y-1">
                          <label htmlFor="ai-min-face-px-main" className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                            Kích thước mặt tối thiểu (px)
                          </label>
                          <input
                            id="ai-min-face-px-main"
                            type="number"
                            min={30}
                            max={160}
                            disabled={!isAdmin}
                            value={aiConfig.minFaceSizePx}
                            onChange={(e) => setAiConfig((p) => ({ ...p, minFaceSizePx: Number(e.target.value) || 50 }))}
                            className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="ai-min-blur-main" className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                            Độ nét tối thiểu (Blur Score)
                          </label>
                          <input
                            id="ai-min-blur-main"
                            type="number"
                            min={0.5}
                            max={35}
                            step={0.5}
                            disabled={!isAdmin}
                            value={aiConfig.minBlurScore}
                            onChange={(e) => setAiConfig((p) => ({ ...p, minBlurScore: Number(e.target.value) || 2.5 }))}
                            className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="ai-min-bright-main" className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                            Độ sáng hợp lệ (Tối thiểu – Tối đa)
                          </label>
                          <div className="flex items-center gap-2">
                            <input
                              id="ai-min-bright-main"
                              type="number"
                              min={5}
                              max={120}
                              disabled={!isAdmin}
                              value={aiConfig.minBrightness}
                              onChange={(e) => setAiConfig((p) => ({ ...p, minBrightness: Number(e.target.value) || 28 }))}
                              className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                            />
                            <span className="text-xs text-slate-400">–</span>
                            <input
                              id="ai-max-bright-main"
                              aria-label="Độ sáng tối đa"
                              type="number"
                              min={160}
                              max={254}
                              disabled={!isAdmin}
                              value={aiConfig.maxBrightness}
                              onChange={(e) => setAiConfig((p) => ({ ...p, maxBrightness: Number(e.target.value) || 240 }))}
                              className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                            />
                          </div>
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="ai-light-asym" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex justify-between">
                            <span>Chênh lệch sáng 2 bên mặt</span>
                            <span className="font-mono text-[var(--color-azure)]">≤ {aiConfig.maxLightingAsymmetry}</span>
                          </label>
                          <input
                            id="ai-light-asym"
                            type="range"
                            min={25}
                            max={140}
                            step={5}
                            disabled={!isAdmin}
                            value={aiConfig.maxLightingAsymmetry}
                            onChange={(e) => setAiConfig((p) => ({ ...p, maxLightingAsymmetry: Number(e.target.value) }))}
                            className="w-full accent-[var(--color-electric)] cursor-pointer"
                          />
                        </div>
                        <div className="space-y-1 sm:col-span-2">
                          <label htmlFor="ai-kyc-dup-thresh" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex justify-between">
                            <span>Ngưỡng chặn trùng khuôn mặt với người khác</span>
                            <span className="font-mono text-rose-500">{aiConfig.kycDuplicateThreshold.toFixed(2)}</span>
                          </label>
                          <input
                            id="ai-kyc-dup-thresh"
                            type="range"
                            min={0.55}
                            max={0.92}
                            step={0.01}
                            disabled={!isAdmin || !aiConfig.kycPreventDuplicateFace}
                            value={aiConfig.kycDuplicateThreshold}
                            onChange={(e) => setAiConfig((p) => ({ ...p, kycDuplicateThreshold: Number(e.target.value) }))}
                            className="w-full accent-rose-500 cursor-pointer disabled:opacity-50"
                          />
                        </div>
                        <div className="space-y-1 sm:col-span-2">
                          <label htmlFor="ai-kyc-cross-sim" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex justify-between">
                            <span>Ngưỡng đồng nhất danh tính giữa các góc</span>
                            <span className="font-mono text-[var(--color-azure)]">{aiConfig.kycCrossAngleMinSim.toFixed(2)}</span>
                          </label>
                          <input
                            id="ai-kyc-cross-sim"
                            type="range"
                            min={0.30}
                            max={0.80}
                            step={0.01}
                            disabled={!isAdmin || !aiConfig.kycCheckCrossAngleConsistency}
                            value={aiConfig.kycCrossAngleMinSim}
                            onChange={(e) => setAiConfig((p) => ({ ...p, kycCrossAngleMinSim: Number(e.target.value) }))}
                            className="w-full accent-[var(--color-electric)] cursor-pointer disabled:opacity-50"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Nhóm 2: Góc quay đầu 3D, Che mặt & Ánh nhìn Con ngươi */}
                    <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 space-y-4">
                      <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-2">
                        <Eye className="w-4 h-4 text-[var(--color-electric)]" />
                        <span>2. Tư thế đầu 3D, Che mặt / Vật lạ &amp; Ánh nhìn Con ngươi</span>
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        <div className="space-y-1">
                          <label htmlFor="ai-yaw-safe" className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                            Góc quay ngang an toàn (Yaw°)
                          </label>
                          <input
                            id="ai-yaw-safe"
                            type="number"
                            min={8}
                            max={40}
                            disabled={!isAdmin}
                            value={aiConfig.yawSafeDeg}
                            onChange={(e) => setAiConfig((p) => ({ ...p, yawSafeDeg: Number(e.target.value) || 18 }))}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="ai-yaw-susp" className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                            Góc liếc bài nghiêm trọng (Yaw°)
                          </label>
                          <input
                            id="ai-yaw-susp"
                            type="number"
                            min={15}
                            max={60}
                            disabled={!isAdmin}
                            value={aiConfig.yawSuspiciousDeg}
                            onChange={(e) => setAiConfig((p) => ({ ...p, yawSuspiciousDeg: Number(e.target.value) || 30 }))}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="ai-pitch-down" className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                            Cúi nhìn bàn phím (Pitch°)
                          </label>
                          <input
                            id="ai-pitch-down"
                            type="number"
                            min={-35}
                            max={-6}
                            disabled={!isAdmin}
                            value={aiConfig.pitchLookDownDeg}
                            onChange={(e) => setAiConfig((p) => ({ ...p, pitchLookDownDeg: Number(e.target.value) || -15 }))}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="ai-pitch-phone" className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                            Cúi gằm nghi dùng ĐT (Pitch°)
                          </label>
                          <input
                            id="ai-pitch-phone"
                            type="number"
                            min={-50}
                            max={-12}
                            disabled={!isAdmin}
                            value={aiConfig.pitchPhoneDownDeg}
                            onChange={(e) => setAiConfig((p) => ({ ...p, pitchPhoneDownDeg: Number(e.target.value) || -25 }))}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="ai-occ-asym" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex justify-between">
                            <span>Độ nhạy che mặt lệch bên</span>
                            <span className="font-mono text-[var(--color-azure)]">{aiConfig.occlusionAsymmetryThreshold.toFixed(2)}</span>
                          </label>
                          <input
                            id="ai-occ-asym"
                            type="range"
                            min={0.15}
                            max={0.7}
                            step={0.01}
                            disabled={!isAdmin}
                            value={aiConfig.occlusionAsymmetryThreshold}
                            onChange={(e) => setAiConfig((p) => ({ ...p, occlusionAsymmetryThreshold: Number(e.target.value) }))}
                            className="w-full accent-[var(--color-electric)] cursor-pointer"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="ai-gaze-h" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex justify-between">
                            <span>Ngưỡng liếc mắt ngang</span>
                            <span className="font-mono text-[var(--color-azure)]">{aiConfig.gazeHorizontalThreshold.toFixed(2)}</span>
                          </label>
                          <input
                            id="ai-gaze-h"
                            type="range"
                            min={0.15}
                            max={0.7}
                            step={0.01}
                            disabled={!isAdmin}
                            value={aiConfig.gazeHorizontalThreshold}
                            onChange={(e) => setAiConfig((p) => ({ ...p, gazeHorizontalThreshold: Number(e.target.value) }))}
                            className="w-full accent-[var(--color-electric)] cursor-pointer"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="ai-gaze-v" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex justify-between">
                            <span>Ngưỡng liếc mắt xuống</span>
                            <span className="font-mono text-[var(--color-azure)]">{aiConfig.gazeVerticalDownThreshold.toFixed(2)}</span>
                          </label>
                          <input
                            id="ai-gaze-v"
                            type="range"
                            min={0.15}
                            max={0.75}
                            step={0.01}
                            disabled={!isAdmin}
                            value={aiConfig.gazeVerticalDownThreshold}
                            onChange={(e) => setAiConfig((p) => ({ ...p, gazeVerticalDownThreshold: Number(e.target.value) }))}
                            className="w-full accent-[var(--color-electric)] cursor-pointer"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="ai-scan-interval" className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                            Chu kỳ quét webcam (giây)
                          </label>
                          <input
                            id="ai-scan-interval"
                            type="number"
                            min={5}
                            max={60}
                            disabled={!isAdmin}
                            value={aiConfig.webcamInspectIntervalSec}
                            onChange={(e) => setAiConfig((p) => ({ ...p, webcamInspectIntervalSec: Number(e.target.value) || 20 }))}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2 border-t border-slate-200/70 dark:border-white/10">
                        {[
                          { key: 'consecutiveNoFaceLimit', label: 'Nhịp mất mặt' },
                          { key: 'consecutivePoseLimit', label: 'Nhịp quay đầu' },
                          { key: 'consecutiveGazeLimit', label: 'Nhịp liếc mắt' },
                          { key: 'consecutiveOccludedLimit', label: 'Nhịp che mặt' },
                          { key: 'consecutiveSpoofLimit', label: 'Nhịp giả mạo' },
                        ].map((c) => (
                          <div key={c.key} className="space-y-1">
                            <label htmlFor={`ai-${c.key}`} className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block">
                              {c.label}
                            </label>
                            <input
                              id={`ai-${c.key}`}
                              type="number"
                              min={1}
                              max={10}
                              disabled={!isAdmin}
                              value={(aiConfig as any)[c.key]}
                              onChange={(e) => setAiConfig((p) => ({ ...p, [c.key]: Number(e.target.value) || 2 }))}
                              className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                            />
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Nhóm 3: Công tắc mặc định & Anti-Cheat trình duyệt */}
                    <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 space-y-3">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-2">
                          <ShieldAlert className="w-4 h-4 text-[var(--color-electric)]" />
                          <span>3. Chính sách mặc định cho Ca thi &amp; Anti-Cheat trình duyệt</span>
                        </h3>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">Preset ca thi:</span>
                          <button
                            type="button"
                            disabled={!isAdmin}
                            onClick={() =>
                              setAiConfig((p) => ({
                                ...p,
                                enableHeadPoseTracking: true,
                                enableFaceOcclusionCheck: true,
                                enableEyeGazeTracking: true,
                                enableEarphoneDetection: true,
                                exemptEarphoneForAudioExam: true,
                                kioskFullscreenLock: true,
                                fullscreenGraceSeconds: 5,
                                enableWindowBlurCheck: true,
                                windowBlurGraceSeconds: 3,
                                autoSuspendOnZeroScore: true,
                                defaultCameraMirror: false,
                              }))
                            }
                            className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 hover:border-rose-500 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                          >
                            Thi Cuối kỳ (Nghiêm ngặt)
                          </button>
                          <button
                            type="button"
                            disabled={!isAdmin}
                            onClick={() =>
                              setAiConfig((p) => ({
                                ...p,
                                enableHeadPoseTracking: true,
                                enableFaceOcclusionCheck: true,
                                enableEyeGazeTracking: false,
                                enableEarphoneDetection: true,
                                exemptEarphoneForAudioExam: true,
                                kioskFullscreenLock: true,
                                fullscreenGraceSeconds: 8,
                                enableWindowBlurCheck: true,
                                windowBlurGraceSeconds: 5,
                                autoSuspendOnZeroScore: true,
                                defaultCameraMirror: false,
                              }))
                            }
                            className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 hover:border-blue-500 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                          >
                            Giữa kỳ (Cân bằng)
                          </button>
                          <button
                            type="button"
                            disabled={!isAdmin}
                            onClick={() =>
                              setAiConfig((p) => ({
                                ...p,
                                enableHeadPoseTracking: false,
                                enableFaceOcclusionCheck: false,
                                enableEyeGazeTracking: false,
                                enableEarphoneDetection: false,
                                kioskFullscreenLock: false,
                                fullscreenGraceSeconds: 15,
                                enableWindowBlurCheck: false,
                                autoSuspendOnZeroScore: false,
                                defaultCameraMirror: false,
                              }))
                            }
                            className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 hover:border-emerald-500 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                          >
                            Luyện tập (Linh hoạt)
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        {[
                          { key: 'enableHeadPoseTracking', label: 'Theo dõi tư thế đầu 3D' },
                          { key: 'enableFaceOcclusionCheck', label: 'Phát hiện che mặt / vật lạ' },
                          { key: 'enableEarphoneDetection', label: 'Phát hiện đeo tai nghe (Camera + Audio)' },
                          { key: 'exemptEarphoneForAudioExam', label: 'Miễn trừ tai nghe với đề có câu Nghe' },
                          { key: 'enableEyeGazeTracking', label: 'Quan sát ánh nhìn & con ngươi' },
                          { key: 'enableYoloForWebcam', label: 'Bật YOLO nhận diện vật thể webcam' },
                          { key: 'allowInternalCopyPaste', label: 'Cho phép Copy/Paste nội bộ ô làm bài' },
                          { key: 'enableWindowBlurCheck', label: 'Phát hiện mất tiêu điểm cửa sổ' },
                          { key: 'kioskFullscreenLock', label: 'Bắt buộc Toàn màn hình (Fullscreen)' },
                          { key: 'defaultCameraMirror', label: 'Lật gương Camera mặc định (tắt = đúng chiều)' },
                          { key: 'autoSuspendOnZeroScore', label: 'Tự động đình chỉ khi điểm uy tín = 0' },
                          { key: 'enableStaffWhitelist', label: 'Miễn trừ giám thị đi tuần' },
                        ].map((tog) => (
                          <label
                            key={tog.key}
                            htmlFor={`ai-tog-${tog.key}`}
                            className="p-3 rounded-xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">{tog.label}</span>
                            <input
                              id={`ai-tog-${tog.key}`}
                              type="checkbox"
                              disabled={!isAdmin}
                              checked={Boolean((aiConfig as any)[tog.key])}
                              onChange={(e) => setAiConfig((p) => ({ ...p, [tog.key]: e.target.checked }))}
                              className="w-4 h-4 accent-[var(--color-electric)] cursor-pointer shrink-0"
                            />
                          </label>
                        ))}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2">
                        <div className="space-y-1">
                          <label htmlFor="ai-fs-grace" className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                            Ân hạn thoát Toàn màn hình (giây)
                          </label>
                          <input
                            id="ai-fs-grace"
                            type="number"
                            min={0}
                            max={30}
                            disabled={!isAdmin}
                            value={aiConfig.fullscreenGraceSeconds}
                            onChange={(e) => setAiConfig((p) => ({ ...p, fullscreenGraceSeconds: Math.max(0, Number(e.target.value) || 0) }))}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="ai-earphone-limit" className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                            Ngưỡng liên tiếp tai nghe (lần)
                          </label>
                          <input
                            id="ai-earphone-limit"
                            type="number"
                            min={1}
                            max={10}
                            disabled={!isAdmin}
                            value={aiConfig.consecutiveEarphoneLimit}
                            onChange={(e) => setAiConfig((p) => ({ ...p, consecutiveEarphoneLimit: Math.max(1, Math.min(10, Number(e.target.value) || 1)) }))}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="ai-blur-grace" className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                            Độ trễ mất tiêu điểm (giây)
                          </label>
                          <input
                            id="ai-blur-grace"
                            type="number"
                            min={1}
                            max={30}
                            disabled={!isAdmin}
                            value={aiConfig.windowBlurGraceSeconds}
                            onChange={(e) => setAiConfig((p) => ({ ...p, windowBlurGraceSeconds: Number(e.target.value) || 4 }))}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="ai-susp-score" className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                            Ngưỡng chuyển trạng thái Nghi vấn (đ)
                          </label>
                          <input
                            id="ai-susp-score"
                            type="number"
                            min={10}
                            max={95}
                            disabled={!isAdmin}
                            value={aiConfig.suspiciousScoreThreshold}
                            onChange={(e) => setAiConfig((p) => ({ ...p, suspiciousScoreThreshold: Number(e.target.value) || 50 }))}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="ai-immobile-sec" className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                            Ngưỡng đóng băng hình ảnh (giây)
                          </label>
                          <input
                            id="ai-immobile-sec"
                            type="number"
                            min={15}
                            max={300}
                            disabled={!isAdmin}
                            value={aiConfig.immobilityTimeoutSec}
                            onChange={(e) => setAiConfig((p) => ({ ...p, immobilityTimeoutSec: Number(e.target.value) || 45 }))}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Nhóm 3B: Tinh chỉnh Chuyên sâu (Có chọn lọc: Ảnh chuẩn, Thời gian nhận diện & Xác nhận trừ điểm) */}
                    <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 overflow-hidden">
                      <button
                        type="button"
                        aria-expanded={showAdvancedTuning}
                        onClick={() => setShowAdvancedTuning((v) => !v)}
                        className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-slate-100/70 dark:hover:bg-white/[0.03] transition cursor-pointer"
                      >
                        <div>
                          <div className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-200 flex items-center gap-2">
                            <Clock className="w-4 h-4 text-[var(--color-electric)]" />
                            <span>3B. Tinh chỉnh Chuyên sâu: Chất lượng Ảnh chuẩn, Thời gian Nhận diện &amp; Xác nhận Trừ điểm</span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            Mở rộng để tùy chỉnh thời gian giữ góc KYC, độ nét/độ sáng đạt chuẩn, giây xác nhận trước khi trừ điểm và thời gian chờ chống trừ lặp.
                          </p>
                        </div>
                        <ChevronDown className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${showAdvancedTuning ? 'rotate-180' : ''}`} />
                      </button>

                      {showAdvancedTuning && (
                        <div className="p-4 pt-2 border-t border-slate-200/70 dark:border-white/10 space-y-5">
                          {/* Tiểu mục A: Thời gian nhận diện & Quy chế giờ giấc */}
                          <div className="space-y-2.5">
                            <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-azure)]">
                              A. Thời gian Nhận diện Khuôn mặt &amp; Tạm dừng Giám sát
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                              <div className="space-y-1">
                                <label htmlFor="ai-kyc-hold" className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block">
                                  Giữ góc KYC (nhịp ≈ {(aiConfig.kycHoldFrames * 0.18).toFixed(1)}s)
                                </label>
                                <input
                                  id="ai-kyc-hold"
                                  type="number"
                                  min={2}
                                  max={15}
                                  disabled={!isAdmin}
                                  value={aiConfig.kycHoldFrames}
                                  onChange={(e) => setAiConfig((p) => ({ ...p, kycHoldFrames: Number(e.target.value) || 5 }))}
                                  className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                                />
                              </div>
                              <div className="space-y-1">
                                <label htmlFor="ai-kyc-warmup" className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block">
                                  Đếm ngược mở cam KYC (s)
                                </label>
                                <input
                                  id="ai-kyc-warmup"
                                  type="number"
                                  min={0}
                                  max={5}
                                  disabled={!isAdmin}
                                  value={aiConfig.kycWarmupSeconds}
                                  onChange={(e) => setAiConfig((p) => ({ ...p, kycWarmupSeconds: Number(e.target.value) || 0 }))}
                                  className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                                />
                              </div>
                              <div className="space-y-1">
                                <label htmlFor="ai-init-scan" className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block">
                                  Quét nhịp đầu vào thi (s)
                                </label>
                                <input
                                  id="ai-init-scan"
                                  type="number"
                                  min={1}
                                  max={30}
                                  disabled={!isAdmin}
                                  value={aiConfig.initialScanDelaySec}
                                  onChange={(e) => setAiConfig((p) => ({ ...p, initialScanDelaySec: Number(e.target.value) || 4 }))}
                                  className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                                />
                              </div>
                              <div className="space-y-1">
                                <label htmlFor="ai-override-min" className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block">
                                  Giám thị tạm dừng AI (phút)
                                </label>
                                <input
                                  id="ai-override-min"
                                  type="number"
                                  min={1}
                                  max={15}
                                  disabled={!isAdmin}
                                  value={aiConfig.proctorOverrideMinutes}
                                  onChange={(e) => setAiConfig((p) => ({ ...p, proctorOverrideMinutes: Number(e.target.value) || 2 }))}
                                  className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                                />
                              </div>
                            </div>
                          </div>

                          {/* Tiểu mục B: Lọc khuôn mặt phụ từ nền xung quanh */}
                          <div className="space-y-2.5 pt-2 border-t border-slate-200/60 dark:border-white/10">
                            <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-azure)]">
                              B. Ngưỡng Lọc Khuôn mặt Phụ từ Phông nền (Đồng bộ sang Python Face AI)
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="space-y-1">
                                <label htmlFor="ai-sec-room" className="text-[11px] font-bold text-slate-700 dark:text-slate-300 flex justify-between">
                                  <span>Lọc mặt phụ Phòng máy</span>
                                  <span className="font-mono text-[var(--color-azure)]">{Math.round(aiConfig.minSecondaryFaceRatioRoom * 100)}%</span>
                                </label>
                                <input
                                  id="ai-sec-room"
                                  type="range"
                                  min={0.08}
                                  max={0.65}
                                  step={0.01}
                                  disabled={!isAdmin}
                                  value={aiConfig.minSecondaryFaceRatioRoom}
                                  onChange={(e) => setAiConfig((p) => ({ ...p, minSecondaryFaceRatioRoom: Number(e.target.value) }))}
                                  className="w-full accent-[var(--color-electric)] cursor-pointer"
                                />
                              </div>
                              <div className="space-y-1">
                                <label htmlFor="ai-sec-home" className="text-[11px] font-bold text-slate-700 dark:text-slate-300 flex justify-between">
                                  <span>Lọc mặt phụ Tại nhà</span>
                                  <span className="font-mono text-[var(--color-azure)]">{Math.round(aiConfig.minSecondaryFaceRatioHome * 100)}%</span>
                                </label>
                                <input
                                  id="ai-sec-home"
                                  type="range"
                                  min={0.05}
                                  max={0.55}
                                  step={0.01}
                                  disabled={!isAdmin}
                                  value={aiConfig.minSecondaryFaceRatioHome}
                                  onChange={(e) => setAiConfig((p) => ({ ...p, minSecondaryFaceRatioHome: Number(e.target.value) }))}
                                  className="w-full accent-[var(--color-electric)] cursor-pointer"
                                />
                              </div>
                            </div>
                          </div>

                          {/* Tiểu mục C: Thời gian xác nhận trừ điểm & chống trừ lặp */}
                          <div className="space-y-2.5 pt-2 border-t border-slate-200/60 dark:border-white/10">
                            <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-azure)]">
                              C. Thời gian Xác nhận Trừ điểm &amp; Khoảng nghỉ Chống Trừ Lặp (Giây)
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                              <div className="space-y-1">
                                <label htmlFor="ai-confirm-delay" className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block">
                                  Chụp xác nhận sau cảnh báo nhịp 1 (s)
                                </label>
                                <input
                                  id="ai-confirm-delay"
                                  type="number"
                                  min={2}
                                  max={20}
                                  disabled={!isAdmin}
                                  value={aiConfig.violationConfirmDelaySec}
                                  onChange={(e) => setAiConfig((p) => ({ ...p, violationConfirmDelaySec: Number(e.target.value) || 4 }))}
                                  className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                                />
                              </div>
                              <div className="space-y-1">
                                <label htmlFor="ai-mf-confirm" className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block">
                                  Xác nhận nhiều người trước cam (s)
                                </label>
                                <input
                                  id="ai-mf-confirm"
                                  type="number"
                                  min={2}
                                  max={15}
                                  disabled={!isAdmin}
                                  value={aiConfig.multiFaceConfirmSec}
                                  onChange={(e) => setAiConfig((p) => ({ ...p, multiFaceConfirmSec: Number(e.target.value) || 4 }))}
                                  className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                                />
                              </div>
                              <div className="space-y-1">
                                <label htmlFor="ai-cctv-confirm" className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block">
                                  Duy trì tư thế CCTV phòng thi (s)
                                </label>
                                <input
                                  id="ai-cctv-confirm"
                                  type="number"
                                  min={1}
                                  max={15}
                                  step={0.5}
                                  disabled={!isAdmin}
                                  value={aiConfig.cctvPostureConfirmSec}
                                  onChange={(e) => setAiConfig((p) => ({ ...p, cctvPostureConfirmSec: Number(e.target.value) || 3 }))}
                                  className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                                />
                              </div>
                              <div className="space-y-1">
                                <label htmlFor="ai-wc-cooldown" className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block">
                                  Chống trừ lặp lỗi Webcam AI (s)
                                </label>
                                <input
                                  id="ai-wc-cooldown"
                                  type="number"
                                  min={5}
                                  max={180}
                                  disabled={!isAdmin}
                                  value={aiConfig.webcamViolationCooldownSec}
                                  onChange={(e) => setAiConfig((p) => ({ ...p, webcamViolationCooldownSec: Number(e.target.value) || 30 }))}
                                  className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                                />
                              </div>
                              <div className="space-y-1">
                                <label htmlFor="ai-br-cooldown" className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block">
                                  Chống trừ lặp lỗi Trình duyệt (s)
                                </label>
                                <input
                                  id="ai-br-cooldown"
                                  type="number"
                                  min={2}
                                  max={60}
                                  disabled={!isAdmin}
                                  value={aiConfig.browserViolationCooldownSec}
                                  onChange={(e) => setAiConfig((p) => ({ ...p, browserViolationCooldownSec: Number(e.target.value) || 6 }))}
                                  className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                                />
                              </div>
                              <div className="space-y-1">
                                <label htmlFor="ai-cctv-cooldown" className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block">
                                  Chống trừ lặp lỗi Camera CCTV (s)
                                </label>
                                <input
                                  id="ai-cctv-cooldown"
                                  type="number"
                                  min={5}
                                  max={180}
                                  disabled={!isAdmin}
                                  value={aiConfig.cctvViolationCooldownSec}
                                  onChange={(e) => setAiConfig((p) => ({ ...p, cctvViolationCooldownSec: Number(e.target.value) || 20 }))}
                                  className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white"
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Nhóm 4: Bảng điểm trừ vi phạm */}
                    <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 space-y-3">
                      <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                        4. Ma trận Điểm trừ Uy tín theo từng Vi phạm (0–100đ)
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        {PENALTY_LABELS.map((item) => (
                          <div
                            key={item.key}
                            className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 flex items-center justify-between gap-2"
                          >
                            <label htmlFor={`pen-${item.key}`} className="text-xs font-medium text-slate-700 dark:text-slate-300 truncate">
                              {item.label}
                            </label>
                            <input
                              id={`pen-${item.key}`}
                              type="number"
                              min={0}
                              max={100}
                              disabled={!isAdmin}
                              value={aiConfig.penalties?.[item.key] ?? 5}
                              onChange={(e) =>
                                setAiConfig((p) => ({
                                  ...p,
                                  penalties: {
                                    ...p.penalties,
                                    [item.key]: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                                  },
                                }))
                              }
                              className="w-16 px-2 py-1 text-right bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded-lg text-xs font-mono font-bold text-rose-600 dark:text-rose-400 shrink-0"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {activeTab === 'general' && (
            <div className="eg-cyber-card p-6 sm:p-8 space-y-6">
              <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-100 dark:border-white/10 pb-4">
                <h2 className="text-xl font-bold text-slate-900 dark:text-white">Thông tin trung tâm khảo thí</h2>
                <button
                  type="button"
                  disabled={savingAiConfig}
                  onClick={() => handleSaveSettings(true)}
                  className="eg-btn-gradient flex items-center gap-2 px-5 py-2 text-xs font-bold rounded-xl cursor-pointer shadow-md disabled:opacity-50"
                >
                  <Save className="w-4 h-4" />
                  {savingAiConfig ? 'Đang lưu...' : 'Lưu thông tin'}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="space-y-1.5">
                  <label htmlFor="settings-org-name" className="text-xs font-bold text-slate-700 dark:text-slate-300">Tên đơn vị đào tạo</label>
                  <div className="relative">
                    <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input
                      id="settings-org-name"
                      type="text"
                      value={settings.orgName}
                      onChange={(e) => setSettings(prev => ({ ...prev, orgName: e.target.value }))}
                      className="w-full pl-9 pr-3 py-2.5 bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:border-[var(--color-electric)]"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="settings-org-code" className="text-xs font-bold text-slate-700 dark:text-slate-300">Mã định danh đơn vị</label>
                  <input
                    id="settings-org-code"
                    type="text"
                    value={settings.orgCode}
                    onChange={(e) => setSettings(prev => ({ ...prev, orgCode: e.target.value }))}
                    className="w-full px-3 py-2.5 bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:border-[var(--color-electric)]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="settings-org-email" className="text-xs font-bold text-slate-700 dark:text-slate-300">Email hệ thống</label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input
                      id="settings-org-email"
                      type="email"
                      value={settings.orgEmail}
                      onChange={(e) => setSettings(prev => ({ ...prev, orgEmail: e.target.value }))}
                      className="w-full pl-9 pr-3 py-2.5 bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:border-[var(--color-electric)]"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="settings-org-phone" className="text-xs font-bold text-slate-700 dark:text-slate-300">Số điện thoại hỗ trợ</label>
                  <div className="relative">
                    <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input
                      id="settings-org-phone"
                      type="text"
                      value={settings.orgPhone}
                      onChange={(e) => setSettings(prev => ({ ...prev, orgPhone: e.target.value }))}
                      className="w-full pl-9 pr-3 py-2.5 bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:border-[var(--color-electric)] tabular-nums"
                    />
                  </div>
                </div>

                <div className="space-y-1.5 md:col-span-2">
                  <label htmlFor="settings-org-address" className="text-xs font-bold text-slate-700 dark:text-slate-300">Địa chỉ trung tâm</label>
                  <div className="relative">
                    <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input
                      id="settings-org-address"
                      type="text"
                      value={settings.orgAddress}
                      onChange={(e) => setSettings(prev => ({ ...prev, orgAddress: e.target.value }))}
                      className="w-full pl-9 pr-3 py-2.5 bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:border-[var(--color-electric)]"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'notifications' && (
            <motion.div
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="space-y-6"
            >
              <div className="eg-cyber-card p-6 space-y-6">
                <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-100 dark:border-white/10 pb-4">
                  <div>
                    <h2 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                      <Bell className="w-4 h-4 text-[var(--color-azure)]" />
                      Cấu hình Cảnh báo & Thông báo Giám sát
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Thiết lập kênh cảnh báo thời gian thực và thông báo cho Giám thị coi thi khi AI phát hiện vi phạm.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={playTestAlertSound}
                      className="eg-glass-pill px-3.5 py-2 rounded-full text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Bell className="w-3.5 h-3.5" />
                      <span>Thử âm thanh</span>
                    </button>
                    <button
                      type="button"
                      disabled={savingAiConfig}
                      onClick={() => handleSaveSettings(true)}
                      className="eg-btn-gradient px-4 py-2 rounded-full text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{savingAiConfig ? 'Đang lưu...' : 'Lưu Cấu Hình'}</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <label htmlFor="settings-sound-alert" className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 flex items-center justify-between gap-3 cursor-pointer hover:border-[var(--color-electric)]/50 transition-colors">
                    <span className="block">
                      <span className="block font-bold text-slate-900 dark:text-white text-xs">Cảnh báo âm thanh vi phạm</span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">Phát âm thanh bíp cảnh báo khi phát hiện quay cóp</span>
                    </span>
                    <input
                      id="settings-sound-alert"
                      type="checkbox"
                      checked={settings.soundAlert}
                      onChange={(e) => setSettings(prev => ({ ...prev, soundAlert: e.target.checked }))}
                      className="w-4 h-4 accent-[var(--color-electric)] cursor-pointer shrink-0"
                    />
                  </label>

                  <label htmlFor="settings-web-push" className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 flex items-center justify-between gap-3 cursor-pointer hover:border-[var(--color-electric)]/50 transition-colors">
                    <span className="block">
                      <span className="block font-bold text-slate-900 dark:text-white text-xs">Thông báo đẩy Web Push</span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">Gửi thông báo màn hình khi thí sinh rời tab thi</span>
                    </span>
                    <input
                      id="settings-web-push"
                      type="checkbox"
                      checked={settings.webPush}
                      onChange={async (e) => {
                        const checked = e.target.checked;
                        setSettings(prev => ({ ...prev, webPush: checked }));
                        if (checked && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
                          try {
                            const perm = await Notification.requestPermission();
                            if (perm === 'granted') {
                              toast.success('Đã cấp quyền thông báo đẩy trên trình duyệt!');
                            } else {
                              toast('Trình duyệt chưa cấp quyền Web Push — thông báo vẫn hiển thị trong buồng 3D.');
                            }
                          } catch {}
                        }
                      }}
                      className="w-4 h-4 accent-[var(--color-electric)] cursor-pointer shrink-0"
                    />
                  </label>

                  <label htmlFor="settings-email-report" className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 flex items-center justify-between gap-3 cursor-pointer hover:border-[var(--color-electric)]/50 transition-colors">
                    <span className="block">
                      <span className="block font-bold text-slate-900 dark:text-white text-xs">Email biên bản kết thúc ca thi</span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">Tự động gửi báo cáo vi phạm về email Hội đồng</span>
                    </span>
                    <input
                      id="settings-email-report"
                      type="checkbox"
                      checked={settings.emailReport}
                      onChange={(e) => setSettings(prev => ({ ...prev, emailReport: e.target.checked }))}
                      className="w-4 h-4 accent-[var(--color-electric)] cursor-pointer shrink-0"
                    />
                  </label>

                  <label htmlFor="settings-sos-popup" className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 flex items-center justify-between gap-3 cursor-pointer hover:border-[var(--color-electric)]/50 transition-colors">
                    <span className="block">
                      <span className="block font-bold text-slate-900 dark:text-white text-xs">Popup SOS Thí sinh gặp sự cố</span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">Hiển thị thẻ khẩn cấp nổi bật trên buồng 3D</span>
                    </span>
                    <input
                      id="settings-sos-popup"
                      type="checkbox"
                      checked={settings.sosPopup}
                      onChange={(e) => setSettings(prev => ({ ...prev, sosPopup: e.target.checked }))}
                      className="w-4 h-4 accent-[var(--color-electric)] cursor-pointer shrink-0"
                    />
                  </label>
                </div>
              </div>
            </motion.div>
          )}

          {activeTab === 'security' && (
            <motion.div
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="space-y-6"
            >
              <div className="eg-cyber-card p-6 space-y-6">
                <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-100 dark:border-white/10 pb-4">
                  <div>
                    <h2 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                      <Lock className="w-4 h-4 text-[var(--color-azure)]" />
                      Bảo mật &amp; nhận diện khuôn mặt
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Cấu hình ngưỡng nhận diện khuôn mặt và quy tắc khóa màn hình khi thi.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={savingAiConfig}
                    onClick={() => handleSaveSettings(true)}
                    className="eg-btn-gradient px-4 py-2 rounded-full text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingAiConfig ? 'Đang lưu...' : 'Lưu An Ninh'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <label htmlFor="settings-arcface-threshold" className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                      Ngưỡng khớp khuôn mặt
                    </label>
                    <div className="flex items-center gap-3">
                      <input
                        id="settings-arcface-threshold"
                        type="range"
                        min={50}
                        max={90}
                        value={settings.arcfaceThreshold}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setSettings(prev => ({ ...prev, arcfaceThreshold: v }));
                          setAiConfig(prev => ({ ...prev, checkInSimilarityThreshold: Number((v / 100).toFixed(2)) }));
                        }}
                        className="w-full accent-[var(--color-electric)] cursor-pointer"
                      />
                      <span className="font-mono text-xs font-bold text-[var(--color-azure)] bg-[var(--color-electric)]/10 px-2.5 py-1 rounded-full tabular-nums shrink-0">
                        {(settings.arcfaceThreshold / 100).toFixed(2)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Đồng bộ trực tiếp với Ngưỡng khớp Check-in trong tab Thông số AI &amp; Giám sát.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label htmlFor="settings-tab-limit" className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                      Giới hạn cảnh báo rời tab thi
                    </label>
                    <select
                      id="settings-tab-limit"
                      value={settings.tabLeaveLimit}
                      onChange={(e) => {
                        const v = e.target.value;
                        setSettings(prev => ({ ...prev, tabLeaveLimit: v }));
                        setAiConfig(prev => ({ ...prev, tabLeaveLimit: Math.max(0, Number(v) || 0) }));
                      }}
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-xl text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-[var(--color-electric)]"
                    >
                      <option value="1" className="dark:bg-slate-900">1 lần (Khóa &amp; đình chỉ ngay - Siêu nghiêm ngặt)</option>
                      <option value="3" className="dark:bg-slate-900">3 lần (Cảnh báo 2 lần, lần 3 tự động đình chỉ)</option>
                      <option value="5" className="dark:bg-slate-900">5 lần (Chế độ linh hoạt phòng máy trường)</option>
                      <option value="0" className="dark:bg-slate-900">Không giới hạn riêng (Chỉ trừ điểm uy tín)</option>
                    </select>
                  </div>

                  <label htmlFor="settings-kiosk-lock" className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 flex items-center justify-between gap-3 md:col-span-2 cursor-pointer hover:border-[var(--color-electric)]/50 transition-colors">
                    <span className="block">
                      <span className="block font-bold text-slate-900 dark:text-white text-xs">Khóa toàn màn hình khi thi</span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">Chặn phím chuyển cửa sổ, công cụ lập trình và thoát toàn màn hình</span>
                    </span>
                    <input
                      id="settings-kiosk-lock"
                      type="checkbox"
                      checked={settings.kioskLock}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setSettings(prev => ({ ...prev, kioskLock: checked }));
                        setAiConfig(prev => ({ ...prev, kioskFullscreenLock: checked }));
                      }}
                      className="w-4 h-4 accent-[var(--color-electric)] cursor-pointer shrink-0"
                    />
                  </label>
                </div>
              </div>
            </motion.div>
          )}

          {activeTab === 'system' && (
            <motion.div
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="space-y-6"
            >
              <div className="eg-cyber-card p-6 space-y-6">
                <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-100 dark:border-white/10 pb-4">
                  <div>
                    <h2 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                      <Database className="w-4 h-4 text-[var(--color-azure)]" />
                      Trạng thái dịch vụ hệ thống
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Kiểm tra kết nối dịch vụ nhận diện khuôn mặt, giám sát camera và máy chủ chính.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={fetchSystemHealth}
                    disabled={checkingHealth}
                    className="eg-glass-pill px-4 py-2 rounded-full text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
                    <span>{checkingHealth ? 'Đang kiểm tra...' : 'Kiểm Tra Dịch Vụ'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-300">Dịch vụ nhận diện khuôn mặt</span>
                      <span className={`w-2 h-2 rounded-full ${systemHealth?.faceAi?.healthy ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                    </div>
                    <div className="text-lg font-black font-mono text-[var(--color-azure)] tabular-nums">
                      Cổng {systemHealth?.faceAi?.port || 8000}
                    </div>
                    <span className={`text-[11px] font-bold block ${systemHealth?.faceAi?.healthy ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}`}>
                      {systemHealth
                        ? (systemHealth.faceAi?.healthy ? 'Đang hoạt động' : 'Chưa kết nối cổng 8000')
                        : 'Đang kiểm tra trạng thái...'}
                    </span>
                  </div>

                  <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-300">Dịch vụ giám sát camera</span>
                      <span className={`w-2 h-2 rounded-full ${systemHealth?.surveillance?.healthy ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                    </div>
                    <div className="text-lg font-black font-mono text-[var(--color-azure)] tabular-nums">
                      Cổng {systemHealth?.surveillance?.port || 5000}
                    </div>
                    <span className={`text-[11px] font-bold block ${systemHealth?.surveillance?.healthy ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}`}>
                      {systemHealth
                        ? (systemHealth.surveillance?.healthy
                            ? `${systemHealth.surveillance.engine} (${systemHealth.surveillance.activeCctvStreams} camera đang chạy • ${systemHealth.surveillance.cpuThreads} luồng)`
                            : 'Chưa kết nối cổng 5000')
                        : 'Đang kiểm tra trạng thái...'}
                    </span>
                  </div>

                  <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-300">Máy chủ chính</span>
                      <span className={`w-2 h-2 rounded-full ${systemHealth?.core?.healthy ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                    </div>
                    <div className="text-lg font-black font-mono text-[var(--color-azure)] tabular-nums">
                      Cổng {systemHealth?.core?.port || 3011}
                    </div>
                    <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-bold block">
                      {systemHealth
                        ? `Kết nối dữ liệu ${systemHealth.core?.mongodbReady ? 'Sẵn sàng' : 'Đang kết nối'}`
                        : 'Đang hoạt động'}
                    </span>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
          {/* TAB 7: NHẬT KÝ KIỂM TOÁN (AUDIT LOGS) */}
          {activeTab === 'audit_logs' && (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
              <div className="eg-cyber-card p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <ShieldCheck className="w-5 h-5 text-[var(--color-electric)]" />
                      Nhật Ký Kiểm Toán Hệ Thống (Audit Logs)
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      Theo dõi lịch sử các sự kiện bảo mật và thao tác quản trị hệ thống (cưỡng chế đăng xuất, phân quyền, cấu hình).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => fetchAuditLogs(auditPage)}
                    disabled={auditLoading}
                    className="eg-glass-pill px-4 py-2 min-h-[36px] rounded-full text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${auditLoading ? 'animate-spin' : ''}`} />
                    <span>Làm mới</span>
                  </button>
                </div>

                {/* Bộ lọc hành động & khoảng ngày */}
                <div className="flex flex-wrap items-end gap-2.5">
                  <div className="min-w-[180px]">
                    <label htmlFor="audit-filter-action" className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                      Loại hành động
                    </label>
                    <select
                      id="audit-filter-action"
                      value={auditActionFilter}
                      onChange={(e) => {
                        const val = e.target.value;
                        setAuditActionFilter(val);
                        fetchAuditLogs(1, { action: val });
                      }}
                      className="w-full px-3 py-1.5 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
                    >
                      <option value="">Tất cả hành động</option>
                      <option value="FORCE_LOGOUT_USER">Cưỡng chế đăng xuất người dùng</option>
                      <option value="FORCE_LOGOUT_ALL">Cưỡng chế đăng xuất toàn hệ thống</option>
                      <option value="UPDATE_ROLE">Cập nhật vai trò / phân quyền</option>
                      <option value="DELETE_USER">Xóa tài khoản</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="audit-filter-start" className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                      Từ ngày
                    </label>
                    <input
                      id="audit-filter-start"
                      type="date"
                      value={auditStartDate}
                      onChange={(e) => setAuditStartDate(e.target.value)}
                      className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="audit-filter-end" className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                      Đến ngày
                    </label>
                    <input
                      id="audit-filter-end"
                      type="date"
                      value={auditEndDate}
                      onChange={(e) => setAuditEndDate(e.target.value)}
                      className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => fetchAuditLogs(1)}
                    className="px-3.5 py-1.5 min-h-[36px] rounded-lg eg-btn-gradient text-white text-xs font-bold cursor-pointer"
                  >
                    Lọc nhật ký
                  </button>
                  {(auditActionFilter || auditStartDate || auditEndDate) && (
                    <button
                      type="button"
                      onClick={() => {
                        setAuditActionFilter('');
                        setAuditStartDate('');
                        setAuditEndDate('');
                        fetchAuditLogs(1, { action: '', startDate: '', endDate: '' });
                      }}
                      className="px-3 py-1.5 min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                    >
                      Xóa bộ lọc
                    </button>
                  )}
                </div>

                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-900/80 text-slate-600 dark:text-slate-400 font-bold uppercase text-[11px] border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2.5 px-3">Thời gian</th>
                        <th className="py-2.5 px-3">Hành động</th>
                        <th className="py-2.5 px-3">Người thực hiện</th>
                        <th className="py-2.5 px-3">Chi tiết</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {auditLoading ? (
                        <tr>
                          <td colSpan={4} className="py-8 text-center text-slate-500 dark:text-slate-400">
                            Đang tải nhật ký kiểm toán...
                          </td>
                        </tr>
                      ) : auditLogs.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-8 text-center text-slate-500 dark:text-slate-400">
                            Chưa có bản ghi nhật ký kiểm toán.
                          </td>
                        </tr>
                      ) : (
                        auditLogs.map((log: any, idx: number) => (
                          <tr key={log._id || idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-2.5 px-3 font-mono whitespace-nowrap text-slate-600 dark:text-slate-400">
                              {log.createdAt ? new Date(log.createdAt).toLocaleString('vi-VN') : '—'}
                            </td>
                            <td className="py-2.5 px-3 font-mono font-bold text-[var(--color-electric)] whitespace-nowrap">
                              {log.action || '—'}
                            </td>
                            <td className="py-2.5 px-3 text-slate-800 dark:text-slate-200">
                              {log.userName || log.userEmail || log.actor || 'Hệ thống'}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400 max-w-md truncate" title={typeof log.details === 'string' ? log.details : JSON.stringify(log.details || '')}>
                              {typeof log.details === 'string' ? log.details : (log.description || JSON.stringify(log.details || {}))}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                  <span>Trang {auditPage} / {auditTotalPages}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={auditPage <= 1 || auditLoading}
                      onClick={() => fetchAuditLogs(auditPage - 1)}
                      className="px-3 py-1.5 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                    >
                      Trang trước
                    </button>
                    <button
                      type="button"
                      disabled={auditPage >= auditTotalPages || auditLoading}
                      onClick={() => fetchAuditLogs(auditPage + 1)}
                      className="px-3 py-1.5 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                    >
                      Trang sau
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </div>
      </div>
    </div>
  );
}
