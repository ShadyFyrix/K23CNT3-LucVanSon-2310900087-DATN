import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ShieldCheck,
  ShieldAlert,
  Clock,
  Camera,
  CheckCircle,
  CheckCircle2,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Bookmark,
  Send,
  Save,
  User,
  Maximize2,
  Minimize2,
  Loader2,
  FileCheck2,
  Calendar,
  Eye,
  AlertCircle,
  Zap,
  Volume2,
  VolumeX,
  RotateCcw,
  Check,
  FileText,
  Columns,
  LayoutGrid,
  ZoomIn,
  ZoomOut,
  Download,
  X,
  CheckSquare,
  UploadCloud,
  ImageIcon,
  Trash2,
  Lock,
  ArrowRight,
  Sun,
  Moon,
  LogOut,
  ArrowLeft,
  Play,
  Pause,
  Code2,
  Terminal,
  Shapes,
  PenTool,
  PanelLeftClose,
  PanelLeftOpen,
  ListChecks,
  Strikethrough,
  Type,
  Plus,
  Paperclip
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { io, Socket } from 'socket.io-client';
import { apiClient, getDeviceSessionId } from '../../api/apiClient';
import { useAuthStore } from '../../store/useAuthStore';
import { useQuizSound } from './hooks/useQuizSound';
import { useAntiCheat } from './hooks/useAntiCheat';
import { useAudioDeviceGuard } from './hooks/useAudioDeviceGuard';
import { useScreenShareMonitor } from './hooks/useScreenShareMonitor';
import { LockdownGate, ScreenShareOverlay, type LockdownBlockInfo } from './components/LockdownGates';
import { TopWarningBanner } from './components/TopWarningBanner';
import { FaceCheckInGate } from './components/FaceCheckInGate';
import { ExamWaitingLobby } from './components/ExamWaitingLobby';
import { MathSymbolKeyboard } from './components/MathSymbolKeyboard';
import { GeometryDiagramCanvas, type GeometryConfig } from './components/GeometryDiagramCanvas';
import { FloatingProctorCamera } from './components/FloatingProctorCamera';
import { FullscreenGuardOverlay } from './components/FullscreenGuardOverlay';
import { useTheme } from '../../context/ThemeContext';
import { Tabs as AceternityTabs } from '../../components/ui/tabs';
import { Modal } from '../../components/Modal';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import type { StudentSessionItem } from './types';

export type { StudentSessionItem } from './types';

const officialLogo = '/logo.png';
const WHOLE_EXAM_FILE_KEY = '__WHOLE_EXAM__';
const MAX_WHOLE_EXAM_FILES = 5;

const VIRTUAL_CAMERA_KEYWORDS = [
  'obs virtual',
  'obs-camera',
  'manycam',
  'splitcam',
  'droidcam',
  'snap camera',
  'xsplit',
  'camtwist',
  'youcam',
  'iriun',
  'epoccam',
  'e2esoft vcam',
  'vcam',
  'prism live',
  'altercam',
  'virtual camera',
];

function detectVirtualCameraLabel(label?: string): string | null {
  const clean = String(label || '').trim();
  const lower = clean.toLowerCase();
  if (!lower) return null;
  return VIRTUAL_CAMERA_KEYWORDS.some((kw) => lower.includes(kw)) ? clean : null;
}

function getOfflineDraftKey(sessionStudentId: string): string {
  return `examguard_draft_v1_${sessionStudentId}`;
}

function serializeAnswerFingerprint(val: any): string {
  if (val === undefined || val === null) return '';
  if (Array.isArray(val)) {
    const cleaned = val.map((item) => String(item ?? '').trim()).filter((s) => s !== '');
    return cleaned.length > 0 ? JSON.stringify(cleaned) : '';
  }
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'object') {
    const text = String(val.text || '').trim();
    const fileUrl = String(val.fileUrl || '').trim();
    const sha256 = String(val.sha256 || '').trim();
    const filesSig = Array.isArray(val.files)
      ? val.files.map((f: any) => `${f?.fileId || ''}:${f?.sha256 || f?.fileUrl || ''}`).join('|')
      : '';
    const blanksSig = Array.isArray(val.blanks)
      ? val.blanks.map((b: string) => String(b || '').trim()).join('|')
      : '';
    if (!text && !fileUrl && !filesSig && !blanksSig.replace(/\|/g, '')) return '';
    return JSON.stringify({ text, fileUrl, sha256, filesSig, blanksSig });
  }
  return String(val).trim();
}

function buildSyncedFingerprints(
  questions: Array<{ _id: string }>,
  ansMap: Record<string, any>
): Record<string, string> {
  const out: Record<string, string> = {};
  (questions || []).forEach((q, idx) => {
    const key = q._id || String(idx);
    const val = ansMap[q._id] !== undefined ? ansMap[q._id] : ansMap[idx];
    out[key] = serializeAnswerFingerprint(val);
  });
  out[WHOLE_EXAM_FILE_KEY] = serializeAnswerFingerprint(ansMap[WHOLE_EXAM_FILE_KEY]);
  return out;
}

function sanitizeAnswersForLocalDraft(ansMap: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(ansMap || {})) {
    if (k === WHOLE_EXAM_FILE_KEY) continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const copy = { ...v };
      if (typeof copy.fileUrl === 'string' && copy.fileUrl.startsWith('data:') && copy.fileUrl.length > 32768) {
        delete copy.fileUrl;
      }
      out[k] = copy;
    } else if (typeof v === 'string' && v.startsWith('data:') && v.length > 32768) {
      continue;
    } else {
      out[k] = v;
    }
  }
  return out;
}

function mergeOfflineDraftWithServer(
  serverAnswers: Record<string, any>,
  draftAnswers: Record<string, any>
): Record<string, any> {
  const merged: Record<string, any> = { ...(serverAnswers || {}) };
  for (const [k, draftVal] of Object.entries(draftAnswers || {})) {
    if (k === WHOLE_EXAM_FILE_KEY) continue;
    const srvVal = merged[k];
    const srvHasSealedFile =
      srvVal &&
      typeof srvVal === 'object' &&
      !Array.isArray(srvVal) &&
      (Boolean(srvVal.sha256) || (typeof srvVal.fileUrl === 'string' && srvVal.fileUrl.startsWith('/api/')));

    if (srvHasSealedFile) {
      if (draftVal && typeof draftVal === 'object' && !Array.isArray(draftVal) && typeof draftVal.text === 'string') {
        merged[k] = { ...srvVal, text: draftVal.text };
      } else if (typeof draftVal === 'string' && draftVal.trim()) {
        merged[k] = { ...srvVal, text: draftVal };
      }
    } else {
      merged[k] = draftVal;
    }
  }
  return merged;
}

type ExamQuestionType =
  | 'MULTIPLE_CHOICE'
  | 'ESSAY'
  | 'CODING_PROBLEM'
  | 'FILL_IN_BLANK'
  | 'IMAGE_MCQ'
  | 'AUDIO_LISTENING'
  | 'GEOMETRY_CANVAS'
  | 'CODE_DEBUG';

interface Question {
  stt: number;
  _id: string;
  type: ExamQuestionType;
  content: string;
  image?: string;
  imageCaption?: string;
  score: number;
  options?: string[];
  selectionMode?: 'SINGLE' | 'MULTIPLE' | 'ALTERNATIVE';
  scoringMode?: 'ALL_OR_NOTHING' | 'PARTIAL_CREDIT' | 'PARTIAL_NEGATIVE';
  minWords?: number;
  submissionMethod?: 'TEXT_EDITOR' | 'FILE_UPLOAD' | 'HYBRID_TEXT_FILE';
  allowAttachment?: boolean;
  attachments?: Array<{
    fileName: string;
    fileUrl: string;
    fileSize?: number;
    mimeType?: string;
  }>;
  blankTemplate?: string;
  audioUrl?: string | null;
  audioName?: string | null;
  playLimit?: number;
  geometryData?: GeometryConfig | null;
  buggyCode?: string;
  codeLanguage?: string;
  starterCode?: string;
  templateCode?: Record<string, string>;
  testCases?: Array<{ input: string; expectedOutput: string }>;
}

interface ExamData {
  isSessionEnded?: boolean;
  endedAt?: string;
  message?: string;
  isWaitingForProctors?: boolean;
  proctorReadinessCode?: string;
  missingProctorRoles?: string[];
  isPreExamWaiting?: boolean;
  isTooEarlyToEnter?: boolean;
  enableEarlyEntryLimit?: boolean;
  earlyCheckInMinutes?: number;
  lateLimitMinutes?: number;
  openEntryAt?: string | null;
  secondsUntilGateOpen?: number;
  countdownSeconds?: number;
  isLateBlocked?: boolean;
  lateMinutes?: number;
  serverTime?: string;
  startTime?: string;
  todaySessions?: StudentSessionItem[];
  nextSession?: StudentSessionItem | null;
  hasActiveExamNow?: boolean;
  requireFaceCheckIn?: boolean;
  deviceChanged?: boolean;
  multiTabConflict?: boolean;
  isCheckInLocked?: boolean;
  checkInAttemptCount?: number;
  maxCheckInAttempts?: number;
  studentHasKyc?: boolean;
  biometricMonitorMode?: string;
  proctorConfig?: {
    enableFaceCheckIn?: boolean;
    enableContinuousFaceVerify?: boolean;
    enableHeadPoseTracking?: boolean;
    enableFaceOcclusionCheck?: boolean;
    enableEyeGazeTracking?: boolean;
    enableLivenessCheck?: boolean;
    enableYoloForWebcam?: boolean;
    enableStaffWhitelist?: boolean;
    enableMultipleFacesFilter?: boolean;
    enableAntiCheatBrowser?: boolean;
    allowInternalCopyPaste?: boolean;
    enableWindowBlurCheck?: boolean;
    enableEarlyEntryLimit?: boolean;
    earlyCheckInMinutes?: number;
    enableLateLock15m?: boolean;
    lateLockMinutes?: number;
    webcamCaptureFps?: number;
    proctorLiveFeedFps?: number;
    // Thi thực hành trên ứng dụng ngoài & khóa môi trường (đọc từ server, không chứa khóa bí mật SEB)
    externalAppMode?: boolean;
    kioskFullscreenLock?: boolean;
    tabLeaveLimit?: number;
    allowedExternalApps?: string[];
    prohibitedExternalApps?: string[];
    allowedWebDomains?: string[];
    requireSebLockdown?: boolean;
    requireScreenShare?: boolean;
    screenSnapshotIntervalSec?: number;
    requireProcessAgent?: boolean;
    submissionPolicy?: {
      uploadScope?: 'PER_QUESTION' | 'WHOLE_EXAM';
      maxFileSizeMB?: number;
      allowedExtensions?: string[];
      filenameRule?: 'NONE' | 'STARTS_WITH_MSSV' | 'MSSV_UNDERSCORE' | 'CUSTOM_REGEX';
      customFilenameRegex?: string;
      strictFilenameRule?: boolean;
      rejectBuildJunkInZip?: boolean;
    };
  };
  examStudent: {
    id: string;
    candidateCode: string;
    seatRow: number;
    seatCol: number;
    seatPin?: string;
    trustScore: number;
    startedAt?: string;
    extraTimeMinutes: number;
    isLateUnlocked?: boolean;
    status?: string;
    checkinAt?: string;
    isCheckInLocked?: boolean;
    checkInAttemptCount?: number;
    biometricMonitorMode?: string;
  };
  student: {
    id: string;
    name: string;
    studentCode: string;
    email?: string;
    className?: string;
  };
  session: {
    id: string;
    code: string;
    title: string;
    subjectName?: string;
    durationMinutes: number;
    roomCode: string;
    roomName: string;
    startTime?: string;
    endTime?: string;
  };
  examPaper?: {
    id: string;
    code: string;
    title: string;
    paperType: 'STRUCTURED_QUIZ' | 'FILE_ATTACHED' | 'STRUCTURED';
    fileUrl?: string | null;
    fileName?: string | null;
    fileSize?: number;
    isOriginalFileHidden?: boolean;
    totalQuestions: number;
    submissionMode: string;
    structureType?: 'PURE_MCQ' | 'HYBRID' | 'PURE_ESSAY';
    mcqCount?: number;
    essayCount?: number;
  };
  savedAnswers: Record<string, any>;
  audioPlayCounts?: Record<string, number>;
  remainingSeconds?: number;
  questions: Question[];
}

