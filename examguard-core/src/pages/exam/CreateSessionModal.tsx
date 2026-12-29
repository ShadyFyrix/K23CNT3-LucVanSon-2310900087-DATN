import React, { useState, useEffect, useMemo } from 'react';
import {
  Plus,
  Calendar,
  Clock,
  Building2,
  FileText,
  UserCheck,
  Shield,
  Laptop,
  Monitor,
  Globe,
  RefreshCw,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Users,
  Upload,
  Download,
  Edit3,
  Copy
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { apiClient } from '../../api/apiClient';
import { Modal } from '../../components/Modal';

interface CreateSessionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: () => void;
  initialRoomId?: string;
  initialStartTime?: string;
  editSession?: any | null;
  duplicateFromSession?: any | null;
}

const STAFF_ROLES = new Set([
  'admin',
  'superadmin',
  'system_admin',
  'administrator',
  'teacher',
  'lecturer',
  'giang_vien',
  'proctor',
  'giam_thi',
  'staff',
  'academic',
  'academic_staff',
  'inspector',
  'thanh_tra',
  'dean',
  'department_head',
  'truong_khoa',
]);

function extractUserRoleNames(user: any): string[] {
  const names: string[] = [];
  if (typeof user?.role === 'string') names.push(user.role);
  if (user?.role?.name) names.push(user.role.name);
  if (typeof user?.roleName === 'string') names.push(user.roleName);
  if (Array.isArray(user?.roles)) {
    for (const r of user.roles) {
      if (typeof r === 'string') names.push(r);
      else if (r?.name) names.push(r.name);
    }
  }
  return names.map((s) => String(s).trim().toLowerCase()).filter(Boolean);
}

function isStaffUser(user: any): boolean {
  const roles = extractUserRoleNames(user);
  if (roles.length === 0) return false;
  if (roles.every((r) => r === 'student' || r === 'sinh_vien')) return false;
  return roles.some((r) => STAFF_ROLES.has(r));
}

