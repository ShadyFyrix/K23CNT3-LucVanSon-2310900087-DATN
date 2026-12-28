import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Camera,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  Target,
  Upload,
  X,
  Check,
  Trash2,
  Loader2,
  Sun,
  Eye,
  Users,
  Sparkles,
  ScanFace,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
} from 'lucide-react';
import { apiClient } from '../api/apiClient';
import { toast } from 'react-hot-toast';
import { ConfirmDialog } from './ConfirmDialog';

export const ANGLES_CONFIG = [
  {
    key: 'straight',
    label: '1. Chính Diện',
    shortLabel: 'Chính diện',
    poseReq: 'STRAIGHT',
    desc: 'Nhìn thẳng trực diện vào camera',
    instruction: 'Giữ đầu thẳng, nhìn trực diện vào tâm khung hình',
    tip: 'Đưa khuôn mặt vào giữa hình bầu dục, giữ mắt mở tự nhiên và đủ sáng đều hai bên mặt.',
    icon: Target,
    targetCheck: (yaw: number, pitch: number) => Math.abs(yaw) <= 9 && Math.abs(pitch) <= 9,
  },
  {
    key: 'left',
    label: '2. Nghiêng Trái',
    shortLabel: 'Nghiêng trái',
    poseReq: 'TURN_LEFT',
    desc: 'Xoay mặt nhẹ sang bên trái',
    instruction: 'Từ từ xoay đầu sang phía bên trái của bạn',
    tip: 'Xoay đầu sang trái khoảng 12°–25°, không che khuất mắt hoặc miệng.',
    icon: ArrowLeft,
    targetCheck: (yaw: number) => yaw >= 9.0 && yaw <= 42.0,
  },
  {
    key: 'right',
    label: '3. Nghiêng Phải',
    shortLabel: 'Nghiêng phải',
    poseReq: 'TURN_RIGHT',
    desc: 'Xoay mặt nhẹ sang bên phải',
    instruction: 'Từ từ xoay đầu sang phía bên phải của bạn',
    tip: 'Xoay đầu sang phải khoảng 12°–25° và giữ ổn định.',
    icon: ArrowRight,
    targetCheck: (yaw: number) => yaw <= -9.0 && yaw >= -42.0,
  },
  {
    key: 'up',
    label: '4. Ngước Lên',
    shortLabel: 'Ngước lên',
    poseReq: 'LOOK_UP',
    desc: 'Hơi nâng cằm lên phía trên',
    instruction: 'Hơi nâng cằm hướng lên trên',
    tip: 'Chỉ cần nâng nhẹ cằm khoảng 5°–18°, tránh ngửa quá mức khiến mất vùng mắt.',
    icon: ArrowUp,
    targetCheck: (_yaw: number, pitch: number) => pitch >= 5.0 && pitch <= 42.0,
  },
  {
    key: 'down',
    label: '5. Cúi Xuống',
    shortLabel: 'Cúi xuống',
    poseReq: 'LOOK_DOWN',
    desc: 'Hơi hạ cằm nhẹ xuống dưới',
    instruction: 'Hơi hạ cằm cúi nhẹ xuống dưới',
    tip: 'Hạ cằm nhẹ khoảng 3°–15°, vẫn giữ khuôn mặt rõ trong khung camera.',
    icon: ArrowDown,
    targetCheck: (_yaw: number, pitch: number) => pitch <= -3.0 && pitch >= -42.0,
  },
];

export const REQUIRED_HOLD_FRAMES = 5;

export function checkAngleTargetMet(stepIndex: number, pose: string, yawDeg: number, pitchDeg: number): boolean {
  switch (stepIndex) {
    case 0:
      return (pose === 'STRAIGHT' || Math.abs(yawDeg) <= 9) && Math.abs(pitchDeg) <= 10;
    case 1:
      return pose === 'TURN_LEFT' || pose === 'SUSPICIOUS_SIDE_LEFT' || (yawDeg >= 7.5 && yawDeg <= 45.0);
    case 2:
      return pose === 'TURN_RIGHT' || pose === 'SUSPICIOUS_SIDE_RIGHT' || (yawDeg <= -7.5 && yawDeg >= -45.0);
    case 3:
      return pose === 'LOOK_UP' || (pitchDeg >= 5.0 && pitchDeg <= 42.0);
    case 4:
      return pose === 'LOOK_DOWN' || pose === 'PHONE_LOOK_DOWN' || (pitchDeg <= -3.0 && pitchDeg >= -45.0);
    default:
      return false;
  }
}

function computeEyeRelY(data: any): number | null {
  const lm = data?.landmarks;
  const box = data?.bbox;
  if (!lm?.right_eye || !lm?.left_eye || !box || !box.height) return null;
  const midEyeY = (Number(lm.right_eye.y) + Number(lm.left_eye.y)) / 2;
  return (midEyeY - Number(box.y)) / Number(box.height);
}

export function getDetailedGuidance(
  stepIndex: number,
  yaw: number,
  pitch: number,
  isTargetMet: boolean,
  holdProgress: number
) {
  if (isTargetMet) {
    if (holdProgress >= 100) {
      return { text: 'Đang chụp ảnh góc này...', status: 'holding' };
    }
    return { text: `Đạt góc chuẩn — giữ yên (${holdProgress}%)`, status: 'holding' };
  }

  switch (stepIndex) {
    case 0:
      if (Math.abs(yaw) > 10) return { text: 'Xoay mặt về chính diện', status: 'adjusting' };
      if (pitch > 9) return { text: 'Hạ nhẹ cằm về chính diện', status: 'adjusting' };
      if (pitch < -9) return { text: 'Nâng nhẹ cằm về chính diện', status: 'adjusting' };
      return { text: 'Nhìn thẳng trực diện vào camera', status: 'guiding' };
    case 1:
      if (yaw < 3) return { text: 'Từ từ quay đầu sang bên trái', status: 'guiding' };
      if (yaw < 7.5) return { text: 'Sắp đạt — xoay sang trái thêm chút nữa', status: 'adjusting' };
      if (yaw > 45) return { text: 'Xoay hơi quá — trả nhẹ về trước', status: 'adjusting' };
      return { text: 'Quay đầu sang phía bên trái', status: 'guiding' };
    case 2:
      if (yaw > -3) return { text: 'Từ từ quay đầu sang bên phải', status: 'guiding' };
      if (yaw > -7.5) return { text: 'Sắp đạt — xoay sang phải thêm chút nữa', status: 'adjusting' };
      if (yaw < -45) return { text: 'Xoay hơi quá — trả nhẹ về trước', status: 'adjusting' };
      return { text: 'Quay đầu sang phía bên phải', status: 'guiding' };
    case 3:
      if (pitch < 2) return { text: 'Hơi nâng cằm hướng lên trên', status: 'guiding' };
      if (pitch < 5.0) return { text: 'Sắp đạt — nâng cằm lên thêm chút nữa', status: 'adjusting' };
      if (pitch > 42) return { text: 'Ngước hơi cao — hạ nhẹ xuống', status: 'adjusting' };
      return { text: 'Hơi nâng cằm hướng lên trên', status: 'guiding' };
    case 4:
      if (pitch > 1.5) return { text: 'Hơi hạ cằm cúi nhẹ xuống dưới', status: 'guiding' };
      if (pitch > -3.0) return { text: 'Sắp đạt — hạ cằm xuống thêm chút nữa', status: 'adjusting' };
      if (pitch < -42) return { text: 'Cúi hơi sâu — nâng nhẹ lên', status: 'adjusting' };
      return { text: 'Hơi cúi đầu nhẹ xuống dưới', status: 'guiding' };
    default:
      return { text: 'Đưa khuôn mặt vào khung hình', status: 'guiding' };
  }
}

interface CapturedAngleItem {
  blob: Blob | null;
  previewUrl: string;
  existingUrl?: string;
}

interface LiveMetrics {
  faceDetected: boolean;
  numFaces: number;
  brightness: number | null;
  blurScore: number | null;
  lightingAsymmetry: number | null;
  qualityValid: boolean;
  qualityReason: string;
  occluded: boolean;
  occlusionType: string;
  blockerText: string;
}

const INITIAL_LIVE_METRICS: LiveMetrics = {
  faceDetected: false,
  numFaces: 0,
  brightness: null,
  blurScore: null,
  lightingAsymmetry: null,
  qualityValid: true,
  qualityReason: '',
  occluded: false,
  occlusionType: 'NONE',
  blockerText: '',
};

export type FaceModalSuccessAction = 'register' | 'delete';

interface FaceRegistrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  user?: any;
  employee?: any;
  onSuccess: (action?: FaceModalSuccessAction) => void;
}