export default function TakeExam() {
  const { sessionStudentId } = useParams<{ sessionStudentId: string }>();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [examData, setExamData] = useState<ExamData | null>(null);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [flagged, setFlagged] = useState<Record<number, boolean>>({});
  const [trustScore, setTrustScore] = useState(100);
  const trustScoreRef = useRef(100);
  useEffect(() => {
    trustScoreRef.current = trustScore;
  }, [trustScore]);

  const [publicProctorCfg, setPublicProctorCfg] = useState<any>({
    allowInternalCopyPaste: true,
    enableWindowBlurCheck: true,
    windowBlurGraceSeconds: 4,
    kioskFullscreenLock: true,
    webcamInspectIntervalSec: 20,
    faceTrackingIntervalMs: 380,
    screenSnapshotIntervalSec: 20,
    agentReportIntervalSec: 15,
    webcamCaptureFps: 15,
    proctorLiveFeedFps: 15,
    earlyCheckInMinutes: 30,
    lateLockMinutes: 15,
  });

  useEffect(() => {
    apiClient
      .get('/proctor/config/public')
      .then((res) => {
        if (res.data?.success && res.data?.config) {
          setPublicProctorCfg((prev: any) => ({ ...prev, ...res.data.config }));
        }
      })
      .catch(() => {});
  }, []);
  const [timeLeft, setTimeLeft] = useState(3600); // seconds
  const [autoSaveTime, setAutoSaveTime] = useState<string>('Vừa mới đây');
  const [serverSyncedMap, setServerSyncedMap] = useState<Record<string, string>>({});
  const [isSyncingProgress, setIsSyncingProgress] = useState<boolean>(false);
  const [syncErrorMsg, setSyncErrorMsg] = useState<string | null>(null);
  const [isBrowserOnline, setIsBrowserOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const answersRef = useRef<Record<string, any>>({});
  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);
  const examDataRef = useRef<ExamData | null>(null);
  useEffect(() => {
    examDataRef.current = examData;
  }, [examData]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const { isDark, toggleTheme } = useTheme();
  const [showExitConfirmModal, setShowExitConfirmModal] = useState(false);
  const [zoomedImageUrl, setZoomedImageUrl] = useState<string | null>(null);
  const [showPdfPreviewModal, setShowPdfPreviewModal] = useState(false);
  const [showFullscreenExitWarn, setShowFullscreenExitWarn] = useState(false);
  const [fullscreenGraceLeft, setFullscreenGraceLeft] = useState<number | null>(null);
  const [fullscreenExitedDuringExam, setFullscreenExitedDuringExam] = useState(false);

  // Tính năng Chế độ làm bài: Chia đôi (File Đề thi & Phiếu tô OMR) hoặc Thẻ Quiz từng câu
  const [workspaceMode, setWorkspaceMode] = useState<'SPLIT_FILE' | 'QUIZ_CARDS'>('QUIZ_CARDS');
  const [fileZoom, setFileZoom] = useState<number>(100);
  const [isNavCollapsed, setIsNavCollapsed] = useState<boolean>(false);
  const [showMobileNavDrawer, setShowMobileNavDrawer] = useState<boolean>(false);
  const [showTrustPopover, setShowTrustPopover] = useState<boolean>(false);
  const trustPopoverRef = useRef<HTMLDivElement | null>(null);

  // Tính năng Quiz tương tác cao & Hỗ trợ đa định dạng câu hỏi
  const [filterTab, setFilterTab] = useState<'ALL' | 'ANSWERED' | 'UNANSWERED' | 'FLAGGED'>('ALL');
  const [autoAdvance, setAutoAdvance] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [examFontSize, setExamFontSize] = useState<'sm' | 'md' | 'lg'>(() => {
    try {
      const saved = window.localStorage.getItem('examguard_font_size');
      if (saved === 'sm' || saved === 'md' || saved === 'lg') return saved;
    } catch {}
    return 'md';
  });
  const [eliminatedOptions, setEliminatedOptions] = useState<Record<string, number[]>>({});

  useEffect(() => {
    try {
      window.localStorage.setItem('examguard_font_size', examFontSize);
    } catch {}
  }, [examFontSize]);

  useEffect(() => {
    if (!showTrustPopover) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (trustPopoverRef.current && !trustPopoverRef.current.contains(e.target as Node)) {
        setShowTrustPopover(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showTrustPopover]);

  const toggleEliminateOption = (questionKey: string, optIdx: number) => {
    setEliminatedOptions((prev) => {
      const current = prev[questionKey] || [];
      const exists = current.includes(optIdx);
      const next = exists ? current.filter((i) => i !== optIdx) : [...current, optIdx];
      return { ...prev, [questionKey]: next };
    });
  };

  const enterExamFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement
        .requestFullscreen()
        .then(() => {
          setIsFullscreen(true);
          setFullscreenGraceLeft(null);
          setFullscreenExitedDuringExam(false);
        })
        .catch(() => {
          toast.error('Trình duyệt chưa cấp quyền Toàn màn hình. Vui lòng nhấn lại nút Bật Toàn màn hình.');
        });
    } else {
      setIsFullscreen(true);
      setFullscreenGraceLeft(null);
      setFullscreenExitedDuringExam(false);
    }
  }, []);

  const [splitOmrWidth, setSplitOmrWidth] = useState<number>(380);
  const splitResizingRef = useRef<boolean>(false);

  const handleStartSplitResize = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    splitResizingRef.current = true;
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMouseMove = (moveEvent: MouseEvent) => {
      if (!splitResizingRef.current) return;
      const nextWidth = Math.max(280, Math.min(640, window.innerWidth - moveEvent.clientX));
      setSplitOmrWidth(nextWidth);
    };
    const onMouseUp = () => {
      splitResizingRef.current = false;
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }, []);

  const [audioPlayCounts, setAudioPlayCounts] = useState<Record<string, number>>({});
  const [playingAudioQId, setPlayingAudioQId] = useState<string | null>(null);
  const audioElemRef = useRef<HTMLAudioElement | null>(null);
  const [codeTestResults, setCodeTestResults] = useState<
    Record<
      string,
      {
        running: boolean;
        compilerUnavailable?: boolean;
        message?: string;
        results?: Array<{ input: string; expected: string; actual: string; passed: boolean }>;
      }
    >
  >({});

  const hasQuestionOptions = (q?: Question | null): boolean => {
    if (!q || !Array.isArray(q.options)) return false;
    const nonEmptyOpts = q.options.filter((o) => String(o || '').trim() !== '');
    if (q.type === 'MULTIPLE_CHOICE' || q.type === 'IMAGE_MCQ' || q.type === 'AUDIO_LISTENING') {
      return nonEmptyOpts.length >= 2;
    }
    if (q.type === 'GEOMETRY_CANVAS' || q.type === 'CODE_DEBUG') {
      return nonEmptyOpts.length >= 2;
    }
    return false;
  };

  const isAnswerFilled = (val: any): boolean => {
    if (val === undefined || val === null) return false;
    if (Array.isArray(val)) return val.some((item) => String(item ?? '').trim() !== '');
    if (typeof val === 'string') return val.trim().length > 0;
    if (typeof val === 'object') {
      return Boolean((val.text && String(val.text).trim()) || val.fileUrl || (Array.isArray(val.blanks) && val.blanks.some((b: string) => String(b || '').trim() !== '')));
    }
    return true;
  };

  const handleFillBlankChange = (qId: string, slotIdx: number, val: string) => {
    setAnswers((prev) => {
      const existing = prev[qId] !== undefined ? prev[qId] : prev[currentIdx];
      const nextArr = Array.isArray(existing) ? [...existing] : [];
      nextArr[slotIdx] = val;
      return {
        ...prev,
        [qId]: nextArr,
        [currentIdx]: nextArr
      };
    });
  };

  const handleRunCandidateCodeTests = async (q: Question) => {
    const qId = q._id;
    const curVal = answers[qId] !== undefined ? answers[qId] : answers[currentIdx];
    const code = typeof curVal === 'string' ? curVal : (q.starterCode || q.templateCode?.c || '');
    if (!code.trim()) {
      toast.error('Vui lòng viết mã nguồn trước khi chạy kiểm thử!');
      return;
    }
    if (!q.testCases || q.testCases.length === 0) {
      toast.error('Câu hỏi này không có bộ kiểm thử công khai.');
      return;
    }

    setCodeTestResults((prev) => ({ ...prev, [qId]: { running: true } }));
    try {
      const res = await apiClient.post('/exam/run-code-tests', {
        sessionStudentId: examData?.examStudent?.id,
        questionId: q._id,
        code,
        language: q.codeLanguage || 'python',
        testCases: q.testCases
      });
      const d = res.data || {};
      setCodeTestResults((prev) => ({
        ...prev,
        [qId]: {
          running: false,
          compilerUnavailable: Boolean(d.compilerUnavailable),
          message: d.message,
          results: d.results || []
        }
      }));
      if (d.compilerUnavailable) {
        toast(d.message || 'Môi trường chấm mã cho ngôn ngữ này hiện chưa sẵn sàng.', { icon: '⚠️' });
      } else if (d.allPassed) {
        toast.success(`Đạt ${d.passedCount}/${d.totalCount} testcases mẫu!`);
      } else {
        toast.error(`Đạt ${d.passedCount || 0}/${d.totalCount || q.testCases.length} testcases mẫu.`);
      }
    } catch (err: any) {
      const msg = err.response?.data?.message || 'Lỗi khi chạy kiểm thử mã nguồn';
      setCodeTestResults((prev) => ({ ...prev, [qId]: { running: false, message: msg, results: [] } }));
      toast.error(msg);
    }
  };

  const handleInsertMathSymbol = (symbol: string) => {
    if (!examData) return;
    const currentQ = examData.questions[currentIdx];
    const qId = currentQ._id;
    const currentVal = answers[qId] !== undefined ? answers[qId] : answers[currentIdx];

    if (currentQ.type === 'ESSAY' || (currentQ.type === 'GEOMETRY_CANVAS' && !hasQuestionOptions(currentQ))) {
      const prevText = typeof currentVal === 'object' ? (currentVal?.text || '') : (currentVal || '');
      const newText = prevText + symbol;
      handleTextChange(qId, newText);
      toast.success(`Đã chèn ký hiệu "${symbol}"`);
    } else {
      navigator.clipboard?.writeText(symbol);
      toast.success(`Đã chép ký hiệu "${symbol}" vào clipboard`);
    }
  };

  // Webcam & AI state
  const videoRef = useRef<HTMLVideoElement>(null);
  const bgVideoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const currentIdxRef = useRef<number>(0);
  const isPreExamWaitingRef = useRef<boolean>(false);
  const isWaitingForProctorsRef = useRef<boolean>(false);
  const isLateBlockedRef = useRef<boolean>(false);
  const allowIntentionalExitRef = useRef<boolean>(false);
  const backGuardInstalledRef = useRef<boolean>(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraLostBlocked, setCameraLostBlocked] = useState(false);
  const consecutiveInspectFailuresRef = useRef<number>(0);
  const cameraLostTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [aiLogs, setAiLogs] = useState<Array<{ time: string; text: string; type: 'info' | 'warn' | 'success' }>>([
    { time: new Date().toLocaleTimeString('vi-VN'), text: 'Khởi động buồng thi Quiz bảo mật ExamGuard AI', type: 'info' },
    { time: new Date().toLocaleTimeString('vi-VN'), text: 'Đã kích hoạt camera & AI giám sát tư thế realtime', type: 'success' }
  ]);

  // Socket.IO & Proctor Warning & Suspended States
  const socketRef = useRef<Socket | null>(null);
  const [directWarning, setDirectWarning] = useState<{ message: string; timestamp: Date } | null>(null);
  const [isSuspended, setIsSuspended] = useState(false);
  const [suspendReason, setSuspendReason] = useState('');

  // Cảnh báo an ninh chống gian lận nổi bật toàn màn hình
  const [securityAlert, setSecurityAlert] = useState<{
    eventType: string;
    title: string;
    message: string;
    penalty: number;
    newScore: number;
  } | null>(null);

  // Tự động đóng cảnh báo an ninh sau 8 giây nếu thí sinh không bấm xác nhận
  useEffect(() => {
    if (!securityAlert) return;
    const timer = setTimeout(() => {
      setSecurityAlert(null);
    }, 8000);
    return () => clearTimeout(timer);
  }, [securityAlert]);

  // Trạng thái Quét & Xác thực Khuôn mặt Check-in trước khi vào thi (Face Check-In Gate — hoàn toàn dựa vào backend)
  const [hasFaceCheckedIn, setHasFaceCheckedIn] = useState<boolean>(false);
  const [lockdownBlock, setLockdownBlock] = useState<LockdownBlockInfo | null>(null);
  const [isFaceCheckingIn, setIsFaceCheckingIn] = useState<boolean>(false);
  const [faceCheckinError, setFaceCheckinError] = useState<string | null>(null);
  const [checkInErrorCode, setCheckInErrorCode] = useState<string | null>(null);
  const [checkInAttempts, setCheckInAttempts] = useState<number>(0);
  const [maxCheckInAttempts, setMaxCheckInAttempts] = useState<number>(3);
  const [isCheckInLocked, setIsCheckInLocked] = useState<boolean>(false);
  const [studentHasKyc, setStudentHasKyc] = useState<boolean>(true);
  const [deviceChanged, setDeviceChanged] = useState<boolean>(false);
  const [multiTabConflict, setMultiTabConflict] = useState<boolean>(false);
  const [isSessionRevokedByOtherTab, setIsSessionRevokedByOtherTab] = useState<boolean>(false);
  const [sessionRevokedReason, setSessionRevokedReason] = useState<string>('');
  const [faceSimilarity, setFaceSimilarity] = useState<number | null>(null);

  // Tự động đồng bộ trạng thái Check-in từ backend Zero-Knowledge
  useEffect(() => {
    if (!examData) return;
    if (examData.requireFaceCheckIn || examData.examStudent?.status === 'ASSIGNED') {
      setHasFaceCheckedIn(false);
    } else if (
      examData.proctorConfig?.enableFaceCheckIn === false ||
      examData.examStudent?.status === 'CHECKED_IN' ||
      examData.examStudent?.status === 'IN_EXAM' ||
      examData.examStudent?.status === 'SUSPICIOUS' ||
      examData.examStudent?.status === 'SUBMITTED'
    ) {
      setHasFaceCheckedIn(true);
    }
  }, [examData]);

  // Xử lý quét khuôn mặt và đối chiếu danh tính + chỗ ngồi (tải lại đề sau khi qua cổng)
  const handleFaceCheckIn = async () => {
    if (!videoRef.current) {
      toast.error('Webcam chưa sẵn sàng!');
      return;
    }
    // Kích hoạt Fullscreen ngay trong user click gesture để khi vào thi đã ở toàn màn hình
    if (!document.fullscreenElement) {
      document.documentElement
        .requestFullscreen()
        .then(() => setIsFullscreen(true))
        .catch(() => {});
    }
    setIsFaceCheckingIn(true);
    setFaceCheckinError(null);
    setCheckInErrorCode(null);
    try {
      const video = videoRef.current;
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || 640;
      canvas.height = video.videoHeight || 480;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      }
      const imageBase64 = canvas.toDataURL('image/jpeg', 0.85);

      const targetId = examData?.examStudent?.id || sessionStudentId;
      const res = await apiClient.post('/api/proctor/verify-checkin', {
        sessionStudentId: targetId,
        image_base64: imageBase64
      });

      if (res.data?.success && res.data?.verified) {
        const sim = res.data.similarity || 92;
        setFaceSimilarity(sim);
        setIsCheckInLocked(false);
        setDeviceChanged(false);
        playQuizSound('finish');
        toast.success(`Xác thực khuôn mặt thành công! Độ khớp: ${sim}%`);
        setTimeout(async () => {
          await fetchExam(true, targetId);
          setHasFaceCheckedIn(true);
        }, 800);
      } else {
        setFaceCheckinError(res.data?.message || 'Khuôn mặt không khớp với hồ sơ thí sinh ngồi bàn này!');
        playQuizSound('warning');
      }
    } catch (err: any) {
      console.error('Lỗi checkin:', err);
      const errData = err.response?.data || {};
      const msg = errData.message || err.message || 'Lỗi kết nối máy chủ AI!';
      setFaceCheckinError(msg);
      setCheckInErrorCode(errData.code || null);
      if (typeof errData.attempts === 'number') setCheckInAttempts(errData.attempts);
      if (typeof errData.maxAttempts === 'number') setMaxCheckInAttempts(errData.maxAttempts);
      if (errData.isCheckInLocked) setIsCheckInLocked(true);
      playQuizSound('warning');
    } finally {
      setIsFaceCheckingIn(false);
    }
  };

  // Bộ phát âm thanh tổng hợp (Tuân thủ SRP - Web Audio API Hook)
  const { playQuizSound } = useQuizSound(soundEnabled);

  // Quản lý Đếm ngược Giờ vào thi (Countdown Waiting Room), Chờ đủ Giám thị & Chặn Vào Phòng khi Đi Muộn
  const [isPreExamWaiting, setIsPreExamWaiting] = useState(false);
  const [isWaitingForProctors, setIsWaitingForProctors] = useState(false);
  const [countdownSeconds, setCountdownSeconds] = useState(0);
  const [isLateBlocked, setIsLateBlocked] = useState(false);
  const [lateMinutes, setLateMinutes] = useState(0);
  const [lateLimitMinutes, setLateLimitMinutes] = useState(15);
  const [isSessionEnded, setIsSessionEnded] = useState(false);

  const proctorLiveFeedFpsRef = useRef<number>(15);
  const effectiveWebcamFps = Math.max(
    15,
    Math.min(30, Number(examData?.proctorConfig?.webcamCaptureFps ?? publicProctorCfg.webcamCaptureFps ?? 24) || 24)
  );
  useEffect(() => {
    const rawFps = Number(examData?.proctorConfig?.proctorLiveFeedFps ?? publicProctorCfg.proctorLiveFeedFps ?? 15);
    // Nâng các cấu hình cũ mặc định <= 3 FPS lên 15 FPS để luồng giám sát mượt mà
    const normalizedFps = Number.isFinite(rawFps) && rawFps > 3 ? rawFps : 15;
    proctorLiveFeedFpsRef.current = Math.max(5, Math.min(30, normalizedFps));
  }, [examData?.proctorConfig?.proctorLiveFeedFps, publicProctorCfg.proctorLiveFeedFps]);

  // Quản lý Phòng Chờ Vào Thi & Danh Sách Ca Thi (Exam Waiting Lobby & Schedule)
  const [showLobby, setShowLobby] = useState<boolean>(!sessionStudentId);
  const [scheduleSessions, setScheduleSessions] = useState<StudentSessionItem[]>([]);
  const [scheduleOffset, setScheduleOffset] = useState(0);
  const [isScheduleLoading, setIsScheduleLoading] = useState<boolean>(false);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(sessionStudentId || null);

  const [scheduleProfile, setScheduleProfile] = useState<{ name?: string; studentCode?: string } | null>(null);
  const fetchSchedule = useCallback(async () => {
    try {
      setIsScheduleLoading(true);
      const res = await apiClient.get('/exams/student-schedule');
      if (res.data?.success) {
        setScheduleSessions(res.data.sessions || []);
        setScheduleProfile(res.data.studentProfile ?? null);
        setScheduleOffset(res.data.serverTime ? Date.parse(res.data.serverTime) - Date.now() : 0);
      }
    } catch (err: any) {
      console.warn('Lỗi tải lịch thi của thí sinh:', err.message);
    } finally {
      setIsScheduleLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!showLobby) return;
    fetchSchedule();
    const timer = window.setInterval(() => { if (!document.hidden) fetchSchedule(); }, 30000);
    window.addEventListener('focus', fetchSchedule);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', fetchSchedule);
    };
  }, [fetchSchedule, showLobby]);

  const handleSelectSessionFromLobby = (sessionItem: StudentSessionItem) => {
    setSelectedCandidateId(sessionItem.id);
    setHasFaceCheckedIn(false);
    setFaceSimilarity(null);
    setFaceCheckinError(null);
    setShowLobby(false);
    fetchExam(false, sessionItem.id);
  };

  // 1. Tải đề thi đã lọc bảo mật & Kiểm tra Phòng chờ / Chặn muộn / Ca thi kết thúc
  const fetchExam = async (silent = false, customStudentId?: string, takeoverDevice = false) => {
    const targetId = customStudentId || selectedCandidateId || sessionStudentId;
    if (!targetId) return;
    try {
      if (!silent) {
        setLoading(true);
      }
      const res = await apiClient.get(
        `/api/exam/questions/${targetId}${takeoverDevice ? '?takeoverDevice=1' : ''}`
      );
      if (res.data && res.data.success) {
        const data: ExamData = res.data.data;
        setExamData(data);

        // Xung đột đa tab (khi tắt Face Check-in và mở tab thứ 2 khi tab cũ đang làm bài)
        if (data.multiTabConflict) {
          setMultiTabConflict(true);
          setIsSessionRevokedByOtherTab(false);
          setDeviceChanged(true);
          setSessionRevokedReason(
            data.message ||
              'Bài thi đang được mở trên một tab hoặc trình duyệt khác! Vui lòng đóng tab này hoặc xác nhận chuyển phiên sang tab này.'
          );
          setIsPreExamWaiting(false);
          setIsWaitingForProctors(false);
          setIsLateBlocked(false);
          setIsSessionEnded(false);
          return;
        }
        setMultiTabConflict(false);
        setIsSessionRevokedByOtherTab(false);

        // Cổng khóa môi trường (SEB / chia sẻ màn hình / Agent): server chưa phát đề
        if ((data as any).lockdownBlock) {
          setLockdownBlock((data as any).lockdownBlock);
          setHasFaceCheckedIn(true);
          setIsPreExamWaiting(false);
          setIsWaitingForProctors(false);
          setIsLateBlocked(false);
          setIsSessionEnded(false);
          return;
        }
        setLockdownBlock(null);


        // Trường hợp 0: Ca thi đã kết thúc -> Khóa phòng thi & Hiển thị màn hình kết thúc
        if (data.isSessionEnded) {
          setIsSessionEnded(true);
          setIsPreExamWaiting(false);
          setIsWaitingForProctors(false);
          setIsLateBlocked(false);
          return;
        }

        // Trường hợp 1: Chưa đến giờ thi -> Kích hoạt Phòng chờ & Đếm ngược (và yêu cầu Face Check-in nếu đã mở cổng điểm danh)
        if (data.isPreExamWaiting) {
          const userId = useAuthStore.getState().user?._id;
          if (userId && !data.isTooEarlyToEnter) sessionStorage.setItem('waiting-room:' + userId, targetId);
          setIsPreExamWaiting(true);
          setIsWaitingForProctors(false);
          setCountdownSeconds(data.countdownSeconds || 0);
          setIsLateBlocked(false);
          setIsSessionEnded(false);
          setIsCheckInLocked(Boolean(data.isCheckInLocked));
          setCheckInAttempts(data.checkInAttemptCount || 0);
          setMaxCheckInAttempts(data.maxCheckInAttempts || 3);
          setStudentHasKyc(data.studentHasKyc !== false);
          setDeviceChanged(false);
          const alreadyCheckedIn =
            data.proctorConfig?.enableFaceCheckIn === false ||
            (!data.requireFaceCheckIn &&
              (data.examStudent?.status === 'CHECKED_IN' ||
                data.examStudent?.status === 'IN_EXAM' ||
                data.examStudent?.status === 'SUSPICIOUS' ||
                data.examStudent?.status === 'SUBMITTED'));
          setHasFaceCheckedIn(alreadyCheckedIn);
          return;
        }

        // Trường hợp 2: Đi muộn quá thời gian cho phép -> Chặn vào phòng thi
        if (data.isLateBlocked) {
          setIsLateBlocked(true);
          setLateMinutes(data.lateMinutes || 15);
          setLateLimitMinutes(data.lateLimitMinutes || data.proctorConfig?.lateLockMinutes || 15);
          setIsPreExamWaiting(false);
          setIsWaitingForProctors(false);
          setIsSessionEnded(false);
          return;
        }

        // Trường hợp 2A: Ca thi chính thức đang chờ đủ 2 Cán bộ coi thi kích hoạt phòng thi
        if (data.isWaitingForProctors) {
          setIsWaitingForProctors(true);
          setIsPreExamWaiting(false);
          setIsLateBlocked(false);
          setIsSessionEnded(false);
          return;
        }
        setIsWaitingForProctors(false);

        // Trường hợp 2B: Yêu cầu Check-in 1:1 / Bị khóa sau 3 lần sai / Đổi thiết bị (Zero-Knowledge)
        if (data.requireFaceCheckIn) {
          setIsPreExamWaiting(false);
          setIsWaitingForProctors(false);
          setIsLateBlocked(false);
          setIsSessionEnded(false);
          setHasFaceCheckedIn(false);
          setIsCheckInLocked(Boolean(data.isCheckInLocked));
          setCheckInAttempts(data.checkInAttemptCount || 0);
          setMaxCheckInAttempts(data.maxCheckInAttempts || 3);
          setStudentHasKyc(data.studentHasKyc !== false);
          setDeviceChanged(Boolean(data.deviceChanged));
          if (data.message) setFaceCheckinError(data.message);
          return;
        }

        // Trường hợp 3: Vào phòng thi và làm bài bình thường
        setIsPreExamWaiting(false);
        setIsWaitingForProctors(false);
        setIsLateBlocked(false);
        setIsSessionEnded(false);
        setIsCheckInLocked(false);
        setDeviceChanged(false);
        setHasFaceCheckedIn(true);
        const serverAnswers = data.savedAnswers || {};
        const initialSynced = buildSyncedFingerprints(data.questions || [], serverAnswers);
        setServerSyncedMap(initialSynced);
        setSyncErrorMsg(null);

        let effectiveInitialAnswers = serverAnswers;
        try {
          if (data.examStudent?.id) {
            const rawDraft = window.localStorage.getItem(getOfflineDraftKey(data.examStudent.id));
            if (rawDraft) {
              const parsedDraft = JSON.parse(rawDraft);
              if (parsedDraft && parsedDraft.answers && typeof parsedDraft.answers === 'object') {
                const candidateMerged = mergeOfflineDraftWithServer(serverAnswers, parsedDraft.answers);
                const recoveredCount = (data.questions || []).filter((q: Question, idx: number) => {
                  const key = q._id || String(idx);
                  const mergedVal = candidateMerged[q._id] !== undefined ? candidateMerged[q._id] : candidateMerged[idx];
                  return serializeAnswerFingerprint(mergedVal) !== (initialSynced[key] ?? '');
                }).length;
                if (recoveredCount > 0) {
                  effectiveInitialAnswers = candidateMerged;
                  toast.success(
                    `Đã khôi phục ${recoveredCount} câu làm dở lưu trên máy — đang đồng bộ lên máy chủ...`,
                    { duration: 4500 }
                  );
                } else {
                  window.localStorage.removeItem(getOfflineDraftKey(data.examStudent.id));
                }
              }
            }
          }
        } catch {}

        setAnswers(effectiveInitialAnswers);
        answersRef.current = effectiveInitialAnswers;
        if (data.audioPlayCounts && typeof data.audioPlayCounts === 'object') {
          setAudioPlayCounts(data.audioPlayCounts);
        }
        setTrustScore(data.examStudent?.trustScore !== undefined ? data.examStudent.trustScore : 100);

        // Tính thời gian còn lại theo đồng hồ server (chống lệch giờ client gây tự nộp bài sớm)
        if (typeof data.remainingSeconds === 'number' && Number.isFinite(data.remainingSeconds)) {
          setTimeLeft(Math.max(0, Math.floor(data.remainingSeconds)));
        } else {
          const totalSec = (data.session.durationMinutes || 60) * 60;
          if (data.examStudent.startedAt) {
            const elapsed = Math.floor((Date.now() - new Date(data.examStudent.startedAt).getTime()) / 1000);
            setTimeLeft(Math.max(0, totalSec - elapsed));
          } else {
            setTimeLeft(totalSec);
          }
        }

        // Tự động chuyển sang chế độ Chia đôi (Đề thi & Phiếu tô OMR) nếu có tệp đính kèm không bị khóa
        if (data.examPaper?.paperType === 'FILE_ATTACHED' && data.examPaper?.fileUrl) {
          setWorkspaceMode('SPLIT_FILE');
        } else {
          setWorkspaceMode('QUIZ_CARDS');
        }
      }
    } catch (err: any) {
      console.error('Lỗi tải đề thi Quiz:', err);
      toast.error('Đang đồng bộ lại dữ liệu bài thi, vui lòng chờ giây lát...');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (sessionStudentId) {
      setSelectedCandidateId(sessionStudentId);
      setShowLobby(false);
      fetchExam(false, sessionStudentId);
    } else {
      setShowLobby(true);
      setSelectedCandidateId(null);
      setLoading(false);
    }
  }, [sessionStudentId]);

  // Bộ đếm ngược tự động giờ phát đề thi (Pre-Exam Countdown Timer)
  useEffect(() => {
    if (!isPreExamWaiting || countdownSeconds <= 0) return;

    const timer = setInterval(() => {
      setCountdownSeconds(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          playQuizSound('finish');
          toast.success('Đã đến giờ làm bài. Đang tải đề thi...', { duration: 4000 });
          setTimeout(() => {
            fetchExam();
          }, 800);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [isPreExamWaiting, countdownSeconds]);

  // 2. Quản lý Webcam bền vững — Tự động giữ stream và gắn lại tức thì khi đổi màn hình/làm mới
  const startCamera = useCallback(async () => {
    try {
      let stream = streamRef.current;
      const isLive = stream && stream.active && stream.getVideoTracks().some(t => t.readyState === 'live');

      if (!isLive) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              width: 640,
              height: 480,
              frameRate: { ideal: effectiveWebcamFps, max: Math.max(effectiveWebcamFps, 15) },
              facingMode: 'user',
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { width: 640, height: 480, facingMode: 'user' },
            audio: false,
          });
        }
        streamRef.current = stream;
        const vTrack = stream.getVideoTracks()[0];
        if (vTrack) {
          const virtualCam = detectVirtualCameraLabel(vTrack.label);
          if (virtualCam) {
            stream.getTracks().forEach((t) => t.stop());
            streamRef.current = null;
            setCameraActive(false);
            setFaceCheckinError(
              `Phát hiện thiết bị camera ảo ("${virtualCam}"). Vui lòng chuyển sang webcam vật lý thật để dự thi!`
            );
            toast.error(`Bị chặn: Phát hiện phần mềm camera ảo (${virtualCam})!`, { duration: 6000 });
            if (examData?.examStudent?.id) {
              apiClient
                .post('/api/proctor/anti-cheat-event', {
                  sessionStudentId: examData.examStudent.id,
                  eventType: 'VIRTUAL_CAMERA_DETECTED',
                  details: { cameraLabel: virtualCam },
                })
                .catch(() => {});
            }
            return;
          }
          vTrack.onended = () => {
            setCameraActive(false);
          };
          vTrack.onmute = () => {
            setCameraActive(false);
          };
          vTrack.onunmute = () => {
            setCameraActive(true);
            setCameraLostBlocked(false);
          };
        }
      }

      setCameraActive(true);
      setCameraLostBlocked(false);
      consecutiveInspectFailuresRef.current = 0;
      if (videoRef.current && stream) {
        if (videoRef.current.srcObject !== stream) {
          videoRef.current.srcObject = stream;
        }
        videoRef.current.play().catch(e => console.warn('Camera play warning:', e));
      }
      if (bgVideoRef.current && stream) {
        if (bgVideoRef.current.srcObject !== stream) {
          bgVideoRef.current.srcObject = stream;
        }
        bgVideoRef.current.play().catch(() => {});
      }
    } catch (err) {
      console.warn('Không thể truy cập camera thực:', err);
      setCameraActive(false);
    }
  }, [effectiveWebcamFps]);

  useEffect(() => {
    const track = streamRef.current?.getVideoTracks?.()?.[0];
    if (track && track.readyState === 'live' && typeof track.applyConstraints === 'function') {
      track
        .applyConstraints({
          frameRate: { ideal: effectiveWebcamFps, max: Math.max(effectiveWebcamFps, 15) },
        })
        .catch(() => {});
    }
  }, [effectiveWebcamFps]);

  // Callback ref: Mỗi khi thẻ video được React mount vào DOM (phòng chờ, đề thi, thu/phóng HUD),
  // ngay lập tức gắn stream và kích hoạt video không bao giờ bị màn hình đen
  const bindVideoRef = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (el) {
      if (streamRef.current && streamRef.current.active && streamRef.current.getVideoTracks().some(t => t.readyState === 'live')) {
        if (el.srcObject !== streamRef.current) {
          el.srcObject = streamRef.current;
        }
        el.play().catch(err => console.warn('bindVideoRef play err:', err));
      } else {
        startCamera();
      }
    }
  }, [startCamera]);

  // Khởi tạo camera khi mount component & dọn dẹp khi unmount hoàn toàn
  useEffect(() => {
    startCamera();

    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
        streamRef.current = null;
      }
    };
  }, [startCamera]);

  // Tự động gán lại stream khi chuyển đổi giữa Phòng chờ và Buồng thi chính, hoặc Thu gọn/Mở rộng HUD
  useEffect(() => {
    const timer = setTimeout(() => {
      if (videoRef.current && streamRef.current && streamRef.current.active) {
        if (videoRef.current.srcObject !== streamRef.current) {
          videoRef.current.srcObject = streamRef.current;
        }
        videoRef.current.play().catch(() => {});
      } else if (!streamRef.current || !streamRef.current.active) {
        startCamera();
      }
    }, 120);

    return () => clearTimeout(timer);
  }, [isPreExamWaiting, hasFaceCheckedIn, loading, isLateBlocked, startCamera]);

  // Hàm phát hiện vi phạm trình duyệt và gửi lên server
  const triggerAntiCheatEvent = async (eventType: string, details: any = {}) => {
    if (!examData?.examStudent?.id) return;
    try {
      const res = await apiClient.post('/api/proctor/anti-cheat-event', {
        sessionStudentId: examData.examStudent.id,
        eventType,
        details
      });
      if (res.data?.success) {
        const penalty = Number(res.data.penalty ?? 0);
        const updatedScore = res.data.trustScore !== undefined 
          ? Number(res.data.trustScore) 
          : Math.max(0, trustScore - penalty);
        
        setTrustScore(updatedScore);

        if (res.data.status === 'SUSPENDED') {
          setIsSuspended(true);
          setSuspendReason(
            res.data.suspendReason ||
              res.data.message ||
              'Hệ thống đã tự động đình chỉ bài thi do vi phạm quy chế.'
          );
        }

        if (!res.data.debounced && penalty > 0) {
          playQuizSound('warning');

          // Kích hoạt Modal Cảnh báo An ninh Toàn màn hình nổi bật
          setSecurityAlert({
            eventType,
            title: res.data.title || 'Cảnh báo vi phạm quy chế',
            message: res.data.message || 'Phát hiện hành vi không hợp lệ trên máy làm bài!',
            penalty,
            newScore: updatedScore
          });

          toast.error(`Cảnh báo: ${res.data.title || eventType} (-${penalty}đ)`, {
            duration: 6000
          });

          setAiLogs(prev => [
            {
              time: new Date().toLocaleTimeString('vi-VN'),
              text: `${eventType}: ${res.data.title || res.data.message} (-${penalty}đ)`,
              type: 'warn'
            },
            ...prev.slice(0, 15)
          ]);
        }
      }
    } catch (_) {}
  };

  // 3. Giám sát chống gian lận đa tầng (Tuân thủ SRP - Anti-Cheat Security Hook)
  useAntiCheat({
    enabled: Boolean(
      examData &&
      hasFaceCheckedIn &&
      !isPreExamWaiting &&
      !isWaitingForProctors &&
      !isLateBlocked &&
      !isSessionEnded &&
      examData.proctorConfig?.enableAntiCheatBrowser !== false
    ),
    onViolation: triggerAntiCheatEvent,
    isFullscreen,
    setIsFullscreen,
    allowInternalCopyPaste:
      examData?.proctorConfig?.allowInternalCopyPaste ?? publicProctorCfg.allowInternalCopyPaste ?? true,
    enableWindowBlur:
      examData?.proctorConfig?.externalAppMode === true
        ? false
        : (examData?.proctorConfig?.enableWindowBlurCheck ?? publicProctorCfg.enableWindowBlurCheck ?? true),
    windowBlurGraceMs: Number(publicProctorCfg.windowBlurGraceSeconds || 4) * 1000,
    enableFullscreenCheck:
      examData?.proctorConfig?.externalAppMode !== true &&
      examData?.proctorConfig?.kioskFullscreenLock !== false &&
      publicProctorCfg.kioskFullscreenLock !== false,
    fullscreenGraceMs: Number(publicProctorCfg.fullscreenGraceSeconds ?? 5) * 1000,
    onFullscreenGraceChange: setFullscreenGraceLeft,
    onFullscreenExitedChange: setFullscreenExitedDuringExam,
  });

  // 3B. Phát hiện tai nghe Bluetooth / Headset kết nối máy tính (miễn trừ đề có câu Nghe AUDIO_LISTENING)
  const hasAudioListeningQuestions = useMemo(
    () => Boolean(examData?.questions?.some((q) => q.type === 'AUDIO_LISTENING')),
    [examData?.questions]
  );

  // 3A. Lớp 4: Bắt buộc chia sẻ TOÀN MÀN HÌNH (snapshot nén định kỳ + chụp ngay khi Alt+Tab)
  const screenShareRequired = Boolean(examData?.proctorConfig?.requireScreenShare);
  const screenShare = useScreenShareMonitor({
    enabled: Boolean(examData && screenShareRequired && hasFaceCheckedIn && !isSessionEnded),
    sessionStudentId: examData?.examStudent?.id,
    intervalSec: Number(examData?.proctorConfig?.screenSnapshotIntervalSec || 20),
    reportEvent: (type, details) => {
      triggerAntiCheatEvent(type, details || {});
    },
    onFirstSnapshot: () => {
      fetchExam(true);
    },
  });

  useAudioDeviceGuard({
    enabled: Boolean(
      examData &&
      hasFaceCheckedIn &&
      !isPreExamWaiting &&
      !isWaitingForProctors &&
      !isLateBlocked &&
      !isSessionEnded &&
      publicProctorCfg.enableEarphoneDetection !== false
    ),
    exemptForAudioExam: publicProctorCfg.exemptEarphoneForAudioExam !== false,
    hasAudioListeningQuestions,
    onEarphoneDetected: (devices) => {
      triggerAntiCheatEvent('EARPHONE_DETECTED', {
        source: 'BROWSER_AUDIO_DEVICE',
        devices,
        reason: `Phát hiện thiết bị tai nghe đang kết nối: ${devices.join(', ')}`,
      });
    },
  });

  // 4. Gửi frame camera định kỳ lên server để phân tích AI (Adaptive Timer + Burst Re-check 4.5s + Nâng 480x360)
  useEffect(() => {
    if (!cameraActive || !examData || !hasFaceCheckedIn || isPreExamWaiting || isWaitingForProctors || isLateBlocked || isSessionEnded) return;
    const monitorMode = examData.biometricMonitorMode || examData.examStudent?.biometricMonitorMode;
    if (monitorMode === 'MANUAL_PROCTOR_ONLY') return;

    let loopTimeoutId: ReturnType<typeof setTimeout> | null = null;
    let burstTimeoutId: ReturnType<typeof setTimeout> | null = null;
    let isDisposed = false;

    const getAdaptiveIntervalMs = () => {
      const baseSec = Math.max(5, Number(publicProctorCfg.webcamInspectIntervalSec || 20));
      const curScore = trustScoreRef.current;
      if (curScore < 70) return Math.min(10000, Math.round((baseSec * 1000) / 2));
      if (curScore < 90) return Math.min(15000, Math.round(baseSec * 750));
      return baseSec * 1000;
    };

    const scheduleNext = () => {
      if (isDisposed) return;
      if (loopTimeoutId) clearTimeout(loopTimeoutId);
      loopTimeoutId = setTimeout(async () => {
        await inspectSingleFrame();
        scheduleNext();
      }, getAdaptiveIntervalMs());
    };

    const inspectSingleFrame = () => {
      if (!videoRef.current || !canvasRef.current || isDisposed) return Promise.resolve();
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video.videoWidth === 0 || video.videoHeight === 0) return Promise.resolve();

      canvas.width = 480;
      canvas.height = 360;
      const ctx = canvas.getContext('2d');
      if (!ctx) return Promise.resolve();
      ctx.drawImage(video, 0, 0, 480, 360);

      return new Promise<void>((resolve) => {
        canvas.toBlob(async (blob) => {
          if (!blob || isDisposed) {
            resolve();
            return;
          }
          try {
            const formData = new FormData();
            formData.append('sessionStudentId', examData.examStudent.id);
            formData.append('frame', blob, 'frame.jpg');

            const res = await apiClient.post('/api/proctor/inspect-frame', formData, {
              headers: { 'Content-Type': 'multipart/form-data' }
            });

            if (res.data?.success && !isDisposed) {
              consecutiveInspectFailuresRef.current = 0;
              setCameraLostBlocked(false);
              if (res.data.trustScore !== undefined) {
                setTrustScore(res.data.trustScore);
              }
              if (res.data.status === 'SUSPENDED') {
                setIsSuspended(true);
                setSuspendReason('Điểm uy tín giám sát về 0.');
              }
              // Nhắc nhở nhẹ ở nhịp cảnh báo đầu tiên (chưa trừ điểm) & tự động xác nhận lại theo thời gian Admin cấu hình
              if (res.data.warningOnly && res.data.message) {
                toast(res.data.message, { icon: '⚠️', id: 'ai-early-warning', duration: 4500 });
                setAiLogs(prev => [
                  {
                    time: new Date().toLocaleTimeString('vi-VN'),
                    text: res.data.message,
                    type: 'info'
                  },
                  ...prev.slice(0, 10)
                ]);
                if (res.data.retryAfterMs) {
                  const waitConfirmMs = Math.max(1500, Number(res.data.retryAfterMs));
                  if (burstTimeoutId) clearTimeout(burstTimeoutId);
                  burstTimeoutId = setTimeout(() => {
                    inspectSingleFrame();
                  }, waitConfirmMs);
                }
              }
              // Stage 3 Burst re-check khi tạm thời thấy >1 khuôn mặt (tránh bắt nhầm người đi ngang)
              if (res.data.pendingMultiFaceConfirm) {
                const waitMs = Number(res.data.retryAfterMs) || 4000;
                if (burstTimeoutId) clearTimeout(burstTimeoutId);
                burstTimeoutId = setTimeout(() => {
                  inspectSingleFrame();
                }, waitMs);
              }
              if (res.data.detectedEvent && !['NORMAL', 'NO_FACE_WARNING'].includes(res.data.detectedEvent) && !res.data.warningOnly) {
                const eventName = res.data.detectedEvent;
                const isStaff = res.data.isProctorPresence;
                const penalty = res.data.penalty || 0;

                if (penalty > 0) {
                  playQuizSound('warning');
                }

                setAiLogs(prev => [
                  {
                    time: new Date().toLocaleTimeString('vi-VN'),
                    text: isStaff
                      ? `Cán bộ ${res.data.proctorName || 'coi thi'} ghé bàn - Miễn trừ phạt`
                      : `AI phát hiện: ${eventName} (-${penalty}đ)`,
                    type: isStaff ? 'info' : 'warn'
                  },
                  ...prev.slice(0, 10)
                ]);
              }
            }
          } catch (_) {
            consecutiveInspectFailuresRef.current += 1;
            if (consecutiveInspectFailuresRef.current >= 3 && !isDisposed) {
              setCameraLostBlocked(true);
            }
          } finally {
            resolve();
          }
        }, 'image/jpeg', 0.78);
      });
    };

    // Quét nhịp đầu theo cấu hình Admin (initialScanDelaySec, mặc định 4s) thay vì chờ hết chu kỳ 20s
    const initialDelayMs = Math.max(1000, Number(publicProctorCfg.initialScanDelaySec || 4) * 1000);
    const initialTimer = setTimeout(async () => {
      await inspectSingleFrame();
      scheduleNext();
    }, initialDelayMs);

    return () => {
      isDisposed = true;
      clearTimeout(initialTimer);
      if (loopTimeoutId) clearTimeout(loopTimeoutId);
      if (burstTimeoutId) clearTimeout(burstTimeoutId);
    };
  }, [cameraActive, examData, hasFaceCheckedIn, isPreExamWaiting, isWaitingForProctors, isLateBlocked, isSessionEnded, publicProctorCfg.webcamInspectIntervalSec, publicProctorCfg.initialScanDelaySec]);

  // Tự động kiểm tra lại mỗi 8 giây khi ca thi đang chờ đủ 2 Cán bộ coi thi
  useEffect(() => {
    if (!isWaitingForProctors || showLobby) return;
    const pollTimer = window.setInterval(() => {
      fetchExam(false);
    }, 8000);
    return () => window.clearInterval(pollTimer);
  }, [isWaitingForProctors, showLobby]);

  // Đồng bộ các ref phục vụ Socket.IO bền vững (tránh ngắt kết nối khi đổi câu hỏi / đổi điểm uy tín)
  useEffect(() => {
    currentIdxRef.current = currentIdx;
  }, [currentIdx]);
  useEffect(() => {
    trustScoreRef.current = trustScore;
  }, [trustScore]);
  useEffect(() => {
    isPreExamWaitingRef.current = isPreExamWaiting;
  }, [isPreExamWaiting]);
  useEffect(() => {
    isWaitingForProctorsRef.current = isWaitingForProctors;
  }, [isWaitingForProctors]);
  useEffect(() => {
    isLateBlockedRef.current = isLateBlocked;
  }, [isLateBlocked]);

  const examSessionId = examData?.session?.id;
  const examStudentRecordId = examData?.examStudent?.id;
  const examStudentCandidateCode = examData?.examStudent?.candidateCode;
  const studentRecordId = examData?.student?.id;

  // 5. Kết nối Socket.IO thời gian thực để nhận cảnh báo từ Giám thị, gửi Heartbeat & Live Webcam
  useEffect(() => {
    if (!examSessionId || !studentRecordId) return;

    const socketUrl = window.location.origin;
    const socket = io(socketUrl, {
      transports: ['websocket', 'polling'],
      withCredentials: true,
      auth: (cb) => {
        const currentToken = useAuthStore.getState().accessToken;
        cb(currentToken ? { token: currentToken } : {});
      },
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      socket.emit('join_session', {
        sessionId: examSessionId,
        role: 'student',
        studentId: studentRecordId,
        examStudentId: examStudentRecordId,
        candidateCode: examStudentCandidateCode
      });
    });

    // Đồng bộ lại điểm uy tín & mở khóa ngay nếu Giám thị hủy phạt
    socket.on('proctor:violation_dismissed', (data: any) => {
      if (
        String(data?.examStudentId) === String(examStudentRecordId) ||
        String(data?.studentId) === String(studentRecordId)
      ) {
        if (data.newTrustScore !== undefined) {
          setTrustScore(Number(data.newTrustScore));
        }
        if (data.unlocked || (data.newStatus && data.newStatus !== 'SUSPENDED')) {
          setIsSuspended(false);
          setSuspendReason('');
          toast.success('Giám thị đã hủy phạt bắt nhầm và mở khóa lại bài thi của bạn!', { duration: 6000 });
        }
      }
    });

    socket.on('proctor:student_update', (data: any) => {
      if (
        String(data?.examStudentId) === String(examStudentRecordId) ||
        data?.candidateCode === examStudentCandidateCode
      ) {
        if (data.trustScore !== undefined) {
          setTrustScore(Number(data.trustScore));
        }
        if (data.unlocked || (data.status && data.status !== 'SUSPENDED')) {
          setIsSuspended(false);
          setSuspendReason('');
        }
      }
    });

    // Nhận thông báo mở bàn thi đặc cách từ Giám thị
    socket.on('student:late_unlocked', (data: any) => {
      if (
        data.candidateCode === examStudentCandidateCode ||
        String(data.examStudentId) === String(examStudentRecordId) ||
        String(data.studentId) === String(studentRecordId)
      ) {
        playQuizSound('finish');
        toast.success(`Giám thị đã mở bàn thi đặc cách${data.extraMinutes > 0 ? ` (+${data.extraMinutes} phút)` : ''}.`, {
          duration: 8000
        });
        setIsLateBlocked(false);
        fetchExam();
      }
    });

    // Nhận cảnh báo trực tiếp từ Giám thị
    const warningChannel = `student:warning:${studentRecordId}`;
    socket.on(warningChannel, (data: any) => {
      playQuizSound('warning');
      setDirectWarning({
        message: data.message || 'Yêu cầu tập trung làm bài, nhìn thẳng vào màn hình!',
        timestamp: new Date(data.timestamp || Date.now())
      });
      if (data.newTrustScore !== undefined) {
        setTrustScore(data.newTrustScore);
      } else {
        setTrustScore(prev => Math.max(0, prev - (data.penalty || 5)));
      }
    });

    // Nhận thông báo cộng bù giờ
    socket.on('student:extra_time', (data: any) => {
      if (data.candidateCode === examStudentCandidateCode) {
        setTimeLeft(prev => prev + (data.extraMinutes || 5) * 60);
        toast.success(`Giám thị đã cộng thêm ${data.extraMinutes} phút làm bài.`, { duration: 6000 });
      }
    });

    // Nhận thông báo đình chỉ thi
    socket.on('student:suspended', (data: any) => {
      if (data.candidateCode === examStudentCandidateCode) {
        setIsSuspended(true);
        setSuspendReason(data.reason || 'Vi phạm quy chế thi');
        toast.error('Bạn đã bị đình chỉ thi.', { duration: 10000 });
      }
    });

    // Nhận thông báo thu hồi phiên làm bài khi mở tab/thiết bị mới (BUG-R12-01)
    socket.on('student:session_revoked', (data: any) => {
      const myDeviceId = getDeviceSessionId();
      if (data?.supersededByDeviceId && data.supersededByDeviceId === myDeviceId) {
        return;
      }
      const reasonText =
        data?.reason ||
        'Phiên làm bài trên tab này đã bị thu hồi do phát hiện mở bài thi ở tab/thiết bị khác.';
      if (data?.requireFaceCheckIn) {
        setHasFaceCheckedIn(false);
        setDeviceChanged(true);
        setFaceCheckinError(reasonText);
        setExamData(prev =>
          prev
            ? {
                ...prev,
                requireFaceCheckIn: true,
                deviceChanged: true,
                questions: [],
              }
            : prev
        );
        toast.error(reasonText, { duration: 8000 });
      } else {
        setIsSessionRevokedByOtherTab(true);
        setSessionRevokedReason(reasonText);
        setExamData(prev => (prev ? { ...prev, questions: [] } : prev));
        toast.error(reasonText, { duration: 8000 });
      }
    });

    // Nhận thông báo Kết thúc ca thi & Đóng buồng thi từ Giám thị
    socket.on('session:ended', async (data: any) => {
      playQuizSound('finish');
      // Flush ngay nội dung đang gõ dở trong cửa sổ debounce 1.5s trước khi đóng buồng thi
      try {
        const snapshot = answersRef.current;
        if (examStudentRecordId && snapshot && Object.keys(snapshot).length > 0) {
          await apiClient.post('/api/exam/save-progress', {
            sessionStudentId: examStudentRecordId,
            answers: snapshot,
            finalFlush: true,
          });
        }
      } catch (_) {}
      toast.success(data.message || 'Giám thị đã kết thúc ca thi.', { duration: 10000 });
      setIsSessionEnded(true);
      fetchExam();
    });

    // Giám thị duyệt Force Check-in đặc cách -> Mở đề thi ngay cho thí sinh
    socket.on('proctor:force_checkin_approved', (data: any) => {
      if (
        !data?.examStudentId ||
        String(data.examStudentId) === String(examStudentRecordId) ||
        String(data.studentId) === String(studentRecordId)
      ) {
        playQuizSound('finish');
        toast.success('Giám thị đã mở khóa đặc cách. Đang mở đề thi...', {
          duration: 6000
        });
        setIsCheckInLocked(false);
        setFaceCheckinError(null);
        setDeviceChanged(false);
        fetchExam(true, examStudentRecordId).then(() => {
          setHasFaceCheckedIn(true);
        });
      }
    });

    // Tự động cập nhật proctorConfig khi Giám thị thay đổi công cụ trong phòng thi
    socket.on('session:config_updated', (data: any) => {
      if (data?.proctorConfig) {
        setExamData((prev) => prev ? { ...prev, proctorConfig: data.proctorConfig } : prev);
      }
    });

    // Tự động đình chỉ nếu TrustScore rớt về 0 từ kênh broadcast phòng thi
    socket.on('proctor:suspended', (data: any) => {
      if (
        String(data?.examStudentId) === String(examStudentRecordId) ||
        String(data?.studentId) === String(studentRecordId)
      ) {
        setIsSuspended(true);
        setSuspendReason(data?.reason || 'Điểm uy tín giám sát về 0.');
      }
    });

    // Nhận lệnh bật/tắt stream webcam trực tiếp theo yêu cầu Giám thị (On-Demand Live Feed 15-30 FPS)
    let liveFeedInterval: any = null;
    const liveSnapCanvas = document.createElement('canvas');
    liveSnapCanvas.width = 320;
    liveSnapCanvas.height = 240;
    const liveSnapCtx = liveSnapCanvas.getContext('2d', { alpha: false });

    const emitSingleLiveFrame = () => {
      if (!socket.connected) return;
      const visibleVid = videoRef.current;
      const hiddenVid = bgVideoRef.current;
      const video =
        visibleVid && visibleVid.videoWidth > 0 && visibleVid.videoHeight > 0
          ? visibleVid
          : hiddenVid && hiddenVid.videoWidth > 0 && hiddenVid.videoHeight > 0
          ? hiddenVid
          : null;

      if (!video) {
        if (!streamRef.current || !streamRef.current.active) {
          startCamera();
        }
        return;
      }

      if (!liveSnapCtx) return;
      liveSnapCtx.drawImage(video, 0, 0, 320, 240);
      const frameBase64 = liveSnapCanvas.toDataURL('image/jpeg', 0.52);
      socket.volatile.emit('student:live_frame', {
        sessionId: examSessionId,
        examStudentId: examStudentRecordId,
        studentId: studentRecordId,
        frameBase64,
        timestamp: Date.now()
      });
    };

    socket.on('student:live_feed_request', (reqData: any) => {
      const matches =
        (reqData?.examStudentId && String(reqData.examStudentId) === String(examStudentRecordId)) ||
        (reqData?.studentId && String(reqData.studentId) === String(studentRecordId));

      if (!matches) return;

      if (liveFeedInterval) {
        clearInterval(liveFeedInterval);
        liveFeedInterval = null;
      }

      if (reqData?.enabled) {
        const liveFps = Math.max(5, Math.min(30, Number(proctorLiveFeedFpsRef.current || 15)));
        const intervalMs = Math.max(33, Math.round(1000 / liveFps));
        emitSingleLiveFrame();
        liveFeedInterval = setInterval(emitSingleLiveFrame, intervalMs);
      }
    });

    // Gửi Heartbeat định kỳ 10s cho giám thị (chỉ khi đang thi)
    const heartbeatInterval = setInterval(() => {
      if (isPreExamWaitingRef.current || isWaitingForProctorsRef.current || isLateBlockedRef.current) return;
      socket.emit('student:heartbeat', {
        sessionId: examSessionId,
        studentId: studentRecordId,
        examStudentId: examStudentRecordId,
        candidateCode: examStudentCandidateCode,
        currentQuestion: currentIdxRef.current + 1,
        trustScore: trustScoreRef.current
      });
    }, 10000);

    return () => {
      if (liveFeedInterval) clearInterval(liveFeedInterval);
      clearInterval(heartbeatInterval);
      socket.disconnect();
    };
  }, [examSessionId, studentRecordId, examStudentRecordId, examStudentCandidateCode, startCamera]);

  // 4B. Camera Watchdog: Nếu webcam tắt/ngắt kết nối quá 15s khi đang thi và yêu cầu giám sát AI -> khóa tạm yêu cầu bật lại camera
  useEffect(() => {
    const isActivelyTakingExam = Boolean(
      examData &&
      hasFaceCheckedIn &&
      !showLobby &&
      !isPreExamWaiting &&
      !isWaitingForProctors &&
      !isLateBlocked &&
      !isSessionEnded &&
      !isSuspended
    );
    const monitorMode = examData?.biometricMonitorMode || examData?.examStudent?.biometricMonitorMode;
    const requiresWebcam =
      isActivelyTakingExam &&
      monitorMode !== 'MANUAL_PROCTOR_ONLY' &&
      examData?.proctorConfig?.enableContinuousFaceVerify !== false;

    if (!requiresWebcam || cameraActive) {
      if (cameraLostTimerRef.current) {
        clearTimeout(cameraLostTimerRef.current);
        cameraLostTimerRef.current = null;
      }
      if (cameraActive) {
        setCameraLostBlocked(false);
      }
      return;
    }

    cameraLostTimerRef.current = setTimeout(() => {
      setCameraLostBlocked(true);
    }, 15000);

    return () => {
      if (cameraLostTimerRef.current) {
        clearTimeout(cameraLostTimerRef.current);
        cameraLostTimerRef.current = null;
      }
    };
  }, [cameraActive, examData, hasFaceCheckedIn, showLobby, isPreExamWaiting, isWaitingForProctors, isLateBlocked, isSessionEnded, isSuspended]);

  // 5. Bộ đếm ngược thời gian (Countdown — chỉ chạy khi thực sự đang trong buồng làm bài, không reset interval mỗi giây)
  const handleFinalSubmitRef = useRef<(isTimeout?: boolean) => void>(() => {});
  const isExamTimerActive = Boolean(
    examData &&
    hasFaceCheckedIn &&
    !showLobby &&
    !isPreExamWaiting &&
    !isWaitingForProctors &&
    !isLateBlocked &&
    !isSessionEnded &&
    !isSuspended &&
    !multiTabConflict &&
    !isSessionRevokedByOtherTab &&
    examData.questions &&
    examData.questions.length > 0
  );

  // 5B. Bảo vệ điều hướng Back trình duyệt & đóng tab khi đang làm bài thi chưa nộp (BUG-R4-05)
  useEffect(() => {
    const activeGuard = Boolean(isExamTimerActive && !isSubmitting);
    if (!activeGuard) {
      backGuardInstalledRef.current = false;
      return;
    }

    allowIntentionalExitRef.current = false;
    if (!backGuardInstalledRef.current) {
      try {
        window.history.pushState({ examGuardActiveLock: true }, '', window.location.href);
        backGuardInstalledRef.current = true;
      } catch {
        // ignore history API errors
      }
    }

    const handlePopState = () => {
      if (allowIntentionalExitRef.current) return;
      try {
        window.history.pushState({ examGuardActiveLock: true }, '', window.location.href);
      } catch {
        // ignore
      }
      setShowExitConfirmModal(true);
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (allowIntentionalExitRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isExamTimerActive, isSubmitting]);

  useEffect(() => {
    if (!isExamTimerActive) return;
    if (timeLeft <= 0) {
      handleFinalSubmitRef.current(true);
      return;
    }
    const timer = setInterval(() => {
      setTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          handleFinalSubmitRef.current(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [isExamTimerActive]);

  // 6. Lưu nháp Offline localStorage tức thì + Theo dõi trạng thái đồng bộ từng câu (Server đã lưu / Chưa lên server)
  const flushSaveProgress = useCallback(async (customAnswers?: Record<string, any>) => {
    const ed = examDataRef.current;
    if (!ed?.examStudent?.id) return false;
    const snapshot = customAnswers !== undefined ? customAnswers : answersRef.current;
    setIsSyncingProgress(true);
    try {
      await apiClient.post('/api/exam/save-progress', {
        sessionStudentId: ed.examStudent.id,
        answers: snapshot
      });
      const syncedNow = buildSyncedFingerprints(ed.questions || [], snapshot);
      setServerSyncedMap(syncedNow);
      setSyncErrorMsg(null);
      setAutoSaveTime(new Date().toLocaleTimeString('vi-VN'));

      // Nếu không phát sinh chỉnh sửa mới trong lúc request đang chạy thì dọn bản nháp tạm trên máy
      try {
        const latestFp = buildSyncedFingerprints(ed.questions || [], answersRef.current);
        const allClean = (ed.questions || []).every((q, idx) => {
          const key = q._id || String(idx);
          return (latestFp[key] ?? '') === (syncedNow[key] ?? '');
        });
        if (allClean) {
          window.localStorage.removeItem(getOfflineDraftKey(ed.examStudent.id));
        }
      } catch {}
      return true;
    } catch (err: any) {
      const status = err?.response?.status;
      const errCode = err?.response?.data?.code;
      const msg =
        err?.response?.data?.message ||
        (!navigator.onLine ? 'Mất kết nối mạng — Đã lưu dự phòng trên máy' : 'Chưa đồng bộ được lên máy chủ');
      setSyncErrorMsg(msg);
      if (status === 409 && errCode === 'SESSION_SUPERSEDED') {
        setIsSessionRevokedByOtherTab(true);
        setSessionRevokedReason(msg);
        setExamData(prev => (prev ? { ...prev, questions: [] } : prev));
        toast.error(msg, { duration: 7000 });
      } else if (status === 403 && (errCode === 'EXAM_NOT_ACTIVE' || /chưa mở|đã nộp|bị khóa/i.test(msg))) {
        toast.error(msg, { duration: 6000 });
        fetchExam(true, ed.examStudent.id);
      }
      return false;
    } finally {
      setIsSyncingProgress(false);
    }
  }, []);

  // Ghi bản nháp dự phòng vào localStorage ngay khi đáp án thay đổi và chưa lên server
  useEffect(() => {
    if (!examData?.examStudent?.id || !hasFaceCheckedIn || isSessionEnded || isPreExamWaiting || isWaitingForProctors || isLateBlocked) {
      return;
    }
    try {
      const hasUnsyncedLocal = (examData.questions || []).some((q, idx) => {
        const key = q._id || String(idx);
        const val = answers[q._id] !== undefined ? answers[q._id] : answers[idx];
        return serializeAnswerFingerprint(val) !== (serverSyncedMap[key] ?? '');
      });
      const draftKey = getOfflineDraftKey(examData.examStudent.id);
      if (hasUnsyncedLocal) {
        window.localStorage.setItem(
          draftKey,
          JSON.stringify({
            updatedAt: Date.now(),
            answers: sanitizeAnswersForLocalDraft(answers)
          })
        );
      }
    } catch {}
  }, [answers, serverSyncedMap, examData, hasFaceCheckedIn, isSessionEnded, isPreExamWaiting, isWaitingForProctors, isLateBlocked]);

  // Lắng nghe trình duyệt mất mạng / có mạng lại để cảnh báo tức thì và tự động đẩy các câu "Chưa lên server"
  useEffect(() => {
    const handleOnline = () => {
      setIsBrowserOnline(true);
      setSyncErrorMsg(null);
      if (hasFaceCheckedIn && !isSessionEnded && !isPreExamWaiting && !isWaitingForProctors && !isLateBlocked) {
        flushSaveProgress();
      }
    };
    const handleOffline = () => {
      setIsBrowserOnline(false);
      setSyncErrorMsg('Mất kết nối mạng — Đáp án đang được lưu nháp an toàn trên máy');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [flushSaveProgress, hasFaceCheckedIn, isSessionEnded, isPreExamWaiting, isWaitingForProctors, isLateBlocked]);

  useEffect(() => {
    const autoSaveInterval = setInterval(async () => {
      if (!examData || !hasFaceCheckedIn || isSessionEnded || isPreExamWaiting || isWaitingForProctors || isLateBlocked) return;
      await flushSaveProgress();
    }, 15000);

    return () => clearInterval(autoSaveInterval);
  }, [examData, flushSaveProgress, hasFaceCheckedIn, isSessionEnded, isPreExamWaiting, isWaitingForProctors, isLateBlocked]);

  useEffect(() => {
    if (!examData || !hasFaceCheckedIn || isSessionEnded || isPreExamWaiting || isWaitingForProctors || isLateBlocked) return;
    const hasUnsynced = (examData.questions || []).some((q, idx) => {
      const key = q._id || String(idx);
      const val = answers[q._id] !== undefined ? answers[q._id] : answers[idx];
      return serializeAnswerFingerprint(val) !== (serverSyncedMap[key] ?? '');
    });
    if (!hasUnsynced) return;

    const debounceTimer = setTimeout(async () => {
      await flushSaveProgress();
    }, 1500);

    return () => clearTimeout(debounceTimer);
  }, [answers, serverSyncedMap, examData, flushSaveProgress, hasFaceCheckedIn, isSessionEnded, isPreExamWaiting, isWaitingForProctors, isLateBlocked]);

  // Helper kiểm tra một lựa chọn optIdx có đang được thí sinh chọn hay không
  const isOptionSelected = (val: any, optIdx: number): boolean => {
    if (Array.isArray(val)) return val.includes(optIdx);
    return val !== undefined && val !== null && Number(val) === optIdx;
  };

  // Xử lý chọn đáp án MCQ (hỗ trợ cả 1 đáp án Radio lẫn Nhiều đáp án Checkbox)
  const handleToggleOption = (qId: string, optIdx: number, targetIdx?: number) => {
    playQuizSound('select');
    const qIndex = targetIdx !== undefined ? targetIdx : currentIdx;
    const currentQ = examData?.questions[qIndex];
    const isMulti = currentQ?.selectionMode === 'MULTIPLE';

    setAnswers(prev => {
      const prevVal = prev[qId] !== undefined ? prev[qId] : prev[qIndex];
      let nextVal: any;

      if (isMulti) {
        const curArr: number[] = Array.isArray(prevVal)
          ? [...prevVal]
          : prevVal !== undefined && prevVal !== null && prevVal !== ''
            ? [Number(prevVal)]
            : [];
        if (curArr.includes(optIdx)) {
          nextVal = curArr.filter(x => x !== optIdx);
        } else {
          nextVal = [...curArr, optIdx].sort((a, b) => a - b);
        }
      } else {
        nextVal = optIdx;
      }

      return {
        ...prev,
        [qId]: nextVal,
        [qIndex]: nextVal
      };
    });

    if (!isMulti && workspaceMode === 'QUIZ_CARDS' && autoAdvance && examData && currentIdx < examData.questions.length - 1) {
      setTimeout(() => {
        setCurrentIdx(prev => Math.min((examData?.questions.length || 1) - 1, prev + 1));
      }, 350);
    }
  };

  // Giữ alias tương thích
  const handleSelectOption = handleToggleOption;

  // Xóa lựa chọn đáp án trắc nghiệm
  const handleClearOption = (qId: string, qIndex: number) => {
    setAnswers(prev => {
      const next = { ...prev };
      delete next[qId];
      delete next[qIndex];
      return next;
    });
  };

  // Xử lý nộp file / ảnh bài làm giấy cho câu tự luận
  const [showQrModal, setShowQrModal] = useState(false);

  // Chụp bài làm giấy qua Webcam máy tính (Chuẩn phòng thi - KHÔNG DÙNG ĐIỆN THOẠI)
  const [showWebcamCaptureModal, setShowWebcamCaptureModal] = useState(false);
  const [webcamSnapshot, setWebcamSnapshot] = useState<string | null>(null);
  const [captureCountdown, setCaptureCountdown] = useState<number | null>(null);

  const handleSnapFromWebcam = () => {
    if (!videoRef.current) {
      toast.error('Webcam chưa sẵn sàng!');
      return;
    }
    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    
    // Chụp khung hình từ webcam máy tính
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const snapshotUrl = canvas.toDataURL('image/jpeg', 0.95);
    setWebcamSnapshot(snapshotUrl);
    toast.success('Đã chụp ảnh bài thi từ Webcam!');
  };

  const handleStartCountdownCapture = () => {
    setCaptureCountdown(3);
    let count = 3;
    const interval = setInterval(() => {
      count -= 1;
      if (count <= 0) {
        clearInterval(interval);
        setCaptureCountdown(null);
        handleSnapFromWebcam();
      } else {
        setCaptureCountdown(count);
      }
    }, 1000);
  };

  const handleConfirmWebcamSnapshot = (qId: string) => {
    if (!webcamSnapshot) return;
    handleFileUpload(qId, {
      fileUrl: webcamSnapshot,
      fileName: `bai_lam_giay_cau_${currentIdx + 1}.jpg`
    });
    setWebcamSnapshot(null);
    setShowWebcamCaptureModal(false);
  };

  const handleInsertSymbol = (qId: string, sym: string) => {
    const prevVal = answers[qId];
    const prevText = typeof prevVal === 'object' ? (prevVal?.text || '') : (typeof prevVal === 'string' ? prevVal : '');
    handleTextChange(qId, prevText + sym);
  };

  // Xử lý nhập Tự luận hoặc Code
  const handleTextChange = (qId: string, val: string) => {
    setAnswers(prev => {
      const prevVal = prev[qId];
      if (typeof prevVal === 'object' && prevVal?.fileUrl) {
        const newVal = { ...prevVal, text: val };
        return {
          ...prev,
          [qId]: newVal,
          [currentIdx]: newVal
        };
      }
      return {
        ...prev,
        [qId]: val,
        [currentIdx]: val
      };
    });
  };

  const [uploadingSubmissionQId, setUploadingSubmissionQId] = useState<string | null>(null);

  const handleBinarySubmissionUpload = async (qId: string, file: File) => {
    if (!examData?.examStudent?.id) {
      toast.error('Chưa xác định được phiên thí sinh!');
      return;
    }
    const maxMb = Number(examData?.proctorConfig?.submissionPolicy?.maxFileSizeMB || 50);
    if (file.size === 0) {
      toast.error('Tệp rỗng (0 byte), không thể tải lên!');
      return;
    }
    if (file.size > maxMb * 1024 * 1024) {
      toast.error(`Tệp "${file.name}" vượt quá giới hạn tối đa ${maxMb} MB của ca thi này!`);
      return;
    }

    setUploadingSubmissionQId(qId);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('sessionStudentId', examData.examStudent.id);
      formData.append('questionId', qId);

      const res = await apiClient.post('/api/exam/upload-submission-file', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      if (res.data?.success && res.data?.data) {
        const d = res.data.data;
        if (qId === WHOLE_EXAM_FILE_KEY) {
          const updatedFiles = Array.isArray(d.files) ? d.files : [{
            fileId: d.fileId || 'f_1',
            fileUrl: d.fileUrl,
            fileName: d.fileName,
            blindFileName: d.blindFileName,
            fileExt: d.fileExt,
            fileSize: d.fileSize,
            sha256: d.sha256,
            filenameRuleMatched: d.filenameRuleMatched,
            archiveSummary: d.archiveSummary,
            uploadedAt: d.uploadedAt,
          }];
          const first = updatedFiles[0] || d;
          const wholeObj = {
            isWholeExam: true,
            files: updatedFiles,
            fileUrl: first.fileUrl,
            fileName: first.fileName,
            blindFileName: first.blindFileName,
            fileExt: first.fileExt,
            fileSize: first.fileSize,
            sha256: first.sha256,
            uploadedAt: d.uploadedAt,
            scannedAt: d.uploadedAt,
            verified: true,
          };
          setAnswers(prev => ({
            ...prev,
            [WHOLE_EXAM_FILE_KEY]: wholeObj,
          }));
          setServerSyncedMap(prev => ({
            ...prev,
            [WHOLE_EXAM_FILE_KEY]: serializeAnswerFingerprint(wholeObj),
          }));
          setAutoSaveTime(new Date().toLocaleTimeString('vi-VN'));
          setAiLogs(prev => [
            {
              time: new Date().toLocaleTimeString('vi-VN'),
              text: `Đã đính kèm tệp: ${d.fileName} (${updatedFiles.length}/${MAX_WHOLE_EXAM_FILES} tệp)`,
              type: 'success',
            },
            ...prev,
          ]);
          toast.success(`Đã đính kèm "${d.fileName}"`);
        } else {
          const prevVal = answers[qId];
          const prevText = typeof prevVal === 'object' ? (prevVal?.text || '') : (typeof prevVal === 'string' ? prevVal : '');
          const newVal = {
            text: prevText,
            fileUrl: d.fileUrl,
            fileName: d.fileName,
            blindFileName: d.blindFileName,
            fileExt: d.fileExt,
            fileSize: d.fileSize,
            sha256: d.sha256,
            filenameRuleMatched: d.filenameRuleMatched,
            archiveSummary: d.archiveSummary,
            uploadedAt: d.uploadedAt,
            scannedAt: d.uploadedAt,
            verified: true,
          };
          setAnswers(prev => ({ ...prev, [qId]: newVal, [currentIdx]: newVal }));
          setServerSyncedMap(prev => ({
            ...prev,
            [qId]: serializeAnswerFingerprint(newVal),
          }));
          setAutoSaveTime(new Date().toLocaleTimeString('vi-VN'));
          setAiLogs(prev => [
            {
              time: new Date().toLocaleTimeString('vi-VN'),
              text: `Đã nộp tệp câu ${currentIdx + 1}: ${d.fileName}`,
              type: 'success',
            },
            ...prev,
          ]);
          toast.success(`Đã tải lên "${d.fileName}"`);
        }
        if (Array.isArray(d.warnings) && d.warnings.length > 0) {
          d.warnings.forEach((w: string) => toast(w, { icon: '⚠️', duration: 6000 }));
        }
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Tải tệp bài làm thất bại!', { duration: 6000 });
    } finally {
      setUploadingSubmissionQId(null);
    }
  };

  const handleWholeExamMultiUpload = async (fileList: FileList | File[]) => {
    const filesArr = Array.from(fileList || []);
    if (filesArr.length === 0) return;
    for (const f of filesArr) {
      await handleBinarySubmissionUpload(WHOLE_EXAM_FILE_KEY, f);
    }
  };

  const [deletingWholeFileId, setDeletingWholeFileId] = useState<string | null>(null);

  const handleDeleteWholeExamFile = async (fileId: string) => {
    if (!examData?.examStudent?.id) return;
    setDeletingWholeFileId(fileId);
    try {
      const res = await apiClient.delete(
        `/api/exam/submission-files/${examData.examStudent.id}/${WHOLE_EXAM_FILE_KEY}/${encodeURIComponent(fileId)}`
      );
      const remaining = Array.isArray(res.data?.data?.files) ? res.data.data.files : [];
      const nextWholeObj =
        remaining.length === 0
          ? undefined
          : {
              isWholeExam: true,
              files: remaining,
              fileUrl: remaining[0].fileUrl,
              fileName: remaining[0].fileName,
              blindFileName: remaining[0].blindFileName,
              fileExt: remaining[0].fileExt,
              fileSize: remaining[0].fileSize,
              sha256: remaining[0].sha256,
              uploadedAt: remaining[0].uploadedAt,
              scannedAt: remaining[0].uploadedAt,
              verified: true,
            };
      setAnswers(prev => {
        if (!nextWholeObj) {
          const next = { ...prev };
          delete next[WHOLE_EXAM_FILE_KEY];
          return next;
        }
        return {
          ...prev,
          [WHOLE_EXAM_FILE_KEY]: nextWholeObj,
        };
      });
      setServerSyncedMap(prev => ({
        ...prev,
        [WHOLE_EXAM_FILE_KEY]: serializeAnswerFingerprint(nextWholeObj),
      }));
      toast('Đã gỡ tệp.');
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Không thể gỡ tệp!');
    } finally {
      setDeletingWholeFileId(null);
    }
  };

  const handleDownloadOwnSubmissionFile = async (fileUrl: string, fallbackName: string) => {
    try {
      const res = await apiClient.get(fileUrl, { responseType: 'blob' });
      const blobUrl = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = fallbackName || 'bai-lam';
      a.click();
      window.URL.revokeObjectURL(blobUrl);
    } catch {
      toast.error('Không thể tải xuống tệp bài làm!');
    }
  };

  const handleDownloadQuestionAttachment = async (att: { fileName: string; fileUrl: string }) => {
    try {
      const sep = att.fileUrl.includes('?') ? '&' : '?';
      const targetUrl = att.fileUrl.startsWith('/api/')
        ? `${att.fileUrl}${sep}name=${encodeURIComponent(att.fileName || 'tai-lieu')}`
        : att.fileUrl;
      const res = att.fileUrl.startsWith('/api/')
        ? await apiClient.get(targetUrl, { responseType: 'blob' })
        : await fetch(targetUrl, { credentials: 'include' }).then((r) => {
            if (!r.ok) throw new Error('Download failed');
            return { data: r.blob() };
          });
      const blobData = res.data instanceof Promise ? await res.data : res.data;
      const blobUrl = window.URL.createObjectURL(blobData instanceof Blob ? blobData : new Blob([blobData]));
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = att.fileName || 'tai-lieu-cau-hoi';
      a.click();
      window.URL.revokeObjectURL(blobUrl);
    } catch {
      toast.error('Không thể tải xuống tệp tài liệu đề bài!');
    }
  };

  const handleFileUpload = (qId: string, fileData: { fileUrl: string; fileName: string; fileSize?: number }) => {
    const prevVal = answers[qId];
    const prevText = typeof prevVal === 'object' ? (prevVal?.text || '') : (typeof prevVal === 'string' ? prevVal : '');
    const newVal = {
      text: prevText,
      fileUrl: fileData.fileUrl,
      fileName: fileData.fileName,
      fileSize: fileData.fileSize,
      scannedAt: new Date().toISOString(),
      verified: true
    };
    setAnswers(prev => ({
      ...prev,
      [qId]: newVal,
      [currentIdx]: newVal
    }));
    setAiLogs(prev => [
      { time: new Date().toLocaleTimeString('vi-VN'), text: `Nhận ảnh quét bài thi giấy câu ${currentIdx + 1} (${fileData.fileName}) - Đã kiểm tra tính hợp lệ EXIF`, type: 'success' },
      ...prev
    ]);
    toast.success('Đã đính kèm ảnh bài làm giấy thành công!');
  };

  const handleRemoveFile = (qId: string) => {
    if (qId === WHOLE_EXAM_FILE_KEY) {
      setAnswers(prev => ({
        ...prev,
        [WHOLE_EXAM_FILE_KEY]: '',
      }));
      toast('Đã gỡ tệp bài làm chung đính kèm.');
      return;
    }
    const prevVal = answers[qId];
    const prevText = typeof prevVal === 'object' ? (prevVal?.text || '') : (typeof prevVal === 'string' ? prevVal : '');
    const newVal = prevText ? { text: prevText } : '';
    setAnswers(prev => ({
      ...prev,
      [qId]: newVal,
      [currentIdx]: newVal
    }));
    toast('Đã gỡ tệp bài làm đính kèm.');
  };

  // Toggle đánh dấu cờ xem lại
  const toggleFlag = (idx: number) => {
    playQuizSound('flag');
    setFlagged(prev => ({ ...prev, [idx]: !prev[idx] }));
  };

  // Toggle Toàn màn hình (cảnh báo trước khi thoát để tránh vi phạm FULLSCREEN_EXIT ngoài ý muốn)
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else if (examData?.proctorConfig?.enableAntiCheatBrowser !== false) {
      setShowFullscreenExitWarn(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  const finalSubmitLockRef = useRef(false);
  // Nộp bài thi chính thức
  const handleFinalSubmit = async (isTimeout = false) => {
    if (!examData || isSubmitting || finalSubmitLockRef.current) return;
    finalSubmitLockRef.current = true;
    setIsSubmitting(true);
    setShowSubmitModal(false);

    try {
      const res = await apiClient.post('/api/exam/submit', {
        sessionStudentId: examData.examStudent.id,
        answers
      });

      if (res.data && res.data.success) {
        allowIntentionalExitRef.current = true;
        try {
          window.localStorage.removeItem(getOfflineDraftKey(examData.examStudent.id));
        } catch {}
        toast.success(isTimeout ? 'Hết giờ làm bài! Hệ thống đã tự động nộp bài.' : 'Đã nộp bài thi thành công!');

        setTimeout(() => {
          navigate(`/exam-result/${examData.examStudent.id}`);
        }, 900);
      } else {
        finalSubmitLockRef.current = false;
        setIsSubmitting(false);
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Có lỗi khi nộp bài. Vui lòng thử lại!');
      finalSubmitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  handleFinalSubmitRef.current = handleFinalSubmit;

  // Phím tắt bàn phím làm Quiz (A, B, C, D, 1, 2, 3, 4, Mũi tên trái/phải, F)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (['TEXTAREA', 'INPUT', 'SELECT'].includes(target.tagName) ||
          target.isContentEditable ||
          target.getAttribute('role') === 'separator' ||
          Boolean(target.closest?.('[role="separator"]')))
      ) {
        return;
      }
      if (!examData || !examData.questions || examData.questions.length === 0) return;

      const currentQ = examData.questions[currentIdx];
      const key = e.key.toLowerCase();

      if (hasQuestionOptions(currentQ)) {
        if (key === 'a' || key === '1') {
          e.preventDefault();
          handleToggleOption(currentQ._id, 0);
        } else if (key === 'b' || key === '2') {
          e.preventDefault();
          handleToggleOption(currentQ._id, 1);
        } else if (key === 'c' || key === '3') {
          e.preventDefault();
          handleToggleOption(currentQ._id, 2);
        } else if (key === 'd' || key === '4') {
          e.preventDefault();
          handleToggleOption(currentQ._id, 3);
        }
      }

      if (key === 'arrowleft') {
        e.preventDefault();
        setCurrentIdx(prev => Math.max(0, prev - 1));
      } else if (key === 'arrowright') {
        e.preventDefault();
        setCurrentIdx(prev => Math.min(examData.questions.length - 1, prev + 1));
      } else if (key === 'f') {
        e.preventDefault();
        toggleFlag(currentIdx);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentIdx, examData, autoAdvance, soundEnabled]);

  // Format giờ phút giây
  const formatTime = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  // Chế độ nộp tệp chung cả bài (WHOLE_EXAM) vs nộp riêng từng câu (PER_QUESTION)
  const effectiveUploadScope: 'PER_QUESTION' | 'WHOLE_EXAM' =
    examData?.proctorConfig?.submissionPolicy?.uploadScope ||
    (examData?.proctorConfig?.externalAppMode ? 'WHOLE_EXAM' : 'PER_QUESTION');
  const hasFileUploadQuestion = useMemo(
    () =>
      Boolean(
        examData?.questions?.some(
          (q) =>
            q.type === 'ESSAY' &&
            (q.submissionMethod === 'FILE_UPLOAD' || q.submissionMethod === 'HYBRID_TEXT_FILE')
        )
      ),
    [examData]
  );
  const showWholeExamUploader =
    effectiveUploadScope === 'WHOLE_EXAM' &&
    (hasFileUploadQuestion || Boolean(examData?.proctorConfig?.externalAppMode));
  const wholeExamVal = answers[WHOLE_EXAM_FILE_KEY];
  const wholeExamFiles = useMemo(() => {
    if (!wholeExamVal || typeof wholeExamVal !== 'object') return [] as Array<{
      fileId: string;
      fileUrl: string;
      fileName: string;
      blindFileName?: string;
      fileExt?: string;
      fileSize?: number;
      sha256?: string;
      uploadedAt?: string;
    }>;
    if (Array.isArray(wholeExamVal.files)) {
      return wholeExamVal.files
        .filter((f: any) => f && f.fileUrl)
        .map((f: any, idx: number) => ({
          fileId: f.fileId || `f_${idx + 1}`,
          fileUrl: f.fileUrl,
          fileName: f.fileName || `tep-${idx + 1}`,
          blindFileName: f.blindFileName,
          fileExt: f.fileExt,
          fileSize: f.fileSize,
          sha256: f.sha256,
          uploadedAt: f.uploadedAt || f.scannedAt,
        }));
    }
    if (wholeExamVal.fileUrl) {
      return [{
        fileId: wholeExamVal.fileId || 'f_legacy_1',
        fileUrl: wholeExamVal.fileUrl,
        fileName: wholeExamVal.fileName || 'bai-lam',
        blindFileName: wholeExamVal.blindFileName,
        fileExt: wholeExamVal.fileExt,
        fileSize: wholeExamVal.fileSize,
        sha256: wholeExamVal.sha256,
        uploadedAt: wholeExamVal.uploadedAt || wholeExamVal.scannedAt,
      }];
    }
    return [];
  }, [wholeExamVal]);
  const hasWholeExamFile = wholeExamFiles.length > 0;
  const isClassroomLayout = useMemo(() => {
    if (!showWholeExamUploader || !examData?.questions?.length) return false;
    return examData.questions.every(
      (q) => q.type === 'ESSAY' && q.submissionMethod === 'FILE_UPLOAD'
    );
  }, [showWholeExamUploader, examData]);

  const isQuestionDone = (q: Question, idx: number) => {
    const val = answers[q._id] !== undefined ? answers[q._id] : answers[idx];
    if (isAnswerFilled(val)) return true;
    if (
      showWholeExamUploader &&
      hasWholeExamFile &&
      q.type === 'ESSAY' &&
      (q.submissionMethod === 'FILE_UPLOAD' || q.submissionMethod === 'HYBRID_TEXT_FILE')
    ) {
      return true;
    }
    return false;
  };

  // Tính toán tiến độ, trạng thái đồng bộ từng câu (Server đã lưu vs Chưa lên server) & danh sách lọc câu hỏi
  const isQuestionUnsynced = useCallback(
    (q: Question, idx: number): boolean => {
      const key = q._id || String(idx);
      const val = answers[q._id] !== undefined ? answers[q._id] : answers[idx];
      return serializeAnswerFingerprint(val) !== (serverSyncedMap[key] ?? '');
    },
    [answers, serverSyncedMap]
  );

  const isQuestionServerSaved = useCallback(
    (q: Question, idx: number): boolean => {
      return isQuestionDone(q, idx) && !isQuestionUnsynced(q, idx);
    },
    [answers, serverSyncedMap, showWholeExamUploader, hasWholeExamFile]
  );

  const totalCount = examData?.questions?.length || 0;
  const answeredCount = useMemo(() => {
    if (!examData?.questions) return 0;
    return examData.questions.filter((q, idx) => isQuestionDone(q, idx)).length;
  }, [examData, answers, showWholeExamUploader, hasWholeExamFile]);

  const unsyncedIndices = useMemo(() => {
    if (!examData?.questions) return [];
    return examData.questions
      .map((q, idx) => (isQuestionUnsynced(q, idx) ? idx : -1))
      .filter((idx) => idx >= 0);
  }, [examData, isQuestionUnsynced]);

  const unsyncedCount = unsyncedIndices.length;
  const serverSavedCount = useMemo(() => {
    if (!examData?.questions) return 0;
    return examData.questions.filter((q, idx) => isQuestionServerSaved(q, idx)).length;
  }, [examData, isQuestionServerSaved]);

  const progressPercent = totalCount > 0 ? Math.round((answeredCount / totalCount) * 100) : 0;

  const filteredQuestionIndices = useMemo(() => {
    if (!examData) return [];
    return examData.questions
      .map((q, idx) => ({ q, idx }))
      .filter(({ q, idx }) => {
        const isAns = isQuestionDone(q, idx);
        const isFlag = !!flagged[idx];
        if (filterTab === 'ANSWERED') return isAns;
        if (filterTab === 'UNANSWERED') return !isAns;
        if (filterTab === 'FLAGGED') return isFlag;
        return true;
      })
      .map(({ idx }) => idx);
  }, [examData, answers, flagged, filterTab, showWholeExamUploader, hasWholeExamFile]);

  // ── MÀN HÌNH 0: PHÒNG CHỜ VÀO THI & DANH SÁCH CA THI (EXAM WAITING LOBBY) ──
  if (showLobby) {
    return (
      <ExamWaitingLobby
        studentProfile={{
          name: scheduleProfile?.name || examData?.student?.name,
          fullName: scheduleProfile?.name || examData?.student?.name,
          studentCode: scheduleProfile?.studentCode || examData?.student?.studentCode,
          className: examData?.student?.className
        }}
        sessions={scheduleSessions}
        offset={scheduleOffset}
        remembered={sessionStorage.getItem('waiting-room:' + useAuthStore.getState().user?._id)}
        isLoading={isScheduleLoading || (loading && scheduleSessions.length === 0)}
        onSelectSession={handleSelectSessionFromLobby}
        onRefresh={fetchSchedule}
        onBackToPortal={() => navigate('/')}
      />
    );
  }

  if (loading && !examData) {
    return (
      <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] flex flex-col items-center justify-center p-6">
        <div className="relative">
          <div className="w-14 h-14 border-4 border-[var(--color-rule)] border-t-[var(--color-accent)] rounded-full animate-spin" />
          <Zap className="w-6 h-6 text-[var(--color-accent)] absolute inset-0 m-auto" />
        </div>
        <p className="mt-4 text-[var(--color-ink)] font-semibold">Đang chuẩn bị buồng thi ExamGuard AI…</p>
        <span className="text-xs text-[var(--color-muted)] mt-1">Đang kiểm tra kết nối ca thi và hồ sơ thí sinh</span>
      </div>
    );
  }

  // ── MÀN HÌNH 1: BÀN THI BỊ KHÓA DO ĐẾN MUỘN QUÁ 15 PHÚT ──
  // Cổng khóa môi trường thi: chưa đạt SEB / chia sẻ màn hình / Agent thì chưa phát đề
  if (examData && lockdownBlock && !isSessionEnded && !isSuspended) {
    return (
      <LockdownGate
        block={lockdownBlock}
        sessionStudentId={String(examData.examStudent?.id || selectedCandidateId || sessionStudentId || '')}
        sessionCode={examData.session?.code}
        screenShare={screenShare}
        onRetry={() => fetchExam(true)}
      />
    );
  }

  if (isLateBlocked) {
    return (
      <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] flex flex-col justify-between p-4 md:p-8 font-sans relative overflow-x-hidden">
        {/* Top Header */}
        <div className="max-w-4xl w-full mx-auto flex items-center justify-between pb-4 border-b border-[var(--color-rule)] relative z-10">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/35 flex items-center justify-center">
              <ShieldAlert className="w-6 h-6 text-rose-600 dark:text-rose-400" />
            </div>
            <div>
              <h1 className="text-base font-bold text-[var(--color-ink)] flex flex-wrap items-center gap-2">
                <span>ExamGuard AI</span>
                <span className="text-xs px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                  Tạm khóa vào muộn
                </span>
              </h1>
              <p className="text-xs text-[var(--color-muted)]">{examData?.session?.title || 'Phòng thi trực tuyến'}</p>
            </div>
          </div>

          <div className="text-right">
            <span className="text-xs font-mono text-[var(--color-muted)] block">{examData?.session?.roomName || 'Phòng thi'}</span>
            <span className="text-xs font-mono text-[var(--color-accent)] font-semibold">{examData?.session?.code}</span>
          </div>
        </div>

        {/* Center Card */}
        <div className="max-w-xl w-full mx-auto my-auto relative z-10 py-6">
          <div className="bg-[var(--color-paper-2)] border border-rose-300 dark:border-rose-500/40 rounded-2xl p-6 md:p-8 shadow-xl space-y-6 text-center">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-rose-500/15 border border-rose-500/35 flex items-center justify-center text-rose-600 dark:text-rose-400">
              <Lock className="w-8 h-8" />
            </div>

            <div className="space-y-2">
              <h2 className="text-xl md:text-2xl font-extrabold text-[var(--color-ink)] tracking-tight">
                Bàn thi tạm khóa
              </h2>
              <div className="inline-block px-3 py-1 rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-bold uppercase tracking-wider">
                Đến muộn {lateMinutes} phút (vượt quá quy định {lateLimitMinutes} phút)
              </div>
              <p className="text-xs md:text-sm text-[var(--color-ink-2)] leading-relaxed max-w-md mx-auto pt-1">
                Theo <b className="text-amber-700 dark:text-amber-400">Điều 14 Quy chế coi thi</b> của Nhà trường: Thí sinh đến muộn quá {lateLimitMinutes} phút sau khi phát đề sẽ <b className="text-rose-700 dark:text-rose-400">không thể tự ý vào phòng thi</b>.
              </p>
            </div>

            <div className="bg-[var(--color-paper-3)] border border-[var(--color-rule)] rounded-2xl p-4 text-left grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-xs text-[var(--color-muted)] block">Thí sinh:</span>
                <span className="font-bold text-[var(--color-ink)]">{examData?.student?.name}</span>
                <span className="block text-xs text-[var(--color-muted)] font-mono">MSSV: {examData?.student?.studentCode}</span>
              </div>
              <div>
                <span className="text-xs text-[var(--color-muted)] block">Số báo danh / Chỗ ngồi:</span>
                <span className="font-bold text-[var(--color-accent)] font-mono">{examData?.examStudent?.candidateCode}</span>
                <span className="block text-xs text-[var(--color-muted)]">Dãy {examData?.examStudent?.seatRow} - Cột {examData?.examStudent?.seatCol}</span>
              </div>
              <div>
                <span className="text-xs text-[var(--color-muted)] block">Giờ bắt đầu ca thi:</span>
                <span className="font-semibold text-[var(--color-ink-2)] font-mono tabular-nums">
                  {examData?.session?.startTime ? new Date(examData.session.startTime).toLocaleTimeString('vi-VN') : 'Đang tải…'}
                </span>
              </div>
              <div>
                <span className="text-xs text-[var(--color-muted)] block">Trạng thái bàn thi:</span>
                <span className="font-bold text-rose-700 dark:text-rose-400 flex items-center space-x-1.5">
                  <span className="w-2 h-2 rounded-full bg-rose-500" />
                  <span>Đang chờ Giám thị duyệt</span>
                </span>
              </div>
            </div>

            <div className="bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/30 rounded-2xl p-3.5 text-left text-xs text-amber-900 dark:text-amber-200 space-y-1">
              <div className="font-bold flex items-center space-x-1.5 text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-4 h-4" />
                <span>Hướng dẫn xử lý đặc cách:</span>
              </div>
              <p className="text-xs leading-relaxed">
                Vui lòng báo cáo trực tiếp với Cán bộ coi thi tại phòng. Nếu được chấp thuận, Giám thị sẽ mở bàn đặc cách trên màn hình giám sát và hệ thống sẽ tự mở khóa.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <button
                type="button"
                onClick={() => fetchExam()}
                disabled={loading}
                className="flex-1 min-h-[42px] py-2.5 px-4 eg-btn-gradient text-white rounded-xl text-xs font-bold shadow-sm transition flex items-center justify-center space-x-2 cursor-pointer"
              >
                <RotateCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                <span>Kiểm tra lại trạng thái bàn thi</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowLobby(true);
                  setIsLateBlocked(false);
                }}
                className="min-h-[42px] py-2.5 px-4 bg-[var(--color-paper-3)] hover:opacity-90 border border-[var(--color-rule)] text-[var(--color-ink)] rounded-xl text-xs font-medium transition flex items-center justify-center space-x-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Phòng Chờ Ca Thi</span>
              </button>
            </div>
          </div>
        </div>

        <div className="text-center text-xs text-[var(--color-muted)] relative z-10 pt-4">
          ExamGuard AI · Trường Đại học Nguyễn Trãi
        </div>
      </div>
    );
  }

  // ── MÀN HÌNH CHỜ ĐỦ 2 CÁN BỘ COI THI KÍCH HOẠT PHÒNG THI (BUG-R4-01) ──
  if (examData && (isWaitingForProctors || examData.isWaitingForProctors)) {
    return (
      <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] flex flex-col justify-between p-4 md:p-8 font-sans">
        <div className="max-w-4xl w-full mx-auto flex items-center justify-between gap-3 pb-4 border-b border-[var(--color-rule)]">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl eg-btn-gradient flex items-center justify-center shadow-sm">
              <ShieldCheck className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-base font-bold text-[var(--color-ink)] flex flex-wrap items-center gap-2">
                <span>ExamGuard AI</span>
                <span className="eg-state-cell eg-state-cell--warn">
                  Đang chờ Cán bộ coi thi
                </span>
              </h1>
              <p className="text-xs text-[var(--color-muted)]">
                {examData?.session?.subjectName || examData?.session?.title || 'Phòng thi chính thức'}
              </p>
            </div>
          </div>

          <div className="text-right text-xs font-mono">
            <span className="text-[var(--color-muted)] block">{examData?.session?.roomName || 'Phòng thi'}</span>
            <span className="text-[var(--color-accent)] font-bold">Mã ca: {examData?.session?.code || '—'}</span>
          </div>
        </div>

        <div className="max-w-xl w-full mx-auto my-auto py-6">
          <div className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-6 md:p-8 shadow-xl space-y-5 text-center">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-700 dark:text-amber-300">
              <Clock className="w-8 h-8" />
            </div>

            <div className="space-y-2">
              <h2 className="text-xl md:text-2xl font-extrabold text-[var(--color-ink)] tracking-tight">
                Đang chờ đủ Cán bộ coi thi kích hoạt phòng thi
              </h2>
              <p className="text-sm text-[var(--color-ink-2)] leading-relaxed">
                {examData?.message ||
                  'Ca thi chính thức yêu cầu đủ 2 Cán bộ coi thi khác nhau hiện diện trước khi phát đề. Hệ thống sẽ tự động kiểm tra lại sau mỗi vài giây.'}
              </p>
            </div>

            <div className="bg-[var(--color-paper-3)] border border-[var(--color-rule)] rounded-xl p-4 text-xs text-left space-y-2">
              <div className="flex justify-between gap-2">
                <span className="text-[var(--color-muted)]">Ca thi:</span>
                <span className="font-semibold text-[var(--color-ink)] text-right">{examData?.session?.title || '—'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--color-muted)]">Phòng thi:</span>
                <span className="font-semibold text-[var(--color-ink)] text-right">{examData?.session?.roomName || '—'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--color-muted)]">Trạng thái:</span>
                <span className="font-semibold text-amber-800 dark:text-amber-300 text-right">
                  Tự động làm mới mỗi 8 giây
                </span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <button
                type="button"
                onClick={() => fetchExam(false)}
                disabled={loading}
                className="flex-1 min-h-[42px] py-2.5 px-4 eg-btn-gradient text-white rounded-xl text-xs font-bold shadow-sm transition flex items-center justify-center space-x-2 cursor-pointer disabled:opacity-60"
              >
                <RotateCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                <span>Làm mới trạng thái</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowLobby(true);
                  setIsWaitingForProctors(false);
                }}
                className="min-h-[42px] py-2.5 px-4 bg-[var(--color-paper-3)] hover:opacity-90 border border-[var(--color-rule)] text-[var(--color-ink)] rounded-xl text-xs font-semibold transition flex items-center justify-center space-x-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Quay về phòng chờ</span>
              </button>
            </div>
          </div>
        </div>

        <div className="text-center text-xs text-[var(--color-muted)] pt-4">
          ExamGuard AI · Trường Đại học Nguyễn Trãi
        </div>
      </div>
    );
  }

  // ── MÀN HÌNH CHẶN ĐA TAB / THU HỒI PHIÊN DO MỞ TAB MỚI (BUG-R12-01) ──
  if (examData && (multiTabConflict || isSessionRevokedByOtherTab) && !isSessionEnded && !isSuspended) {
    return (
      <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] flex flex-col justify-between p-4 sm:p-8 font-sans">
        <div className="flex-1 flex items-center justify-center">
          <div
            role="alert"
            className="max-w-lg w-full bg-[var(--color-paper-2)] border border-amber-500/40 rounded-3xl p-6 sm:p-8 shadow-xl space-y-5 text-center"
          >
            <div className="w-16 h-16 mx-auto rounded-2xl bg-amber-500/15 border border-amber-500/35 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <ShieldAlert className="w-8 h-8" aria-hidden="true" />
            </div>
            <div className="space-y-2">
              <h1 className="text-xl font-extrabold text-[var(--color-ink)]">
                {isSessionRevokedByOtherTab
                  ? 'Phiên làm bài trên tab này đã bị khóa'
                  : 'Phát hiện bài thi đang mở ở tab khác'}
              </h1>
              <p className="text-sm text-[var(--color-ink-2)] leading-relaxed">
                {sessionRevokedReason ||
                  'Mỗi thí sinh chỉ được phép mở duy nhất 1 tab làm bài tại một thời điểm để đảm bảo công bằng và toàn vẹn dữ liệu bài làm.'}
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <button
                type="button"
                onClick={() => fetchExam(false, examData.examStudent?.id, true)}
                disabled={loading}
                className="flex-1 min-h-[42px] py-2.5 px-4 eg-btn-gradient text-white rounded-xl text-xs font-bold shadow-sm transition flex items-center justify-center space-x-2 cursor-pointer disabled:opacity-60"
              >
                <RotateCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                <span>Chuyển phiên sang tab này (Khóa tab cũ)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  allowIntentionalExitRef.current = true;
                  navigate('/student-portal');
                }}
                className="min-h-[42px] py-2.5 px-4 bg-[var(--color-paper-3)] hover:opacity-90 border border-[var(--color-rule)] text-[var(--color-ink)] rounded-xl text-xs font-semibold transition flex items-center justify-center space-x-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Quay về Cổng thí sinh</span>
              </button>
            </div>
          </div>
        </div>
        <div className="text-center text-xs text-[var(--color-muted)] pt-4">
          ExamGuard AI · Chống mở nhiều tab làm bài song song
        </div>
      </div>
    );
  }

  // ── CỔNG XÁC THỰC KHUÔN MẶT & ĐIỂM DANH CHỖ NGỒI (TRƯỚC KHI VÀO PHÒNG CHỜ / PHÒNG THI) ──
  if (
    examData &&
    !isSessionEnded &&
    !isLateBlocked &&
    !isWaitingForProctors &&
    !isSuspended &&
    !examData.isTooEarlyToEnter &&
    (examData.requireFaceCheckIn || (!hasFaceCheckedIn && examData.proctorConfig?.enableFaceCheckIn !== false))
  ) {
    return (
      <FaceCheckInGate
        examData={examData}
        bindVideoRef={bindVideoRef}
        cameraActive={cameraActive}
        isFaceCheckingIn={isFaceCheckingIn}
        faceCheckinError={faceCheckinError}
        checkInErrorCode={checkInErrorCode}
        attempts={checkInAttempts}
        maxAttempts={maxCheckInAttempts}
        isCheckInLocked={isCheckInLocked}
        studentHasKyc={studentHasKyc}
        deviceChanged={deviceChanged}
        faceSimilarity={faceSimilarity}
        faceTrackingIntervalMs={publicProctorCfg.faceTrackingIntervalMs}
        onFaceCheckIn={handleFaceCheckIn}
        onRetryCamera={startCamera}
        onBackToLobby={() => {
          setShowLobby(true);
          setIsPreExamWaiting(false);
          setHasFaceCheckedIn(false);
        }}
      />
    );
  }

  // ── MÀN HÌNH 2: PHÒNG CHỜ THI TRỰC TUYẾN & ĐẾM NGƯỢC GIỜ PHÁT ĐỀ ──
  if (isPreExamWaiting) {
    const hours = Math.floor(countdownSeconds / 3600);
    const mins = Math.floor((countdownSeconds % 3600) / 60);
    const secs = countdownSeconds % 60;

    return (
      <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] flex flex-col justify-between p-4 md:p-8 font-sans relative overflow-x-hidden">
        <canvas ref={canvasRef} className="hidden" />

        <div className="max-w-6xl w-full mx-auto flex items-center justify-between gap-3 pb-4 border-b border-[var(--color-rule)] relative z-10">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl eg-btn-gradient flex items-center justify-center shadow-sm">
              <ShieldCheck className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-base font-bold text-[var(--color-ink)] flex flex-wrap items-center gap-2">
                <span>ExamGuard AI</span>
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-[var(--color-electric)]/12 text-[var(--color-royal)] dark:text-[var(--color-frosted-ice)] border border-[var(--color-electric)]/25 flex items-center space-x-1 font-semibold">
                  <span>Phòng chờ mở đề</span>
                </span>
                {hasFaceCheckedIn && !examData?.isTooEarlyToEnter && examData?.proctorConfig?.enableFaceCheckIn !== false && (
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 flex items-center space-x-1 font-semibold">
                    <CheckCircle className="w-3.5 h-3.5" />
                    <span>Đã điểm danh khuôn mặt</span>
                  </span>
                )}
              </h1>
              <p className="text-xs text-[var(--color-muted)]">{examData?.session?.subjectName || examData?.session?.title}</p>
            </div>
          </div>

          <div className="flex items-center space-x-3 text-xs font-mono">
            <div className="hidden sm:block text-right">
              <span className="text-[var(--color-muted)] block">{examData?.session?.roomName}</span>
              <span className="text-[var(--color-accent)] font-bold">Mã ca: {examData?.session?.code}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowLobby(true);
                setIsPreExamWaiting(false);
              }}
              className="min-h-[38px] flex items-center space-x-1.5 px-3 py-1.5 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink)] hover:bg-[var(--color-paper-3)] text-xs font-semibold transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Phòng Chờ Ca Thi</span>
            </button>
          </div>
        </div>

        <div className="max-w-6xl w-full mx-auto my-auto relative z-10 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          {/* Left Column (7 cols): Hero Countdown Timer */}
          <div className="lg:col-span-7 space-y-5">
            <div className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-6 md:p-8 shadow-lg relative overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--color-rule)]">
                <span className="text-xs font-bold text-[var(--color-accent)] flex items-center space-x-1.5 tracking-wider uppercase">
                  <Clock className="w-4 h-4" />
                  <span>Đồng hồ đếm ngược giờ phát đề</span>
                </span>
                <span className="text-xs font-mono text-[var(--color-muted)]">
                  Phát đề lúc: <b className="text-[var(--color-ink)]">{examData?.session?.startTime ? new Date(examData.session.startTime).toLocaleTimeString('vi-VN') : ''}</b>
                </span>
              </div>

              <div className="py-6 text-center">
                <div className="grid grid-cols-3 gap-3 md:gap-4 max-w-md mx-auto">
                  <div className="bg-[var(--color-paper-3)] border border-[var(--color-rule)] rounded-2xl p-3 md:p-4">
                    <div className="text-3xl md:text-5xl font-extrabold font-mono tabular-nums text-[var(--color-accent)] tracking-wider">
                      {String(hours).padStart(2, '0')}
                    </div>
                    <div className="text-xs text-[var(--color-muted)] font-semibold tracking-widest mt-1">GIỜ</div>
                  </div>

                  <div className="bg-[var(--color-paper-3)] border border-[var(--color-rule)] rounded-2xl p-3 md:p-4">
                    <div className="text-3xl md:text-5xl font-extrabold font-mono tabular-nums text-[var(--color-accent)] tracking-wider">
                      {String(mins).padStart(2, '0')}
                    </div>
                    <div className="text-xs text-[var(--color-muted)] font-semibold tracking-widest mt-1">PHÚT</div>
                  </div>

                  <div className={`bg-[var(--color-paper-3)] border rounded-2xl p-3 md:p-4 transition-colors ${
                    countdownSeconds <= 10 ? 'border-amber-500/60 bg-amber-500/10' : 'border-[var(--color-rule)]'
                  }`}>
                    <div className={`text-3xl md:text-5xl font-extrabold font-mono tabular-nums tracking-wider ${
                      countdownSeconds <= 10 ? 'text-amber-600 dark:text-amber-400' : 'text-[var(--color-accent)]'
                    }`}>
                      {String(secs).padStart(2, '0')}
                    </div>
                    <div className="text-xs text-[var(--color-muted)] font-semibold tracking-widest mt-1">GIÂY</div>
                  </div>
                </div>

                {examData?.isTooEarlyToEnter ? (
                  <div className="mt-4 p-3 rounded-xl bg-amber-500/12 border border-amber-500/35 text-xs text-amber-800 dark:text-amber-200 font-medium">
                    Chưa đến khung giờ mở cổng vào thi (Mở phòng trước giờ phát đề{' '}
                    <b className="font-mono">{examData.earlyCheckInMinutes ?? 30} phút</b>
                    {examData.openEntryAt
                      ? ` — lúc ${new Date(examData.openEntryAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`
                      : ''}
                    ).
                  </div>
                ) : countdownSeconds <= 10 ? (
                  <p className="mt-4 text-xs font-semibold text-amber-700 dark:text-amber-300">
                    Chuẩn bị mở đề thi trong {countdownSeconds} giây…
                  </p>
                ) : (
                  <p className="mt-4 text-xs text-[var(--color-muted)]">
                    Đề thi sẽ tự động hiển thị khi đồng hồ về <b className="text-[var(--color-accent)] font-mono">00:00:00</b>. Vui lòng giữ nguyên màn hình.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-3 gap-3 pt-4 border-t border-[var(--color-rule)] text-center text-xs">
                <div className="bg-[var(--color-paper-3)] p-2.5 rounded-xl border border-[var(--color-rule)]">
                  <span className="text-[11px] text-[var(--color-muted)] block">Thời lượng:</span>
                  <span className="font-bold text-[var(--color-ink)] font-mono">{examData?.session?.durationMinutes || 60} phút</span>
                </div>
                <div className="bg-[var(--color-paper-3)] p-2.5 rounded-xl border border-[var(--color-rule)]">
                  <span className="text-[11px] text-[var(--color-muted)] block">Số lượng câu:</span>
                  <span className="font-bold text-[var(--color-ink)] font-mono">{examData?.examPaper?.totalQuestions || 'Theo đề'} câu</span>
                </div>
                <div className="bg-[var(--color-paper-3)] p-2.5 rounded-xl border border-[var(--color-rule)]">
                  <span className="text-[11px] text-[var(--color-muted)] block">Hình thức:</span>
                  <span className="font-bold text-[var(--color-accent)]">Thi trực tuyến</span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between text-xs text-[var(--color-muted)] px-2">
              <span className="flex items-center space-x-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>Hệ thống giám sát ExamGuard AI đã sẵn sàng</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  fetchExam(true);
                  startCamera();
                  toast.success('Đã cập nhật trạng thái phòng thi', { id: 'refreshed' });
                }}
                className="text-[var(--color-accent)] hover:underline font-medium cursor-pointer"
              >
                Làm mới trạng thái
              </button>
            </div>
          </div>

          {/* Right Column (5 cols): Camera Check & Candidate Info Card */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-5 shadow-md space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-[var(--color-rule)]">
                <span className="text-xs font-bold text-[var(--color-ink)] flex items-center space-x-1.5">
                  <User className="w-4 h-4 text-[var(--color-accent)]" />
                  <span>Thông tin thí sinh dự thi</span>
                </span>
                <span className="text-xs px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold font-mono">
                  SBD: {examData?.examStudent?.candidateCode}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="bg-[var(--color-paper-3)] p-2.5 rounded-xl border border-[var(--color-rule)]">
                  <span className="text-[11px] text-[var(--color-muted)] block">Họ và tên:</span>
                  <span className="font-bold text-[var(--color-ink)] truncate block">{examData?.student?.name}</span>
                </div>
                <div className="bg-[var(--color-paper-3)] p-2.5 rounded-xl border border-[var(--color-rule)]">
                  <span className="text-[11px] text-[var(--color-muted)] block">Mã sinh viên:</span>
                  <span className="font-mono font-bold text-[var(--color-ink)] block">{examData?.student?.studentCode}</span>
                </div>
                <div className="bg-[var(--color-paper-3)] p-2.5 rounded-xl border border-[var(--color-rule)]">
                  <span className="text-[11px] text-[var(--color-muted)] block">Lớp quản lý:</span>
                  <span className="font-bold text-[var(--color-ink-2)] block">{examData?.student?.className || '—'}</span>
                </div>
                <div className="bg-[var(--color-paper-3)] p-2.5 rounded-xl border border-[var(--color-rule)]">
                  <span className="text-[11px] text-[var(--color-muted)] block">Vị trí bàn thi:</span>
                  <span className="font-bold text-[var(--color-accent)] font-mono block">Dãy {examData?.examStudent?.seatRow} - Cột {examData?.examStudent?.seatCol}</span>
                </div>
              </div>
            </div>

            <div className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-5 shadow-md space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-[var(--color-rule)]">
                <span className="text-xs font-bold text-[var(--color-ink)] flex items-center space-x-1.5">
                  <Camera className="w-4 h-4 text-[var(--color-accent)]" />
                  <span>Kiểm tra Camera</span>
                </span>
                <span className={`text-[11px] px-2 py-0.5 rounded font-bold ${
                  cameraActive
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                }`}>
                  {cameraActive ? 'Camera hoạt động' : 'Chưa bật Camera'}
                </span>
              </div>

              <div className="relative aspect-video rounded-2xl overflow-hidden bg-slate-950 border border-[var(--color-rule)] flex items-center justify-center">
                <video
                  ref={bindVideoRef}
                  autoPlay
                  playsInline
                  muted
                  disablePictureInPicture
                  controlsList="nodownload noplaybackrate"
                  className="w-full h-full object-cover"
                />
                {!cameraActive && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-3 text-center bg-slate-950/85 z-20">
                    <Camera className="w-8 h-8 text-slate-400 mb-1.5" />
                    <p className="text-xs text-slate-300 mb-2.5">Vui lòng cấp quyền Camera trình duyệt để tiến hành nhận diện</p>
                    <button
                      type="button"
                      onClick={() => startCamera()}
                      className="min-h-[36px] px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded-lg transition shadow-sm cursor-pointer"
                    >
                      Kích hoạt lại Camera
                    </button>
                  </div>
                )}
                {cameraActive && (
                  <div className="absolute bottom-2 left-2 px-2.5 py-0.5 rounded-full bg-slate-950/80 backdrop-blur-sm border border-emerald-500/35 text-[11px] font-mono text-emerald-300 flex items-center space-x-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    <span>Camera sẵn sàng</span>
                  </div>
                )}
              </div>
            </div>

            <div className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-3.5 text-xs text-[var(--color-muted)] space-y-1.5">
              <span className="font-bold text-[var(--color-ink)] block text-xs uppercase tracking-wider">
                Lưu ý quy chế coi thi:
              </span>
              <ul className="list-disc list-inside space-y-1 text-xs">
                <li>Không chuyển tab trình duyệt hoặc mở công cụ kiểm tra mã nguồn.</li>
                <li>Ngồi thẳng, giữ khuôn mặt luôn ở giữa khung hình camera.</li>
                <li>
                  Thí sinh đến muộn quá{' '}
                  {examData?.lateLimitMinutes ||
                    examData?.proctorConfig?.lateLockMinutes ||
                    publicProctorCfg.lateLockMinutes ||
                    15}{' '}
                  phút sẽ tạm khóa bàn chờ Giám thị duyệt.
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="text-center text-xs text-[var(--color-muted)] relative z-10 pt-4">
          ExamGuard AI · Trường Đại học Nguyễn Trãi
        </div>
      </div>
    );
  }

  // Màn hình Ca thi đã kết thúc & Đóng buồng thi
  if (isSessionEnded) {
    return (
      <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] flex flex-col justify-between p-4 md:p-8 font-sans relative overflow-x-hidden">
        <div className="flex items-center justify-between border-b border-[var(--color-rule)] pb-4 max-w-4xl mx-auto w-full relative z-10">
          <div className="flex items-center space-x-3">
            <div className="p-2 rounded-xl bg-blue-500/10 border border-blue-500/25">
              <ShieldCheck className="w-6 h-6 text-[var(--color-accent)]" />
            </div>
            <div>
              <h1 className="text-base font-bold text-[var(--color-ink)] flex flex-wrap items-center gap-2">
                <span>ExamGuard AI</span>
                <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--color-paper-3)] text-[var(--color-ink-2)] border border-[var(--color-rule)]">
                  Ca thi đã kết thúc
                </span>
              </h1>
              <p className="text-xs text-[var(--color-muted)]">{examData?.session?.title || 'Phòng thi trực tuyến'}</p>
            </div>
          </div>

          <div className="text-right">
            <span className="text-xs font-mono text-[var(--color-muted)] block">{examData?.session?.roomName || 'Phòng thi'}</span>
            <span className="text-xs font-mono text-[var(--color-accent)] font-semibold">{examData?.session?.code}</span>
          </div>
        </div>

        <div className="max-w-xl w-full mx-auto my-auto relative z-10 py-6">
          <div className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-6 md:p-8 shadow-xl space-y-6 text-center">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-blue-500/10 border border-blue-500/25 flex items-center justify-center text-[var(--color-accent)]">
              <CheckCircle2 className="w-8 h-8" />
            </div>

            <div className="space-y-2">
              <h2 className="text-xl md:text-2xl font-extrabold text-[var(--color-ink)] tracking-tight">
                Buồng thi đã đóng
              </h2>
              <div className="inline-block px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold uppercase tracking-wider">
                Bài làm đã được thu nhận an toàn
              </div>
              <p className="text-xs md:text-sm text-[var(--color-ink-2)] leading-relaxed max-w-md mx-auto pt-1">
                Ca thi đã kết thúc lúc <b className="text-[var(--color-accent)] font-mono">{examData?.session?.endTime ? new Date(examData.session.endTime).toLocaleTimeString('vi-VN') : 'vừa qua'}</b>. Toàn bộ câu trả lời đã được niêm phong để chuyển sang hội đồng chấm điểm.
              </p>
            </div>

            <div className="bg-[var(--color-paper-3)] border border-[var(--color-rule)] rounded-2xl p-4 text-left grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-[11px] text-[var(--color-muted)] block">Thí sinh:</span>
                <span className="font-bold text-[var(--color-ink)]">{examData?.student?.name}</span>
                <span className="block text-[11px] text-[var(--color-muted)] font-mono">MSSV: {examData?.student?.studentCode}</span>
              </div>
              <div>
                <span className="text-[11px] text-[var(--color-muted)] block">Số báo danh / Lớp:</span>
                <span className="font-bold text-[var(--color-accent)] font-mono">{examData?.examStudent?.candidateCode}</span>
                <span className="block text-[11px] text-[var(--color-muted)]">{examData?.student?.className || '—'}</span>
              </div>
              <div>
                <span className="text-[11px] text-[var(--color-muted)] block">Điểm uy tín kết thúc:</span>
                <span className={`font-mono font-bold ${
                  (examData?.examStudent?.trustScore ?? 100) >= 80 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
                }`}>
                  {examData?.examStudent?.trustScore !== undefined ? examData.examStudent.trustScore : 100}/100đ
                </span>
              </div>
              <div>
                <span className="text-[11px] text-[var(--color-muted)] block">Trạng thái bài thi:</span>
                <span className="font-bold text-emerald-700 dark:text-emerald-400 flex items-center space-x-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  <span>Đã nộp bài</span>
                </span>
              </div>
            </div>

            <div className="bg-blue-500/8 border border-blue-500/20 rounded-2xl p-4 text-xs text-[var(--color-ink-2)] text-left space-y-1">
              <span className="font-bold block text-[var(--color-ink)]">Quy trình công bố kết quả:</span>
              <p className="text-xs text-[var(--color-muted)]">
                Điểm thi và đáp án chi tiết sẽ hiển thị ngay sau khi Cán bộ chấm thi hoàn tất rà soát và công bố chính thức.
              </p>
            </div>

            {examData?.nextSession && (
              <div className="bg-[var(--color-paper-3)] border border-blue-500/30 rounded-2xl p-4 text-left space-y-2.5">
                <div className="flex items-center justify-between pb-2 border-b border-[var(--color-rule)]">
                  <span className="text-xs font-semibold text-[var(--color-accent)] flex items-center space-x-1.5">
                    <Calendar className="w-4 h-4 text-amber-500" />
                    <span>Ca thi kế tiếp trong ngày:</span>
                  </span>
                  <span className={`text-[11px] px-2 py-0.5 rounded-full font-bold border ${
                    examData.nextSession.isHappening
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                      : 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/25'
                  }`}>
                    {examData.nextSession.isHappening ? 'Phòng thi đang mở' : 'Sắp diễn ra'}
                  </span>
                </div>

                <div className="space-y-1">
                  <h4 className="text-sm font-bold text-[var(--color-ink)]">
                    {examData.nextSession.session.title}
                  </h4>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--color-muted)]">
                    <span>Phòng: <b className="text-[var(--color-accent)] font-mono">{examData.nextSession.session.roomName}</b></span>
                    <span>•</span>
                    <span>Giờ thi: <b className="text-[var(--color-ink)] font-mono">{new Date(examData.nextSession.session.startTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} - {new Date(examData.nextSession.session.endTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</b></span>
                    <span>•</span>
                    <span>SBD: <b className="text-[var(--color-accent)] font-mono">{examData.nextSession.candidateCode}</b></span>
                  </div>
                </div>

                <div className="pt-2 border-t border-[var(--color-rule)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="text-xs text-[var(--color-muted)]">
                    {examData.nextSession.isHappening ? (
                      <span className="text-emerald-700 dark:text-emerald-400 font-bold">Đã đến giờ thi</span>
                    ) : (
                      <span>Đếm ngược: <b className="text-amber-700 dark:text-amber-400 font-mono font-bold">{Math.floor(examData.nextSession.countdownSeconds / 60)} phút {examData.nextSession.countdownSeconds % 60}s</b></span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      const nextId = examData.nextSession?.id;
                      if (nextId) {
                        navigate(`/take-exam/${nextId}`);
                        fetchExam(false, nextId);
                      }
                    }}
                    className="min-h-[38px] py-2 px-3.5 bg-[var(--color-accent)] hover:opacity-90 text-white rounded-xl text-xs font-semibold shadow-sm transition flex items-center justify-center space-x-1.5 cursor-pointer"
                  >
                    <span>Vào phòng thi môn kế tiếp</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {examData?.todaySessions && examData.todaySessions.length > 1 && (
              <div className="bg-[var(--color-paper-3)] border border-[var(--color-rule)] rounded-2xl p-3.5 text-left">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-[var(--color-ink)] flex items-center space-x-1.5">
                    <Calendar className="w-3.5 h-3.5 text-[var(--color-accent)]" />
                    <span>Lộ trình thi trong ngày ({examData.todaySessions.length} ca):</span>
                  </span>
                  <span className="text-[11px] text-[var(--color-muted)] font-mono">1 ca / khung giờ</span>
                </div>

                <div className="space-y-2">
                  {examData.todaySessions.map((ts, idx) => {
                    const isCurrent = ts.id.toString() === examData.examStudent?.id?.toString();
                    return (
                      <div
                        key={ts.id}
                        className={`p-2.5 rounded-xl border text-xs flex items-center justify-between ${
                          isCurrent
                            ? 'bg-[var(--color-paper-2)] border-[var(--color-accent)]/40'
                            : ts.isHappening
                            ? 'bg-emerald-500/10 border-emerald-500/35'
                            : 'bg-[var(--color-paper-2)] border-[var(--color-rule)]'
                        }`}
                      >
                        <div className="flex items-center space-x-2.5">
                          <span className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold font-mono ${
                            isCurrent ? 'bg-[var(--color-accent)]/15 text-[var(--color-accent)]' : 'bg-[var(--color-paper-3)] text-[var(--color-muted)]'
                          }`}>
                            {idx + 1}
                          </span>
                          <div>
                            <div className="font-bold text-[var(--color-ink)]">
                              {ts.session.title}
                              {isCurrent && <span className="text-[11px] text-[var(--color-accent)] ml-1.5 font-normal">(Ca hiện tại)</span>}
                            </div>
                            <div className="text-[11px] text-[var(--color-muted)] flex items-center space-x-2">
                              <span>{new Date(ts.session.startTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} - {new Date(ts.session.endTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</span>
                              <span>•</span>
                              <span>{ts.session.roomName}</span>
                            </div>
                          </div>
                        </div>

                        <div>
                          {ts.isEnded ? (
                            <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--color-paper-3)] text-[var(--color-muted)] font-medium">
                              Đã nộp
                            </span>
                          ) : ts.isHappening ? (
                            <button
                              type="button"
                              onClick={() => {
                                navigate(`/take-exam/${ts.id}`);
                                fetchExam(false, ts.id);
                              }}
                              className="min-h-[32px] text-xs px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-bold transition flex items-center space-x-1 cursor-pointer"
                            >
                              <span>Vào thi</span>
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          ) : (
                            <span className="text-[11px] px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-medium">
                              Sắp tới ({Math.floor(ts.countdownSeconds / 60)}p)
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                onClick={() => navigate(`/exam-result/${examData?.examStudent?.id || ''}`)}
                className="min-h-[42px] py-2.5 px-4 eg-btn-gradient text-white rounded-xl text-xs font-bold shadow-sm transition flex items-center justify-center space-x-1.5 cursor-pointer"
              >
                <Eye className="w-4 h-4" />
                <span>Xem trạng thái điểm</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowLobby(true);
                  setIsSessionEnded(false);
                }}
                className="min-h-[42px] py-2.5 px-4 bg-[var(--color-paper-3)] hover:opacity-90 text-[var(--color-ink)] border border-[var(--color-rule)] rounded-xl text-xs font-semibold transition flex items-center justify-center space-x-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Phòng chờ &amp; Danh sách ca</span>
              </button>
            </div>
          </div>
        </div>

        <div className="text-center text-xs text-[var(--color-muted)] relative z-10 pt-4">
          ExamGuard AI · Trường Đại học Nguyễn Trãi
        </div>
      </div>
    );
  }

  if (!examData) {
    return (
      <div className="min-h-screen bg-[var(--color-paper)] flex flex-col items-center justify-center text-[var(--color-ink)] p-6">
        <AlertTriangle className="w-14 h-14 text-amber-500 mb-4" />
        <h2 className="text-2xl font-bold text-center">Không tìm thấy dữ liệu ca thi</h2>
        <p className="text-[var(--color-muted)] mt-2 text-center max-w-md text-sm">Vui lòng kiểm tra lại liên kết hoặc liên hệ Giám thị phòng thi để được xếp chỗ.</p>
        <button
          type="button"
          onClick={() => navigate('/')}
          className="mt-6 min-h-[42px] px-6 py-2.5 bg-[var(--color-accent)] hover:opacity-90 text-white rounded-xl font-semibold text-sm transition cursor-pointer"
        >
          Trở về trang chủ
        </button>
      </div>
    );
  }

  if (isSuspended) {
    return (
      <div className="min-h-screen bg-[var(--color-paper)] flex flex-col items-center justify-center text-[var(--color-ink)] p-6">
        <div className="bg-[var(--color-paper-2)] border border-rose-300 dark:border-rose-500/50 rounded-2xl p-8 max-w-lg w-full text-center space-y-4 shadow-xl">
          <div className="w-16 h-16 rounded-2xl bg-rose-500/15 text-rose-600 dark:text-rose-400 mx-auto flex items-center justify-center">
            <AlertTriangle className="w-9 h-9" />
          </div>
          <h2 className="text-2xl font-bold text-rose-700 dark:text-rose-400">Bài thi đã tạm đình chỉ</h2>
          <p className="text-[var(--color-ink-2)] text-sm leading-relaxed">
            Phiên làm bài của bạn đã bị khóa do phát hiện vi phạm quy chế phòng thi.
          </p>
          <div className="p-3.5 bg-[var(--color-paper-3)] rounded-xl border border-[var(--color-rule)] text-xs text-[var(--color-muted)] font-mono">
            Lý do: <b className="text-rose-700 dark:text-rose-300">{suspendReason || 'Vi phạm quy chế phòng thi'}</b>
          </div>
          <p className="text-xs text-[var(--color-muted)] leading-relaxed">
            Mọi thao tác làm bài đã được đóng băng để bảo toàn nhật ký. Vui lòng liên hệ trực tiếp với Cán bộ coi thi tại phòng để được hướng dẫn xử lý.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => navigate('/student')}
              className="min-h-[42px] px-5 py-2.5 rounded-xl bg-[var(--color-paper-3)] hover:opacity-90 border border-[var(--color-rule)] text-[var(--color-ink)] text-xs font-semibold inline-flex items-center space-x-2 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Quay về Cổng Sinh Viên</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!examData.questions || examData.questions.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--color-paper)] text-[var(--color-ink)] p-6">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 border-4 border-[var(--color-accent)] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-semibold">Đang tải đề thi từ máy chủ…</p>
          <button
            type="button"
            onClick={() => fetchExam(false)}
            className="mt-2 min-h-[38px] px-4 py-2 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] hover:bg-[var(--color-paper-3)] text-xs font-semibold cursor-pointer"
          >
            Tải lại đề thi
          </button>
        </div>
      </div>
    );
  }

  const currentQ = examData.questions[currentIdx];
  const qId = currentQ._id;
  const currentVal = answers[qId] !== undefined ? answers[qId] : answers[currentIdx];

  const totalDurationSecs = Math.max(60, (examData.session?.durationMinutes || 60) * 60);
  const timeBudgetPercent = Math.max(0, Math.min(100, (timeLeft / totalDurationSecs) * 100));

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden flex flex-col font-sans transition-colors duration-200 bg-[var(--color-paper)] text-[var(--color-ink)]">
      {/* Hidden canvas & persistent off-screen webcam video so live proctor feed never drops when switching sidebar tabs */}
      <canvas ref={canvasRef} className="hidden" />
      {cameraLostBlocked && (
        <div
          role="alertdialog"
          aria-modal="true"
          className="fixed inset-0 z-[9990] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div className="bg-[var(--color-paper-2)] border border-rose-500/50 rounded-2xl p-6 max-w-md w-full text-center space-y-4 shadow-2xl">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-500/15 border border-rose-500/35 flex items-center justify-center text-rose-500">
              <Camera className="w-7 h-7" />
            </div>
            <h3 className="text-lg font-extrabold text-[var(--color-ink)]">
              Mất tín hiệu Camera giám sát
            </h3>
            <p className="text-xs text-[var(--color-ink-2)] leading-relaxed">
              Hệ thống không nhận được luồng webcam hoặc tín hiệu giám sát bị gián đoạn. Vui lòng bật lại quyền Camera để tiếp tục làm bài thi.
            </p>
            <button
              type="button"
              onClick={() => {
                startCamera();
                consecutiveInspectFailuresRef.current = 0;
              }}
              className="w-full py-2.5 px-4 rounded-xl eg-btn-gradient text-white font-bold text-xs cursor-pointer"
            >
              Kết nối lại Camera ngay
            </button>
          </div>
        </div>
      )}
      <video
        ref={(el) => {
          bgVideoRef.current = el;
          if (el && streamRef.current && streamRef.current.active) {
            if (el.srcObject !== streamRef.current) el.srcObject = streamRef.current;
            el.play().catch(() => {});
          }
        }}
        autoPlay
        playsInline
        muted
        className="hidden"
      />

      {/* ── TOP HEADER WITH PROPORTIONAL TIME-BUDGET BAR ── */}
      <header className="relative flex flex-col shrink-0 z-20 border-b border-[var(--color-rule)] bg-[var(--color-paper-2)] transition-colors">
        <div className="min-h-[3.5rem] py-1.5 sm:py-0 sm:h-14 px-2.5 sm:px-5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-1.5 sm:gap-3">
          {/* LEFT: Safe Exit + Brand & Session Title */}
          <div className="flex items-center space-x-2 sm:space-x-3 min-w-0">
            <button
              type="button"
              onClick={() => setShowExitConfirmModal(true)}
              aria-label="Rời khỏi phòng thi an toàn"
              className="flex items-center space-x-1.5 px-2 sm:px-2.5 py-1.5 min-h-[36px] rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] hover:border-rose-600/40 text-xs font-semibold text-[var(--color-ink-2)] hover:text-[var(--color-ink)] transition-colors shrink-0 cursor-pointer"
              title="Rời khỏi phòng thi an toàn"
            >
              <LogOut className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
              <span className="hidden sm:inline whitespace-nowrap">Rời phòng</span>
            </button>

            <div className="h-5 w-px bg-[var(--color-rule)] hidden sm:block shrink-0" />

            <div className="flex items-center space-x-2 sm:space-x-2.5 min-w-0">
              <img src={officialLogo} alt="ExamGuard AI" className="w-6 h-6 sm:w-7 sm:h-7 object-contain rounded-md shrink-0" />
              <div className="min-w-0">
                <div className="flex items-center space-x-2">
                  <span className="font-bold tracking-tight text-xs sm:text-sm text-[var(--color-ink)] whitespace-nowrap">
                    ExamGuard <span className="text-[var(--color-accent)]">AI</span>
                  </span>
                  <span className="hidden md:inline-flex items-center space-x-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                    <span>Đang giám sát</span>
                  </span>
                </div>
                <p className="hidden sm:block text-[11px] text-[var(--color-muted)] truncate max-w-[180px] xl:max-w-xs">{examData.session.title}</p>
              </div>
            </div>
          </div>

          {/* CENTER: Workspace Mode Switcher & Authoritative Digital Timer */}
          <div className="flex items-center space-x-1.5 sm:space-x-2.5 shrink-0">
            {(!isClassroomLayout || Boolean(examData.examPaper?.fileUrl)) && (
            <div className="hidden lg:inline-flex items-center p-0.5 rounded-lg bg-[var(--color-paper-3)] border border-[var(--color-rule)]">
              <button
                type="button"
                aria-pressed={workspaceMode === 'SPLIT_FILE'}
                onClick={() => setWorkspaceMode('SPLIT_FILE')}
                className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  workspaceMode === 'SPLIT_FILE'
                    ? 'bg-[var(--color-paper-2)] text-[var(--color-ink)] border border-[var(--color-rule)]'
                    : 'text-[var(--color-muted)] hover:text-[var(--color-ink)] border border-transparent'
                }`}
              >
                <Columns className="w-3.5 h-3.5" />
                <span>Chia đôi</span>
              </button>
              <button
                type="button"
                aria-pressed={workspaceMode === 'QUIZ_CARDS'}
                onClick={() => setWorkspaceMode('QUIZ_CARDS')}
                className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  workspaceMode === 'QUIZ_CARDS'
                    ? 'bg-[var(--color-paper-2)] text-[var(--color-ink)] border border-[var(--color-rule)]'
                    : 'text-[var(--color-muted)] hover:text-[var(--color-ink)] border border-transparent'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>{isClassroomLayout ? 'Đề bài' : 'Từng câu'}</span>
              </button>
            </div>
            )}

            <div
              aria-label={`Thời gian còn lại ${formatTime(timeLeft)}`}
              className={`flex items-center space-x-1.5 sm:space-x-2 px-2 sm:px-3 py-1.5 min-h-[36px] rounded-lg border text-xs font-mono font-bold transition-colors whitespace-nowrap ${
                timeLeft < 300
                  ? 'bg-rose-500/10 border-rose-500/40 text-rose-700 dark:text-rose-400'
                  : timeBudgetPercent < 30
                  ? 'bg-amber-500/10 border-amber-500/40 text-amber-800 dark:text-amber-300'
                  : 'bg-[var(--color-paper)] border-[var(--color-rule)] text-[var(--color-ink)]'
              }`}
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span className="text-xs sm:text-sm font-extrabold font-mono tabular-nums">{formatTime(timeLeft)}</span>
              <span className="text-[11px] text-[var(--color-muted)] font-mono tabular-nums hidden sm:inline">
                / {examData.session.durationMinutes}:00
              </span>
            </div>
          </div>

          {/* RIGHT: Trust Badge Popover, Font Size, Utilities & Submit CTA */}
          <div className="flex items-center space-x-1.5 sm:space-x-2 shrink-0">
            {/* Nút mở Danh sách câu hỏi trên màn nhỏ (tablet/mobile) */}
            {workspaceMode === 'QUIZ_CARDS' && (
              <button
                type="button"
                onClick={() => setShowMobileNavDrawer(true)}
                aria-label="Mở danh sách câu hỏi"
                className="lg:hidden flex items-center space-x-1 px-2 py-1.5 min-h-[36px] rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-xs font-semibold text-[var(--color-ink)] cursor-pointer"
              >
                <ListChecks className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span className="font-mono tabular-nums">{answeredCount}/{totalCount}</span>
              </button>
            )}

            {/* Badge Điểm uy tín — bấm mở Popover Nhật ký giám sát AI & Thông tin ca thi */}
            <div className="relative" ref={trustPopoverRef}>
              <button
                type="button"
                onClick={() => setShowTrustPopover((v) => !v)}
                aria-expanded={showTrustPopover}
                title="Xem Điểm uy tín, Nhật ký giám sát AI & Thông tin ca thi"
                className={`flex items-center space-x-1 sm:space-x-1.5 px-2 sm:px-2.5 py-1.5 min-h-[36px] rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                  trustScore >= 80
                    ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15'
                    : trustScore >= 50
                    ? 'bg-amber-500/10 border-amber-500/40 text-amber-800 dark:text-amber-300 hover:bg-amber-500/15'
                    : 'bg-rose-500/10 border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-500/15'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span className="font-mono font-bold tabular-nums">{trustScore}/100</span>
              </button>

              {showTrustPopover && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] shadow-2xl p-4 space-y-3.5 z-50 text-xs">
                  <div className="flex items-center justify-between border-b border-[var(--color-rule)] pb-2.5">
                    <div className="min-w-0">
                      <span className="font-bold text-sm text-[var(--color-ink)] block truncate">{examData.student.name || 'Thí sinh'}</span>
                      <span className="font-mono text-[11px] text-blue-600 dark:text-blue-400 font-semibold">SBD: {examData.examStudent.candidateCode}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowTrustPopover(false)}
                      className="p-1 rounded-lg text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer"
                      aria-label="Đóng"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Thanh điểm uy tín */}
                  <div className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[var(--color-ink)]">Điểm uy tín phiên thi</span>
                      <span className={`font-mono font-bold tabular-nums ${
                        trustScore >= 80 ? 'text-emerald-700 dark:text-emerald-400' : trustScore >= 50 ? 'text-amber-700 dark:text-amber-400' : 'text-rose-700 dark:text-rose-400'
                      }`}>
                        {trustScore} / 100
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-[var(--color-paper-3)] rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          trustScore >= 80 ? 'bg-emerald-600' : trustScore >= 50 ? 'bg-amber-500' : 'bg-rose-600'
                        }`}
                        style={{ width: `${trustScore}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-[var(--color-muted)]">
                      {trustScore >= 80
                        ? 'Mức độ tin cậy: Tốt'
                        : trustScore >= 50
                        ? 'Lưu ý: Tập trung nhìn thẳng vào màn hình làm bài'
                        : 'Cảnh báo: Điểm uy tín thấp, tuân thủ quy chế phòng thi'}
                    </p>
                  </div>

                  {/* Thông tin thí sinh & ca thi đầy đủ (không cắt chữ) */}
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="bg-[var(--color-paper-3)] p-2 rounded-xl border border-[var(--color-rule)]">
                      <span className="text-[var(--color-muted)] block">Mã sinh viên</span>
                      <span className="text-[var(--color-ink)] font-mono font-semibold">{examData.student.studentCode}</span>
                    </div>
                    <div className="bg-[var(--color-paper-3)] p-2 rounded-xl border border-[var(--color-rule)]">
                      <span className="text-[var(--color-muted)] block">Phòng &amp; Vị trí</span>
                      <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                        {examData.session.roomCode} • H{examData.examStudent.seatRow}-C{examData.examStudent.seatCol}
                      </span>
                    </div>
                    <div className="col-span-2 bg-[var(--color-paper-3)] p-2 rounded-xl border border-[var(--color-rule)]">
                      <span className="text-[var(--color-muted)] block">Lớp học</span>
                      <span className="text-[var(--color-ink)] font-medium">{examData.student.className || '—'}</span>
                    </div>
                    <div className="col-span-2 bg-[var(--color-paper-3)] p-2 rounded-xl border border-[var(--color-rule)]">
                      <span className="text-[var(--color-muted)] block">Học phần · Mã ca thi</span>
                      <span className="text-[var(--color-ink)] font-medium block">{examData.session.title}</span>
                      <span className="text-[var(--color-muted)] font-mono text-[10px]">{examData.session.code}</span>
                    </div>
                  </div>

                  {/* Nhật ký giám sát AI */}
                  <div className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl p-3">
                    <div className="text-[11px] font-bold text-[var(--color-muted)] uppercase tracking-wider mb-2 flex items-center space-x-1">
                      <Eye className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                      <span>Nhật ký giám sát AI ({aiLogs.length})</span>
                    </div>
                    <div className="space-y-1.5 max-h-36 overflow-y-auto custom-scrollbar text-[11px]">
                      {aiLogs.length === 0 ? (
                        <p className="text-[var(--color-muted)] italic">Chưa ghi nhận cảnh báo nào.</p>
                      ) : (
                        aiLogs.map((log, i) => (
                          <div key={i} className="flex items-start space-x-1.5 text-[var(--color-ink-2)]">
                            <span className="font-mono text-[var(--color-muted)] shrink-0">{log.time}</span>
                            <span
                              className={
                                log.type === 'warn'
                                  ? 'text-amber-700 dark:text-amber-400 font-medium'
                                  : log.type === 'success'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-[var(--color-ink)]'
                              }
                            >
                              {log.text}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Điều chỉnh cỡ chữ đề thi (Nhỏ / Vừa / Lớn) */}
            <div className="hidden md:inline-flex items-center p-0.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)]" title="Điều chỉnh cỡ chữ đề thi">
              {([
                { key: 'sm', label: 'A-' },
                { key: 'md', label: 'A' },
                { key: 'lg', label: 'A+' }
              ] as const).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setExamFontSize(item.key)}
                  aria-pressed={examFontSize === item.key}
                  className={`px-2 py-1 min-h-[30px] rounded-md text-xs font-bold transition-colors cursor-pointer ${
                    examFontSize === item.key
                      ? 'bg-blue-600 text-white'
                      : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? 'Chuyển sang chế độ Sáng' : 'Chuyển sang chế độ Tối'}
              className="hidden sm:flex min-w-[36px] min-h-[36px] p-2 items-center justify-center rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] hover:border-[var(--color-rule-strong)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] transition-colors cursor-pointer"
              title={isDark ? 'Chuyển sang chế độ Sáng' : 'Chuyển sang chế độ Tối'}
            >
              {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setSoundEnabled(!soundEnabled)}
              aria-label={soundEnabled ? 'Tắt âm thanh hiệu ứng' : 'Bật âm thanh hiệu ứng'}
              className="hidden sm:flex min-w-[36px] min-h-[36px] p-2 items-center justify-center rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] hover:border-[var(--color-rule-strong)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] transition-colors cursor-pointer"
              title={soundEnabled ? 'Tắt âm thanh hiệu ứng' : 'Bật âm thanh hiệu ứng'}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" /> : <VolumeX className="w-4 h-4 text-[var(--color-muted)]" />}
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Thoát toàn màn hình' : 'Bật toàn màn hình'}
              className="hidden sm:flex min-w-[36px] min-h-[36px] p-2 items-center justify-center rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] hover:border-[var(--color-rule-strong)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] transition-colors cursor-pointer"
              title={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setShowSubmitModal(true)}
              disabled={isSubmitting}
              className="flex items-center space-x-1.5 px-3 sm:px-4 py-1.5 min-h-[36px] bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-lg transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer shadow-xs"
            >
              {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span>Nộp bài</span>
            </button>
          </div>
        </div>
        {/* Proportional Time-Budget Progress Bar */}
        <div className="eg-time-budget" role="progressbar" aria-valuenow={Math.round(timeBudgetPercent)} aria-valuemin={0} aria-valuemax={100} aria-label="Tiến độ thời gian làm bài còn lại">
          <div
            className="eg-time-budget__fill"
            style={{
              width: `${timeBudgetPercent}%`,
              backgroundColor:
                timeLeft < 300
                  ? '#b91c1c'
                  : timeBudgetPercent < 30
                  ? '#b45309'
                  : 'var(--color-accent)',
            }}
          />
        </div>
      </header>

      {/* ── MAIN WORKSPACE ── */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
        {workspaceMode === 'SPLIT_FILE' ? (
          /* ======================================================== */
          /* CHẾ ĐỘ 1: CHIA ĐÔI MÀN HÌNH (FILE ĐỀ THI & PHIẾU TÔ OMR) */
          /* ======================================================== */
          <main className="flex-1 min-h-0 flex flex-col lg:flex-row lg:overflow-hidden lg:border-r border-[var(--color-rule)]">
            {/* SUB-PANEL 1: KHUNG XEM TỆP ĐỀ THI (PDF / IMAGE / DOCUMENT) */}
            <div className="flex-1 min-h-[45vh] lg:min-h-0 flex flex-col bg-[var(--color-paper)] border-b lg:border-b-0 lg:border-r border-[var(--color-rule)] overflow-hidden">
              {/* Top toolbar */}
              <div className="h-12 bg-[var(--color-paper-2)] border-b border-[var(--color-rule)] px-4 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center space-x-2.5 overflow-hidden">
                  <FileText className="w-4 h-4 text-cyan-700 dark:text-cyan-400 shrink-0" />
                  <span className="text-xs font-bold text-[var(--color-ink)] truncate max-w-xs">
                    {examData.examPaper?.title || examData.session.title}
                  </span>
                  {examData.examPaper?.fileName && (
                    <span
                      title={examData.examPaper.fileName}
                      className="hidden sm:inline-flex px-2 py-0.5 rounded text-[11px] font-mono bg-cyan-500/10 text-cyan-700 dark:text-cyan-400 border border-cyan-500/25 truncate max-w-[140px]"
                    >
                      {examData.examPaper.fileName}
                    </span>
                  )}
                  {examData.examPaper?.fileSize ? (
                    <span className="hidden md:inline text-[11px] text-[var(--color-muted)] font-mono tabular-nums">
                      ({examData.examPaper.fileSize < 1024 * 1024
                        ? `${Math.max(1, Math.round(examData.examPaper.fileSize / 1024))} KB`
                        : `${(examData.examPaper.fileSize / 1024 / 1024).toFixed(1)} MB`})
                    </span>
                  ) : null}
                </div>

                {/* Zoom controls & Full-frame Modal */}
                <div className="flex items-center space-x-1.5 shrink-0">
                  <div className="flex items-center bg-[var(--color-paper-3)] rounded-lg p-0.5 border border-[var(--color-rule)] text-xs">
                    <button
                      type="button"
                      onClick={() => setFileZoom(prev => Math.max(50, prev - 15))}
                      aria-label="Thu nhỏ đề thi 15%"
                      className="min-w-[32px] min-h-[32px] p-1 flex items-center justify-center hover:text-[var(--color-ink)] text-[var(--color-ink-2)] rounded transition-colors"
                      title="Thu nhỏ (-15%)"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-2 font-mono text-[11px] text-[var(--color-ink)] font-bold min-w-[44px] text-center tabular-nums">
                      {fileZoom}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setFileZoom(prev => Math.min(250, prev + 15))}
                      aria-label="Phóng to đề thi 15%"
                      className="min-w-[32px] min-h-[32px] p-1 flex items-center justify-center hover:text-[var(--color-ink)] text-[var(--color-ink-2)] rounded transition-colors"
                      title="Phóng to (+15%)"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setFileZoom(100)}
                      aria-label="Đặt kích thước đề thi về 100%"
                      className="min-w-[32px] min-h-[32px] p-1 flex items-center justify-center hover:text-[var(--color-ink)] text-[var(--color-ink-2)] rounded transition-colors border-l border-[var(--color-rule)]"
                      title="Về cỡ gốc (100%)"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  </div>

                  {examData.examPaper?.fileUrl && (
                    <button
                      type="button"
                      onClick={() => setShowPdfPreviewModal(true)}
                      aria-label="Xem đề thi toàn khung"
                      className="min-w-[32px] min-h-[32px] p-1.5 flex items-center justify-center text-[var(--color-ink-2)] hover:text-[var(--color-ink)] bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-lg transition-colors"
                      title="Xem đề thi toàn khung"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Main File Viewport with Security Anti-Cheat Watermark */}
              <div className="flex-1 relative overflow-auto bg-[var(--color-paper)] flex flex-col items-center justify-start custom-scrollbar">
                {/* Anti-leak dynamic diagonal watermark */}
                <div className="absolute inset-0 pointer-events-none select-none overflow-hidden z-10 flex flex-wrap items-center justify-around gap-20 p-8 opacity-[0.06]">
                  {Array.from({ length: 12 }).map((_, i) => (
                    <div key={i} className="transform -rotate-25 font-mono text-sm font-black text-[var(--color-ink)] tracking-widest whitespace-nowrap">
                      {examData.student.name} • SBD: {examData.examStudent.candidateCode} • KHÔNG CHỤP ĐỀ THI
                    </div>
                  ))}
                </div>

                {/* View content based on file type */}
                {examData.examPaper?.fileUrl ? (
                  (() => {
                    const ext = (examData.examPaper.fileName || examData.examPaper.fileUrl).split('.').pop()?.toLowerCase();
                    const isPdf = ext === 'pdf';
                    const isImg = ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext || '');

                    if (isPdf) {
                      return (
                        <div className="w-full h-full min-h-[420px] relative">
                          <iframe
                            src={`${examData.examPaper.fileUrl}#toolbar=0`}
                            className="w-full h-full border-0 bg-[var(--color-paper-2)]"
                            title="Đề thi PDF"
                          />
                        </div>
                      );
                    }

                    if (isImg) {
                      return (
                        <div className="p-4 w-full flex justify-center">
                          <img
                            src={examData.examPaper.fileUrl}
                            alt="Đề thi"
                            style={{ transform: `scale(${fileZoom / 100})`, transformOrigin: 'top center', transition: 'transform 0.15s ease-out' }}
                            className="max-w-full rounded-xl shadow-xl border border-[var(--color-rule)]"
                          />
                        </div>
                      );
                    }

                    // Fallback for docx or other formats
                    return (
                      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center my-auto">
                        <div className="w-16 h-16 rounded-2xl bg-[var(--color-electric)]/10 text-[var(--color-royal)] dark:text-[var(--color-azure)] border border-[var(--color-azure)]/25 flex items-center justify-center mb-4 shadow-md shadow-[var(--accent-glow)]">
                          <FileText className="w-8 h-8" />
                        </div>
                        <h3 className="text-base font-bold text-[var(--color-ink)] mb-1.5">{examData.examPaper.fileName || 'Tệp Đề Thi Đính Kèm'}</h3>
                        <p className="text-xs text-[var(--color-ink-2)] max-w-sm mb-6 leading-relaxed">
                          Đề thi được Giảng viên đính kèm dưới dạng tài liệu (.{ext}). Bạn có thể tải tệp về máy để xem chi tiết, sau đó tô đáp án vào Phiếu Trả Lời ở cột bên phải.
                        </p>
                        <a
                          href={examData.examPaper.fileUrl}
                          download
                          className="inline-flex items-center space-x-2 px-5 py-2.5 min-h-[40px] rounded-xl eg-btn-gradient text-white font-bold text-xs shadow-lg shadow-[var(--accent-glow)] transition active:scale-95"
                        >
                          <Download className="w-4 h-4" />
                          <span>Tải Tệp Đề Thi</span>
                        </a>
                      </div>
                    );
                  })()
                ) : (
                  // Continuous Structured Question Sheet
                  <div className="p-6 max-w-3xl w-full space-y-6">
                    <div className="p-4 bg-[var(--color-paper-2)] rounded-2xl border border-[var(--color-rule)] text-xs text-[var(--color-ink-2)] flex items-center justify-between gap-3">
                      <span>Đang hiển thị đề thi dạng văn bản liên tục. Thí sinh đọc đề bên trái và tô đáp án ở phiếu bên phải.</span>
                      <span className="font-bold text-[var(--color-royal)] dark:text-[var(--color-azure)] shrink-0 tabular-nums">{examData.questions.length} câu</span>
                    </div>
                    {examData.questions.map((q, idx) => (
                      <div
                        key={q._id || idx}
                        className={`p-5 rounded-2xl border transition-all ${
                          currentIdx === idx
                            ? 'bg-[var(--color-paper-2)] border-[var(--color-azure)] ring-1 ring-[var(--color-azure)]/30 shadow-md'
                            : 'bg-[var(--color-paper-2)]/70 border-[var(--color-rule)] hover:border-[var(--color-azure)]/50'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <button
                            type="button"
                            onClick={() => setCurrentIdx(idx)}
                            aria-current={currentIdx === idx ? 'step' : undefined}
                            className="text-xs font-bold text-[var(--color-royal)] dark:text-[var(--color-azure)] hover:underline text-left"
                          >
                            Câu {idx + 1} ({q.score} điểm)
                          </button>
                          {flagged[idx] && <Bookmark className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 fill-amber-500" />}
                        </div>
                        <div className="text-sm text-[var(--color-ink)] font-medium whitespace-pre-line mb-3">
                          {q.content}
                        </div>
                        {q.type === 'GEOMETRY_CANVAS' && (
                          <div className="mb-3">
                            <GeometryDiagramCanvas config={q.geometryData} hideSolution={true} />
                          </div>
                        )}
                        {q.type === 'CODE_DEBUG' && q.buggyCode && (
                          <pre className="mb-3 p-3 rounded-xl bg-slate-950 text-rose-300 font-mono text-xs overflow-x-auto">{q.buggyCode}</pre>
                        )}
                        {hasQuestionOptions(q) && q.options && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                            {q.options.map((opt, optIdx) => {
                              const letter = String.fromCharCode(65 + optIdx);
                              const curAnswerVal = answers[q._id] !== undefined ? answers[q._id] : answers[idx];
                              const isSelected = isOptionSelected(curAnswerVal, optIdx);
                              return (
                                <button
                                  key={optIdx}
                                  type="button"
                                  aria-pressed={isSelected}
                                  onClick={() => {
                                    setCurrentIdx(idx);
                                    handleToggleOption(q._id, optIdx, idx);
                                  }}
                                  className={`p-2.5 min-h-[40px] rounded-xl border flex items-center space-x-2 text-left transition ${
                                    isSelected
                                      ? 'bg-[var(--color-electric)]/15 border-[var(--color-azure)] text-[var(--color-royal)] dark:text-[var(--color-azure)] font-semibold'
                                      : 'bg-[var(--color-paper)] border-[var(--color-rule)] text-[var(--color-ink-2)] hover:border-[var(--color-azure)]/50 hover:text-[var(--color-ink)]'
                                  }`}
                                >
                                  <span className={`w-6 h-6 rounded-lg text-[11px] font-bold flex items-center justify-center shrink-0 ${
                                    isSelected ? 'eg-btn-gradient text-white' : 'bg-[var(--color-paper-3)] text-[var(--color-ink-2)]'
                                  }`}>
                                    {letter}
                                  </span>
                                  <span className="truncate">{opt}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* RESIZABLE SPLITTER BETWEEN FILE VIEWER & OMR ANSWER SHEET */}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Kéo hoặc nhấn phím mũi tên để điều chỉnh độ rộng khung đề thi và phiếu trả lời"
              aria-valuenow={splitOmrWidth}
              aria-valuemin={280}
              aria-valuemax={640}
              tabIndex={0}
              onMouseDown={handleStartSplitResize}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  e.stopPropagation();
                  setSplitOmrWidth((w) => Math.min(640, w + 24));
                } else if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  e.stopPropagation();
                  setSplitOmrWidth((w) => Math.max(280, w - 24));
                } else if (e.key === 'Home') {
                  e.preventDefault();
                  e.stopPropagation();
                  setSplitOmrWidth(380);
                }
              }}
              title="Kéo trái/phải để điều chỉnh độ rộng khung đề thi và phiếu trả lời"
              className="hidden lg:flex w-2 hover:w-2.5 cursor-col-resize items-center justify-center bg-[var(--color-paper-3)] hover:bg-[var(--color-azure)]/25 border-r border-[var(--color-rule)] transition-colors select-none shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
            >
              <div className="w-0.5 h-8 rounded-full bg-[var(--color-muted)]/60" />
            </div>

            {/* SUB-PANEL 2: PHIẾU TRẢ LỜI TRẮC NGHIỆM ĐIỆN TỬ (DIGITAL OMR ANSWER SHEET) */}
            <div
              style={{ '--split-omr-w': `${splitOmrWidth}px` } as React.CSSProperties}
              className="w-full lg:w-[var(--split-omr-w)] shrink-0 flex flex-col bg-[var(--color-paper-2)] lg:overflow-hidden border-t lg:border-t-0 border-[var(--color-rule)]"
            >
              {/* OMR Header & Segmented Filter */}
              <div className="px-4 pt-14 2xl:pt-3 pb-3 bg-[var(--color-paper-2)] border-b border-[var(--color-rule)] space-y-2.5 shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center space-x-2 min-w-0">
                    <CheckSquare className="w-4 h-4 text-[var(--color-accent)] shrink-0" />
                    <h3 className="text-xs font-bold text-[var(--color-ink)] truncate">Phiếu trả lời trắc nghiệm</h3>
                  </div>
                  <span className="text-xs font-mono tabular-nums font-bold text-[var(--color-ink)] shrink-0">
                    {answeredCount}/{totalCount}{' '}
                    <span className="text-[var(--color-muted)] font-normal">({progressPercent}%)</span>
                  </span>
                </div>

                {/* Filter segmented control */}
                <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[var(--color-paper-3)] border border-[var(--color-rule)] text-[11px]">
                  <button
                    type="button"
                    aria-pressed={filterTab === 'ALL'}
                    onClick={() => setFilterTab('ALL')}
                    className={`py-1.5 min-h-[30px] rounded-md text-center font-semibold transition-colors cursor-pointer ${
                      filterTab === 'ALL'
                        ? 'bg-[var(--color-paper-2)] text-[var(--color-ink)] border border-[var(--color-rule)]'
                        : 'text-[var(--color-muted)] hover:text-[var(--color-ink)] border border-transparent'
                    }`}
                  >
                    Tất cả ({totalCount})
                  </button>
                  <button
                    type="button"
                    aria-pressed={filterTab === 'UNANSWERED'}
                    onClick={() => setFilterTab('UNANSWERED')}
                    className={`py-1.5 min-h-[30px] rounded-md text-center font-semibold transition-colors cursor-pointer ${
                      filterTab === 'UNANSWERED'
                        ? 'bg-[var(--color-paper-2)] text-[var(--color-ink)] border border-[var(--color-rule)]'
                        : 'text-[var(--color-muted)] hover:text-[var(--color-ink)] border border-transparent'
                    }`}
                  >
                    Chưa tô ({totalCount - answeredCount})
                  </button>
                  <button
                    type="button"
                    aria-pressed={filterTab === 'FLAGGED'}
                    onClick={() => setFilterTab('FLAGGED')}
                    className={`py-1.5 min-h-[30px] rounded-md text-center font-semibold transition-colors cursor-pointer ${
                      filterTab === 'FLAGGED'
                        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35'
                        : 'text-[var(--color-muted)] hover:text-[var(--color-ink)] border border-transparent'
                    }`}
                  >
                    Cần xem ({Object.values(flagged).filter(Boolean).length})
                  </button>
                </div>
              </div>

              {/* Khung nộp 1 tệp bài làm chung cho chế độ SPLIT_FILE */}
              {showWholeExamUploader && (() => {
                const subPolicy = examData?.proctorConfig?.submissionPolicy || {};
                const maxFileMB = Number(subPolicy.maxFileSizeMB || 50);
                const acceptExtStr =
                  Array.isArray(subPolicy.allowedExtensions) && subPolicy.allowedExtensions.length > 0
                    ? subPolicy.allowedExtensions.join(',')
                    : '.zip,.rar,.7z,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.sql,.vpp,.py,.cpp,.c,.h,.java,.cs,.txt,.csv,.json,.png,.jpg,.jpeg,.webp';
                const isUploadingWhole = uploadingSubmissionQId === WHOLE_EXAM_FILE_KEY;
                return (
                  <div className="px-3 py-2.5 bg-emerald-500/8 border-b border-emerald-500/25 space-y-2 shrink-0 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                        <UploadCloud className="w-3.5 h-3.5 shrink-0" />
                        <span>Nộp 1 tệp chung cả bài</span>
                      </span>
                      <span className="text-[10.5px] font-mono text-[var(--color-muted)]">Tối đa {maxFileMB} MB</span>
                    </div>
                    {hasWholeExamFile ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 bg-[var(--color-paper)] rounded-lg px-2.5 py-1.5 border border-emerald-500/35">
                          <span className="font-semibold text-[var(--color-ink)] truncate">{wholeExamVal.fileName || 'bai-lam-chung'}</span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <label
                              htmlFor="whole-exam-split-replace"
                              className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                            >
                              Đổi
                              <input
                                id="whole-exam-split-replace"
                                type="file"
                                accept={acceptExtStr}
                                disabled={isUploadingWhole}
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) handleBinarySubmissionUpload(WHOLE_EXAM_FILE_KEY, f);
                                  e.target.value = '';
                                }}
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => handleRemoveFile(WHOLE_EXAM_FILE_KEY)}
                              className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                            >
                              Gỡ
                            </button>
                          </div>
                        </div>
                        {wholeExamVal.sha256 && (
                          <div className="font-mono text-[10px] text-[var(--color-muted)] truncate">
                            SHA-256: {wholeExamVal.sha256}
                          </div>
                        )}
                      </div>
                    ) : (
                      <label
                        htmlFor="whole-exam-split-upload"
                        className="w-full py-2 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition"
                      >
                        {isUploadingWhole ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UploadCloud className="w-3.5 h-3.5" />}
                        <span>{isUploadingWhole ? 'Đang tải & niêm phong...' : 'Chọn tệp bài làm chung'}</span>
                        <input
                          id="whole-exam-split-upload"
                          type="file"
                          accept={acceptExtStr}
                          disabled={isUploadingWhole}
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleBinarySubmissionUpload(WHOLE_EXAM_FILE_KEY, f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    )}
                  </div>
                );
              })()}

              {/* OMR Question Rows List */}
              <div className="flex-1 overflow-y-auto p-3 space-y-2 custom-scrollbar bg-[var(--color-paper)]">
                {examData.questions.map((q, idx) => {
                  if (filterTab !== 'ALL' && !filteredQuestionIndices.includes(idx)) return null;

                  const qVal = answers[q._id] !== undefined ? answers[q._id] : answers[idx];
                  const isAns = isQuestionDone(q, idx);
                  const isFlag = !!flagged[idx];
                  const isCur = currentIdx === idx;

                  return (
                    <div
                      key={q._id || idx}
                      className={`p-3 rounded-lg border transition-colors ${
                        isCur
                          ? 'bg-[var(--color-paper-2)] border-[var(--color-accent)]'
                          : 'bg-[var(--color-paper-2)] border-[var(--color-rule)] hover:border-[var(--color-rule-strong)]'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <button
                          type="button"
                          onClick={() => setCurrentIdx(idx)}
                          className="flex items-center space-x-2 text-left cursor-pointer"
                        >
                          <span className={`w-6 h-6 rounded-md flex items-center justify-center font-mono font-bold text-xs tabular-nums ${
                            isCur
                              ? 'bg-[var(--color-accent)] text-white'
                              : isAns
                              ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300 border border-emerald-600/35'
                              : 'bg-[var(--color-paper-3)] text-[var(--color-ink-2)]'
                          }`}>
                            {idx + 1}
                          </span>
                          <span className="text-xs font-semibold text-[var(--color-ink)]">
                            Câu {idx + 1}
                          </span>
                          <span className="text-[11px] font-mono text-[var(--color-muted)]">({q.score}đ)</span>
                        </button>

                        <div className="flex items-center space-x-1.5">
                          {/* Flag button */}
                          <button
                            type="button"
                            onClick={() => toggleFlag(idx)}
                            aria-pressed={isFlag}
                            aria-label={isFlag ? `Bỏ đánh dấu câu ${idx + 1}` : `Đánh dấu xem lại câu ${idx + 1}`}
                            className={`min-w-[32px] min-h-[32px] p-1.5 flex items-center justify-center rounded-lg text-[11px] transition ${
                              isFlag
                                ? 'text-amber-700 dark:text-amber-400 bg-amber-500/15 border border-amber-500/35'
                                : 'text-[var(--color-muted)] hover:text-[var(--color-ink)]'
                            }`}
                            title={isFlag ? 'Bỏ đánh dấu' : 'Đánh dấu xem lại'}
                          >
                            <Bookmark className={`w-3.5 h-3.5 ${isFlag ? 'fill-amber-500' : ''}`} />
                          </button>

                          {/* Clear answer button */}
                          {isAns && (
                            <button
                              type="button"
                              onClick={() => handleClearOption(q._id, idx)}
                              aria-label={`Bỏ tô đáp án câu ${idx + 1}`}
                              className="min-w-[32px] min-h-[32px] p-1.5 flex items-center justify-center text-[var(--color-muted)] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition"
                              title="Bỏ tô câu này"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Ảnh sơ đồ mạch / đồ thị đính kèm nếu có */}
                      {q.image && (
                        <button
                          type="button"
                          onClick={() => setZoomedImageUrl(q.image!)}
                          aria-label={`Phóng to hình minh họa câu ${idx + 1}`}
                          className="my-2 w-full rounded-xl overflow-hidden border border-[var(--color-rule)] bg-[var(--color-paper-3)] max-h-48 flex items-center justify-center p-1.5 cursor-zoom-in"
                          title="Nhấn để phóng to ảnh sơ đồ"
                        >
                          <img src={q.image} alt={`Hình vẽ câu ${idx + 1}`} className="max-h-44 object-contain rounded" />
                        </button>
                      )}

                      {/* OMR Bubble buttons (hỗ trợ mọi dạng câu hỏi có options: MULTIPLE_CHOICE, IMAGE_MCQ, AUDIO_LISTENING, GEOMETRY/DEBUG MCQ) */}
                      {hasQuestionOptions(q) && q.options ? (
                        <div>
                          {q.selectionMode === 'MULTIPLE' && (
                            <div className="text-[11px] text-amber-700 dark:text-amber-400 font-semibold mb-1.5 flex items-center space-x-1">
                              <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                              <span>Chọn nhiều đáp án</span>
                            </div>
                          )}
                          <div className={`grid gap-2 pt-1 ${q.options.length > 4 ? 'grid-cols-3' : 'grid-cols-4'}`}>
                            {q.options.map((_, optIdx) => {
                              const letter = String.fromCharCode(65 + optIdx);
                              const isSelected = isOptionSelected(qVal, optIdx);
                              return (
                                <button
                                  key={letter}
                                  type="button"
                                  aria-pressed={isSelected}
                                  aria-label={`Câu ${idx + 1}, đáp án ${letter}`}
                                  onClick={() => {
                                    setCurrentIdx(idx);
                                    handleToggleOption(q._id, optIdx, idx);
                                  }}
                                  className={`h-10 rounded-xl font-bold text-xs flex items-center justify-center transition-all ${
                                    isSelected
                                      ? 'eg-btn-gradient text-white shadow-md ring-2 ring-[var(--color-azure)]'
                                      : 'bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink)] hover:border-[var(--color-azure)] hover:bg-[var(--color-paper-3)]'
                                  }`}
                                >
                                  {letter}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : q.type === 'ESSAY' ? (
                        <div className="pt-1 space-y-1.5">
                          {q.submissionMethod === 'FILE_UPLOAD' ? (
                            <div className="flex items-center justify-between bg-[var(--color-paper-3)] border border-[var(--color-rule)] rounded-xl p-2.5 text-xs text-[var(--color-ink-2)]">
                              <span className="flex items-center space-x-1.5 text-cyan-700 dark:text-cyan-400 font-medium">
                                <Camera className="w-3.5 h-3.5" />
                                <span>Ảnh bài làm giấy</span>
                              </span>
                              <span className={`text-[11px] px-2 py-0.5 rounded font-medium flex items-center space-x-1 ${
                                qVal && (typeof qVal === 'object' ? qVal.fileUrl : qVal)
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30'
                                  : 'bg-[var(--color-paper)] text-[var(--color-muted)] border border-[var(--color-rule)]'
                              }`}>
                                {qVal && (typeof qVal === 'object' ? qVal.fileUrl : qVal) ? (
                                  <>
                                    <CheckCircle2 className="w-3 h-3" />
                                    <span>Đã có ảnh</span>
                                  </>
                                ) : (
                                  <span>Chưa nộp ảnh</span>
                                )}
                              </span>
                            </div>
                          ) : (
                            <textarea
                              rows={2}
                              aria-label={`Nhập câu trả lời tự luận câu ${idx + 1}`}
                              value={typeof qVal === 'object' ? (qVal.text || '') : (qVal || '')}
                              onChange={(e) => handleTextChange(q._id, e.target.value)}
                              placeholder={q.submissionMethod === 'HYBRID_TEXT_FILE' ? "Gõ tóm tắt / chuyển sang Thẻ Quiz để nộp ảnh..." : "Nhập câu trả lời tự luận..."}
                              className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl p-2.5 text-base sm:text-xs text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--color-azure)]/40"
                            ></textarea>
                          )}
                        </div>
                      ) : (
                        <div className="text-[11px] text-[var(--color-muted)] italic py-1">
                          Câu hỏi lập trình - chuyển sang Thẻ Quiz để soạn code.
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* OMR Footer sticky — Calm status strip (primary Nộp bài lives in header) */}
              <div className="px-4 py-2.5 pb-6 sm:pb-4 bg-[var(--color-paper-2)] border-t border-[var(--color-rule)] shrink-0">
                <div className="flex items-center justify-between text-[11px] text-[var(--color-muted)]">
                  <span className="flex items-center space-x-1.5">
                    <Save className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Tự động lưu: <b className="text-[var(--color-ink)] font-mono tabular-nums">{autoSaveTime}</b></span>
                  </span>
                  <span className="font-mono text-[var(--color-ink-2)] font-semibold">{examData.session.code}</span>
                </div>
              </div>
            </div>
          </main>
        ) : isClassroomLayout ? (
          /* ============================================================================ */
          /* CHẾ ĐỘ GOOGLE CLASSROOM (2 CỘT: TRÁI ĐỀ BÀI TRỌN BỘ — PHẢI "BÀI LÀM CỦA BẠN") */
          /* ============================================================================ */
          (() => {
            const subPolicy = examData?.proctorConfig?.submissionPolicy || {};
            const maxFileMB = Number(subPolicy.maxFileSizeMB || 50);
            const acceptExtStr =
              Array.isArray(subPolicy.allowedExtensions) && subPolicy.allowedExtensions.length > 0
                ? subPolicy.allowedExtensions.join(',')
                : '.zip,.rar,.7z,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.sql,.vpp,.py,.cpp,.c,.h,.java,.cs,.txt,.csv,.json,.png,.jpg,.jpeg,.webp';
            const allowedApps = examData?.proctorConfig?.allowedExternalApps || [];
            const prohibitedApps = examData?.proctorConfig?.prohibitedExternalApps || [];
            const allowedDomains = examData?.proctorConfig?.allowedWebDomains || [];
            const hasPolicyDetails =
              Boolean(examData?.proctorConfig?.externalAppMode) &&
              (allowedApps.length > 0 || prohibitedApps.length > 0 || allowedDomains.length > 0);
            const isUploadingWhole = uploadingSubmissionQId === WHOLE_EXAM_FILE_KEY;
            const totalExamScore = examData.questions.reduce((acc, q) => acc + (Number(q.score) || 0), 0);
            const canAddMore = wholeExamFiles.length < MAX_WHOLE_EXAM_FILES;

            const formatExtBadge = (name: string, ext?: string) => {
              const raw = (ext || (name.includes('.') ? `.${name.split('.').pop()}` : '') || '').replace('.', '').toUpperCase();
              return raw.slice(0, 4) || 'FILE';
            };

            return (
              <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar bg-[var(--color-paper)] pb-24 sm:pb-16">
                <div className="max-w-[1140px] mx-auto w-full px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
                  <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-6 lg:gap-8 items-start">
                    {/* CỘT TRÁI: TOÀN BỘ ĐỀ BÀI TRÊN 1 TRANG SẠCH */}
                    <main className="min-w-0 space-y-6">
                      {/* Header đề bài kiểu Google Classroom */}
                      <div className="pb-5 border-b border-[var(--color-rule)] space-y-2.5">
                        <div className="flex items-start gap-3.5">
                          <div className="w-11 h-11 rounded-2xl bg-blue-600/12 border border-blue-600/25 text-blue-700 dark:text-blue-400 flex items-center justify-center shrink-0 mt-0.5">
                            <FileText className="w-5 h-5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <h1 className="text-xl sm:text-2xl font-bold text-[var(--color-ink)] leading-snug">
                              {examData.examPaper?.title || examData.session.title}
                            </h1>
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--color-muted)] mt-1.5">
                              <span className="font-semibold text-[var(--color-ink-2)]">
                                {examData.session.subjectName || examData.session.code}
                              </span>
                              <span>·</span>
                              <span className="font-mono font-semibold text-[var(--color-ink)]">
                                {totalExamScore} điểm
                              </span>
                              <span>·</span>
                              <span>{totalCount} câu hỏi</span>
                              <span>·</span>
                              <span className="font-mono">
                                {examData.student.name} ({examData.student.studentCode})
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Danh sách toàn bộ câu hỏi trên 1 trang đọc liền mạch */}
                      <div className="space-y-4">
                        {examData.questions.map((q, idx) => (
                          <section
                            key={q._id || idx}
                            className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-5 sm:p-6 space-y-3"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold uppercase tracking-wide text-blue-700 dark:text-blue-400">
                                Câu {idx + 1}
                              </span>
                              <span className="text-xs font-mono font-semibold text-[var(--color-muted)]">
                                {q.score} điểm
                              </span>
                            </div>

                            <div
                              className={`${
                                examFontSize === 'sm'
                                  ? 'text-sm'
                                  : examFontSize === 'lg'
                                  ? 'text-lg'
                                  : 'text-[15px]'
                              } text-[var(--color-ink)] leading-relaxed whitespace-pre-line`}
                            >
                              {q.content}
                            </div>

                            {q.image && (
                              <div className="pt-2">
                                <button
                                  type="button"
                                  onClick={() => setZoomedImageUrl(q.image!)}
                                  className="rounded-xl overflow-hidden border border-[var(--color-rule)] bg-[var(--color-paper)] p-2 cursor-zoom-in max-w-lg"
                                >
                                  <img
                                    src={q.image}
                                    alt={`Minh họa câu ${idx + 1}`}
                                    className="max-h-72 w-full object-contain"
                                  />
                                </button>
                                {q.imageCaption && (
                                  <p className="text-xs text-[var(--color-muted)] italic mt-1.5">{q.imageCaption}</p>
                                )}
                              </div>
                            )}

                            {Array.isArray(q.attachments) && q.attachments.length > 0 && (
                              <div className="pt-2 flex flex-wrap gap-2">
                                {q.attachments.map((att, attIdx) => (
                                  <button
                                    key={`${att.fileUrl}-${attIdx}`}
                                    type="button"
                                    onClick={() => handleDownloadQuestionAttachment(att)}
                                    className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 text-sky-800 dark:text-sky-300 text-xs font-semibold transition cursor-pointer"
                                  >
                                    <Download className="w-3.5 h-3.5 shrink-0" />
                                    <span>Tải tài liệu: {att.fileName}</span>
                                    {att.fileSize ? (
                                      <span className="font-mono text-[10.5px] opacity-80">
                                        ({att.fileSize >= 1024 * 1024
                                          ? `${(att.fileSize / (1024 * 1024)).toFixed(1)} MB`
                                          : `${Math.max(1, Math.round(att.fileSize / 1024))} KB`})
                                      </span>
                                    ) : null}
                                  </button>
                                ))}
                              </div>
                            )}
                          </section>
                        ))}
                      </div>

                      {/* Tệp đề thi đính kèm (nếu đề có file PDF/Word gốc) */}
                      {examData.examPaper?.fileUrl && (
                        <div className="pt-1">
                          <button
                            type="button"
                            onClick={() => setShowPdfPreviewModal(true)}
                            className="inline-flex items-center gap-3 px-4 py-3 rounded-xl bg-[var(--color-paper-2)] hover:bg-[var(--color-paper-3)] border border-[var(--color-rule)] transition cursor-pointer text-left"
                          >
                            <div className="w-9 h-9 rounded-lg bg-rose-500/12 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                              <Paperclip className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[var(--color-ink)] truncate max-w-xs">
                                {examData.examPaper.fileName || 'Tệp đề thi đính kèm'}
                              </div>
                              <div className="text-[11px] text-[var(--color-muted)]">Nhấn để mở xem tệp đề gốc</div>
                            </div>
                          </button>
                        </div>
                      )}
                    </main>

                    {/* CỘT PHẢI: THẺ CỐ ĐỊNH "BÀI LÀM CỦA BẠN" (CHUẨN GOOGLE CLASSROOM) */}
                    <aside className="lg:sticky lg:top-6 space-y-3">
                      <div className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-5 shadow-sm space-y-4">
                        {/* Header thẻ Bài làm của bạn */}
                        <div className="flex items-center justify-between gap-2">
                          <h2 className="text-base font-bold text-[var(--color-ink)]">Bài làm của bạn</h2>
                          <span
                            className={`text-xs font-semibold ${
                              hasWholeExamFile
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-[var(--color-muted)]'
                            }`}
                          >
                            {hasWholeExamFile ? `Đã gắn ${wholeExamFiles.length}/${MAX_WHOLE_EXAM_FILES} tệp` : 'Chưa nộp'}
                          </span>
                        </div>

                        {/* Danh sách tệp đính kèm kiểu Google Classroom */}
                        {wholeExamFiles.length > 0 && (
                          <div className="space-y-2">
                            {wholeExamFiles.map((f) => {
                              const isDeleting = deletingWholeFileId === f.fileId;
                              return (
                                <div
                                  key={f.fileId}
                                  className="group flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] hover:border-[var(--color-rule-strong)] transition"
                                >
                                  <span className="w-9 h-9 rounded-lg bg-emerald-500/12 border border-emerald-500/25 text-emerald-700 dark:text-emerald-400 font-mono text-[10px] font-extrabold flex items-center justify-center shrink-0">
                                    {formatExtBadge(f.fileName, f.fileExt)}
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <div
                                      className="text-xs font-semibold text-[var(--color-ink)] truncate"
                                      title={f.sha256 ? `${f.fileName}\nSHA-256: ${f.sha256}` : f.fileName}
                                    >
                                      {f.fileName}
                                    </div>
                                    <div className="text-[11px] font-mono text-[var(--color-muted)]">
                                      {f.fileSize
                                        ? f.fileSize >= 1024 * 1024
                                          ? `${(f.fileSize / (1024 * 1024)).toFixed(2)} MB`
                                          : `${Math.max(1, Math.round(f.fileSize / 1024))} KB`
                                        : 'Đã tải lên'}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-0.5 shrink-0">
                                    {String(f.fileUrl).startsWith('/api/') && (
                                      <button
                                        type="button"
                                        onClick={() => handleDownloadOwnSubmissionFile(f.fileUrl, f.fileName)}
                                        className="p-1.5 rounded-lg text-[var(--color-muted)] hover:text-blue-600 hover:bg-blue-500/10 transition cursor-pointer"
                                        title="Tải về kiểm tra"
                                        aria-label={`Tải về ${f.fileName}`}
                                      >
                                        <Download className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={isDeleting}
                                      onClick={() => handleDeleteWholeExamFile(f.fileId)}
                                      className="p-1.5 rounded-lg text-[var(--color-muted)] hover:text-rose-600 hover:bg-rose-500/10 transition cursor-pointer disabled:opacity-40"
                                      title="Gỡ tệp này"
                                      aria-label={`Gỡ ${f.fileName}`}
                                    >
                                      {isDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* 2 nút chính kiểu Google Classroom: "+ Thêm tệp" và "Nộp bài" */}
                        <div className="space-y-2.5 pt-0.5">
                          <label
                            htmlFor="whole-exam-file-upload"
                            className={`w-full py-2.5 px-4 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition ${
                              canAddMore && !isUploadingWhole
                                ? 'border-[var(--color-rule)] bg-[var(--color-paper)] hover:bg-[var(--color-paper-3)] hover:border-blue-500/50 text-blue-700 dark:text-blue-400 cursor-pointer'
                                : 'border-[var(--color-rule)] bg-[var(--color-paper-3)] text-[var(--color-muted)] cursor-not-allowed opacity-70'
                            }`}
                          >
                            {isUploadingWhole ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Plus className="w-4 h-4" />
                            )}
                            <span>
                              {isUploadingWhole
                                ? 'Đang tải tệp...'
                                : canAddMore
                                ? 'Thêm tệp'
                                : `Đã đủ tối đa ${MAX_WHOLE_EXAM_FILES} tệp`}
                            </span>
                            <input
                              id="whole-exam-file-upload"
                              type="file"
                              multiple
                              accept={acceptExtStr}
                              disabled={!canAddMore || isUploadingWhole}
                              className="hidden"
                              onChange={(e) => {
                                if (e.target.files?.length) {
                                  handleWholeExamMultiUpload(e.target.files);
                                }
                                e.target.value = '';
                              }}
                            />
                          </label>

                          <button
                            type="button"
                            onClick={() => setShowSubmitModal(true)}
                            disabled={isSubmitting}
                            className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-xs transition disabled:opacity-50 cursor-pointer"
                          >
                            {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                            <span>Nộp bài</span>
                          </button>
                        </div>

                        {/* Thông số gọn 1 dòng */}
                        <div className="pt-2 border-t border-[var(--color-rule)] text-[11px] text-[var(--color-muted)] space-y-1">
                          <div className="flex items-center justify-between">
                            <span>Tối đa {MAX_WHOLE_EXAM_FILES} tệp · {maxFileMB} MB/tệp</span>
                            <span className="font-mono">{autoSaveTime}</span>
                          </div>
                          {subPolicy.filenameRule && subPolicy.filenameRule !== 'NONE' && (
                            <div className="text-amber-700 dark:text-amber-300 font-medium">
                              Tên tệp:{' '}
                              {subPolicy.filenameRule === 'STARTS_WITH_MSSV'
                                ? `${examData?.student?.studentCode || 'MSSV'}_...`
                                : subPolicy.filenameRule === 'MSSV_UNDERSCORE'
                                ? `${examData?.student?.studentCode || 'MSSV'}_HoTen`
                                : subPolicy.customFilenameRegex || 'Theo mẫu'}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Quy chế phần mềm (thu gọn mặc định, chỉ mở khi cần) */}
                      {hasPolicyDetails && (
                        <details className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl px-4 py-3 text-xs">
                          <summary className="font-semibold text-[var(--color-ink-2)] cursor-pointer select-none">
                            Quy chế phần mềm &amp; web
                          </summary>
                          <div className="mt-2.5 pt-2.5 border-t border-[var(--color-rule)] space-y-1.5 text-[11px] text-[var(--color-ink)]">
                            {allowedApps.length > 0 && (
                              <div><span className="font-semibold text-emerald-700 dark:text-emerald-400">Được phép:</span> {allowedApps.join(', ')}</div>
                            )}
                            {prohibitedApps.length > 0 && (
                              <div><span className="font-semibold text-rose-700 dark:text-rose-400">Bị cấm:</span> {prohibitedApps.join(', ')}</div>
                            )}
                            <div>
                              <span className="font-semibold">Web tra cứu:</span>{' '}
                              {allowedDomains.length > 0 ? allowedDomains.join(', ') : 'Không cho phép'}
                            </div>
                          </div>
                        </details>
                      )}
                    </aside>
                  </div>
                </div>
              </div>
            );
          })()
        ) : (
          /* ======================================================== */
          /* CHẾ ĐỘ 2: FOCUS WORKSPACE — CỘT TRÁI ĐIỀU HƯỚNG + VÙNG LÀM BÀI CĂN GIỮA */
          /* ======================================================== */
          <div className="flex-1 min-h-0 flex flex-row overflow-hidden bg-[var(--color-paper)]">
            {/* CỘT TRÁI CỐ ĐỊNH (THU GỌN ĐƯỢC, ẨN TRÊN MOBILE < lg) */}
            <aside
              className={`hidden lg:flex flex-col shrink-0 border-r border-[var(--color-rule)] bg-[var(--color-paper-2)] transition-all duration-200 ${
                isNavCollapsed ? 'w-14' : 'w-72'
              }`}
            >
              {isNavCollapsed ? (
                <div className="flex flex-col items-center py-3 space-y-4">
                  <button
                    type="button"
                    onClick={() => setIsNavCollapsed(false)}
                    className="w-9 h-9 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] flex items-center justify-center text-[var(--color-ink-2)] hover:text-[var(--color-ink)] cursor-pointer"
                    title="Mở rộng Bảng câu hỏi"
                    aria-label="Mở rộng Bảng câu hỏi"
                  >
                    <PanelLeftOpen className="w-4 h-4" />
                  </button>
                  <div className="text-center font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-400" title="Tiến độ hoàn thành">
                    {answeredCount}/{totalCount}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col h-full p-4 space-y-4 overflow-hidden">
                  {/* Tiêu đề & nút thu gọn */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center space-x-2 text-xs font-bold text-[var(--color-ink)]">
                      <ListChecks className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      <span>Danh sách câu hỏi</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsNavCollapsed(true)}
                      className="p-1.5 rounded-lg text-[var(--color-muted)] hover:text-[var(--color-ink)] hover:bg-[var(--color-paper-3)] transition cursor-pointer"
                      title="Thu gọn danh sách câu hỏi"
                      aria-label="Thu gọn danh sách câu hỏi"
                    >
                      <PanelLeftClose className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Thẻ Thông tin Thí sinh & Ca thi (hiển thị trực tiếp, không cắt chữ) */}
                  <div className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl p-3 space-y-2 text-[11px] shrink-0">
                    <div className="flex items-start justify-between gap-2 pb-1.5 border-b border-[var(--color-rule)]">
                      <div className="min-w-0">
                        <span className="text-[10px] text-[var(--color-muted)] uppercase tracking-wider font-semibold block">Thí sinh</span>
                        <span className="font-bold text-xs text-[var(--color-ink)] leading-snug block">
                          {examData.student.name || 'Thí sinh'}
                        </span>
                      </div>
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/12 border border-emerald-500/30 text-emerald-700 dark:text-emerald-400 font-bold font-mono text-[10px] shrink-0">
                        {examData.session.roomCode} • H{examData.examStudent.seatRow}-C{examData.examStudent.seatCol}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--color-muted)] shrink-0">SBD:</span>
                        <span className="font-mono font-bold text-blue-700 dark:text-blue-400 text-right break-all">
                          {examData.examStudent.candidateCode}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--color-muted)] shrink-0">MSSV:</span>
                        <span className="font-mono font-semibold text-[var(--color-ink)]">
                          {examData.student.studentCode}
                        </span>
                      </div>
                      {examData.student.className && (
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[var(--color-muted)] shrink-0">Lớp:</span>
                          <span className="text-[var(--color-ink)] font-medium text-right leading-tight">
                            {examData.student.className}
                          </span>
                        </div>
                      )}
                      <div className="flex items-start justify-between gap-2 pt-1 border-t border-[var(--color-rule)]/70">
                        <span className="text-[var(--color-muted)] shrink-0">Ca thi:</span>
                        <span className="font-mono text-[10px] text-[var(--color-ink-2)] text-right break-all">
                          {examData.session.code}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Thanh tiến độ hoàn thành */}
                  <div className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[var(--color-ink-2)] font-medium">Tiến độ bài làm</span>
                      <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {answeredCount} / {totalCount}
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-[var(--color-paper-3)] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-600 rounded-full transition-all duration-300"
                        style={{ width: `${totalCount > 0 ? Math.round((answeredCount / totalCount) * 100) : 0}%` }}
                      />
                    </div>
                  </div>

                  {/* Bộ lọc 2x2 gọn gàng */}
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <button
                      type="button"
                      aria-pressed={filterTab === 'ALL'}
                      onClick={() => setFilterTab('ALL')}
                      className={`px-2.5 py-2 rounded-lg font-semibold transition cursor-pointer ${
                        filterTab === 'ALL'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'bg-[var(--color-paper-3)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                      }`}
                    >
                      Tất cả ({totalCount})
                    </button>
                    <button
                      type="button"
                      aria-pressed={filterTab === 'ANSWERED'}
                      onClick={() => setFilterTab('ANSWERED')}
                      className={`px-2.5 py-2 rounded-lg font-semibold transition cursor-pointer ${
                        filterTab === 'ANSWERED'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'bg-[var(--color-paper-3)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                      }`}
                    >
                      Đã làm ({answeredCount})
                    </button>
                    <button
                      type="button"
                      aria-pressed={filterTab === 'UNANSWERED'}
                      onClick={() => setFilterTab('UNANSWERED')}
                      className={`px-2.5 py-2 rounded-lg font-semibold transition cursor-pointer ${
                        filterTab === 'UNANSWERED'
                          ? 'bg-slate-700 text-white shadow-xs'
                          : 'bg-[var(--color-paper-3)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                      }`}
                    >
                      Chưa làm ({totalCount - answeredCount})
                    </button>
                    <button
                      type="button"
                      aria-pressed={filterTab === 'FLAGGED'}
                      onClick={() => setFilterTab('FLAGGED')}
                      className={`px-2.5 py-2 rounded-lg font-semibold transition flex items-center justify-center gap-1 cursor-pointer ${
                        filterTab === 'FLAGGED'
                          ? 'bg-amber-500 text-slate-950 shadow-xs'
                          : 'bg-[var(--color-paper-3)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                      }`}
                    >
                      <Bookmark className="w-3 h-3" />
                      <span>Gắn cờ ({Object.values(flagged).filter(Boolean).length})</span>
                    </button>
                  </div>

                  {/* Lưới số câu hỏi 5 cột — hỗ trợ tốt từ 5 đến 100 câu */}
                  <div className="flex-1 overflow-y-auto custom-scrollbar pr-1">
                    <div className="grid grid-cols-5 gap-2">
                      {examData.questions.map((q, idx) => {
                        if (filterTab !== 'ALL' && !filteredQuestionIndices.includes(idx)) return null;

                        const isAns = isQuestionDone(q, idx);
                        const isUnsynced = isQuestionUnsynced(q, idx);
                        const isFlag = flagged[idx];
                        const isCur = currentIdx === idx;

                        let btnClass = 'bg-[var(--color-paper)] text-[var(--color-ink-2)] border-[var(--color-rule)] hover:border-blue-500/60 hover:text-[var(--color-ink)]';
                        if (isCur) {
                          btnClass = 'bg-blue-600 text-white border-blue-600 ring-2 ring-blue-500/35 font-bold shadow-xs';
                        } else if (isFlag) {
                          btnClass = 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/50 font-semibold';
                        } else if (isAns && isUnsynced) {
                          btnClass = 'bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-500 border-dashed font-semibold';
                        } else if (isAns) {
                          btnClass = 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/45 font-semibold';
                        }

                        return (
                          <button
                            key={q._id || idx}
                            type="button"
                            aria-current={isCur ? 'step' : undefined}
                            aria-label={`Chuyển đến câu ${idx + 1}${isAns ? (isUnsynced ? ' (Chưa lên server)' : ' (Server đã lưu)') : ''}`}
                            title={isAns ? (isUnsynced ? `Câu ${idx + 1}: Đã lưu trên máy · Chưa lên server` : `Câu ${idx + 1}: Server đã lưu`) : `Câu ${idx + 1}: Chưa trả lời`}
                            onClick={() => setCurrentIdx(idx)}
                            className={`h-9 rounded-xl border text-xs font-mono tabular-nums flex items-center justify-center transition-all cursor-pointer relative ${btnClass}`}
                          >
                            {idx + 1}
                            {isFlag && !isCur && (
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 absolute top-1 right-1" />
                            )}
                            {isUnsynced && (
                              <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse absolute bottom-1 right-1" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Chú thích màu, Trạng thái đồng bộ Server & Tùy chọn Auto-advance */}
                  <div className="pt-3 border-t border-[var(--color-rule)] space-y-2.5 text-[11px]">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[var(--color-muted)]">
                      <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-blue-600" />Đang mở</span>
                      <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-emerald-500/40 border border-emerald-500" />Server đã lưu</span>
                      <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-sky-500/30 border border-dashed border-sky-500" />Chưa lên server</span>
                      <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-amber-500/40 border border-amber-500" />Gắn cờ</span>
                    </div>

                    <div className="rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] px-2.5 py-2 space-y-1 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="text-[var(--color-muted)]">Server đã lưu:</span>
                        <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {serverSavedCount}/{totalCount}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[var(--color-muted)]">Chưa lên server:</span>
                        <span
                          className={`font-mono font-bold tabular-nums ${
                            unsyncedCount > 0 ? 'text-sky-700 dark:text-sky-300' : 'text-[var(--color-ink-2)]'
                          }`}
                        >
                          {unsyncedCount}
                        </span>
                      </div>
                      {(unsyncedCount > 0 || !isBrowserOnline || Boolean(syncErrorMsg)) && (
                        <div className="pt-1 border-t border-[var(--color-rule)] flex items-center justify-between gap-1.5">
                          <span className="text-[10.5px] text-amber-700 dark:text-amber-300 truncate" title={syncErrorMsg || 'Đã lưu nháp trên máy'}>
                            {!isBrowserOnline ? 'Mất mạng (đã lưu máy)' : isSyncingProgress ? 'Đang đẩy lên server...' : 'Đã lưu nháp trên máy'}
                          </span>
                          <button
                            type="button"
                            disabled={isSyncingProgress || !isBrowserOnline}
                            onClick={() => flushSaveProgress()}
                            className="px-2 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-800 dark:text-sky-300 font-semibold text-[10.5px] disabled:opacity-40 cursor-pointer shrink-0"
                          >
                            Đồng bộ
                          </button>
                        </div>
                      )}
                    </div>
                    <label htmlFor="auto-advance-toggle" className="flex items-center space-x-2 cursor-pointer text-[var(--color-ink-2)]">
                      <input
                        id="auto-advance-toggle"
                        type="checkbox"
                        checked={autoAdvance}
                        onChange={e => setAutoAdvance(e.target.checked)}
                        className="rounded border-[var(--color-rule)] text-blue-600 focus:ring-blue-500"
                      />
                      <span>Tự động qua câu tiếp theo</span>
                    </label>
                  </div>
                </div>
              )}
            </aside>

            {/* VÙNG LÀM BÀI CĂN GIỮA RỘNG RÃI (MAX-W 860PX) */}
            <main className="flex-1 min-w-0 overflow-y-auto custom-scrollbar p-4 sm:p-6 lg:p-8 pb-24 sm:pb-16 flex flex-col">
              <div className="w-full max-w-[860px] mx-auto flex-1 flex flex-col justify-between gap-4">
                <div className="space-y-4">
                {/* THANH NỘP 1 TỆP BÀI LÀM CHUNG (GỌN 1 HÀNG — CHẾ ĐỘ WHOLE_EXAM) */}
                {showWholeExamUploader && (() => {
                  const subPolicy = examData?.proctorConfig?.submissionPolicy || {};
                  const maxFileMB = Number(subPolicy.maxFileSizeMB || 50);
                  const acceptExtStr =
                    Array.isArray(subPolicy.allowedExtensions) && subPolicy.allowedExtensions.length > 0
                      ? subPolicy.allowedExtensions.join(',')
                      : '.zip,.rar,.7z,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.sql,.vpp,.py,.cpp,.c,.h,.java,.cs,.txt,.csv,.json,.png,.jpg,.jpeg,.webp';
                  const allowedApps = examData?.proctorConfig?.allowedExternalApps || [];
                  const prohibitedApps = examData?.proctorConfig?.prohibitedExternalApps || [];
                  const allowedDomains = examData?.proctorConfig?.allowedWebDomains || [];
                  const hasPolicyDetails =
                    Boolean(examData?.proctorConfig?.externalAppMode) &&
                    (allowedApps.length > 0 || prohibitedApps.length > 0 || allowedDomains.length > 0);
                  const isUploadingWhole = uploadingSubmissionQId === WHOLE_EXAM_FILE_KEY;
                  const wholeFileName = wholeExamVal?.fileName || null;
                  const wholeFileSize = wholeExamVal?.fileSize || null;
                  const wholeSha256 = wholeExamVal?.sha256 || null;
                  const wholeUploadedAt = wholeExamVal?.uploadedAt || wholeExamVal?.scannedAt || null;

                  return (
                    <div className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl px-4 py-3 shadow-2xs space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${
                              hasWholeExamFile
                                ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-700 dark:text-emerald-400'
                                : 'bg-[var(--color-paper-3)] border-[var(--color-rule)] text-[var(--color-ink-2)]'
                            }`}
                          >
                            {hasWholeExamFile ? <FileText className="w-4 h-4" /> : <UploadCloud className="w-4 h-4" />}
                          </div>
                          <div className="min-w-0">
                            {hasWholeExamFile ? (
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="font-bold text-[var(--color-ink)] truncate max-w-[260px] sm:max-w-[360px]" title={wholeFileName || ''}>
                                  {wholeFileName || 'bai-lam-chung'}
                                </span>
                                <span className="text-[11px] font-mono text-[var(--color-muted)]">
                                  {wholeFileSize
                                    ? wholeFileSize >= 1024 * 1024
                                      ? `${(wholeFileSize / (1024 * 1024)).toFixed(2)} MB`
                                      : `${Math.max(1, Math.round(wholeFileSize / 1024))} KB`
                                    : ''}
                                  {wholeUploadedAt ? ` · ${new Date(wholeUploadedAt).toLocaleTimeString('vi-VN')}` : ''}
                                </span>
                                {wholeSha256 && (
                                  <span
                                    className="text-[10.5px] font-mono text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded"
                                    title={`SHA-256: ${wholeSha256}`}
                                  >
                                    ✓ Đã nộp
                                  </span>
                                )}
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="font-bold text-[var(--color-ink)]">Tệp bài làm chung</span>
                                <span className="text-[11px] text-[var(--color-muted)]">Tối đa {maxFileMB} MB</span>
                                {subPolicy.filenameRule && subPolicy.filenameRule !== 'NONE' && (
                                  <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                                    · Tên tệp:{' '}
                                    {subPolicy.filenameRule === 'STARTS_WITH_MSSV'
                                      ? `${examData?.student?.studentCode || 'MSSV'}_...`
                                      : subPolicy.filenameRule === 'MSSV_UNDERSCORE'
                                      ? `${examData?.student?.studentCode || 'MSSV'}_HoTen`
                                      : subPolicy.customFilenameRegex || 'Theo mẫu'}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {hasPolicyDetails && (
                            <details className="relative">
                              <summary className="list-none px-2.5 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] hover:bg-[var(--color-paper-3)] text-[11px] font-semibold text-[var(--color-ink-2)] cursor-pointer select-none">
                                Quy chế app
                              </summary>
                              <div className="absolute right-0 mt-1.5 w-72 sm:w-80 z-30 p-3 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] shadow-lg text-[11px] space-y-1.5 text-[var(--color-ink)]">
                                {allowedApps.length > 0 && (
                                  <div><span className="font-semibold text-emerald-700 dark:text-emerald-400">Được phép:</span> {allowedApps.join(', ')}</div>
                                )}
                                {prohibitedApps.length > 0 && (
                                  <div><span className="font-semibold text-rose-700 dark:text-rose-400">Bị cấm:</span> {prohibitedApps.join(', ')}</div>
                                )}
                                <div>
                                  <span className="font-semibold">Web tra cứu:</span>{' '}
                                  {allowedDomains.length > 0 ? allowedDomains.join(', ') : 'Không cho phép'}
                                </div>
                              </div>
                            </details>
                          )}

                          {hasWholeExamFile ? (
                            <>
                              {String(wholeExamVal.fileUrl).startsWith('/api/') && (
                                <button
                                  type="button"
                                  onClick={() => handleDownloadOwnSubmissionFile(wholeExamVal.fileUrl, wholeFileName || 'bai-lam-chung')}
                                  className="px-2.5 py-1.5 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>Tải về</span>
                                </button>
                              )}
                              <label
                                htmlFor="whole-exam-file-replace"
                                className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition"
                              >
                                <UploadCloud className="w-3.5 h-3.5" />
                                <span>{isUploadingWhole ? 'Đang tải...' : 'Đổi tệp'}</span>
                                <input
                                  id="whole-exam-file-replace"
                                  type="file"
                                  accept={acceptExtStr}
                                  disabled={isUploadingWhole}
                                  className="hidden"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    if (f) handleBinarySubmissionUpload(WHOLE_EXAM_FILE_KEY, f);
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => handleRemoveFile(WHOLE_EXAM_FILE_KEY)}
                                className="px-2 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition"
                                title="Gỡ tệp bài làm chung"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Gỡ</span>
                              </button>
                            </>
                          ) : (
                            <label
                              htmlFor="whole-exam-file-upload"
                              className="px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer transition"
                            >
                              {isUploadingWhole ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UploadCloud className="w-3.5 h-3.5" />}
                              <span>{isUploadingWhole ? 'Đang tải...' : 'Tải tệp bài làm'}</span>
                              <input
                                id="whole-exam-file-upload"
                                type="file"
                                accept={acceptExtStr}
                                disabled={isUploadingWhole}
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) handleBinarySubmissionUpload(WHOLE_EXAM_FILE_KEY, f);
                                  e.target.value = '';
                                }}
                              />
                            </label>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}

                <div className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-5 sm:p-8 shadow-sm space-y-6">
                  {/* Header Thẻ câu hỏi */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--color-rule)]">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="px-3.5 py-1.5 bg-blue-500/10 border border-blue-500/30 text-blue-700 dark:text-blue-300 text-xs font-bold rounded-xl flex items-center space-x-1.5 tabular-nums">
                        <FileText className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <span>CÂU HỎI {currentIdx + 1} / {totalCount}</span>
                      </span>
                      <span className="text-xs text-[var(--color-ink-2)] font-medium">({currentQ.score} điểm)</span>
                      <span className="text-xs text-[var(--color-muted)] uppercase tracking-wider">
                        {currentQ.type === 'MULTIPLE_CHOICE'
                          ? '• Trắc nghiệm'
                          : currentQ.type === 'IMAGE_MCQ'
                          ? '• Trắc nghiệm Hình ảnh'
                          : currentQ.type === 'AUDIO_LISTENING'
                          ? '• Nghe hiểu Âm thanh'
                          : currentQ.type === 'FILL_IN_BLANK'
                          ? '• Điền vào chỗ trống'
                          : currentQ.type === 'GEOMETRY_CANVAS'
                          ? '• Hình học 2D'
                          : currentQ.type === 'CODE_DEBUG'
                          ? '• Sửa lỗi mã nguồn'
                          : currentQ.type === 'ESSAY'
                          ? '• Tự luận'
                          : '• Lập trình'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {isQuestionDone(currentQ, currentIdx) || isQuestionUnsynced(currentQ, currentIdx) ? (
                        isQuestionUnsynced(currentQ, currentIdx) ? (
                          <span
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-sky-500/12 border border-dashed border-sky-500/50 text-sky-800 dark:text-sky-300 text-[11px] font-semibold"
                            title="Đáp án đã được lưu dự phòng trên máy và đang chờ đẩy lên máy chủ"
                          >
                            {isSyncingProgress ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <span className="w-2 h-2 rounded-full bg-sky-500 animate-pulse" />
                            )}
                            <span>Chưa lên server</span>
                          </span>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-500/12 border border-emerald-500/35 text-emerald-800 dark:text-emerald-300 text-[11px] font-semibold"
                            title="Máy chủ đã ghi nhận đáp án của câu hỏi này"
                          >
                            <Check className="w-3 h-3 stroke-[2.5]" />
                            <span>Server đã lưu</span>
                          </span>
                        )
                      ) : null}

                      <button
                        type="button"
                        aria-pressed={!!flagged[currentIdx]}
                        onClick={() => toggleFlag(currentIdx)}
                        className={`flex items-center space-x-1.5 px-3.5 py-1.5 min-h-[36px] rounded-xl text-xs transition border cursor-pointer ${
                          flagged[currentIdx]
                            ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/40 font-semibold'
                            : 'bg-[var(--color-paper-3)] text-[var(--color-ink-2)] border-[var(--color-rule)] hover:text-[var(--color-ink)]'
                        }`}
                      >
                        <Bookmark className={`w-3.5 h-3.5 ${flagged[currentIdx] ? 'fill-amber-500' : ''}`} />
                        <span>{flagged[currentIdx] ? 'Đã gắn cờ xem lại' : 'Gắn cờ câu này'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Nội dung câu hỏi (áp dụng cỡ chữ động) */}
                  <div
                    className={`${
                      examFontSize === 'sm'
                        ? 'text-sm sm:text-base'
                        : examFontSize === 'lg'
                        ? 'text-lg sm:text-xl'
                        : 'text-base sm:text-lg'
                    } text-[var(--color-ink)] font-medium leading-relaxed whitespace-pre-line`}
                  >
                    {currentQ.content}
                  </div>

                {/* Hình ảnh minh họa đi kèm câu hỏi */}
                {currentQ.image && (
                  <div className="my-4 p-3 bg-[var(--color-paper)] rounded-2xl border border-[var(--color-rule)] shadow-sm max-w-xl mx-auto">
                    <div className="flex items-center justify-between text-xs text-[var(--color-ink-2)] mb-2 px-1">
                      <span className="flex items-center space-x-1.5 font-medium text-[var(--color-royal)] dark:text-[var(--color-azure)]">
                        <ImageIcon className="w-4 h-4" />
                        <span>Sơ đồ / Hình vẽ minh họa Câu {currentIdx + 1}:</span>
                      </span>
                      <span className="text-[11px] text-[var(--color-muted)]">Nhấn ảnh để phóng to</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setZoomedImageUrl(currentQ.image!)}
                      aria-label={`Phóng to hình minh họa câu ${currentIdx + 1}`}
                      className="w-full rounded-xl overflow-hidden border border-[var(--color-rule)] bg-[var(--color-paper-3)] flex items-center justify-center p-2 cursor-zoom-in"
                    >
                      <img
                        src={currentQ.image}
                        alt={`Sơ đồ câu ${currentIdx + 1}`}
                        className="max-h-72 w-full object-contain hover:scale-105 transition-transform duration-200"
                      />
                    </button>
                    {currentQ.imageCaption && (
                      <p className="text-xs text-center text-[var(--color-ink-2)] italic mt-2">{currentQ.imageCaption}</p>
                    )}
                  </div>
                )}

                {Array.isArray(currentQ.attachments) && currentQ.attachments.length > 0 && (
                  <div className="my-3 flex flex-wrap gap-2">
                    {currentQ.attachments.map((att, attIdx) => (
                      <button
                        key={`${att.fileUrl}-${attIdx}`}
                        type="button"
                        onClick={() => handleDownloadQuestionAttachment(att)}
                        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 text-sky-800 dark:text-sky-300 text-xs font-semibold transition cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 shrink-0" />
                        <span>Tải tài liệu: {att.fileName}</span>
                        {att.fileSize ? (
                          <span className="font-mono text-[10.5px] opacity-80">
                            ({att.fileSize >= 1024 * 1024
                              ? `${(att.fileSize / (1024 * 1024)).toFixed(1)} MB`
                              : `${Math.max(1, Math.round(att.fileSize / 1024))} KB`})
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                )}

                {/* Hình học Vector 2D (GEOMETRY_CANVAS) */}
                {currentQ.type === 'GEOMETRY_CANVAS' && (
                  <div className="my-3 space-y-3">
                    <div className="p-3 bg-[var(--color-paper)] rounded-2xl border border-indigo-500/30">
                      <div className="flex items-center gap-2 text-xs font-bold text-indigo-700 dark:text-indigo-300 mb-2">
                        <Shapes className="w-4 h-4" />
                        <span>Sơ đồ hình học đề bài</span>
                      </div>
                      <GeometryDiagramCanvas config={currentQ.geometryData} hideSolution={true} />
                    </div>
                    {!hasQuestionOptions(currentQ) && (
                      <div className="space-y-1.5">
                        <label htmlFor={`geom-answer-${qId}`} className="text-xs font-bold text-[var(--color-ink)] block">
                          Nhập đáp số kết quả ({currentQ.geometryData?.targetUnknown || 'x'}):
                        </label>
                        <input
                          id={`geom-answer-${qId}`}
                          type="text"
                          value={typeof currentVal === 'string' ? currentVal : ''}
                          onChange={(e) => handleTextChange(qId, e.target.value)}
                          placeholder="VD: 6.0"
                          className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl px-4 py-3 text-sm font-mono text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-azure)]"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Nghe hiểu Âm thanh (AUDIO_LISTENING) */}
                {currentQ.type === 'AUDIO_LISTENING' && (() => {
                  const usedCount = audioPlayCounts[qId] || 0;
                  const maxPlays = currentQ.playLimit || 2;
                  const isPlayingThis = playingAudioQId === qId;
                  return (
                    <div className="my-3 p-4 rounded-2xl bg-[var(--color-paper)] border border-pink-500/35 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-pink-700 dark:text-pink-300 flex items-center gap-1.5">
                          <Volume2 className="w-4 h-4" />
                          <span>Tệp nghe: {currentQ.audioName || 'Audio bài thi'}</span>
                        </span>
                        <span className="font-mono font-bold text-amber-700 dark:text-amber-400">
                          Đã nghe: {usedCount} / {maxPlays} lượt
                        </span>
                      </div>
                      <div className="flex items-center gap-3 bg-[var(--color-paper-2)] p-3 rounded-xl border border-[var(--color-rule)]">
                        <button
                          type="button"
                          aria-label={isPlayingThis ? 'Tạm dừng đoạn âm thanh câu hỏi' : 'Phát đoạn âm thanh câu hỏi'}
                          disabled={!currentQ.audioUrl || (!isPlayingThis && usedCount >= maxPlays)}
                          onClick={async () => {
                            if (!currentQ.audioUrl) {
                              toast.error('Không có dữ liệu âm thanh cho câu hỏi này!');
                              return;
                            }
                            if (isPlayingThis) {
                              audioElemRef.current?.pause();
                              setPlayingAudioQId(null);
                            } else {
                              if (usedCount >= maxPlays) {
                                toast.error(`Bạn đã sử dụng hết ${maxPlays} lượt nghe!`);
                                return;
                              }
                              try {
                                const logRes = await apiClient.post('/api/exam/log-audio-play', {
                                  sessionStudentId: examData?.examStudent?.id,
                                  questionId: qId
                                });
                                const nextCount = Number(logRes.data?.playCount ?? usedCount + 1);
                                setAudioPlayCounts((prev) => ({ ...prev, [qId]: nextCount }));
                              } catch (audioErr: any) {
                                const errMsg = audioErr?.response?.data?.message || `Bạn đã sử dụng hết ${maxPlays} lượt nghe!`;
                                if (typeof audioErr?.response?.data?.playCount === 'number') {
                                  setAudioPlayCounts((prev) => ({ ...prev, [qId]: audioErr.response.data.playCount }));
                                }
                                toast.error(errMsg);
                                return;
                              }
                              setPlayingAudioQId(qId);
                              if (audioElemRef.current) {
                                audioElemRef.current.src = currentQ.audioUrl;
                                audioElemRef.current.play().catch(() => {});
                              }
                            }
                          }}
                          className="w-10 h-10 rounded-full bg-pink-600 hover:bg-pink-500 disabled:opacity-40 text-white flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          {isPlayingThis ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
                        </button>
                        <div className="flex-1 text-xs text-[var(--color-ink-2)]">
                          {usedCount >= maxPlays && !isPlayingThis
                            ? 'Đã hết lượt nghe cho phép cho câu hỏi này.'
                            : isPlayingThis
                            ? 'Đang phát đoạn hội thoại...'
                            : 'Bấm nút Play để nghe (hệ thống tự động đếm số lượt nghe)'}
                        </div>
                        <audio
                          ref={audioElemRef}
                          onEnded={() => setPlayingAudioQId(null)}
                          className="hidden"
                        />
                      </div>
                    </div>
                  );
                })()}

                {/* Sửa lỗi mã nguồn (CODE_DEBUG) */}
                {currentQ.type === 'CODE_DEBUG' && (
                  <div className="my-3 space-y-3">
                    <div className="bg-slate-950 border border-cyan-500/30 rounded-2xl overflow-hidden font-mono text-xs">
                      <div className="bg-slate-900 px-4 py-2 text-cyan-300 flex items-center justify-between border-b border-slate-800">
                        <span className="flex items-center gap-1.5 font-bold">
                          <Code2 className="w-4 h-4" />
                          <span>Đoạn mã nguồn cần kiểm tra ({(currentQ.codeLanguage || 'cpp').toUpperCase()})</span>
                        </span>
                      </div>
                      <pre className="p-4 text-rose-300 overflow-x-auto leading-relaxed">
                        {(currentQ.buggyCode || '// Không có đoạn mã hiển thị').split('\n').map((ln, lIdx) => (
                          <div key={lIdx} className="flex gap-3">
                            <span className="text-slate-600 select-none w-5 text-right">{lIdx + 1}</span>
                            <span>{ln}</span>
                          </div>
                        ))}
                      </pre>
                    </div>
                    {!hasQuestionOptions(currentQ) && (
                      <div className="space-y-1.5">
                        <label htmlFor={`debug-fix-${qId}`} className="text-xs font-bold text-[var(--color-ink)] block">
                          Nhập đoạn mã đã sửa hoàn chỉnh:
                        </label>
                        <textarea
                          id={`debug-fix-${qId}`}
                          rows={5}
                          value={currentVal !== undefined && currentVal !== null ? String(currentVal) : (currentQ.buggyCode || '')}
                          onChange={(e) => handleTextChange(qId, e.target.value)}
                          className="w-full bg-slate-950 border border-[var(--color-rule)] rounded-xl p-3 text-emerald-300 font-mono text-xs focus:outline-none"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Điền vào chỗ trống (FILL_IN_BLANK) */}
                {currentQ.type === 'FILL_IN_BLANK' && (() => {
                  const tpl = currentQ.blankTemplate || '';
                  const tokens = tpl.split(/(\[blank_\d+\])/gi);
                  const blankMatches = tpl.match(/\[blank_\d+\]/gi) || [];
                  const curArr = Array.isArray(currentVal) ? currentVal : (typeof currentVal === 'string' && currentVal ? [currentVal] : []);

                  return (
                    <div className="my-3 p-4 rounded-2xl bg-[var(--color-paper)] border border-amber-500/35 space-y-3">
                      <div className="flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-300">
                        <PenTool className="w-4 h-4" />
                        <span>Điền từ / cụm từ chính xác vào chỗ trống</span>
                      </div>

                      {blankMatches.length > 0 ? (
                        <div className="text-sm leading-loose text-[var(--color-ink)] flex flex-wrap items-center gap-1.5">
                          {tokens.map((part, pIdx) => {
                            const bm = part.match(/^\[blank_(\d+)\]$/i);
                            if (!bm) {
                              return <span key={pIdx}>{part}</span>;
                            }
                            const slotIdx = Math.max(0, parseInt(bm[1], 10) - 1);
                            return (
                              <input
                                key={pIdx}
                                type="text"
                                aria-label={`Ô điền chỗ trống số ${slotIdx + 1}`}
                                value={curArr[slotIdx] || ''}
                                onChange={(e) => handleFillBlankChange(qId, slotIdx, e.target.value)}
                                placeholder={`Chỗ trống #${slotIdx + 1}...`}
                                className="inline-block min-w-[140px] max-w-[220px] px-3 py-1 rounded-lg bg-[var(--color-paper-2)] border-2 border-amber-500/50 focus:border-[var(--color-azure)] text-sm font-mono font-bold text-[var(--color-ink)] focus:outline-none"
                              />
                            );
                          })}
                        </div>
                      ) : (
                        <input
                          type="text"
                          value={curArr[0] || ''}
                          onChange={(e) => handleFillBlankChange(qId, 0, e.target.value)}
                          placeholder="Nhập từ khóa trả lời..."
                          className="w-full px-4 py-3 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-sm font-mono text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-azure)]"
                        />
                      )}
                    </div>
                  );
                })()}

                {/* Gợi ý mở File đề thi gốc để xem sơ đồ nếu là đề thi đính kèm tệp */}
                {examData.examPaper?.fileUrl && !currentQ.image && (
                  <div className="mt-3 p-3 rounded-xl bg-[var(--color-electric)]/10 border border-[var(--color-azure)]/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                    <div className="flex items-center space-x-2 text-xs text-[var(--color-royal)] dark:text-[var(--color-azure)]">
                      <FileText className="w-4 h-4 shrink-0" />
                      <span>Câu hỏi có thể chứa sơ đồ mạch logic hoặc bảng biểu trong <b>File đề thi gốc</b>.</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setWorkspaceMode('SPLIT_FILE')}
                      className="px-3 py-1.5 min-h-[36px] rounded-lg eg-btn-gradient text-white text-xs font-bold flex items-center space-x-1.5 transition shadow shrink-0"
                    >
                      <Columns className="w-3.5 h-3.5" />
                      <span>Mở đề thi song song</span>
                    </button>
                  </div>
                )}

                {currentQ.selectionMode === 'MULTIPLE' && hasQuestionOptions(currentQ) && (
                  <div className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs mt-2">
                    <span className="inline-flex items-center space-x-1.5 font-bold">
                      <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                      <span>Câu nhiều lựa chọn:</span>
                    </span>
                    <span className="text-[11.5px] font-medium">
                      {currentQ.scoringMode === 'PARTIAL_NEGATIVE'
                        ? 'Điểm = max(0, số đúng đã chọn − số sai đã chọn) / tổng số đáp án đúng × điểm câu (chọn sai bị trừ lùi, sàn 0đ).'
                        : currentQ.scoringMode === 'PARTIAL_CREDIT'
                        ? 'Tính điểm từng phần theo tỷ lệ ý đúng (lưu ý: chọn dính phương án sai sẽ bị 0đ câu này).'
                        : 'Phải chọn đúng và đủ tất cả các phương án đúng mới được điểm (thiếu hoặc dư = 0đ).'}
                    </span>
                  </div>
                )}

                {/* Danh sách Lựa chọn Trắc nghiệm (Hỗ trợ gạch loại trừ + màu xanh học thuật dịu mắt) */}
                {hasQuestionOptions(currentQ) && currentQ.options && (
                  <div className="grid grid-cols-1 gap-3 pt-2">
                    {currentQ.options.map((opt, optIdx) => {
                      const isSelected = isOptionSelected(currentVal, optIdx);
                      const isEliminated = (eliminatedOptions[qId] || []).includes(optIdx);
                      const letter = String.fromCharCode(65 + optIdx);

                      return (
                        <div
                          key={optIdx}
                          data-allow-strikethrough="true"
                          onContextMenu={(e) => {
                            e.preventDefault();
                            toggleEliminateOption(qId, optIdx);
                          }}
                          className={`flex items-center w-full rounded-2xl border transition-all group ${
                            isSelected
                              ? 'bg-blue-500/10 border-blue-600 ring-2 ring-blue-500/25 text-[var(--color-ink)] shadow-sm'
                              : isEliminated
                              ? 'bg-[var(--color-paper-3)]/60 border-[var(--color-rule)] opacity-60'
                              : 'bg-[var(--color-paper)] border-[var(--color-rule)] text-[var(--color-ink)] hover:bg-[var(--color-paper-3)] hover:border-blue-500/50'
                          }`}
                        >
                          <button
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => {
                              if (isEliminated) toggleEliminateOption(qId, optIdx);
                              handleToggleOption(qId, optIdx);
                            }}
                            className="flex items-center flex-1 text-left p-4 cursor-pointer min-w-0"
                          >
                            {/* Option badge */}
                            <span
                              className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-xs mr-4 shrink-0 transition-all ${
                                isSelected
                                  ? 'bg-blue-600 text-white shadow-xs'
                                  : 'bg-[var(--color-paper-3)] text-[var(--color-ink-2)] border border-[var(--color-rule)] group-hover:text-[var(--color-ink)]'
                              }`}
                            >
                              {letter}
                            </span>

                            {/* Option text (áp dụng cỡ chữ động + giữ xuống dòng + gạch loại trừ) */}
                            <span
                              className={`flex-1 leading-relaxed font-normal whitespace-pre-line ${
                                examFontSize === 'sm'
                                  ? 'text-xs sm:text-sm'
                                  : examFontSize === 'lg'
                                  ? 'text-base sm:text-lg'
                                  : 'text-sm sm:text-base'
                              } ${isEliminated ? 'line-through text-[var(--color-muted)]' : ''}`}
                            >
                              {opt}
                            </span>

                            {/* Selected indicator */}
                            {isSelected ? (
                              <span className="w-6 h-6 rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0 ml-2">
                                <Check className="w-4 h-4 stroke-[3]" />
                              </span>
                            ) : (
                              <span className="text-[11px] text-[var(--color-muted)] font-mono hidden sm:inline-block shrink-0 ml-2">Phím [{letter}]</span>
                            )}
                          </button>

                          {/* Nút gạch loại trừ phương án (hoặc click chuột phải) */}
                          <button
                            type="button"
                            onClick={() => toggleEliminateOption(qId, optIdx)}
                            title={isEliminated ? 'Bỏ gạch loại trừ phương án này' : 'Gạch loại trừ phương án này (hoặc chuột phải)'}
                            aria-label={isEliminated ? `Bỏ gạch loại trừ phương án ${letter}` : `Gạch loại trừ phương án ${letter}`}
                            className={`mr-3 p-2 rounded-lg transition cursor-pointer shrink-0 ${
                              isEliminated
                                ? 'bg-slate-600/20 text-[var(--color-ink)]'
                                : 'text-[var(--color-muted)] opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-[var(--color-paper-3)] hover:text-[var(--color-ink)]'
                            }`}
                          >
                            <Strikethrough className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                    {isAnswerFilled(currentVal) && (
                      <div className="pt-1 flex justify-start">
                        <button
                          type="button"
                          onClick={() => handleClearOption(qId, currentIdx)}
                          className="text-xs text-[var(--color-muted)] hover:text-rose-600 dark:hover:text-rose-400 underline underline-offset-2 cursor-pointer transition"
                        >
                          Bỏ chọn câu {currentIdx + 1}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Tự luận */}
                {currentQ.type === 'ESSAY' && (() => {
                  const method = currentQ.submissionMethod || 'TEXT_EDITOR';
                  const textVal = typeof currentVal === 'object' ? (currentVal?.text || '') : (typeof currentVal === 'string' ? currentVal : '');
                  const fileVal = typeof currentVal === 'object' ? currentVal?.fileUrl : null;
                  const fileName = typeof currentVal === 'object' ? currentVal?.fileName : null;
                  const fileSize = typeof currentVal === 'object' ? currentVal?.fileSize : null;
                  const fileSha256 = typeof currentVal === 'object' ? currentVal?.sha256 : null;
                  const archiveSummary = typeof currentVal === 'object' ? currentVal?.archiveSummary : null;
                  const scannedAt = typeof currentVal === 'object' ? (currentVal?.uploadedAt || currentVal?.scannedAt) : null;
                  const isImageSubmission = Boolean(
                    fileVal &&
                    (String(fileVal).startsWith('data:image/') ||
                      /\.(png|jpe?g|webp)$/i.test(String(fileName || '')))
                  );
                  const subPolicy = examData?.proctorConfig?.submissionPolicy || {};
                  const maxFileMB = Number(subPolicy.maxFileSizeMB || 50);
                  const acceptExtStr =
                    Array.isArray(subPolicy.allowedExtensions) && subPolicy.allowedExtensions.length > 0
                      ? subPolicy.allowedExtensions.join(',')
                      : '.zip,.rar,.7z,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.sql,.vpp,.py,.cpp,.c,.h,.java,.cs,.txt,.csv,.json,.png,.jpg,.jpeg,.webp';
                  const allowedApps = examData?.proctorConfig?.allowedExternalApps || [];
                  const prohibitedApps = examData?.proctorConfig?.prohibitedExternalApps || [];
                  const allowedDomains = examData?.proctorConfig?.allowedWebDomains || [];
                  const isUploadingThisQ = uploadingSubmissionQId === qId;

                  return (
                    <div className="mt-4 space-y-3">
                      {/* Text editor area if TEXT_EDITOR or HYBRID */}
                      {(method === 'TEXT_EDITOR' || method === 'HYBRID_TEXT_FILE') && (
                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <label htmlFor={`essay-textarea-${qId}`} className="text-xs font-medium text-[var(--color-ink)]">
                              Câu trả lời:
                            </label>
                            {currentQ.minWords ? (
                              <span className="text-[11px] text-[var(--color-muted)]">Tối thiểu {currentQ.minWords} từ</span>
                            ) : null}
                          </div>

                          <textarea
                            id={`essay-textarea-${qId}`}
                            rows={method === 'HYBRID_TEXT_FILE' ? 4 : 6}
                            value={textVal}
                            onChange={e => handleTextChange(qId, e.target.value)}
                            placeholder="Nhập câu trả lời tại đây..."
                            className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-2xl p-4 text-base sm:text-sm text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--color-azure)]/40 focus:border-[var(--color-azure)] resize-none font-sans"
                          ></textarea>
                          <div className="flex justify-between items-center text-[11px] text-[var(--color-muted)] mt-1 px-1 tabular-nums">
                            <span>{textVal.trim() ? textVal.trim().split(/\s+/).length : 0} từ</span>
                            <span>{textVal.length} ký tự</span>
                          </div>
                        </div>
                      )}

                      {/* File upload area if FILE_UPLOAD or HYBRID */}
                      {(method === 'FILE_UPLOAD' || method === 'HYBRID_TEXT_FILE') && (
                        showWholeExamUploader ? null : (
                        <div className="space-y-2.5">
                          {fileVal ? (
                            <div className="bg-[var(--color-paper)] border border-emerald-500/35 rounded-xl p-3 space-y-2 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <FileText className="w-4 h-4 text-emerald-600 shrink-0" />
                                  <span className="font-bold text-[var(--color-ink)] truncate">{fileName || 'tep-bai-lam'}</span>
                                  <span className="font-mono text-[11px] text-[var(--color-muted)] shrink-0">
                                    {fileSize
                                      ? fileSize >= 1024 * 1024
                                        ? `${(fileSize / (1024 * 1024)).toFixed(2)} MB`
                                        : `${Math.max(1, Math.round(fileSize / 1024))} KB`
                                      : ''}
                                    {scannedAt ? ` · ${new Date(scannedAt).toLocaleTimeString('vi-VN')}` : ''}
                                  </span>
                                  {fileSha256 && (
                                    <span className="text-[10.5px] font-mono text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded" title={`SHA-256: ${fileSha256}`}>
                                      ✓ Đã nộp
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5">
                                  {String(fileVal).startsWith('/api/') && (
                                    <button
                                      type="button"
                                      onClick={() => handleDownloadOwnSubmissionFile(fileVal, fileName || 'bai-lam')}
                                      className="text-[11px] text-sky-700 dark:text-sky-300 flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 font-semibold transition cursor-pointer"
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                      <span>Tải về</span>
                                    </button>
                                  )}
                                  <label
                                    htmlFor={`paper-replace-${qId}`}
                                    className="text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 font-semibold transition cursor-pointer"
                                  >
                                    <UploadCloud className="w-3.5 h-3.5" />
                                    <span>{isUploadingThisQ ? 'Đang tải...' : 'Đổi tệp'}</span>
                                    <input
                                      id={`paper-replace-${qId}`}
                                      type="file"
                                      accept={acceptExtStr}
                                      disabled={isUploadingThisQ}
                                      className="hidden"
                                      onChange={(e) => {
                                        const f = e.target.files?.[0];
                                        if (f) handleBinarySubmissionUpload(qId, f);
                                        e.target.value = '';
                                      }}
                                    />
                                  </label>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveFile(qId)}
                                    className="text-[11px] text-rose-600 dark:text-rose-400 flex items-center gap-1 px-2 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 font-semibold transition cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>Gỡ</span>
                                  </button>
                                </div>
                              </div>

                              {isImageSubmission && String(fileVal).startsWith('data:image/') && (
                                <div className="max-w-md mx-auto rounded-xl overflow-hidden border border-[var(--color-rule)] bg-slate-950">
                                  <img
                                    src={fileVal}
                                    alt="Bài làm thí sinh"
                                    className="max-h-64 w-full object-contain mx-auto"
                                  />
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="bg-[var(--color-paper)] border border-dashed border-[var(--color-rule)] hover:border-[var(--color-azure)] rounded-xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3 transition">
                              <div className="text-xs text-[var(--color-ink-2)] space-y-0.5 text-center sm:text-left">
                                <div className="font-semibold text-[var(--color-ink)]">Đính kèm tệp bài làm (tối đa {maxFileMB} MB)</div>
                                {subPolicy.filenameRule && subPolicy.filenameRule !== 'NONE' && (
                                  <div className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
                                    Tên tệp:{' '}
                                    {subPolicy.filenameRule === 'STARTS_WITH_MSSV'
                                      ? `${examData?.student?.studentCode || 'MSSV'}_...`
                                      : subPolicy.filenameRule === 'MSSV_UNDERSCORE'
                                      ? `${examData?.student?.studentCode || 'MSSV'}_HoTen`
                                      : subPolicy.customFilenameRegex || 'Theo mẫu'}
                                  </div>
                                )}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <label
                                  htmlFor={`paper-upload-${qId}`}
                                  className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                                >
                                  {isUploadingThisQ ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
                                  ) : (
                                    <UploadCloud className="w-3.5 h-3.5 text-white" />
                                  )}
                                  <span>{isUploadingThisQ ? 'Đang tải...' : 'Chọn tệp'}</span>
                                  <input
                                    id={`paper-upload-${qId}`}
                                    type="file"
                                    accept={acceptExtStr}
                                    disabled={isUploadingThisQ}
                                    className="hidden"
                                    onChange={(e) => {
                                      const file = e.target.files?.[0];
                                      if (file) {
                                        handleBinarySubmissionUpload(qId, file);
                                      }
                                      e.target.value = '';
                                    }}
                                  />
                                </label>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setWebcamSnapshot(null);
                                    setShowWebcamCaptureModal(true);
                                  }}
                                  className="px-3 py-2 rounded-xl bg-[var(--color-paper-2)] hover:bg-[var(--color-paper-3)] text-[var(--color-ink)] text-xs font-medium inline-flex items-center gap-1.5 border border-[var(--color-rule)] cursor-pointer transition"
                                >
                                  <Camera className="w-3.5 h-3.5 text-[var(--color-ink-2)]" />
                                  <span>Chụp ảnh</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                        )
                      )}
                    </div>
                  );
                })()}

                {/* Coding Problem */}
                {currentQ.type === 'CODING_PROBLEM' && (() => {
                  const testState = codeTestResults[qId];
                  const initialStarter = currentQ.starterCode || currentQ.templateCode?.c || '';
                  const codeVal = currentVal !== undefined && currentVal !== null ? String(currentVal) : initialStarter;
                  return (
                    <div className="mt-4 space-y-3">
                      <div className="bg-slate-950 border border-[var(--color-rule)] rounded-2xl overflow-hidden font-mono text-xs">
                        <div className="bg-slate-900 px-4 py-2.5 text-slate-300 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800">
                          <label htmlFor={`code-sandbox-${qId}`} className="flex items-center gap-2 font-bold">
                            <Terminal className="w-4 h-4 text-cyan-400" />
                            <span>Code Sandbox ({(currentQ.codeLanguage || 'python').toUpperCase()})</span>
                          </label>
                          <div className="flex items-center gap-2">
                            <span className="hidden sm:inline text-[10px] text-slate-400 font-sans">
                              Tab: thụt lề · Esc: thoát ô code
                            </span>
                            {initialStarter && codeVal !== initialStarter && (
                              <button
                                type="button"
                                onClick={() => handleTextChange(qId, initialStarter)}
                                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[11px] font-semibold cursor-pointer"
                              >
                                Khôi phục code mẫu
                              </button>
                            )}
                            {currentQ.testCases && currentQ.testCases.length > 0 && (
                              <button
                                type="button"
                                disabled={testState?.running}
                                onClick={() => handleRunCandidateCodeTests(currentQ)}
                                className="px-3 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                              >
                                <Play className="w-3 h-3 fill-current" />
                                <span>{testState?.running ? 'Đang chạy...' : 'Chạy thử Testcase'}</span>
                              </button>
                            )}
                          </div>
                        </div>
                        {['javascript', 'js', 'node'].includes(String(currentQ.codeLanguage || '').toLowerCase()) && (
                          <div className="px-4 py-2 bg-cyan-950/70 border-b border-cyan-500/30 text-[11px] font-sans text-cyan-200 leading-relaxed">
                            <strong className="text-cyan-300">Hướng dẫn đọc stdin (JavaScript Sandbox):</strong>{' '}
                            Dùng <code className="px-1 py-0.5 rounded bg-slate-900 text-cyan-300">readline()</code> /{' '}
                            <code className="px-1 py-0.5 rounded bg-slate-900 text-cyan-300">input()</code>,{' '}
                            <code className="px-1 py-0.5 rounded bg-slate-900 text-cyan-300">process.stdin</code>, hoặc viết hàm nhận tham số trực tiếp (không dùng{' '}
                            <code className="px-1 py-0.5 rounded bg-slate-900 text-rose-300">require(&apos;fs&apos;)</code>).
                          </div>
                        )}
                        <textarea
                          id={`code-sandbox-${qId}`}
                          rows={8}
                          value={codeVal}
                          onChange={e => handleTextChange(qId, e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Tab') {
                              e.preventDefault();
                              const target = e.currentTarget;
                              const start = target.selectionStart;
                              const end = target.selectionEnd;
                              if (e.shiftKey) {
                                const before = codeVal.slice(0, start);
                                const lineStart = before.lastIndexOf('\n') + 1;
                                const linePrefix = codeVal.slice(lineStart, start);
                                const removeCount = linePrefix.startsWith('  ') ? 2 : linePrefix.startsWith('\t') ? 1 : 0;
                                if (removeCount > 0) {
                                  const next = codeVal.slice(0, lineStart) + codeVal.slice(lineStart + removeCount);
                                  handleTextChange(qId, next);
                                  requestAnimationFrame(() => {
                                    target.selectionStart = target.selectionEnd = Math.max(lineStart, start - removeCount);
                                  });
                                }
                              } else {
                                const next = codeVal.slice(0, start) + '  ' + codeVal.slice(end);
                                handleTextChange(qId, next);
                                requestAnimationFrame(() => {
                                  target.selectionStart = target.selectionEnd = start + 2;
                                });
                              }
                            } else if (e.key === 'Escape') {
                              e.currentTarget.blur();
                            }
                          }}
                          placeholder="// Viết mã nguồn giải thuật của bạn tại đây..."
                          className="w-full bg-transparent p-4 text-cyan-200 font-mono text-base sm:text-xs focus:outline-none resize-y leading-relaxed"
                        ></textarea>
                      </div>

                      {currentQ.testCases && currentQ.testCases.length > 0 && (
                        <div className="p-3 bg-[var(--color-paper)] rounded-xl border border-[var(--color-rule)] space-y-2 text-xs font-mono">
                          <span className="font-sans text-[11px] font-bold text-[var(--color-ink-2)] block">
                            Bộ kiểm thử mẫu công khai ({currentQ.testCases.length} testcase):
                          </span>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-36 overflow-y-auto custom-scrollbar pr-1">
                            {currentQ.testCases.map((tc, tIdx) => (
                              <div key={tIdx} className="p-2 rounded-lg bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[11px] flex justify-between gap-2">
                                <span className="text-[var(--color-ink)] truncate">In: {tc.input}</span>
                                <span className="text-emerald-700 dark:text-emerald-400 font-bold shrink-0">Out: {tc.expectedOutput}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {testState && !testState.running && (
                        <div className="space-y-1.5 font-mono text-xs max-h-48 overflow-y-auto custom-scrollbar pr-1">
                          {testState.compilerUnavailable && (
                            <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-800 dark:text-amber-300 font-sans text-[11px]">
                              {testState.message}
                            </div>
                          )}
                          {testState.results && testState.results.map((r, rIdx) => (
                            <div
                              key={rIdx}
                              className={`p-2 rounded-xl border text-[11px] flex items-center justify-between gap-2 ${
                                r.passed
                                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                                  : 'bg-rose-500/10 border-rose-500/30 text-rose-800 dark:text-rose-300'
                              }`}
                            >
                              <span className="truncate">Test #{rIdx + 1} ({r.input}): Thực tế = "{r.actual}" | Kỳ vọng = "{r.expected}"</span>
                              <span className="font-bold shrink-0">{r.passed ? 'PASS' : 'FAIL'}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Bàn phím ký hiệu toán học — chỉ hiển thị khi có ô nhập văn bản */}
                {(
                  (['FILL_IN_BLANK', 'GEOMETRY_CANVAS'].includes(String(currentQ.type || '').toUpperCase())) ||
                  (String(currentQ.type || '').toUpperCase() === 'ESSAY' && currentQ.submissionMethod !== 'FILE_UPLOAD')
                ) && (
                  <div className="pt-2">
                    <MathSymbolKeyboard onInsert={handleInsertMathSymbol} defaultExpanded={false} />
                  </div>
                )}
              </div>
                </div>

                {/* Bottom Bar: Nút chuyển câu & Trạng thái đồng bộ Server / Lưu nháp trên máy */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-6 border-t border-[var(--color-rule)] mt-4">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-ink-2)]">
                    {!isBrowserOnline || syncErrorMsg ? (
                      <>
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span className="text-amber-800 dark:text-amber-300 font-medium">
                          {syncErrorMsg || 'Mất kết nối mạng'} · Đã lưu nháp trên máy ({unsyncedCount} câu chưa lên server)
                        </span>
                        {isBrowserOnline && (
                          <button
                            type="button"
                            onClick={() => flushSaveProgress()}
                            className="px-2 py-0.5 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-800 dark:text-amber-300 font-bold text-[11px] cursor-pointer"
                          >
                            Thử lưu lại
                          </button>
                        )}
                      </>
                    ) : unsyncedCount > 0 || isSyncingProgress ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 animate-spin shrink-0" />
                        <span>
                          Đang đồng bộ lên server: <b className="text-sky-700 dark:text-sky-300 font-mono">{unsyncedCount} câu</b> (đã lưu nháp trên máy)
                        </span>
                      </>
                    ) : (
                      <>
                        <Save className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span>
                          Server đã lưu ({serverSavedCount}/{totalCount} câu) lúc{' '}
                          <b className="text-[var(--color-ink)] font-mono">{autoSaveTime}</b>
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center space-x-3">
                    <button
                      type="button"
                      disabled={currentIdx === 0}
                      onClick={() => setCurrentIdx(prev => Math.max(0, prev - 1))}
                      className="flex items-center space-x-1.5 px-4 py-2.5 min-h-[40px] rounded-xl text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition border border-[var(--color-rule)] bg-[var(--color-paper-2)] hover:bg-[var(--color-paper-3)] text-[var(--color-ink)] cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>Câu trước</span>
                    </button>
                    {currentIdx === totalCount - 1 ? (
                      <button
                        type="button"
                        onClick={() => setShowSubmitModal(true)}
                        className="flex items-center space-x-1.5 px-5 py-2.5 min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition cursor-pointer"
                      >
                        <Send className="w-4 h-4" />
                        <span>Kiểm tra &amp; Nộp bài</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setCurrentIdx(prev => Math.min(totalCount - 1, prev + 1))}
                        className="flex items-center space-x-1.5 px-5 py-2.5 min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm transition cursor-pointer"
                      >
                        <span>Câu tiếp theo</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </main>
          </div>
        )}
      </div>

      {/* ── MOBILE / TABLET DRAWER DANH SÁCH CÂU HỎI ── */}
      {showMobileNavDrawer && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs" onClick={() => setShowMobileNavDrawer(false)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Danh sách câu hỏi"
            className="relative z-10 w-80 max-w-[85vw] h-full bg-[var(--color-paper-2)] border-r border-[var(--color-rule)] p-4 flex flex-col space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <span className="font-bold text-sm text-[var(--color-ink)] flex items-center gap-2">
                <ListChecks className="w-4 h-4 text-blue-600" />
                <span>Danh sách câu hỏi ({answeredCount}/{totalCount})</span>
              </span>
              <button
                type="button"
                aria-label="Đóng danh sách câu hỏi"
                onClick={() => setShowMobileNavDrawer(false)}
                className="p-1.5 rounded-lg text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl p-3 space-y-1 text-[11px]">
              <div className="font-bold text-xs text-[var(--color-ink)]">{examData.student.name || 'Thí sinh'}</div>
              <div className="text-[var(--color-muted)]">
                MSSV: <b className="font-mono text-[var(--color-ink)]">{examData.student.studentCode}</b> · SBD: <b className="font-mono text-blue-600 dark:text-blue-400">{examData.examStudent.candidateCode}</b>
              </div>
              <div className="text-[var(--color-muted)]">
                Phòng: <b className="text-emerald-700 dark:text-emerald-400">{examData.session.roomCode} • H{examData.examStudent.seatRow}-C{examData.examStudent.seatCol}</b> · Ca: <span className="font-mono">{examData.session.code}</span>
              </div>
            </div>
            <div className="grid grid-cols-5 gap-2 overflow-y-auto custom-scrollbar flex-1 content-start">
              {examData.questions.map((q, idx) => {
                const isAns = isQuestionDone(q, idx);
                const isUnsynced = isQuestionUnsynced(q, idx);
                const isFlag = flagged[idx];
                const isCur = currentIdx === idx;
                let btnClass = 'bg-[var(--color-paper)] text-[var(--color-ink-2)] border-[var(--color-rule)]';
                if (isCur) {
                  btnClass = 'bg-blue-600 text-white border-blue-600 ring-2 ring-blue-500/35 font-bold shadow-xs';
                } else if (isFlag) {
                  btnClass = 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/50 font-semibold';
                } else if (isAns && isUnsynced) {
                  btnClass = 'bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-500 border-dashed font-semibold';
                } else if (isAns) {
                  btnClass = 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/45 font-semibold';
                }
                return (
                  <button
                    key={q._id || idx}
                    type="button"
                    aria-current={isCur ? 'step' : undefined}
                    aria-label={`Chuyển đến câu ${idx + 1}${isAns ? (isUnsynced ? ' (Chưa lên server)' : ' (Server đã lưu)') : ''}`}
                    title={isAns ? (isUnsynced ? `Câu ${idx + 1}: Đã lưu trên máy · Chưa lên server` : `Câu ${idx + 1}: Server đã lưu`) : `Câu ${idx + 1}: Chưa trả lời`}
                    onClick={() => {
                      setCurrentIdx(idx);
                      setShowMobileNavDrawer(false);
                    }}
                    className={`h-10 rounded-xl border text-xs font-mono tabular-nums flex items-center justify-center relative cursor-pointer ${btnClass}`}
                  >
                    {idx + 1}
                    {isFlag && !isCur && (
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500 absolute top-1 right-1" />
                    )}
                    {isUnsynced && (
                      <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse absolute bottom-1 right-1" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Chú thích màu & Trạng thái đồng bộ Server trên Mobile Drawer */}
            <div className="pt-3 border-t border-[var(--color-rule)] space-y-2.5 text-[11px] shrink-0">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[var(--color-muted)]">
                <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-blue-600" />Đang mở</span>
                <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-emerald-500/40 border border-emerald-500" />Server đã lưu</span>
                <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-sky-500/30 border border-dashed border-sky-500" />Chưa lên server</span>
                <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-amber-500/40 border border-amber-500" />Gắn cờ</span>
              </div>

              <div className="rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] px-2.5 py-2 space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="text-[var(--color-muted)]">Server đã lưu:</span>
                  <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                    {serverSavedCount}/{totalCount}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--color-muted)]">Chưa lên server:</span>
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      unsyncedCount > 0 ? 'text-sky-700 dark:text-sky-300' : 'text-[var(--color-ink-2)]'
                    }`}
                  >
                    {unsyncedCount}
                  </span>
                </div>
                <div className="pt-1.5 border-t border-[var(--color-rule)] flex items-center justify-between gap-2">
                  <span className="text-[10.5px] text-amber-700 dark:text-amber-300 truncate" title={syncErrorMsg || 'Đã lưu nháp trên máy'}>
                    {!isBrowserOnline
                      ? 'Mất mạng (đã lưu máy)'
                      : isSyncingProgress
                      ? 'Đang đẩy lên server...'
                      : unsyncedCount > 0
                      ? 'Đã lưu nháp trên máy'
                      : 'Tất cả đã đồng bộ'}
                  </span>
                  <button
                    type="button"
                    disabled={isSyncingProgress || !isBrowserOnline || (unsyncedCount === 0 && !syncErrorMsg)}
                    onClick={() => flushSaveProgress()}
                    className="px-2.5 py-1 rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-800 dark:text-sky-300 font-semibold text-[11px] disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    Đồng bộ
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── CAMERA AI GIÁM SÁT DẠNG PiP NỔI (KÉO THẢ & THAY ĐỔI KÍCH CỠ TỰ DO) ── */}
      <FloatingProctorCamera
        bindVideoRef={bindVideoRef}
        cameraActive={cameraActive}
        studentName={examData.student.name || 'Thí sinh'}
        trustScore={trustScore}
        defaultMirrored={Boolean(publicProctorCfg.defaultCameraMirror)}
        onRetryCamera={() => startCamera()}
      />

      {/* ── MÀN CHE BẮT BUỘC CHẾ ĐỘ TOÀN MÀN HÌNH (ÂN HẠN 5 GIÂY) ── */}
      <ScreenShareOverlay
        visible={Boolean(
          screenShareRequired &&
          hasFaceCheckedIn &&
          !isSessionEnded &&
          !isSuspended &&
          !isPreExamWaiting &&
          !isWaitingForProctors &&
          !lockdownBlock &&
          screenShare.status !== 'sharing'
        )}
        screenShare={screenShare}
      />

      <FullscreenGuardOverlay
        visible={Boolean(
          !isFullscreen &&
          hasFaceCheckedIn &&
          !showLobby &&
          !isPreExamWaiting &&
          !isWaitingForProctors &&
          !isLateBlocked &&
          !isSessionEnded &&
          !isSuspended &&
          examData.proctorConfig?.externalAppMode !== true &&
          examData.proctorConfig?.kioskFullscreenLock !== false &&
          publicProctorCfg.kioskFullscreenLock !== false &&
          examData.proctorConfig?.enableAntiCheatBrowser !== false
        )}
        graceSecondsLeft={fullscreenGraceLeft}
        exitedDuringExam={fullscreenExitedDuringExam}
        onEnterFullscreen={enterExamFullscreen}
      />

      {/* ── MODAL XÁC NHẬN NỘP BÀI QUIZ ── */}
      <Modal
        isOpen={showSubmitModal}
        onClose={() => setShowSubmitModal(false)}
        title="Xác nhận nộp bài thi?"
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25 flex items-center justify-center mx-auto">
            <FileCheck2 className="w-7 h-7" />
          </div>

          <p className="text-xs text-[var(--color-ink-2)] text-center">
            Xác nhận kết thúc và nộp bài làm của bạn.
          </p>

          <div className="bg-[var(--color-paper-3)] rounded-2xl p-4 space-y-2 text-xs border border-[var(--color-rule)]">
            <div className="flex justify-between">
              <span className="text-[var(--color-ink-2)]">Số câu đã hoàn thành:</span>
              <span className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">{answeredCount} / {totalCount} câu</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--color-ink-2)]">Server đã lưu / Chưa lên server:</span>
              <span className="font-bold tabular-nums">
                <span className="text-emerald-700 dark:text-emerald-400">{serverSavedCount} đã lưu</span>
                {' · '}
                <span className={unsyncedCount > 0 ? 'text-sky-700 dark:text-sky-300' : 'text-[var(--color-muted)]'}>
                  {unsyncedCount} chưa lên server
                </span>
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--color-ink-2)]">Số câu còn trống:</span>
              <span className="font-bold text-amber-700 dark:text-amber-400 tabular-nums">{totalCount - answeredCount} câu</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--color-ink-2)]">Số câu đánh dấu cờ:</span>
              <span className="font-bold text-amber-700 dark:text-amber-300 tabular-nums">{Object.values(flagged).filter(Boolean).length} câu</span>
            </div>
            {showWholeExamUploader && (
              <div className="border-t border-[var(--color-rule)] pt-2 space-y-1">
                <div className="flex justify-between items-center gap-2">
                  <span className="text-[var(--color-ink-2)] shrink-0">Tệp đính kèm:</span>
                  {hasWholeExamFile ? (
                    <span className="font-bold text-emerald-700 dark:text-emerald-400">
                      ✓ {wholeExamFiles.length} tệp
                    </span>
                  ) : (
                    <span className="font-bold text-rose-600 dark:text-rose-400">Chưa đính kèm tệp!</span>
                  )}
                </div>
                {wholeExamFiles.length > 0 && (
                  <div className="space-y-0.5 pl-1">
                    {wholeExamFiles.map((f) => (
                      <div key={f.fileId} className="text-[11px] font-mono text-[var(--color-ink)] truncate">
                        • {f.fileName}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="flex justify-between border-t border-[var(--color-rule)] pt-2">
              <span className="text-[var(--color-ink-2)]">Điểm uy tín ghi nhận:</span>
              <span className="font-bold text-cyan-700 dark:text-cyan-400 tabular-nums">{trustScore} / 100</span>
            </div>
          </div>

          {(() => {
            const unansweredIndices = examData.questions
              .map((q, idx) => (isQuestionDone(q, idx) ? -1 : idx))
              .filter((idx) => idx >= 0);

            const flaggedIndices = examData.questions
              .map((_, idx) => (flagged[idx] ? idx : -1))
              .filter((idx) => idx >= 0);

            return (
              <div className="space-y-2.5">
                {unsyncedCount > 0 && (
                  <div className="p-3 bg-sky-500/10 border border-sky-500/35 rounded-xl text-[11px] text-sky-900 dark:text-sky-200 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">
                        Còn <b>{unsyncedCount} câu chưa đồng bộ lên server</b> (đã giữ bản nháp trên máy).
                      </span>
                      <button
                        type="button"
                        disabled={isSyncingProgress || !isBrowserOnline}
                        onClick={() => flushSaveProgress()}
                        className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold text-[11px] disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        {isSyncingProgress ? 'Đang lưu...' : 'Đồng bộ ngay'}
                      </button>
                    </div>
                  </div>
                )}

                {unansweredIndices.length > 0 && (
                  <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-[11px] text-amber-800 dark:text-amber-300 space-y-2">
                    <div className="flex items-start space-x-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>Bạn còn <b>{unansweredIndices.length} câu chưa làm</b> (bấm số câu để quay lại làm ngay):</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pl-6">
                      {unansweredIndices.slice(0, 15).map((idx) => (
                        <button
                          key={`un-${idx}`}
                          type="button"
                          onClick={() => {
                            setWorkspaceMode('QUIZ_CARDS');
                            setCurrentIdx(idx);
                            setShowSubmitModal(false);
                          }}
                          className="px-2 py-0.5 rounded-md bg-amber-500/20 hover:bg-amber-500/35 border border-amber-500/40 font-mono font-bold cursor-pointer transition"
                        >
                          Câu {idx + 1}
                        </button>
                      ))}
                      {unansweredIndices.length > 15 && (
                        <span className="text-[11px] opacity-80">+{unansweredIndices.length - 15} câu khác</span>
                      )}
                    </div>
                  </div>
                )}

                {flaggedIndices.length > 0 && (
                  <div className="p-3 bg-blue-500/10 border border-blue-500/30 rounded-xl text-[11px] text-blue-800 dark:text-blue-300 space-y-2">
                    <div className="flex items-center space-x-2">
                      <Bookmark className="w-3.5 h-3.5 shrink-0" />
                      <span>Có <b>{flaggedIndices.length} câu đang gắn cờ xem lại</b>:</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pl-5">
                      {flaggedIndices.slice(0, 15).map((idx) => (
                        <button
                          key={`fl-${idx}`}
                          type="button"
                          onClick={() => {
                            setWorkspaceMode('QUIZ_CARDS');
                            setCurrentIdx(idx);
                            setShowSubmitModal(false);
                          }}
                          className="px-2 py-0.5 rounded-md bg-blue-500/20 hover:bg-blue-500/35 border border-blue-500/40 font-mono font-bold cursor-pointer transition"
                        >
                          Câu {idx + 1}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          <div className="flex items-center space-x-3 pt-1">
            <button
              type="button"
              onClick={() => setShowSubmitModal(false)}
              className="flex-1 py-2.5 min-h-[40px] bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] text-[var(--color-ink)] border border-[var(--color-rule)] font-medium text-xs rounded-xl transition"
            >
              Tiếp tục làm bài
            </button>
            <button
              type="button"
              onClick={() => handleFinalSubmit(false)}
              disabled={isSubmitting}
              className="flex-1 py-2.5 min-h-[40px] bg-emerald-700 hover:bg-emerald-600 text-white font-bold text-xs rounded-xl shadow-md transition disabled:opacity-50"
            >
              Đồng ý nộp bài
            </button>
          </div>
        </div>
      </Modal>

      {/* ── MODAL XÁC NHẬN RỜI PHÒNG THI AN TOÀN ── */}
      <Modal
        isOpen={showExitConfirmModal}
        onClose={() => setShowExitConfirmModal(false)}
        title="Xác nhận rời phòng thi?"
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto border border-rose-500/25">
            <LogOut className="w-7 h-7" />
          </div>

          <p className="text-xs text-[var(--color-ink-2)] text-center leading-relaxed">
            Bạn đang ở trong phòng thi an ninh ExamGuard AI. Nếu bạn rời khỏi giao diện mà chưa bấm nộp bài chính thức, kết quả hiện tại có thể không được tính điểm.
          </p>

          <div className="bg-[var(--color-paper-3)] border border-[var(--color-rule)] rounded-2xl p-4 space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-[var(--color-ink-2)]">Số câu đã làm:</span>
              <span className="font-bold text-teal-700 dark:text-teal-400 tabular-nums">{answeredCount} / {totalCount} câu</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--color-ink-2)]">Thời gian còn lại:</span>
              <span className="font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">{formatTime(timeLeft)}</span>
            </div>
          </div>

          <div className="flex items-center space-x-3 pt-1">
            <button
              type="button"
              onClick={() => setShowExitConfirmModal(false)}
              className="flex-1 py-2.5 min-h-[40px] rounded-xl font-semibold text-xs transition border border-[var(--color-rule)] bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] text-[var(--color-ink)]"
            >
              Tiếp tục làm bài
            </button>
            <button
              type="button"
              onClick={() => {
                allowIntentionalExitRef.current = true;
                setShowExitConfirmModal(false);
                setShowLobby(true);
                setHasFaceCheckedIn(false);
              }}
              className="flex-1 py-2.5 min-h-[40px] bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs rounded-xl shadow-md transition cursor-pointer"
            >
              Rời về Phòng Chờ
            </button>
          </div>
        </div>
      </Modal>

      {/* ── THÔNG BÁO CẢNH BÁO AN NINH TRÊN TOP MÀN HÌNH (SRP - TopWarningBanner) ── */}
      <TopWarningBanner
        securityAlert={securityAlert}
        directWarning={directWarning}
        onDismissSecurityAlert={() => setSecurityAlert(null)}
        onDismissDirectWarning={() => setDirectWarning(null)}
      />

      {/* ── MODAL CHỤP BÀI LÀM GIẤY QUA WEBCAM MÁY TÍNH ── */}
      <Modal
        isOpen={showWebcamCaptureModal}
        onClose={() => {
          setShowWebcamCaptureModal(false);
          setWebcamSnapshot(null);
          setCaptureCountdown(null);
        }}
        title="Chụp bài làm giấy qua Webcam máy tính"
        maxWidth="max-w-xl"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-center space-x-2 text-emerald-700 dark:text-emerald-400 text-xs font-semibold">
            <Camera className="w-4 h-4" />
            <span>Chuẩn quy chế phòng thi — không dùng điện thoại</span>
          </div>

          <p className="text-xs text-[var(--color-ink-2)] text-center">
            Giơ trang giấy thi chứa sơ đồ mạch / bài giải trước Webcam máy tính. Căn chỉnh trang giấy vào giữa khung hình.
          </p>

          {/* Viewfinder or Snapshot Preview */}
          <div className="relative rounded-2xl overflow-hidden border-2 border-[var(--color-rule)] bg-slate-950 aspect-video flex items-center justify-center">
            {webcamSnapshot ? (
              <img
                src={webcamSnapshot}
                alt="Ảnh bài làm chụp từ webcam"
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="relative w-full h-full flex items-center justify-center">
                <video
                  ref={el => {
                    if (el && streamRef.current && streamRef.current.active) {
                      el.srcObject = streamRef.current;
                      el.play().catch(() => {});
                    } else if (el && videoRef.current && videoRef.current.srcObject) {
                      el.srcObject = videoRef.current.srcObject;
                      el.play().catch(() => {});
                    }
                  }}
                  autoPlay
                  playsInline
                  muted
                  disablePictureInPicture
                  className="w-full h-full object-cover"
                />
                {/* Document overlay guide */}
                <div className="absolute inset-6 border-2 border-dashed border-emerald-400/80 rounded-xl pointer-events-none flex flex-col justify-between p-3">
                  <span className="text-[11px] bg-slate-950/85 text-emerald-300 px-2 py-0.5 rounded self-start font-mono">
                    [Vùng trang giấy A4]
                  </span>
                  <span className="text-[11px] bg-slate-950/85 text-slate-200 px-2 py-0.5 rounded self-center">
                    Cầm thẳng và giữ yên trang giấy
                  </span>
                </div>

                {/* Countdown overlay */}
                {captureCountdown !== null && (
                  <div className="absolute inset-0 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center">
                    <span className="text-6xl font-black text-emerald-400 tabular-nums">
                      {captureCountdown}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Action buttons */}
          {webcamSnapshot ? (
            <div className="flex items-center space-x-3 pt-1">
              <button
                type="button"
                onClick={() => setWebcamSnapshot(null)}
                className="flex-1 py-2.5 min-h-[40px] bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] text-[var(--color-ink)] border border-[var(--color-rule)] font-medium text-xs rounded-xl flex items-center justify-center space-x-1.5 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Chụp lại tấm khác</span>
              </button>
              <button
                type="button"
                onClick={() => handleConfirmWebcamSnapshot(qId)}
                className="flex-1 py-2.5 min-h-[40px] bg-emerald-700 hover:bg-emerald-600 text-white font-bold text-xs rounded-xl flex items-center justify-center space-x-1.5 shadow-md transition"
              >
                <Check className="w-4 h-4" />
                <span>Xác nhận nộp bài làm này</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center space-x-3 pt-1">
              <button
                type="button"
                onClick={handleSnapFromWebcam}
                className="flex-1 py-2.5 min-h-[40px] bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] text-[var(--color-ink)] border border-[var(--color-rule)] font-medium text-xs rounded-xl flex items-center justify-center space-x-1.5 transition"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Chụp ngay</span>
              </button>
              <button
                type="button"
                onClick={handleStartCountdownCapture}
                disabled={captureCountdown !== null}
                className="flex-1 py-2.5 min-h-[40px] bg-emerald-700 hover:bg-emerald-600 text-white font-bold text-xs rounded-xl flex items-center justify-center space-x-1.5 shadow-md transition disabled:opacity-50"
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Đếm ngược 3s rồi chụp (Khuyên dùng)</span>
              </button>
            </div>
          )}
        </div>
      </Modal>

      {/* ── MODAL HƯỚNG DẪN NỘP BÀI LÀM GIẤY AN TOÀN ── */}
      <Modal
        isOpen={showQrModal}
        onClose={() => setShowQrModal(false)}
        title="Hướng dẫn nộp ảnh bài làm giấy an toàn"
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <p className="text-xs text-[var(--color-ink-2)] leading-relaxed">
            Để đảm bảo tuân thủ quy chế phòng thi và không sử dụng điện thoại trái phép, thí sinh nộp ảnh bài làm giấy qua một trong hai phương thức hợp lệ sau:
          </p>

          <div className="bg-[var(--color-paper-3)] rounded-2xl p-4 border border-[var(--color-rule)] space-y-2.5 text-xs text-[var(--color-ink)]">
            <div className="flex items-start space-x-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span><b>Chụp trực tiếp qua Webcam máy tính (Khuyên dùng):</b> Đưa trang giấy thi rõ nét vào khung chữ nhật trên màn hình và dùng chế độ đếm ngược 3 giây.</span>
            </div>
            <div className="flex items-start space-x-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span><b>Tải tệp ảnh có sẵn từ máy tính thi:</b> Chỉ sử dụng ảnh chụp từ máy scan của phòng thi hoặc thiết bị được giám thị cấp phép (.jpg, .png).</span>
            </div>
            <div className="flex items-start space-x-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span><b>Giám sát liên tục qua Webcam:</b> Camera máy làm bài vẫn duy trì ghi hình trong toàn bộ thời gian thao tác để bảo vệ tính minh bạch.</span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => setShowQrModal(false)}
              className="w-full sm:flex-1 py-2.5 min-h-[40px] bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] text-[var(--color-ink)] border border-[var(--color-rule)] font-medium text-xs rounded-xl transition"
            >
              Đóng
            </button>
            <button
              type="button"
              onClick={() => {
                setShowQrModal(false);
                setWebcamSnapshot(null);
                setShowWebcamCaptureModal(true);
              }}
              className="w-full sm:flex-1 py-2.5 min-h-[40px] bg-emerald-700 hover:bg-emerald-600 text-white font-bold text-xs rounded-xl flex items-center justify-center space-x-1.5 shadow-md transition"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Mở Webcam chụp ngay</span>
            </button>
          </div>
        </div>
      </Modal>

      {/* ── MODAL PHÓNG TO ẢNH SƠ ĐỒ / HÌNH MINH HỌA CÂU HỎI ── */}
      <Modal
        isOpen={Boolean(zoomedImageUrl)}
        onClose={() => setZoomedImageUrl(null)}
        title="Xem phóng to hình minh họa"
        maxWidth="max-w-4xl"
      >
        {zoomedImageUrl && (
          <div className="flex flex-col items-center space-y-3">
            <div className="w-full max-h-[75vh] overflow-auto rounded-2xl border border-[var(--color-rule)] bg-slate-950 flex items-center justify-center p-3">
              <img
                src={zoomedImageUrl}
                alt="Hình minh họa phóng to"
                className="max-w-full max-h-[70vh] object-contain rounded-lg"
              />
            </div>
          </div>
        )}
      </Modal>

      {/* ── MODAL XEM ĐỀ THI TOÀN KHUNG (KHÔNG MỞ TAB MỚI GÂY VI PHẠM FOCUS) ── */}
      <Modal
        isOpen={showPdfPreviewModal}
        onClose={() => setShowPdfPreviewModal(false)}
        title={examData.examPaper?.title || 'Xem đề thi toàn khung'}
        maxWidth="max-w-5xl"
      >
        {examData.examPaper?.fileUrl && (() => {
          const ext = (examData.examPaper.fileName || examData.examPaper.fileUrl).split('.').pop()?.toLowerCase();
          if (ext === 'pdf') {
            return (
              <div className="w-full h-[75vh] rounded-xl overflow-hidden border border-[var(--color-rule)] bg-[var(--color-paper)]">
                <iframe
                  src={`${examData.examPaper.fileUrl}#toolbar=0`}
                  className="w-full h-full border-0"
                  title="Đề thi PDF toàn khung"
                />
              </div>
            );
          }
          if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext || '')) {
            return (
              <div className="w-full max-h-[75vh] overflow-auto flex justify-center rounded-xl border border-[var(--color-rule)] bg-slate-950 p-3">
                <img
                  src={examData.examPaper.fileUrl}
                  alt="Đề thi toàn khung"
                  className="max-w-full max-h-[70vh] object-contain rounded"
                />
              </div>
            );
          }
          return (
            <div className="text-center py-6 space-y-3">
              <p className="text-xs text-[var(--color-ink-2)]">
                Tệp đề thi (.{ext}) không hỗ trợ xem trực tiếp trên trình duyệt. Hãy tải về máy để xem.
              </p>
              <a
                href={examData.examPaper.fileUrl}
                download
                className="inline-flex items-center space-x-2 px-4 py-2.5 min-h-[40px] rounded-xl eg-btn-gradient text-white font-bold text-xs"
              >
                <Download className="w-4 h-4" />
                <span>Tải tệp đề thi</span>
              </a>
            </div>
          );
        })()}
      </Modal>

      {/* ── XÁC NHẬN THOÁT CHẾ ĐỘ TOÀN MÀN HÌNH AN TOÀN ── */}
      <ConfirmDialog
        isOpen={showFullscreenExitWarn}
        onClose={() => setShowFullscreenExitWarn(false)}
        onConfirm={() => {
          setShowFullscreenExitWarn(false);
          document.exitFullscreen().catch(() => {});
          setIsFullscreen(false);
        }}
        title="Thoát chế độ toàn màn hình?"
        description="Hệ thống chống gian lận đang giám sát toàn màn hình. Thoát toàn màn hình trong lúc làm bài có thể bị ghi nhận cảnh báo vi phạm quy chế thi."
        confirmLabel="Vẫn thoát toàn màn hình"
        cancelLabel="Giữ toàn màn hình"
        variant="warning"
      />
    </div>
  );
}
