import { SessionPicker } from './SessionPicker';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ShieldAlert,
  ShieldCheck,
  Users,
  Eye,
  AlertTriangle,
  Clock,
  PlusCircle,
  PauseCircle,
  Ban,
  RotateCcw,
  Camera,
  Search,
  Sliders,
  ChevronRight,
  CheckCircle2,
  Loader2,
  Volume2,
  VolumeX,
  Filter,
  BarChart3,
  Wifi,
  WifiOff,
  Lock,
  Unlock,
  DoorOpen,
  Building2,
  LayoutGrid,
  Video,
  Award
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { io, Socket } from 'socket.io-client';
import { apiClient } from '../../api/apiClient';
import { LockdownMonitorPanel } from './components/LockdownMonitorPanel';
import { useAuthStore } from '../../store/useAuthStore';
import { RoomLayoutConfigModal } from '../../components/RoomLayoutConfigModal';
import { ExamRoom3D } from '../../components/ExamRoom3D';
import { CctvMultiCamWall, CctvAlertItem } from '../../components/CctvMultiCamWall';
import { Tabs as AceternityTabs } from '../../components/ui/tabs';
import { Modal } from '../../components/Modal';
import { ConfirmDialog } from '../../components/ConfirmDialog';

interface StudentSeat {
  _id: string;
  candidateCode: string;
  blindCode: string;
  seatRow: number;
  seatCol: number;
  seatPin: string;
  status: 'ASSIGNED' | 'CHECKED_IN' | 'IN_EXAM' | 'SUSPICIOUS' | 'SUBMITTED' | 'COMPLETED' | 'SUSPENDED' | 'ABSENT';
  trustScore: number;
  extraTimeMinutes: number;
  proctorOverrideUntil?: string;
  isLateUnlocked?: boolean;
  lateUnlockedAt?: string;
  lateUnlockReason?: string;
  isCheckInLocked?: boolean;
  checkInAttemptCount?: number;
  biometricMonitorMode?: 'KYC_1_TO_1' | 'SESSION_ANCHOR_1_TO_1' | 'POSE_AND_BROWSER_ONLY' | 'MANUAL_PROCTOR_ONLY';
  forceCheckIn?: {
    isForced?: boolean;
    reason?: string;
    reasonCategory?: string;
  };
  isOnline?: boolean;
  currentQuestion?: number;
  student: {
    _id: string;
    fullName?: string;
    name?: string;
    studentCode: string;
    email?: string;
  };
}

interface ViolationLog {
  _id: string;
  type: string;
  severity?: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
  penalty: number;
  isProctorPresence: boolean;
  proctorName: string;
  isDismissed: boolean;
  dismissReason?: string;
  snapshotUrl?: string;
  metadata?: {
    contextHint?: string;
    recentPeerSubmits?: number;
    [key: string]: any;
  };
  createdAt: string;
  examStudent?: {
    _id?: string;
    candidateCode: string;
    seatRow: number;
    seatCol: number;
  };
  student?: {
    fullName?: string;
    name?: string;
    studentCode: string;
  };
}

interface RoomStats {
  totalStudents: number;
  activeStudents: number;
  completedStudents: number;
  suspendedStudents: number;
  flaggedStudents: number;
  avgTrustScore: number;
  totalViolations: number;
  severityCounts: {
    CRITICAL: number;
    HIGH: number;
    MEDIUM: number;
    LOW: number;
  };
}

