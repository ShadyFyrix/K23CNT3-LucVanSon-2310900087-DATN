import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Search,
  UserPlus,
  Trash2,
  Edit2,
  Check,
  Printer,
  Shield,
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  Camera,
  Users,
  Info,
  Upload,
  Download,
  FileSpreadsheet,
  Loader2
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { apiClient } from '../../api/apiClient';
import { FaceRegistrationModal } from '../../components/FaceRegistrationModal';
import { ConfirmDialog } from '../../components/ConfirmDialog';

interface CandidateManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  session: {
    _id: string;
    code: string;
    title: string;
    room?: {
      code: string;
      capacity: number;
      rows?: number;
      cols?: number;
      layoutConfig?: any;
      customSeats?: any[];
    };
    durationMinutes?: number;
  } | null;
  onRefreshParent?: () => void;
}

interface ExamStudentItem {
  _id: string;
  sessionId?: string;
  session?: string;
  candidateCode: string;
  seatRow: number;
  seatCol: number;
  status: string;
  score?: number;
  student?: {
    _id: string;
    fullName: string;
    studentCode: string;
    email: string;
    phone?: string;
    avatar?: string;
    faceImage?: string;
    isFaceKyc?: boolean;
    classId?: { name: string };
  };
  studentId?: {
    _id: string;
    fullName: string;
    studentCode: string;
    email: string;
    phone?: string;
    avatar?: string;
    faceImage?: string;
    isFaceKyc?: boolean;
    classId?: { name: string };
  };
}

interface StudentOption {
  _id: string;
  fullName: string;
  studentCode: string;
  email: string;
  isFaceKyc?: boolean;
  class?: { _id?: string; name?: string; code?: string };
  classId?: { _id?: string; name?: string; code?: string };
}

interface ClassOption {
  _id: string;
  name: string;
  code: string;
}

function getDisabledSeatsFromRoom(room: any): Set<string> {
  const disabled = new Set<string>();
  if (!room) return disabled;
  const addKey = (raw: any) => {
    const m = String(raw || '').trim().toUpperCase().match(/^[RH]?(\d+)\s*[-_:,C]\s*C?(\d+)$/i);
    if (m) disabled.add(`${Number(m[1])}-${Number(m[2])}`);
  };
  (room.layoutConfig?.disabledSeats || []).forEach(addKey);
  (room.disabledSeats || []).forEach(addKey);
  (room.customSeats || []).forEach((cs: any) => {
    if (String(cs?.status || '').toUpperCase() === 'DISABLED') {
      if (cs.row && cs.col) disabled.add(`${Number(cs.row)}-${Number(cs.col)}`);
      else addKey(cs.id || cs.label);
    }
  });
  return disabled;
}

function getStudentStatusBadge(status: string) {
  switch (status) {
    case 'SUBMITTED':
    case 'COMPLETED':
      return {
        label: 'Đã nộp bài',
        cls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20',
      };
    case 'IN_EXAM':
    case 'IN_PROGRESS':
      return {
        label: 'Đang làm bài',
        cls: 'bg-[var(--color-electric)]/10 text-blue-700 dark:text-[var(--color-azure)] border border-[var(--color-azure)]/20',
      };
    case 'CHECKED_IN':
      return {
        label: 'Đã điểm danh',
        cls: 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-400 border border-cyan-500/20',
      };
    case 'SUSPICIOUS':
      return {
        label: 'Cần chú ý',
        cls: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30',
      };
    case 'SUSPENDED':
      return {
        label: 'Đình chỉ thi',
        cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-400 border border-rose-500/30',
      };
    case 'ABSENT':
      return {
        label: 'Vắng thi',
        cls: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border border-slate-500/30',
      };
    default:
      return {
        label: 'Sẵn sàng',
        cls: 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] border border-[var(--color-rule)]',
      };
  }
}