function toLocalDateTimeInput(input?: string | Date | null): string {
  if (!input) return '';
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

function countRoomDisabledSeats(room: any): number {
  if (!room) return 0;
  const set = new Set<string>();
  const addKey = (raw: any) => {
    const m = String(raw || '').trim().toUpperCase().match(/^[RH]?(\d+)\s*[-_:,C]\s*C?(\d+)$/i);
    if (m) set.add(`${Number(m[1])}-${Number(m[2])}`);
  };
  (room.layoutConfig?.disabledSeats || []).forEach(addKey);
  (room.disabledSeats || []).forEach(addKey);
  (room.customSeats || []).forEach((cs: any) => {
    if (String(cs?.status || '').toUpperCase() === 'DISABLED') {
      if (cs.row && cs.col) set.add(`${Number(cs.row)}-${Number(cs.col)}`);
      else addKey(cs.id || cs.label);
    }
  });
  return set.size;
}

export function CreateSessionModal({
  isOpen,
  onClose,
  onCreated,
  initialRoomId,
  initialStartTime,
  editSession = null,
  duplicateFromSession = null,
}: CreateSessionModalProps) {
  const isEditMode = Boolean(editSession?._id);
  const isOngoingEdit = isEditMode && (editSession?.status === 'IN_PROGRESS' || editSession?.status === 'CHECKING_IN');

  const [loading, setLoading] = useState(false);
  const [fetchingData, setFetchingData] = useState(false);

  // Danh mục dữ liệu
  const [courses, setCourses] = useState<any[]>([]);
  const [papers, setPapers] = useState<any[]>([]);
  const [rooms, setRooms] = useState<any[]>([]);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [classes, setClasses] = useState<any[]>([]);

  // Form State
  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [selectedSubject, setSelectedSubject] = useState('');
  const [selectedPaper, setSelectedPaper] = useState('');
  const [showAllPapers, setShowAllPapers] = useState(false);
  const [selectedRoom, setSelectedRoom] = useState(initialRoomId || '');
  const [startTime, setStartTime] = useState(initialStartTime || '');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [examType, setExamType] = useState<'LAB_PC' | 'BYOD_LAPTOP' | 'ONLINE_EXAM' | 'ONLINE_QUIZ'>('LAB_PC');
  const [proctor1, setProctor1] = useState('');
  const [proctor2, setProctor2] = useState('');
  const [inspector, setInspector] = useState('');
  const [showProctorConfig, setShowProctorConfig] = useState(false);
  const [proctorConfig, setProctorConfig] = useState({
    enableFaceCheckIn: true,
    enableContinuousFaceVerify: true,
    enableHeadPoseTracking: true,
    enableFaceOcclusionCheck: true,
    enableEyeGazeTracking: true,
    enableLivenessCheck: true,
    enableYoloForWebcam: false,
    enableCctvSurveillance: true,
    enableStaffWhitelist: true,
    enableMultipleFacesFilter: true,
    enableAntiCheatBrowser: true,
    allowInternalCopyPaste: true,
    enableWindowBlurCheck: true,
    kioskFullscreenLock: true,
    tabLeaveLimit: 3,
    externalAppMode: false,
    requireSebLockdown: false,
    sebConfigKeys: [] as string[],
    sebBrowserExamKeys: [] as string[],
    requireScreenShare: false,
    screenSnapshotIntervalSec: 20,
    requireProcessAgent: false,
    allowedExternalApps: [] as string[],
    prohibitedExternalApps: [] as string[],
    allowedWebDomains: [] as string[],
    submissionPolicy: {
      uploadScope: 'PER_QUESTION' as 'PER_QUESTION' | 'WHOLE_EXAM',
      maxFileSizeMB: 50,
      allowedExtensions: [] as string[],
      filenameRule: 'NONE' as 'NONE' | 'STARTS_WITH_MSSV' | 'MSSV_UNDERSCORE' | 'CUSTOM_REGEX',
      customFilenameRegex: '',
      strictFilenameRule: false,
      rejectBuildJunkInZip: false,
    },
    enableEarlyEntryLimit: true,
    earlyCheckInMinutes: 30,
    enableLateLock15m: true,
    lateLockMinutes: 15,
    webcamCaptureFps: 15,
    proctorLiveFeedFps: 2,
    cctvAiTargetFps: 3,
  });
  const [allowedAppsInput, setAllowedAppsInput] = useState('');
  const [prohibitedAppsInput, setProhibitedAppsInput] = useState('');
  const [allowedDomainsInput, setAllowedDomainsInput] = useState('');
  const [allowedExtInput, setAllowedExtInput] = useState('');
  const [sebConfigKeysInput, setSebConfigKeysInput] = useState('');
  const [sebBekInput, setSebBekInput] = useState('');

  // Kiểm tra xung đột lịch thi real-time
  const [conflicts, setConflicts] = useState<any[]>([]);
  const [checkingConflicts, setCheckingConflicts] = useState(false);

  // Xếp nhanh thí sinh ngay khi tạo mới (Chọn lớp hoặc Nhập file)
  const [assignMode, setAssignMode] = useState<'NONE' | 'CLASS' | 'FILE'>('NONE');
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);
  const [parsingFile, setParsingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileParseResult, setFileParseResult] = useState<any | null>(null);

  const generateSessionCode = (roomCode?: string) => {
    const d = new Date();
    const dateStr = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const rand = Math.floor(100 + Math.random() * 900);
    return `CA-${dateStr}-${roomCode || 'THI'}-${rand}`;
  };

  const applyDefaultProctorConfig = (newType: 'LAB_PC' | 'BYOD_LAPTOP' | 'ONLINE_EXAM' | 'ONLINE_QUIZ') => {
    const timingAndFpsDefaults = {
      earlyCheckInMinutes: 30,
      lateLockMinutes: 15,
      webcamCaptureFps: 15,
      proctorLiveFeedFps: 2,
      cctvAiTargetFps: 3,
      kioskFullscreenLock: newType !== 'ONLINE_QUIZ',
      tabLeaveLimit: newType === 'ONLINE_QUIZ' ? 0 : 3,
      externalAppMode: false,
      requireSebLockdown: false,
      sebConfigKeys: [] as string[],
      sebBrowserExamKeys: [] as string[],
      requireScreenShare: false,
      screenSnapshotIntervalSec: 20,
      requireProcessAgent: false,
      allowedExternalApps: [] as string[],
      prohibitedExternalApps: [] as string[],
      allowedWebDomains: [] as string[],
      submissionPolicy: {
        uploadScope: 'PER_QUESTION' as 'PER_QUESTION' | 'WHOLE_EXAM',
        maxFileSizeMB: 50,
        allowedExtensions: [] as string[],
        filenameRule: 'NONE' as 'NONE' | 'STARTS_WITH_MSSV' | 'MSSV_UNDERSCORE' | 'CUSTOM_REGEX',
        customFilenameRegex: '',
        strictFilenameRule: false,
        rejectBuildJunkInZip: false,
      },
    };
    if (newType === 'ONLINE_EXAM') {
      return {
        enableFaceCheckIn: true,
        enableContinuousFaceVerify: true,
        enableHeadPoseTracking: true,
        enableFaceOcclusionCheck: true,
        enableEyeGazeTracking: true,
        enableLivenessCheck: true,
        enableYoloForWebcam: false,
        enableCctvSurveillance: false,
        enableStaffWhitelist: false,
        enableMultipleFacesFilter: true,
        enableAntiCheatBrowser: true,
        allowInternalCopyPaste: true,
        enableWindowBlurCheck: true,
        enableEarlyEntryLimit: true,
        enableLateLock15m: true,
        ...timingAndFpsDefaults,
      };
    }
    if (newType === 'ONLINE_QUIZ') {
      return {
        enableFaceCheckIn: false,
        enableContinuousFaceVerify: false,
        enableHeadPoseTracking: false,
        enableFaceOcclusionCheck: false,
        enableEyeGazeTracking: false,
        enableLivenessCheck: false,
        enableYoloForWebcam: false,
        enableCctvSurveillance: false,
        enableStaffWhitelist: false,
        enableMultipleFacesFilter: false,
        enableAntiCheatBrowser: true,
        allowInternalCopyPaste: true,
        enableWindowBlurCheck: false,
        enableEarlyEntryLimit: false,
        enableLateLock15m: false,
        ...timingAndFpsDefaults,
      };
    }
    return {
      enableFaceCheckIn: true,
      enableContinuousFaceVerify: true,
      enableHeadPoseTracking: true,
      enableFaceOcclusionCheck: true,
      enableEyeGazeTracking: true,
      enableLivenessCheck: true,
      enableYoloForWebcam: false,
      enableCctvSurveillance: true,
      enableStaffWhitelist: true,
      enableMultipleFacesFilter: true,
      enableAntiCheatBrowser: true,
      allowInternalCopyPaste: true,
      enableWindowBlurCheck: true,
      enableEarlyEntryLimit: true,
      enableLateLock15m: true,
      ...timingAndFpsDefaults,
    };
  };

  const DEFAULT_PROHIBITED_APPS = ['Zalo', 'Discord', 'Telegram', 'Messenger', 'ChatGPT', 'AnyDesk', 'UltraViewer', 'TeamViewer', 'OBS'];

  const handleApplyExternalAppPreset = () => {
    const defaultApps = allowedAppsInput.trim()
      ? allowedAppsInput.split(',').map((s) => s.trim()).filter(Boolean)
      : ['VS Code', 'Visual Paradigm', 'Microsoft Word', 'MySQL Workbench'];
    const defaultProhibited = prohibitedAppsInput.trim()
      ? prohibitedAppsInput.split(',').map((s) => s.trim()).filter(Boolean)
      : DEFAULT_PROHIBITED_APPS;
    setAllowedAppsInput(defaultApps.join(', '));
    setProhibitedAppsInput(defaultProhibited.join(', '));
    setShowProctorConfig(true);
    setProctorConfig((prev) => ({
      ...prev,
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
      allowedExternalApps: defaultApps,
      prohibitedExternalApps: defaultProhibited,
      submissionPolicy: {
        ...prev.submissionPolicy,
        uploadScope: 'WHOLE_EXAM',
      },
    }));
    toast.success('Đã áp dụng Preset Thi Thực hành (App ngoài): Mặc định nộp 1 tệp chung cả bài & có sẵn danh sách App được phép/cấm.');
  };

  const handleDownloadSebConfig = async () => {
    if (!editSession?._id) return;
    try {
      const res = await apiClient.get(`/api/exam/sessions/${editSession._id}/seb-config`, {
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `ExamGuard_${editSession.code || 'SESSION'}.seb`;
      a.click();
      window.URL.revokeObjectURL(url);
      toast.success('Đã tải tệp cấu hình Safe Exam Browser (.seb)');
    } catch {
      toast.error('Không thể xuất tệp cấu hình .seb');
    }
  };

  const handleDownloadLockdownKit = async () => {
    if (!editSession?._id) return;
    try {
      const res = await apiClient.get(`/api/exam/sessions/${editSession._id}/lockdown-kit`, {
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `ExamGuard_Lockdown_${editSession.code || 'SESSION'}.zip`;
      a.click();
      window.URL.revokeObjectURL(url);
      toast.success('Đã tải bộ khóa phòng máy (AppLocker + PAC). Hãy đọc README.txt và chạy AuditOnly trước.');
    } catch {
      toast.error('Không thể xuất bộ khóa phòng máy');
    }
  };

  const handleSelectExamType = (newType: 'LAB_PC' | 'BYOD_LAPTOP' | 'ONLINE_EXAM' | 'ONLINE_QUIZ') => {
    setExamType(newType);
    if (!isEditMode && (newType === 'ONLINE_EXAM' || newType === 'ONLINE_QUIZ')) {
      setSelectedRoom('');
    }
    setProctorConfig((prev) => ({ ...prev, ...applyDefaultProctorConfig(newType) }));
  };

  useEffect(() => {
    if (!isOpen) return;

    setConflicts([]);
    setAssignMode('NONE');
    setSelectedClassIds([]);
    setFileError(null);
    setFileParseResult(null);
    setShowAllPapers(false);

    const source = editSession || duplicateFromSession;
    loadInitialData(source);

    if (source) {
      const subId = source.subject?._id || source.subject || '';
      const paperId = source.examPaper?._id || source.examPaper || '';
      const roomId = source.room?._id || source.room || '';
      const p1Id = source.proctor1?._id || source.proctor1 || '';
      const p2Id = source.proctor2?._id || source.proctor2 || '';
      const inspId = source.inspector?._id || source.inspector || '';
      const sType = (source.examType || 'LAB_PC') as 'LAB_PC' | 'BYOD_LAPTOP' | 'ONLINE_EXAM' | 'ONLINE_QUIZ';

      setExamType(sType);
      setSelectedSubject(subId);
      setSelectedPaper(paperId);
      setSelectedRoom(roomId);
      setProctor1(p1Id);
      setProctor2(p2Id);
      setInspector(inspId);
      setDurationMinutes(Number(source.durationMinutes) || 60);
      if (source.proctorConfig) {
        const sc = source.proctorConfig as any;
        setProctorConfig((prev) => ({
          ...prev,
          ...sc,
          submissionPolicy: {
            ...prev.submissionPolicy,
            ...(sc.submissionPolicy || {}),
          },
        }));
        setAllowedAppsInput(Array.isArray(sc.allowedExternalApps) ? sc.allowedExternalApps.join(', ') : '');
        setProhibitedAppsInput(Array.isArray(sc.prohibitedExternalApps) ? sc.prohibitedExternalApps.join(', ') : '');
        setAllowedDomainsInput(Array.isArray(sc.allowedWebDomains) ? sc.allowedWebDomains.join(', ') : '');
        setSebConfigKeysInput(Array.isArray(sc.sebConfigKeys) ? sc.sebConfigKeys.join('\n') : '');
        setSebBekInput(Array.isArray(sc.sebBrowserExamKeys) ? sc.sebBrowserExamKeys.join('\n') : '');
        setAllowedExtInput(
          Array.isArray(sc.submissionPolicy?.allowedExtensions) ? sc.submissionPolicy.allowedExtensions.join(', ') : ''
        );
      } else {
        setProctorConfig(applyDefaultProctorConfig(sType));
        setAllowedAppsInput('');
        setProhibitedAppsInput('');
        setAllowedDomainsInput('');
        setAllowedExtInput('');
        setSebConfigKeysInput('');
        setSebBekInput('');
      }

      if (editSession) {
        setCode(editSession.code || '');
        setTitle(editSession.title || '');
        setStartTime(toLocalDateTimeInput(editSession.startTime));
      } else {
        // Nhân bản: sinh mã ca mới & lùi giờ bắt đầu sang ca kế tiếp (+duration + 30p)
        setCode(generateSessionCode(source.room?.code));
        setTitle(`${source.title || 'Ca thi'} (Bản sao)`);
        const baseStart = source.endTime
          ? new Date(new Date(source.endTime).getTime() + 30 * 60000)
          : new Date(Date.now() + 60 * 60000);
        setStartTime(initialStartTime || toLocalDateTimeInput(baseStart));
      }
    } else {
      setCode(generateSessionCode());
      setTitle('');
      setSelectedSubject('');
      setSelectedPaper('');
      setSelectedRoom(initialRoomId || '');
      setProctor1('');
      setProctor2('');
      setInspector('');
      setDurationMinutes(60);
      setExamType('LAB_PC');
      setProctorConfig(applyDefaultProctorConfig('LAB_PC'));

      if (!initialStartTime) {
        const now = new Date();
        now.setMinutes(Math.ceil(now.getMinutes() / 30) * 30, 0, 0);
        setStartTime(toLocalDateTimeInput(now));
      } else {
        setStartTime(initialStartTime);
      }
    }
  }, [isOpen, initialRoomId, initialStartTime, editSession?._id, duplicateFromSession?._id]);

  const loadInitialData = async (existingSource?: any) => {
    try {
      setFetchingData(true);
      const [resCourses, resPapers, resRooms, resUsers, resClasses, resPublicCfg] = await Promise.all([
        apiClient.get('/api/courses').catch(() => ({ data: { data: [] } })),
        apiClient.get('/api/exam/papers').catch(() => ({ data: { data: [] } })),
        apiClient.get('/api/exam/rooms').catch(() => ({ data: { data: [] } })),
        apiClient.get('/api/users/staff-directory').catch(() => ({ data: { data: [] } })),
        apiClient.get('/api/classes').catch(() => ({ data: { data: [] } })),
        apiClient.get('/api/proctor/config/public').catch(() => ({ data: { config: null } })),
      ]);

      if (!existingSource && resPublicCfg?.data?.config) {
        const pub = resPublicCfg.data.config;
        setProctorConfig((prev) => ({
          ...prev,
          enableFaceCheckIn: pub.enableFaceCheckIn ?? prev.enableFaceCheckIn,
          enableContinuousFaceVerify: pub.enableContinuousFaceVerify ?? prev.enableContinuousFaceVerify,
          enableHeadPoseTracking: pub.enableHeadPoseTracking ?? prev.enableHeadPoseTracking,
          enableFaceOcclusionCheck: pub.enableFaceOcclusionCheck ?? prev.enableFaceOcclusionCheck,
          enableEyeGazeTracking: pub.enableEyeGazeTracking ?? prev.enableEyeGazeTracking,
          enableLivenessCheck: pub.enableLivenessCheck ?? prev.enableLivenessCheck,
          enableYoloForWebcam: pub.enableYoloForWebcam ?? prev.enableYoloForWebcam,
          enableCctvSurveillance: pub.enableCctvSurveillance ?? prev.enableCctvSurveillance,
          enableStaffWhitelist: pub.enableStaffWhitelist ?? prev.enableStaffWhitelist,
          enableMultipleFacesFilter: pub.enableMultipleFacesFilter ?? prev.enableMultipleFacesFilter,
          enableAntiCheatBrowser: pub.enableAntiCheatBrowser ?? prev.enableAntiCheatBrowser,
          allowInternalCopyPaste: pub.allowInternalCopyPaste ?? prev.allowInternalCopyPaste,
          enableWindowBlurCheck: pub.enableWindowBlurCheck ?? prev.enableWindowBlurCheck,
          enableEarlyEntryLimit: pub.enableEarlyEntryLimit ?? prev.enableEarlyEntryLimit,
          earlyCheckInMinutes: pub.earlyCheckInMinutes ?? prev.earlyCheckInMinutes,
          enableLateLock15m: pub.enableLateLock15m ?? prev.enableLateLock15m,
          lateLockMinutes: pub.lateLockMinutes ?? prev.lateLockMinutes,
          screenSnapshotIntervalSec: pub.screenSnapshotIntervalSec ?? prev.screenSnapshotIntervalSec,
          webcamCaptureFps: pub.webcamCaptureFps ?? prev.webcamCaptureFps,
          proctorLiveFeedFps: pub.proctorLiveFeedFps ?? prev.proctorLiveFeedFps,
          cctvAiTargetFps: pub.cctvAiTargetFps ?? prev.cctvAiTargetFps,
        }));
      }

      const courseList = resCourses.data.data || [];
      const paperList = resPapers.data.data || [];
      const roomList = resRooms.data.data || [];
      const rawUserList = Array.isArray(resUsers.data.data) ? resUsers.data.data : (resUsers.data.users || []);
      const staffList = rawUserList.filter(isStaffUser);
      const classList = Array.isArray(resClasses.data.data) ? resClasses.data.data : (resClasses.data.data?.classes || []);

      setCourses(courseList);
      setPapers(paperList);
      setRooms(roomList);
      setTeachers(staffList);
      setClasses(classList);

      if (!existingSource) {
        let defaultSubId = '';
        if (courseList.length > 0) {
          defaultSubId = courseList[0]._id;
          setSelectedSubject(defaultSubId);
          setTitle(`Thi Kết Thúc Học Phần: ${courseList[0].name}`);
        }

        const matchingPaper = paperList.find(
          (p: any) => !defaultSubId || (p.subject?._id || p.subject) === defaultSubId
        ) || paperList[0];

        if (matchingPaper) {
          setSelectedPaper(matchingPaper._id);
          if (matchingPaper.durationMinutes) setDurationMinutes(matchingPaper.durationMinutes);
          const pSubId = matchingPaper.subject?._id || matchingPaper.subject;
          if (pSubId && !defaultSubId) setSelectedSubject(pSubId);
        }

        if (roomList.length > 0 && !initialRoomId) {
          setSelectedRoom(roomList[0]._id);
          setCode(generateSessionCode(roomList[0].code));
        }

        // Pre-select proctor1 khác tác giả đề (tránh RULE-SEC-01 mặc định)
        const authorIds = [
          matchingPaper?.createdBy?._id || matchingPaper?.createdBy,
          matchingPaper?.author?._id || matchingPaper?.author,
        ].filter(Boolean).map(String);
        const safeProctor = staffList.find((u: any) => !authorIds.includes(String(u._id)));
        if (safeProctor) setProctor1(safeProctor._id);
      }
    } catch (e) {
      console.error('Lỗi load danh mục:', e);
    } finally {
      setFetchingData(false);
    }
  };

  // Đề thi lọc theo Môn học đang chọn (trừ khi bật Hiện tất cả đề)
  const displayedPapers = useMemo(() => {
    if (showAllPapers || !selectedSubject) return papers;
    const filtered = papers.filter((p) => (p.subject?._id || p.subject) === selectedSubject);
    return filtered.length > 0 ? filtered : papers;
  }, [papers, selectedSubject, showAllPapers]);

  const currentPaperObj = useMemo(() => papers.find((p) => p._id === selectedPaper), [papers, selectedPaper]);

  const paperAuthorIds = useMemo(() => {
    if (!currentPaperObj) return new Set<string>();
    const ids = [
      currentPaperObj.createdBy?._id || currentPaperObj.createdBy,
      currentPaperObj.author?._id || currentPaperObj.author,
    ].filter(Boolean).map(String);
    return new Set(ids);
  }, [currentPaperObj]);

  const selectedRoomObj = useMemo(() => rooms.find((r) => r._id === selectedRoom), [rooms, selectedRoom]);
  const effectiveRoomCap = useMemo(() => {
    if (!selectedRoomObj) return null;
    const total = (Number(selectedRoomObj.rows) || 5) * (Number(selectedRoomObj.cols) || 8) || selectedRoomObj.capacity || 40;
    const disabled = countRoomDisabledSeats(selectedRoomObj);
    return {
      total,
      disabled,
      available: Math.max(0, total - disabled),
    };
  }, [selectedRoomObj]);

  const estimatedEndStr = useMemo(() => {
    if (!startTime) return '';
    const s = new Date(startTime);
    if (Number.isNaN(s.getTime())) return '';
    const e = new Date(s.getTime() + (Number(durationMinutes) || 60) * 60000);
    return `${e.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} (${e.toLocaleDateString('vi-VN')})`;
  }, [startTime, durationMinutes]);

  // Kiểm tra xung đột lịch real-time
  useEffect(() => {
    if (!isOpen || !startTime) {
      setConflicts([]);
      return;
    }

    const timer = window.setTimeout(async () => {
      try {
        setCheckingConflicts(true);
        const start = new Date(startTime);
        if (Number.isNaN(start.getTime())) return;
        const end = new Date(start.getTime() + (Number(durationMinutes) || 60) * 60000);

        const res = await apiClient.post('/api/exam/sessions/check-conflicts', {
          excludeSessionId: editSession?._id || undefined,
          room: selectedRoom || undefined,
          examType,
          startTime: start.toISOString(),
          endTime: end.toISOString(),
          durationMinutes: Number(durationMinutes) || 60,
          proctor1: proctor1 || undefined,
          proctor2: proctor2 || undefined,
          inspector: inspector || undefined,
          examPaper: selectedPaper || undefined,
        });

        if (res.data?.success) {
          setConflicts(res.data.conflicts || []);
        }
      } catch {
        // Silent fail on debounce check; submit will still enforce server-side
      } finally {
        setCheckingConflicts(false);
      }
    }, 350);

    return () => window.clearTimeout(timer);
  }, [isOpen, editSession?._id, selectedRoom, examType, startTime, durationMinutes, proctor1, proctor2, inspector, selectedPaper]);

  const handleSubjectChange = (subId: string) => {
    setSelectedSubject(subId);
    const c = courses.find((x) => x._id === subId);
    if (c && !isEditMode) {
      setTitle(`Thi Kết Thúc Học Phần: ${c.name}`);
    }
    if (subId && !showAllPapers) {
      const firstMatch = papers.find((p) => (p.subject?._id || p.subject) === subId);
      if (firstMatch && firstMatch._id !== selectedPaper) {
        setSelectedPaper(firstMatch._id);
        if (firstMatch.durationMinutes) setDurationMinutes(firstMatch.durationMinutes);
      }
    }
  };

  const handlePaperChange = (paperId: string) => {
    setSelectedPaper(paperId);
    const p = papers.find((x) => x._id === paperId);
    if (p) {
      if (p.durationMinutes) setDurationMinutes(p.durationMinutes);
      if (p.subject) {
        const subId = p.subject._id || p.subject;
        setSelectedSubject(subId);
        if (!isEditMode) {
          const c = courses.find((x) => x._id === subId);
          if (c) setTitle(`Thi Kết Thúc Học Phần: ${c.name}`);
        }
      }
    }
  };

  const handleRoomChange = (roomId: string) => {
    setSelectedRoom(roomId);
    if (!isEditMode) {
      const r = rooms.find((x) => x._id === roomId);
      if (r) setCode(generateSessionCode(r.code));
    }
  };

  const handleDownloadStudentTemplate = async () => {
    try {
      const res = await apiClient.get('/api/exam/sessions/student-import-template', {
        responseType: 'blob',
      });
      const blob = new Blob([res.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'mau_danh_sach_thi_sinh.xlsx';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      toast.error('Không thể tải tệp mẫu danh sách sinh viên');
    }
  };

  const handleUploadStudentFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setFileError(null);
    setFileParseResult(null);
    setParsingFile(true);

    try {
      const fd = new FormData();
      fd.append('file', file);
      if (selectedRoom) fd.append('roomId', selectedRoom);
      if (startTime) {
        const s = new Date(startTime);
        if (!Number.isNaN(s.getTime())) {
          fd.append('startTime', s.toISOString());
          fd.append('durationMinutes', String(Number(durationMinutes) || 60));
        }
      }

      const res = await apiClient.post('/api/exam/sessions/parse-student-file', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      if (res.data?.success) {
        setFileParseResult(res.data.data);
        toast.success(`Đã đọc ${res.data.data.matched?.length || 0} sinh viên hợp lệ từ "${file.name}"!`);
      }
    } catch (err: any) {
      const msg = err.response?.data?.message || 'Không thể đọc tệp danh sách sinh viên';
      setFileError(msg);
      toast.error(msg);
    } finally {
      setParsingFile(false);
    }
  };

  const estimatedClassStudentsCount = useMemo(() => {
    return classes
      .filter((c) => selectedClassIds.includes(c._id))
      .reduce((sum, c) => sum + (Array.isArray(c.students) ? c.students.length : 0), 0);
  }, [classes, selectedClassIds]);

  const submitLockRef = React.useRef(false);
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    const isRoomOptional = examType === 'ONLINE_EXAM' || examType === 'ONLINE_QUIZ';
    if (!code || !title || !selectedSubject || !selectedPaper || (!isRoomOptional && !selectedRoom) || !startTime) {
      toast.error('Vui lòng điền đầy đủ các thông tin bắt buộc (*)');
      return;
    }

    if (conflicts.length > 0) {
      toast.error(conflicts[0].message || 'Lịch thi đang có xung đột, vui lòng kiểm tra lại!');
      return;
    }

    submitLockRef.current = true;
    try {
      setLoading(true);
      const start = new Date(startTime);
      const end = new Date(start.getTime() + durationMinutes * 60000);

      const payload: any = {
        code: code.trim().toUpperCase(),
        title: title.trim(),
        subject: selectedSubject,
        examPaper: selectedPaper,
        room: selectedRoom || null,
        startTime: start.toISOString(),
        endTime: end.toISOString(),
        durationMinutes: Number(durationMinutes),
        examType,
        proctorConfig,
        proctor1: proctor1 || null,
        proctor2: proctor2 || null,
        inspector: inspector || null,
      };

      if (!isEditMode) {
        if (assignMode === 'CLASS' && selectedClassIds.length > 0) {
          payload.classIds = selectedClassIds;
        } else if (assignMode === 'FILE' && fileParseResult?.matched?.length > 0) {
          payload.studentAssignments = fileParseResult.matched.map((m: any) => ({
            studentId: m.studentId,
            candidateCode: m.candidateCode || undefined,
            seatRow: m.seatRow || undefined,
            seatCol: m.seatCol || undefined,
          }));
        }
      }

      const res = isEditMode
        ? await apiClient.put(`/api/exam/sessions/${editSession._id}`, payload)
        : await apiClient.post('/api/exam/sessions', payload);

      if (res.data && res.data.success) {
        toast.success(res.data.message || (isEditMode ? `Đã cập nhật ca thi "${code}"!` : `Đã thêm thành công ca thi "${code}"!`));
        onCreated();
        onClose();
      } else {
        toast.error(res.data?.message || 'Không thể lưu ca thi');
      }
    } catch (err: any) {
      const apiConflicts = err.response?.data?.conflicts;
      if (Array.isArray(apiConflicts) && apiConflicts.length > 0) {
        setConflicts(apiConflicts);
      }
      toast.error(err.response?.data?.message || err.message || 'Lỗi khi lưu ca thi');
    } finally {
      submitLockRef.current = false;
      setLoading(false);
    }
  };

  const isRoomOptional = examType === 'ONLINE_EXAM' || examType === 'ONLINE_QUIZ';
  const paperSubjectMismatch = Boolean(
    selectedSubject &&
      currentPaperObj?.subject &&
      (currentPaperObj.subject._id || currentPaperObj.subject) !== selectedSubject
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl eg-btn-gradient flex items-center justify-center text-white shadow-md shrink-0">
            {isEditMode ? (
              <Edit3 className="w-5 h-5 stroke-[2.2]" aria-hidden="true" />
            ) : duplicateFromSession ? (
              <Copy className="w-5 h-5 stroke-[2.2]" aria-hidden="true" />
            ) : (
              <Plus className="w-5 h-5 stroke-[2.5]" aria-hidden="true" />
            )}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span>
                {isEditMode
                  ? `Chỉnh sửa ca thi ${editSession?.code}`
                  : duplicateFromSession
                  ? 'Nhân bản ca thi mới'
                  : 'Thêm ca thi mới'}
              </span>
              <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-[var(--color-electric)]/10 text-blue-700 dark:text-[var(--color-azure)] border border-[var(--color-azure)]/20">
                Xếp lịch ca thi
              </span>
            </div>
            <p className="text-xs font-normal text-[var(--color-ink-2)] mt-0.5">
              Tự động kiểm tra trùng phòng, trùng giám thị, RULE-SEC-01 và hỗ trợ xếp thí sinh ngay lúc tạo.
            </p>
          </div>
        </div>
      }
      maxWidth="max-w-3xl"
    >
      {fetchingData ? (
        <div className="py-16 flex flex-col items-center justify-center space-y-3">
          <Loader2 className="w-8 h-8 text-blue-700 dark:text-[var(--color-azure)] animate-spin" aria-hidden="true" />
          <p className="text-xs text-[var(--color-ink-2)]">Đang tải danh mục môn học, đề thi, phòng thi & giảng viên...</p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5">
          {isOngoingEdit && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 flex items-start space-x-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Ca thi đang ở trạng thái <strong>{editSession?.status}</strong>: chỉ được chỉnh sửa tiêu đề, cán bộ coi thi/thanh tra, cấu hình giám sát và gia hạn thời lượng.
              </span>
            </div>
          )}

          {/* Cảnh báo xung đột Real-time */}
          {conflicts.length > 0 && (
            <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/40 text-xs text-rose-800 dark:text-rose-300 space-y-1.5">
              <div className="font-bold flex items-center space-x-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                <span>Phát hiện {conflicts.length} xung đột lịch thi — Vui lòng điều chỉnh trước khi lưu:</span>
              </div>
              <ul className="list-disc pl-5 space-y-1">
                {conflicts.map((c, idx) => (
                  <li key={idx}>{c.message}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Hàng 1: Mã ca thi & Tên ca thi */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="session-code-input" className="text-xs font-semibold text-[var(--color-ink)]">
                  Mã ca thi *
                </label>
                {!isOngoingEdit && (
                  <button
                    type="button"
                    onClick={() => setCode(generateSessionCode(selectedRoomObj?.code))}
                    className="text-[11px] text-blue-700 dark:text-[var(--color-azure)] hover:underline flex items-center space-x-1 font-semibold cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" aria-hidden="true" />
                    <span>Tạo lại</span>
                  </button>
                )}
              </div>
              <input
                id="session-code-input"
                type="text"
                value={code}
                disabled={isOngoingEdit}
                onChange={(e) => setCode(e.target.value)}
                required
                placeholder="VD: CA-20261019-P302"
                className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl px-3.5 py-2.5 text-base sm:text-xs text-[var(--color-ink)] font-mono placeholder-[var(--color-ink-2)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] disabled:opacity-60"
              />
            </div>

            <div className="md:col-span-2 space-y-1.5">
              <label htmlFor="session-title-input" className="text-xs font-semibold text-[var(--color-ink)] block">
                Tên ca thi *
              </label>
              <input
                id="session-title-input"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                placeholder="VD: Thi Kết thúc Học phần Kỹ thuật Lập trình - Ca 2"
                className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl px-3.5 py-2.5 text-base sm:text-xs text-[var(--color-ink)] placeholder-[var(--color-ink-2)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
              />
            </div>
          </div>

          {/* Hàng 2: Chọn Môn học & Chọn Đề thi */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="session-subject-select" className="text-xs font-semibold text-[var(--color-ink)] flex items-center space-x-1.5">
                <FileText className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                <span>Học phần / Môn học *</span>
              </label>
              <select
                id="session-subject-select"
                value={selectedSubject}
                disabled={isOngoingEdit}
                onChange={(e) => handleSubjectChange(e.target.value)}
                required
                className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl px-3.5 py-2.5 text-base sm:text-xs text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] disabled:opacity-60"
              >
                <option value="">-- Chọn môn thi --</option>
                {courses.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.name} ({c.courseCode || c.code})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="session-paper-select" className="text-xs font-semibold text-[var(--color-ink)] flex items-center space-x-1.5">
                  <FileText className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                  <span>Đề thi gắn vào *</span>
                </label>
                {!isOngoingEdit && papers.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowAllPapers((v) => !v)}
                    className="text-[11px] font-semibold text-blue-700 dark:text-[var(--color-azure)] hover:underline cursor-pointer"
                  >
                    {showAllPapers ? 'Chỉ lọc theo môn' : `Hiện tất cả (${papers.length})`}
                  </button>
                )}
              </div>
              <select
                id="session-paper-select"
                value={selectedPaper}
                disabled={isOngoingEdit}
                onChange={(e) => handlePaperChange(e.target.value)}
                required
                className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl px-3.5 py-2.5 text-base sm:text-xs text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] disabled:opacity-60"
              >
                <option value="">-- Chọn đề thi --</option>
                {displayedPapers.map((p) => (
                  <option key={p._id} value={p._id}>
                    [{p.code}] {p.title} ({p.totalQuestions || p.questions?.length || 0} câu • {p.durationMinutes || 60}p)
                  </option>
                ))}
              </select>
              {paperSubjectMismatch && (
                <p className="text-[11px] text-amber-700 dark:text-amber-400">
                  Lưu ý: Đề thi đang thuộc môn học khác với môn đã chọn.
                </p>
              )}
            </div>
          </div>

          {/* Hàng 3: Chọn Phòng thi & Thời gian thi */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="session-room-select" className="text-xs font-semibold text-[var(--color-ink)] flex items-center space-x-1.5">
                <Building2 className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                <span>{isRoomOptional ? 'Phòng thi (Tùy chọn)' : 'Phòng thi / Lab *'}</span>
              </label>
              <select
                id="session-room-select"
                value={selectedRoom}
                disabled={isOngoingEdit}
                onChange={(e) => handleRoomChange(e.target.value)}
                required={!isRoomOptional}
                className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl px-3.5 py-2.5 text-base sm:text-xs text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] disabled:opacity-60"
              >
                <option value="">{isRoomOptional ? '-- Không gán phòng vật lý (Online) --' : '-- Chọn phòng thi --'}</option>
                {rooms.map((r) => {
                  const disabledCount = countRoomDisabledSeats(r);
                  const total = (Number(r.rows) || 5) * (Number(r.cols) || 8) || r.capacity || 40;
                  const avail = Math.max(0, total - disabledCount);
                  return (
                    <option key={r._id} value={r._id}>
                      {r.code} - {r.name} ({avail}/{total} chỗ khả dụng)
                    </option>
                  );
                })}
              </select>
              {effectiveRoomCap && effectiveRoomCap.disabled > 0 && (
                <p className="text-[11px] text-[var(--color-ink-2)]">
                  Có <strong>{effectiveRoomCap.available}</strong> ghế khả dụng (đã trừ {effectiveRoomCap.disabled} ghế hỏng).
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="session-starttime-input" className="text-xs font-semibold text-[var(--color-ink)] flex items-center space-x-1.5">
                <Calendar className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                <span>Bắt đầu thi *</span>
              </label>
              <input
                id="session-starttime-input"
                type="datetime-local"
                value={startTime}
                disabled={isOngoingEdit}
                onChange={(e) => setStartTime(e.target.value)}
                required
                className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl px-3.5 py-2.5 text-base sm:text-xs text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] font-mono disabled:opacity-60"
              />
              {estimatedEndStr && (
                <p className="text-[11px] text-[var(--color-ink-2)]">
                  Kết thúc dự kiến: <span className="font-mono font-semibold text-[var(--color-ink)]">{estimatedEndStr}</span>
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="session-duration-input" className="text-xs font-semibold text-[var(--color-ink)] flex items-center space-x-1.5">
                <Clock className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                <span>Thời lượng (phút) *</span>
              </label>
              <input
                id="session-duration-input"
                type="number"
                min="5"
                max="360"
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value))}
                required
                className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl px-3.5 py-2.5 text-base sm:text-xs text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] font-mono"
              />
            </div>
          </div>

          {/* Hàng 4: Hình thức thi */}
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-[var(--color-ink)] block">
              Hình thức thi & Môi trường thiết bị:
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {[
                { key: 'LAB_PC', title: 'Máy Lab Trường', desc: 'Cố định IP & CCTV', icon: Monitor },
                { key: 'BYOD_LAPTOP', title: 'Laptop Cá Nhân', desc: 'Mang laptop vào phòng', icon: Laptop },
                { key: 'ONLINE_EXAM', title: 'Thi Online (Tại Nhà)', desc: 'Webcam AI 1:1', icon: Globe },
                { key: 'ONLINE_QUIZ', title: 'Quiz Trực Tuyến', desc: 'Đấu trường / Luyện tập', icon: Globe },
              ].map((item) => {
                const Icon = item.icon;
                const isSelected = examType === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    disabled={isOngoingEdit}
                    aria-pressed={isSelected}
                    onClick={() => handleSelectExamType(item.key as any)}
                    className={`w-full text-left p-2.5 rounded-2xl border cursor-pointer transition-all disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] ${
                      isSelected
                        ? 'bg-[var(--color-electric)]/10 border-[var(--color-azure)] shadow-sm ring-1 ring-[var(--color-azure)]/50'
                        : 'bg-[var(--color-paper-2)] border-[var(--color-rule)] hover:border-[var(--color-azure)]/50'
                    }`}
                  >
                    <div className="flex items-center space-x-1.5 mb-0.5">
                      <Icon className={`w-3.5 h-3.5 ${isSelected ? 'text-blue-700 dark:text-[var(--color-azure)]' : 'text-[var(--color-ink-2)]'}`} aria-hidden="true" />
                      <span className={`text-xs font-bold ${isSelected ? 'text-blue-700 dark:text-[var(--color-azure)]' : 'text-[var(--color-ink)]'}`}>
                        {item.title}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--color-ink-2)]">{item.desc}</p>
                  </button>
                );
              })}
            </div>

            <div className="mt-2 pt-2 border-t border-[var(--color-rule)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  aria-expanded={showProctorConfig}
                  onClick={() => setShowProctorConfig((v) => !v)}
                  className="text-[11px] font-bold text-cyan-700 dark:text-cyan-400 hover:underline flex items-center space-x-1 cursor-pointer"
                >
                  <span>{showProctorConfig ? 'Ẩn cấu hình giám sát AI' : 'Mở cấu hình giám sát AI & chống gian lận'}</span>
                </button>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleApplyExternalAppPreset}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                      proctorConfig.externalAppMode
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/20'
                    }`}
                  >
                    {proctorConfig.externalAppMode ? '✓ Đang bật: Thi Thực hành (App ngoài)' : 'Preset: Thi Thực hành (App ngoài)'}
                  </button>
                  {isEditMode && editSession?._id && (
                    <button
                      type="button"
                      onClick={handleDownloadSebConfig}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-[var(--color-rule)] bg-[var(--color-paper-2)] hover:bg-[var(--color-paper-3)] text-[var(--color-ink)] cursor-pointer"
                      title="Xuất tệp cấu hình Safe Exam Browser (.seb) từ danh sách App & Web cho phép"
                    >
                      Xuất tệp .seb
                    </button>
                  )}
                  {isEditMode && editSession?._id && (
                    <button
                      type="button"
                      onClick={handleDownloadLockdownKit}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-[var(--color-rule)] bg-[var(--color-paper-2)] hover:bg-[var(--color-paper-3)] text-[var(--color-ink)] cursor-pointer"
                      title="Xuất bộ khóa phòng máy: AppLocker + PAC lọc tên miền + script"
                    >
                      Xuất bộ khóa phòng máy
                    </button>
                  )}
                </div>
              </div>
              {showProctorConfig && (
                <div className="mt-2 p-3 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {[
                      { k: 'enableFaceCheckIn', label: 'Điểm danh khuôn mặt' },
                      { k: 'enableContinuousFaceVerify', label: 'Xác thực mặt liên tục' },
                      { k: 'enableHeadPoseTracking', label: 'Theo dõi hướng nhìn 3D' },
                      { k: 'enableFaceOcclusionCheck', label: 'Phát hiện che mặt / vật lạ' },
                      { k: 'enableEyeGazeTracking', label: 'Quan sát ánh nhìn & con ngươi' },
                      { k: 'enableLivenessCheck', label: 'Chống giả mạo mặt thật' },
                      { k: 'enableMultipleFacesFilter', label: 'Lọc nền nhiều khuôn mặt' },
                      { k: 'enableStaffWhitelist', label: 'Miễn trừ giám thị kiểm tra' },
                      { k: 'enableCctvSurveillance', label: 'Giám sát CCTV phòng thi' },
                      { k: 'enableYoloForWebcam', label: 'Nhận diện vật thể webcam' },
                      { k: 'kioskFullscreenLock', label: 'Ép chế độ toàn màn hình' },
                      { k: 'enableAntiCheatBrowser', label: 'Chống chuyển thẻ trình duyệt' },
                      { k: 'allowInternalCopyPaste', label: 'Cho phép Copy/Paste nội bộ' },
                      { k: 'enableWindowBlurCheck', label: 'Bắt rời tiêu điểm cửa sổ' },
                      { k: 'externalAppMode', label: 'Cho phép thi trên App ngoài' },
                      { k: 'requireSebLockdown', label: 'Bắt buộc Safe Exam Browser' },
                      { k: 'requireScreenShare', label: 'Bắt buộc chia sẻ toàn màn hình' },
                      { k: 'requireProcessAgent', label: 'Bắt buộc ExamGuard Agent' },
                      { k: 'enableEarlyEntryLimit', label: 'Giới hạn giờ mở phòng sớm' },
                      { k: 'enableLateLock15m', label: 'Khóa thí sinh vào muộn' },
                    ].map((opt) => (
                      <label key={opt.k} className="flex items-center space-x-1.5 text-[11px] text-[var(--color-ink)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean((proctorConfig as any)[opt.k])}
                          onChange={(e) => setProctorConfig((prev) => ({ ...prev, [opt.k]: e.target.checked }))}
                          className="rounded border-[var(--color-rule)] text-cyan-700 focus:ring-cyan-500"
                        />
                        <span>{opt.label}</span>
                      </label>
                    ))}
                  </div>

                  {/* Cấu hình Quy chế App ngoài, Web được phép & Nộp tệp bài làm */}
                  <div className="pt-2.5 border-t border-[var(--color-rule)] space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                        Quy chế Ứng dụng ngoài, Web tra cứu &amp; Nộp tệp bài làm
                      </span>
                      <span className="text-[10px] text-[var(--color-muted)]">
                        Áp dụng trực tiếp cho phòng thi &amp; tệp xuất Safe Exam Browser (.seb)
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label htmlFor="session-allowed-apps" className="block text-[11px] font-semibold text-[var(--color-ink-2)]">
                          Phần mềm ngoài được phép (ngăn cách dấu phẩy)
                        </label>
                        <input
                          id="session-allowed-apps"
                          type="text"
                          value={allowedAppsInput}
                          onChange={(e) => {
                            const val = e.target.value;
                            setAllowedAppsInput(val);
                            setProctorConfig((prev) => ({
                              ...prev,
                              allowedExternalApps: val.split(',').map((s) => s.trim()).filter(Boolean),
                            }));
                          }}
                          placeholder="VD: VS Code, Visual Paradigm, Word, MySQL Workbench"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs text-[var(--color-ink)]"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <label htmlFor="session-prohibited-apps" className="block text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                            Phần mềm bị CẤM (ngăn cách dấu phẩy)
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              const next = DEFAULT_PROHIBITED_APPS;
                              setProhibitedAppsInput(next.join(', '));
                              setProctorConfig((prev) => ({ ...prev, prohibitedExternalApps: next }));
                            }}
                            className="text-[10px] font-semibold text-rose-700 dark:text-rose-300 hover:underline cursor-pointer"
                          >
                            Điền nhanh nhóm cấm phổ biến
                          </button>
                        </div>
                        <input
                          id="session-prohibited-apps"
                          type="text"
                          value={prohibitedAppsInput}
                          onChange={(e) => {
                            const val = e.target.value;
                            setProhibitedAppsInput(val);
                            setProctorConfig((prev) => ({
                              ...prev,
                              prohibitedExternalApps: val.split(',').map((s) => s.trim()).filter(Boolean),
                            }));
                          }}
                          placeholder="VD: Zalo, Discord, Telegram, ChatGPT, AnyDesk, UltraViewer, OBS"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-rose-500/40 text-xs text-[var(--color-ink)]"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="session-allowed-domains" className="block text-[11px] font-semibold text-[var(--color-ink-2)]">
                        Tên miền Web được phép tra cứu (để trống = cấm toàn bộ web ngoài)
                      </label>
                      <input
                        id="session-allowed-domains"
                        type="text"
                        value={allowedDomainsInput}
                        onChange={(e) => {
                          const val = e.target.value;
                          setAllowedDomainsInput(val);
                          setProctorConfig((prev) => ({
                            ...prev,
                            allowedWebDomains: val.split(',').map((s) => s.trim()).filter(Boolean),
                          }));
                        }}
                        placeholder="VD: docs.python.org, developer.mozilla.org"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs text-[var(--color-ink)]"
                      />
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="session-upload-scope" className="block text-[11px] font-semibold text-[var(--color-ink-2)]">
                        Phạm vi nộp tệp bài làm (khi đề có nhiều câu thực hành / tự luận nộp tệp)
                      </label>
                      <select
                        id="session-upload-scope"
                        value={
                          proctorConfig.submissionPolicy?.uploadScope ||
                          (proctorConfig.externalAppMode ? 'WHOLE_EXAM' : 'PER_QUESTION')
                        }
                        onChange={(e) =>
                          setProctorConfig((prev) => ({
                            ...prev,
                            submissionPolicy: {
                              ...prev.submissionPolicy,
                              uploadScope: e.target.value as 'PER_QUESTION' | 'WHOLE_EXAM',
                            },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs font-medium text-[var(--color-ink)]"
                      >
                        <option value="WHOLE_EXAM">Nộp tệp chung cho cả bài thi (tối đa 5 tệp kiểu Google Classroom)</option>
                        <option value="PER_QUESTION">Nộp tệp riêng cho từng câu hỏi</option>
                      </select>
                      <p className="text-[10.5px] text-[var(--color-muted)]">
                        Chọn <b>Nộp tệp chung</b> giúp thí sinh đính kèm tối đa 5 tệp rời (hoặc 1 tệp .zip) tại thẻ Bài làm của bạn, Giảng viên vẫn chấm điểm từng câu độc lập.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div className="space-y-1">
                        <label htmlFor="session-max-file-mb" className="block text-[11px] font-semibold text-[var(--color-ink-2)]">
                          Dung lượng tệp tối đa (MB)
                        </label>
                        <input
                          id="session-max-file-mb"
                          type="number"
                          min={1}
                          max={200}
                          value={proctorConfig.submissionPolicy?.maxFileSizeMB ?? 50}
                          onChange={(e) =>
                            setProctorConfig((prev) => ({
                              ...prev,
                              submissionPolicy: {
                                ...prev.submissionPolicy,
                                maxFileSizeMB: Math.max(1, Math.min(200, Number(e.target.value) || 50)),
                              },
                            }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs font-mono font-bold text-[var(--color-ink)]"
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="session-allowed-ext" className="block text-[11px] font-semibold text-[var(--color-ink-2)]">
                          Đuôi tệp cho phép (để trống = mặc định an toàn)
                        </label>
                        <input
                          id="session-allowed-ext"
                          type="text"
                          value={allowedExtInput}
                          onChange={(e) => {
                            const val = e.target.value;
                            setAllowedExtInput(val);
                            setProctorConfig((prev) => ({
                              ...prev,
                              submissionPolicy: {
                                ...prev.submissionPolicy,
                                allowedExtensions: val.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
                              },
                            }));
                          }}
                          placeholder="VD: .zip, .sql, .docx, .vpp"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs font-mono text-[var(--color-ink)]"
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="session-filename-rule" className="block text-[11px] font-semibold text-[var(--color-ink-2)]">
                          Quy tắc đặt tên tệp nộp
                        </label>
                        <select
                          id="session-filename-rule"
                          value={proctorConfig.submissionPolicy?.filenameRule || 'NONE'}
                          onChange={(e) =>
                            setProctorConfig((prev) => ({
                              ...prev,
                              submissionPolicy: {
                                ...prev.submissionPolicy,
                                filenameRule: e.target.value as any,
                              },
                            }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs text-[var(--color-ink)]"
                        >
                          <option value="NONE">Không ràng buộc</option>
                          <option value="STARTS_WITH_MSSV">Bắt đầu bằng MSSV (VD: 2310900087_...)</option>
                          <option value="MSSV_UNDERSCORE">MSSV_TenKhongDau (không dấu/khoảng trắng)</option>
                          <option value="CUSTOM_REGEX">Mẫu Regex tùy chỉnh</option>
                        </select>
                      </div>
                    </div>

                    {proctorConfig.submissionPolicy?.filenameRule === 'CUSTOM_REGEX' && (
                      <div className="space-y-1">
                        <label htmlFor="session-custom-regex" className="block text-[11px] font-semibold text-[var(--color-ink-2)]">
                          Biểu thức Regex kiểm tra tên tệp (hỗ trợ placeholder {'{MSSV}'})
                        </label>
                        <input
                          id="session-custom-regex"
                          type="text"
                          value={proctorConfig.submissionPolicy?.customFilenameRegex || ''}
                          onChange={(e) =>
                            setProctorConfig((prev) => ({
                              ...prev,
                              submissionPolicy: {
                                ...prev.submissionPolicy,
                                customFilenameRegex: e.target.value,
                              },
                            }))
                          }
                          placeholder="VD: ^{MSSV}_[A-Za-z0-9_-]+$"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs font-mono text-[var(--color-ink)]"
                        />
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-4">
                      <label className="flex items-center space-x-1.5 text-[11px] text-[var(--color-ink)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(proctorConfig.submissionPolicy?.strictFilenameRule)}
                          onChange={(e) =>
                            setProctorConfig((prev) => ({
                              ...prev,
                              submissionPolicy: {
                                ...prev.submissionPolicy,
                                strictFilenameRule: e.target.checked,
                              },
                            }))
                          }
                          className="rounded border-[var(--color-rule)] text-emerald-700"
                        />
                        <span>Chặn nộp nếu sai quy tắc tên tệp</span>
                      </label>
                      <label className="flex items-center space-x-1.5 text-[11px] text-[var(--color-ink)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(proctorConfig.submissionPolicy?.rejectBuildJunkInZip)}
                          onChange={(e) =>
                            setProctorConfig((prev) => ({
                              ...prev,
                              submissionPolicy: {
                                ...prev.submissionPolicy,
                                rejectBuildJunkInZip: e.target.checked,
                              },
                            }))
                          }
                          className="rounded border-[var(--color-rule)] text-emerald-700"
                        />
                        <span>Chặn tệp .zip chứa thư mục rác (node_modules, .git, venv)</span>
                      </label>
                    </div>
                  </div>

                  {/* Khóa môi trường thi: Safe Exam Browser / chia sẻ màn hình / ExamGuard Agent */}
                  {(proctorConfig.requireSebLockdown || proctorConfig.requireScreenShare || proctorConfig.requireProcessAgent) && (
                    <div className="pt-2.5 border-t border-[var(--color-rule)] space-y-2.5">
                      <span className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                        Khóa môi trường thi (máy chủ kiểm tra, không tin trình duyệt)
                      </span>

                      {proctorConfig.requireSebLockdown && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div className="space-y-1">
                            <label htmlFor="session-seb-config-keys" className="block text-[11px] font-semibold text-[var(--color-ink-2)]">
                              SEB Config Key (mỗi dòng 1 khóa, 64 ký tự hex)
                            </label>
                            <textarea
                              id="session-seb-config-keys"
                              rows={2}
                              value={sebConfigKeysInput}
                              onChange={(e) => {
                                const val = e.target.value;
                                setSebConfigKeysInput(val);
                                setProctorConfig((prev) => ({
                                  ...prev,
                                  sebConfigKeys: val.split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean),
                                }));
                              }}
                              placeholder="Copy từ SEB Config Tool → Config Key"
                              className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-[11px] font-mono text-[var(--color-ink)]"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="session-seb-bek" className="block text-[11px] font-semibold text-[var(--color-ink-2)]">
                              Browser Exam Key (tuỳ chọn)
                            </label>
                            <textarea
                              id="session-seb-bek"
                              rows={2}
                              value={sebBekInput}
                              onChange={(e) => {
                                const val = e.target.value;
                                setSebBekInput(val);
                                setProctorConfig((prev) => ({
                                  ...prev,
                                  sebBrowserExamKeys: val.split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean),
                                }));
                              }}
                              placeholder="Browser Exam Key hiển thị trong SEB"
                              className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-[11px] font-mono text-[var(--color-ink)]"
                            />
                          </div>
                          {(proctorConfig.sebConfigKeys.some((k) => !/^[a-f0-9]{64}$/.test(k)) ||
                            proctorConfig.sebBrowserExamKeys.some((k) => !/^[a-f0-9]{64}$/.test(k))) && (
                            <p className="sm:col-span-2 text-[11px] text-rose-600 dark:text-rose-400">
                              Có khóa không đúng định dạng 64 ký tự hex — khóa sai sẽ bị server bỏ qua.
                            </p>
                          )}
                          <p className="sm:col-span-2 text-[11px] text-[var(--color-muted)]">
                            Để trống cả hai ô: server chỉ kiểm tra User-Agent (mức yếu, có thể bị giả mạo). Muốn ép thật, hãy mở tệp .seb trong SEB Config Tool,
                            lưu lại rồi copy Config Key dán vào đây.
                          </p>
                        </div>
                      )}

                      {proctorConfig.requireScreenShare && (
                        <div className="space-y-1 max-w-xs">
                          <label htmlFor="session-screen-interval" className="block text-[11px] font-semibold text-[var(--color-ink-2)]">
                            Chu kỳ chụp màn hình (10–60 giây, mặc định 20)
                          </label>
                          <input
                            id="session-screen-interval"
                            type="number"
                            min={10}
                            max={60}
                            value={proctorConfig.screenSnapshotIntervalSec}
                            onChange={(e) =>
                              setProctorConfig((prev) => ({
                                ...prev,
                                screenSnapshotIntervalSec: Math.max(10, Math.min(60, Number(e.target.value) || 20)),
                              }))
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs font-mono font-bold text-[var(--color-ink)]"
                          />
                          <p className="text-[11px] text-[var(--color-muted)]">
                            Ảnh nén ~45 KB mỗi lần; 200 thí sinh ≈ 4 Mbps và ~10 MB RAM máy chủ.
                          </p>
                        </div>
                      )}

                      {proctorConfig.requireProcessAgent && (
                        <p className="text-[11px] text-[var(--color-muted)]">
                          Thí sinh chạy ExamGuardAgent.ps1 (chỉ Windows) để báo cáo ứng dụng đang mở. Đối chiếu với danh sách “Phần mềm ngoài được phép” phía trên.
                          Agent giúp phát hiện, không chống được người cố ý sửa script.
                        </p>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2.5 border-t border-[var(--color-rule)]">
                    <div className="space-y-1">
                      <label htmlFor="session-cfg-early" className="block text-[11px] font-semibold text-[var(--color-ink-2)]">
                        Mở phòng trước (phút)
                      </label>
                      <input
                        id="session-cfg-early"
                        type="number"
                        min={0}
                        max={240}
                        disabled={!proctorConfig.enableEarlyEntryLimit}
                        value={proctorConfig.earlyCheckInMinutes}
                        onChange={(e) => setProctorConfig((prev) => ({ ...prev, earlyCheckInMinutes: Math.max(0, Number(e.target.value) || 0) }))}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs font-mono font-bold text-[var(--color-ink)] disabled:opacity-50"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="session-cfg-late" className="block text-[11px] font-semibold text-[var(--color-ink-2)]">
                        Vào muộn tối đa (phút)
                      </label>
                      <input
                        id="session-cfg-late"
                        type="number"
                        min={1}
                        max={120}
                        disabled={!proctorConfig.enableLateLock15m}
                        value={proctorConfig.lateLockMinutes}
                        onChange={(e) => setProctorConfig((prev) => ({ ...prev, lateLockMinutes: Math.max(1, Number(e.target.value) || 15) }))}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs font-mono font-bold text-[var(--color-ink)] disabled:opacity-50"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="session-cfg-wcfps" className="block text-[11px] font-semibold text-[var(--color-ink-2)]">
                        FPS Webcam (5–30)
                      </label>
                      <input
                        id="session-cfg-wcfps"
                        type="number"
                        min={5}
                        max={30}
                        value={proctorConfig.webcamCaptureFps}
                        onChange={(e) => setProctorConfig((prev) => ({ ...prev, webcamCaptureFps: Math.max(5, Math.min(30, Number(e.target.value) || 15)) }))}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs font-mono font-bold text-[var(--color-ink)]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="session-cfg-livefps" className="block text-[11px] font-semibold text-[var(--color-ink-2)]">
                        FPS Live Giám thị (1–10)
                      </label>
                      <input
                        id="session-cfg-livefps"
                        type="number"
                        min={1}
                        max={10}
                        value={proctorConfig.proctorLiveFeedFps}
                        onChange={(e) => setProctorConfig((prev) => ({ ...prev, proctorLiveFeedFps: Math.max(1, Math.min(10, Number(e.target.value) || 2)) }))}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs font-mono font-bold text-[var(--color-ink)]"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Hàng 5: Cán bộ coi thi 1, 2 & Thanh tra */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="session-proctor1-select" className="text-xs font-semibold text-[var(--color-ink)] flex items-center space-x-1.5">
                <UserCheck className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                <span>Giám thị 1 (Chính)</span>
              </label>
              <select
                id="session-proctor1-select"
                value={proctor1}
                onChange={(e) => setProctor1(e.target.value)}
                className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl px-3 py-2.5 text-base sm:text-xs text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
              >
                <option value="">-- Chọn Giám thị 1 --</option>
                {teachers.map((t) => {
                  const isAuthor = paperAuthorIds.has(String(t._id));
                  return (
                    <option key={t._id} value={t._id}>
                      {t.fullName || t.name} {isAuthor ? '(Tác giả đề - RULE-SEC-01)' : `(${t.role?.name || t.email})`}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="session-proctor2-select" className="text-xs font-semibold text-[var(--color-ink)] flex items-center space-x-1.5">
                <UserCheck className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                <span>Giám thị 2 (Phụ)</span>
              </label>
              <select
                id="session-proctor2-select"
                value={proctor2}
                onChange={(e) => setProctor2(e.target.value)}
                className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl px-3 py-2.5 text-base sm:text-xs text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
              >
                <option value="">-- Không có --</option>
                {teachers.map((t) => {
                  const isAuthor = paperAuthorIds.has(String(t._id));
                  return (
                    <option key={t._id} value={t._id}>
                      {t.fullName || t.name} {isAuthor ? '(Tác giả đề - RULE-SEC-01)' : `(${t.role?.name || t.email})`}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="session-inspector-select" className="text-xs font-semibold text-[var(--color-ink)] flex items-center space-x-1.5">
                <Shield className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                <span>Cán bộ thanh tra</span>
              </label>
              <select
                id="session-inspector-select"
                value={inspector}
                onChange={(e) => setInspector(e.target.value)}
                className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl px-3 py-2.5 text-base sm:text-xs text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
              >
                <option value="">-- Không phân công --</option>
                {teachers.map((t) => (
                  <option key={t._id} value={t._id}>
                    {t.fullName || t.name} ({t.role?.name || t.email})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Hàng 6: Xếp nhanh thí sinh ngay khi tạo mới */}
          {!isEditMode && (
            <div className="p-4 rounded-2xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center space-x-2">
                  <Users className="w-4 h-4 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                  <span className="text-xs font-bold text-[var(--color-ink)]">Xếp danh sách thí sinh ngay (Tùy chọn)</span>
                </div>
                <div className="flex items-center space-x-1 p-1 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] text-[11px]">
                  {[
                    { id: 'NONE', label: 'Xếp sau' },
                    { id: 'CLASS', label: 'Theo Lớp học' },
                    { id: 'FILE', label: 'Từ File Excel/CSV/TXT' },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setAssignMode(m.id as any)}
                      className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer transition ${
                        assignMode === m.id
                          ? 'eg-btn-gradient text-white shadow-xs'
                          : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {assignMode === 'CLASS' && (
                <div className="space-y-2">
                  {classes.length === 0 ? (
                    <p className="text-xs text-[var(--color-ink-2)]">Không có danh sách lớp học nào trong hệ thống.</p>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-36 overflow-y-auto pr-1">
                        {classes.map((cls) => {
                          const checked = selectedClassIds.includes(cls._id);
                          const count = Array.isArray(cls.students) ? cls.students.length : 0;
                          return (
                            <label
                              key={cls._id}
                              className={`flex items-center justify-between p-2 rounded-xl border text-xs cursor-pointer transition ${
                                checked
                                  ? 'bg-[var(--color-electric)]/10 border-[var(--color-azure)] text-[var(--color-ink)] font-semibold'
                                  : 'bg-[var(--color-paper)] border-[var(--color-rule)] text-[var(--color-ink-2)]'
                              }`}
                            >
                              <span className="flex items-center space-x-2 truncate">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    setSelectedClassIds((prev) =>
                                      e.target.checked ? [...prev, cls._id] : prev.filter((id) => id !== cls._id)
                                    );
                                  }}
                                />
                                <span className="truncate">{cls.code} - {cls.name}</span>
                              </span>
                              <span className="font-mono text-[11px] shrink-0 ml-2">{count} SV</span>
                            </label>
                          );
                        })}
                      </div>
                      {selectedClassIds.length > 0 && effectiveRoomCap && estimatedClassStudentsCount > effectiveRoomCap.available && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-400 font-semibold">
                          Cảnh báo: Số SV ước tính ({estimatedClassStudentsCount}) vượt quá sức chứa khả dụng của phòng ({effectiveRoomCap.available} chỗ).
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}

              {assignMode === 'FILE' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="px-3.5 py-2 rounded-xl eg-btn-gradient text-white text-xs font-bold flex items-center space-x-1.5 cursor-pointer shadow-sm">
                        {parsingFile ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>{parsingFile ? 'Đang đối chiếu...' : 'Chọn tệp (.xlsx, .xls, .csv, .txt)'}</span>
                        <input
                          type="file"
                          accept=".xlsx,.xls,.csv,.txt"
                          onChange={handleUploadStudentFile}
                          disabled={parsingFile}
                          className="hidden"
                        />
                      </label>

                      <button
                        type="button"
                        onClick={handleDownloadStudentTemplate}
                        className="px-3 py-2 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs font-semibold text-[var(--color-ink)] hover:opacity-90 flex items-center space-x-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                        <span>Tải file mẫu</span>
                      </button>
                    </div>
                    <span className="text-[11px] text-[var(--color-ink-2)]">
                      Cột hỗ trợ: MSSV, Email, Họ tên, SBD (tùy chọn), Vị trí bàn (tùy chọn)
                    </span>
                  </div>

                  {fileError && (
                    <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
                      {fileError}
                    </div>
                  )}

                  {fileParseResult && (
                    <div className="p-3 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] space-y-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2 font-semibold">
                        <span className="text-emerald-700 dark:text-emerald-400">
                          ✓ {fileParseResult.matched?.length || 0} SV hợp lệ sẵn sàng xếp
                        </span>
                        {fileParseResult.scheduleConflicts?.length > 0 && (
                          <span className="text-amber-700 dark:text-amber-400">
                            • {fileParseResult.scheduleConflicts.length} SV trùng lịch thi (bỏ qua)
                          </span>
                        )}
                        {fileParseResult.notFound?.length > 0 && (
                          <span className="text-rose-700 dark:text-rose-400">
                            • {fileParseResult.notFound.length} dòng không có trong DB (bỏ qua)
                          </span>
                        )}
                      </div>

                      {fileParseResult.roomCapacityInfo?.exceedsCapacity && (
                        <p className="text-[11px] text-rose-700 dark:text-rose-400 font-semibold">
                          Cảnh báo: {fileParseResult.matched.length} SV vượt quá {fileParseResult.roomCapacityInfo.remainingSeats} ghế khả dụng của phòng!
                        </p>
                      )}

                      {fileParseResult.notFound?.length > 0 && (
                        <div className="max-h-24 overflow-y-auto p-2 rounded-lg bg-rose-500/5 border border-rose-500/20 text-[11px] text-rose-800 dark:text-rose-300 space-y-0.5">
                          <div className="font-bold">Các dòng chưa có hồ sơ trong hệ thống (đã bỏ qua):</div>
                          {fileParseResult.notFound.slice(0, 10).map((nf: any, idx: number) => (
                            <div key={idx}>
                              Dòng {nf.rowNumber}: {nf.studentCode || nf.email || '—'} {nf.fullName ? `(${nf.fullName})` : ''}
                            </div>
                          ))}
                          {fileParseResult.notFound.length > 10 && (
                            <div>... và {fileParseResult.notFound.length - 10} dòng khác.</div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Buttons Action (sticky bottom để luôn bấm được trên màn hình di động 390x844) */}
          <div className="sticky bottom-0 z-10 bg-[var(--color-paper)] py-3 -mx-1 px-1 border-t border-[var(--color-rule)] flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--color-ink-2)]">
              {checkingConflicts ? 'Đang kiểm tra xung đột phòng & giám thị...' : conflicts.length === 0 ? '✓ Không có xung đột lịch' : ''}
            </span>
            <div className="flex items-center space-x-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink)] hover:opacity-90 text-xs font-semibold transition cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="submit"
                disabled={loading || conflicts.length > 0}
                className="px-6 py-2.5 rounded-xl eg-btn-gradient text-white text-xs font-bold shadow-md transition flex items-center space-x-2 active:scale-95 disabled:opacity-50 cursor-pointer"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Đang lưu ca thi...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    <span>{isEditMode ? 'Lưu Thay Đổi' : 'Lưu & Kích Hoạt Ca Thi'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      )}
    </Modal>
  );
}