export default function LiveProctor() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<any>(null);
  const [room, setRoom] = useState<any>(null);
  const [students, setStudents] = useState<StudentSeat[]>([]);
  const [violations, setViolations] = useState<ViolationLog[]>([]);
  const [stats, setStats] = useState<RoomStats | null>(null);
  const [selectedSeat, setSelectedSeat] = useState<StudentSeat | null>(null);
  const [selectedSnapshot, setSelectedSnapshot] = useState<string | null>(null);

  // Filters & Toggles
  const [filterMode, setFilterMode] = useState<'ALL' | 'FLAGGED' | 'IN_EXAM' | 'SUSPENDED'>('ALL');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [socketConnected, setSocketConnected] = useState(false);
  const [isBrowserOnline, setIsBrowserOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const [isRoomConfigOpen, setIsRoomConfigOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'MATRIX' | 'OVERLAY' | '3D' | 'CCTV'>('3D');

  // Modal actions
  const [warningMsg, setWarningMsg] = useState('Yêu cầu tập trung làm bài, nhìn thẳng vào màn hình.');
  const [lateReason, setLateReason] = useState('Được sự đồng ý đặc cách của Hội đồng / Trưởng điểm thi');
  const [lateExtraMinutes, setLateExtraMinutes] = useState(0);
  const [actionLoading, setActionLoading] = useState(false);
  const [showSuspendConfirm, setShowSuspendConfirm] = useState(false);
  const [showEndSessionConfirm, setShowEndSessionConfirm] = useState(false);
  const [snapshotLoadError, setSnapshotLoadError] = useState(false);

  useEffect(() => {
    setSnapshotLoadError(false);
  }, [selectedSnapshot]);

  // Force Check-in đặc cách & Cấu hình công cụ AI trực tiếp trong ca thi
  const [showProctorConfigModal, setShowProctorConfigModal] = useState(false);
  const [proctorConfigDraft, setProctorConfigDraft] = useState<Record<string, any>>({
    enableFaceCheckIn: true,
    enableContinuousFaceVerify: true,
    enableHeadPoseTracking: true,
    enableFaceOcclusionCheck: true,
    enableEyeGazeTracking: true,
    enableLivenessCheck: true,
    enableMultipleFacesFilter: true,
    enableStaffWhitelist: true,
    enableCctvSurveillance: true,
    enableYoloForWebcam: false,
    enableAntiCheatBrowser: true,
    allowInternalCopyPaste: true,
    enableWindowBlurCheck: true,
    enableEarlyEntryLimit: true,
    earlyCheckInMinutes: 30,
    enableLateLock15m: true,
    lateLockMinutes: 15,
    webcamCaptureFps: 15,
    proctorLiveFeedFps: 15,
    cctvAiTargetFps: 3,
  });
  const [aiHealth, setAiHealth] = useState<{
    faceAiHealthy: boolean | null;
    survHealthy: boolean | null;
    engineName: string;
  }>({ faceAiHealthy: null, survHealthy: null, engineName: 'ONNX AI' });
  const [forceCategory, setForceCategory] = useState<'NO_KYC' | 'CAMERA_ERROR' | 'LIGHTING_FAIL' | 'TWIN_AMBIGUITY' | 'MEDICAL_BANDAGE' | 'OTHER'>('NO_KYC');
  const [forceMonitorMode, setForceMonitorMode] = useState<'SESSION_ANCHOR_1_TO_1' | 'POSE_AND_BROWSER_ONLY' | 'MANUAL_PROCTOR_ONLY'>('SESSION_ANCHOR_1_TO_1');
  const [forceReason, setForceReason] = useState('Giám thị xác nhận danh tính trực tiếp tại điểm thi');

  const socketRef = useRef<Socket | null>(null);

  // Multi-room monitoring states
  const [allSessions, setAllSessions] = useState<any[]>([]);
  const [showMultiRoomOverview, setShowMultiRoomOverview] = useState(false);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [roomErrorStatus, setRoomErrorStatus] = useState<number | null>(null);

  // Giám sát Thể chất, CCTV Multi-Cam & Webcam Thí sinh Realtime (ONNX CPU + Socket.IO)
  const [postureAlerts, setPostureAlerts] = useState<Record<string, { event: string; severity: string; time: number }>>({});
  const [cctvAlerts, setCctvAlerts] = useState<CctvAlertItem[]>([]);
  const [liveStudentFrame, setLiveStudentFrame] = useState<{
    examStudentId: string;
    studentId?: string;
    frameBase64: string;
    pose?: any;
    timestamp: number;
  } | null>(null);
  const [savingManualSnap, setSavingManualSnap] = useState(false);

  const fetchAllSessions = async () => {
    try {
      const res = await apiClient.get('/api/exam/sessions?assignedToMe=1');
      if (res.data && res.data.success) {
        setAllSessions(res.data.data || []);
      }
    } catch (e) {
      console.warn('Lỗi load all sessions:', e);
    }
  };

  const fetchRoomState = async () => {
    try {
      setRoomError(null);
      setRoomErrorStatus(null);
      const targetId = sessionId || 'fallback_session';
      const [roomRes, statsRes] = await Promise.all([
        apiClient.get(`/api/proctor/live/${targetId}`),
        apiClient.get(`/api/proctor/statistics/${targetId}`).catch(() => ({ data: { success: false } }))
      ]);

      if (roomRes.data && roomRes.data.success) {
        const sObj = roomRes.data.data.session;
        setSession(sObj);
        if (sObj?.proctorConfig) {
          setProctorConfigDraft(prev => ({ ...prev, ...sObj.proctorConfig }));
        }
        const rData = roomRes.data.data.room;
        setRoom(rData);
        if (rData?.roomPhoto && rData?.layoutConfig?.viewMode === 'OVERLAY') {
          setViewMode('OVERLAY');
        }
        setStudents(prev => {
          const onlineMap = new Map(prev.map(p => [String(p._id), Boolean(p.isOnline)]));
          return (roomRes.data.data.students || []).map((s: StudentSeat) => ({
            ...s,
            isOnline: Boolean(s.isOnline) || Boolean(onlineMap.get(String(s._id)))
          }));
        });
        setViolations(roomRes.data.data.recentViolations || []);
      } else {
        setSession(null);
        setRoomError(roomRes.data?.message || 'Không tìm thấy ca thi hoặc liên kết giám sát không hợp lệ.');
      }

      if (statsRes.data && statsRes.data.success) {
        setStats(statsRes.data.data);
      }
    } catch (err: any) {
      console.warn('Lỗi fetch proctor room:', err);
      const status = err?.response?.status || null;
      const msg =
        err?.response?.data?.message ||
        'Không tìm thấy ca thi hoặc liên kết phòng giám sát không hợp lệ.';
      setSession(null);
      setStudents([]);
      setViolations([]);
      setRoomErrorStatus(status);
      setRoomError(msg);
    } finally {
      setLoading(false);
    }
  };

  // Cấu hình thông báo giám thị (đồng bộ từ MongoDB ProctorSetting + localStorage)
  const notifyPrefsRef = useRef({
    soundAlert: true,
    webPush: true,
    emailReport: true,
    sosPopup: true,
  });

  const playProctorBeep = (severity: string) => {
    if (!notifyPrefsRef.current.soundAlert) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = severity === 'CRITICAL' ? 'sawtooth' : 'triangle';
      const baseFreq = severity === 'CRITICAL' ? 1040 : severity === 'HIGH' ? 880 : 660;
      osc.frequency.setValueAtTime(baseFreq, ctx.currentTime);
      if (severity === 'CRITICAL' || severity === 'HIGH') {
        osc.frequency.setValueAtTime(baseFreq * 1.25, ctx.currentTime + 0.12);
      }
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.32);
    } catch {
      // ignore autoplay restriction
    }
  };

  const sendWebPushNotice = (title: string, body: string) => {
    if (!notifyPrefsRef.current.webPush) return;
    try {
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
        new Notification(title, { body });
      }
    } catch {
      // ignore Notification API errors
    }
  };

  // Theo dõi trạng thái mạng trình duyệt tức thời (window offline/online)
  useEffect(() => {
    const handleBrowserOffline = () => {
      setIsBrowserOnline(false);
      setSocketConnected(false);
    };
    const handleBrowserOnline = () => {
      setIsBrowserOnline(true);
      if (socketRef.current) {
        if (!socketRef.current.connected) {
          socketRef.current.connect();
        } else {
          setSocketConnected(true);
        }
      }
      fetchRoomState();
    };

    window.addEventListener('offline', handleBrowserOffline);
    window.addEventListener('online', handleBrowserOnline);
    return () => {
      window.removeEventListener('offline', handleBrowserOffline);
      window.removeEventListener('online', handleBrowserOnline);
    };
  }, []);

  // Socket.IO Realtime Connection + Live AI Telemetry Health Polling
  useEffect(() => {
    // Tải cấu hình thông báo giám sát từ localStorage trước, sau đó đồng bộ từ máy chủ
    try {
      const rawLocal = window.localStorage.getItem('examguard_system_settings');
      if (rawLocal) {
        const parsed = JSON.parse(rawLocal);
        notifyPrefsRef.current = {
          soundAlert: parsed.soundAlert !== undefined ? Boolean(parsed.soundAlert) : true,
          webPush: parsed.webPush !== undefined ? Boolean(parsed.webPush) : true,
          emailReport: parsed.emailReport !== undefined ? Boolean(parsed.emailReport) : true,
          sosPopup: parsed.sosPopup !== undefined ? Boolean(parsed.sosPopup) : true,
        };
      }
    } catch {}

    apiClient
      .get('/api/proctor/config/public')
      .then((res) => {
        const n = res.data?.config?.notifications;
        if (n && typeof n === 'object') {
          notifyPrefsRef.current = {
            soundAlert: n.soundAlert !== undefined ? Boolean(n.soundAlert) : notifyPrefsRef.current.soundAlert,
            webPush: n.webPush !== undefined ? Boolean(n.webPush) : notifyPrefsRef.current.webPush,
            emailReport: n.emailReport !== undefined ? Boolean(n.emailReport) : notifyPrefsRef.current.emailReport,
            sosPopup: n.sosPopup !== undefined ? Boolean(n.sosPopup) : notifyPrefsRef.current.sosPopup,
          };
        }
      })
      .catch(() => {});

    fetchRoomState();
    fetchAllSessions();

    const fetchAiHealth = () => {
      apiClient
        .get('/api/proctor/system-health')
        .then((res) => {
          const svc = res.data?.services;
          if (svc) {
            setAiHealth({
              faceAiHealthy: Boolean(svc.faceAi?.healthy),
              survHealthy: Boolean(svc.surveillance?.healthy),
              engineName: svc.surveillance?.engine || 'YOLO11 ONNX',
            });
          }
        })
        .catch(() => {});
    };
    fetchAiHealth();
    const healthTimer = setInterval(fetchAiHealth, 25000);

    const socketUrl = window.location.origin;
    const socket = io(socketUrl, {
      transports: ['websocket', 'polling'],
      withCredentials: true,
      auth: (cb) => {
        const currentToken = useAuthStore.getState().accessToken;
        cb(currentToken ? { token: currentToken } : {});
      },
      reconnectionAttempts: 10,
      reconnectionDelay: 1500
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      setSocketConnected(true);
      if (sessionId && /^[0-9a-fA-F]{24}$/.test(sessionId)) {
        socket.emit('join_session', { sessionId, role: 'proctor' });
      }
    });

    socket.on('proctor:online_snapshot', (data: any) => {
      const ids = Array.isArray(data?.onlineExamStudentIds)
        ? new Set(data.onlineExamStudentIds.map(String))
        : new Set<string>();
      if (ids.size > 0) {
        setStudents(prev =>
          prev.map(s => (ids.has(String(s._id)) ? { ...s, isOnline: true } : s))
        );
      }
    });

    socket.on('disconnect', () => {
      setSocketConnected(false);
    });

    // 1. Nhận sự kiện vi phạm thời gian thực từ AI hoặc Trình duyệt
    socket.on('proctor:violation', (violationData: any) => {
      setViolations(prev => [
        {
          _id: violationData.violationId || String(Date.now()),
          type: violationData.type,
          severity: violationData.severity || 'LOW',
          penalty: violationData.penalty || 0,
          isProctorPresence: violationData.isProctorPresence || false,
          proctorName: violationData.proctorName || '',
          isDismissed: false,
          snapshotUrl: violationData.snapshotUrl || '',
          createdAt: violationData.createdAt || new Date().toISOString(),
          examStudent: {
            candidateCode: violationData.candidateCode,
            seatRow: violationData.seatRow,
            seatCol: violationData.seatCol
          },
          student: {
            name: violationData.studentName || 'Thí sinh',
            studentCode: violationData.candidateCode
          }
        },
        ...prev.slice(0, 49)
      ]);

      // Cập nhật điểm uy tín trên bàn thi tương ứng
      if (violationData.candidateCode) {
        setStudents(prev =>
          prev.map(s => {
            if (s.candidateCode === violationData.candidateCode) {
              return { ...s, trustScore: violationData.newTrustScore };
            }
            return s;
          })
        );
      }

      // Thông báo toast, âm thanh & Web Push theo cấu hình Giám sát
      if (!violationData.isProctorPresence) {
        const sev = violationData.severity || 'LOW';
        const seatText = `Bàn R${violationData.seatRow}-C${violationData.seatCol} (${violationData.candidateCode})`;
        playProctorBeep(sev);

        if (sev === 'CRITICAL' || sev === 'HIGH' || violationData.type === 'TAB_SWITCH') {
          sendWebPushNotice(
            `ExamGuard AI · Cảnh báo ${sev}`,
            `${seatText}: ${violationData.title || violationData.type} (-${violationData.penalty}đ)`
          );
        }

        if (sev === 'CRITICAL') {
          if (notifyPrefsRef.current.sosPopup) {
            toast.error(`KHẨN CẤP ${seatText}: Vi phạm nghiêm trọng (${violationData.type})`, { duration: 7000 });
          }
        } else if (sev === 'HIGH') {
          toast.error(`Bàn R${violationData.seatRow}-C${violationData.seatCol}: Cảnh báo ${violationData.type} (-${violationData.penalty}đ)`, { duration: 4000 });
        } else {
          toast(`Bàn R${violationData.seatRow}-C${violationData.seatCol}: ${violationData.type}`);
        }
      }
    });

    // 2. Nhận cập nhật trạng thái thí sinh
    socket.on('proctor:student_update', (updateData: any) => {
      setStudents(prev =>
        prev.map(s => {
          if (
            String(s._id) === String(updateData.examStudentId) ||
            (updateData.candidateCode && s.candidateCode === updateData.candidateCode)
          ) {
            return {
              ...s,
              trustScore: updateData.trustScore !== undefined ? updateData.trustScore : s.trustScore,
              status: updateData.status || s.status,
              ...(updateData.status === 'SUSPENDED' ? { proctorOverrideUntil: undefined } : {}),
            };
          }
          return s;
        })
      );
    });

    // 2b. Nhận sự kiện đình chỉ thi realtime từ giám thị khác
    socket.on('student:suspended', (suspData: any) => {
      setStudents(prev =>
        prev.map(s => {
          if (
            String(s._id) === String(suspData?.examStudentId) ||
            (suspData?.candidateCode && s.candidateCode === suspData.candidateCode)
          ) {
            return {
              ...s,
              status: 'SUSPENDED',
              trustScore: 0,
              proctorOverrideUntil: undefined,
            };
          }
          return s;
        })
      );
    });

    // 2c. Nhận sự kiện cộng bù giờ realtime từ giám thị khác
    socket.on('student:extra_time', (extraData: any) => {
      setStudents(prev =>
        prev.map(s => {
          if (
            String(s._id) === String(extraData?.examStudentId) ||
            (extraData?.candidateCode && s.candidateCode === extraData.candidateCode)
          ) {
            return {
              ...s,
              extraTimeMinutes: extraData.totalExtraMinutes ?? s.extraTimeMinutes,
            };
          }
          return s;
        })
      );
    });

    // 2d. Nhận sự kiện thí sinh vừa nộp bài realtime
    socket.on('student:submitted', (subData: any) => {
      setStudents(prev =>
        prev.map(s => {
          if (
            String(s._id) === String(subData?.examStudentId) ||
            (subData?.candidateCode && s.candidateCode === subData.candidateCode)
          ) {
            return { ...s, status: 'SUBMITTED' };
          }
          return s;
        })
      );
    });

    // 3. Nhận cập nhật bàn thi có giám thị đứng cạnh (Proctor Override)
    socket.on('proctor:override_update', (overrideData: any) => {
      setStudents(prev =>
        prev.map(s => {
          if (s.candidateCode === overrideData.candidateCode) {
            return { ...s, proctorOverrideUntil: overrideData.overrideUntil };
          }
          return s;
        })
      );
      toast.success(`Đã tạm dừng giám sát AI cho bàn R${overrideData.seatRow}-C${overrideData.seatCol}`);
    });

    // 4. Sinh viên online / offline (khớp cả examStudentId lẫn student._id)
    socket.on('student:online', (data: any) => {
      setStudents(prev =>
        prev.map(s =>
          (s._id === data.examStudentId ||
          s.student?._id === data.studentId ||
          s.candidateCode === data.candidateCode)
            ? { ...s, isOnline: true }
            : s
        )
      );
    });

    socket.on('student:offline', (data: any) => {
      setStudents(prev =>
        prev.map(s =>
          (s._id === data.examStudentId || s.student?._id === data.studentId || s._id === data.studentId)
            ? { ...s, isOnline: false }
            : s
        )
      );
    });

    // 5. Thí sinh gửi tiến độ câu hỏi (Heartbeat)
    socket.on('proctor:student_heartbeat', (data: any) => {
      setStudents(prev =>
        prev.map(s => {
          if (s.candidateCode === data.candidateCode) {
            return {
              ...s,
              isOnline: true,
              currentQuestion: data.currentQuestion,
              trustScore: data.trustScore !== undefined ? data.trustScore : s.trustScore
            };
          }
          return s;
        })
      );
    });

    // 6. Nhận cảnh báo tư thế & thể chất từ Flask Surveillance Microservice
    socket.on('proctor:posture_alert', (data: any) => {
      if (data?.examStudentId) {
        setPostureAlerts(prev => ({
          ...prev,
          [data.examStudentId]: {
            event: data.postureEvent,
            severity: data.severity || 'MEDIUM',
            time: Date.now()
          }
        }));
      }
    });

    // 7. Nhận cảnh báo từ Camera CCTV phòng thi (ONNX CPU Multi-Cam)
    socket.on('proctor:cctv_alert', (data: any) => {
      const labelCam = data.cameraName || data.roomId || 'Phòng thi';
      const seatHint = data.seatKey ? ` (Bàn ${data.seatKey})` : '';
      playProctorBeep(data.severity || 'HIGH');
      sendWebPushNotice('ExamGuard AI · Camera CCTV', `${labelCam}${seatHint}: ${data.eventType}`);
      if (notifyPrefsRef.current.sosPopup || data.severity !== 'CRITICAL') {
        toast.error(`${labelCam}${seatHint}: ${data.eventType}`, { duration: 4500 });
      }
      setCctvAlerts(prev => [
        {
          roomId: data.roomId || 'Phòng thi',
          cameraId: data.cameraId,
          cameraName: data.cameraName,
          seatKey: data.seatKey,
          eventType: data.eventType,
          severity: data.severity,
          peopleCount: data.peopleCount,
          detectedObjects: data.detectedObjects,
          snapshotUrl: data.snapshotUrl,
          time: new Date().toLocaleTimeString('vi-VN')
        },
        ...prev.slice(0, 19)
      ]);
    });

    // 8. Nhận khung hình webcam trực tiếp khi giám thị đang mở modal soi bàn thi
    socket.on('proctor:student_live_frame', (data: any) => {
      if (data?.frameBase64 && (data?.examStudentId || data?.studentId)) {
        const frameExamStudentId = data.examStudentId ? String(data.examStudentId) : '';
        const frameStudentId = data.studentId ? String(data.studentId) : '';
        setLiveStudentFrame({
          examStudentId: frameExamStudentId,
          studentId: frameStudentId,
          frameBase64: data.frameBase64,
          pose: data.pose || null,
          timestamp: data.timestamp || Date.now()
        });
        // Đánh dấu thí sinh đang online ngay khi nhận được khung hình thật
        setStudents(prev =>
          prev.map(s =>
            (frameExamStudentId && String(s._id) === frameExamStudentId) ||
            (frameStudentId && String(s.student?._id) === frameStudentId)
              ? { ...s, isOnline: true }
              : s
          )
        );
      }
    });

    // 9. Cảnh báo khóa Check-in 1:1 (sau N lần sai) & cảnh báo Song sinh 2 lớp
    socket.on('proctor:checkin_locked', (data: any) => {
      toast.error(`Bàn R${data.seatRow}-C${data.seatCol} (${data.candidateCode}) tạm khóa điểm danh sau ${data.attempts} lần sai.`, { duration: 7000 });
      setStudents(prev =>
        prev.map(s =>
          String(s._id) === String(data.examStudentId)
            ? { ...s, isCheckInLocked: true, checkInAttemptCount: data.attempts }
            : s
        )
      );
    });

    socket.on('proctor:twin_alert', (data: any) => {
      toast(`Bàn R${data.seatRow}-C${data.seatCol} (${data.studentName}): Phát hiện nghi vấn SONG SINH — cần Giám thị duyệt lớp 2!`, { duration: 8000 });
    });

    socket.on('proctor:force_checkin_approved', (data: any) => {
      setStudents(prev =>
        prev.map(s =>
          String(s._id) === String(data.examStudentId)
            ? {
                ...s,
                status: 'IN_EXAM',
                isCheckInLocked: false,
                biometricMonitorMode: data.biometricMonitorMode,
                forceCheckIn: { isForced: true, reason: data.reason, reasonCategory: data.reasonCategory }
              }
            : s
        )
      );
    });

    socket.on('session:config_updated', (data: any) => {
      if (data?.proctorConfig) {
        setProctorConfigDraft(prev => ({ ...prev, ...data.proctorConfig }));
        setSession((prev: any) => prev ? { ...prev, proctorConfig: data.proctorConfig } : prev);
      }
    });

    // Polling dự phòng mỗi 15 giây (thay vì 5s)
    const interval = setInterval(fetchRoomState, 15000);

    return () => {
      clearInterval(interval);
      clearInterval(healthTimer);
      socket.disconnect();
    };
  }, [sessionId]);

  // Đảm bảo socket giám thị luôn join đúng room proctors_${activeSessionId} kể cả khi URL không có :sessionId
  useEffect(() => {
    const socket = socketRef.current;
    const activeSessionId = session?._id || sessionId;
    if (socket && socket.connected && activeSessionId) {
      socket.emit('join_session', { sessionId: String(activeSessionId), role: 'proctor' });
    }
  }, [session?._id, sessionId, socketConnected]);

  // Đồng bộ selectedSeat với dữ liệu realtime mới nhất trong mảng students
  const liveSelectedSeat = useMemo(() => {
    if (!selectedSeat) return null;
    return students.find((s) => String(s._id) === String(selectedSeat._id)) || selectedSeat;
  }, [selectedSeat, students]);

  // Yêu cầu trình duyệt thí sinh bật/tắt luồng webcam trực tiếp khi giám thị mở/đóng Modal
  useEffect(() => {
    const socket = socketRef.current;
    const activeSessionId = session?._id || sessionId;
    if (!socket || !activeSessionId || !selectedSeat?._id) {
      setLiveStudentFrame(null);
      return;
    }

    setLiveStudentFrame(null);
    const payload = {
      sessionId: String(activeSessionId),
      studentId: selectedSeat.student?._id ? String(selectedSeat.student._id) : undefined,
      examStudentId: String(selectedSeat._id)
    };
    const requestWatch = () => {
      if (socket.connected) {
        socket.emit('proctor:watch_student', payload);
      }
    };
    requestWatch();
    // Tự động gửi lại yêu cầu mỗi 4 giây phòng trường hợp thí sinh vừa reconnect hoặc vừa vào phòng
    const retryWatchTimer = setInterval(requestWatch, 4000);

    return () => {
      clearInterval(retryWatchTimer);
      socket.emit('proctor:unwatch_student', payload);
      setLiveStudentFrame(null);
    };
  }, [selectedSeat?._id, session?._id, sessionId, socketConnected]);

  // Hành động: Gửi cảnh báo
  const handleSendWarning = async () => {
    if (!selectedSeat) return;
    setActionLoading(true);
    try {
      const res = await apiClient.post('/api/proctor/send-warning', {
        sessionStudentId: selectedSeat._id,
        message: warningMsg
      });
      if (res.data?.success) {
        toast.success(`Đã gửi cảnh báo tới bàn R${selectedSeat.seatRow}-C${selectedSeat.seatCol}!`);
        setSelectedSeat(null);
        fetchRoomState();
      }
    } catch (e: any) {
      toast.error('Lỗi gửi cảnh báo');
    } finally {
      setActionLoading(false);
    }
  };

  // Hành động: Tạm dừng giám sát AI 2 phút (Proctor Override)
  const handleProctorOverride = async () => {
    if (!selectedSeat) return;
    setActionLoading(true);
    try {
      const res = await apiClient.post('/api/proctor/override', {
        sessionStudentId: selectedSeat._id,
        durationMinutes: 2
      });
      if (res.data?.success) {
        toast.success(res.data.message);
        setSelectedSeat(null);
        fetchRoomState();
      }
    } catch (e) {
      toast.error('Lỗi kích hoạt Override');
    } finally {
      setActionLoading(false);
    }
  };

  // Hành động: Bù giờ
  const handleAddExtraTime = async (minutes: number) => {
    if (!selectedSeat) return;
    setActionLoading(true);
    try {
      const res = await apiClient.post('/api/proctor/extra-time', {
        sessionStudentId: selectedSeat._id,
        extraMinutes: minutes
      });
      if (res.data?.success) {
        toast.success(res.data.message);
        setSelectedSeat(null);
        fetchRoomState();
      }
    } catch (e) {
      toast.error('Lỗi cộng bù giờ');
    } finally {
      setActionLoading(false);
    }
  };

  // Hành động: Mở bàn thi cho thí sinh đi muộn (Đặc cách)
  const handleUnlockLateStudent = async () => {
    if (!selectedSeat) return;
    setActionLoading(true);
    try {
      const res = await apiClient.post('/api/proctor/unlock-late-student', {
        sessionStudentId: selectedSeat._id,
        reason: lateReason,
        extraMinutes: lateExtraMinutes
      });
      if (res.data?.success) {
        toast.success(res.data.message || 'Đã mở bàn thi đặc cách thành công!');
        setSelectedSeat(null);
        fetchRoomState();
      }
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Lỗi mở bàn thí sinh đi muộn');
    } finally {
      setActionLoading(false);
    }
  };

  // Hành động: Mở hộp thoại xác nhận Đình chỉ thi
  const handleSuspend = () => {
    if (!selectedSeat) return;
    setShowSuspendConfirm(true);
  };

  const executeSuspend = async () => {
    if (!selectedSeat) return;
    setActionLoading(true);
    try {
      const res = await apiClient.post('/api/proctor/suspend', {
        sessionStudentId: selectedSeat._id,
        reason: 'Vi phạm quy chế thi nghiêm trọng'
      });
      if (res.data?.success) {
        toast.success(`Đã đình chỉ thi thí sinh ${selectedSeat.candidateCode}!`);
        setShowSuspendConfirm(false);
        setSelectedSeat(null);
        fetchRoomState();
      }
    } catch (e) {
      toast.error('Lỗi đình chỉ thi');
    } finally {
      setActionLoading(false);
    }
  };

  // Hành động: Hủy bỏ vi phạm bắt nhầm (Dismiss)
  const handleDismissViolation = async (violationId: string) => {
    try {
      const res = await apiClient.post('/api/proctor/dismiss-violation', {
        violationId,
        reason: 'Giám thị xác nhận kiểm tra trực tiếp: Bình thường / không vi phạm'
      });
      if (res.data?.success) {
        toast.success('Đã hủy vi phạm và phục hồi điểm uy tín cho thí sinh!');
        setViolations(prev =>
          prev.map(v => (v._id === violationId ? { ...v, isDismissed: true } : v))
        );
        fetchRoomState();
      }
    } catch (e) {
      toast.error('Lỗi hủy bỏ vi phạm');
    }
  };

  // Hành động: Kết thúc ca thi & Đóng buồng thi
  const handleEndSession = () => {
    if (!session?._id) return;
    setShowEndSessionConfirm(true);
  };

  const executeEndSession = async () => {
    if (!session?._id) return;
    setActionLoading(true);
    try {
      const res = await apiClient.post(`/api/exam/sessions/${session._id}/end-session`);
      if (res.data?.success) {
        setShowEndSessionConfirm(false);
        toast.success(res.data.message || 'Đã kết thúc ca thi và đóng buồng thi thành công!');
        fetchRoomState();
      }
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Lỗi khi kết thúc ca thi');
    } finally {
      setActionLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] flex flex-col items-center justify-center">
        <Loader2 className="w-10 h-10 text-[var(--color-azure)] animate-spin mb-3" />
        <p className="text-[var(--color-muted)] font-medium">Đang kết nối phòng giám sát trực tiếp...</p>
      </div>
    );
  }

  if (roomError || (sessionId && !session)) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-6 font-sans">
        <div
          role="alert"
          className="max-w-lg w-full eg-cyber-card p-6 sm:p-8 text-center space-y-4 border-rose-500/30"
        >
          <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <AlertTriangle className="w-7 h-7" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg sm:text-xl font-extrabold text-[var(--color-ink)]">
              {roomErrorStatus === 403 ? 'Không có quyền giám sát ca thi này' : 'Không tìm thấy phòng giám sát ca thi'}
            </h1>
            <p className="text-xs sm:text-sm text-[var(--color-ink-2)] leading-relaxed">
              {roomError || 'Liên kết ca thi không hợp lệ hoặc ca thi đã bị xóa khỏi hệ thống.'}
            </p>
            {sessionId && (
              <p className="text-[11px] font-mono text-[var(--color-muted)] pt-1 break-all">
                Mã tham chiếu: {sessionId}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => navigate('/exam-sessions')}
              className="px-4 py-2.5 rounded-xl eg-btn-gradient text-white text-xs font-bold cursor-pointer shadow-sm"
            >
              Quay lại Lịch thi &amp; Ca thi
            </button>
            {allSessions.length > 0 && (
              <button
                type="button"
                onClick={() => navigate(`/live-proctor/${allSessions[0]._id}`)}
                className="px-4 py-2.5 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink)] text-xs font-semibold hover:opacity-90 cursor-pointer"
              >
                Mở ca thi gần nhất ({allSessions[0].code})
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const rows = room?.rows || 5;
  const cols = room?.cols || 8;

  // Map vị trí bàn (row, col)
  const seatMap: Record<string, StudentSeat> = {};
  students.forEach(st => {
    seatMap[`${st.seatRow}-${st.seatCol}`] = st;
  });

  // Lọc theo chế độ
  const filteredStudents = students.filter(st => {
    if (filterMode === 'FLAGGED') return st.trustScore < 80;
    if (filterMode === 'IN_EXAM') return st.status === 'IN_EXAM';
    if (filterMode === 'SUSPENDED') return st.status === 'SUSPENDED';
    return true;
  });

  const inExamCount = students.filter(s => s.status === 'IN_EXAM').length;
  const violationCount = students.filter(s => s.trustScore < 80).length;
  const avgTrust =
    students.length > 0
      ? Math.round(students.reduce((a, b) => a + (b.trustScore ?? 100), 0) / students.length)
      : stats
      ? stats.avgTrustScore
      : 100;

  const getSeverityBadge = (sev?: string) => {
    switch (sev) {
      case 'CRITICAL':
        return <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-rose-500/15 text-rose-700 dark:text-rose-400 border border-rose-500/35">Nghiêm trọng</span>;
      case 'HIGH':
        return <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-amber-500/20 text-amber-400 border border-amber-500/30">Cao</span>;
      case 'MEDIUM':
        return <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-yellow-500/20 text-yellow-300 border border-yellow-500/30">Trung bình</span>;
      default:
        return <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-blue-500/20 text-blue-400 border border-blue-500/30">Thấp</span>;
    }
  };

  return (
    <div className="space-y-6 font-sans">
      <div className="space-y-5">
        {/* ── 1. HEADER ── */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[var(--color-rule)]">
          <div>
            <div className="flex items-center space-x-2 text-xs text-[var(--color-muted)] mb-1">
              <button
                type="button"
                onClick={() => navigate('/exam-sessions')}
                className="hover:text-[var(--color-ink)] cursor-pointer transition font-medium"
              >
                Lịch Thi & Ca Thi
              </button>
              <ChevronRight className="w-3.5 h-3.5 text-[var(--color-muted)]" />
              <span className="text-[var(--color-royal)] dark:text-[var(--color-azure)] font-semibold">Giám Thị 3D Realtime</span>
            </div>
            <div className="flex items-center flex-wrap gap-3">
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight flex flex-wrap items-center gap-3 text-[var(--color-ink)]">
                <span>
                  Phòng Giám Sát: {room?.name || 'Phòng Thi'}
                </span>
                <span
                  className={`inline-flex items-center space-x-1.5 rounded-full border px-2.5 py-0.5 text-xs font-mono font-bold bg-[var(--color-paper-2)] ${
                    isBrowserOnline && socketConnected
                      ? 'border-emerald-300 dark:border-emerald-700/60 text-emerald-700 dark:text-emerald-400'
                      : 'border-amber-300 dark:border-amber-700/60 text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {isBrowserOnline && socketConnected ? (
                    <Wifi className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <WifiOff className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                  )}
                  <span>{isBrowserOnline && socketConnected ? 'Trực tuyến' : 'Đang kết nối lại'}</span>
                </span>
              </h1>

              {/* BỘ CHUYỂN PHÒNG THI NHANH */}
              <div className="flex items-center space-x-1.5 bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-full px-3 py-1">
                <Building2 className="w-3.5 h-3.5 text-[var(--color-royal)] dark:text-[var(--color-azure)]" />
                <SessionPicker current={session} sessions={allSessions} refresh={fetchAllSessions} />
              </div>
            </div>

            <p className="text-xs text-[var(--color-muted)] mt-1">
              Ca: <b className="text-[var(--color-ink)]">{session?.title}</b> • Môn: <b className="text-[var(--color-royal)] dark:text-[var(--color-azure)]">{session?.subject?.name}</b> • Giám thị: <b className="text-[var(--color-ink-2)]">{session?.proctor1?.fullName || 'Hệ thống AI'}</b>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Chế độ xem 3D / 2D / Ảnh Thật */}
            <AceternityTabs
              showContent={false}
              value={viewMode}
              onValueChange={(val) => setViewMode(val as any)}
              tabs={[
                { title: 'Phòng 3D', value: '3D', icon: <Eye className="w-3.5 h-3.5" /> },
                { title: 'Ma trận 2D', value: 'MATRIX', icon: <LayoutGrid className="w-3.5 h-3.5" /> },
                { title: `Camera CCTV${cctvAlerts.length ? ` (${cctvAlerts.length})` : ''}`, value: 'CCTV', icon: <Video className="w-3.5 h-3.5" /> },
                ...(room?.roomPhoto ? [{ title: 'Ảnh thực tế', value: 'OVERLAY', icon: <Camera className="w-3.5 h-3.5" /> }] : []),
              ]}
            />

            {/* Cấu Hình Công Cụ AI & Phòng Thi */}
            <button
              type="button"
              onClick={() => setShowProctorConfigModal(true)}
              className="eg-glass-pill px-3 py-1.5 min-h-[34px] rounded-lg text-xs flex items-center space-x-1.5 cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
              <span>Công Cụ AI</span>
            </button>

            <button
              type="button"
              onClick={() => setIsRoomConfigOpen(true)}
              className="eg-glass-pill px-3 py-1.5 min-h-[34px] rounded-lg text-xs flex items-center space-x-1.5 cursor-pointer"
              title="Cấu hình số dãy, số cột, thêm bàn thi, tải ảnh phòng"
            >
              <Sliders className="w-3.5 h-3.5 text-[var(--color-electric)]" />
              <span>Sơ Đồ 3D</span>
            </button>

            {/* Toggle Tổng quan Đa Phòng */}
            <button
              type="button"
              aria-pressed={showMultiRoomOverview}
              onClick={() => setShowMultiRoomOverview(!showMultiRoomOverview)}
              className={`px-3 py-1.5 min-h-[34px] rounded-lg text-xs font-semibold transition flex items-center space-x-1.5 border cursor-pointer ${
                showMultiRoomOverview
                  ? 'bg-[var(--color-royal)] text-white border-[var(--color-royal)]'
                  : 'bg-[var(--color-paper-2)] border-[var(--color-rule-strong)] text-[var(--color-ink)] hover:border-[var(--color-electric)]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Đa Phòng</span>
            </button>

            <button
              type="button"
              aria-pressed={soundEnabled}
              aria-label={soundEnabled ? 'Tắt chuông cảnh báo' : 'Bật chuông cảnh báo'}
              onClick={() => setSoundEnabled(!soundEnabled)}
              className="min-w-[34px] min-h-[34px] p-1.5 bg-[var(--color-paper-2)] border border-[var(--color-rule-strong)] hover:border-[var(--color-electric)] text-[var(--color-ink)] rounded-lg transition text-xs flex items-center justify-center cursor-pointer"
              title={soundEnabled ? 'Tắt chuông cảnh báo' : 'Bật chuông cảnh báo'}
            >
              {soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" /> : <VolumeX className="w-3.5 h-3.5 text-[var(--color-muted)]" />}
            </button>

            {session?.status === 'COMPLETED' ? (
              <div className="px-3 py-1.5 min-h-[34px] bg-[var(--color-paper-3)] border border-[var(--color-rule)] text-[var(--color-muted)] rounded-lg text-xs font-semibold flex items-center space-x-1.5">
                <Lock className="w-3.5 h-3.5" />
                <span>Đã Đóng</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleEndSession}
                disabled={actionLoading}
                className="px-3 py-1.5 min-h-[34px] bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-500/35 rounded-lg text-xs font-semibold transition flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
              >
                <Lock className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                <span>Kết Thúc Ca</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => navigate(`/grading-review/${session?._id}`)}
              className="px-3.5 py-1.5 min-h-[34px] eg-btn-gradient rounded-lg text-xs flex items-center space-x-1.5 cursor-pointer"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Duyệt Điểm</span>
            </button>
          </div>
        </div>

        {/* ── 2. TOP-RULED MONOGRAPH TELEMETRY STRIP ── */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3.5">
          {/* Card 1: Tổng bàn thi */}
          <div className="eg-cyber-card eg-folio-accent p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-semibold text-[var(--color-muted)] uppercase tracking-wider">Tổng bàn thi</span>
              <LayoutGrid className="w-4 h-4 text-[var(--color-electric)]" />
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-[var(--color-ink)] tracking-tight">{rows * cols} bàn</div>
            <div className="flex items-center space-x-1.5 mt-1.5 text-[11px] text-[var(--color-muted)] font-mono tabular-nums">
              <span className="text-[var(--color-electric)] font-bold">{rows} dãy</span>
              <span>×</span>
              <span className="text-[var(--color-electric)] font-bold">{cols} cột</span>
              <span className="opacity-40">·</span>
              <span>{room?.code || 'LAB'}</span>
            </div>
          </div>

          {/* Card 2: Thí sinh làm bài */}
          <div className="eg-cyber-card eg-folio-emerald p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-semibold text-[var(--color-muted)] uppercase tracking-wider">Đang làm bài</span>
              <Users className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 tracking-tight flex items-baseline">
              <span>{inExamCount}</span>
              <span className="text-xs font-normal text-[var(--color-muted)] font-sans ml-1.5">/ {students.length} SV</span>
            </div>
            <div className="mt-1.5">
              <span className="eg-state-cell eg-state-cell--safe font-mono tabular-nums">
                <span className="w-1.5 h-1.5 rounded-full bg-current" />
                {students.length > 0 ? Math.round((inExamCount / students.length) * 100) : 0}% hiện diện
              </span>
            </div>
          </div>

          {/* Card 3: Cảnh báo vi phạm */}
          <div className={`eg-cyber-card p-4 ${violationCount > 0 ? 'eg-folio-amber' : 'eg-folio-emerald'}`}>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-semibold text-[var(--color-muted)] uppercase tracking-wider">Cảnh báo vi phạm</span>
              <ShieldAlert className={`w-4 h-4 ${violationCount > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-[var(--color-muted)]'}`} />
            </div>
            <div className={`text-2xl font-bold font-mono tabular-nums tracking-tight ${violationCount > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-[var(--color-ink)]'}`}>
              {violationCount} bàn
            </div>
            <div className="mt-1.5">
              {violationCount > 0 ? (
                <span className="eg-state-cell eg-state-cell--warn">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>Cần quan sát</span>
                </span>
              ) : (
                <span className="eg-state-cell eg-state-cell--safe">
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  <span>An toàn tuyệt đối</span>
                </span>
              )}
            </div>
          </div>

          {/* Card 4: Điểm uy tín TB */}
          <div className={`eg-cyber-card p-4 ${avgTrust >= 85 ? 'eg-folio-emerald' : avgTrust >= 70 ? 'eg-folio-amber' : 'eg-folio-danger'}`}>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-semibold text-[var(--color-muted)] uppercase tracking-wider">Điểm uy tín TB</span>
              <Award className="w-4 h-4 text-[var(--color-electric)]" />
            </div>
            <div className={`text-2xl font-bold font-mono tabular-nums tracking-tight ${avgTrust >= 85 ? 'text-emerald-700 dark:text-emerald-400' : avgTrust >= 70 ? 'text-amber-700 dark:text-amber-400' : 'text-rose-700 dark:text-rose-400'}`}>
              {avgTrust}<span className="text-xs font-sans text-[var(--color-muted)] font-normal"> / 100</span>
            </div>
            <div className="w-full h-1.5 bg-[var(--color-paper-3)] rounded-full mt-2.5 overflow-hidden">
              <div
                className={`h-full transition-all duration-500 ${avgTrust >= 85 ? 'bg-emerald-700 dark:bg-emerald-500' : avgTrust >= 70 ? 'bg-amber-600' : 'bg-rose-700'}`}
                style={{ width: `${Math.min(100, Math.max(0, avgTrust))}%` }}
              />
            </div>
          </div>

          {/* Card 5: AI Engine Telemetry */}
          <div className={`eg-cyber-card p-4 ${
            aiHealth.faceAiHealthy && aiHealth.survHealthy
              ? 'eg-folio-emerald'
              : aiHealth.faceAiHealthy || aiHealth.survHealthy
              ? 'eg-folio-amber'
              : 'eg-folio-danger'
          }`}>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-semibold text-[var(--color-muted)] uppercase tracking-wider">Hệ thống AI</span>
              <ShieldCheck className="w-4 h-4 text-[var(--color-electric)]" />
            </div>
            <div className={`text-lg leading-snug font-bold font-mono tabular-nums tracking-tight whitespace-nowrap ${
              aiHealth.faceAiHealthy && aiHealth.survHealthy
                ? 'text-emerald-700 dark:text-emerald-400'
                : aiHealth.faceAiHealthy || aiHealth.survHealthy
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-rose-700 dark:text-rose-400'
            }`}>
              {aiHealth.faceAiHealthy === null
                ? 'Đang kiểm tra…'
                : aiHealth.faceAiHealthy && aiHealth.survHealthy
                ? '2/2 Sẵn sàng'
                : aiHealth.faceAiHealthy || aiHealth.survHealthy
                ? '1/2 Hoạt động'
                : 'Đang chờ kích hoạt AI'}
            </div>
            <div className="flex items-center space-x-2 mt-2 text-[11px] text-[var(--color-ink-2)] font-medium">
              <span className={`w-1.5 h-1.5 rounded-full ${aiHealth.faceAiHealthy ? 'bg-emerald-600' : 'bg-rose-600'}`} />
              <span>Face AI</span>
              <span className={`w-1.5 h-1.5 rounded-full ${aiHealth.survHealthy ? 'bg-emerald-600' : 'bg-rose-600'}`} />
              <span>YOLO Behavior</span>
            </div>
          </div>
        </div>

        {/* Bộ lọc nhanh sơ đồ bàn */}
        <div className="flex items-center justify-between flex-wrap gap-2 pt-1 pb-1">
          <div className="flex flex-wrap items-center gap-2">
            <Filter className="w-3.5 h-3.5 text-[var(--color-muted)]" />
            <span className="text-xs text-[var(--color-muted)] font-semibold uppercase">Lọc hiển thị:</span>
            {(['ALL', 'FLAGGED', 'IN_EXAM', 'SUSPENDED'] as const).map(mode => (
              <button
                key={mode}
                type="button"
                aria-pressed={filterMode === mode}
                onClick={() => setFilterMode(mode)}
                className={`px-3 py-1.5 min-h-[34px] rounded-lg text-xs font-semibold transition cursor-pointer flex items-center space-x-1.5 ${
                  filterMode === mode
                    ? 'eg-btn-gradient'
                    : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                }`}
              >
                <span>{mode === 'ALL' && 'Tất cả bàn'}</span>
                <span>{mode === 'FLAGGED' && `Cần lưu ý (${violationCount})`}</span>
                <span>{mode === 'IN_EXAM' && `Đang làm (${inExamCount})`}</span>
                <span>{mode === 'SUSPENDED' && 'Bị đình chỉ'}</span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--color-ink-2)]">
            <span className="flex items-center space-x-1.5"><span className="w-2.5 h-2.5 rounded-xs bg-emerald-600" /><span>Bình thường</span></span>
            <span className="flex items-center space-x-1.5"><span className="w-2.5 h-2.5 rounded-xs bg-amber-600" /><span>Cảnh báo</span></span>
            <span className="flex items-center space-x-1.5"><span className="w-2.5 h-2.5 rounded-xs bg-rose-700" /><span>Nghiêm trọng</span></span>
            <span className="flex items-center space-x-1.5"><span className="w-2.5 h-2.5 rounded-xs bg-teal-700" /><span>Giám thị tại bàn</span></span>
          </div>
        </div>

        {/* Layout: Sơ đồ phòng bên trái (75%) + Alert Feed bên phải (25%) */}
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
          {/* SƠ ĐỒ LƯỚI BÀN THI */}
          <div className="lg:col-span-3 eg-cyber-card p-5 space-y-3.5 relative overflow-hidden">
            {/* Lớp nền ảnh chụp phòng thi thực tế (khi bật chế độ OVERLAY) */}
            {room?.roomPhoto && viewMode === 'OVERLAY' && (
              <>
                <div
                  className="absolute inset-0 bg-cover bg-center pointer-events-none transition-opacity duration-300"
                  style={{
                    backgroundImage: `url(${room.roomPhoto})`,
                    opacity: 0.35,
                    filter: 'contrast(1.1) brightness(0.9)'
                  }}
                />
                <div className="absolute inset-0 bg-slate-950/30 pointer-events-none" />
              </>
            )}

            <div className="relative z-10 flex flex-wrap items-center justify-between pb-2.5 border-b border-[var(--color-rule)] gap-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                <span className="text-sm font-bold text-[var(--color-ink)] whitespace-nowrap">Sơ đồ bàn thi trực tiếp</span>
                <span className="text-xs text-[var(--color-muted)]">(Nhấp vào bàn để điều khiển, bù giờ hoặc cảnh báo)</span>
              </div>
              <span className="text-[11px] font-mono text-[var(--color-muted)]">
                {viewMode === '3D' ? 'Không gian 3D' : viewMode === 'MATRIX' ? 'Ma trận 2D' : viewMode === 'CCTV' ? 'Tường CCTV' : 'Ảnh thực tế'}
              </span>
            </div>

            {viewMode === '3D' ? (
              <ExamRoom3D
                room={room}
                session={session}
                students={students}
                violations={violations}
                postureAlerts={postureAlerts}
                onSelectSeat={(st) => setSelectedSeat(st)}
                selectedSeat={selectedSeat}
                height={580}
              />
            ) : viewMode === 'CCTV' ? (
              <CctvMultiCamWall
                room={room}
                cctvAlerts={cctvAlerts}
                onOpenConfig={() => setIsRoomConfigOpen(true)}
                onViewSnapshot={(url) => setSelectedSnapshot(url)}
              />
            ) : (
              <>
                {/* THIẾT KẾ MẶT BẰNG PHÒNG THI THỰC TẾ: CỬA RA VÀO & BÀN GIÁM THỊ */}
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800/80">
              {/* CỬA RA VÀO CHÍNH */}
              <div className="flex items-center space-x-2 px-3.5 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-400 text-xs font-bold shadow-2xs">
                <DoorOpen className="w-4 h-4" />
                <span>Cửa chính (ra vào)</span>
              </div>

              {/* BỤC GIẢNG & TRẠM ĐIỀU KHIỂN CỦA GIÁM THỊ */}
              <div className="flex-1 max-w-xl bg-slate-100 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 rounded-xl py-2 px-4 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 shadow-2xs">
                <div className="flex items-center space-x-2">
                  <span className="w-2 h-2 rounded-full bg-[var(--color-azure)]"></span>
                  <span>Bục giảng & trạm điều khiển giám thị</span>
                </div>
                <div className="flex items-center space-x-2 text-[11px] font-mono shrink-0">
                  <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 font-bold whitespace-nowrap">
                    CCTV: {Array.isArray(room?.cameras) && room.cameras.length > 0 ? `${room.cameras.length} Cam` : (room?.rtspCameraUrl ? '1 Cam' : '0 Cam')}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[var(--color-electric)]/15 text-[var(--color-royal)] dark:text-[var(--color-azure)] font-bold whitespace-nowrap">
                    Chống quá tải: Bật
                  </span>
                </div>
              </div>

              {/* CỬA PHỤ / THOÁT HIỂM */}
              <div className="flex items-center space-x-2 px-3.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 text-xs font-bold">
                <DoorOpen className="w-4 h-4 text-slate-500" />
                <span>Cửa thoát hiểm</span>
              </div>
            </div>

            {/* GRID OF DESKS HOẶC SƠ ĐỒ KÉO THẢ TỰ DO (CUSTOM SEATS X,Y) */}
            {Array.isArray(room?.customSeats) &&
            room.customSeats.some((s: any) => typeof s?.x === 'number' && typeof s?.y === 'number') ? (
              <div
                className="relative z-10 w-full h-[560px] rounded-2xl border border-dashed border-[var(--color-rule-strong)] bg-[var(--color-paper)]/55 overflow-hidden"
                style={{
                  backgroundImage:
                    'radial-gradient(rgba(100,116,139,0.22) 1px, transparent 1px)',
                  backgroundSize: '20px 20px',
                }}
              >
                {/* Cửa chính, Bảng/Bục giảng & Cửa thoát hiểm theo tọa độ kéo thả */}
                <div
                  style={{
                    left: `${room?.layoutConfig?.fixtures?.entrance?.x ?? 12}%`,
                    top: `${room?.layoutConfig?.fixtures?.entrance?.y ?? 7}%`,
                    transform: 'translate(-50%, -50%)',
                  }}
                  className="absolute z-10 flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/20 border border-emerald-500/50 text-emerald-800 dark:text-emerald-300 text-[11px] font-bold whitespace-nowrap pointer-events-none"
                >
                  <DoorOpen className="w-3.5 h-3.5" />
                  <span>Cửa chính</span>
                </div>

                <div
                  style={{
                    left: `${room?.layoutConfig?.fixtures?.podium?.x ?? 50}%`,
                    top: `${room?.layoutConfig?.fixtures?.podium?.y ?? 7}%`,
                    transform: 'translate(-50%, -50%)',
                  }}
                  className="absolute z-10 flex items-center gap-1.5 px-3.5 py-1 rounded-xl bg-cyan-500/15 border border-cyan-500/50 text-cyan-900 dark:text-cyan-200 text-[11px] font-bold whitespace-nowrap pointer-events-none"
                >
                  <span>Bảng &amp; Bục giảng ({room?.code})</span>
                </div>

                {room?.layoutConfig?.exitDoorPosition !== 'NONE' && (
                  <div
                    style={{
                      left: `${room?.layoutConfig?.fixtures?.exitDoor?.x ?? 88}%`,
                      top: `${room?.layoutConfig?.fixtures?.exitDoor?.y ?? 7}%`,
                      transform: 'translate(-50%, -50%)',
                    }}
                    className="absolute z-10 flex items-center gap-1.5 px-3 py-1 rounded-xl bg-slate-500/15 border border-slate-400/50 text-[var(--color-ink-2)] text-[11px] font-bold whitespace-nowrap pointer-events-none"
                  >
                    <DoorOpen className="w-3.5 h-3.5" />
                    <span>Cửa thoát hiểm</span>
                  </div>
                )}
                {room.customSeats.map((seat: any) => {
                  const seatKey = seat.id || `${seat.row}-${seat.col}`;
                  const isDisabled = seat.status === 'DISABLED' || room?.layoutConfig?.disabledSeats?.includes(seatKey);
                  const customLabel = seat.label || room?.layoutConfig?.customLabels?.[seatKey] || `BÀN ${seatKey}`;
                  const st = seatMap[seatKey];

                  const statusStyle = isDisabled
                    ? 'bg-rose-500/10 border-rose-400/50 text-rose-700 dark:text-rose-300 opacity-70'
                    : !st
                    ? 'bg-[var(--color-paper)]/90 border-[var(--color-rule)] text-[var(--color-muted)]'
                    : st.status === 'SUSPENDED'
                    ? 'bg-rose-500/20 border-rose-500 text-rose-800 dark:text-rose-200 ring-1 ring-rose-500/40'
                    : st.status === 'SUSPICIOUS' || st.trustScore < 70
                    ? 'bg-amber-500/20 border-amber-500 text-amber-900 dark:text-amber-200'
                    : st.status === 'SUBMITTED' || st.status === 'COMPLETED'
                    ? 'bg-slate-500/15 border-slate-400 text-slate-700 dark:text-slate-300'
                    : 'bg-emerald-500/15 border-emerald-500/60 text-emerald-900 dark:text-emerald-200';

                  return (
                    <button
                      key={seatKey}
                      type="button"
                      disabled={!st}
                      onClick={() => st && setSelectedSeat(st)}
                      style={{
                        left: `${seat.x}%`,
                        top: `${seat.y}%`,
                        transform: 'translate(-50%, -50%)',
                      }}
                      className={`absolute w-[98px] p-2 rounded-xl border text-left transition-all shadow-xs ${statusStyle} ${
                        st ? 'cursor-pointer hover:scale-105 hover:z-20' : 'cursor-default'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 text-[10px] font-mono">
                        <span title={customLabel} className="font-bold truncate">{customLabel}</span>
                        {st && (
                          <span className="font-bold shrink-0">{st.trustScore}đ</span>
                        )}
                      </div>
                      <div
                        title={st ? (st.student?.fullName || st.student?.name || st.candidateCode) : undefined}
                        className="text-[11px] font-semibold truncate mt-0.5"
                      >
                        {isDisabled
                          ? 'Khóa / Hỏng'
                          : st
                          ? (st.student?.fullName || st.student?.name || st.candidateCode)
                          : 'Trống'}
                      </div>
                      {st && Number(st.extraTimeMinutes) > 0 && (
                        <div className="mt-0.5 inline-flex items-center px-1.5 py-0.2 rounded bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30 text-[10px] font-bold font-mono">
                          +{st.extraTimeMinutes}p
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
            <div className="space-y-3 relative z-10">
              {Array.from({ length: rows }).map((_, rIdx) => {
                const rNum = rIdx + 1;
                const splitCol = room?.layoutConfig?.aisles?.[0] || Math.ceil(cols / 2);

                const renderDeskCard = (cNum: number) => {
                  const seatKey = `${rNum}-${cNum}`;
                  const isDisabled = room?.layoutConfig?.disabledSeats?.includes(seatKey);
                  const customLabel = room?.layoutConfig?.customLabels?.[seatKey] || `BÀN ${rNum}-${cNum}`;

                  if (isDisabled) {
                    return (
                      <div
                        key={seatKey}
                        className="p-2.5 rounded-xl border border-dashed border-rose-300 dark:border-rose-900/60 bg-rose-50/30 dark:bg-rose-950/20 text-rose-700 dark:text-rose-400 text-xs text-center flex flex-col justify-center items-center opacity-70 min-h-[64px]"
                        title="Bàn thi này đang tạm khóa hoặc bảo trì thiết bị"
                      >
                        <span className="font-mono text-[11px] line-through">{customLabel}</span>
                        <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400 uppercase mt-0.5">Khóa / Hỏng</span>
                      </div>
                    );
                  }

                  const st = seatMap[seatKey];
                  const isOverride = st?.proctorOverrideUntil && new Date(st.proctorOverrideUntil) > new Date();

                  const sessionStartTime = session?.startTime ? new Date(session.startTime).getTime() : 0;
                  const currentLateMinutes = sessionStartTime > 0 ? Math.floor((Date.now() - sessionStartTime) / 60000) : 0;
                  const isLateLocked = st && (st.status === 'ASSIGNED' || st.status === 'ABSENT') && currentLateMinutes >= 15 && !st.isLateUnlocked;
                  const isHiddenByFilter = st && filterMode !== 'ALL' && !filteredStudents.some(f => f._id === st._id);

                  const activePosture = st && postureAlerts[st._id] && (Date.now() - postureAlerts[st._id].time < 30000)
                    ? postureAlerts[st._id]
                    : null;

                  let cardClass = 'bg-[var(--color-paper)] border-[var(--color-rule)] text-[var(--color-muted)]';
                  if (st) {
                    if (isHiddenByFilter) {
                      cardClass = 'opacity-30 bg-[var(--color-paper-3)] border-[var(--color-rule)] text-[var(--color-muted)]';
                    } else if (activePosture) {
                      if (activePosture.event === 'POSTURE_ABSENT') {
                        cardClass = 'bg-rose-500/15 border-rose-600 text-rose-900 dark:text-rose-200';
                      } else if (activePosture.event === 'POSTURE_COLLAPSE') {
                        cardClass = 'bg-indigo-500/15 border-indigo-600 text-indigo-900 dark:text-indigo-200';
                      } else if (activePosture.event === 'POSTURE_STANDING') {
                        cardClass = 'bg-amber-500/15 border-amber-600 text-amber-900 dark:text-amber-200';
                      } else {
                        cardClass = 'bg-amber-500/12 border-amber-500 text-amber-900 dark:text-amber-200';
                      }
                    } else if (st.status === 'SUSPENDED') {
                      cardClass = 'bg-rose-500/12 border-rose-600 text-rose-900 dark:text-rose-200';
                    } else if (isOverride) {
                      cardClass = 'bg-indigo-500/12 border-indigo-600 text-indigo-900 dark:text-indigo-200';
                    } else if (isLateLocked) {
                      cardClass = 'bg-amber-500/12 border-amber-600 text-amber-900 dark:text-amber-200';
                    } else if (st.isLateUnlocked) {
                      cardClass = 'bg-[var(--color-electric)]/10 border-[var(--color-electric)] text-[var(--color-ink)]';
                    } else if (st.trustScore < 60) {
                      cardClass = 'bg-rose-500/12 border-rose-600 text-rose-900 dark:text-rose-200';
                    } else if (st.trustScore < 85) {
                      cardClass = 'bg-amber-500/12 border-amber-600 text-amber-900 dark:text-amber-200';
                    } else if (st.status === 'IN_EXAM') {
                      cardClass = 'bg-emerald-500/10 border-emerald-600/70 text-[var(--color-ink)] hover:border-emerald-600';
                    } else {
                      cardClass = 'bg-[var(--color-paper-2)] border-[var(--color-rule)] text-[var(--color-ink)]';
                    }
                  }

                  const seatContent = (
                    <>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pb-1 border-b border-slate-100 dark:border-slate-800/40 w-full">
                        <span className="font-mono font-bold text-slate-700 dark:text-slate-300 truncate max-w-[80px]">{customLabel}</span>
                        {st && (
                          <span className="flex items-center space-x-1 shrink-0">
                            <span className={`w-1.5 h-1.5 rounded-full ${st.isOnline ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'}`}></span>
                            <span className="font-mono text-[var(--color-royal)] dark:text-[var(--color-azure)] font-bold">PIN:{st.seatPin}</span>
                          </span>
                        )}
                      </div>

                      {st ? (
                        <div className="pt-1.5 space-y-1 w-full">
                          <p title={st.student?.fullName || st.student?.name || 'Thí sinh'} className="font-bold text-xs truncate text-slate-900 dark:text-white">{st.student?.fullName || st.student?.name || 'Thí sinh'}</p>
                          <p title={st.candidateCode} className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">{st.candidateCode}</p>

                          <div className="flex items-center justify-between pt-1 gap-1 flex-wrap">
                            <span className={`text-[11px] font-bold tabular-nums ${
                              st.trustScore >= 80 ? 'text-emerald-700 dark:text-emerald-400' : st.trustScore >= 60 ? 'text-amber-700 dark:text-amber-400' : 'text-rose-700 dark:text-rose-400'
                            }`}>
                              {st.trustScore}đ
                            </span>
                            {Number(st.extraTimeMinutes) > 0 && (
                              <span
                                data-testid="seat-extra-time-badge"
                                className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30 font-mono font-bold"
                              >
                                +{st.extraTimeMinutes}p
                              </span>
                            )}

                            {activePosture ? (
                              activePosture.event === 'POSTURE_ABSENT' ? (
                                <span className="text-[11px] px-1.5 py-0.5 rounded bg-rose-700 text-white font-bold">
                                  RỜI GHẾ
                                </span>
                              ) : activePosture.event === 'POSTURE_COLLAPSE' ? (
                                <span className="text-[11px] px-1.5 py-0.5 rounded bg-purple-700 text-white font-bold">
                                  GỤC XUỐNG
                                </span>
                              ) : activePosture.event === 'POSTURE_STANDING' ? (
                                <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 font-bold">
                                  ĐỨNG DẬY
                                </span>
                              ) : activePosture.event === 'POSTURE_TURN_SIDE' ? (
                                <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 font-bold">
                                  XOAY NGƯỜI
                                </span>
                              ) : activePosture.event === 'POSTURE_HAND_RAISE' ? (
                                <span className="text-[11px] px-1.5 py-0.5 rounded bg-cyan-700 text-white font-bold">
                                  GIƠ TAY
                                </span>
                              ) : activePosture.event === 'PHONE_DETECTED' ? (
                                <span className="text-[11px] px-1.5 py-0.5 rounded bg-rose-700 text-white font-bold">
                                  ĐIỆN THOẠI
                                </span>
                              ) : activePosture.event === 'BOOK_DETECTED' ? (
                                <span className="text-[11px] px-1.5 py-0.5 rounded bg-orange-700 text-white font-bold">
                                  TÀI LIỆU
                                </span>
                              ) : (
                                <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 font-bold">
                                  BẤT ĐỘNG
                                </span>
                              )
                            ) : isOverride ? (
                              <span className="text-[11px] px-1 py-0.5 rounded bg-purple-500/15 text-purple-700 dark:text-purple-300 font-semibold">
                                Tại bàn
                              </span>
                            ) : isLateLocked ? (
                              <span className="text-[11px] px-1 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 font-bold flex items-center space-x-0.5">
                                <Lock className="w-2.5 h-2.5 inline" />
                                <span>Khóa {currentLateMinutes}p</span>
                              </span>
                            ) : st.isLateUnlocked ? (
                              <span className="text-[11px] px-1 py-0.5 rounded bg-[var(--color-electric)]/15 text-[var(--color-royal)] dark:text-[var(--color-azure)] font-semibold flex items-center space-x-0.5">
                                <Unlock className="w-2.5 h-2.5 inline" />
                                <span>Đặc cách</span>
                              </span>
                            ) : st.status === 'IN_EXAM' ? (
                              <span className="text-[11px] px-1 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 font-semibold">
                                {st.currentQuestion ? `Câu ${st.currentQuestion}` : 'Làm bài'}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      ) : (
                        <div className="h-10 flex items-center justify-center text-[11px] text-slate-400 dark:text-slate-600">
                          Trống
                        </div>
                      )}
                    </>
                  );

                  if (st) {
                    return (
                      <button
                        key={seatKey}
                        type="button"
                        onClick={() => setSelectedSeat(st)}
                        aria-label={`Điều khiển ${customLabel}: ${st.student?.fullName || st.student?.name || st.candidateCode}, uy tín ${st.trustScore} điểm`}
                        className={`w-full text-left p-2.5 rounded-xl border text-xs cursor-pointer transition-all hover:scale-[1.02] ${cardClass}`}
                      >
                        {seatContent}
                      </button>
                    );
                  }

                  return (
                    <div
                      key={seatKey}
                      className={`p-2.5 rounded-xl border text-xs ${cardClass}`}
                    >
                      {seatContent}
                    </div>
                  );
                };

                return (
                  <div key={rNum} className="flex items-center space-x-3">
                    <span className="w-10 font-mono text-xs text-slate-500 font-bold shrink-0">Dãy {rNum}</span>
                    <div className="flex-1 flex items-center space-x-3">
                      {/* DÃY BÀN BÊN TRÁI */}
                      <div
                        className="flex-1 grid gap-2.5"
                        style={{ gridTemplateColumns: `repeat(${splitCol}, minmax(0, 1fr))` }}
                      >
                        {Array.from({ length: splitCol }).map((_, cIdx) => renderDeskCard(cIdx + 1))}
                      </div>

                      {/* LỐI ĐI CHÍNH GIỮA (CENTRAL WALKWAY AISLE) */}
                      <div className="hidden lg:flex flex-col items-center justify-center w-7 py-2 bg-slate-100 dark:bg-slate-950/60 rounded-xl border border-dashed border-slate-300 dark:border-slate-800/80 text-[11px] font-mono text-slate-500 font-bold shrink-0">
                        <span>L</span><span>Ố</span><span>I</span><span className="my-0.5 text-slate-400 dark:text-slate-700">•</span><span>Đ</span><span>I</span>
                      </div>

                      {/* DÃY BÀN BÊN PHẢI */}
                      <div
                        className="flex-1 grid gap-2.5"
                        style={{ gridTemplateColumns: `repeat(${cols - splitCol}, minmax(0, 1fr))` }}
                      >
                        {Array.from({ length: cols - splitCol }).map((_, cIdx) => renderDeskCard(splitCol + cIdx + 1))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            )}
          </>
        )}
      </div>

          {/* NHẬT KÝ VI PHẠM & GIÁM SÁT REALTIME (SIDEBAR) */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 shadow-sm dark:shadow-xl flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800 mb-4">
                <span className="text-sm font-bold text-slate-900 dark:text-white flex items-center space-x-2">
                  <ShieldAlert className="w-4 h-4 text-[var(--color-royal)] dark:text-[var(--color-azure)]" />
                  <span>Nhật ký giám sát trực tiếp</span>
                </span>
                <span className="w-2 h-2 rounded-full bg-[var(--color-azure)]"></span>
              </div>

              <div className="space-y-3 max-h-[560px] overflow-y-auto custom-scrollbar pr-1">
                {violations.length === 0 ? (
                  <div className="text-center py-12 text-slate-500 text-xs">
                    <CheckCircle2 className="w-8 h-8 mx-auto mb-2 text-emerald-500/40" />
                    <p>Phòng thi trật tự, chưa ghi nhận vi phạm nào.</p>
                  </div>
                ) : (
                  violations.map(v => (
                    <div
                      key={v._id}
                      className={`p-3 rounded-xl border text-xs space-y-1.5 transition-all ${
                        v.isDismissed
                          ? 'opacity-40 bg-slate-100 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                          : v.isProctorPresence
                          ? 'bg-purple-50 dark:bg-purple-950/20 border-purple-200 dark:border-purple-500/30 text-purple-900 dark:text-purple-200'
                          : v.severity === 'CRITICAL'
                          ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-500/50 text-rose-900 dark:text-rose-200'
                          : v.penalty > 0
                          ? 'bg-amber-50 dark:bg-amber-950/20 border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200'
                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-300'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                          <span className="font-bold text-[11px] flex items-center gap-1 min-w-0 break-words [overflow-wrap:anywhere]">
                            {v.isProctorPresence ? (
                              <>
                                <ShieldCheck className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 shrink-0" />
                                <span>Giám thị tại bàn</span>
                              </>
                            ) : (
                              <span className="min-w-0 break-words [overflow-wrap:anywhere]">{
                                ({
                                  SPOOF_DETECTED: 'Giả mạo ảnh / màn hình',
                                  EYE_GAZE_AWAY: 'Liếc mắt / Đảo con ngươi',
                                  HEAD_POSE_PHONE: 'Cúi sâu nghi dùng điện thoại',
                                  SUSPICIOUS_SIDE: 'Nghiêng đầu liếc bài',
                                  FACE_OCCLUDED: 'Che mặt / Vật lạ trên mặt',
                                  WINDOW_BLUR: 'Mất tiêu điểm cửa sổ',
                                  MULTIPLE_FACES: 'Nhiều người trong khung hình',
                                  NO_FACE: 'Rời khỏi khung hình',
                                  IMPERSONATION_DETECTED: 'Nghi vấn thi hộ',
                                  LOOK_AWAY: 'Nhìn lệch màn hình',
                                  PHONE_DETECTED: 'Phát hiện điện thoại',
                                  EARPHONE_DETECTED: 'Phát hiện tai nghe / thiết bị âm thanh',
                                  SUSPICIOUS_OBJECT: 'Phát hiện vật dụng khả nghi',
                                  BOOK_DETECTED: 'Phát hiện tài liệu / sách',
                                  PROCTOR_INSPECTION: 'Cán bộ coi thi kiểm tra bàn',
                                  SEB_INTEGRITY_BREACH: 'Vi phạm phần mềm khóa màn hình',
                                  MANUAL_WARNING: 'Cảnh báo thủ công từ giám thị',
                                  TAB_SWITCH: 'Chuyển tab trình duyệt',
                                  COPY_PASTE: 'Sao chép / Dán nội dung ngoài bài thi',
                                  DEVTOOLS_OPEN: 'Mở công cụ DevTools (F12)',
                                  FULLSCREEN_EXIT: 'Thoát toàn màn hình',
                                  RIGHT_CLICK: 'Click chuột phải',
                                  POSTURE_ABSENT: 'Rời khỏi vị trí ghế thi',
                                  POSTURE_STANDING: 'Đứng dậy trong giờ thi',
                                  POSTURE_COLLAPSE: 'Gục ngã xuống bàn / Sự cố y tế',
                                  POSTURE_IRREGULAR_POSTURE: 'Tư thế ngồi bất thường',
                                  POSTURE_TURN_SIDE: 'Xoay đầu / người nghi nhìn bài',
                                  POSTURE_HAND_RAISE: 'Giơ tay gọi giám thị',
                                  POSTURE_HEAD_DOWN: 'Cúi gục đầu xuống bàn',
                                  CROWDING_DETECTED: 'Tụ tập / trao đổi gần nhau',
                                  PROLONGED_IMMOBILITY: 'Bất động kéo dài (>45s)',
                                  FORCE_CHECKIN_OVERRIDE: 'Giám thị đặc cách Check-in',
                                  CHECKIN_LOCKED: 'Khóa cổng Check-in sau nhiều lần sai',
                                  TWIN_VERIFICATION_REQUIRED: 'Yêu cầu xác nhận song sinh 2 lớp',
                                  DEVICE_CHANGED: 'Đổi thiết bị / trình duyệt giữa giờ thi',
                                  CAMERA_TELEMETRY_LOST: 'Mất tín hiệu webcam giám sát',
                                  VIRTUAL_CAMERA_DETECTED: 'Phát hiện thiết bị camera ảo',
                                  SCREEN_SHARE_STOPPED: 'Dừng chia sẻ màn hình giám sát',
                                  SCREEN_SHARE_NOT_FULL: 'Chia sẻ thiếu toàn màn hình',
                                  UNAUTHORIZED_APP: 'Ứng dụng ngoài danh sách cho phép',
                                  REMOTE_CONTROL_APP_DETECTED: 'Phát hiện công cụ điều khiển từ xa / quay màn hình',
                                  PEER_MOVEMENT_IGNORED: 'Thí sinh vừa nộp bài đi ngang',
                                } as Record<string, string>)[v.type] || v.type
                              }</span>
                            )}
                          </span>
                          {!v.isProctorPresence && <span className="shrink-0">{getSeverityBadge(v.severity)}</span>}
                        </div>
                        <span className="text-[11px] text-slate-500 font-mono shrink-0">
                          {new Date(v.createdAt).toLocaleTimeString('vi-VN')}
                        </span>
                      </div>

                      <p className="text-[11px] text-slate-700 dark:text-slate-300">
                        {v.examStudent ? (
                          <>Bàn <b className="text-slate-900 dark:text-white">R{v.examStudent.seatRow}-C{v.examStudent.seatCol}</b> ({v.examStudent.candidateCode})</>
                        ) : 'Thí sinh'}
                      </p>

                      {v.metadata?.contextHint === 'RECENT_PEER_SUBMISSION_IN_ROOM' && (
                        <div className="px-2 py-1 rounded-lg bg-sky-500/15 border border-sky-500/30 text-[11px] text-sky-800 dark:text-sky-300 font-medium">
                          Có thí sinh cùng phòng vừa nộp bài trong 30s qua (có thể là thí sinh đi ngang ra cửa)
                        </div>
                      )}

                      {v.isProctorPresence ? (
                        <p className="text-[11px] text-purple-700 dark:text-purple-300">
                          AI nhận diện cán bộ: {v.proctorName || 'Coi thi'}. Miễn trừ phạt điểm uy tín.
                        </p>
                      ) : (
                        <div className="flex items-center justify-between pt-0.5">
                          <span className="text-[11px] text-rose-700 dark:text-rose-400 font-semibold">
                            {v.penalty > 0 ? `Trừ ${v.penalty} điểm uy tín` : 'Cảnh báo vi phạm'}
                          </span>

                          <div className="flex items-center space-x-1">
                            {v.snapshotUrl && (
                              <button
                                type="button"
                                onClick={() => setSelectedSnapshot(v.snapshotUrl!)}
                                className="px-2 py-1 min-h-[28px] text-[11px] bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-cyan-800 dark:text-cyan-400 rounded transition font-medium"
                              >
                                Xem ảnh
                              </button>
                            )}

                            {!v.isDismissed && (
                              <button
                                type="button"
                                onClick={() => handleDismissViolation(v._id)}
                                className="px-2 py-1 min-h-[28px] text-[11px] bg-slate-200 hover:bg-emerald-100 dark:bg-slate-800 dark:hover:bg-emerald-950 text-slate-700 hover:text-emerald-800 dark:text-slate-300 dark:hover:text-emerald-400 rounded transition"
                                title="Bỏ qua vi phạm nếu AI bắt nhầm"
                              >
                                Hủy phạt
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {v.isDismissed && (
                        <p className="text-[11px] text-slate-500 italic">
                          (Đã bỏ qua: {v.dismissReason || 'Xác nhận bắt nhầm'})
                        </p>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 flex items-center justify-between">
              <span>ExamGuard AI</span>
              <span className="text-cyan-700 dark:text-cyan-400 font-mono text-[11px]">Kết nối trực tiếp</span>
            </div>
          </div>
        </div>
      </div>

      {/* ── MODAL ĐIỀU KHIỂN BÀN THI & XEM CAMERA THÍ SINH CỦA GIÁM THỊ ── */}
      <Modal
        isOpen={Boolean(selectedSeat)}
        onClose={() => setSelectedSeat(null)}
        title={selectedSeat ? `Điều khiển bàn thi: ${selectedSeat.student?.fullName || selectedSeat.student?.name || 'Thí sinh'} (${selectedSeat.candidateCode})` : ''}
        maxWidth="max-w-4xl"
      >
        {selectedSeat && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--color-rule)]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-1 rounded-lg text-xs font-mono font-bold bg-[var(--color-electric)]/10 text-[var(--color-royal)] dark:text-[var(--color-azure)] border border-[var(--color-azure)]/25">
                  Bàn dãy {selectedSeat.seatRow} — Cột {selectedSeat.seatCol}
                </span>
                <span className="font-mono text-xs text-[var(--color-muted)]">PIN: {selectedSeat.seatPin}</span>
              </div>

              {(() => {
                const liveTrust = liveSelectedSeat?.trustScore ?? selectedSeat.trustScore;
                return (
                  <span className={`px-3 py-1 rounded-xl text-xs font-bold border flex items-center space-x-1.5 ${
                    liveTrust >= 80
                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30'
                      : liveTrust >= 60
                      ? 'bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30'
                      : 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/30'
                  }`}>
                    <span>Điểm uy tín:</span>
                    <b className="font-mono text-sm tabular-nums">{liveTrust}đ</b>
                  </span>
                );
              })()}
            </div>

            <LockdownMonitorPanel
              examStudentId={String(selectedSeat._id)}
              onReviewed={() => {
                fetchRoomState();
              }}
            />

            {/* BỐ CỤC 2 CỘT: CỘT TRÁI (CAMERA THÍ SINH) & CỘT PHẢI (CÔNG CỤ GIÁM THỊ) */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
              {/* CỘT TRÁI: LIVE WEBCAM & AI PROCTORING VISION */}
              <div className="md:col-span-5 space-y-4">
                <div className="relative rounded-xl overflow-hidden border border-[var(--color-rule)] bg-slate-950 aspect-video flex items-center justify-center group">
                  {liveStudentFrame &&
                  ((liveStudentFrame.examStudentId && String(liveStudentFrame.examStudentId) === String(selectedSeat._id)) ||
                    (liveStudentFrame.studentId && String(liveStudentFrame.studentId) === String(selectedSeat.student?._id))) ? (
                    <>
                      <img
                        src={liveStudentFrame.frameBase64}
                        alt="Camera trực tiếp của thí sinh"
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute top-2.5 left-2.5 z-20 flex items-center space-x-1.5 bg-slate-950/90 backdrop-blur-md px-2.5 py-1 rounded-lg border border-slate-800 text-[11px] text-emerald-400 font-mono">
                        <span className="w-2 h-2 rounded-full bg-rose-500"></span>
                        <span>Đang phát trực tiếp</span>
                      </div>
                    </>
                  ) : (
                    <div className="text-center px-4 space-y-2 text-slate-400">
                      <Camera className="w-8 h-8 mx-auto text-slate-500" />
                      <p className="text-xs font-semibold text-slate-200">
                        {(liveSelectedSeat?.isOnline || liveSelectedSeat?.status === 'IN_EXAM' || liveSelectedSeat?.status === 'CHECKED_IN')
                          ? 'Đang kết nối luồng Webcam thí sinh...'
                          : 'Thí sinh chưa vào buồng thi / đang ngoại tuyến'}
                      </p>
                      <p className="text-[11px] font-mono text-slate-400">
                        Luồng hình ảnh tự động truyền trực tiếp khi thí sinh mở buồng thi
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          const s = socketRef.current;
                          const activeSessionId = session?._id || sessionId;
                          if (s && activeSessionId && selectedSeat?._id) {
                            s.emit('proctor:watch_student', {
                              sessionId: String(activeSessionId),
                              studentId: selectedSeat.student?._id ? String(selectedSeat.student._id) : undefined,
                              examStudentId: String(selectedSeat._id)
                            });
                            toast.success('Đã gửi tín hiệu yêu cầu luồng Webcam thí sinh');
                          }
                        }}
                        className="mt-1 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 text-[11px] font-semibold cursor-pointer transition"
                      >
                        Kết nối lại camera
                      </button>
                    </div>
                  )}

                  {/* Thanh trạng thái góc trên bên phải */}
                  <div className="absolute top-2.5 right-2.5 z-20 flex items-center gap-1.5">
                    {Number(liveSelectedSeat?.extraTimeMinutes ?? selectedSeat.extraTimeMinutes) > 0 && (
                      <div
                        data-testid="modal-extra-time-badge"
                        className="bg-cyan-950/90 backdrop-blur-md px-2 py-1 rounded-lg border border-cyan-600/50 text-[11px] text-cyan-300 font-mono font-bold"
                      >
                        +{liveSelectedSeat?.extraTimeMinutes ?? selectedSeat.extraTimeMinutes}p bù giờ
                      </div>
                    )}
                    <div className="bg-slate-950/90 backdrop-blur-md px-2.5 py-1 rounded-lg border border-slate-800 text-[11px] text-emerald-400 font-mono">
                      {postureAlerts[selectedSeat._id]
                        ? `AI: ${postureAlerts[selectedSeat._id].event}`
                        : `Uy tín: ${liveSelectedSeat?.trustScore ?? selectedSeat.trustScore}đ`}
                    </div>
                  </div>

                  {/* Nút Chụp Snapshot Nhanh lưu bằng chứng thật */}
                  <div className="absolute bottom-2.5 right-2.5 z-20">
                    <button
                      type="button"
                      disabled={
                        savingManualSnap ||
                        !(
                          liveStudentFrame &&
                          ((liveStudentFrame.examStudentId && String(liveStudentFrame.examStudentId) === String(selectedSeat._id)) ||
                            (liveStudentFrame.studentId && String(liveStudentFrame.studentId) === String(selectedSeat.student?._id)))
                        )
                      }
                      onClick={async () => {
                        if (!liveStudentFrame?.frameBase64) return;
                        setSavingManualSnap(true);
                        try {
                          const res = await apiClient.post('/api/proctor/save-snapshot', {
                            sessionStudentId: selectedSeat._id,
                            imageBase64: liveStudentFrame.frameBase64,
                            cameraId: 'CANDIDATE_WEBCAM',
                            note: `Giám thị chụp bàn ${selectedSeat.seatRow}-${selectedSeat.seatCol}`
                          });
                          if (res.data?.success) {
                            toast.success(`Đã lưu ảnh bằng chứng bàn ${selectedSeat.seatRow}-${selectedSeat.seatCol}`);
                            fetchRoomState();
                          }
                        } catch {
                          toast.error('Lỗi lưu ảnh bằng chứng');
                        } finally {
                          setSavingManualSnap(false);
                        }
                      }}
                      className="px-2.5 py-1.5 min-h-[32px] bg-slate-900/95 hover:bg-slate-800 disabled:opacity-40 text-slate-100 rounded-lg border border-slate-700 text-[11px] font-semibold flex items-center space-x-1 backdrop-blur-sm transition active:scale-95 shadow cursor-pointer"
                      title="Chụp ảnh snapshot lưu trữ làm bằng chứng vi phạm"
                    >
                      <Camera className="w-3.5 h-3.5 text-cyan-400" />
                      <span>{savingManualSnap ? 'Đang lưu...' : 'Chụp ảnh'}</span>
                    </button>
                  </div>
                </div>

                {/* Thông tin chi tiết thí sinh & trạng thái */}
                <div className="bg-[var(--color-paper)] p-4 rounded-xl border border-[var(--color-rule)] space-y-2.5 text-xs">
                  <div className="flex justify-between items-center pb-2 border-b border-[var(--color-rule)]">
                    <span className="text-[var(--color-ink-2)]">Trạng thái thi:</span>
                    <span className="font-bold text-[var(--color-accent)] flex items-center space-x-1.5">
                      <span className={`w-2 h-2 rounded-full ${(liveSelectedSeat?.status === 'IN_EXAM' || liveSelectedSeat?.status === 'CHECKED_IN') ? 'bg-emerald-600' : 'bg-[var(--color-accent)]'}`}></span>
                      <span>
                        {liveSelectedSeat?.status === 'IN_EXAM'
                          ? 'Đang làm bài'
                          : liveSelectedSeat?.status === 'CHECKED_IN'
                          ? 'Đã điểm danh'
                          : liveSelectedSeat?.status === 'SUBMITTED'
                          ? 'Đã nộp bài'
                          : liveSelectedSeat?.status === 'ASSIGNED'
                          ? 'Chờ vào thi'
                          : liveSelectedSeat?.status}
                      </span>
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-[var(--color-ink-2)]">Câu hỏi hiện tại:</span>
                    <span className="font-bold text-[var(--color-ink)] font-mono tabular-nums">
                      {liveSelectedSeat?.currentQuestion ? `Câu ${liveSelectedSeat.currentQuestion}` : 'Đang xử lý'}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-[var(--color-ink-2)]">Mã phách ẩn danh:</span>
                    <span className="font-mono text-[var(--color-ink)] font-semibold">{liveSelectedSeat?.blindCode || '—'}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-[var(--color-ink-2)]">Chế độ giám sát AI:</span>
                    <span className={`font-mono text-[11px] font-bold px-2 py-0.5 rounded border ${
                      liveSelectedSeat?.isCheckInLocked
                        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-500/30'
                        : liveSelectedSeat?.forceCheckIn?.isForced
                        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30'
                        : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/30'
                    }`}>
                      {liveSelectedSeat?.isCheckInLocked
                        ? 'Khóa Check-in'
                        : ({
                            KYC_1_TO_1: 'Đối chiếu KYC 1-1',
                            SESSION_ANCHOR_1_TO_1: 'Neo ảnh phiên 1-1',
                            POSE_AND_BROWSER_ONLY: 'Tư thế & Trình duyệt',
                            MANUAL_PROCTOR_ONLY: 'Giám thị thủ công',
                          }[liveSelectedSeat?.biometricMonitorMode || 'KYC_1_TO_1'] || 'Đối chiếu KYC 1-1')}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-[var(--color-ink-2)]">Kết nối thí sinh:</span>
                    <span className={`font-mono text-[11px] font-semibold ${liveSelectedSeat?.isOnline ? 'text-emerald-700 dark:text-emerald-400' : 'text-[var(--color-muted)]'}`}>
                      {liveSelectedSeat?.isOnline ? 'Trực tuyến' : 'Ngoại tuyến'}
                    </span>
                  </div>
                </div>
              </div>

              {/* CỘT PHẢI: BẢNG ĐIỀU KHIỂN & CÔNG CỤ CỦA GIÁM THỊ */}
              <div className="md:col-span-7 space-y-4 text-xs">
                {/* 1. Gửi cảnh báo nhắc nhở */}
                <div className="bg-[var(--color-paper)] p-3.5 rounded-2xl border border-[var(--color-rule)] space-y-2">
                  <label htmlFor="proctor-warning-msg" className="font-bold text-[var(--color-ink)] flex items-center space-x-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                    <span>1. Gửi cảnh báo trực tiếp cho thí sinh:</span>
                  </label>
                  <input
                    id="proctor-warning-msg"
                    type="text"
                    value={warningMsg}
                    onChange={e => setWarningMsg(e.target.value)}
                    className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl p-2.5 text-base sm:text-xs text-[var(--color-ink)] focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    onClick={handleSendWarning}
                    disabled={actionLoading}
                    className="w-full py-2 min-h-[38px] bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold rounded-xl transition shadow-sm active:scale-95 disabled:opacity-50"
                  >
                    Gửi Cảnh Báo Trực Tiếp (-5đ Uy Tín)
                  </button>
                </div>

                {/* 2. Tạm dừng giám sát 2 phút (Proctor Override) */}
                <div className="bg-[var(--color-paper)] p-3.5 rounded-2xl border border-[var(--color-rule)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-[var(--color-ink)] flex items-center space-x-1.5">
                      <PauseCircle className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                      <span>2. Tạm dừng AI giám sát (2 phút Override):</span>
                    </span>
                    <span className="text-[11px] text-[var(--color-muted)] block mt-0.5">Khử trừ điểm khi Giám thị đứng cạnh hỗ trợ kỹ thuật tại bàn</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleProctorOverride}
                    disabled={actionLoading}
                    className="px-4 py-2 min-h-[38px] bg-purple-700 hover:bg-purple-600 text-white rounded-xl font-bold transition shadow-sm active:scale-95 disabled:opacity-50 shrink-0"
                  >
                    Bật Override
                  </button>
                </div>

                {/* 3. Cộng bù giờ */}
                <div className="bg-[var(--color-paper)] p-3.5 rounded-2xl border border-[var(--color-rule)] space-y-2">
                  <span className="font-bold text-[var(--color-ink)] flex items-center space-x-1.5">
                    <Clock className="w-4 h-4 text-cyan-700 dark:text-cyan-400" />
                    <span>3. Cộng bù giờ (khi thí sinh gặp sự cố mạng/máy tính):</span>
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    <button type="button" onClick={() => handleAddExtraTime(5)} className="py-2 min-h-[36px] bg-[var(--color-paper-2)] hover:bg-[var(--color-paper-3)] text-cyan-700 dark:text-cyan-300 border border-[var(--color-rule)] rounded-xl transition font-bold shadow-2xs">+5 phút</button>
                    <button type="button" onClick={() => handleAddExtraTime(10)} className="py-2 min-h-[36px] bg-[var(--color-paper-2)] hover:bg-[var(--color-paper-3)] text-cyan-700 dark:text-cyan-300 border border-[var(--color-rule)] rounded-xl transition font-bold shadow-2xs">+10 phút</button>
                    <button type="button" onClick={() => handleAddExtraTime(15)} className="py-2 min-h-[36px] bg-[var(--color-paper-2)] hover:bg-[var(--color-paper-3)] text-cyan-700 dark:text-cyan-300 border border-[var(--color-rule)] rounded-xl transition font-bold shadow-2xs">+15 phút</button>
                  </div>
                </div>

                {/* 4. Mở Bàn Cho Thí Sinh Đi Muộn (Đặc cách) */}
                {(() => {
                  const sStartTime = session?.startTime ? new Date(session.startTime).getTime() : 0;
                  const lateMins = sStartTime > 0 ? Math.floor((Date.now() - sStartTime) / 60000) : 0;
                  const currentStatus = liveSelectedSeat?.status || selectedSeat.status;
                  const alreadyEntered = ['CHECKED_IN', 'IN_EXAM', 'SUSPICIOUS', 'SUBMITTED', 'COMPLETED'].includes(currentStatus);
                  const isLateLocked = !alreadyEntered && (currentStatus === 'ASSIGNED' || currentStatus === 'ABSENT') && lateMins >= 15 && !selectedSeat.isLateUnlocked;

                  return (
                    <div className="bg-[var(--color-paper)] p-3.5 rounded-2xl border border-[var(--color-rule)] space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[var(--color-ink)] flex items-center space-x-1.5">
                          <Unlock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                          <span>4. Mở bàn thí sinh đi muộn (Đặc cách):</span>
                        </span>
                        <span className={`text-[11px] font-bold px-2 py-0.5 rounded whitespace-nowrap ${
                          alreadyEntered
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                            : isLateLocked
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30'
                            : 'bg-[var(--color-paper-3)] border border-[var(--color-rule)] text-[var(--color-ink-2)]'
                        }`}>
                          {alreadyEntered
                            ? (currentStatus === 'SUBMITTED' || currentStatus === 'COMPLETED' ? 'Đã nộp bài' : 'Đã vào thi')
                            : lateMins >= 15
                            ? `Muộn ${lateMins}p (Bàn bị khóa)`
                            : `Muộn ${Math.max(0, lateMins)}p (<15p)`}
                        </span>
                      </div>

                      {alreadyEntered ? (
                        <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/25 rounded-xl text-emerald-700 dark:text-emerald-300 text-[11px] flex items-center space-x-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Thí sinh đã vào phòng thi ({currentStatus === 'SUBMITTED' || currentStatus === 'COMPLETED' ? 'đã nộp bài' : 'đang làm bài'}), không cần mở khóa đi muộn.</span>
                        </div>
                      ) : selectedSeat.isLateUnlocked ? (
                        <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/25 rounded-xl text-emerald-700 dark:text-emerald-300 text-[11px] flex items-center space-x-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Bàn thi này đã được mở đặc cách lúc {selectedSeat.lateUnlockedAt ? new Date(selectedSeat.lateUnlockedAt).toLocaleTimeString('vi-VN') : 'trước đó'}.</span>
                        </div>
                      ) : lateMins < 15 ? (
                        <div className="p-2.5 bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl text-[var(--color-ink-2)] text-[11px]">
                          Thí sinh đến muộn dưới 15 phút. Theo quy chế thi, thí sinh vẫn được tự do đăng nhập và làm bài bình thường.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <input
                            type="text"
                            aria-label="Lý do mở bàn cho thí sinh đi muộn"
                            value={lateReason}
                            onChange={e => setLateReason(e.target.value)}
                            placeholder="Lý do mở bàn (vd: Có xác nhận sự cố từ Hội đồng thi)..."
                            className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl p-2 text-base sm:text-xs text-[var(--color-ink)] focus:outline-none focus:border-amber-500"
                          />
                          <button
                            type="button"
                            onClick={handleUnlockLateStudent}
                            disabled={actionLoading}
                            className="w-full py-2 min-h-[38px] bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold rounded-xl transition shadow-sm flex items-center justify-center space-x-1.5 disabled:opacity-50"
                          >
                            <Unlock className="w-3.5 h-3.5" />
                            <span>Xác Nhận Mở Bàn Cho Thí Sinh Đi Muộn</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* 4B. Force Check-in Đặc Cách */}
                <div className="bg-[var(--color-paper)] p-3.5 rounded-2xl border border-blue-500/30 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[var(--color-ink)] flex items-center space-x-1.5">
                      <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      <span>4B. Mở khóa đặc cách vào phòng thi:</span>
                    </span>
                    {selectedSeat.isCheckInLocked && (
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                        Đang khóa điểm danh
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      aria-label="Nhóm lý do mở khóa đặc cách"
                      value={forceCategory}
                      onChange={e => setForceCategory(e.target.value as any)}
                      className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl px-2.5 py-2 text-base sm:text-[11px] text-[var(--color-ink)]"
                    >
                      <option value="NO_KYC">Chưa đăng ký / Lỗi ảnh mẫu</option>
                      <option value="LIGHTING_FAIL">Ngược sáng / Không khớp khuôn mặt</option>
                      <option value="TWIN_AMBIGUITY">Xác nhận trùng khớp thủ công</option>
                      <option value="MEDICAL_BANDAGE">Chấn thương / Che vùng mặt</option>
                      <option value="CAMERA_ERROR">Hỏng camera thiết bị</option>
                      <option value="OTHER">Lý do đặc cách khác</option>
                    </select>
                    <select
                      aria-label="Chế độ giám sát sinh trắc học"
                      value={forceMonitorMode}
                      onChange={e => setForceMonitorMode(e.target.value as any)}
                      className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl px-2.5 py-2 text-base sm:text-[11px] text-[var(--color-ink)]"
                    >
                      <option value="SESSION_ANCHOR_1_TO_1">Neo ảnh phiên thi (nếu có camera)</option>
                      <option value="POSE_AND_BROWSER_ONLY">Chỉ theo dõi tư thế & trình duyệt</option>
                      <option value="MANUAL_PROCTOR_ONLY">Giám thị quan sát thủ công</option>
                    </select>
                  </div>
                  <input
                    type="text"
                    aria-label="Ghi chú xác minh mở khóa đặc cách"
                    value={forceReason}
                    onChange={e => setForceReason(e.target.value)}
                    placeholder="Ghi chú xác minh (ví dụ: Đã kiểm tra thẻ SV)..."
                    className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl p-2 text-base sm:text-xs text-[var(--color-ink)]"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!selectedSeat) return;
                      try {
                        setActionLoading(true);
                        const snapshotBase64 =
                          liveStudentFrame && liveStudentFrame.examStudentId === selectedSeat._id
                            ? liveStudentFrame.frameBase64
                            : '';
                        const res = await apiClient.post('/api/proctor/force-checkin', {
                          examStudentId: selectedSeat._id,
                          reasonCategory: forceCategory,
                          biometricMonitorMode: forceMonitorMode,
                          reason: forceReason,
                          snapshotBase64,
                        });
                        if (res.data?.success) {
                          toast.success(res.data.message || 'Đã mở khóa đặc cách thành công!');
                          fetchRoomState();
                          setSelectedSeat(null);
                        }
                      } catch (err: any) {
                        toast.error(err.response?.data?.message || 'Không thể mở khóa đặc cách');
                      } finally {
                        setActionLoading(false);
                      }
                    }}
                    disabled={actionLoading}
                    className="w-full py-2 min-h-[38px] eg-btn-gradient text-white font-bold rounded-xl transition shadow-sm flex items-center justify-center space-x-1.5 disabled:opacity-50"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Mở khóa đặc cách ngay</span>
                  </button>
                </div>

                {/* 5. Đình chỉ thi khẩn cấp */}
                <button
                  type="button"
                  onClick={handleSuspend}
                  disabled={actionLoading}
                  className="w-full py-2.5 min-h-[40px] bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-xl transition shadow-sm flex items-center justify-center space-x-2 active:scale-95 disabled:opacity-50"
                >
                  <Ban className="w-4 h-4" />
                  <span>Đình chỉ thi & khóa bài ngay</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* ── MODAL XEM ẢNH SNAPSHOT BẰNG CHỨNG ── */}
      <Modal
        isOpen={Boolean(selectedSnapshot)}
        onClose={() => setSelectedSnapshot(null)}
        title="Bằng chứng vi phạm từ Camera"
        maxWidth="max-w-lg"
      >
        {selectedSnapshot && (
          <div className="space-y-4">
            <div className="rounded-xl overflow-hidden bg-slate-950 aspect-video flex items-center justify-center border border-[var(--color-rule)]">
              {snapshotLoadError ? (
                <span className="text-xs text-slate-400 px-4 text-center">
                  Không thể tải ảnh snapshot bằng chứng
                </span>
              ) : (
                <img
                  src={selectedSnapshot}
                  alt="Ảnh bằng chứng vi phạm từ camera"
                  className="w-full h-full object-contain"
                  onError={() => setSnapshotLoadError(true)}
                />
              )}
            </div>

            <button
              type="button"
              onClick={() => setSelectedSnapshot(null)}
              className="w-full py-2.5 min-h-[40px] bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink)] text-xs font-semibold rounded-xl transition"
            >
              Đóng
            </button>
          </div>
        )}
      </Modal>

      {/* MODAL CẤU HÌNH SƠ ĐỒ PHÒNG THI & CHỖ NGỒI TRỰC QUAN */}
      {room && (
        <RoomLayoutConfigModal
          isOpen={isRoomConfigOpen}
          onClose={() => setIsRoomConfigOpen(false)}
          room={room}
          onSave={(updatedRoom) => {
            setRoom(updatedRoom);
            if (updatedRoom?.roomPhoto && updatedRoom?.layoutConfig?.viewMode === 'OVERLAY') {
              setViewMode('OVERLAY');
            }
            fetchRoomState();
          }}
        />
      )}

      {/* MODAL BẬT/TẮT TÙY CHỌN CÔNG CỤ AI & CHỐNG GIAN LẬN LIVE */}
      <Modal
        isOpen={showProctorConfigModal}
        onClose={() => setShowProctorConfigModal(false)}
        title="Bật / Tắt công cụ giám sát AI (Ca thi hiện tại)"
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            {[
              { k: 'enableFaceCheckIn', label: 'Bắt buộc điểm danh khuôn mặt' },
              { k: 'enableContinuousFaceVerify', label: 'Xác thực khuôn mặt liên tục' },
              { k: 'enableHeadPoseTracking', label: 'Theo dõi hướng nhìn 3D' },
              { k: 'enableFaceOcclusionCheck', label: 'Phát hiện che mặt / vật lạ' },
              { k: 'enableEyeGazeTracking', label: 'Quan sát ánh nhìn & con ngươi' },
              { k: 'enableLivenessCheck', label: 'Chống giả mạo khuôn mặt thật' },
              { k: 'enableMultipleFacesFilter', label: 'Lọc nền nhiều khuôn mặt' },
              { k: 'enableStaffWhitelist', label: 'Miễn trừ giám thị kiểm tra' },
              { k: 'enableCctvSurveillance', label: 'Giám sát camera phòng thi' },
              { k: 'enableYoloForWebcam', label: 'Nhận diện vật thể webcam' },
              { k: 'enableAntiCheatBrowser', label: 'Chống chuyển thẻ trình duyệt' },
              { k: 'allowInternalCopyPaste', label: 'Cho phép Copy/Paste nội bộ' },
              { k: 'enableWindowBlurCheck', label: 'Bắt rời tiêu điểm cửa sổ' },
              { k: 'enableEarlyEntryLimit', label: 'Giới hạn mở phòng sớm' },
              { k: 'enableLateLock15m', label: 'Khóa thí sinh vào muộn' },
            ].map(opt => (
              <label key={opt.k} htmlFor={`proctor-cfg-${opt.k}`} className="flex items-center justify-between p-2.5 min-h-[42px] rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] cursor-pointer hover:border-[var(--color-azure)]/50 transition">
                <span className="text-[var(--color-ink)] font-medium">{opt.label}</span>
                <input
                  id={`proctor-cfg-${opt.k}`}
                  type="checkbox"
                  checked={Boolean(proctorConfigDraft[opt.k])}
                  onChange={e => setProctorConfigDraft(prev => ({ ...prev, [opt.k]: e.target.checked }))}
                  className="rounded border-[var(--color-rule)] text-teal-600 focus:ring-teal-500"
                />
              </label>
            ))}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-[var(--color-rule)] text-xs">
            <div className="space-y-1">
              <label htmlFor="live-cfg-early" className="block text-[11px] font-semibold text-[var(--color-muted)]">
                Mở vào trước (phút)
              </label>
              <input
                id="live-cfg-early"
                type="number"
                min={0}
                max={240}
                value={proctorConfigDraft.earlyCheckInMinutes ?? 30}
                onChange={(e) => setProctorConfigDraft((prev) => ({ ...prev, earlyCheckInMinutes: Math.max(0, Number(e.target.value) || 0) }))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] font-mono font-bold text-[var(--color-ink)]"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="live-cfg-late" className="block text-[11px] font-semibold text-[var(--color-muted)]">
                Khóa đi muộn (phút)
              </label>
              <input
                id="live-cfg-late"
                type="number"
                min={1}
                max={120}
                value={proctorConfigDraft.lateLockMinutes ?? 15}
                onChange={(e) => setProctorConfigDraft((prev) => ({ ...prev, lateLockMinutes: Math.max(1, Number(e.target.value) || 15) }))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] font-mono font-bold text-[var(--color-ink)]"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="live-cfg-wcfps" className="block text-[11px] font-semibold text-[var(--color-muted)]">
                FPS Webcam (5–30)
              </label>
              <input
                id="live-cfg-wcfps"
                type="number"
                min={5}
                max={30}
                value={proctorConfigDraft.webcamCaptureFps ?? 15}
                onChange={(e) => setProctorConfigDraft((prev) => ({ ...prev, webcamCaptureFps: Math.max(5, Math.min(30, Number(e.target.value) || 15)) }))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] font-mono font-bold text-[var(--color-ink)]"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="live-cfg-livefps" className="block text-[11px] font-semibold text-[var(--color-muted)]">
                FPS Xem trực tiếp (1–30)
              </label>
              <input
                id="live-cfg-livefps"
                type="number"
                min={1}
                max={30}
                value={proctorConfigDraft.proctorLiveFeedFps ?? 15}
                onChange={(e) => setProctorConfigDraft((prev) => ({ ...prev, proctorLiveFeedFps: Math.max(1, Math.min(30, Number(e.target.value) || 15)) }))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] font-mono font-bold text-[var(--color-ink)]"
              />
            </div>
          </div>
          <div className="flex justify-end space-x-2 pt-2">
            <button
              type="button"
              onClick={() => setShowProctorConfigModal(false)}
              className="px-4 py-2 min-h-[38px] rounded-xl text-xs font-semibold bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink)]"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={async () => {
                const targetSid = session?._id || sessionId;
                if (!targetSid) return;
                try {
                  const res = await apiClient.put(`/api/exam/sessions/${targetSid}/proctor-config`, {
                    proctorConfig: proctorConfigDraft,
                  });
                  if (res.data?.success) {
                    toast.success('Đã cập nhật & đồng bộ cấu hình AI tới toàn phòng thi!');
                    setShowProctorConfigModal(false);
                  }
                } catch (err: any) {
                  toast.error(err.response?.data?.message || 'Lỗi lưu cấu hình');
                }
              }}
              className="px-4 py-2 min-h-[38px] rounded-xl text-xs font-bold bg-teal-700 hover:bg-teal-600 text-white"
            >
              Lưu & Áp Dụng Ngay
            </button>
          </div>
        </div>
      </Modal>

      {/* ── XÁC NHẬN ĐÌNH CHỈ THI THÍ SINH ── */}
      <ConfirmDialog
        isOpen={showSuspendConfirm}
        onClose={() => setShowSuspendConfirm(false)}
        onConfirm={executeSuspend}
        loading={actionLoading}
        title={selectedSeat ? `Đình chỉ thi thí sinh ${selectedSeat.candidateCode}?` : 'Đình chỉ thi thí sinh?'}
        description="Bài thi của thí sinh sẽ bị khóa ngay lập tức trên hệ thống và không thể tiếp tục làm bài."
        confirmLabel="Xác nhận đình chỉ"
        cancelLabel="Hủy bỏ"
        variant="danger"
      />

      {/* ── XÁC NHẬN KẾT THÚC CA THI ── */}
      <ConfirmDialog
        isOpen={showEndSessionConfirm}
        onClose={() => setShowEndSessionConfirm(false)}
        onConfirm={executeEndSession}
        loading={actionLoading}
        title="Kết thúc ca thi và đóng buồng thi?"
        description="Toàn bộ bài làm đang mở sẽ được tự động thu nhận, hệ thống chấm điểm trắc nghiệm và niêm phong buồng thi để chuyển sang rà soát."
        confirmLabel="Kết thúc ca thi"
        cancelLabel="Tiếp tục giám sát"
        variant="warning"
      />
    </div>
  );
}