export function FaceRegistrationModal({
  isOpen,
  onClose,
  user,
  employee,
  onSuccess,
}: FaceRegistrationModalProps) {
  const currentEmployee = user || employee;

  const [biometricConsentAccepted, setBiometricConsentAccepted] = useState<boolean>(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const cameraController = useRef<AbortController | null>(null);
  const nextPoseAt = useRef(0);
  const holdCounterRef = useRef(0);
  const lastCaptureTimeRef = useRef(0);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const baselinePoseRef = useRef<{ pitch: number; eyeRelY: number | null; calibrated: boolean }>({
    pitch: 0,
    eyeRelY: null,
    calibrated: false,
  });
  const latestRawPoseRef = useRef<{ yaw: number; pitch: number; eyeRelY: number | null }>({
    yaw: 0,
    pitch: 0,
    eyeRelY: null,
  });

  const requiredHoldFramesRef = useRef<number>(REQUIRED_HOLD_FRAMES);
  const warmupSecondsRef = useRef<number>(2);
  const webcamFpsRef = useRef<number>(15);
  const kycPolicyRef = useRef({
    requireStraightAngle: true,
    minRequiredAngles: 5,
    strictQualityCheck: true,
    rejectOcclusion: true,
  });

  const [kycPolicy, setKycPolicy] = useState({
    requireStraightAngle: true,
    minRequiredAngles: 5,
    strictQualityCheck: true,
    rejectOcclusion: true,
  });

  const [activeStep, setActiveStep] = useState(0);
  const activeStepRef = useRef(0);
  const [autoScanEnabled, setAutoScanEnabled] = useState(true);
  const autoScanEnabledRef = useRef(true);
  const [showMesh, setShowMesh] = useState(true);
  const showMeshRef = useRef(true);
  const isCapturingRef = useRef(false);
  const isStepTransitioningRef = useRef(false);
  const [isStepTransitioning, setIsStepTransitioning] = useState(false);
  const [stepSuccessFlash, setStepSuccessFlash] = useState<string | null>(null);

  const noFaceFramesRef = useRef(0);
  const initialWarmupRef = useRef(false);
  const [initialWarmupSeconds, setInitialWarmupSeconds] = useState(2);
  const warmupTimerRef = useRef<any>(null);

  const [capturedImages, setCapturedImages] = useState<Record<string, CapturedAngleItem | null>>({
    straight: null,
    left: null,
    right: null,
    up: null,
    down: null,
  });

  const [isCameraActive, setIsCameraActive] = useState(false);
  const [currentDetectedPose, setCurrentDetectedPose] = useState('Chưa có tín hiệu');
  const [faceInFrame, setFaceInFrame] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [rejectedAngles, setRejectedAngles] = useState<Record<string, string[]>>({});
  const [duplicateInfo, setDuplicateInfo] = useState<{ full_name?: string; employee_id?: string; similarity?: number } | null>(null);
  const [successMsg, setSuccessMsg] = useState('');
  const [tabMode, setTabMode] = useState<'camera' | 'upload'>('camera');
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const [fps, setFps] = useState(0);

  const [telemetry, setTelemetry] = useState({
    yaw: 0,
    pitch: 0,
    roll: 0,
    isTargetMet: false,
    progress: 0,
    guidanceText: '',
  });
  const [liveMetrics, setLiveMetrics] = useState<LiveMetrics>(INITIAL_LIVE_METRICS);

  const fpsRef = useRef({ count: 0, lastTime: performance.now() });
  const currentAngleObj = ANGLES_CONFIG[activeStep] || ANGLES_CONFIG[0];

  const registerBlobUrl = useCallback((blob: Blob) => {
    const url = URL.createObjectURL(blob);
    objectUrlsRef.current.add(url);
    return url;
  }, []);

  const revokeAllBlobUrls = useCallback(() => {
    objectUrlsRef.current.forEach((u) => {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // ignore
      }
    });
    objectUrlsRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      revokeAllBlobUrls();
    };
  }, [revokeAllBlobUrls]);

  // Fetch dynamic Admin eKYC rules
  useEffect(() => {
    if (!isOpen) return;
    apiClient
      .get('/proctor/config/public')
      .then((res) => {
        const cfg = res.data?.config;
        if (cfg) {
          if (Number(cfg.kycHoldFrames) >= 2) {
            requiredHoldFramesRef.current = Number(cfg.kycHoldFrames);
          }
          if (cfg.kycWarmupSeconds !== undefined && Number(cfg.kycWarmupSeconds) >= 0) {
            warmupSecondsRef.current = Number(cfg.kycWarmupSeconds);
          }
          if (Number(cfg.webcamCaptureFps) >= 5) {
            webcamFpsRef.current = Math.max(5, Math.min(30, Number(cfg.webcamCaptureFps)));
            const track = streamRef.current?.getVideoTracks?.()?.[0];
            if (track && typeof track.applyConstraints === 'function') {
              track
                .applyConstraints({
                  frameRate: { ideal: webcamFpsRef.current, max: Math.max(webcamFpsRef.current, 15) },
                })
                .catch(() => {});
            }
          }
          const nextPolicy = {
            requireStraightAngle: cfg.kycRequireStraightAngle !== false,
            minRequiredAngles: Math.max(1, Math.min(5, Number(cfg.kycMinRequiredAngles || 5))),
            strictQualityCheck: cfg.kycStrictQualityCheck !== false,
            rejectOcclusion: cfg.kycRejectOcclusion !== false,
          };
          kycPolicyRef.current = nextPolicy;
          setKycPolicy(nextPolicy);
        }
      })
      .catch(() => {});
  }, [isOpen]);

  // Load existing profile angles when opening modal
  useEffect(() => {
    if (isOpen && currentEmployee) {
      revokeAllBlobUrls();
      const existing: Record<string, CapturedAngleItem | null> = {
        straight: null,
        left: null,
        right: null,
        up: null,
        down: null,
      };

      const sourceAngles = currentEmployee.faceAnglePhotos || currentEmployee.faceAngles;
      if (sourceAngles) {
        ANGLES_CONFIG.forEach((ang) => {
          const url = sourceAngles[ang.key];
          if (url && typeof url === 'string') {
            existing[ang.key] = {
              blob: null,
              previewUrl: url.startsWith('http') || url.startsWith('/') ? url : `/uploads/${url}`,
              existingUrl: url,
            };
          }
        });
      } else if (currentEmployee.facePhoto && typeof currentEmployee.facePhoto === 'string') {
        const url = currentEmployee.facePhoto;
        existing.straight = {
          blob: null,
          previewUrl: url.startsWith('http') || url.startsWith('/') ? url : `/uploads/${url}`,
          existingUrl: url,
        };
      }

      setCapturedImages(existing);
      const firstUncapturedIndex = ANGLES_CONFIG.findIndex((ang) => !existing[ang.key]);
      const targetStartStep = firstUncapturedIndex !== -1 ? firstUncapturedIndex : 0;
      setActiveStep(targetStartStep);
      activeStepRef.current = targetStartStep;
      holdCounterRef.current = 0;
      noFaceFramesRef.current = 0;
      lastCaptureTimeRef.current = Date.now();
      baselinePoseRef.current = { pitch: 0, eyeRelY: null, calibrated: false };
      latestRawPoseRef.current = { yaw: 0, pitch: 0, eyeRelY: null };
      setIsStepTransitioning(false);
      isStepTransitioningRef.current = false;
      setStepSuccessFlash(null);
      setErrorMsg('');
      setSuccessMsg('');
      setRejectedAngles({});
      setDuplicateInfo(null);
      setLiveMetrics(INITIAL_LIVE_METRICS);
    }
  }, [isOpen, currentEmployee?._id, revokeAllBlobUrls]);

  useEffect(() => {
    activeStepRef.current = activeStep;
    holdCounterRef.current = 0;
  }, [activeStep]);

  useEffect(() => {
    autoScanEnabledRef.current = autoScanEnabled;
  }, [autoScanEnabled]);

  useEffect(() => {
    showMeshRef.current = showMesh;
  }, [showMesh]);

  const stopCamera = useCallback(() => {
    cameraController.current?.abort();
    cameraController.current = null;
    if (warmupTimerRef.current) {
      clearTimeout(warmupTimerRef.current);
      warmupTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
    setIsCameraActive(false);
    initialWarmupRef.current = false;
    setInitialWarmupSeconds(0);
  }, []);

  const handleCloseModal = useCallback(() => {
    stopCamera();
    revokeAllBlobUrls();
    onClose();
  }, [stopCamera, revokeAllBlobUrls, onClose]);

  const generateClientBiometricHUD = (w: number, h: number) => {
    const boxW = Math.round(w * 0.44);
    const boxH = Math.round(h * 0.58);
    const boxX = Math.round((w - boxW) / 2);
    const boxY = Math.round((h - boxH) / 2.2);

    return {
      face_detected: false,
      num_faces: 0,
      bbox: { x: boxX, y: boxY, width: boxW, height: boxH },
      pose: { pose: 'NONE', yaw_deg: 0, pitch_deg: 0, roll_deg: 0 },
      landmarks: null,
    };
  };

  const drawFaceIDHUD = (data: any, overlay: HTMLCanvasElement) => {
    const ctx = overlay.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, overlay.width, overlay.height);

    if (!data || !data.face_detected || !data.bbox) {
      setFaceInFrame(false);
      setCurrentDetectedPose('Chưa thấy khuôn mặt');
      setLiveMetrics({
        ...INITIAL_LIVE_METRICS,
        faceDetected: false,
        numFaces: Number(data?.num_faces || 0),
        blockerText: 'Đưa khuôn mặt vào chính giữa khung bầu dục',
      });
      setTelemetry((prev) => ({
        ...prev,
        isTargetMet: false,
        progress: 0,
        guidanceText: 'Đưa khuôn mặt vào chính giữa khung hình',
      }));
      return;
    }

    setFaceInFrame(true);
    const rawBox = data.bbox;
    const boxW = rawBox.width;
    const boxH = rawBox.height;
    const boxX = overlay.width - (rawBox.x + boxW);
    const boxY = rawBox.y;

    const pose = data.pose ? data.pose.pose : 'STRAIGHT';
    const yawDeg = Number(data.pose?.yaw_deg ?? 0);
    const rawPitchDeg = Number(data.pose?.pitch_deg ?? 0);
    const rollDeg = Number(data.pose?.roll_deg ?? 0);
    const eyeRelY = computeEyeRelY(data);
    latestRawPoseRef.current = { yaw: yawDeg, pitch: rawPitchDeg, eyeRelY };

    const currentStepIndex = activeStepRef.current;

    // Hiệu chuẩn góc Pitch theo tư thế nhìn thẳng thực tế của webcam laptop (thường bị lệch dương)
    let pitchDeg = baselinePoseRef.current.calibrated
      ? Number((rawPitchDeg - baselinePoseRef.current.pitch).toFixed(1))
      : rawPitchDeg;

    const eyeDropDown =
      eyeRelY !== null &&
      (baselinePoseRef.current.eyeRelY !== null
        ? eyeRelY - baselinePoseRef.current.eyeRelY >= 0.045
        : eyeRelY >= 0.455);

    if (currentStepIndex === 4 && eyeDropDown && pitchDeg > -4.0 && rawPitchDeg <= 10.0) {
      pitchDeg = Math.min(pitchDeg, Number((-4.0 - Math.max(0, (eyeRelY! - 0.44) * 60)).toFixed(1)));
    }

    const qualityValid = !kycPolicyRef.current.strictQualityCheck || data.quality?.valid !== false;
    const isOccluded = Boolean(kycPolicyRef.current.rejectOcclusion && data.occlusion?.face_occluded);
    const numFaces = Number(data.num_faces || 1);
    const hasMultipleFaces = numFaces > 1;

    const blockerText = hasMultipleFaces
      ? `Phát hiện ${numFaces} người trong khung — Chỉ giữ duy nhất 1 người`
      : isOccluded
      ? 'Phát hiện che mặt (khẩu trang / kính râm / tay) — Vui lòng bỏ vật che'
      : !qualityValid
      ? data.quality?.reasons?.[0] || 'Ánh sáng hoặc độ nét chưa đạt chuẩn — Hãy giữ yên ở nơi đủ sáng'
      : '';

    setLiveMetrics({
      faceDetected: true,
      numFaces,
      brightness: typeof data.quality?.brightness === 'number' ? data.quality.brightness : null,
      blurScore: typeof data.quality?.blur_score === 'number' ? data.quality.blur_score : null,
      lightingAsymmetry: typeof data.quality?.lighting_asymmetry === 'number' ? data.quality.lighting_asymmetry : null,
      qualityValid,
      qualityReason: data.quality?.reasons?.[0] || '',
      occluded: isOccluded,
      occlusionType: data.occlusion?.occlusion_type || 'NONE',
      blockerText,
    });

    const poseMet = checkAngleTargetMet(currentStepIndex, pose, yawDeg, pitchDeg);
    const isTargetMet = poseMet && !blockerText;
    const reqFrames = Math.max(2, requiredHoldFramesRef.current || REQUIRED_HOLD_FRAMES);
    const holdProgress = Math.min(100, Math.round((holdCounterRef.current / reqFrames) * 100));
    const guidance = blockerText
      ? { text: blockerText, status: 'adjusting' }
      : getDetailedGuidance(currentStepIndex, yawDeg, pitchDeg, isTargetMet, holdProgress);

    setTelemetry({
      yaw: yawDeg,
      pitch: pitchDeg,
      roll: rollDeg,
      isTargetMet,
      progress: isTargetMet ? holdProgress : 0,
      guidanceText: guidance.text,
    });

    const poseMap: Record<string, string> = {
      STRAIGHT: 'Chính diện',
      TURN_LEFT: 'Nghiêng trái',
      TURN_RIGHT: 'Nghiêng phải',
      SUSPICIOUS_SIDE_LEFT: 'Nghiêng trái',
      SUSPICIOUS_SIDE_RIGHT: 'Nghiêng phải',
      LOOK_UP: 'Ngước lên',
      LOOK_DOWN: 'Cúi xuống',
      PHONE_LOOK_DOWN: 'Cúi xuống',
    };
    const displayPose =
      currentStepIndex === 4 && pitchDeg <= -3.0
        ? 'Cúi xuống'
        : (poseMap[pose] || pose);
    setCurrentDetectedPose(displayPose);

    const accentHex = blockerText
      ? '#f59e0b'
      : isTargetMet
      ? '#10b981'
      : '#38bdf8';

    ctx.save();

    if (showMeshRef.current && data.landmarks) {
      const lm = data.landmarks;
      const mirrorX = (rawX: number) => overlay.width - rawX;

      const re = { x: mirrorX(lm.right_eye.x), y: lm.right_eye.y };
      const le = { x: mirrorX(lm.left_eye.x), y: lm.left_eye.y };
      const nose = { x: mirrorX(lm.nose_tip.x), y: lm.nose_tip.y };
      const mr = { x: mirrorX(lm.mouth_right.x), y: lm.mouth_right.y };
      const ml = { x: mirrorX(lm.mouth_left.x), y: lm.mouth_left.y };

      const foreheadL = { x: boxX + boxW * 0.7, y: boxY + boxH * 0.1 };
      const foreheadR = { x: boxX + boxW * 0.3, y: boxY + boxH * 0.1 };
      const foreheadMid = { x: boxX + boxW * 0.5, y: boxY + boxH * 0.05 };
      const templeL = { x: boxX + boxW * 0.92, y: boxY + boxH * 0.28 };
      const templeR = { x: boxX + boxW * 0.08, y: boxY + boxH * 0.28 };
      const cheekL = { x: boxX + boxW * 0.88, y: boxY + boxH * 0.62 };
      const cheekR = { x: boxX + boxW * 0.12, y: boxY + boxH * 0.62 };
      const jawL = { x: boxX + boxW * 0.75, y: boxY + boxH * 0.9 };
      const jawR = { x: boxX + boxW * 0.25, y: boxY + boxH * 0.9 };
      const chin = { x: boxX + boxW * 0.5, y: boxY + boxH * 0.98 };
      const noseBridge = { x: (re.x + le.x) / 2, y: (re.y + le.y) / 2 - boxH * 0.05 };

      const meshLines = [
        [foreheadMid, foreheadL], [foreheadMid, foreheadR],
        [foreheadL, templeL], [foreheadR, templeR],
        [templeL, cheekL], [templeR, cheekR],
        [cheekL, jawL], [cheekR, jawR],
        [jawL, chin], [jawR, chin],
        [foreheadL, le], [foreheadR, re], [foreheadMid, noseBridge],
        [templeL, le], [templeR, re],
        [re, le], [re, noseBridge], [le, noseBridge],
        [noseBridge, nose], [re, nose], [le, nose],
        [cheekL, ml], [cheekR, mr],
        [cheekL, nose], [cheekR, nose],
        [nose, mr], [nose, ml],
        [mr, ml], [mr, jawR], [ml, jawL], [mr, chin], [ml, chin],
      ];

      ctx.strokeStyle = blockerText
        ? 'rgba(245, 158, 11, 0.35)'
        : isTargetMet
        ? 'rgba(16, 185, 129, 0.45)'
        : 'rgba(56, 189, 248, 0.38)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (const [p1, p2] of meshLines) {
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
      }
      ctx.stroke();

      const keyNodes = [re, le, nose, mr, ml];
      ctx.fillStyle = accentHex;
      for (const node of keyNodes) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, 2.6, 0, 2 * Math.PI);
        ctx.fill();
      }
    }

    // Precision corner brackets around face
    const cornerLength = Math.min(boxW, boxH) * 0.16;
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 2.25;
    ctx.beginPath();
    ctx.moveTo(boxX, boxY + cornerLength); ctx.lineTo(boxX, boxY); ctx.lineTo(boxX + cornerLength, boxY);
    ctx.moveTo(boxX + boxW - cornerLength, boxY); ctx.lineTo(boxX + boxW, boxY); ctx.lineTo(boxX + boxW, boxY + cornerLength);
    ctx.moveTo(boxX + boxW, boxY + boxH - cornerLength); ctx.lineTo(boxX + boxW, boxY + boxH); ctx.lineTo(boxX + boxW - cornerLength, boxY + boxH);
    ctx.moveTo(boxX + cornerLength, boxY + boxH); ctx.lineTo(boxX, boxY + boxH); ctx.lineTo(boxX, boxY + boxH - cornerLength);
    ctx.stroke();

    ctx.restore();
  };

  const triggerCaptureCurrentAngle = useCallback(() => {
    if (!videoRef.current || isCapturingRef.current) return;
    isCapturingRef.current = true;
    lastCaptureTimeRef.current = Date.now();
    holdCounterRef.current = 0;

    const currentStepIndex = activeStepRef.current;
    if (currentStepIndex === 0) {
      baselinePoseRef.current = {
        pitch: Math.max(-8, Math.min(18, latestRawPoseRef.current.pitch)),
        eyeRelY: latestRawPoseRef.current.eyeRelY,
        calibrated: true,
      };
    }
    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      isCapturingRef.current = false;
      return;
    }

    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob((blob) => {
      if (!blob) {
        isCapturingRef.current = false;
        return;
      }
      const angleKey = ANGLES_CONFIG[currentStepIndex].key;
      const previewUrl = registerBlobUrl(blob);

      setCapturedImages((prev) => ({
        ...prev,
        [angleKey]: { blob, previewUrl },
      }));
      setRejectedAngles((prev) => {
        if (!prev[angleKey]) return prev;
        const next = { ...prev };
        delete next[angleKey];
        return next;
      });
      setDuplicateInfo(null);

      setStepSuccessFlash(ANGLES_CONFIG[currentStepIndex].label);
      setIsStepTransitioning(true);
      isStepTransitioningRef.current = true;

      setTimeout(() => {
        setStepSuccessFlash(null);
        setIsStepTransitioning(false);
        isStepTransitioningRef.current = false;
        isCapturingRef.current = false;
        lastCaptureTimeRef.current = Date.now();

        if (currentStepIndex < 4) {
          const nextStep = currentStepIndex + 1;
          activeStepRef.current = nextStep;
          setActiveStep(nextStep);
        }
      }, 950);
    }, 'image/jpeg', 0.95);
  }, [registerBlobUrl]);

  const handle3DAngleAutoCapture = (data: any) => {
    if (!autoScanEnabledRef.current || isCapturingRef.current || isStepTransitioningRef.current) return;
    if (!initialWarmupRef.current) {
      holdCounterRef.current = 0;
      return;
    }

    if (!data || !data.face_detected || !data.pose) {
      noFaceFramesRef.current++;
      if (noFaceFramesRef.current >= 4) {
        holdCounterRef.current = 0;
      } else {
        holdCounterRef.current = Math.max(0, holdCounterRef.current - 1);
      }
      return;
    }
    noFaceFramesRef.current = 0;

    const qualityFail = kycPolicyRef.current.strictQualityCheck && data.quality?.valid === false;
    const occlusionFail = kycPolicyRef.current.rejectOcclusion && data.occlusion?.face_occluded;
    const multiFaceFail = Number(data.num_faces || 1) > 1;
    if (qualityFail || occlusionFail || multiFaceFail) {
      holdCounterRef.current = Math.max(0, holdCounterRef.current - 1);
      return;
    }

    if (Date.now() - lastCaptureTimeRef.current < 900) {
      holdCounterRef.current = 0;
      return;
    }

    const currentStepIndex = activeStepRef.current;
    const pose = data.pose.pose || '';
    const yawDeg = Number(data.pose?.yaw_deg ?? 0);
    const rawPitchDeg = Number(data.pose?.pitch_deg ?? 0);
    const eyeRelY = computeEyeRelY(data);

    let pitchDeg = baselinePoseRef.current.calibrated
      ? Number((rawPitchDeg - baselinePoseRef.current.pitch).toFixed(1))
      : rawPitchDeg;

    const eyeDropDown =
      eyeRelY !== null &&
      (baselinePoseRef.current.eyeRelY !== null
        ? eyeRelY - baselinePoseRef.current.eyeRelY >= 0.045
        : eyeRelY >= 0.455);

    if (currentStepIndex === 4 && eyeDropDown && pitchDeg > -4.0 && rawPitchDeg <= 10.0) {
      pitchDeg = Math.min(pitchDeg, Number((-4.0 - Math.max(0, (eyeRelY! - 0.44) * 60)).toFixed(1)));
    }

    if (checkAngleTargetMet(currentStepIndex, pose, yawDeg, pitchDeg)) {
      holdCounterRef.current++;
      const reqFrames = Math.max(2, requiredHoldFramesRef.current || REQUIRED_HOLD_FRAMES);
      if (holdCounterRef.current >= reqFrames) {
        lastCaptureTimeRef.current = Date.now();
        holdCounterRef.current = 0;
        triggerCaptureCurrentAngle();
      }
    } else {
      holdCounterRef.current = Math.max(0, holdCounterRef.current - 1);
    }
  };

  const startProcessingLoop = (signal: AbortSignal) => {
    let isProcessing = false;
    let retryMs = 1000;

    const loop = async () => {
      if (signal.aborted) return;
      if (!videoRef.current || !canvasRef.current || !overlayCanvasRef.current) {
        animationFrameRef.current = requestAnimationFrame(loop);
        return;
      }

      const video = videoRef.current;
      const canvas = canvasRef.current;
      const overlay = overlayCanvasRef.current;

      if (video.readyState >= 2 && video.videoWidth > 0) {
        if (overlay.width !== video.videoWidth || overlay.height !== video.videoHeight) {
          overlay.width = video.videoWidth;
          overlay.height = video.videoHeight;
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }

        if (!isProcessing && !document.hidden && Date.now() >= nextPoseAt.current) {
          isProcessing = true;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            canvas.toBlob(
              async (blob) => {
                if (!blob || signal.aborted || document.hidden) {
                  isProcessing = false;
                  return;
                }
                try {
                  let data: any = null;
                  try {
                    const formData = new FormData();
                    formData.append('image', blob, 'frame.jpg');
                    // Leave room for other API calls under the shared 300/min limit.
                    nextPoseAt.current = Date.now() + 400;
                    const res = await apiClient.post('/face/detect-pose', formData, {
                      signal,
                      headers: { 'Content-Type': 'multipart/form-data' },
                      timeout: 8000,
                    });
                    if (signal.aborted) return;
                    retryMs = 1000;
                    if (res.data) {
                      data = res.data;
                    }
                  } catch (err: any) {
                    if (signal.aborted) return;
                    const limited = err.response?.status === 429;
                    const seconds = Number(err.response?.headers?.['retry-after']);
                    const delay = limited
                      ? (Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 60000)
                      : retryMs;
                    retryMs = Math.min(30000, retryMs * 2);
                    nextPoseAt.current = Date.now() + Math.max(1000, delay);
                    holdCounterRef.current = 0;
                    setFps(0);
                    overlay.getContext('2d')?.clearRect(0, 0, overlay.width, overlay.height);
                    setFaceInFrame(false);
                    const notice = limited
                      ? 'Đạt giới hạn quét. Hệ thống sẽ tự thử lại.'
                      : 'Kết nối bị gián đoạn. Đang thử lại…';
                    setCurrentDetectedPose('Tạm dừng quét');
                    setLiveMetrics({ ...INITIAL_LIVE_METRICS, blockerText: notice });
                    setTelemetry(prev => ({ ...prev, isTargetMet: false, progress: 0, guidanceText: notice }));
                    return;
                  }

                  if (!data || !data.face_detected) {
                    data = generateClientBiometricHUD(video.videoWidth, video.videoHeight);
                  }

                  fpsRef.current.count++;
                  const now = performance.now();
                  if (now - fpsRef.current.lastTime >= 1000) {
                    setFps(fpsRef.current.count);
                    fpsRef.current.count = 0;
                    fpsRef.current.lastTime = now;
                  }

                  drawFaceIDHUD(data, overlay);
                  if (autoScanEnabledRef.current) {
                    handle3DAngleAutoCapture(data);
                  }
                } catch (err) {
                  console.error(err);
                } finally {
                  isProcessing = false;
                }
              },
              'image/jpeg',
              0.85
            );
          } else {
            isProcessing = false;
          }
        }
      }

      animationFrameRef.current = requestAnimationFrame(loop);
    };

    animationFrameRef.current = requestAnimationFrame(loop);
  };

  const startCamera = async () => {
    stopCamera();
    const controller = new AbortController();
    cameraController.current = controller;
    const { signal } = controller;
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Trình duyệt không hỗ trợ truy cập Camera.');
      }
      const targetFps = Math.max(5, Math.min(30, Number(webcamFpsRef.current || 15)));
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 640 },
            height: { ideal: 480 },
            frameRate: { ideal: targetFps, max: Math.max(targetFps, 15) },
            facingMode: 'user',
          },
        });
      } catch {
        if (signal.aborted) return;
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        });
      }
      if (signal.aborted) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => {});
        setIsCameraActive(true);
        setErrorMsg('');
      }

      const warmupSec = Math.max(0, Math.min(5, Number(warmupSecondsRef.current ?? 2)));
      if (warmupTimerRef.current) clearTimeout(warmupTimerRef.current);
      if (warmupSec === 0) {
        initialWarmupRef.current = true;
        setInitialWarmupSeconds(0);
      } else {
        initialWarmupRef.current = false;
        setInitialWarmupSeconds(warmupSec);
        const totalMs = warmupSec * 1000;
        if (warmupSec > 1) {
          setTimeout(() => {
            if (!signal.aborted) setInitialWarmupSeconds((v) => Math.max(1, v - 1));
          }, Math.round(totalMs / 2));
        }
        warmupTimerRef.current = setTimeout(() => {
          initialWarmupRef.current = true;
          setInitialWarmupSeconds(0);
        }, totalMs);
      }

      startProcessingLoop(signal);
    } catch (err: any) {
      if (signal.aborted) return;
      console.error('Camera error:', err);
      setErrorMsg('Không thể mở Camera: ' + err.message + '. Bạn có thể dùng tab "Tải Ảnh Lên".');
      setIsCameraActive(false);
    }
  };

  useEffect(() => {
    if (isOpen && tabMode === 'camera') {
      startCamera();
    } else {
      stopCamera();
    }
    return () => stopCamera();
  }, [isOpen, tabMode]);

  // Keyboard shortcuts: Esc to close, Space to manual-capture when not focused on a control
  useEffect(() => {
    if (!isOpen || isDeleteConfirmOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleCloseModal();
        return;
      }
      if (e.code === 'Space' && tabMode === 'camera' && isCameraActive) {
        const tag = (document.activeElement?.tagName || '').toUpperCase();
        if (!['BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'A'].includes(tag)) {
          e.preventDefault();
          triggerCaptureCurrentAngle();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isDeleteConfirmOpen, tabMode, isCameraActive, handleCloseModal, triggerCaptureCurrentAngle]);

  const handleManualUpload = (key: string, file: File | null) => {
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      toast.error('Tệp ảnh vượt quá 15 MB. Vui lòng chọn ảnh nhẹ hơn.');
      return;
    }
    if (!file.type.startsWith('image/')) {
      toast.error('Vui lòng chỉ chọn tệp hình ảnh hợp lệ (JPG, PNG, WEBP).');
      return;
    }
    const previewUrl = registerBlobUrl(file);
    setCapturedImages((prev) => ({
      ...prev,
      [key]: { blob: file, previewUrl },
    }));
    setRejectedAngles((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setDuplicateInfo(null);
    setErrorMsg('');
  };

  const handleClearAngle = (key: string) => {
    setCapturedImages((prev) => ({ ...prev, [key]: null }));
    setRejectedAngles((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleSaveAllAngles = async () => {
    const validCount = Object.values(capturedImages).filter(Boolean).length;
    if (kycPolicy.requireStraightAngle && !capturedImages.straight) {
      const msg = 'Bắt buộc phải có ảnh góc 1. Chính Diện (straight) trước khi lưu hồ sơ.';
      setErrorMsg(msg);
      toast.error(msg);
      setActiveStep(0);
      return;
    }
    if (validCount < kycPolicy.minRequiredAngles) {
      const msg = `Chưa đủ số góc bắt buộc (${validCount}/${kycPolicy.minRequiredAngles} góc). Vui lòng thu thập thêm các góc còn thiếu.`;
      setErrorMsg(msg);
      toast.error(msg);
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    setSuccessMsg('');
    setRejectedAngles({});
    setDuplicateInfo(null);

    try {
      const formData = new FormData();
      formData.append('employee_id', currentEmployee._id || currentEmployee.email);
      if (currentEmployee.fullName) formData.append('full_name', currentEmployee.fullName);
      if (currentEmployee.department) formData.append('department', currentEmployee.department);
      formData.append('check_quality', kycPolicy.strictQualityCheck ? 'true' : 'false');

      for (const [key, item] of Object.entries(capturedImages)) {
        if (!item) continue;
        if (item.blob) {
          formData.append(`image_${key}`, item.blob, `${key}.jpg`);
        } else if (item.existingUrl) {
          formData.append(`image_${key}`, item.existingUrl);
        }
      }

      const res = await apiClient.post('/face/enroll-multi-angle', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      if (res.data?.success) {
        setSuccessMsg(res.data.message || 'Đã lưu hồ sơ khuôn mặt đạt chuẩn vào hệ thống!');
        toast.success(`Đã lưu vector khuôn mặt cho ${currentEmployee.fullName}!`);
        setTimeout(() => {
          stopCamera();
          if (onSuccess) onSuccess('register');
          onClose();
        }, 1200);
      } else {
        throw new Error(res.data?.message || 'Lỗi khi lưu dữ liệu khuôn mặt.');
      }
    } catch (err: any) {
      console.error(err);
      const data = err.response?.data || {};
      if (data.rejectedAngles && typeof data.rejectedAngles === 'object') {
        setRejectedAngles(data.rejectedAngles);
        const firstBadKey = Object.keys(data.rejectedAngles)[0];
        const badIdx = ANGLES_CONFIG.findIndex((a) => a.key === firstBadKey);
        if (badIdx >= 0) setActiveStep(badIdx);
      }
      if (data.duplicateOf) {
        setDuplicateInfo(data.duplicateOf);
      }
      const detailReasons =
        Array.isArray(data.reasons) && data.reasons.length > 0 ? data.reasons.slice(0, 3).join(' | ') : '';
      const msg = detailReasons
        ? `${data.message || 'Hồ sơ chưa đạt chuẩn'} (${detailReasons})`
        : data.message || err.message || 'Lỗi kết nối máy chủ.';
      setErrorMsg(msg);
      toast.error(data.message || err.message || 'Hồ sơ khuôn mặt chưa đạt chuẩn!', { duration: 5000 });
    } finally {
      setSubmitting(false);
    }
  };

  const executeDeleteFace = async () => {
    const targetId =
      (currentEmployee as any)?.userId?._id ||
      (currentEmployee as any)?.userId ||
      currentEmployee?._id;
    if (!targetId) return;
    try {
      setDeleting(true);
      const res = await apiClient.delete(`/users/${targetId}/face`);
      try {
        await apiClient.delete(`/face/faces/${targetId}`);
      } catch {
        // ignore fallback vector cleanup
      }

      if (res.data?.success) {
        setCapturedImages({ straight: null, left: null, right: null, up: null, down: null });
        toast.success(`Đã xóa dữ liệu khuôn mặt của ${currentEmployee.fullName}`);
        setIsDeleteConfirmOpen(false);
        stopCamera();
        if (onSuccess) onSuccess('delete');
        onClose();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Không thể xóa dữ liệu khuôn mặt');
    } finally {
      setDeleting(false);
    }
  };

  if (!isOpen || !currentEmployee) return null;

  const capturedCount = Object.values(capturedImages).filter(Boolean).length;
  const hasStraightCaptured = Boolean(capturedImages.straight);
  const meetsSaveRequirement =
    capturedCount >= kycPolicy.minRequiredAngles && (!kycPolicy.requireStraightAngle || hasStraightCaptured);
  const isAlreadyRegistered = Boolean(
    currentEmployee.isFaceRegistered ||
      currentEmployee.isFaceKyc ||
      currentEmployee.facePhoto ||
      currentEmployee.userId?.isFaceRegistered ||
      (Array.isArray(currentEmployee.faceEmbedding) && currentEmployee.faceEmbedding.length > 0)
  );
  const effectiveConsentAccepted = isAlreadyRegistered || biometricConsentAccepted;
  const canSubmitProfile = meetsSaveRequirement && effectiveConsentAccepted;
  const displayName = currentEmployee.fullName || currentEmployee.name || 'Người dùng';
  const displayInitial = displayName.trim().charAt(0).toUpperCase() || 'U';

  // Geometric oval progress circumference (rx=86, ry=112 -> approx Ramanujan perimeter ~626)
  const ovalPerimeter = 626;
  const ovalDashOffset = ovalPerimeter * (1 - (telemetry.isTargetMet ? telemetry.progress : 0) / 100);

  // Compass dot offset (-yaw mirrored so turning right in mirror pushes dot right visually)
  const compassX = Math.max(-28, Math.min(28, -(telemetry.yaw / 35) * 28));
  const compassY = Math.max(-28, Math.min(28, -(telemetry.pitch / 35) * 28));

  const statusTone = liveMetrics.blockerText
    ? 'warn'
    : isStepTransitioning
    ? 'success'
    : telemetry.isTargetMet
    ? 'success'
    : 'neutral';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="face-reg-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/75"
    >
      <div className="bg-[var(--color-paper-2)] text-[var(--color-ink)] w-full max-w-5xl rounded-2xl border border-[var(--color-rule)] shadow-2xl max-h-[95vh] flex flex-col overflow-hidden">
        {/* ── 1. HEADER BAR ── */}
        <header className="px-5 py-3.5 border-b border-[var(--color-rule)] bg-[var(--color-paper)] flex items-center justify-between gap-4 flex-wrap shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[var(--color-electric)]/12 border border-[var(--color-electric)]/25 text-[var(--color-azure)] font-bold text-sm flex items-center justify-center shrink-0">
              {displayInitial}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 id="face-reg-modal-title" className="text-base sm:text-lg font-bold tracking-tight text-[var(--color-ink)]">
                  Đăng ký Khuôn mặt 5 Góc
                </h2>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                    isAlreadyRegistered
                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                      : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25'
                  }`}
                >
                  {isAlreadyRegistered ? 'Đã có hồ sơ' : 'Chưa đăng ký'}
                </span>
              </div>
              <p className="text-xs text-[var(--color-muted)] truncate mt-0.5">
                <span className="font-semibold text-[var(--color-ink-2)]">{displayName}</span>
                {currentEmployee.code ? ` · Mã: ${currentEmployee.code}` : ''}
                {currentEmployee.email ? ` · ${currentEmployee.email}` : ''}
                {currentEmployee.department ? ` · ${currentEmployee.department}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div
              role="tablist"
              aria-label="Phương thức thu thập khuôn mặt"
              className="inline-flex p-1 rounded-xl bg-[var(--color-paper-3)] border border-[var(--color-rule)]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tabMode === 'camera'}
                onClick={() => setTabMode('camera')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus)] ${
                  tabMode === 'camera'
                    ? 'bg-[var(--color-paper-2)] text-[var(--color-ink)] shadow-xs'
                    : 'text-[var(--color-muted)] hover:text-[var(--color-ink)]'
                }`}
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Quét Camera</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tabMode === 'upload'}
                onClick={() => setTabMode('upload')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus)] ${
                  tabMode === 'upload'
                    ? 'bg-[var(--color-paper-2)] text-[var(--color-ink)] shadow-xs'
                    : 'text-[var(--color-muted)] hover:text-[var(--color-ink)]'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Tải Ảnh Lên</span>
              </button>
            </div>

            <button
              type="button"
              aria-label="Đóng hộp thoại đăng ký khuôn mặt"
              onClick={handleCloseModal}
              className="w-9 h-9 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] hover:bg-[var(--color-paper-3)] text-[var(--color-muted)] hover:text-[var(--color-ink)] flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* ── 2. SCROLLABLE BODY ── */}
        <div className="p-5 overflow-y-auto custom-scrollbar space-y-4 flex-1">
          {/* Status Alerts */}
          {(errorMsg || duplicateInfo) && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold leading-relaxed">{errorMsg}</p>
                {duplicateInfo && (
                  <p className="text-[11px] opacity-90">
                    Hồ sơ đang giữ khuôn mặt này: <strong>{duplicateInfo.full_name}</strong> ({duplicateInfo.employee_id}) — độ tương đồng{' '}
                    <span className="font-mono font-bold">{Math.round((duplicateInfo.similarity || 0) * 100)}%</span>.
                  </p>
                )}
              </div>
            </div>
          )}

          {successMsg && (
            <div
              role="status"
              className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* MODE 1: CAMERA WORKSTATION */}
          {tabMode === 'camera' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-[1.38fr_1fr] gap-4 items-stretch">
                {/* LEFT: Biometric Viewfinder */}
                <div className="relative aspect-[4/3] min-h-[320px] rounded-2xl overflow-hidden bg-slate-950 border border-[var(--color-rule)] flex items-center justify-center">
                  <video
                    ref={videoRef}
                    className="w-full h-full object-cover scale-x-[-1]"
                    playsInline
                    muted
                    autoPlay
                  />
                  <canvas
                    ref={overlayCanvasRef}
                    className="absolute inset-0 w-full h-full pointer-events-none"
                  />
                  <canvas ref={canvasRef} className="hidden" />

                  {/* SVG Biometric Oval Reticle & Progress Arc */}
                  {isCameraActive && (
                    <svg
                      viewBox="0 0 400 300"
                      aria-hidden="true"
                      className="absolute inset-0 w-full h-full pointer-events-none z-10"
                      preserveAspectRatio="xMidYMid slice"
                    >
                      <defs>
                        <mask id="eg-kyc-oval-mask">
                          <rect width="400" height="300" fill="white" />
                          <ellipse cx="200" cy="148" rx="86" ry="112" fill="black" />
                        </mask>
                      </defs>
                      <rect
                        width="400"
                        height="300"
                        fill="rgba(7, 8, 20, 0.36)"
                        mask="url(#eg-kyc-oval-mask)"
                      />
                      <ellipse
                        cx="200"
                        cy="148"
                        rx="86"
                        ry="112"
                        fill="none"
                        stroke="rgba(255, 255, 255, 0.25)"
                        strokeWidth="2"
                        strokeDasharray="6 5"
                      />
                      <ellipse
                        cx="200"
                        cy="148"
                        rx="86"
                        ry="112"
                        fill="none"
                        stroke={statusTone === 'warn' ? '#f59e0b' : '#10b981'}
                        strokeWidth="4"
                        strokeLinecap="round"
                        strokeDasharray={ovalPerimeter}
                        strokeDashoffset={ovalDashOffset}
                        style={{ transition: 'stroke-dashoffset 140ms linear, stroke 150ms ease' }}
                      />
                    </svg>
                  )}

                  {/* Top Single Guidance Pill */}
                  <div className="absolute top-3 left-3 right-3 flex justify-center pointer-events-none z-20">
                    <div
                      className={`px-3.5 py-1.5 rounded-full text-xs font-semibold flex items-center gap-2 border max-w-full truncate ${
                        initialWarmupSeconds > 0 || statusTone === 'warn'
                          ? 'bg-amber-950/95 border-amber-400/70 text-amber-100'
                          : statusTone === 'success'
                          ? 'bg-emerald-950/95 border-emerald-400/70 text-emerald-100'
                          : 'bg-slate-950/90 border-white/20 text-white'
                      }`}
                    >
                      {statusTone === 'warn' ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                      ) : statusTone === 'success' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                      ) : (
                        <currentAngleObj.icon className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                      )}
                      <span className="truncate tabular-nums">
                        {initialWarmupSeconds > 0
                          ? `Chuẩn bị tư thế thẳng (sẵn sàng sau ${initialWarmupSeconds}s)...`
                          : isStepTransitioning
                          ? 'Đã thu thập xong góc này — chuyển góc tiếp theo...'
                          : telemetry.guidanceText || currentAngleObj.instruction}
                      </span>
                    </div>
                  </div>

                  {/* Step Capture Confirmation Overlay */}
                  {stepSuccessFlash && (
                    <div className="absolute inset-0 bg-emerald-950/45 flex flex-col items-center justify-center z-30 pointer-events-none">
                      <div className="w-14 h-14 rounded-full bg-emerald-500 text-white flex items-center justify-center shadow-lg mb-2">
                        <Check className="w-8 h-8 stroke-[3]" />
                      </div>
                      <div className="px-4 py-1.5 rounded-full bg-slate-950/95 border border-emerald-400/70 text-white text-xs font-bold">
                        Đã chụp: <span className="text-emerald-300">{stepSuccessFlash}</span>
                      </div>
                    </div>
                  )}

                  {/* Camera Off / Permission Error Overlay */}
                  {!isCameraActive && (
                    <div className="absolute inset-0 bg-slate-950/92 flex flex-col items-center justify-center p-6 text-center z-30 space-y-3">
                      <div className="w-12 h-12 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-300">
                        <Camera className="w-6 h-6" />
                      </div>
                      <div className="space-y-1 max-w-xs">
                        <p className="text-sm font-bold text-white">Camera chưa sẵn sàng</p>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Hãy cấp quyền webcam cho trình duyệt hoặc chuyển sang tab Tải Ảnh Lên.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={startCamera}
                          className="eg-btn-gradient px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Thử bật lại Camera</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setTabMode('upload')}
                          className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 text-xs font-semibold cursor-pointer"
                        >
                          Tải Ảnh Lên
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Bottom Control Bar inside Viewfinder */}
                  <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 z-20">
                    <div className="flex items-center gap-1.5">
                      <span className="px-2.5 py-1 rounded-lg bg-slate-950/90 border border-white/15 text-[11px] font-mono tabular-nums text-slate-200">
                        {fps} FPS
                      </span>
                      <span
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                          faceInFrame
                            ? telemetry.isTargetMet
                              ? 'bg-emerald-950/90 border-emerald-500/50 text-emerald-200'
                              : 'bg-slate-950/90 border-white/15 text-slate-200'
                            : 'bg-rose-950/90 border-rose-500/50 text-rose-200'
                        }`}
                      >
                        {currentDetectedPose}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-pressed={showMesh}
                        onClick={() => setShowMesh((v) => !v)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                          showMesh
                            ? 'bg-[var(--color-electric)]/90 border-[var(--color-azure)] text-white'
                            : 'bg-slate-950/85 border-white/15 text-slate-300 hover:text-white'
                        }`}
                      >
                        Lưới 3D
                      </button>
                      <button
                        type="button"
                        aria-pressed={autoScanEnabled}
                        onClick={() => setAutoScanEnabled((v) => !v)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                          autoScanEnabled
                            ? 'bg-emerald-600/90 border-emerald-400 text-white'
                            : 'bg-slate-950/85 border-white/15 text-slate-300 hover:text-white'
                        }`}
                      >
                        Tự chụp: {autoScanEnabled ? 'Bật' : 'Tắt'}
                      </button>
                    </div>
                  </div>
                </div>

                {/* RIGHT: Guidance, Head-Pose Compass & Live Sensor Checks */}
                <div className="flex flex-col justify-between gap-3 bg-[var(--color-paper-3)] border border-[var(--color-rule)] rounded-2xl p-4">
                  {/* Angle Header + Head-Pose Compass */}
                  <div className="flex items-start justify-between gap-3 pb-3 border-b border-[var(--color-rule)]">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-md bg-[var(--color-electric)]/12 text-[var(--color-royal)] dark:text-[var(--color-azure)] text-[11px] font-mono font-bold tabular-nums">
                          Góc {activeStep + 1}/5
                        </span>
                        {currentAngleObj.key === 'straight' && kycPolicy.requireStraightAngle && (
                          <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                            Bắt buộc
                          </span>
                        )}
                      </div>
                      <h3 className="text-base font-bold text-[var(--color-ink)] flex items-center gap-1.5">
                        <currentAngleObj.icon className="w-4 h-4 text-[var(--color-azure)] shrink-0" />
                        <span>{currentAngleObj.shortLabel}</span>
                      </h3>
                      <p className="text-xs text-[var(--color-ink-2)] leading-relaxed">{currentAngleObj.tip}</p>
                    </div>

                    {/* Geometric 2D Head-Pose Target Reticle */}
                    <div className="shrink-0 flex flex-col items-center gap-1">
                      <svg
                        viewBox="0 0 80 80"
                        className="w-20 h-20 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)]"
                        aria-label="La bàn góc đầu 3D"
                      >
                        <line x1="40" y1="8" x2="40" y2="72" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1" />
                        <line x1="8" y1="40" x2="72" y2="40" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1" />
                        <circle cx="40" cy="40" r="24" fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1" strokeDasharray="3 3" />
                        <circle cx="40" cy="40" r="6" fill="none" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.2" />
                        <circle
                          cx={40 + compassX}
                          cy={40 + compassY}
                          r="5"
                          fill={statusTone === 'warn' ? '#f59e0b' : telemetry.isTargetMet ? '#10b981' : '#3781fc'}
                        />
                      </svg>
                      <span className="text-[10px] font-mono tabular-nums text-[var(--color-muted)]">
                        Y:{telemetry.yaw > 0 ? `+${telemetry.yaw}` : telemetry.yaw}° P:{telemetry.pitch > 0 ? `+${telemetry.pitch}` : telemetry.pitch}°
                      </span>
                    </div>
                  </div>

                  {/* Live Pre-Flight Sensor Checks */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--color-muted)]">
                      <span>Kiểm tra điều kiện khung hình</span>
                      {liveMetrics.faceDetected && liveMetrics.brightness !== null && (
                        <span className="font-mono tabular-nums">
                          Sáng {Math.round(liveMetrics.brightness)} · Nét {liveMetrics.blurScore?.toFixed(1) ?? '—'}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="px-2.5 py-2 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-[var(--color-ink-2)] truncate">
                          <Sun className="w-3.5 h-3.5 shrink-0 text-amber-500" />
                          <span>Ánh sáng</span>
                        </span>
                        <span
                          className={`text-[11px] font-semibold shrink-0 ${
                            !liveMetrics.faceDetected
                              ? 'text-[var(--color-muted)]'
                              : liveMetrics.qualityReason.includes('LIGHTING_')
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {!liveMetrics.faceDetected
                            ? 'Chờ mặt'
                            : liveMetrics.qualityReason.includes('LIGHTING_UNEVEN')
                            ? 'Lệch sáng'
                            : liveMetrics.qualityReason.includes('LIGHTING_')
                            ? 'Chưa đạt'
                            : 'Đạt chuẩn'}
                        </span>
                      </div>

                      <div className="px-2.5 py-2 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-[var(--color-ink-2)] truncate">
                          <Sparkles className="w-3.5 h-3.5 shrink-0 text-[var(--color-azure)]" />
                          <span>Độ nét</span>
                        </span>
                        <span
                          className={`text-[11px] font-semibold shrink-0 ${
                            !liveMetrics.faceDetected
                              ? 'text-[var(--color-muted)]'
                              : liveMetrics.qualityReason.includes('IMAGE_BLURRY') || liveMetrics.qualityReason.includes('FACE_TOO_')
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {!liveMetrics.faceDetected
                            ? 'Chờ mặt'
                            : liveMetrics.qualityReason.includes('IMAGE_BLURRY')
                            ? 'Bị mờ'
                            : liveMetrics.qualityReason.includes('FACE_TOO_')
                            ? 'Quá nhỏ'
                            : 'Rõ nét'}
                        </span>
                      </div>

                      <div className="px-2.5 py-2 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-[var(--color-ink-2)] truncate">
                          <Eye className="w-3.5 h-3.5 shrink-0 text-emerald-500" />
                          <span>Che mặt</span>
                        </span>
                        <span
                          className={`text-[11px] font-semibold shrink-0 ${
                            !liveMetrics.faceDetected
                              ? 'text-[var(--color-muted)]'
                              : liveMetrics.occluded
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {!liveMetrics.faceDetected ? 'Chờ mặt' : liveMetrics.occluded ? 'Bị che' : 'Không che'}
                        </span>
                      </div>

                      <div className="px-2.5 py-2 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-[var(--color-ink-2)] truncate">
                          <Users className="w-3.5 h-3.5 shrink-0 text-[var(--color-azure)]" />
                          <span>Số người</span>
                        </span>
                        <span
                          className={`text-[11px] font-semibold shrink-0 ${
                            !liveMetrics.faceDetected
                              ? 'text-[var(--color-muted)]'
                              : liveMetrics.numFaces > 1
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {!liveMetrics.faceDetected
                            ? '0 người'
                            : liveMetrics.numFaces > 1
                            ? `${liveMetrics.numFaces} người`
                            : '1 người'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Manual Capture & Step Navigation */}
                  <div className="space-y-2 pt-1">
                    <button
                      type="button"
                      onClick={triggerCaptureCurrentAngle}
                      disabled={!isCameraActive}
                      className="w-full py-2.5 px-4 eg-btn-gradient disabled:opacity-45 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus)]"
                    >
                      <Camera className="w-4 h-4" />
                      <span>
                        {capturedImages[currentAngleObj.key] ? 'Chụp Lại Góc Này (Phím Space)' : 'Chụp Ngay (Phím Space)'}
                      </span>
                    </button>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={activeStep === 0}
                        onClick={() => setActiveStep((s) => Math.max(0, s - 1))}
                        className="eg-glass-pill py-2 px-3 text-xs font-semibold flex items-center justify-center gap-1 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>Góc trước</span>
                      </button>
                      <button
                        type="button"
                        disabled={activeStep === 4}
                        onClick={() => setActiveStep((s) => Math.min(4, s + 1))}
                        className="eg-glass-pill py-2 px-3 text-xs font-semibold flex items-center justify-center gap-1 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                      >
                        <span>Góc tiếp</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* 5-Angle Filmstrip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                {ANGLES_CONFIG.map((ang, idx) => {
                  const Icon = ang.icon;
                  const item = capturedImages[ang.key];
                  const isActive = activeStep === idx;
                  const hasRejection = Boolean(rejectedAngles[ang.key]?.length);

                  return (
                    <div
                      key={ang.key}
                      className={`relative rounded-xl border p-2 transition-colors ${
                        hasRejection
                          ? 'border-rose-500/70 bg-rose-500/8'
                          : isActive
                          ? 'border-[var(--color-electric)] bg-[var(--color-electric)]/8'
                          : item
                          ? 'border-emerald-500/45 bg-emerald-500/6'
                          : 'border-[var(--color-rule)] bg-[var(--color-paper-3)]'
                      }`}
                    >
                      <button
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => setActiveStep(idx)}
                        className="w-full text-left flex items-center gap-2.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus)] rounded-lg"
                      >
                        {item ? (
                          <img
                            src={item.previewUrl}
                            alt={ang.label}
                            className="w-11 h-11 rounded-lg object-cover border border-[var(--color-rule)] shrink-0"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-lg border border-dashed border-[var(--color-rule)] bg-[var(--color-paper-2)] flex items-center justify-center text-[var(--color-muted)] shrink-0">
                            <Icon className="w-4 h-4" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-[var(--color-ink)] truncate">{ang.shortLabel}</p>
                          <p
                            className={`text-[11px] font-medium truncate ${
                              hasRejection
                                ? 'text-rose-600 dark:text-rose-400'
                                : item
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : ang.key === 'straight' && kycPolicy.requireStraightAngle
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-[var(--color-muted)]'
                            }`}
                          >
                            {hasRejection
                              ? 'Cần chụp lại'
                              : item
                              ? 'Đã thu thập'
                              : ang.key === 'straight' && kycPolicy.requireStraightAngle
                              ? 'Bắt buộc'
                              : 'Chưa có'}
                          </p>
                        </div>
                      </button>

                      {item && (
                        <button
                          type="button"
                          aria-label={`Xóa ảnh góc ${ang.shortLabel}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleClearAngle(ang.key);
                            setActiveStep(idx);
                          }}
                          className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-muted)] hover:text-rose-600 flex items-center justify-center shadow-xs cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* MODE 2: DRAG & DROP / MANUAL UPLOAD */}
          {tabMode === 'upload' && (
            <div className="space-y-4">
              <div className="p-3 rounded-xl bg-[var(--color-paper-3)] border border-[var(--color-rule)] text-xs text-[var(--color-ink-2)] flex items-center justify-between flex-wrap gap-2">
                <span className="flex items-center gap-2">
                  <ScanFace className="w-4 h-4 text-[var(--color-azure)] shrink-0" />
                  <span>
                    Ảnh tải lên sẽ được hậu kiểm: ánh sáng đều, rõ nét, không che mặt, đồng nhất cùng 1 người và không trùng hồ sơ khác.
                  </span>
                </span>
                <span className="font-mono text-[11px] text-[var(--color-muted)]">JPG/PNG/WEBP ≤ 15MB</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                {ANGLES_CONFIG.map((ang) => {
                  const Icon = ang.icon;
                  const imgData = capturedImages[ang.key];
                  const angleErrs = rejectedAngles[ang.key] || [];
                  const isDraggingOver = dragOverKey === ang.key;

                  return (
                    <div
                      key={ang.key}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOverKey(ang.key);
                      }}
                      onDragLeave={() => setDragOverKey(null)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragOverKey(null);
                        const dropped = e.dataTransfer?.files?.[0] || null;
                        handleManualUpload(ang.key, dropped);
                      }}
                      className={`p-3 rounded-2xl border transition-colors flex flex-col justify-between gap-2.5 ${
                        angleErrs.length > 0
                          ? 'border-rose-500/70 bg-rose-500/8'
                          : isDraggingOver
                          ? 'border-[var(--color-electric)] bg-[var(--color-electric)]/8'
                          : 'border-[var(--color-rule)] bg-[var(--color-paper-3)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold text-[var(--color-ink)] flex items-center gap-1.5 truncate">
                          <Icon className="w-3.5 h-3.5 text-[var(--color-azure)] shrink-0" />
                          <span>{ang.label}</span>
                        </span>
                        {ang.key === 'straight' && kycPolicy.requireStraightAngle && (
                          <span className="text-[10px] font-semibold text-rose-600 dark:text-rose-400 shrink-0">
                            Bắt buộc
                          </span>
                        )}
                      </div>

                      {imgData ? (
                        <div className="relative aspect-square rounded-xl overflow-hidden border border-emerald-500/45 bg-[var(--color-paper-2)]">
                          <img src={imgData.previewUrl} alt={ang.label} className="w-full h-full object-cover" />
                          <button
                            type="button"
                            aria-label={`Gỡ ảnh ${ang.label}`}
                            onClick={() => handleClearAngle(ang.key)}
                            className="absolute top-1.5 right-1.5 w-6 h-6 rounded-lg bg-slate-950/80 text-white hover:bg-rose-600 flex items-center justify-center cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <label
                          htmlFor={`upload_${ang.key}`}
                          className="aspect-square rounded-xl border border-dashed border-[var(--color-rule)] bg-[var(--color-paper-2)] hover:border-[var(--color-azure)] flex flex-col items-center justify-center gap-1.5 p-2 text-center cursor-pointer transition-colors"
                        >
                          <Upload className="w-5 h-5 text-[var(--color-muted)]" />
                          <span className="text-[11px] font-medium text-[var(--color-muted)]">
                            Kéo thả hoặc chọn ảnh
                          </span>
                        </label>
                      )}

                      {angleErrs.length > 0 && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium leading-snug">
                          {angleErrs[0]}
                        </p>
                      )}

                      <input
                        type="file"
                        id={`upload_${ang.key}`}
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          handleManualUpload(ang.key, e.target.files?.[0] || null);
                          e.target.value = '';
                        }}
                      />
                      <label
                        htmlFor={`upload_${ang.key}`}
                        className="eg-glass-pill w-full py-1.5 px-2 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Upload className="w-3 h-3" />
                        <span>{imgData ? 'Đổi ảnh' : 'Chọn tệp'}</span>
                      </label>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* ── 3. ACTION FOOTER ── */}
        <footer className="px-5 py-3.5 border-t border-[var(--color-rule)] bg-[var(--color-paper)] flex items-center justify-between flex-wrap gap-3 shrink-0">
          <div className="flex items-center flex-wrap gap-3 text-xs text-[var(--color-muted)]">
            <span>
              Đã thu thập:{' '}
              <strong
                className={`font-mono tabular-nums ${
                  meetsSaveRequirement
                    ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                    : 'text-amber-600 dark:text-amber-400 font-bold'
                }`}
              >
                {capturedCount}/5
              </strong>{' '}
              góc (cần ≥ {kycPolicy.minRequiredAngles}
              {kycPolicy.requireStraightAngle ? ', bắt buộc Chính diện' : ''})
            </span>

            {kycPolicy.requireStraightAngle && !hasStraightCaptured && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                <AlertCircle className="w-3.5 h-3.5" />
                Thiếu góc Chính diện
              </span>
            )}

            {isAlreadyRegistered && (
              <button
                type="button"
                onClick={() => currentEmployee?._id && setIsDeleteConfirmOpen(true)}
                disabled={deleting}
                className="text-rose-600 dark:text-rose-400 hover:underline text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                <span>Xóa hồ sơ cũ</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {!isAlreadyRegistered && (
              <label className="inline-flex items-center gap-2 text-[11px] text-[var(--color-ink-2)] cursor-pointer select-none max-w-md">
                <input
                  type="checkbox"
                  checked={biometricConsentAccepted}
                  onChange={(e) => setBiometricConsentAccepted(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-[var(--color-rule)] accent-blue-600 cursor-pointer shrink-0"
                />
                <span>
                  Đồng ý thu thập vector khuôn mặt phục vụ xác thực thi (Luật Bảo vệ DLCN 91/2025/QH15)
                </span>
              </label>
            )}
            <button
              type="button"
              onClick={handleCloseModal}
              className="eg-glass-pill px-4 py-2 text-xs font-semibold cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="button"
              onClick={handleSaveAllAngles}
              disabled={submitting || !canSubmitProfile}
              title={
                !meetsSaveRequirement
                  ? `Cần tối thiểu ${kycPolicy.minRequiredAngles} góc${
                      kycPolicy.requireStraightAngle ? ' và bắt buộc góc Chính diện' : ''
                    }`
                  : !effectiveConsentAccepted
                  ? 'Vui lòng tích đồng ý thu thập dữ liệu sinh trắc học theo Luật 91/2025/QH15'
                  : undefined
              }
              className="eg-btn-gradient px-5 py-2 rounded-xl text-xs font-bold disabled:opacity-45 inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus)]"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Đang hậu kiểm &amp; lưu...</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span className="tabular-nums">Lưu Hồ Sơ ({capturedCount} Góc)</span>
                </>
              )}
            </button>
          </div>
        </footer>
      </div>

      <ConfirmDialog
        isOpen={isDeleteConfirmOpen}
        onClose={() => setIsDeleteConfirmOpen(false)}
        onConfirm={executeDeleteFace}
        title="Xóa hồ sơ khuôn mặt"
        description={`Xác nhận xóa toàn bộ dữ liệu khuôn mặt 5 góc của "${displayName}"? Người dùng sẽ cần quét lại khuôn mặt trước khi dự thi.`}
        confirmLabel="Xóa hồ sơ khuôn mặt"
        variant="danger"
        loading={deleting}
      />
    </div>
  );
}

export default FaceRegistrationModal;