export function CandidateManagerModal({
  isOpen,
  onClose,
  session,
  onRefreshParent,
}: CandidateManagerModalProps) {
  const [loading, setLoading] = useState(false);
  const [sessionDetail, setSessionDetail] = useState<any>(null);
  const [candidates, setCandidates] = useState<ExamStudentItem[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterKyc, setFilterKyc] = useState<'ALL' | 'KYC' | 'NOT_KYC'>('ALL');
  const [conflictWarningList, setConflictWarningList] = useState<string[]>([]);

  // Chỉnh sửa SBD inline
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingCode, setEditingCode] = useState('');
  const [editingSeatRow, setEditingSeatRow] = useState<number>(1);
  const [editingSeatCol, setEditingSeatCol] = useState<number>(1);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Panel 1: Sinh SBD tự động
  const [showAutoSbdForm, setShowAutoSbdForm] = useState(false);
  const [sbdPrefix, setSbdPrefix] = useState('SBD-');
  const [sbdStartNum, setSbdStartNum] = useState(1);
  const [sbdPadLength, setSbdPadLength] = useState(3);
  const [sbdSortBy, setSbdSortBy] = useState<'NAME' | 'STUDENT_CODE' | 'SEAT'>('NAME');
  const [isGeneratingSbd, setIsGeneratingSbd] = useState(false);

  // Panel 2: Thêm thí sinh vào ca
  const [showAddStudentForm, setShowAddStudentForm] = useState(false);
  const [allStudents, setAllStudents] = useState<StudentOption[]>([]);
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [selectedClassId, setSelectedClassId] = useState<string>('ALL');
  const [studentSearchTerm, setStudentSearchTerm] = useState('');
  const [isAddingStudent, setIsAddingStudent] = useState(false);
  const [isBulkAddingClass, setIsBulkAddingClass] = useState(false);

  // Panel 3: Nhập từ File Excel/CSV/TXT
  const [showImportFileForm, setShowImportFileForm] = useState(false);
  const [parsingFile, setParsingFile] = useState(false);
  const [importingFromFile, setImportingFromFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileParseResult, setFileParseResult] = useState<any | null>(null);

  // Face KYC Modal & xác nhận xóa
  const [kycCandidate, setKycCandidate] = useState<ExamStudentItem | null>(null);
  const [confirmRemoveItem, setConfirmRemoveItem] = useState<ExamStudentItem | null>(null);
  const [isRemovingStudent, setIsRemovingStudent] = useState(false);

  const fetchSessionDetails = async () => {
    if (!session?._id) return;
    try {
      setLoading(true);
      const res = await apiClient.get(`/api/exam/sessions/${session._id}`);
      if (res.data && res.data.success) {
        setSessionDetail(res.data.data.session || null);
        setCandidates(res.data.data.students || []);
      }
    } catch (err: any) {
      console.error('Lỗi tải danh sách thí sinh:', err);
      toast.error('Không thể tải danh sách thí sinh');
    } finally {
      setLoading(false);
    }
  };

  const fetchAllStudents = async () => {
    try {
      const res = await apiClient.get('/api/students?limit=500');
      if (res.data && res.data.success) {
        const studentList = Array.isArray(res.data.data) ? res.data.data : (res.data.data?.students || []);
        setAllStudents(studentList);
      }
    } catch {
      try {
        const res2 = await apiClient.get('/api/academic/students?limit=500');
        if (res2.data) {
          const studentList = Array.isArray(res2.data.data)
            ? res2.data.data
            : (res2.data.data?.students || res2.data.students || []);
          setAllStudents(studentList);
        }
      } catch (e) {
        console.error('Không thể tải danh sách sinh viên trường:', e);
      }
    }

    try {
      const cRes = await apiClient.get('/api/classes');
      if (cRes.data && (cRes.data.success || Array.isArray(cRes.data.data))) {
        const classList = Array.isArray(cRes.data.data) ? cRes.data.data : (cRes.data.data?.classes || []);
        setClasses(classList);
      }
    } catch (cErr) {
      console.warn('Không thể tải danh sách lớp học:', cErr);
    }
  };

  useEffect(() => {
    if (isOpen && session?._id) {
      fetchSessionDetails();
      fetchAllStudents();
      setShowAutoSbdForm(false);
      setShowAddStudentForm(false);
      setShowImportFileForm(false);
      setFileParseResult(null);
      setFileError(null);
      setConflictWarningList([]);
      setEditingId(null);
    }
  }, [isOpen, session?._id]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !kycCandidate && !confirmRemoveItem) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, kycCandidate, confirmRemoveItem, onClose]);

  const activeRoom = sessionDetail?.room || session?.room || null;
  const disabledSeatsSet = useMemo(() => getDisabledSeatsFromRoom(activeRoom), [activeRoom]);
  const roomRows = activeRoom ? Math.max(1, Number(activeRoom.rows) || 5) : 99;
  const roomCols = activeRoom ? Math.max(1, Number(activeRoom.cols) || 8) : 10;
  const totalSeats = activeRoom ? roomRows * roomCols : null;
  const effectiveCapacity = activeRoom ? Math.max(0, (totalSeats || 0) - disabledSeatsSet.size) : null;

  if (!isOpen || !session) return null;

  const filteredCandidates = candidates.filter((c) => {
    const student = c.student || c.studentId;
    const nameMatch = student?.fullName?.toLowerCase().includes(searchTerm.toLowerCase()) || false;
    const codeMatch = student?.studentCode?.toLowerCase().includes(searchTerm.toLowerCase()) || false;
    const sbdMatch = c.candidateCode?.toLowerCase().includes(searchTerm.toLowerCase()) || false;
    if (!(nameMatch || codeMatch || sbdMatch)) return false;

    if (filterKyc === 'KYC') return !!student?.isFaceKyc;
    if (filterKyc === 'NOT_KYC') return !student?.isFaceKyc;
    return true;
  });

  const totalCount = candidates.length;
  const kycCount = candidates.filter((c) => (c.student || c.studentId)?.isFaceKyc).length;
  const notKycCount = totalCount - kycCount;

  const handleStartEdit = (item: ExamStudentItem) => {
    setEditingId(item._id);
    setEditingCode(item.candidateCode || '');
    setEditingSeatRow(item.seatRow || 1);
    setEditingSeatCol(item.seatCol || 1);
  };

  const handleSaveEdit = async (item: ExamStudentItem) => {
    if (!editingCode.trim()) {
      toast.error('Số báo danh không được để trống');
      return;
    }
    try {
      setIsSavingEdit(true);
      const res = await apiClient.put(`/api/exam/sessions/${session._id}/students/${item._id}`, {
        candidateCode: editingCode.trim().toUpperCase(),
        seatRow: editingSeatRow,
        seatCol: editingSeatCol,
      });
      if (res.data && res.data.success) {
        toast.success(res.data.message || `Đã cập nhật SBD: ${editingCode.trim().toUpperCase()}`);
        setEditingId(null);
        fetchSessionDetails();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi cập nhật số báo danh & vị trí bàn');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleGenerateSbd = async () => {
    try {
      setIsGeneratingSbd(true);
      const pad = Number(sbdPadLength) || 3;
      const res = await apiClient.post(`/api/exam/sessions/${session._id}/generate-candidate-codes`, {
        prefix: sbdPrefix,
        startNum: Number(sbdStartNum) || 1,
        padding: pad,
        padLength: pad,
        sortBy: sbdSortBy,
      });
      if (res.data && res.data.success) {
        toast.success(res.data.message || 'Đã sinh số báo danh thành công!');
        setShowAutoSbdForm(false);
        fetchSessionDetails();
        if (onRefreshParent) onRefreshParent();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi sinh số báo danh tự động');
    } finally {
      setIsGeneratingSbd(false);
    }
  };

  const handleAddStudent = async (student: StudentOption) => {
    try {
      setIsAddingStudent(true);
      const nextNum = candidates.length + 1;
      const suggestedCode = `${sbdPrefix}${String(nextNum).padStart(sbdPadLength, '0')}`;
      const res = await apiClient.post(`/api/exam/sessions/${session._id}/add-student`, {
        studentId: student._id,
        candidateCode: suggestedCode,
      });
      if (res.data && res.data.success) {
        toast.success(`Đã thêm thí sinh ${student.fullName} vào ca thi!`);
        fetchSessionDetails();
        if (onRefreshParent) onRefreshParent();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Không thể thêm thí sinh');
    } finally {
      setIsAddingStudent(false);
    }
  };

  const handleRemoveStudent = async (item: ExamStudentItem) => {
    try {
      setIsRemovingStudent(true);
      const res = await apiClient.delete(`/api/exam/sessions/${session._id}/students/${item._id}`);
      if (res.data && res.data.success) {
        toast.success('Đã xóa thí sinh khỏi ca thi');
        setConfirmRemoveItem(null);
        fetchSessionDetails();
        if (onRefreshParent) onRefreshParent();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi xóa thí sinh');
    } finally {
      setIsRemovingStudent(false);
    }
  };

  const enrolledStudentIds = new Set(
    candidates
      .map((c) => {
        const s = c.student || c.studentId;
        return (typeof s === 'object' ? s?._id : s)?.toString();
      })
      .filter(Boolean)
  );

  const availableStudentsToAdd = allStudents
    .filter((st) => !enrolledStudentIds.has(st._id?.toString()))
    .filter((st) => {
      if (selectedClassId !== 'ALL') {
        const stClass = st.class || st.classId;
        const stClassId = stClass?._id ? String(stClass._id) : '';
        const stClassCode = stClass?.code || '';
        if (stClassId !== selectedClassId && stClassCode !== selectedClassId) return false;
      }
      if (!studentSearchTerm.trim()) return true;
      const term = studentSearchTerm.trim().toLowerCase();
      return (
        st.studentCode?.toLowerCase().includes(term) ||
        st.fullName?.toLowerCase().includes(term) ||
        st.email?.toLowerCase().includes(term)
      );
    });

  const handleBulkAddClass = async () => {
    if (availableStudentsToAdd.length === 0) {
      toast.error('Không có sinh viên nào để thêm');
      return;
    }
    const studentIdsToAdd = availableStudentsToAdd.map((st) => st._id);
    try {
      setIsBulkAddingClass(true);
      const res = await apiClient.post(`/api/exam/sessions/${session._id}/bulk-add-students`, {
        studentIds: studentIdsToAdd,
      });
      if (res.data && res.data.success) {
        toast.success(res.data.message || `Đã thêm ${studentIdsToAdd.length} sinh viên vào ca thi!`);
        if (Array.isArray(res.data.skippedConflicts) && res.data.skippedConflicts.length > 0) {
          setConflictWarningList(res.data.skippedConflicts);
        }
        fetchSessionDetails();
        if (onRefreshParent) onRefreshParent();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi thêm sinh viên vào ca thi');
      if (Array.isArray(err.response?.data?.skippedConflicts)) {
        setConflictWarningList(err.response.data.skippedConflicts);
      }
    } finally {
      setIsBulkAddingClass(false);
    }
  };

  const handleDownloadTemplate = async () => {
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
      toast.error('Không thể tải tệp mẫu');
    }
  };

  const handleParseStudentFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setFileError(null);
    setFileParseResult(null);
    setParsingFile(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('sessionId', session._id);

      const res = await apiClient.post('/api/exam/sessions/parse-student-file', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      if (res.data?.success) {
        setFileParseResult(res.data.data);
        toast.success(`Đã phân tích "${file.name}": ${res.data.data.matched?.length || 0} sinh viên sẵn sàng thêm.`);
      }
    } catch (err: any) {
      const msg = err.response?.data?.message || 'Không thể đọc tệp danh sách sinh viên';
      setFileError(msg);
      toast.error(msg);
    } finally {
      setParsingFile(false);
    }
  };

  const handleConfirmImportFromFile = async () => {
    const matched = fileParseResult?.matched || [];
    if (matched.length === 0) {
      toast.error('Không có sinh viên hợp lệ nào để thêm vào ca thi!');
      return;
    }

    try {
      setImportingFromFile(true);
      const res = await apiClient.post(`/api/exam/sessions/${session._id}/bulk-add-students`, {
        studentAssignments: matched.map((m: any) => ({
          studentId: m.studentId,
          candidateCode: m.candidateCode || undefined,
          seatRow: m.seatRow || undefined,
          seatCol: m.seatCol || undefined,
        })),
      });

      if (res.data?.success) {
        toast.success(res.data.message || `Đã nhập ${res.data.count} sinh viên từ file!`);
        if (Array.isArray(res.data.skippedConflicts) && res.data.skippedConflicts.length > 0) {
          setConflictWarningList(res.data.skippedConflicts);
        }
        setFileParseResult(null);
        setShowImportFileForm(false);
        fetchSessionDetails();
        if (onRefreshParent) onRefreshParent();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Không thể nhập danh sách sinh viên từ file');
    } finally {
      setImportingFromFile(false);
    }
  };

  const handlePrintList = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/80 backdrop-blur-md">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="candidate-manager-title"
        className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-2xl w-full max-w-6xl h-[90dvh] max-h-[90dvh] flex flex-col shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <div className="p-3 sm:p-5 border-b border-[var(--color-rule)] flex items-start sm:items-center justify-between gap-2 bg-[var(--color-paper-2)] shrink-0">
          <div className="space-y-0.5 sm:space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs text-[var(--color-ink-2)]">
              <span className="font-mono text-blue-700 dark:text-[var(--color-azure)] font-bold bg-[var(--color-electric)]/10 px-2 py-0.5 rounded border border-[var(--color-azure)]/20">
                {session.code}
              </span>
              <span className="hidden sm:inline">•</span>
              <span>
                Phòng: <strong className="text-[var(--color-ink)]">{activeRoom?.code || 'Online'}</strong>{' '}
                {activeRoom ? `(${effectiveCapacity}/${totalSeats})` : ''}
              </span>
              {disabledSeatsSet.size > 0 && (
                <>
                  <span>•</span>
                  <span className="text-amber-700 dark:text-amber-400 font-semibold">
                    {disabledSeatsSet.size} ghế hỏng
                  </span>
                </>
              )}
              <span className="hidden sm:inline">•</span>
              <span className="hidden sm:inline">Thời lượng: {session.durationMinutes || 60} phút</span>
            </div>
            <h2 id="candidate-manager-title" className="text-base sm:text-xl font-bold text-[var(--color-ink)] leading-snug truncate">
              Quản lý Thí sinh &amp; Lập Số Báo Danh (SBD)
            </h2>
            <p className="text-xs text-[var(--color-ink-2)] line-clamp-1">{session.title}</p>
          </div>

          <div className="flex items-center space-x-1.5 sm:space-x-3 shrink-0">
            <button
              type="button"
              onClick={fetchSessionDetails}
              disabled={loading}
              aria-label="Tải lại danh sách thí sinh"
              className="p-2 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] transition disabled:opacity-50 cursor-pointer"
              title="Tải lại danh sách"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-cyan-600 dark:text-cyan-400' : ''}`} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handlePrintList}
              aria-label="In danh sách ca thi"
              title="In Danh Sách Ca Thi"
              className="flex items-center space-x-1.5 p-2 sm:px-3 sm:py-2 bg-[var(--color-paper)] hover:opacity-90 text-[var(--color-ink)] rounded-xl text-xs font-semibold transition border border-[var(--color-rule)] cursor-pointer"
            >
              <Printer className="w-4 h-4 text-[var(--color-ink-2)] shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">In Danh Sách Ca Thi</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng quản lý thí sinh"
              className="p-2 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] hover:bg-rose-500/15 hover:text-rose-700 dark:hover:text-rose-400 text-[var(--color-ink-2)] transition cursor-pointer"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Scrollable Modal Body */}
        <div data-testid="candidate-modal-scroll" className="flex-1 min-h-[220px] overflow-y-auto">
        {/* Stats Strip */}
        <div className="grid grid-cols-4 gap-1.5 p-2.5 sm:gap-3 sm:p-4 bg-[var(--color-paper-2)]/60 border-b border-[var(--color-rule)]">
          <div className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl sm:rounded-2xl p-2 sm:p-3 flex items-center justify-center sm:justify-start sm:space-x-3 text-center sm:text-left">
            <div className="hidden sm:flex w-10 h-10 rounded-xl bg-[var(--color-electric)]/10 items-center justify-center text-blue-700 dark:text-[var(--color-azure)] shrink-0">
              <Users className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] sm:text-[11px] text-[var(--color-ink-2)] font-medium truncate">Tổng TS</p>
              <p className="text-sm sm:text-lg font-bold text-[var(--color-ink)] font-mono tabular-nums">
                {totalCount}{effectiveCapacity !== null ? `/${effectiveCapacity}` : ''}
              </p>
            </div>
          </div>

          <div className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl sm:rounded-2xl p-2 sm:p-3 flex items-center justify-center sm:justify-start sm:space-x-3 text-center sm:text-left">
            <div className="hidden sm:flex w-10 h-10 rounded-xl bg-emerald-500/10 items-center justify-center text-emerald-700 dark:text-emerald-400 shrink-0">
              <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] sm:text-[11px] text-[var(--color-ink-2)] font-medium truncate">Đã KYC</p>
              <p className="text-sm sm:text-lg font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">{kycCount}</p>
            </div>
          </div>

          <div className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl sm:rounded-2xl p-2 sm:p-3 flex items-center justify-center sm:justify-start sm:space-x-3 text-center sm:text-left">
            <div className="hidden sm:flex w-10 h-10 rounded-xl bg-amber-500/10 items-center justify-center text-amber-700 dark:text-amber-400 shrink-0">
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] sm:text-[11px] text-[var(--color-ink-2)] font-medium truncate">Chưa KYC</p>
              <p className="text-sm sm:text-lg font-bold text-amber-700 dark:text-amber-400 font-mono tabular-nums">{notKycCount}</p>
            </div>
          </div>

          <div className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl sm:rounded-2xl p-2 sm:p-3 flex items-center justify-center sm:justify-start sm:space-x-3 text-center sm:text-left">
            <div className="hidden sm:flex w-10 h-10 rounded-xl bg-[var(--color-electric)]/10 items-center justify-center text-blue-700 dark:text-[var(--color-azure)] shrink-0">
              <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] sm:text-[11px] text-[var(--color-ink-2)] font-medium truncate">Sẵn sàng</p>
              <p className="text-sm sm:text-lg font-bold text-cyan-700 dark:text-cyan-400 font-mono tabular-nums">
                {totalCount > 0 ? Math.round((kycCount / totalCount) * 100) : 0}%
              </p>
            </div>
          </div>
        </div>

        {/* Action Controls & Batch Tools */}
        <div className="p-2.5 sm:p-4 border-b border-[var(--color-rule)] bg-[var(--color-paper)] flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[280px]">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-[var(--color-ink-2)] absolute left-3 top-2.5 pointer-events-none" aria-hidden="true" />
              <input
                type="text"
                aria-label="Tìm theo số báo danh, họ tên hoặc mã sinh viên"
                placeholder="Tìm theo SBD, Tên, MSSV..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl pl-9 pr-4 py-2 text-base sm:text-xs text-[var(--color-ink)] placeholder-[var(--color-ink-2)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
              />
            </div>

            <div className="flex items-center space-x-1 bg-[var(--color-paper-2)] p-1 rounded-xl border border-[var(--color-rule)] text-xs">
              <button
                type="button"
                aria-pressed={filterKyc === 'ALL'}
                onClick={() => setFilterKyc('ALL')}
                className={`px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
                  filterKyc === 'ALL' ? 'bg-[var(--color-azure)] text-white font-bold shadow-xs' : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                }`}
              >
                Tất cả ({totalCount})
              </button>
              <button
                type="button"
                aria-pressed={filterKyc === 'KYC'}
                onClick={() => setFilterKyc('KYC')}
                className={`px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
                  filterKyc === 'KYC' ? 'bg-emerald-700 text-white font-bold' : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                }`}
              >
                Đã xác thực ({kycCount})
              </button>
              <button
                type="button"
                aria-pressed={filterKyc === 'NOT_KYC'}
                onClick={() => setFilterKyc('NOT_KYC')}
                className={`px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
                  filterKyc === 'NOT_KYC' ? 'bg-amber-400 text-slate-950 font-bold' : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                }`}
              >
                Chưa xác thực ({notKycCount})
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={showAutoSbdForm}
              onClick={() => {
                setShowAutoSbdForm(!showAutoSbdForm);
                setShowAddStudentForm(false);
                setShowImportFileForm(false);
              }}
              className={`flex items-center space-x-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                showAutoSbdForm
                  ? 'eg-btn-gradient text-white shadow-md'
                  : 'bg-[var(--color-electric)]/10 hover:bg-[var(--color-electric)]/20 text-blue-700 dark:text-[var(--color-azure)] border border-[var(--color-azure)]/30'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sinh SBD Hàng Loạt</span>
            </button>

            <button
              type="button"
              aria-expanded={showAddStudentForm}
              onClick={() => {
                setShowAddStudentForm(!showAddStudentForm);
                setShowAutoSbdForm(false);
                setShowImportFileForm(false);
              }}
              className={`flex items-center space-x-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                showAddStudentForm
                  ? 'eg-btn-gradient text-white shadow-md'
                  : 'bg-[var(--color-electric)]/10 hover:bg-[var(--color-electric)]/20 text-blue-700 dark:text-[var(--color-azure)] border border-[var(--color-azure)]/30'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Thêm Thí Sinh</span>
            </button>

            <button
              type="button"
              aria-expanded={showImportFileForm}
              onClick={() => {
                setShowImportFileForm(!showImportFileForm);
                setShowAutoSbdForm(false);
                setShowAddStudentForm(false);
              }}
              className={`flex items-center space-x-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                showImportFileForm
                  ? 'eg-btn-gradient text-white shadow-md'
                  : 'bg-teal-500/10 hover:bg-teal-500/20 text-teal-800 dark:text-teal-300 border border-teal-500/30'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Nhập từ File</span>
            </button>
          </div>
        </div>

        {/* Cảnh báo sinh viên bị bỏ qua do trùng lịch thi */}
        {conflictWarningList.length > 0 && (
          <div className="mx-4 mt-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/40 text-xs text-amber-800 dark:text-amber-300 flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="font-bold flex items-center space-x-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Đã bỏ qua {conflictWarningList.length} sinh viên bị trùng giờ thi với ca khác:</span>
              </div>
              <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                {conflictWarningList.slice(0, 8).map((msg, i) => (
                  <li key={i}>{msg}</li>
                ))}
                {conflictWarningList.length > 8 && <li>... và {conflictWarningList.length - 8} sinh viên khác.</li>}
              </ul>
            </div>
            <button
              type="button"
              onClick={() => setConflictWarningList([])}
              className="p-1 text-amber-700 hover:opacity-75 cursor-pointer"
              aria-label="Đóng cảnh báo"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Panel 1: Form Sinh SBD Tự Động */}
        {showAutoSbdForm && (
          <div className="p-5 bg-[var(--color-paper-2)] border-b border-[var(--color-azure)]/30">
            <div className="max-w-4xl space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-[var(--color-ink)] flex items-center space-x-2">
                  <Users className="w-4 h-4 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                  <span>Quy Tắc Tự Động Đánh Số Báo Danh (SBD) Cho Ca Thi</span>
                </h4>
                <button
                  type="button"
                  onClick={() => setShowAutoSbdForm(false)}
                  className="text-xs text-[var(--color-ink-2)] hover:text-[var(--color-ink)] cursor-pointer font-semibold"
                >
                  Đóng lại
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <label htmlFor="sbd-prefix-input" className="block text-[var(--color-ink-2)] mb-1 font-medium">
                    Tiền tố SBD
                  </label>
                  <input
                    id="sbd-prefix-input"
                    type="text"
                    value={sbdPrefix}
                    onChange={(e) => setSbdPrefix(e.target.value)}
                    placeholder="VD: SBD-, CA1-"
                    className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl px-3 py-2 text-base sm:text-xs text-[var(--color-ink)] font-mono focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] outline-none"
                  />
                  <span className="text-[11px] text-[var(--color-ink-2)]">VD: SBD-001, SBD-002...</span>
                </div>

                <div>
                  <label htmlFor="sbd-start-input" className="block text-[var(--color-ink-2)] mb-1 font-medium">
                    Số bắt đầu
                  </label>
                  <input
                    id="sbd-start-input"
                    type="number"
                    min="1"
                    value={sbdStartNum}
                    onChange={(e) => setSbdStartNum(parseInt(e.target.value) || 1)}
                    className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl px-3 py-2 text-base sm:text-xs text-[var(--color-ink)] font-mono focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] outline-none"
                  />
                  <span className="text-[11px] text-[var(--color-ink-2)]">Mặc định: 1</span>
                </div>

                <div>
                  <label htmlFor="sbd-pad-select" className="block text-[var(--color-ink-2)] mb-1 font-medium">
                    Số chữ số đệm 0
                  </label>
                  <select
                    id="sbd-pad-select"
                    value={sbdPadLength}
                    onChange={(e) => setSbdPadLength(parseInt(e.target.value) || 3)}
                    className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl px-3 py-2 text-base sm:text-xs text-[var(--color-ink)] font-mono focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] outline-none"
                  >
                    <option value={2}>2 chữ số (01, 02...)</option>
                    <option value={3}>3 chữ số (001, 002...)</option>
                    <option value={4}>4 chữ số (0001, 0002...)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="sbd-sort-select" className="block text-[var(--color-ink-2)] mb-1 font-medium">
                    Thứ tự sắp xếp
                  </label>
                  <select
                    id="sbd-sort-select"
                    value={sbdSortBy}
                    onChange={(e) => setSbdSortBy(e.target.value as any)}
                    className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl px-3 py-2 text-base sm:text-xs text-[var(--color-ink)] focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] outline-none"
                  >
                    <option value="NAME">Họ Tên Thí Sinh (A → Z)</option>
                    <option value="STUDENT_CODE">Mã Sinh Viên (MSSV)</option>
                    <option value="SEAT">Vị trí Bàn Thi (Hàng - Cột)</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <div className="text-xs text-blue-700 dark:text-[var(--color-azure)] flex items-center space-x-1.5">
                  <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Ví dụ: <strong>{sbdPrefix}{String(sbdStartNum).padStart(sbdPadLength, '0')}</strong>,{' '}
                    <strong>{sbdPrefix}{String(sbdStartNum + 1).padStart(sbdPadLength, '0')}</strong>... ({candidates.length} thí sinh).
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleGenerateSbd}
                  disabled={isGeneratingSbd || candidates.length === 0}
                  className="px-4 py-2 eg-btn-gradient text-white font-bold rounded-xl text-xs flex items-center space-x-1.5 transition disabled:opacity-50 shadow-md cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5 text-white" aria-hidden="true" />
                  <span>{isGeneratingSbd ? 'Đang cập nhật SBD...' : 'Áp Dụng Đánh SBD Ngay'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Panel 2: Form Thêm Thí Sinh Vào Ca */}
        {showAddStudentForm && (
          <div className="p-5 bg-[var(--color-paper-2)] border-b border-[var(--color-azure)]/30">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-[var(--color-ink)] flex items-center space-x-2">
                  <UserPlus className="w-4 h-4 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                  <span>Chọn Thí Sinh Từ Danh Sách Lớp / Toàn Trường Để Thêm Vào Ca Thi</span>
                </h4>
                <button
                  type="button"
                  onClick={() => setShowAddStudentForm(false)}
                  className="text-xs text-[var(--color-ink-2)] hover:text-[var(--color-ink)] cursor-pointer font-semibold"
                >
                  Đóng lại
                </button>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[var(--color-ink-2)] absolute left-3 top-2.5 pointer-events-none" aria-hidden="true" />
                  <input
                    type="text"
                    aria-label="Tìm sinh viên theo mã số, họ tên hoặc email"
                    placeholder="Gõ mã sinh viên (VD: 2310900087), họ tên hoặc email..."
                    value={studentSearchTerm}
                    onChange={(e) => setStudentSearchTerm(e.target.value)}
                    className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl pl-9 pr-4 py-2 text-base sm:text-xs text-[var(--color-ink)] focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] outline-none"
                  />
                </div>

                <div className="w-full sm:w-64">
                  <select
                    aria-label="Lọc sinh viên theo lớp học"
                    value={selectedClassId}
                    onChange={(e) => setSelectedClassId(e.target.value)}
                    className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl px-3 py-2 text-base sm:text-xs text-[var(--color-ink)] focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] outline-none"
                  >
                    <option value="ALL">Tất cả lớp (Toàn trường)</option>
                    {classes.map((c) => (
                      <option key={c._id} value={c._id}>
                        {c.code} - {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                {availableStudentsToAdd.length > 0 && (
                  <button
                    type="button"
                    onClick={handleBulkAddClass}
                    disabled={isBulkAddingClass || isAddingStudent}
                    className="px-3.5 py-2 eg-btn-gradient text-white rounded-xl text-xs font-bold transition flex items-center justify-center space-x-1.5 shadow-md disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <Users className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isBulkAddingClass ? 'Đang thêm...' : `+ Thêm tất cả (${availableStudentsToAdd.length} SV)`}</span>
                  </button>
                )}
              </div>

              <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
                {availableStudentsToAdd.length === 0 ? (
                  <div className="text-center py-6 border border-dashed border-[var(--color-rule)] rounded-xl bg-[var(--color-paper)]">
                    <p className="text-xs text-[var(--color-ink-2)] font-medium">Không tìm thấy sinh viên nào chưa có trong ca thi.</p>
                  </div>
                ) : (
                  availableStudentsToAdd.slice(0, 30).map((st) => {
                    const stClass = st.class || st.classId;
                    const className = typeof stClass === 'object' ? stClass?.code || stClass?.name : '';
                    return (
                      <div
                        key={st._id}
                        className="flex items-center justify-between p-3 bg-[var(--color-paper)] border border-[var(--color-rule)] hover:border-[var(--color-azure)]/40 rounded-xl transition"
                      >
                        <div className="flex items-center space-x-3">
                          <div className="w-9 h-9 rounded-full bg-[var(--color-electric)]/15 border border-[var(--color-azure)]/30 text-blue-700 dark:text-[var(--color-azure)] font-bold flex items-center justify-center text-xs">
                            {st.fullName?.charAt(0) || 'S'}
                          </div>
                          <div>
                            <div className="flex items-center space-x-2">
                              <p className="text-xs font-semibold text-[var(--color-ink)]">{st.fullName}</p>
                              {className && (
                                <span className="text-[11px] bg-[var(--color-paper-2)] text-[var(--color-ink-2)] px-1.5 py-0.5 rounded border border-[var(--color-rule)] font-mono">
                                  {className}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-[var(--color-ink-2)] mt-0.5">
                              MSSV: <span className="font-mono text-cyan-700 dark:text-cyan-400 font-bold">{st.studentCode}</span> • {st.email}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center space-x-2">
                          {st.isFaceKyc ? (
                            <span className="text-[11px] bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 px-2 py-0.5 rounded-full border border-emerald-500/20 font-bold flex items-center space-x-1">
                              <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                              <span>Đã xác thực</span>
                            </span>
                          ) : (
                            <span className="text-[11px] bg-amber-500/10 text-amber-800 dark:text-amber-400 px-2 py-0.5 rounded-full border border-amber-500/20 flex items-center space-x-1">
                              <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                              <span>Chưa xác thực</span>
                            </span>
                          )}

                          <button
                            type="button"
                            onClick={() => handleAddStudent(st)}
                            disabled={isAddingStudent || isBulkAddingClass}
                            className="px-3 py-1.5 eg-btn-gradient text-white text-xs font-bold rounded-lg transition disabled:opacity-50 flex items-center space-x-1 shadow-sm cursor-pointer"
                          >
                            <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>+ Thêm vào ca</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}

        {/* Panel 3: Nhập danh sách thí sinh từ File Excel/CSV/TXT */}
        {showImportFileForm && (
          <div className="p-5 bg-[var(--color-paper-2)] border-b border-teal-500/30 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-[var(--color-ink)] flex items-center space-x-2">
                <FileSpreadsheet className="w-4 h-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                <span>Nhập Danh Sách Thí Sinh Từ Tệp (Excel, CSV, TXT)</span>
              </h4>
              <button
                type="button"
                onClick={() => setShowImportFileForm(false)}
                className="text-xs text-[var(--color-ink-2)] hover:text-[var(--color-ink)] cursor-pointer font-semibold"
              >
                Đóng lại
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <label className="px-4 py-2 rounded-xl eg-btn-gradient text-white text-xs font-bold flex items-center space-x-1.5 cursor-pointer shadow-sm">
                  {parsingFile ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{parsingFile ? 'Đang phân tích tệp...' : 'Tải lên tệp danh sách'}</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv,.txt"
                    onChange={handleParseStudentFile}
                    disabled={parsingFile}
                    className="hidden"
                  />
                </label>

                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="px-3.5 py-2 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs font-semibold text-[var(--color-ink)] hover:opacity-90 flex items-center space-x-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                  <span>Tải File Mẫu (.xlsx)</span>
                </button>
              </div>
              <span className="text-[11px] text-[var(--color-ink-2)]">
                Hỗ trợ cột: MSSV, Email, Họ tên, SBD (tùy chọn), Vị trí bàn (tùy chọn)
              </span>
            </div>

            {fileError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
                {fileError}
              </div>
            )}

            {fileParseResult && (
              <div className="p-4 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3 font-semibold">
                    <span className="text-emerald-700 dark:text-emerald-400">
                      ✓ {fileParseResult.matched?.length || 0} SV hợp lệ sẵn sàng thêm
                    </span>
                    {fileParseResult.alreadyInSession?.length > 0 && (
                      <span className="text-[var(--color-ink-2)]">
                        • {fileParseResult.alreadyInSession.length} SV đã có trong ca
                      </span>
                    )}
                    {fileParseResult.scheduleConflicts?.length > 0 && (
                      <span className="text-amber-700 dark:text-amber-400">
                        • {fileParseResult.scheduleConflicts.length} SV trùng lịch thi (bỏ qua)
                      </span>
                    )}
                    {fileParseResult.duplicatesInFile?.length > 0 && (
                      <span className="text-amber-700 dark:text-amber-400">
                        • {fileParseResult.duplicatesInFile.length} dòng trùng trong file (đã bỏ qua bản lặp)
                      </span>
                    )}
                    {fileParseResult.notFound?.length > 0 && (
                      <span className="text-rose-700 dark:text-rose-400">
                        • {fileParseResult.notFound.length} dòng chưa có trong DB (bỏ qua)
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleConfirmImportFromFile}
                    disabled={importingFromFile || !fileParseResult.matched?.length || fileParseResult.roomCapacityInfo?.exceedsCapacity}
                    className="px-4 py-2 eg-btn-gradient text-white font-bold rounded-xl text-xs flex items-center space-x-1.5 shadow-md disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {importingFromFile
                        ? 'Đang xếp chỗ...'
                        : `Xác nhận thêm ${fileParseResult.matched?.length || 0} SV vào ca`}
                    </span>
                  </button>
                </div>

                {fileParseResult.roomCapacityInfo?.exceedsCapacity && (
                  <p className="text-xs text-rose-700 dark:text-rose-400 font-semibold">
                    Phòng {activeRoom?.code} chỉ còn {fileParseResult.roomCapacityInfo.remainingSeats} ghế trống khả dụng (không đủ chứa {fileParseResult.matched.length} sinh viên mới).
                  </p>
                )}

                {fileParseResult.notFound?.length > 0 && (
                  <div className="max-h-28 overflow-y-auto p-2.5 rounded-lg bg-rose-500/5 border border-rose-500/20 text-[11px] text-rose-800 dark:text-rose-300 space-y-0.5">
                    <div className="font-bold">Các dòng không tìm thấy hồ sơ trong hệ thống (đã bỏ qua):</div>
                    {fileParseResult.notFound.map((nf: any, i: number) => (
                      <div key={i}>
                        Dòng {nf.rowNumber}: {nf.studentCode || nf.email || '—'} {nf.fullName ? `(${nf.fullName})` : ''}
                      </div>
                    ))}
                  </div>
                )}

                {fileParseResult.duplicatesInFile?.length > 0 && (
                  <div className="max-h-24 overflow-y-auto p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-800 dark:text-amber-300 space-y-0.5">
                    <div className="font-bold">Các dòng bị trùng lặp ngay trong file tải lên (đã giữ bản đầu tiên):</div>
                    {fileParseResult.duplicatesInFile.map((dup: any, i: number) => (
                      <div key={i}>
                        Dòng {dup.rowNumber}: {dup.studentCode || dup.email || '—'} {dup.fullName ? `(${dup.fullName})` : ''}
                      </div>
                    ))}
                  </div>
                )}

                {fileParseResult.scheduleConflicts?.length > 0 && (
                  <div className="max-h-24 overflow-y-auto p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-800 dark:text-amber-300 space-y-0.5">
                    <div className="font-bold">Sinh viên bị trùng giờ thi với ca khác (đã bỏ qua):</div>
                    {fileParseResult.scheduleConflicts.map((sc: any, i: number) => (
                      <div key={i}>{sc.conflictReason}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Candidate Table Content */}
        <div className="p-4 sm:p-6 space-y-4">
          {loading ? (
            <div className="py-20 text-center text-[var(--color-ink-2)] space-y-2">
              <RefreshCw className="w-8 h-8 mx-auto animate-spin text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
              <p className="text-xs">Đang tải danh sách thí sinh phòng thi...</p>
            </div>
          ) : filteredCandidates.length === 0 ? (
            <div className="py-16 text-center bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-8 space-y-2">
              <Users className="w-10 h-10 mx-auto text-[var(--color-ink-2)] mb-2" aria-hidden="true" />
              <h4 className="text-sm font-bold text-[var(--color-ink)]">Chưa có thí sinh nào trong ca thi này</h4>
              <p className="text-xs text-[var(--color-ink-2)] max-w-md mx-auto">
                Nhấn nút "Thêm Thí Sinh" hoặc "Nhập từ File" phía trên để xếp chỗ và đánh số báo danh.
              </p>
              <div className="flex items-center justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddStudentForm(true)}
                  className="px-4 py-2 eg-btn-gradient text-white rounded-xl text-xs font-bold transition inline-flex items-center space-x-1.5 shadow-md cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>+ Thêm thí sinh</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowImportFileForm(true)}
                  className="px-4 py-2 bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink)] rounded-xl text-xs font-bold transition inline-flex items-center space-x-1.5 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                  <span>Nhập từ Excel/CSV</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="border border-[var(--color-rule)] rounded-2xl overflow-x-auto bg-[var(--color-paper)] shadow-sm">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[var(--color-paper-2)] border-b border-[var(--color-rule)] text-[var(--color-ink-2)] uppercase font-semibold text-[11px] tracking-wider">
                    <th className="py-3 px-4 w-12 text-center">STT</th>
                    <th className="py-3 px-4 w-36 whitespace-nowrap">Số Báo Danh (SBD)</th>
                    <th className="py-3 px-4">Thí Sinh</th>
                    <th className="py-3 px-4 w-28 text-center">Bàn Thi</th>
                    <th className="py-3 px-4 w-48 text-center">Xác thực khuôn mặt</th>
                    <th className="py-3 px-4 w-28 text-center">Trạng Thái</th>
                    <th className="py-3 px-4 w-24 text-right">Thao Tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-rule)]">
                  {filteredCandidates.map((item, idx) => {
                    const student = item.student || item.studentId;
                    const isEditing = editingId === item._id;
                    const isKyc = !!student?.isFaceKyc;
                    const statusBadge = getStudentStatusBadge(item.status);
                    const isSeatDisabled = disabledSeatsSet.has(`${item.seatRow}-${item.seatCol}`);

                    return (
                      <tr key={item._id} className="hover:bg-[var(--color-paper-2)]/60 transition group">
                        <td className="py-3 px-4 text-center font-mono text-[var(--color-ink-2)]">{idx + 1}</td>

                        {/* SBD */}
                        <td className="py-3 px-4 whitespace-nowrap">
                          {isEditing ? (
                            <div className="flex items-center space-x-1">
                              <input
                                type="text"
                                aria-label="Số báo danh mới"
                                value={editingCode}
                                onChange={(e) => setEditingCode(e.target.value.toUpperCase())}
                                className="w-24 bg-[var(--color-paper-2)] border border-cyan-500 rounded px-2 py-1 text-base sm:text-xs font-mono font-bold text-cyan-700 dark:text-cyan-300 focus:outline-none"
                                autoFocus
                              />
                              <button
                                type="button"
                                aria-label="Lưu số báo danh"
                                onClick={() => handleSaveEdit(item)}
                                disabled={isSavingEdit}
                                className="p-1 rounded eg-btn-gradient text-white cursor-pointer"
                                title="Lưu"
                              >
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                aria-label="Hủy sửa số báo danh"
                                onClick={() => setEditingId(null)}
                                className="p-1 rounded bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] cursor-pointer"
                                title="Hủy"
                              >
                                <X className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center space-x-1.5">
                              <span className="font-mono font-bold text-xs px-2.5 py-1 rounded bg-[var(--color-electric)]/10 text-blue-700 dark:text-[var(--color-azure)] border border-[var(--color-azure)]/20">
                                {item.candidateCode || 'Chưa có'}
                              </span>
                              <button
                                type="button"
                                aria-label={`Sửa số báo danh cho ${student?.fullName || item.candidateCode}`}
                                onClick={() => handleStartEdit(item)}
                                className="opacity-70 group-hover:opacity-100 focus-visible:opacity-100 p-1 text-[var(--color-ink-2)] hover:text-blue-700 dark:hover:text-[var(--color-azure)] transition cursor-pointer"
                                title="Sửa SBD / Bàn thi"
                              >
                                <Edit2 className="w-3 h-3" aria-hidden="true" />
                              </button>
                            </div>
                          )}
                        </td>

                        {/* Thí sinh */}
                        <td className="py-3 px-4">
                          <div className="flex items-center space-x-3">
                            <div className="w-8 h-8 rounded-full eg-btn-gradient flex items-center justify-center font-bold text-white text-xs shadow-sm shrink-0">
                              {student?.fullName?.charAt(0) || 'S'}
                            </div>
                            <div>
                              <p className="font-bold text-[var(--color-ink)] group-hover:text-blue-700 dark:group-hover:text-[var(--color-azure)] transition-colors">
                                {student?.fullName || 'Thí sinh'}
                              </p>
                              <p className="text-[11px] text-[var(--color-ink-2)]">
                                MSSV: <span className="font-mono text-blue-700 dark:text-[var(--color-azure)] font-semibold">{student?.studentCode}</span>
                                {student?.email && <span className="ml-2 text-[var(--color-ink-2)]">({student.email})</span>}
                              </p>
                            </div>
                          </div>
                        </td>

                        {/* Bàn thi */}
                        <td className="py-3 px-4 text-center">
                          {isEditing ? (
                            <div className="flex items-center justify-center space-x-1 text-[11px]">
                              <span>H:</span>
                              <input
                                type="number"
                                aria-label="Hàng ghế"
                                min="1"
                                max={roomRows}
                                value={editingSeatRow}
                                onChange={(e) => setEditingSeatRow(parseInt(e.target.value) || 1)}
                                className="w-11 bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded px-1 text-center text-[var(--color-ink)]"
                              />
                              <span>C:</span>
                              <input
                                type="number"
                                aria-label="Cột ghế"
                                min="1"
                                max={roomCols}
                                value={editingSeatCol}
                                onChange={(e) => setEditingSeatCol(parseInt(e.target.value) || 1)}
                                className="w-11 bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded px-1 text-center text-[var(--color-ink)]"
                              />
                            </div>
                          ) : (
                            <span
                              className={`font-mono px-2 py-0.5 rounded border ${
                                isSeatDisabled
                                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-500/30'
                                  : 'text-[var(--color-ink)] bg-[var(--color-paper-2)] border-[var(--color-rule)]'
                              }`}
                              title={isSeatDisabled ? 'Ghế này đang được đánh dấu hỏng trong cấu hình phòng!' : undefined}
                            >
                              H{item.seatRow} - C{item.seatCol}
                            </span>
                          )}
                        </td>

                        {/* Định danh Face KYC */}
                        <td className="py-3 px-4 text-center">
                          {isKyc ? (
                            <div className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20 text-[11px] font-bold">
                              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Đã xác thực</span>
                            </div>
                          ) : (
                            <div className="inline-flex items-center space-x-2">
                              <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-800 dark:text-amber-400 border border-amber-500/20 text-[11px]">
                                <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                                <span>Chưa xác thực</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => setKycCandidate(item)}
                                className="px-2 py-1 eg-btn-gradient text-white rounded-lg text-[11px] font-bold flex items-center space-x-1 shadow-sm transition active:scale-95 cursor-pointer"
                                title="Đăng ký khuôn mặt ngay"
                              >
                                <Camera className="w-3 h-3" aria-hidden="true" />
                                <span>Đăng ký khuôn mặt</span>
                              </button>
                            </div>
                          )}
                        </td>

                        {/* Trạng thái thi */}
                        <td className="py-3 px-4 text-center">
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${statusBadge.cls}`}>
                            {statusBadge.label}
                          </span>
                        </td>

                        {/* Thao tác */}
                        <td className="py-3 px-4 text-right">
                          <div className="flex items-center justify-end space-x-1">
                            <button
                              type="button"
                              aria-label={`Đăng ký khuôn mặt cho ${student?.fullName || item.candidateCode}`}
                              onClick={() => setKycCandidate(item)}
                              className="p-1.5 text-[var(--color-ink-2)] hover:text-cyan-700 dark:hover:text-cyan-400 rounded-lg hover:bg-[var(--color-paper-2)] transition cursor-pointer"
                              title="Đăng ký khuôn mặt"
                            >
                              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Xóa thí sinh ${student?.fullName || item.candidateCode} khỏi ca thi`}
                              onClick={() => setConfirmRemoveItem(item)}
                              className="p-1.5 text-[var(--color-ink-2)] hover:text-rose-700 dark:hover:text-rose-400 rounded-lg hover:bg-[var(--color-paper-2)] transition cursor-pointer"
                              title="Xóa khỏi ca thi"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        </div>

        {/* Modal Footer */}
        <div className="px-4 py-3 sm:p-4 border-t border-[var(--color-rule)] bg-[var(--color-paper-2)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 text-xs shrink-0">
          <div className="text-[var(--color-ink-2)] hidden sm:flex items-center space-x-2">
            <Shield className="w-4 h-4 text-cyan-700 dark:text-cyan-400 shrink-0" aria-hidden="true" />
            <span>
              Số báo danh (SBD) và vị trí bàn thi được chuẩn hóa cho camera AI đối soát và hiển thị trên sơ đồ phòng thi 3D.
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-4 py-2 bg-[var(--color-paper)] border border-[var(--color-rule)] hover:opacity-90 text-[var(--color-ink)] rounded-xl text-xs font-semibold transition cursor-pointer shrink-0"
          >
            Đóng cửa sổ
          </button>
        </div>
      </div>

      <ConfirmDialog
        isOpen={!!confirmRemoveItem}
        onClose={() => setConfirmRemoveItem(null)}
        onConfirm={() => confirmRemoveItem && handleRemoveStudent(confirmRemoveItem)}
        loading={isRemovingStudent}
        variant="danger"
        title="Xóa thí sinh khỏi ca thi?"
        description={
          confirmRemoveItem
            ? `Bạn có chắc chắn muốn xóa thí sinh ${(confirmRemoveItem.student || confirmRemoveItem.studentId)?.fullName || confirmRemoveItem.candidateCode} (${confirmRemoveItem.candidateCode}) khỏi ca thi này?`
            : ''
        }
        confirmLabel="Xóa khỏi ca thi"
      />

      {kycCandidate &&
        (() => {
          const student = kycCandidate.student || kycCandidate.studentId;
          return (
            <FaceRegistrationModal
              isOpen={!!kycCandidate}
              onClose={() => setKycCandidate(null)}
              user={{
                _id: student?._id,
                employeeId: student?.studentCode,
                fullName: student?.fullName,
                department: student?.classId?.name || 'Thí sinh ca thi',
              }}
              onSuccess={() => {
                fetchSessionDetails();
                toast.success(`Đã cập nhật sinh trắc học khuôn mặt cho ${student?.fullName}!`);
              }}
            />
          );
        })()}
    </div>
  );
}
