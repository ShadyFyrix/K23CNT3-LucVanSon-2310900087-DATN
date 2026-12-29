import React, { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Trophy,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  ArrowLeft,
  Calendar,
  Send,
  Lock,
  Lightbulb,
  FileText,
  Check,
  X,
  UserSquare2,
  GraduationCap,
  Award,
  Search,
  RotateCcw,
  Eye,
  SlidersHorizontal,
  ChevronRight,
  BookOpen,
  Download,
  AlertCircle
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { apiClient } from '../../api/apiClient';
import { Tabs as AceternityTabs } from '@/components/ui/tabs';
import { useAuth } from '../../context/AuthContext';
import { Modal } from '../../components/Modal';
import { ConfirmDialog } from '../../components/ConfirmDialog';

interface QuestionFeedback {
  stt: number;
  questionId?: string;
  type: string;
  content: string;
  options: string[];
  studentAnswer: any;
  correctAnswer: any;
  correctAnswers?: number[];
  selectionMode?: 'SINGLE' | 'MULTIPLE' | 'ALTERNATIVE';
  scoringMode?: 'ALL_OR_NOTHING' | 'PARTIAL_CREDIT' | 'PARTIAL_NEGATIVE';
  codeLanguage?: string;
  isCorrect: boolean | null;
  scoreEarned: number;
  maxScore: number;
  explanation: string;
}

interface StudentResultData {
  session: {
    code: string;
    title: string;
    subjectName: string;
    appealDeadline?: string;
    uploadScope?: 'PER_QUESTION' | 'WHOLE_EXAM';
  };
  wholeExamFile?: {
    fileUrl?: string;
    fileName?: string;
    blindFileName?: string;
    fileSize?: number;
    sha256?: string;
    isFilenameMasked?: boolean;
    filenameRuleMatched?: boolean;
    archiveSummary?: { fileCount?: number; totalUncompressedBytes?: number } | null;
    uploadedAt?: string;
    files?: Array<{
      fileId?: string;
      fileUrl?: string;
      fileName?: string;
      blindFileName?: string;
      fileSize?: number;
      sha256?: string;
      isFilenameMasked?: boolean;
      filenameRuleMatched?: boolean;
      archiveSummary?: { fileCount?: number; totalUncompressedBytes?: number } | null;
      uploadedAt?: string;
    }>;
  } | null;
  student: {
    name: string;
    candidateCode: string;
    studentCode?: string;
    trustScore: number;
    submittedAt: string;
  };
  scores: {
    officialScore: number;
    autoGradeScore: number;
    trustScore: number;
    totalCorrect: number;
    totalWrong: number;
    totalQuestions: number;
  };
  questions: QuestionFeedback[];
  classGradebook?: Array<{
    rank: number;
    id: string;
    candidateCode: string;
    studentCode: string;
    studentName: string;
    score: number;
    trustScore: number;
    status: string;
    submittedAt?: string;
  }>;
}

interface ExamSessionItem {
  _id: string;
  code: string;
  title: string;
  subject?: { name: string; courseCode?: string };
  examPaper?: { code: string; title: string; totalQuestions?: number; questions?: any[] };
  gradingStatus?: 'DRAFT' | 'APPROVED' | 'PUBLISHED';
  startTime?: string;
  endTime?: string;
  room?: { name: string; code: string };
}

interface LecturerWorkspaceData {
  session: {
    id: string;
    code: string;
    title: string;
    subjectName: string;
    roomName: string;
    gradingStatus: string;
    approvedAt?: string;
    publishedAt?: string;
    examPaper?: any;
  };
  statistics: {
    totalStudents: number;
    avgScore: number;
    maxScore: number;
    minScore: number;
    passRate: number;
    belowFiveCount: number;
    avgTrustScore?: number;
  };
  students: Array<{
    id: string;
    examStudentId: string;
    blindCode: string;
    candidateCode: string;
    studentCode: string;
    studentName: string;
    className?: string;
    autoGradeScore: number;
    adjustedScore: number | null;
    officialScore: number | null;
    trustScore: number;
    status: string;
    submittedAt?: string;
  }>;
}

export default function ExamResult() {
  const { sessionStudentId } = useParams<{ sessionStudentId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  // Xác định vai trò đăng nhập
  const isStudentRole = useMemo(() => {
    if (!user) return false;
    const roleStr = typeof user.role === 'object' ? user.role?.name : user.role;
    const roleLower = String(roleStr || '').toLowerCase();
    if (roleLower === 'student' || roleLower === 'sinh viên') return true;
    if (Array.isArray(user.roles) && user.roles.some((r: any) => String(typeof r === 'object' ? r.name : r).toLowerCase().includes('student'))) {
      return true;
    }
    return !!(user as any)?.studentCode;
  }, [user]);

  const isAdminOrLecturer = !isStudentRole;

  // ViewMode: 'lecturer' (Giảng viên / Ban Khảo thí) hoặc 'student' (Sinh viên)
  const [viewMode, setViewMode] = useState<'lecturer' | 'student'>(() => {
    if (isStudentRole) return 'student';
    const qView = searchParams.get('view');
    if (qView === 'student') return 'student';
    if (qView === 'lecturer') return 'lecturer';
    if (sessionStudentId && sessionStudentId !== 'latest') return 'student';
    return 'lecturer';
  });

  useEffect(() => {
    if (isStudentRole && viewMode !== 'student') {
      setViewMode('student');
      setSearchParams(prev => {
        const next = new URLSearchParams(prev);
        next.set('view', 'student');
        return next;
      });
    }
  }, [isStudentRole, viewMode]);

  // Đồng bộ URL query param khi đổi viewMode
  const handleSwitchView = (mode: 'lecturer' | 'student') => {
    const safeMode = isStudentRole ? 'student' : mode;
    setViewMode(safeMode);
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('view', safeMode);
      return next;
    });
  };

  // ──────────────────────────────────────────────────────────
  // STATE CHO PHÂN HỆ SINH VIÊN (Student View)
  // ──────────────────────────────────────────────────────────
  const [studentLoading, setStudentLoading] = useState(false);
  const [studentResult, setStudentResult] = useState<StudentResultData | null>(null);
  const [studentNotFoundError, setStudentNotFoundError] = useState<string | null>(null);
  const [isPublished, setIsPublished] = useState(false);
  const [showAppealModal, setShowAppealModal] = useState(false);
  const [appealReason, setAppealReason] = useState('');
  // Khi Giảng viên bấm "Xem bài làm thí sinh", lưu studentId đó để xem trước (preview)
  const [previewStudentInfo, setPreviewStudentInfo] = useState<{ id: string; name: string; code: string } | null>(null);

  // ──────────────────────────────────────────────────────────
  // STATE CHO PHÂN HỆ GIẢNG VIÊN (Lecturer View)
  // ──────────────────────────────────────────────────────────
  const [lecturerLoading, setLecturerLoading] = useState(false);
  const [sessionList, setSessionList] = useState<ExamSessionItem[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const [workspaceData, setWorkspaceData] = useState<LecturerWorkspaceData | null>(null);
  const [lecturerSubTab, setLecturerSubTab] = useState<'GRADEBOOK' | 'ANSWER_KEY'>('GRADEBOOK');
  const [studentSearchTerm, setStudentSearchTerm] = useState('');
  const [isPublishing, setIsPublishing] = useState(false);
  const [showPublishConfirm, setShowPublishConfirm] = useState(false);

  // ──────────────────────────────────────────────────────────
  // STATE HIGHLIGHT & DANH MỤC BẢNG ĐIỂM
  // ──────────────────────────────────────────────────────────
  const [highlightedStudentId, setHighlightedStudentId] = useState<string | null>(null);
  const querySessionStudentId = searchParams.get('sessionStudentId');
  const [studentSubTab, setStudentSubTab] = useState<'TRANSCRIPT' | 'PERSONAL' | 'CLASS_GRADEBOOK'>(() => {
    if (querySessionStudentId || sessionStudentId) return 'PERSONAL';
    return isStudentRole ? 'TRANSCRIPT' : 'CLASS_GRADEBOOK';
  });
  const [studentClassSearch, setStudentClassSearch] = useState('');
  const [studentAllExams, setStudentAllExams] = useState<any[]>([]);
  const [transcriptLoading, setTranscriptLoading] = useState(false);

  const handleHighlightLecturer = (targetTerm?: string) => {
    const term = (targetTerm ?? studentSearchTerm).trim().toLowerCase();
    if (!term) {
      toast.error('Vui lòng nhập tên, MSSV hoặc SBD để tìm thí sinh!');
      return;
    }
    const list = workspaceData?.students || [];
    const match = list.find(s =>
      s.studentName?.toLowerCase().includes(term) ||
      s.studentCode?.toLowerCase().includes(term) ||
      s.candidateCode?.toLowerCase().includes(term)
    );
    if (match) {
      setHighlightedStudentId(match.id);
      setTimeout(() => {
        const row = document.getElementById(`row-lecturer-${match.id}`);
        if (row) {
          row.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 100);
      toast.success(`Đã định vị thí sinh: ${match.studentName} (${match.candidateCode})`);
    } else {
      toast.error(`Không tìm thấy thí sinh nào khớp với "${term}"`);
    }
  };

  const handleHighlightStudent = (targetTerm?: string) => {
    const term = (targetTerm ?? studentClassSearch).trim().toLowerCase();
    if (!term) {
      toast.error('Vui lòng nhập tên, MSSV hoặc SBD để tìm kiếm!');
      return;
    }
    const list = studentResult?.classGradebook || (workspaceData?.students?.map((s, i) => ({
      rank: i + 1,
      id: s.id,
      candidateCode: s.candidateCode,
      studentCode: s.studentCode,
      studentName: s.studentName,
      score: Number(s.officialScore ?? s.adjustedScore ?? s.autoGradeScore ?? 0),
      trustScore: s.trustScore,
      status: s.status === 'SUBMITTED' ? 'Đã nộp bài' : (s.status || 'Đã nộp bài')
    }))) || [];

    const match = list.find(s =>
      s.studentName?.toLowerCase().includes(term) ||
      s.studentCode?.toLowerCase().includes(term) ||
      s.candidateCode?.toLowerCase().includes(term)
    );
    if (match) {
      setHighlightedStudentId(match.id);
      setTimeout(() => {
        const row = document.getElementById(`row-student-${match.id}`);
        if (row) {
          row.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 100);
      toast.success(`Đã định vị thí sinh: ${match.studentName} - Hạng #${match.rank} (${match.score}đ)`);
    } else {
      toast.error(`Không tìm thấy thí sinh nào khớp với "${term}"`);
    }
  };

  // 1. Tải danh sách ca thi cho Giảng viên (chỉ gọi khi không phải sinh viên)
  const fetchSessionList = async () => {
    if (isStudentRole) return;
    try {
      const res = await apiClient.get('/api/exam/sessions');
      if (res.data && res.data.success) {
        const sessions: ExamSessionItem[] = res.data.data || [];
        setSessionList(sessions);
        if (sessions.length > 0 && !selectedSessionId) {
          const qSessionId = searchParams.get('sessionId');
          const defaultSession =
            qSessionId && sessions.some((s) => s._id === qSessionId)
              ? qSessionId
              : sessions[0]._id;
          setSelectedSessionId(defaultSession);
        }
      }
    } catch (err) {
      console.warn('Lỗi tải danh sách ca thi:', err);
    }
  };

  // 2. Tải bảng điểm & thống kê ca thi cho Giảng viên & Admin
  const fetchLecturerWorkspace = async (sessionId?: string) => {
    if (isStudentRole) return;
    const targetSessionId = sessionId || selectedSessionId || 'latest';
    try {
      setLecturerLoading(true);
      const res = await apiClient.get(`/api/grading/review/${targetSessionId}`);
      if (res.data && res.data.success) {
        setWorkspaceData(res.data.data);
        // Tự động gán thí sinh mặc định cho Cán bộ Khảo thí / Giảng viên nếu chưa chọn hoặc đổi ca thi
        if (!isStudentRole && res.data.data?.students?.length > 0) {
          const students = res.data.data.students;
          const currentId = previewStudentInfo?.id;
          const stillInList = currentId && students.some((s: any) => (s.examStudentId || s.id) === currentId);
          if (!stillInList) {
            const urlStudentId =
              searchParams.get('sessionStudentId') ||
              (sessionStudentId && sessionStudentId !== 'latest' ? sessionStudentId : null);
            const matchedUrlSt = urlStudentId
              ? students.find((s: any) => (s.examStudentId || s.id) === urlStudentId)
              : null;
            if (urlStudentId && !matchedUrlSt) {
              fetchStudentResult(urlStudentId);
            } else {
              const defaultSt =
                matchedUrlSt ||
                students.find((s: any) => s.candidateCode === 'SBD-001') ||
                students[0];
              setPreviewStudentInfo({
                id: defaultSt.examStudentId || defaultSt.id,
                name: defaultSt.studentName,
                code: defaultSt.studentCode || defaultSt.candidateCode
              });
              fetchStudentResult(defaultSt.examStudentId || defaultSt.id);
            }
          }
        }
      }
    } catch (err: any) {
      console.error('Lỗi tải bảng điểm ca thi:', err);
      toast.error('Không thể tải bảng điểm ca thi');
    } finally {
      setLecturerLoading(false);
    }
  };

  // 3. Tải kết quả bài thi cá nhân của Sinh viên
  const fetchStudentResult = async (customStudentId?: string) => {
    try {
      setStudentLoading(true);
      setStudentNotFoundError(null);
      const querySessionStudentId = searchParams.get('sessionStudentId');
      const targetId = customStudentId || previewStudentInfo?.id || querySessionStudentId || sessionStudentId || 'fallback_student';
      const isLecturerView = !!previewStudentInfo || !isStudentRole;
      const res = await apiClient.get(`/api/exam/results/${targetId}?asLecturer=${isLecturerView}`);
      if (res.data) {
        const published = res.data.isPublished === true;
        setIsPublished(published);
        if (res.data.data) {
          setStudentResult(res.data.data);
        } else {
          setStudentResult(res.data as any);
        }
      }
    } catch (err: any) {
      console.error('Lỗi tải kết quả sinh viên:', err);
      const errMsg =
        err?.response?.data?.message ||
        'Không tìm thấy kết quả bài thi hoặc mã thí sinh không tồn tại trong hệ thống.';
      setStudentResult(null);
      setIsPublished(false);
      setStudentNotFoundError(errMsg);
      toast.error(errMsg);
    } finally {
      setStudentLoading(false);
    }
  };

  // 3.1 Tải danh sách toàn bộ môn thi đã hoàn thành của Sinh viên (Bảng Điểm Tổng Hợp)
  const fetchStudentTranscript = async () => {
    try {
      setTranscriptLoading(true);
      const res = await apiClient.get('/api/exam/student-schedule', {
        params: {
          email: user?.email,
          studentCode: (user as any)?.studentCode
        }
      });
      if (res.data?.success) {
        // Lọc môn thi đã kết thúc/đã nộp và khử trùng lặp theo ca thi duy nhất
        const sessions = (res.data.sessions || []).filter((s: any) => s.isEnded || s.status === 'SUBMITTED');
        const uniqueSessionsMap = new Map();
        sessions.forEach((s: any) => {
          const sKey = s.session?.id || s.session?.code || s.id;
          if (!uniqueSessionsMap.has(sKey)) {
            uniqueSessionsMap.set(sKey, s);
          }
        });
        setStudentAllExams(Array.from(uniqueSessionsMap.values()));
      }
    } catch (err: any) {
      console.warn('Lỗi tải danh sách môn thi của sinh viên:', err.message);
    } finally {
      setTranscriptLoading(false);
    }
  };

  // Khởi động dữ liệu ban đầu (chỉ tải danh sách ca thi & workspace cho cán bộ/giảng viên)
  useEffect(() => {
    if (!isStudentRole) {
      fetchSessionList();
    }
  }, [isStudentRole]);

  useEffect(() => {
    if (!isStudentRole && selectedSessionId) {
      fetchLecturerWorkspace(selectedSessionId);
    }
  }, [selectedSessionId, isStudentRole]);

  useEffect(() => {
    if (viewMode === 'student') {
      if (isStudentRole) {
        fetchStudentResult();
        if (user?.email) {
          fetchStudentTranscript();
        }
      } else {
        // Chế độ Admin/Thanh tra: Tải bài thi của thí sinh được chọn (nếu có)
        if (previewStudentInfo?.id) {
          fetchStudentResult(previewStudentInfo.id);
        } else if (sessionStudentId || querySessionStudentId) {
          fetchStudentResult(querySessionStudentId || sessionStudentId);
        } else if (selectedSessionId) {
          fetchLecturerWorkspace(selectedSessionId);
        }
      }
    }
  }, [viewMode, sessionStudentId, previewStudentInfo, user?.email, isStudentRole]);

  // Thống kê GPA & kết quả học kỳ của sinh viên
  const transcriptStats = useMemo(() => {
    if (!studentAllExams.length) return { gpa: 0, passed: 0, avgTrust: 100 };
    let totalScore = 0;
    let scoredCount = 0;
    let passedCount = 0;
    let totalTrust = 0;

    studentAllExams.forEach(ex => {
      const score = ex.officialScore !== null && ex.officialScore !== undefined ? Number(ex.officialScore) : null;
      if (score !== null && !isNaN(score)) {
        totalScore += score;
        scoredCount++;
        if (score >= 5.0) passedCount++;
      }
      totalTrust += (ex.trustScore || 100);
    });

    return {
      gpa: scoredCount > 0 ? (totalScore / scoredCount) : 0,
      passed: passedCount,
      avgTrust: Math.round(totalTrust / studentAllExams.length)
    };
  }, [studentAllExams]);

  // Hành động Giảng viên: Mở hộp thoại xác nhận Công bố / Niêm phong điểm cho Sinh viên
  const handlePublishGrades = () => {
    if (!workspaceData?.session?.id) return;
    setShowPublishConfirm(true);
  };

  const executePublishGrades = async () => {
    if (!workspaceData?.session?.id) return;
    const isCurrentlyPublished = workspaceData.session.gradingStatus === 'PUBLISHED';

    try {
      setIsPublishing(true);
      const res = await apiClient.post(`/api/grading/publish/${workspaceData.session.id}`, {
        appealDays: 7
      });
      if (res.data && res.data.success) {
        setShowPublishConfirm(false);
        if (!isCurrentlyPublished) {
          toast.success(`Đã công bố điểm & lời giải đáp án cho ${res.data.studentCount || 'toàn bộ'} thí sinh!`);
        } else {
          toast.success('Đã cập nhật trạng thái niêm phong rà soát');
        }
        await fetchLecturerWorkspace(workspaceData.session.id);
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi khi cập nhật trạng thái công bố');
    } finally {
      setIsPublishing(false);
    }
  };

  // Hành động Giảng viên: Bấm xem chi tiết bài làm của 1 thí sinh
  const handleInspectCandidate = (st: any) => {
    const candidateName = st.studentName || st.fullName || st.name || studentResult?.student?.name || 'Thí sinh';
    const candidateCode = st.studentCode || st.candidateCode || 'N/A';
    setPreviewStudentInfo({
      id: st.examStudentId || st.id,
      name: candidateName,
      code: candidateCode
    });
    fetchStudentResult(st.examStudentId || st.id);
    handleSwitchView('student');
    toast(`Đang xem trước bài thi của thí sinh ${candidateName}`);
  };

  // Hành động Sinh viên: Sao chép mẫu đơn phúc khảo để gửi Phòng Khảo thí / Giảng viên
  const handleSendAppeal = async () => {
    if (!appealReason.trim()) {
      toast.error('Vui lòng nhập lý do phúc khảo chi tiết');
      return;
    }
    const templateText = [
      'ĐƠN YÊU CẦU PHÚC KHẢO KẾT QUẢ THI',
      `Thí sinh: ${studentResult?.student?.name || user?.fullName || 'Thí sinh'}`,
      `Số báo danh: ${studentResult?.student?.candidateCode || '—'}`,
      `Mã ca thi: ${studentResult?.session?.code || '—'}`,
      `Học phần: ${studentResult?.session?.title || '—'}`,
      `Điểm hiện tại: ${studentResult?.scores?.officialScore ?? '—'} / 10`,
      `Lý do phúc khảo: ${appealReason.trim()}`
    ].join('\n');

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(templateText);
      }
      toast.success('Đã sao chép mẫu đơn phúc khảo. Vui lòng gửi trực tiếp tới Giảng viên hoặc Phòng Khảo thí NTU.');
      setShowAppealModal(false);
      setAppealReason('');
    } catch {
      toast.error('Không thể tự động sao chép vào bộ nhớ tạm. Vui lòng sao chép nội dung thủ công.');
    }
  };

  // State và hàm can thiệp sửa kết quả của Giảng viên
  const [showOverrideModal, setShowOverrideModal] = useState(false);
  const [overrideScoreInput, setOverrideScoreInput] = useState('');
  const [overrideScoreReason, setOverrideScoreReason] = useState('');
  const [isOverridingScore, setIsOverridingScore] = useState(false);

  // Giảng viên sửa kết quả Đúng/Sai của 1 câu hỏi cụ thể
  const handleOverrideQuestion = async (questionId: string | number, isCorrect: boolean) => {
    const targetId = previewStudentInfo?.id || sessionStudentId;
    if (!targetId) return;

    try {
      const res = await apiClient.post('/api/grading/override-student-score', {
        sessionStudentId: targetId,
        questionId,
        isCorrect,
        reason: `Giảng viên can thiệp sửa câu ${questionId} sang ${isCorrect ? 'ĐÚNG' : 'SAI'}`
      });

      if (res.data && res.data.success) {
        toast.success(res.data.message);
        await fetchStudentResult(targetId);
        if (selectedSessionId) {
          fetchLecturerWorkspace(selectedSessionId);
        }
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi khi sửa kết quả câu hỏi');
    }
  };

  // Giảng viên sửa trực tiếp tổng điểm chính thức của thí sinh
  const [overrideScoreError, setOverrideScoreError] = useState<string | null>(null);
  const handleConfirmOverrideTotalScore = async () => {
    const targetId = previewStudentInfo?.id || sessionStudentId;
    if (!targetId) return;

    const num = parseFloat(overrideScoreInput);
    if (isNaN(num) || num < 0 || num > 10) {
      const msg = 'Vui lòng nhập điểm số hợp lệ từ 0 đến 10!';
      setOverrideScoreError(msg);
      toast.error(msg);
      return;
    }
    setOverrideScoreError(null);

    try {
      setIsOverridingScore(true);
      const res = await apiClient.post('/api/grading/override-student-score', {
        sessionStudentId: targetId,
        officialScore: num,
        reason: overrideScoreReason || 'Giảng viên duyệt sửa điểm phúc khảo'
      });

      if (res.data && res.data.success) {
        toast.success(res.data.message);
        setShowOverrideModal(false);
        setOverrideScoreInput('');
        setOverrideScoreReason('');
        await fetchStudentResult(targetId);
        if (selectedSessionId) {
          fetchLecturerWorkspace(selectedSessionId);
        }
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi điều chỉnh điểm');
    } finally {
      setIsOverridingScore(false);
    }
  };

  // Lọc danh sách sinh viên theo từ khóa tìm kiếm
  const filteredStudents = useMemo(() => {
    if (!workspaceData?.students) return [];
    if (!studentSearchTerm.trim()) return workspaceData.students;
    const term = studentSearchTerm.toLowerCase();
    return workspaceData.students.filter(s =>
      s.studentName?.toLowerCase().includes(term) ||
      s.studentCode?.toLowerCase().includes(term) ||
      s.candidateCode?.toLowerCase().includes(term)
    );
  }, [workspaceData, studentSearchTerm]);

  // Danh sách điểm toàn ca thi dành cho sinh viên tra cứu
  const classStudentsList = useMemo(() => {
    let list: any[] = [];
    if (studentResult?.classGradebook && studentResult.classGradebook.length > 0) {
      list = [...studentResult.classGradebook];
    } else if (workspaceData?.students && workspaceData.students.length > 0) {
      list = workspaceData.students.map((st, idx) => ({
        rank: idx + 1,
        id: st.id,
        candidateCode: st.candidateCode,
        studentCode: st.studentCode,
        studentName: st.studentName,
        score: Number(st.officialScore ?? st.adjustedScore ?? st.autoGradeScore ?? 0),
        trustScore: st.trustScore,
        status: st.status === 'SUBMITTED' ? 'Đã nộp bài' : (st.status || 'Đã nộp bài'),
        submittedAt: st.submittedAt
      }));
    }
    return list.sort((a, b) => Number(b.score) - Number(a.score)).map((item, idx) => ({
      ...item,
      rank: idx + 1
    }));
  }, [studentResult, workspaceData]);

  return (
    <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] p-4 md:p-8 font-sans">
      <div className="max-w-6xl mx-auto space-y-6">

        {/* ── TOP HEADER VÀ ROLE SWITCHER ── */}
        <header className="rounded-2xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center space-x-3">
            <button
              type="button"
              onClick={() => navigate('/')}
              aria-label="Về Trang chủ"
              className="min-w-[40px] min-h-[40px] p-2.5 flex items-center justify-center rounded-xl bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] transition border border-[var(--color-rule)] cursor-pointer shrink-0"
              title="Về Trang chủ"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div>
              <div className="flex items-center space-x-2">
                <Award className="w-5 h-5 text-[var(--color-royal)] dark:text-[var(--color-azure)] shrink-0" />
                <h1 className="text-lg sm:text-xl font-black text-[var(--color-ink)] tracking-wide">
                  Kết quả thi & đáp án
                </h1>
              </div>
              <p className="text-xs text-[var(--color-muted)] mt-0.5">
                Tra cứu bảng điểm ca thi, đáp án chuẩn và đối chiếu bài làm thí sinh
              </p>
            </div>
          </div>

          <div className="self-start md:self-auto">
            {!isStudentRole ? (
              <AceternityTabs
                showContent={false}
                value={viewMode}
                onValueChange={(v) => handleSwitchView(v as 'lecturer' | 'student')}
                tabs={[
                  {
                    title: 'Bảng điểm ca thi',
                    value: 'lecturer',
                    icon: <UserSquare2 className="w-4 h-4" />,
                  },
                  {
                    title: 'Bài làm thí sinh',
                    value: 'student',
                    icon: <GraduationCap className="w-4 h-4" />,
                  },
                ]}
              />
            ) : (
              <span className="inline-flex items-center space-x-2 px-3.5 py-2 rounded-full border border-[var(--color-rule)] bg-[var(--color-paper-3)] text-xs font-bold text-[var(--color-royal)] dark:text-[var(--color-azure)]">
                <GraduationCap className="w-4 h-4" />
                <span>Kết quả thi của bạn</span>
              </span>
            )}
          </div>
        </header>

        <main className="space-y-6">
        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {/* PHÂN HỆ 1: CHẾ ĐỘ GIẢNG VIÊN (LECTURER VIEW)                              */}
        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {!isStudentRole && viewMode === 'lecturer' && (
          <div className="space-y-6">
            {/* Header điều khiển Ca thi & Thao tác duyệt công bố */}
            <div className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-5 shadow-sm space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                {/* Bộ chọn Ca thi */}
                <div className="flex-1 max-w-xl">
                  <label htmlFor="lecturer-session-select" className="text-[11px] font-bold text-[var(--color-muted)] uppercase tracking-wider mb-1.5 flex items-center space-x-1.5">
                    <Calendar className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
                    <span>Chọn ca thi:</span>
                  </label>
                  <select
                    id="lecturer-session-select"
                    value={selectedSessionId}
                    onChange={e => setSelectedSessionId(e.target.value)}
                    className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-2xl px-3.5 py-2.5 text-base sm:text-xs text-[var(--color-ink)] font-semibold focus:outline-none focus:ring-2 focus:ring-[var(--color-azure)]/40"
                  >
                    {sessionList.map(s => (
                      <option key={s._id} value={s._id}>
                        [{s.code}] {s.title} — {s.subject?.name || 'Môn thi'} ({s.gradingStatus === 'PUBLISHED' ? 'Đã công bố' : 'Đang rà soát'})
                      </option>
                    ))}
                    {sessionList.length === 0 && (
                      <option value="">Đang tải danh sách ca thi...</option>
                    )}
                  </select>
                </div>

                {/* Trạng thái công bố & Các nút hành động Giảng viên */}
                <div className="flex flex-wrap items-center gap-3">
                  {workspaceData && (
                    <span className={`px-3 py-1.5 rounded-xl text-xs font-bold border flex items-center space-x-1.5 ${
                      workspaceData.session.gradingStatus === 'PUBLISHED'
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-400'
                        : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300'
                    }`}>
                      {workspaceData.session.gradingStatus === 'PUBLISHED' ? (
                        <>
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Đã công bố cho sinh viên</span>
                        </>
                      ) : (
                        <>
                          <Lock className="w-4 h-4" />
                          <span>Đang rà soát</span>
                        </>
                      )}
                    </span>
                  )}

                  {/* Nút Công bố kết quả */}
                  <button
                    type="button"
                    onClick={handlePublishGrades}
                    disabled={isPublishing || !workspaceData}
                    className={`px-4 py-2.5 min-h-[38px] rounded-full text-xs font-bold transition flex items-center space-x-2 shadow-sm active:scale-95 cursor-pointer disabled:opacity-50 ${
                      workspaceData?.session?.gradingStatus === 'PUBLISHED'
                        ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 border border-amber-500/35'
                        : 'eg-btn-gradient text-white shadow-md shadow-[var(--accent-glow)]'
                    }`}
                  >
                    {workspaceData?.session?.gradingStatus === 'PUBLISHED' ? (
                      <>
                        <Lock className="w-3.5 h-3.5" />
                        <span>Khóa / Rà soát lại</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" />
                        <span>Công bố kết quả cho SV</span>
                      </>
                    )}
                  </button>

                  {/* Nút Rà soát chuyên sâu */}
                  <button
                    type="button"
                    onClick={() => navigate(`/grading-review/${selectedSessionId}`)}
                    disabled={!selectedSessionId}
                    className="px-4 py-2.5 min-h-[38px] rounded-full text-xs font-bold bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] text-[var(--color-ink)] border border-[var(--color-rule)] transition flex items-center space-x-1.5 shadow-2xs cursor-pointer disabled:opacity-50"
                    title="Chuyển sang màn hình can thiệp đáp án và chấm lại tự động"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Rà soát & Duyệt điểm</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Thống kê Tổng quan Ca thi */}
              {workspaceData && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-[var(--color-rule)]">
                  <div className="bg-[var(--color-paper)] p-3 rounded-2xl border border-[var(--color-rule)] text-center">
                    <span className="text-[11px] text-[var(--color-muted)] block uppercase font-bold">Tổng Thí sinh</span>
                    <span className="text-xl font-black text-[var(--color-ink)] font-mono tabular-nums">
                      {workspaceData.statistics?.totalStudents ?? workspaceData.students?.length ?? 0}
                    </span>
                    <span className="text-[11px] text-[var(--color-ink-2)] block">thí sinh dự thi</span>
                  </div>

                  <div className="bg-[var(--color-paper)] p-3 rounded-2xl border border-[var(--color-rule)] text-center">
                    <span className="text-[11px] text-[var(--color-muted)] block uppercase font-bold">Điểm Trung Bình</span>
                    <span className="text-xl font-black text-[var(--color-royal)] dark:text-[var(--color-azure)] font-mono tabular-nums">
                      {workspaceData.statistics?.avgScore != null
                        ? Number(workspaceData.statistics.avgScore).toFixed(2)
                        : '0.00'}
                    </span>
                    <span className="text-[11px] text-[var(--color-ink-2)] block">thang điểm 10</span>
                  </div>

                  <div className="bg-[var(--color-paper)] p-3 rounded-2xl border border-[var(--color-rule)] text-center">
                    <span className="text-[11px] text-[var(--color-muted)] block uppercase font-bold">Điểm Cao Nhất</span>
                    <span className="text-xl font-black text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
                      {workspaceData.statistics?.maxScore != null
                        ? Number(workspaceData.statistics.maxScore).toFixed(2)
                        : '0.00'}
                    </span>
                    <span className="text-[11px] text-emerald-700 dark:text-emerald-400 block font-semibold">
                      Tỷ lệ đạt {workspaceData.statistics?.passRate != null ? workspaceData.statistics.passRate : 0}%
                    </span>
                  </div>

                  <div className="bg-[var(--color-paper)] p-3 rounded-2xl border border-[var(--color-rule)] text-center">
                    <span className="text-[11px] text-[var(--color-muted)] block uppercase font-bold">Uy Tín AI Trung Bình</span>
                    <span className="text-xl font-black text-cyan-700 dark:text-cyan-400 font-mono tabular-nums">
                      {workspaceData.statistics?.avgTrustScore != null ? `${workspaceData.statistics.avgTrustScore}/100` : '—'}
                    </span>
                    <span className="text-[11px] text-[var(--color-ink-2)] block font-medium">
                      {workspaceData.statistics?.avgTrustScore != null ? 'Trên thang 100 điểm' : 'Chưa có dữ liệu'}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* 2 Tab Giảng viên: Bảng điểm & Ma trận đáp án */}
            <div className="flex flex-wrap items-center gap-2 border-b border-[var(--color-rule)] pb-2.5">
              <button
                type="button"
                aria-pressed={lecturerSubTab === 'GRADEBOOK'}
                onClick={() => setLecturerSubTab('GRADEBOOK')}
                className={`px-4 py-2 min-h-[36px] rounded-full text-xs font-bold transition flex items-center space-x-2 cursor-pointer ${
                  lecturerSubTab === 'GRADEBOOK'
                    ? 'bg-[var(--color-electric)] text-white shadow-xs'
                    : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                }`}
              >
                <FileText className="w-4 h-4" />
                <span>Bảng Điểm & Danh Sách Thí Sinh ({filteredStudents.length})</span>
              </button>

              <button
                type="button"
                aria-pressed={lecturerSubTab === 'ANSWER_KEY'}
                onClick={() => setLecturerSubTab('ANSWER_KEY')}
                className={`px-4 py-2 min-h-[36px] rounded-full text-xs font-bold transition flex items-center space-x-2 cursor-pointer ${
                  lecturerSubTab === 'ANSWER_KEY'
                    ? 'bg-[var(--color-electric)] text-white shadow-xs'
                    : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                }`}
              >
                <BookOpen className="w-4 h-4" />
                <span>Ma Trận Đáp Án Chuẩn Đề Thi ({workspaceData?.session?.examPaper?.questions?.length || 0} câu)</span>
              </button>
            </div>

            {/* TAB CON 1: BẢNG ĐIỂM THÍ SINH (GRADEBOOK) */}
            {lecturerSubTab === 'GRADEBOOK' && (
              <div className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-5 shadow-sm space-y-4">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 flex-1 max-w-lg">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-[var(--color-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        aria-label="Tìm thí sinh theo Tên, MSSV hoặc SBD"
                        value={studentSearchTerm}
                        onChange={e => {
                          setStudentSearchTerm(e.target.value);
                          if (!e.target.value.trim() && highlightedStudentId) {
                            setHighlightedStudentId(null);
                          }
                        }}
                        onKeyDown={e => {
                          if (e.key === 'Enter') handleHighlightLecturer();
                        }}
                        placeholder="Tìm theo Tên, MSSV hoặc SBD..."
                        className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl pl-9 pr-3 py-2 text-base sm:text-xs text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:outline-none focus:border-[var(--color-azure)]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleHighlightLecturer()}
                      className="px-3.5 py-2 min-h-[36px] eg-btn-gradient text-white rounded-xl text-xs font-bold transition flex items-center space-x-1.5 shadow-sm active:scale-95 cursor-pointer shrink-0"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Đánh dấu thí sinh</span>
                    </button>
                    {highlightedStudentId && (
                      <button
                        type="button"
                        onClick={() => setHighlightedStudentId(null)}
                        aria-label="Bỏ đánh dấu thí sinh"
                        className="min-w-[36px] min-h-[36px] p-2 flex items-center justify-center rounded-xl bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] text-xs transition cursor-pointer shrink-0"
                        title="Bỏ đánh dấu"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <span className="text-xs text-[var(--color-muted)] self-end sm:self-center">
                    Bấm <b>&quot;Đánh dấu thí sinh&quot;</b> để định vị và làm nổi bật dòng của sinh viên
                  </span>
                </div>

                {lecturerLoading ? (
                  <div className="py-16 text-center text-[var(--color-muted)]">
                    <RotateCcw className="w-8 h-8 animate-spin mx-auto mb-2 text-[var(--color-azure)]" />
                    <p className="text-xs font-medium">Đang tải bảng điểm ca thi...</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-[var(--color-rule)] bg-[var(--color-paper)]">
                    <table className="w-full text-left text-xs text-[var(--color-ink)]">
                      <thead className="bg-[var(--color-paper-3)] text-[var(--color-ink-2)] font-bold uppercase text-[11px] tracking-wider border-b border-[var(--color-rule)]">
                        <tr>
                          <th className="py-3 px-4">STT</th>
                          <th className="py-3 px-4">SBD</th>
                          <th className="py-3 px-4">MSSV</th>
                          <th className="py-3 px-4">Họ và Tên Thí Sinh</th>
                          <th className="py-3 px-4 text-center">Điểm Thi</th>
                          <th className="py-3 px-4 text-center">Uy Tín AI</th>
                          <th className="py-3 px-4 text-center">Trạng Thái</th>
                          <th className="py-3 px-4 text-right">Chi Tiết Bài Làm</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--color-rule)] font-sans">
                        {filteredStudents.map((st, idx) => {
                          const rawScore = st.officialScore ?? st.adjustedScore ?? st.autoGradeScore;
                          const hasScore = rawScore !== null && rawScore !== undefined && !isNaN(Number(rawScore));
                          const scoreNum = hasScore ? Number(rawScore) : null;
                          const isHighlighted = highlightedStudentId === st.id;

                          return (
                            <tr
                              id={`row-lecturer-${st.id}`}
                              key={st.id || idx}
                              className={`transition-colors duration-200 ${
                                isHighlighted
                                  ? 'bg-[var(--color-electric)]/15 ring-1 ring-[var(--color-azure)]/50'
                                  : 'hover:bg-[var(--color-paper-3)]/70'
                              }`}
                            >
                              <td className="py-3 px-4 font-mono text-[var(--color-muted)] tabular-nums">{idx + 1}</td>
                              <td className="py-3 px-4 font-mono font-bold text-cyan-700 dark:text-cyan-400">{st.candidateCode}</td>
                              <td className="py-3 px-4 font-mono text-[var(--color-ink-2)]">{st.studentCode}</td>
                              <td className="py-3 px-4 font-bold text-[var(--color-ink)]">
                                <div className="flex items-center gap-2">
                                  <span>{st.studentName}</span>
                                  {isHighlighted && (
                                    <span className="px-2 py-0.5 rounded-full text-[11px] font-black uppercase bg-[var(--color-royal)] text-white shadow-xs">
                                      ĐANG CHỌN
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-center font-mono font-black text-sm tabular-nums">
                                <span className={scoreNum !== null && scoreNum >= 5.0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}>
                                  {scoreNum !== null ? scoreNum.toFixed(2) : '—'}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-center">
                                <span className={`px-2 py-0.5 rounded-full font-mono text-[11px] font-bold tabular-nums ${
                                  st.trustScore >= 80
                                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                }`}>
                                  {st.trustScore} / 100
                                </span>
                              </td>
                              <td className="py-3 px-4 text-center">
                                <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--color-paper-3)] border border-[var(--color-rule)] text-[var(--color-ink-2)] font-medium">
                                  {st.status === 'SUBMITTED' ? 'Đã nộp bài' : st.status === 'GRADED' ? 'Đã chấm' : st.status}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right">
                                <button
                                  type="button"
                                  onClick={() => {
                                    handleInspectCandidate(st);
                                    setStudentSubTab('PERSONAL');
                                  }}
                                  className="px-3.5 py-1.5 min-h-[34px] rounded-full eg-btn-gradient text-white font-bold text-[11px] transition flex items-center space-x-1 ml-auto shadow-2xs cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>Xem bài làm</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                        {filteredStudents.length === 0 && (
                          <tr>
                            <td colSpan={8} className="py-8 text-center text-[var(--color-muted)] text-xs">
                              Không tìm thấy thí sinh nào phù hợp
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* TAB CON 2: MA TRẬN ĐÁP ÁN CHUẨN CỦA ĐỀ THI (ANSWER KEY MATRIX) */}
            {lecturerSubTab === 'ANSWER_KEY' && (
              <div className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-6 shadow-sm space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-[var(--color-rule)]">
                  <div>
                    <h2 className="text-base font-bold text-[var(--color-ink)] flex items-center space-x-2">
                      <BookOpen className="w-5 h-5 text-purple-600 dark:text-purple-400" />
                      <span>Ma trận đáp án & lời giải</span>
                    </h2>
                    <p className="text-xs text-[var(--color-ink-2)] mt-1">
                      Đề thi: <b>{workspaceData?.session?.examPaper?.title || 'Đề thi trắc nghiệm'}</b> ({workspaceData?.session?.examPaper?.questions?.length || 0} câu hỏi)
                    </p>
                  </div>
                </div>

                <div className="space-y-4 pt-2">
                  {(workspaceData?.session?.examPaper?.questions || []).map((q: any, qIdx: number) => {
                    const stt = q.stt || qIdx + 1;
                    return (
                      <div key={q._id || qIdx} className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-2xl p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-xs text-purple-700 dark:text-purple-300 uppercase tracking-wider">
                            CÂU {stt} • {q.score || 0.25} ĐIỂM
                          </span>
                          <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--color-paper-3)] border border-[var(--color-rule)] text-[var(--color-ink-2)] font-mono">
                            {q.type || 'MULTIPLE_CHOICE'}
                          </span>
                        </div>

                        <p className="text-xs text-[var(--color-ink)] font-medium leading-relaxed whitespace-pre-line">
                          {q.content}
                        </p>

                        {/* Phương án A, B, C, D */}
                        {q.options && q.options.length > 0 && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
                            {q.options.map((opt: string, optIdx: number) => {
                              const letter = String.fromCharCode(65 + optIdx);
                              const isCorrect = Array.isArray(q.correctAnswer)
                                ? q.correctAnswer.includes(optIdx)
                                : Number(q.correctAnswer) === optIdx;

                              return (
                                <div
                                  key={optIdx}
                                  className={`p-2.5 rounded-xl border text-xs flex items-center space-x-2 ${
                                    isCorrect
                                      ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-800 dark:text-emerald-300 font-semibold'
                                      : 'bg-[var(--color-paper-2)] border-[var(--color-rule)] text-[var(--color-ink-2)]'
                                  }`}
                                >
                                  <span className={`w-5 h-5 rounded flex items-center justify-center font-bold text-[11px] shrink-0 ${
                                    isCorrect ? 'bg-emerald-700 text-white' : 'bg-[var(--color-paper-3)] text-[var(--color-ink-2)]'
                                  }`}>
                                    {letter}
                                  </span>
                                  <span className="flex-1 whitespace-pre-line break-words">{opt}</span>
                                  {isCorrect && (
                                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold flex items-center space-x-1 shrink-0">
                                      <Check className="w-3 h-3" />
                                      <span>Đáp án đúng</span>
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Lời giải thích chuẩn */}
                        {q.explanation && (
                          <div className="bg-indigo-500/10 border border-indigo-500/25 rounded-xl p-3 text-xs text-indigo-900 dark:text-indigo-200 space-y-1">
                            <span className="font-bold flex items-center space-x-1 text-indigo-700 dark:text-indigo-300 text-[11px]">
                              <Lightbulb className="w-3.5 h-3.5" />
                              <span>Lời giải thích chuẩn:</span>
                            </span>
                            <p className="text-[var(--color-ink-2)] leading-relaxed">{q.explanation}</p>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {(!workspaceData?.session?.examPaper?.questions || workspaceData.session.examPaper.questions.length === 0) && (
                    <div className="py-12 text-center text-[var(--color-muted)] text-xs">
                      Chưa có câu hỏi trắc nghiệm nào được nạp cho đề thi ca này.
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {/* PHÂN HỆ 2: CHẾ ĐỘ SINH VIÊN HOẶC THANH TRA BÀI THI THÍ SINH (STUDENT/AUDIT VIEW) */}
        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {viewMode === 'student' && (
          <div className="space-y-6">
            {/* THANH ĐIỀU HÀNH DÀNH CHO CÁN BỘ KHẢO THÍ / ADMIN KHI THANH TRA BÀI THI */}
            {isAdminOrLecturer && (
              <div className="bg-[var(--color-paper-2)] border border-[var(--color-azure)]/30 rounded-2xl p-5 shadow-sm space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="flex items-center space-x-3">
                    <div className="w-10 h-10 rounded-2xl bg-[var(--color-electric)]/10 border border-[var(--color-azure)]/30 text-[var(--color-royal)] dark:text-[var(--color-azure)] flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-[var(--color-ink)]">Tra cứu bài làm thí sinh</span>
                      </div>
                      <p className="text-xs text-[var(--color-muted)] mt-0.5">
                        Kiểm tra bài làm, đáp án và xử lý phúc khảo cho từng thí sinh
                      </p>
                    </div>
                  </div>

                  {/* Bộ chọn Ca thi & Thí sinh */}
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center space-x-2">
                      <label htmlFor="audit-session-select" className="text-xs text-[var(--color-ink-2)] font-semibold flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
                        <span>Ca thi:</span>
                      </label>
                      <select
                        id="audit-session-select"
                        value={selectedSessionId}
                        onChange={(e) => {
                          const newSid = e.target.value;
                          setSelectedSessionId(newSid);
                          fetchLecturerWorkspace(newSid);
                        }}
                        className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl px-3 py-1.5 min-h-[36px] text-base sm:text-xs text-[var(--color-ink)] font-semibold focus:outline-none focus:ring-2 focus:ring-[var(--color-azure)]/40 max-w-[210px] truncate"
                      >
                        {sessionList.map(s => (
                          <option key={s._id} value={s._id}>
                            [{s.code}] {s.title}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center space-x-2">
                      <label htmlFor="audit-student-select" className="text-xs text-[var(--color-ink-2)] font-semibold flex items-center gap-1">
                        <UserSquare2 className="w-3.5 h-3.5 text-cyan-700 dark:text-cyan-400" />
                        <span>Thí sinh:</span>
                      </label>
                      <select
                        id="audit-student-select"
                        value={previewStudentInfo?.id || ''}
                        onChange={(e) => {
                          const targetId = e.target.value;
                          const found = workspaceData?.students?.find(s => (s.examStudentId || s.id) === targetId);
                          if (found) {
                            handleInspectCandidate(found);
                            setStudentSubTab('PERSONAL');
                          }
                        }}
                        className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl px-3 py-1.5 min-h-[36px] text-base sm:text-xs text-[var(--color-ink)] font-semibold focus:outline-none focus:ring-2 focus:ring-[var(--color-azure)]/40 max-w-[240px] truncate"
                      >
                        {(workspaceData?.students || []).map(st => (
                          <option key={st.id || st.examStudentId} value={st.examStudentId || st.id}>
                            [{st.candidateCode}] {st.studentName} — {st.officialScore ?? st.autoGradeScore ?? 0}đ
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Banner khi Giảng viên / Admin đang xem trước bài của thí sinh */}
            {previewStudentInfo && isAdminOrLecturer && (
              <div className="bg-[var(--color-electric)]/10 border border-[var(--color-azure)]/30 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
                <div className="flex items-center space-x-3 text-xs">
                  <Eye className="w-5 h-5 text-[var(--color-royal)] dark:text-[var(--color-azure)] shrink-0" />
                  <div>
                    <span className="text-[var(--color-royal)] dark:text-[var(--color-azure)] font-bold block">
                      Đang xem bài thi của thí sinh: {previewStudentInfo.name && previewStudentInfo.name !== 'undefined' ? previewStudentInfo.name : (studentResult?.student?.name || 'Thí sinh')}
                    </span>
                    <span className="text-[var(--color-muted)] font-mono text-[11px]">
                      Mã SV: {previewStudentInfo.code}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewStudentInfo(null);
                    handleSwitchView('lecturer');
                  }}
                  className="px-3.5 py-2 min-h-[36px] eg-btn-gradient text-white rounded-full text-xs font-bold transition flex items-center space-x-1 shadow-sm cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Quay lại Bảng Điểm Giảng Viên</span>
                </button>
              </div>
            )}

            {/* ── BỘ CHUYỂN TAB CHÍNH CỦA SINH VIÊN / KHẢO THÍ ── */}
            <div className="flex flex-wrap items-center gap-2 border-b border-[var(--color-rule)] pb-3">
              {isStudentRole && (
                <button
                  type="button"
                  aria-pressed={studentSubTab === 'TRANSCRIPT'}
                  onClick={() => setStudentSubTab('TRANSCRIPT')}
                  className={`px-4 py-2 min-h-[36px] rounded-full text-xs font-bold transition flex items-center space-x-2 cursor-pointer shrink-0 ${
                    studentSubTab === 'TRANSCRIPT'
                      ? 'bg-[var(--color-electric)] text-white shadow-xs'
                      : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                  }`}
                >
                  <BookOpen className="w-4 h-4" />
                  <span>Bảng Điểm Cá Nhân & GPA ({studentAllExams.length} Môn Thi)</span>
                </button>
              )}

              <button
                type="button"
                aria-pressed={studentSubTab === 'PERSONAL'}
                onClick={() => setStudentSubTab('PERSONAL')}
                className={`px-4 py-2 min-h-[36px] rounded-full text-xs font-bold transition flex items-center space-x-2 cursor-pointer shrink-0 ${
                  studentSubTab === 'PERSONAL'
                    ? 'bg-[var(--color-electric)] text-white shadow-xs'
                    : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                }`}
              >
                <FileText className="w-4 h-4" />
                <span>
                  {isStudentRole
                    ? 'Chi Tiết Bài Làm & Đối Chiếu Đáp Án'
                    : `Bài Làm Thí Sinh (${previewStudentInfo?.name || studentResult?.student?.name || 'Đang chọn'})`}
                </span>
              </button>

              {!isStudentRole && (
                <button
                  type="button"
                  aria-pressed={studentSubTab === 'CLASS_GRADEBOOK'}
                  onClick={() => {
                    setStudentSubTab('CLASS_GRADEBOOK');
                    if (!workspaceData?.students && (studentResult?.session?.code || selectedSessionId)) {
                      fetchLecturerWorkspace(selectedSessionId || studentResult?.session?.code);
                    }
                  }}
                  className={`px-4 py-2 min-h-[36px] rounded-full text-xs font-bold transition flex items-center space-x-2 cursor-pointer shrink-0 ${
                    studentSubTab === 'CLASS_GRADEBOOK'
                      ? 'bg-[var(--color-electric)] text-white shadow-xs'
                      : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                  }`}
                >
                  <Award className="w-4 h-4" />
                  <span>Bảng Điểm Ca Thi ({classStudentsList.length} Thí Sinh)</span>
                </button>
              )}
            </div>

            {/* TAB CON 1: BẢNG ĐIỂM TỔNG HỢP CÁC MÔN THI ĐÃ HOÀN THÀNH */}
            {studentSubTab === 'TRANSCRIPT' && !previewStudentInfo && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <div className="p-4 rounded-2xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] shadow-2xs text-center">
                    <div className="text-[11px] font-bold text-[var(--color-muted)] uppercase">Điểm trung bình</div>
                    <div className="text-2xl font-black text-emerald-700 dark:text-emerald-400 font-mono tabular-nums mt-1">
                      {transcriptStats.gpa.toFixed(2)} / 10
                    </div>
                  </div>
                  <div className="p-4 rounded-2xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] shadow-2xs text-center">
                    <div className="text-[11px] font-bold text-[var(--color-muted)] uppercase">Môn Đã Thi</div>
                    <div className="text-2xl font-black text-[var(--color-royal)] dark:text-[var(--color-azure)] font-mono tabular-nums mt-1">
                      {studentAllExams.length}
                    </div>
                  </div>
                  <div className="p-4 rounded-2xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] shadow-2xs text-center">
                    <div className="text-[11px] font-bold text-[var(--color-muted)] uppercase">Môn Đạt (≥ 5.0)</div>
                    <div className="text-2xl font-black text-cyan-700 dark:text-cyan-400 font-mono tabular-nums mt-1">
                      {transcriptStats.passed} / {studentAllExams.length}
                    </div>
                  </div>
                  <div className="p-4 rounded-2xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] shadow-2xs text-center">
                    <div className="text-[11px] font-bold text-[var(--color-muted)] uppercase">Uy Tín AI Trung Bình</div>
                    <div className="text-2xl font-black text-emerald-700 dark:text-emerald-400 font-mono tabular-nums mt-1">
                      {transcriptStats.avgTrust}%
                    </div>
                  </div>
                </div>

                {/* Bảng Danh Sách Môn Thi & Kết Quả */}
                <div className="rounded-2xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] overflow-hidden shadow-sm">
                  <div className="p-4 bg-[var(--color-paper-3)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--color-rule)]">
                    <div>
                      <h3 className="text-sm font-bold text-[var(--color-ink)] flex items-center gap-2">
                        <GraduationCap className="w-4 h-4 text-[var(--color-royal)] dark:text-[var(--color-azure)]" />
                        <span>Kết quả các học phần đã thi</span>
                      </h3>
                      <p className="text-xs text-[var(--color-muted)] mt-0.5">Chọn một học phần để xem đáp án đối chiếu hoặc bảng điểm.</p>
                    </div>
                    <span className="text-xs font-mono text-[var(--color-muted)]">Học kỳ 2026/2027</span>
                  </div>

                  <div className="overflow-x-auto bg-[var(--color-paper)]">
                    <table className="w-full text-left text-xs text-[var(--color-ink)]">
                      <thead className="bg-[var(--color-paper-3)] text-[var(--color-ink-2)] font-bold uppercase text-[11px] tracking-wider border-b border-[var(--color-rule)]">
                        <tr>
                          <th className="py-3 px-4">#</th>
                          <th className="py-3 px-4">Môn Học / Học Phần</th>
                          <th className="py-3 px-4">Mã Ca Thi & Phòng</th>
                          <th className="py-3 px-4">Ngày Thi</th>
                          <th className="py-3 px-4 text-center">Điểm Thi</th>
                          <th className="py-3 px-4 text-center">Xếp Loại</th>
                          <th className="py-3 px-4 text-center">Uy Tín AI</th>
                          <th className="py-3 px-4 text-center">Trạng Thái</th>
                          <th className="py-3 px-4 text-right">Chi Tiết</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--color-rule)] font-sans">
                        {studentAllExams.map((exam, idx) => {
                          const score = exam.officialScore !== null && exam.officialScore !== undefined ? Number(exam.officialScore) : null;
                          const isSelected = studentResult?.session?.code === exam.session?.code;

                          return (
                            <tr
                              key={exam.id || idx}
                              className={`transition-colors ${
                                isSelected ? 'bg-[var(--color-electric)]/10 ring-1 ring-inset ring-[var(--color-azure)]/35' : 'hover:bg-[var(--color-paper-3)]/70'
                              }`}
                            >
                              <td className="py-3 px-4 font-mono text-[var(--color-muted)] tabular-nums">{idx + 1}</td>
                              <td className="py-3 px-4">
                                <div className="font-bold text-[var(--color-ink)]">{exam.session?.title || exam.session?.subjectName}</div>
                                <div className="text-[11px] font-mono text-[var(--color-muted)]">{exam.session?.code}</div>
                              </td>
                              <td className="py-3 px-4 font-mono text-[var(--color-ink-2)]">
                                <div>{exam.session?.roomName || 'Chưa xếp phòng'}</div>
                                <div className="text-[11px] text-cyan-700 dark:text-cyan-400">SBD: {exam.candidateCode}</div>
                              </td>
                              <td className="py-3 px-4 font-mono text-[var(--color-ink-2)]">
                                {exam.session?.startTime ? new Date(exam.session.startTime).toLocaleDateString('vi-VN') : '—'}
                              </td>
                              <td className="py-3 px-4 text-center font-mono font-black text-sm tabular-nums">
                                {score !== null ? (
                                  <span className={score >= 8.5 ? 'text-emerald-700 dark:text-emerald-400' : score >= 5.0 ? 'text-cyan-700 dark:text-cyan-400' : 'text-rose-700 dark:text-rose-400'}>
                                    {score.toFixed(2)}
                                  </span>
                                ) : (
                                  <span className="text-amber-700 dark:text-amber-400 text-xs">Đang chấm</span>
                                )}
                              </td>
                              <td className="py-3 px-4 text-center">
                                {score !== null ? (
                                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                    score >= 9.0 ? 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300' :
                                    score >= 8.0 ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' :
                                    score >= 6.5 ? 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-400' :
                                    score >= 5.0 ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300' : 'bg-rose-500/10 text-rose-700 dark:text-rose-400'
                                  }`}>
                                    {score >= 9.0 ? 'Xuất sắc' : score >= 8.0 ? 'Giỏi' : score >= 6.5 ? 'Khá' : score >= 5.0 ? 'Trung bình' : 'Chưa đạt'}
                                  </span>
                                ) : '—'}
                              </td>
                              <td className="py-3 px-4 text-center">
                                <span className="px-2 py-0.5 rounded-full font-mono text-[11px] font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 tabular-nums">
                                  {exam.trustScore || 100}%
                                </span>
                              </td>
                              <td className="py-3 px-4 text-center">
                                <span className={`text-[11px] px-2 py-0.5 rounded font-medium ${
                                  exam.session?.gradingStatus === 'PUBLISHED'
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                }`}>
                                  {exam.session?.gradingStatus === 'PUBLISHED' ? 'Đã công bố điểm' : 'Đang rà soát'}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right">
                                <div className="flex items-center justify-end space-x-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      fetchStudentResult(exam.id);
                                      setStudentSubTab('PERSONAL');
                                    }}
                                    className="px-2.5 py-1.5 min-h-[32px] rounded-lg eg-btn-gradient text-white text-[11px] font-bold transition flex items-center space-x-1 cursor-pointer"
                                    title="Xem đáp án và lời giải chi tiết"
                                  >
                                    <Eye className="w-3 h-3" />
                                    <span>Bài làm</span>
                                  </button>
                                  {!isStudentRole && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        fetchStudentResult(exam.id);
                                        setStudentSubTab('CLASS_GRADEBOOK');
                                      }}
                                      className="px-2.5 py-1.5 min-h-[32px] rounded-lg bg-[var(--color-paper-2)] hover:bg-[var(--color-paper-3)] border border-[var(--color-rule)] text-[var(--color-royal)] dark:text-[var(--color-azure)] text-[11px] font-bold transition flex items-center space-x-1 cursor-pointer"
                                      title="Xem bảng điểm và thứ hạng toàn ca thi"
                                    >
                                      <Award className="w-3 h-3" />
                                      <span>Ca thi</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        {studentAllExams.length === 0 && (
                          <tr>
                            <td colSpan={9} className="py-8 text-center text-[var(--color-muted)] text-xs">
                              {transcriptLoading ? 'Đang tải danh sách môn thi...' : 'Chưa có dữ liệu môn thi hoàn thành.'}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* CÁC TAB CHI TIẾT (PERSONAL HOẶC CLASS_GRADEBOOK) */}
            {(studentSubTab !== 'TRANSCRIPT' || previewStudentInfo) && (
              <>
            {studentLoading ? (
              <div className="py-24 text-center text-[var(--color-muted)]">
                <div className="w-10 h-10 border-4 border-[var(--color-azure)]/20 border-t-[var(--color-azure)] rounded-full animate-spin mx-auto mb-3" />
                <p className="text-xs font-medium">Đang nạp dữ liệu bài thi...</p>
              </div>
            ) : studentNotFoundError || !studentResult ? (
              /* TRƯỜNG HỢP 0: KHÔNG TÌM THẤY KẾT QUẢ / 404 */
              <div className="max-w-lg mx-auto bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-6 text-center shadow-sm space-y-3">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-400 flex items-center justify-center">
                  <AlertCircle className="w-7 h-7" aria-hidden="true" />
                </div>
                <h2 className="text-lg font-bold text-[var(--color-ink)]">Không tìm thấy kết quả bài thi</h2>
                <p className="text-xs text-[var(--color-ink-2)] leading-relaxed">
                  {studentNotFoundError || 'Mã kết quả bài thi không tồn tại hoặc bạn không có quyền truy cập.'}
                </p>
                <div className="pt-2 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => navigate(isStudentRole ? '/student' : '/exam-sessions')}
                    className="px-4 py-2.5 eg-btn-gradient text-white text-xs font-bold rounded-xl transition cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isStudentRole ? 'Về Cổng Sinh Viên' : 'Về Danh Sách Ca Thi'}</span>
                  </button>
                </div>
              </div>
            ) : (!isPublished && !previewStudentInfo) ? (
              /* TRƯỜNG HỢP 1: CHƯA CÔNG BỐ ĐIỂM (BẢO MẬT KHẢO THÍ) */
              <div className="max-w-lg mx-auto bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-5 sm:p-6 text-center shadow-sm">
                <div className="relative w-14 h-14 mx-auto mb-3">
                  <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shadow-sm">
                    <CheckCircle2 className="w-7 h-7" />
                  </div>
                  <div className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-700 dark:text-amber-400 flex items-center justify-center bg-[var(--color-paper-2)]">
                    <Lock className="w-3.5 h-3.5" />
                  </div>
                </div>

                <div className="inline-block px-3 py-1 bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 rounded-full text-[11px] font-bold mb-2">
                  Chờ công bố kết quả
                </div>

                <h2 className="text-xl font-bold text-[var(--color-ink)] mb-1.5">Đã nộp bài thi</h2>
                <p className="text-xs text-[var(--color-ink-2)] leading-relaxed mb-4">
                  Bài làm đã được ghi nhận trên hệ thống. <b>Điểm số và đáp án chỉ hiển thị sau khi giảng viên công bố kết quả.</b>
                </p>

                {/* Phiếu Biên Nhận Nộp Bài */}
                <div className="bg-[var(--color-paper)] rounded-2xl p-3.5 text-xs text-left space-y-2 mb-4 border border-[var(--color-rule)]">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-muted)] border-b border-[var(--color-rule)] pb-1.5 flex items-center justify-between">
                    <span>Biên nhận nộp bài</span>
                    <span className="text-emerald-700 dark:text-emerald-400 font-mono">Đã niêm phong</span>
                  </div>

                  <div className="flex justify-between items-center gap-2">
                    <span className="text-[var(--color-ink-2)]">Học phần:</span>
                    <span className="text-[var(--color-ink)] font-semibold text-right max-w-[240px] truncate">
                      {studentResult?.session?.title || 'Học phần thi'}
                    </span>
                  </div>

                  <div className="flex justify-between items-center">
                    <span className="text-[var(--color-ink-2)]">Mã ca thi:</span>
                    <span className="text-[var(--color-ink)] font-mono font-medium">
                      {studentResult?.session?.code || '—'}
                    </span>
                  </div>

                  <div className="flex justify-between items-center">
                    <span className="text-[var(--color-ink-2)]">Thí sinh:</span>
                    <span className="text-[var(--color-ink)] font-bold">{studentResult?.student?.name || user?.fullName || 'Thí sinh'}</span>
                  </div>

                  <div className="flex justify-between items-center">
                    <span className="text-[var(--color-ink-2)]">Số báo danh (SBD):</span>
                    <span className="px-2 py-0.5 bg-[var(--color-electric)]/10 border border-[var(--color-azure)]/30 text-[var(--color-royal)] dark:text-[var(--color-azure)] font-mono font-bold rounded">
                      {studentResult?.student?.candidateCode || '—'}
                    </span>
                  </div>

                  <div className="flex justify-between items-center border-t border-[var(--color-rule)] pt-2">
                    <span className="text-[var(--color-ink-2)]">Điểm uy tín ca thi:</span>
                    <span className="text-emerald-700 dark:text-emerald-400 font-bold tabular-nums">
                      {studentResult?.student?.trustScore ?? 100} / 100 • Đạt chuẩn
                    </span>
                  </div>

                  <div className="flex justify-between items-center">
                    <span className="text-[var(--color-ink-2)]">Trạng thái chấm:</span>
                    <span className="text-amber-700 dark:text-amber-400 font-medium">
                      Đã nộp • Chờ Giảng viên duyệt & công bố
                    </span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-center gap-3">
                  <button
                    type="button"
                    onClick={() => fetchStudentResult()}
                    className="w-full sm:flex-1 py-3 min-h-[40px] eg-btn-gradient text-white text-xs font-bold rounded-xl transition shadow-sm flex items-center justify-center space-x-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Cập nhật kết quả</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate(isStudentRole ? '/student' : '/')}
                    className="w-full sm:flex-1 py-3 min-h-[40px] bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink)] text-xs font-semibold rounded-xl transition cursor-pointer"
                  >
                    {isStudentRole ? 'Về Cổng thí sinh' : 'Trở về Trang chủ'}
                  </button>
                </div>
              </div>
            ) : !studentResult || !studentResult.scores ? (
              <div className="py-16 text-center text-[var(--color-muted)]">
                <p>Không có dữ liệu bài thi để hiển thị</p>
                <button
                  type="button"
                  onClick={() => navigate('/')}
                  className="mt-4 px-4 py-2 min-h-[38px] eg-btn-gradient text-white rounded-lg text-xs font-bold cursor-pointer"
                >
                  Về trang chủ
                </button>
              </div>
            ) : (
              /* TRƯỜNG HỢP 2: ĐÃ CÔNG BỐ ĐIỂM (XEM ĐÁP ÁN ĐỐI CHIẾU & GIẢI THÍCH) */
              <div className="space-y-6">
                {/* Banner Điểm Số Sinh Viên */}
                <div className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-6 md:p-8 shadow-sm">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
                    <div>
                      <span className="text-xs font-bold text-[var(--color-royal)] dark:text-[var(--color-azure)] uppercase tracking-wider flex items-center gap-1.5">
                        {isStudentRole ? (
                          <span>Học kỳ hiện tại</span>
                        ) : (
                          <>
                            <ShieldCheck className="w-4 h-4" />
                            <span>Bài làm thí sinh</span>
                          </>
                        )}
                      </span>
                      <h2 className="text-2xl md:text-3xl font-extrabold text-[var(--color-ink)] mt-1">
                        {studentResult.session.title}
                      </h2>
                      <p className="text-xs text-[var(--color-ink-2)] mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>Thí sinh: <b className="text-[var(--color-ink)] font-bold">{studentResult.student.name}</b></span>
                        <span>•</span>
                        <span>SBD: <b className="text-cyan-700 dark:text-cyan-400 font-mono font-bold">{studentResult.student.candidateCode}</b></span>
                        {(studentResult.student as any).studentCode && (
                          <>
                            <span>•</span>
                            <span>MSSV: <b className="text-[var(--color-ink)] font-mono">{(studentResult.student as any).studentCode}</b></span>
                          </>
                        )}
                      </p>

                      {/* Bộ chuyển nhanh môn thi & Nút quay lại Bảng điểm */}
                      <div className="mt-3 flex items-center flex-wrap gap-2 text-xs">
                        {isStudentRole && studentAllExams.length > 1 && (
                          <div className="flex items-center space-x-1.5">
                            <label htmlFor="student-exam-switcher" className="text-[var(--color-ink-2)]">Đổi môn thi:</label>
                            <select
                              id="student-exam-switcher"
                              value={studentResult?.session?.code || ''}
                              onChange={(e) => {
                                const found = studentAllExams.find(ex => ex.session?.code === e.target.value);
                                if (found) {
                                  fetchStudentResult(found.id);
                                }
                              }}
                              className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl px-2.5 py-1.5 min-h-[34px] text-base sm:text-xs text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-azure)] font-medium"
                            >
                              {studentAllExams.map((ex) => (
                                <option key={ex.id} value={ex.session?.code}>
                                  {ex.session?.title || ex.session?.subjectName} ({ex.officialScore !== null ? `${Number(ex.officialScore).toFixed(1)}đ` : 'Đang chấm'})
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        {isStudentRole ? (
                          <button
                            type="button"
                            onClick={() => setStudentSubTab('TRANSCRIPT')}
                            className="px-3 py-1.5 min-h-[34px] rounded-xl bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs font-semibold text-[var(--color-ink)] transition cursor-pointer"
                          >
                            ← Bảng điểm tổng hợp ({studentAllExams.length} môn)
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setStudentSubTab('CLASS_GRADEBOOK')}
                            className="px-3 py-1.5 min-h-[34px] rounded-xl bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs font-semibold text-amber-800 dark:text-amber-300 transition cursor-pointer flex items-center space-x-1.5"
                          >
                            <Award className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                            <span>← Bảng điểm ca thi ({classStudentsList.length} thí sinh)</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Điểm chính thức & Uy tín */}
                    <div className="flex flex-wrap items-center gap-3 sm:gap-4">
                      <div className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-2xl p-4 text-center min-w-[125px] shadow-2xs">
                        <div className="text-[11px] font-bold text-[var(--color-muted)] uppercase tracking-wider mb-1 flex items-center justify-center space-x-1">
                          <Trophy className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                          <span>Điểm chính thức</span>
                        </div>
                        <div className="text-3xl font-black font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {studentResult.scores.officialScore}
                          <span className="text-xs text-[var(--color-muted)] font-normal"> / 10</span>
                        </div>
                        <span className="text-[11px] text-[var(--color-ink-2)] mt-1 block">
                          Đúng {studentResult.scores.totalCorrect}/{studentResult.scores.totalQuestions} câu
                        </span>
                      </div>

                      <div className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-2xl p-4 text-center min-w-[125px] shadow-2xs">
                        <div className="text-[11px] font-bold text-[var(--color-muted)] uppercase tracking-wider mb-1 flex items-center justify-center space-x-1">
                          <ShieldCheck className="w-3.5 h-3.5 text-[var(--color-royal)] dark:text-[var(--color-azure)]" />
                          <span>Điểm uy tín</span>
                        </div>
                        <div className="text-3xl font-black font-mono tabular-nums text-[var(--color-royal)] dark:text-[var(--color-azure)]">
                          {studentResult.scores.trustScore}
                          <span className="text-xs text-[var(--color-muted)] font-normal"> / 100</span>
                        </div>
                        <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold mt-1 block">
                          {studentResult.scores.trustScore >= 80 ? 'ĐẠT CHUẨN' : 'CẦN LƯU Ý'}
                        </span>
                      </div>

                      {(!isStudentRole || previewStudentInfo) && (
                        <div className="flex flex-col justify-center">
                          <button
                            type="button"
                            onClick={() => {
                              setOverrideScoreInput(String(studentResult.scores.officialScore ?? 0));
                              setShowOverrideModal(true);
                            }}
                            className="px-4 py-3 min-h-[42px] eg-btn-gradient text-white rounded-2xl text-xs font-bold shadow-sm transition flex items-center space-x-2 cursor-pointer"
                            title="Giảng viên / Admin duyệt phúc khảo điều chỉnh điểm chính thức"
                          >
                            <SlidersHorizontal className="w-4 h-4" />
                            <span>Sửa Điểm Thí Sinh</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Hạn phúc khảo Notice */}
                <div className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center space-x-3 text-xs text-[var(--color-ink)]">
                    <Calendar className="w-4 h-4 text-[var(--color-royal)] dark:text-[var(--color-azure)] shrink-0" />
                    <span>Hạn chót nộp đơn phúc khảo: <b>{new Date(studentResult.session.appealDeadline || Date.now() + 7 * 86400000).toLocaleDateString('vi-VN')}</b></span>
                  </div>

                  {isStudentRole ? (
                    <button
                      type="button"
                      onClick={() => setShowAppealModal(true)}
                      className="px-4 py-2 min-h-[38px] bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink)] rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer shrink-0"
                    >
                      Tạo mẫu đơn phúc khảo
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setOverrideScoreInput(String(studentResult.scores.officialScore ?? 0));
                        setShowOverrideModal(true);
                      }}
                      className="px-4 py-2 min-h-[38px] eg-btn-gradient text-white text-xs font-bold rounded-xl transition shadow-sm flex items-center space-x-1.5 cursor-pointer shrink-0"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Duyệt & Sửa Điểm Phúc Khảo</span>
                    </button>
                  )}
                </div>



                {/* PHÂN HỆ CON 1: BÀI LÀM CÁ NHÂN */}
                {studentSubTab === 'PERSONAL' && (
                <div className="space-y-4">
                  <h3 className="text-base font-bold text-[var(--color-ink)] flex items-center space-x-2 pt-2">
                    <FileText className="w-5 h-5 text-[var(--color-royal)] dark:text-[var(--color-azure)]" />
                    <span>{isStudentRole ? 'Chi tiết bài làm & đáp án:' : `Bài làm của thí sinh ${studentResult.student.name}:`}</span>
                  </h3>

                  {/* Tệp bài làm chung của cả bài thi (Chế độ WHOLE_EXAM — hỗ trợ 1 hoặc nhiều tệp kiểu Google Classroom) */}
                  {(() => {
                    const wfList = Array.isArray(studentResult.wholeExamFile?.files) && studentResult.wholeExamFile!.files!.length > 0
                      ? studentResult.wholeExamFile!.files!
                      : studentResult.wholeExamFile?.fileUrl
                      ? [studentResult.wholeExamFile]
                      : [];
                    if (wfList.length > 0) {
                      return (
                        <div className="bg-[var(--color-paper-2)] border border-emerald-500/40 rounded-2xl p-4 sm:p-5 shadow-2xs space-y-3 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-bold text-[11px]">
                              TỆP BÀI LÀM CHUNG CẢ BÀI THI ({wfList.length} TỆP)
                            </span>
                            {studentResult.wholeExamFile?.isFilenameMasked && (
                              <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 font-semibold">
                                Đã ẩn tên theo mã phách (RULE-SEC-02)
                              </span>
                            )}
                          </div>

                          <div className="space-y-2">
                            {wfList.map((wf, wfIdx) => (
                              <div
                                key={wf.fileId || wf.fileUrl || wfIdx}
                                className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)]"
                              >
                                <div className="space-y-1 min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-bold text-[var(--color-ink)] truncate">
                                      {wf.fileName || `bai-lam-${wfIdx + 1}`}
                                    </span>
                                    {wf.filenameRuleMatched === false && (
                                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 font-semibold">
                                        Sai quy tắc tên tệp
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--color-muted)] font-mono">
                                    {wf.fileSize ? (
                                      <span>
                                        {wf.fileSize >= 1024 * 1024
                                          ? `${(wf.fileSize / (1024 * 1024)).toFixed(2)} MB`
                                          : `${Math.max(1, Math.round(wf.fileSize / 1024))} KB`}
                                      </span>
                                    ) : null}
                                    {wf.archiveSummary?.fileCount ? (
                                      <span>· {wf.archiveSummary.fileCount} tệp nén</span>
                                    ) : null}
                                    {wf.sha256 ? (
                                      <span className="truncate max-w-full">· SHA-256: {wf.sha256}</span>
                                    ) : null}
                                  </div>
                                </div>

                                {wf.fileUrl && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        const res = await apiClient.get(wf.fileUrl!, { responseType: 'blob' });
                                        const disp = String(res.headers?.['content-disposition'] || '');
                                        const utfMatch = disp.match(/filename\*=UTF-8''([^;]+)/i);
                                        const asciiMatch = disp.match(/filename="([^"]+)"/i);
                                        const dlName = utfMatch
                                          ? decodeURIComponent(utfMatch[1])
                                          : asciiMatch
                                          ? asciiMatch[1]
                                          : (wf.fileName || 'bai-lam-chung');
                                        const url = window.URL.createObjectURL(new Blob([res.data]));
                                        const a = document.createElement('a');
                                        a.href = url;
                                        a.download = dlName;
                                        a.click();
                                        window.URL.revokeObjectURL(url);
                                      } catch {
                                        toast.error('Không thể tải tệp bài làm!');
                                      }
                                    }}
                                    className="px-3.5 py-2 min-h-[36px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 shadow-2xs"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    <span>Tải về</span>
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    }
                    if (studentResult.session.uploadScope === 'WHOLE_EXAM') {
                      return (
                        <div className="bg-[var(--color-paper-2)] border border-dashed border-[var(--color-rule)] rounded-2xl p-4 text-xs text-[var(--color-muted)]">
                          Thí sinh chưa tải tệp bài làm lên hệ thống.
                        </div>
                      );
                    }
                    return null;
                  })()}

                  {studentResult.questions.map((q, idx) => {
                    const isCorrect = q.isCorrect;
                    const scoreNum = Number(q.scoreEarned ?? 0);
                    const maxScoreNum = Number(q.maxScore ?? 0);
                    const isPartialCredit =
                      isCorrect === false &&
                      scoreNum > 0 &&
                      (maxScoreNum <= 0 || scoreNum < maxScoreNum);

                    const hasOptions = Array.isArray(q.options) && q.options.length > 0;
                    const isCancelledQuestion =
                      q.correctAnswer === 'ALL_CORRECT' ||
                      (Array.isArray(q.correctAnswers) && (q.correctAnswers as any[]).includes('ALL_CORRECT'));

                    const correctOptionIndices: number[] = (() => {
                      if (Array.isArray(q.correctAnswers) && q.correctAnswers.length > 0) {
                        return [...new Set(q.correctAnswers.map(Number).filter((n) => Number.isInteger(n) && n >= 0))].sort((a, b) => a - b);
                      }
                      if (Array.isArray(q.correctAnswer) && q.correctAnswer.length > 0 && q.type !== 'FILL_IN_BLANK') {
                        return [...new Set(q.correctAnswer.map(Number).filter((n) => Number.isInteger(n) && n >= 0))].sort((a, b) => a - b);
                      }
                      if (
                        q.correctAnswer !== null &&
                        q.correctAnswer !== undefined &&
                        q.correctAnswer !== '' &&
                        !Array.isArray(q.correctAnswer) &&
                        !Number.isNaN(Number(q.correctAnswer))
                      ) {
                        const n = Number(q.correctAnswer);
                        return Number.isInteger(n) && n >= 0 ? [n] : [];
                      }
                      return [];
                    })();

                    const pickedOptionIndices: number[] = (() => {
                      if (!hasOptions) return [];
                      if (Array.isArray(q.studentAnswer)) {
                        return [
                          ...new Set(
                            q.studentAnswer
                              .filter((v: any) => v !== null && v !== undefined && v !== '' && !Number.isNaN(Number(v)))
                              .map(Number)
                              .filter((n: number) => Number.isInteger(n) && n >= 0)
                          ),
                        ].sort((a, b) => a - b);
                      }
                      if (typeof q.studentAnswer === 'number' && Number.isInteger(q.studentAnswer) && q.studentAnswer >= 0) {
                        return [q.studentAnswer];
                      }
                      if (typeof q.studentAnswer === 'string' && /^\d+$/.test(q.studentAnswer.trim())) {
                        return [Number(q.studentAnswer.trim())];
                      }
                      return [];
                    })();

                    const submittedCode: string =
                      q.type === 'CODING_PROBLEM'
                        ? typeof q.studentAnswer === 'string'
                          ? q.studentAnswer
                          : typeof q.studentAnswer === 'object' && q.studentAnswer !== null
                          ? String(q.studentAnswer.code || q.studentAnswer.text || '')
                          : ''
                        : '';

                    let letterStudent = 'Chưa chọn';
                    if (hasOptions) {
                      letterStudent =
                        pickedOptionIndices.length > 0
                          ? pickedOptionIndices.map((n) => String.fromCharCode(65 + n)).join(', ')
                          : 'Chưa chọn';
                    } else if (q.type === 'CODING_PROBLEM') {
                      letterStudent =
                        submittedCode.trim().length > 0
                          ? `Đã nộp mã nguồn (${submittedCode.trim().split(/\r?\n/).length} dòng)`
                          : 'Chưa nộp mã nguồn';
                    } else if (q.type === 'FILL_IN_BLANK') {
                      if (Array.isArray(q.studentAnswer)) {
                        letterStudent = q.studentAnswer.some((s: any) => String(s ?? '').trim())
                          ? q.studentAnswer.map((s: any) => String(s ?? '').trim() || '___').join(' | ')
                          : 'Chưa điền';
                      } else if (typeof q.studentAnswer === 'string' && q.studentAnswer.trim()) {
                        letterStudent = q.studentAnswer.trim();
                      } else {
                        letterStudent = 'Chưa điền';
                      }
                    } else if (typeof q.studentAnswer === 'object' && q.studentAnswer !== null && !Array.isArray(q.studentAnswer)) {
                      if (q.studentAnswer.fileName) {
                        letterStudent = `Đã nộp tệp (${q.studentAnswer.fileName})`;
                      } else if (q.studentAnswer.text && String(q.studentAnswer.text).trim()) {
                        letterStudent = 'Đã nộp bài tự luận';
                      } else {
                        letterStudent = 'Chưa nộp';
                      }
                    } else if (typeof q.studentAnswer === 'string') {
                      const trimmed = q.studentAnswer.trim();
                      letterStudent = trimmed ? (trimmed.length > 80 ? `${trimmed.slice(0, 80)}…` : trimmed) : 'Chưa trả lời';
                    }

                    let officialDisplay = 'Chấm thủ công';
                    if (isCancelledQuestion) {
                      officialDisplay = 'Tất cả phương án đều được tính đúng (Câu hỏi đã hủy)';
                    } else if (hasOptions && correctOptionIndices.length > 0) {
                      officialDisplay = correctOptionIndices.map((n) => String.fromCharCode(65 + n)).join(', ');
                    } else if (q.type === 'FILL_IN_BLANK' && Array.isArray(q.correctAnswer) && q.correctAnswer.length > 0) {
                      officialDisplay = q.correctAnswer.join(' | ');
                    } else if (q.type === 'CODING_PROBLEM') {
                      officialDisplay = 'Chấm tự động theo Test Case';
                    } else if (
                      q.correctAnswer !== null &&
                      q.correctAnswer !== undefined &&
                      q.correctAnswer !== '' &&
                      !Array.isArray(q.correctAnswer)
                    ) {
                      officialDisplay =
                        hasOptions && !Number.isNaN(Number(q.correctAnswer))
                          ? String.fromCharCode(65 + Number(q.correctAnswer))
                          : String(q.correctAnswer);
                    }

                    return (
                      <div
                        key={q.stt || idx}
                        className={`bg-[var(--color-paper-2)] border rounded-2xl p-5 shadow-2xs transition-colors ${
                          isCorrect
                            ? 'border-emerald-500/35'
                            : isPartialCredit
                            ? 'border-amber-500/35'
                            : isCorrect === false
                            ? 'border-rose-500/35'
                            : 'border-[var(--color-rule)]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--color-rule)] mb-3">
                          <div className="flex items-center space-x-3">
                            <span className="font-bold text-xs text-[var(--color-ink)]">CÂU {q.stt}:</span>
                            {isCorrect ? (
                              <span className="flex items-center space-x-1 text-emerald-700 dark:text-emerald-400 text-xs font-semibold bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/25">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Đúng (+{q.scoreEarned}đ)</span>
                              </span>
                            ) : isPartialCredit ? (
                              <span className="flex items-center space-x-1 text-amber-700 dark:text-amber-300 text-xs font-semibold bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/30">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Đạt một phần (+{q.scoreEarned}đ / {q.maxScore}đ)</span>
                              </span>
                            ) : isCorrect === false ? (
                              <span className="flex items-center space-x-1 text-rose-700 dark:text-rose-400 text-xs font-semibold bg-rose-500/10 px-2 py-0.5 rounded border border-rose-500/25">
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Sai ({scoreNum > 0 ? `+${q.scoreEarned}đ` : '0đ'} / {q.maxScore}đ)</span>
                              </span>
                            ) : (
                              <span className="text-[var(--color-ink-2)] text-xs bg-[var(--color-paper-3)] border border-[var(--color-rule)] px-2 py-0.5 rounded">Tự luận / Đang chấm</span>
                            )}
                          </div>

                          <div className="flex items-center space-x-2">
                            {(!isStudentRole || previewStudentInfo) && (
                              <div className="flex items-center space-x-1.5 bg-[var(--color-paper-3)] px-2 py-1 rounded-lg border border-[var(--color-rule)]">
                                <span className="text-[11px] text-[var(--color-ink-2)] font-medium">GV sửa:</span>
                                <button
                                  type="button"
                                  onClick={() => handleOverrideQuestion(q.stt, true)}
                                  title="Chấm câu này thành ĐÚNG"
                                  className={`px-2 py-1 min-h-[28px] rounded text-[11px] font-bold flex items-center space-x-1 transition ${
                                    isCorrect
                                      ? 'bg-emerald-700 text-white cursor-default'
                                      : 'bg-[var(--color-paper)] hover:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30 cursor-pointer'
                                  }`}
                                >
                                  <Check className="w-3 h-3" />
                                  <span>Đúng</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOverrideQuestion(q.stt, false)}
                                  title="Chấm câu này thành SAI"
                                  className={`px-2 py-1 min-h-[28px] rounded text-[11px] font-bold flex items-center space-x-1 transition ${
                                    isCorrect === false
                                      ? 'bg-rose-700 text-white cursor-default'
                                      : 'bg-[var(--color-paper)] hover:bg-rose-500/15 text-rose-700 dark:text-rose-400 border border-rose-500/30 cursor-pointer'
                                  }`}
                                >
                                  <X className="w-3 h-3" />
                                  <span>Sai</span>
                                </button>
                              </div>
                            )}
                            <span className="text-[11px] text-[var(--color-muted)] tracking-wider">
                              {({
                                MULTIPLE_CHOICE: 'Trắc nghiệm',
                                ESSAY: 'Tự luận',
                                CODING_PROBLEM: 'Lập trình',
                                CODE_DEBUG: 'Sửa lỗi mã',
                                FILL_IN_BLANK: 'Điền khuyết',
                                GEOMETRY_CANVAS: 'Hình học',
                                AUDIO_LISTENING: 'Nghe hiểu',
                                TRUE_FALSE: 'Đúng / Sai',
                              } as Record<string, string>)[String(q.type || '').toUpperCase()] || q.type}
                            </span>
                          </div>
                        </div>

                        <p className="text-sm text-[var(--color-ink)] font-medium leading-relaxed mb-4 whitespace-pre-line">
                          {q.content}
                        </p>

                        {hasOptions && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 my-3">
                            {q.options.map((opt, optIdx) => {
                              const optLetter = String.fromCharCode(65 + optIdx);
                              const isUserPicked = pickedOptionIndices.includes(optIdx);
                              const isActualCorrect = correctOptionIndices.includes(optIdx);

                              let badgeClass = 'bg-[var(--color-paper)] border-[var(--color-rule)] text-[var(--color-ink-2)]';
                              if (isCancelledQuestion) {
                                badgeClass = isUserPicked
                                  ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-800 dark:text-emerald-300 font-medium'
                                  : 'bg-[var(--color-paper)] border-[var(--color-rule)] text-[var(--color-ink-2)]';
                              } else if (isActualCorrect) {
                                badgeClass = 'bg-emerald-500/10 border-emerald-500/40 text-emerald-800 dark:text-emerald-300 font-medium';
                              } else if (isUserPicked && !isActualCorrect) {
                                badgeClass = 'bg-rose-500/10 border-rose-500/40 text-rose-800 dark:text-rose-300';
                              }

                              return (
                                <div key={optIdx} className={`p-2.5 rounded-xl border text-xs flex items-center space-x-2 ${badgeClass}`}>
                                  <span className="font-bold w-5 h-5 rounded flex items-center justify-center bg-[var(--color-paper-3)] border border-[var(--color-rule)] text-[11px] shrink-0">
                                    {optLetter}
                                  </span>
                                  <span className="flex-1 whitespace-pre-line break-words">{opt}</span>
                                  {isUserPicked && (
                                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 shrink-0">
                                      {(!isStudentRole || previewStudentInfo) ? 'Thí sinh chọn' : 'Lựa chọn của bạn'}
                                    </span>
                                  )}
                                  {((!isCancelledQuestion && isActualCorrect) || (isCancelledQuestion && isUserPicked)) && (
                                    <Check className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {q.type === 'CODING_PROBLEM' && (
                          <div className="my-3 rounded-xl border border-slate-800 bg-slate-950 overflow-hidden">
                            <div className="px-3.5 py-1.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
                              <span className="font-semibold">
                                {(!isStudentRole || previewStudentInfo) ? 'Mã nguồn thí sinh đã nộp' : 'Mã nguồn bài làm của bạn'}
                              </span>
                              {q.codeLanguage && (
                                <span className="uppercase font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300">
                                  {q.codeLanguage}
                                </span>
                              )}
                            </div>
                            {submittedCode.trim().length > 0 ? (
                              <pre className="p-3.5 text-xs font-mono text-slate-100 overflow-x-auto whitespace-pre-wrap leading-relaxed max-h-80 custom-scrollbar">
                                <code>{submittedCode}</code>
                              </pre>
                            ) : (
                              <div className="p-3.5 text-xs text-slate-400 italic">
                                Thí sinh chưa nộp mã nguồn cho câu hỏi này.
                              </div>
                            )}
                          </div>
                        )}

                        {q.type === 'ESSAY' && typeof q.studentAnswer === 'string' && q.studentAnswer.trim().length > 0 && (
                          <div className="my-3 p-3.5 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs whitespace-pre-wrap text-[var(--color-ink)]">
                            {q.studentAnswer}
                          </div>
                        )}

                        {typeof q.studentAnswer === 'object' &&
                          q.studentAnswer !== null &&
                          !Array.isArray(q.studentAnswer) &&
                          Boolean(q.studentAnswer.fileUrl || q.studentAnswer.text) && (
                          <div className="my-3 p-3.5 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] space-y-2.5 text-xs">
                            {q.studentAnswer.text && (
                              <div className="whitespace-pre-wrap text-[var(--color-ink)] bg-[var(--color-paper-2)] p-2.5 rounded-lg border border-[var(--color-rule)]">
                                {q.studentAnswer.text}
                              </div>
                            )}
                            {q.studentAnswer.fileUrl && (
                              <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30">
                                <div className="space-y-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5 font-bold text-[var(--color-ink)]">
                                    <span className="truncate">{q.studentAnswer.fileName || 'tep-bai-lam'}</span>
                                    {q.studentAnswer.isFilenameMasked && (
                                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 font-semibold">
                                        Đã ẩn tên theo mã phách (RULE-SEC-02)
                                      </span>
                                    )}
                                    {q.studentAnswer.filenameRuleMatched === false && (
                                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 font-semibold">
                                        Sai quy tắc tên tệp
                                      </span>
                                    )}
                                  </div>
                                  {q.studentAnswer.sha256 && (
                                    <div className="font-mono text-[10px] text-[var(--color-muted)] truncate">
                                      SHA-256: {q.studentAnswer.sha256}
                                    </div>
                                  )}
                                </div>
                                {String(q.studentAnswer.fileUrl).startsWith('/api/') ? (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        const res = await apiClient.get(q.studentAnswer.fileUrl, { responseType: 'blob' });
                                        const disp = String(res.headers?.['content-disposition'] || '');
                                        const utfMatch = disp.match(/filename\*=UTF-8''([^;]+)/i);
                                        const asciiMatch = disp.match(/filename="([^"]+)"/i);
                                        const dlName = utfMatch
                                          ? decodeURIComponent(utfMatch[1])
                                          : asciiMatch
                                          ? asciiMatch[1]
                                          : (q.studentAnswer.fileName || 'bai-lam');
                                        const url = window.URL.createObjectURL(new Blob([res.data]));
                                        const a = document.createElement('a');
                                        a.href = url;
                                        a.download = dlName;
                                        a.click();
                                        window.URL.revokeObjectURL(url);
                                      } catch {
                                        toast.error('Không thể tải tệp bài làm!');
                                      }
                                    }}
                                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer shrink-0"
                                  >
                                    Tải tệp bài làm
                                  </button>
                                ) : (
                                  <a
                                    href={q.studentAnswer.fileUrl}
                                    download={q.studentAnswer.fileName || 'bai-lam'}
                                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shrink-0"
                                  >
                                    Tải ảnh bài làm
                                  </a>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        <div className="bg-[var(--color-paper)] rounded-xl p-3 text-xs space-y-1.5 border border-[var(--color-rule)] mt-3">
                          <div className="flex justify-between gap-3">
                            <span className="text-[var(--color-ink-2)] shrink-0">{(!isStudentRole || previewStudentInfo) ? 'Lựa chọn của thí sinh:' : 'Lựa chọn của bạn:'}</span>
                            <span
                              className={`font-bold text-right ${
                                isCorrect
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : isPartialCredit
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : isCorrect === null
                                  ? 'text-[var(--color-ink)]'
                                  : 'text-rose-700 dark:text-rose-400'
                              }`}
                            >
                              {letterStudent}
                            </span>
                          </div>
                          <div className="flex justify-between gap-3">
                            <span className="text-[var(--color-ink-2)] shrink-0">Đáp án chính thức:</span>
                            <span className="font-bold text-right text-cyan-700 dark:text-cyan-400">{officialDisplay}</span>
                          </div>
                        </div>

                        {q.explanation && (
                          <div className="mt-3 p-3.5 bg-indigo-500/10 border border-indigo-500/25 rounded-xl text-xs">
                            <div className="flex items-center space-x-1.5 text-indigo-700 dark:text-indigo-300 font-bold mb-1">
                              <Lightbulb className="w-4 h-4" />
                              <span>Lời giải thích chi tiết:</span>
                            </div>
                            <p className="text-[var(--color-ink)] leading-relaxed font-sans">{q.explanation}</p>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                )}

                {/* PHÂN HỆ CON 2: DANH MỤC BẢNG ĐIỂM TOÀN CA THI */}
                {studentSubTab === 'CLASS_GRADEBOOK' && (
                  <div className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl p-5 shadow-sm space-y-4">
                    {/* Toolbar tìm kiếm & Nút Highlight */}
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-2 flex-1 max-w-xl">
                        <div className="relative flex-1">
                          <Search className="w-4 h-4 text-[var(--color-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            aria-label="Tìm thí sinh theo tên, MSSV hoặc SBD trong ca thi"
                            value={studentClassSearch}
                            onChange={e => {
                              setStudentClassSearch(e.target.value);
                              if (!e.target.value.trim() && highlightedStudentId) {
                                setHighlightedStudentId(null);
                              }
                            }}
                            onKeyDown={e => {
                              if (e.key === 'Enter') handleHighlightStudent();
                            }}
                            placeholder={isStudentRole ? "Tìm tên bạn, MSSV hoặc SBD trong ca thi..." : "Tìm tên thí sinh, MSSV hoặc SBD..."}
                            className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl pl-9 pr-3 py-2 text-base sm:text-xs text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:outline-none focus:border-[var(--color-azure)]"
                          />
                        </div>

                        {isStudentRole && (
                          <button
                            type="button"
                            onClick={() => {
                              const myTerm = user?.fullName || studentResult?.student?.name || studentResult?.student?.candidateCode || '';
                              setStudentClassSearch(myTerm);
                              handleHighlightStudent(myTerm);
                            }}
                            className="px-3 py-2 min-h-[36px] bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-royal)] dark:text-[var(--color-azure)] rounded-xl text-xs font-bold transition flex items-center space-x-1.5 active:scale-95 cursor-pointer shrink-0"
                            title="Tìm và đánh dấu bài của bạn trong bảng điểm"
                          >
                            <UserSquare2 className="w-3.5 h-3.5" />
                            <span>Bài của tôi</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleHighlightStudent()}
                          className="px-3.5 py-2 min-h-[36px] eg-btn-gradient text-white rounded-xl text-xs font-bold transition flex items-center space-x-1.5 shadow-sm active:scale-95 cursor-pointer shrink-0"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Đánh dấu thí sinh</span>
                        </button>

                        {highlightedStudentId && (
                          <button
                            type="button"
                            onClick={() => setHighlightedStudentId(null)}
                            aria-label="Bỏ đánh dấu thí sinh"
                            className="min-w-[36px] min-h-[36px] p-2 flex items-center justify-center rounded-xl bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] text-xs transition cursor-pointer shrink-0"
                            title="Bỏ đánh dấu"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      <span className="text-xs text-[var(--color-muted)] self-end sm:self-center">
                        Bấm <b>&quot;Đánh dấu thí sinh&quot;</b> để cuộn đến và làm nổi bật dòng sinh viên
                      </span>
                    </div>

                    {/* Bảng Danh mục Điểm Thi */}
                    <div className="overflow-x-auto rounded-2xl border border-[var(--color-rule)] bg-[var(--color-paper)]">
                      <table className="w-full text-left text-xs text-[var(--color-ink)]">
                        <thead className="bg-[var(--color-paper-3)] text-[var(--color-ink-2)] font-bold uppercase text-[11px] tracking-wider border-b border-[var(--color-rule)]">
                          <tr>
                            <th className="py-3 px-4">Hạng</th>
                            <th className="py-3 px-4">SBD</th>
                            <th className="py-3 px-4">MSSV</th>
                            <th className="py-3 px-4">Họ và Tên Thí Sinh</th>
                            <th className="py-3 px-4 text-center">Điểm Thi</th>
                            <th className="py-3 px-4 text-center">Xếp Loại</th>
                            <th className="py-3 px-4 text-center">Uy Tín AI</th>
                            <th className="py-3 px-4 text-center">Trạng Thái</th>
                            {!isStudentRole && <th className="py-3 px-4 text-right">Xem Bài Làm</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--color-rule)] font-sans">
                          {classStudentsList.map((st, idx) => {
                            const isHighlighted = highlightedStudentId === st.id;
                            const currentUserName = user?.fullName?.trim().toLowerCase();
                            const currentCandidateCode = studentResult?.student?.candidateCode?.trim().toLowerCase();
                            const currentStudentCode = (studentResult?.student as any)?.studentCode?.trim().toLowerCase();

                            const isMe = isStudentRole && (currentUserName
                              ? (st.studentName?.trim().toLowerCase() === currentUserName)
                              : (currentCandidateCode
                                  ? st.candidateCode?.trim().toLowerCase() === currentCandidateCode
                                  : (currentStudentCode ? st.studentCode?.trim().toLowerCase() === currentStudentCode : false)));

                            const scoreNum = Number(st.score);

                            return (
                              <tr
                                id={`row-student-${st.id}`}
                                key={st.id || idx}
                                className={`transition-colors duration-200 ${
                                  isHighlighted
                                    ? 'bg-[var(--color-electric)]/15 ring-1 ring-[var(--color-azure)]/50'
                                    : isMe
                                    ? 'bg-[var(--color-paper-3)]/80'
                                    : 'hover:bg-[var(--color-paper-3)]/60'
                                }`}
                              >
                                <td className="py-3 px-4 font-mono font-bold tabular-nums">
                                  {st.rank <= 3 ? (
                                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                      st.rank === 1
                                        ? 'bg-amber-400 text-slate-950'
                                        : st.rank === 2
                                        ? 'bg-[var(--color-paper-3)] text-[var(--color-ink)] border border-[var(--color-rule)]'
                                        : 'bg-orange-500/15 text-orange-800 dark:text-orange-300 border border-orange-500/30'
                                    }`}>
                                      Top {st.rank}
                                    </span>
                                  ) : (
                                    <span className="text-[var(--color-muted)]">#{st.rank}</span>
                                  )}
                                </td>
                                <td className="py-3 px-4 font-mono font-bold text-cyan-700 dark:text-cyan-400">{st.candidateCode}</td>
                                <td className="py-3 px-4 font-mono text-[var(--color-ink-2)]">{st.studentCode}</td>
                                <td className="py-3 px-4">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-bold text-[var(--color-ink)]">{st.studentName}</span>
                                    {isHighlighted && (
                                      <span className="px-2 py-0.5 rounded-full text-[11px] font-black uppercase bg-[var(--color-royal)] text-white shadow-2xs">
                                        {isMe ? 'BÀI CỦA BẠN' : 'ĐANG CHỌN'}
                                      </span>
                                    )}
                                    {!isHighlighted && isMe && (
                                      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30">
                                        (Bạn)
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-3 px-4 text-center font-mono font-black text-sm tabular-nums">
                                  <span className={scoreNum >= 9.0 ? 'text-indigo-700 dark:text-indigo-400 font-extrabold' : scoreNum >= 8.0 ? 'text-cyan-700 dark:text-cyan-400' : scoreNum >= 5.0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}>
                                    {scoreNum.toFixed(2)}
                                  </span>
                                </td>
                                <td className="py-3 px-4 text-center">
                                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                    scoreNum >= 9.0 ? 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300' : scoreNum >= 8.0 ? 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-400' : scoreNum >= 6.5 ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : scoreNum >= 5.0 ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300' : 'bg-rose-500/10 text-rose-700 dark:text-rose-400'
                                  }`}>
                                    {scoreNum >= 9.0 ? 'Xuất sắc' : scoreNum >= 8.0 ? 'Giỏi' : scoreNum >= 6.5 ? 'Khá' : scoreNum >= 5.0 ? 'Trung bình' : 'Chưa đạt'}
                                  </span>
                                </td>
                                <td className="py-3 px-4 text-center">
                                  <span className="px-2 py-0.5 rounded-full font-mono text-[11px] font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 tabular-nums">
                                    {st.trustScore} / 100
                                  </span>
                                </td>
                                <td className="py-3 px-4 text-center text-[var(--color-ink-2)] text-xs">
                                  {st.status}
                                </td>
                                {!isStudentRole && (
                                  <td className="py-3 px-4 text-right">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        handleInspectCandidate(st);
                                        setStudentSubTab('PERSONAL');
                                      }}
                                      className="px-3 py-1.5 min-h-[34px] rounded-full eg-btn-gradient text-white font-bold text-[11px] transition inline-flex items-center space-x-1 cursor-pointer shadow-2xs active:scale-95"
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                      <span>Xem bài</span>
                                    </button>
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                          {classStudentsList.length === 0 && (
                            <tr>
                              <td colSpan={isStudentRole ? 8 : 9} className="py-8 text-center text-[var(--color-muted)] text-xs">
                                Đang tải danh sách thí sinh ca thi...
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
              </>
            )}
          </div>
        )}
        </main>

        {/* ── MODAL TẠO MẪU ĐƠN PHÚC KHẢO ── */}
        <Modal
          isOpen={showAppealModal}
          onClose={() => setShowAppealModal(false)}
          title="Tạo mẫu đơn yêu cầu phúc khảo"
          maxWidth="max-w-md"
        >
          <div className="space-y-4">
            <p className="text-xs text-[var(--color-ink-2)] leading-relaxed">
              Vui lòng nêu rõ số thứ tự câu hỏi và lý do bạn muốn Hội đồng Chấm thi rà soát lại. Hệ thống sẽ tạo và sao chép mẫu đơn để bạn gửi trực tiếp tới Giảng viên hoặc Phòng Khảo thí.
            </p>

            <div>
              <label htmlFor="appeal-reason" className="block text-xs font-semibold text-[var(--color-ink)] mb-1.5">
                Nội dung lý do phúc khảo:
              </label>
              <textarea
                id="appeal-reason"
                rows={4}
                value={appealReason}
                onChange={e => setAppealReason(e.target.value)}
                placeholder="VD: Em xin phép phúc khảo câu số 14, lý do theo giáo trình trang 112 thì..."
                className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl p-3 text-base sm:text-xs text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--color-azure)]/40"
              />
            </div>

            <div className="flex items-center space-x-3 pt-1">
              <button
                type="button"
                onClick={() => setShowAppealModal(false)}
                className="flex-1 py-2.5 min-h-[40px] bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink)] text-xs font-medium rounded-xl transition"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={handleSendAppeal}
                className="flex-1 py-2.5 min-h-[40px] eg-btn-gradient text-white font-bold text-xs rounded-xl shadow-sm transition cursor-pointer"
              >
                Sao chép mẫu đơn phúc khảo
              </button>
            </div>
          </div>
        </Modal>

        {/* ── MODAL ĐIỀU CHỈNH ĐIỂM CHÍNH THỨC DÀNH CHO GIẢNG VIÊN ── */}
        <Modal
          isOpen={showOverrideModal}
          onClose={() => {
            setShowOverrideModal(false);
            setOverrideScoreError(null);
          }}
          title="Điều chỉnh điểm thí sinh"
          maxWidth="max-w-md"
        >
          <form
            noValidate
            onSubmit={e => {
              e.preventDefault();
              handleConfirmOverrideTotalScore();
            }}
            className="space-y-4"
          >
            <div className="flex items-center space-x-2 text-xs text-[var(--color-ink-2)]">
              <div className="w-8 h-8 rounded-lg bg-[var(--color-electric)]/15 text-[var(--color-royal)] dark:text-[var(--color-azure)] flex items-center justify-center shrink-0">
                <SlidersHorizontal className="w-4 h-4" />
              </div>
              <span>Can thiệp điểm tổng kết chính thức của Giảng viên</span>
            </div>

            <div>
              <label htmlFor="override-score" className="block text-xs font-semibold text-[var(--color-ink)] mb-1.5">
                Điểm số chính thức mới (Thang 10):
              </label>
              <input
                id="override-score"
                type="number"
                step="0.05"
                min="0"
                max="10"
                value={overrideScoreInput}
                onChange={e => {
                  setOverrideScoreInput(e.target.value);
                  if (overrideScoreError) setOverrideScoreError(null);
                }}
                placeholder="VD: 8.5"
                className={`w-full bg-[var(--color-paper)] border rounded-xl px-3.5 py-2.5 text-base sm:text-sm text-[var(--color-royal)] dark:text-[var(--color-azure)] font-bold font-mono focus:outline-none focus:ring-2 ${
                  overrideScoreError
                    ? 'border-rose-500 focus:ring-rose-500/40'
                    : 'border-[var(--color-rule)] focus:ring-[var(--color-azure)]/40'
                }`}
              />
              {overrideScoreError && (
                <p role="alert" className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">
                  {overrideScoreError}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="override-reason" className="block text-xs font-semibold text-[var(--color-ink)] mb-1.5">
                Lý do điều chỉnh điểm:
              </label>
              <textarea
                id="override-reason"
                rows={3}
                value={overrideScoreReason}
                onChange={e => setOverrideScoreReason(e.target.value)}
                placeholder="VD: Chấp nhận phúc khảo câu 14 do tài liệu tham khảo đúng; hoặc cộng 0.5 điểm chuyên cần..."
                className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl p-3 text-base sm:text-xs text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--color-azure)]/40"
              />
            </div>

            <div className="flex items-center space-x-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowOverrideModal(false);
                  setOverrideScoreError(null);
                }}
                disabled={isOverridingScore}
                className="flex-1 py-2.5 min-h-[40px] bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink)] text-xs font-medium rounded-xl transition disabled:opacity-50"
              >
                Đóng
              </button>
              <button
                type="submit"
                disabled={isOverridingScore}
                className="flex-1 py-2.5 min-h-[40px] bg-[var(--color-accent)] hover:opacity-90 text-white font-bold text-xs rounded-xl shadow-sm transition disabled:opacity-50 cursor-pointer"
              >
                {isOverridingScore ? 'Đang lưu…' : 'Lưu Điểm Mới'}
              </button>
            </div>
          </form>
        </Modal>

        {/* ── XÁC NHẬN CÔNG BỐ HOẶC NIÊM PHONG KẾT QUẢ CA THI ── */}
        <ConfirmDialog
          isOpen={showPublishConfirm}
          onClose={() => setShowPublishConfirm(false)}
          onConfirm={executePublishGrades}
          loading={isPublishing}
          title={workspaceData?.session?.gradingStatus === 'PUBLISHED' ? 'Tạm ẩn kết quả ca thi?' : 'Công bố kết quả cho thí sinh?'}
          description={workspaceData?.session?.gradingStatus === 'PUBLISHED'
            ? 'Sinh viên sẽ tạm thời không xem được điểm số và đáp án chi tiết trong thời gian rà soát.'
            : 'Toàn bộ thí sinh trong ca thi sẽ ngay lập tức được tra cứu điểm chính thức và đối chiếu đáp án chi tiết.'}
          confirmLabel={workspaceData?.session?.gradingStatus === 'PUBLISHED' ? 'Khóa để rà soát' : 'Công bố kết quả'}
          cancelLabel="Hủy bỏ"
          variant={workspaceData?.session?.gradingStatus === 'PUBLISHED' ? 'warning' : 'primary'}
        />

      </div>
    </div>
  );
}
