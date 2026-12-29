import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  RotateCcw,
  Share2,
  Lock,
  Search,
  BarChart3,
  TrendingUp,
  Award,
  ShieldCheck,
  ChevronRight,
  Loader2,
  Layers,
  Download,
  ExternalLink
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { apiClient } from '../../api/apiClient';
import { Modal } from '../../components/Modal';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { SimilarityReportModal } from './components/SimilarityReportModal';

interface StudentRow {
  id: string;
  blindCode: string;
  candidateCode: string;
  studentName: string;
  studentCode: string;
  isIdentityRevealed?: boolean;
  status: string;
  trustScore: number;
  autoGradeScore: number;
  adjustedScore: number;
  officialScore: number | null;
  disciplinePenalty?: 'NONE' | 'REPRIMAND_25' | 'WARNING_50' | 'SUSPENSION_0';
  disciplineReason?: string;
  totalCorrect: string;
  wholeExamFile?: {
    fileUrl?: string;
    fileName?: string;
    blindFileName?: string;
    isFilenameMasked?: boolean;
    files?: Array<{ fileId?: string; fileUrl?: string; fileName?: string; blindFileName?: string }>;
  } | null;
  fileSubmissionCount?: number;
  submittedAt: string;
}

interface QuestionAlert {
  questionId: string;
  stt: number;
  content: string;
  officialAnswer: string;
  mostChosenAnswer: string;
  ratio: number;
  counts: Record<string, number>;
  warning: string;
}

interface WorkspaceData {
  session: {
    id: string;
    code: string;
    title: string;
    subjectName: string;
    roomCode: string;
    totalStudents: number;
    gradingStatus: 'NOT_GRADED' | 'AUTO_GRADED' | 'REVIEWING' | 'APPROVED' | 'PUBLISHED';
    isIdentityRevealed?: boolean;
    uploadScope?: 'PER_QUESTION' | 'WHOLE_EXAM';
    appealDeadline?: string;
    reviewNotes?: string;
  };
  statistics: {
    averageScore: number;
    maxScore: number;
    minScore: number;
    belowFive: number;
    passRate: number;
  };
  abnormalQuestionAlerts: QuestionAlert[];
  students: StudentRow[];
  questions: any[];
}

export default function GradingReview() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [isRecalculating, setIsRecalculating] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [showSimilarity, setShowSimilarity] = useState(false);

  // Danh mục toàn bộ ca thi để chuyển đổi linh hoạt
  const [sessionList, setSessionList] = useState<any[]>([]);
  const [isSessionModalOpen, setIsSessionModalOpen] = useState(false);
  const [sessionFilterTerm, setSessionFilterTerm] = useState('');
  const [sessionStatusFilter, setSessionStatusFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'PUBLISHED'>('ALL');

  // Modal điều chỉnh câu hỏi
  const [selectedAlert, setSelectedAlert] = useState<QuestionAlert | null>(null);
  const [adjustAction, setAdjustAction] = useState<'ADD_VALID_ANSWER' | 'CANCEL_QUESTION'>('ADD_VALID_ANSWER');
  const [adjustReason, setAdjustReason] = useState('');
  const [confirmAction, setConfirmAction] = useState<null | 'APPROVE' | 'PUBLISH'>(null);

  // Tải danh sách toàn bộ ca thi trong hệ thống
  const fetchSessionList = async () => {
    try {
      const res = await apiClient.get('/api/exam/sessions');
      if (res.data?.success) {
        setSessionList(res.data.data || []);
      }
    } catch (err: any) {
      console.warn('Lỗi tải danh sách ca thi:', err.message);
    }
  };

  useEffect(() => {
    fetchSessionList();
  }, []);

  // Tải dữ liệu workspace
  const fetchWorkspace = async () => {
    try {
      setLoading(true);
      const targetId = sessionId || 'latest';
      const res = await apiClient.get(`/api/grading/review/${targetId}`);
      if (res.data && res.data.success) {
        setData(res.data.data);
      }
    } catch (err: any) {
      console.error('Lỗi tải workspace:', err);
      toast.error('Không thể tải không gian chấm thi');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchWorkspace();
  }, [sessionId]);

  const handleChangeSession = (newSessionId: string) => {
    navigate(`/grading-review/${newSessionId}`);
  };

  const filteredSessions = sessionList.filter((s: any) => {
    const matchesTerm = (s.title || '').toLowerCase().includes(sessionFilterTerm.toLowerCase()) ||
                        (s.code || '').toLowerCase().includes(sessionFilterTerm.toLowerCase()) ||
                        (s.subject?.name || '').toLowerCase().includes(sessionFilterTerm.toLowerCase());
    if (!matchesTerm) return false;
    if (sessionStatusFilter === 'ALL') return true;
    if (sessionStatusFilter === 'PUBLISHED') return s.gradingStatus === 'PUBLISHED';
    if (sessionStatusFilter === 'APPROVED') return s.gradingStatus === 'APPROVED';
    if (sessionStatusFilter === 'PENDING') return s.gradingStatus !== 'PUBLISHED' && s.gradingStatus !== 'APPROVED';
    return true;
  });

  // 1. Chấm lại tự động toàn bộ ca thi sau khi sửa đáp án
  const handleRecalculate = async () => {
    if (!data) return;
    setIsRecalculating(true);
    try {
      const res = await apiClient.post(`/api/grading/recalculate/${data.session.id}`);
      if (res.data && res.data.success) {
        const elapsedMs = res.data.durationMs ?? res.data.processingTimeMs ?? 0;
        toast.success(`Chấm lại thành công ${res.data.updatedCount} bài thi trong ${elapsedMs}ms!`);
        await fetchWorkspace();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi khi chấm lại bài thi');
    } finally {
      setIsRecalculating(false);
    }
  };

  // 2. Can thiệp sửa câu hỏi bị lỗi
  const handleConfirmAdjust = async () => {
    if (!data || !selectedAlert) return;
    try {
      const rawAns = String(selectedAlert.mostChosenAnswer ?? '').trim().toUpperCase();
      let parsedOptionIdx = Number.isInteger(Number(rawAns)) && rawAns !== ''
        ? Number(rawAns)
        : rawAns.charCodeAt(0) - 65;
      if (!Number.isInteger(parsedOptionIdx) || parsedOptionIdx < 0 || parsedOptionIdx > 25) {
        parsedOptionIdx = 0;
      }

      const payload = {
        sessionId: data.session.id,
        questionId: selectedAlert.questionId,
        action: adjustAction,
        acceptedAnswers: [parsedOptionIdx],
        reason: adjustReason || 'Giảng viên công nhận thêm phương án sau khi rà soát phổ điểm'
      };

      const res = await apiClient.post('/api/grading/adjust-question', payload);
      if (res.data && res.data.success) {
        toast.success(res.data.message);
        setSelectedAlert(null);
        setAdjustReason('');
        // Tự động kích hoạt recalculate ngay
        handleRecalculate();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi khi điều chỉnh câu hỏi');
    }
  };

  // 3. Giảng viên phê duyệt bảng điểm
  const handleApprove = async () => {
    if (!data) return;
    setIsApproving(true);
    try {
      const res = await apiClient.post(`/api/grading/approve/${data.session.id}`, {
        reviewNotes: 'Đã rà soát phổ điểm toàn ca thi, số liệu đạt chuẩn.'
      });
      if (res.data && res.data.success) {
        toast.success('Đã phê duyệt và khóa bảng điểm ca thi thành công!');
        setConfirmAction(null);
        fetchWorkspace();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi phê duyệt');
    } finally {
      setIsApproving(false);
    }
  };

  // 4. Ban Khảo thí công bố kết quả cho sinh viên
  const handlePublish = async () => {
    if (!data) return;
    setIsPublishing(true);
    try {
      const res = await apiClient.post(`/api/grading/publish/${data.session.id}`, {
        appealDays: 7
      });
      if (res.data && res.data.success) {
        const publishedCount =
          res.data.studentCount ??
          res.data.totalStudentsPublished ??
          data.students?.length ??
          data.session?.totalStudents ??
          0;
        toast.success(`Đã công bố điểm và giải thích đáp án cho ${publishedCount} sinh viên!`);
        setConfirmAction(null);
        fetchWorkspace();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi công bố');
    } finally {
      setIsPublishing(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-[400px] flex flex-col items-center justify-center text-[var(--color-ink)]">
        <Loader2 className="w-10 h-10 text-[var(--color-electric)] animate-spin mb-3" />
        <p className="text-[var(--color-muted)] font-medium">Đang nạp không gian rà soát điểm thi ExamGuard...</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-[400px] eg-cyber-card flex flex-col items-center justify-center text-[var(--color-ink)] p-6">
        <AlertTriangle className="w-12 h-12 text-amber-600 dark:text-amber-400 mb-3" />
        <h2 className="text-xl font-bold">Không tìm thấy ca thi</h2>
        <button onClick={() => navigate(-1)} className="mt-4 px-4 py-2 eg-btn-gradient rounded-lg text-sm cursor-pointer">
          Quay lại
        </button>
      </div>
    );
  }

  const { session, statistics, abnormalQuestionAlerts, students } = data;
  const filteredStudents = students.filter(s =>
    s.blindCode.toLowerCase().includes(searchTerm.toLowerCase()) ||
    s.candidateCode.toLowerCase().includes(searchTerm.toLowerCase()) ||
    s.studentName.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="space-y-6 font-sans">
      <SimilarityReportModal
        isOpen={showSimilarity}
        onClose={() => setShowSimilarity(false)}
        sessionId={session.id}
      />
      <div className="space-y-5">
        {/* ── 1. HEADER MONOGRAPH ── */}
        <header className="flex flex-col 2xl:flex-row 2xl:items-end justify-between gap-4 pb-4 border-b border-[var(--color-rule)]">
          <div className="space-y-2 flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-muted)]">
              <button
                type="button"
                className="hover:text-[var(--color-ink)] cursor-pointer transition"
                onClick={() => navigate('/exam-sessions')}
              >
                Lịch Thi &amp; Ca Thi
              </button>
              <ChevronRight className="w-3.5 h-3.5 text-[var(--color-muted)]" aria-hidden="true" />
              <span className="font-semibold text-[var(--color-accent)]">Rà soát &amp; chốt điểm</span>
              <span className="eg-state-cell eg-state-cell--accent">
                {session.gradingStatus === 'PUBLISHED'
                  ? 'Đã công bố'
                  : session.gradingStatus === 'APPROVED'
                  ? 'Đã phê duyệt'
                  : 'Chờ rà soát'}
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-[var(--color-ink)]">
              Rà soát điểm thi: <span className="text-[var(--color-electric)]">{session.title}</span>
            </h1>
            <p className="text-xs text-[var(--color-ink-2)]">
              Phòng: <b className="text-[var(--color-ink)] font-mono">{session.roomCode}</b> • Môn: <b className="text-[var(--color-ink)]">{session.subjectName}</b> • Quy mô: <b className="text-[var(--color-ink)] font-mono tabular-nums">{session.totalStudents} thí sinh</b>
            </p>

            {/* BỘ CHỌN CA THI / MÔN THI ĐỂ RÀ SOÁT */}
            <div className="pt-1 flex items-center flex-wrap gap-2">
              <div className="flex items-center space-x-2 text-xs">
                <label htmlFor="grading-session-select" className="text-[var(--color-ink-2)] font-semibold flex items-center gap-1.5 shrink-0">
                  <Layers className="w-3.5 h-3.5 text-[var(--color-accent)]" aria-hidden="true" />
                  <span>Chọn ca thi:</span>
                </label>
                <select
                  id="grading-session-select"
                  value={session.id}
                  onChange={(e) => handleChangeSession(e.target.value)}
                  className="bg-[var(--color-paper-2)] border border-[var(--color-rule-strong)] hover:border-[var(--color-electric)] rounded-lg px-3 py-1.5 text-base sm:text-xs text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus)] font-medium max-w-sm sm:max-w-md truncate cursor-pointer"
                >
                  {sessionList.map((s) => (
                    <option key={s._id} value={s._id}>
                      [{s.code}] {s.title} ({s.gradingStatus === 'PUBLISHED' ? 'Đã công bố' : s.gradingStatus === 'APPROVED' ? 'Đã duyệt' : 'Chờ rà soát'})
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => setShowSimilarity(true)}
                className="px-3 py-1.5 rounded-lg eg-glass-pill text-xs flex items-center space-x-1.5 cursor-pointer shrink-0"
                title="So sánh độ giống bài nộp giữa các thí sinh trong ca thi"
              >
                <Layers className="w-3.5 h-3.5 text-[var(--color-electric)]" aria-hidden="true" />
                <span>Rà soát độ giống bài</span>
              </button>

              <button
                type="button"
                onClick={() => setIsSessionModalOpen(true)}
                className="px-3 py-1.5 rounded-lg eg-glass-pill text-xs flex items-center space-x-1.5 cursor-pointer shrink-0"
                title="Duyệt toàn bộ các ca thi trong hệ thống"
              >
                <BarChart3 className="w-3.5 h-3.5 text-[var(--color-electric)]" aria-hidden="true" />
                <span>Danh Sách {sessionList.length} Ca Thi</span>
              </button>
            </div>
          </div>

          {/* Action Toolbar — Single Primary Plate */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRecalculate}
              disabled={isRecalculating || session.gradingStatus === 'APPROVED' || session.gradingStatus === 'PUBLISHED'}
              className="flex items-center space-x-1.5 px-3.5 py-2 eg-glass-pill rounded-lg text-xs disabled:opacity-40 cursor-pointer"
              title="Tính toán lại toàn bộ bài thi theo đáp án mới cập nhật"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${isRecalculating ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{isRecalculating ? 'Đang tính...' : 'Chấm lại ca thi'}</span>
            </button>

            {session.gradingStatus !== 'APPROVED' && session.gradingStatus !== 'PUBLISHED' && (
              <button
                type="button"
                onClick={() => setConfirmAction('APPROVE')}
                disabled={isApproving}
                className="flex items-center space-x-1.5 px-4 py-2 eg-btn-gradient rounded-lg text-xs disabled:opacity-50 cursor-pointer"
              >
                {isApproving ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Lock className="w-3.5 h-3.5" aria-hidden="true" />}
                <span>Phê Duyệt Điểm</span>
              </button>
            )}

            {session.gradingStatus !== 'PUBLISHED' && (
              <button
                type="button"
                onClick={() => setConfirmAction('PUBLISH')}
                disabled={isPublishing}
                className={`flex items-center space-x-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition disabled:opacity-50 cursor-pointer ${
                  session.gradingStatus === 'APPROVED'
                    ? 'eg-btn-gradient'
                    : 'bg-emerald-700/10 hover:bg-emerald-700/20 text-emerald-800 dark:text-emerald-300 border border-emerald-700/35'
                }`}
              >
                {isPublishing ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Share2 className="w-3.5 h-3.5" aria-hidden="true" />}
                <span>Công Bố Kết Quả &amp; Đáp Án</span>
              </button>
            )}
          </div>
        </header>

        {/* ── 2. TOP-RULED MONOGRAPH METRICS BAR ── */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="eg-cyber-card eg-folio-accent p-5">
            <div className="flex items-center justify-between text-[var(--color-muted)] text-xs mb-2">
              <span className="font-semibold text-[11px] uppercase tracking-wider">Điểm trung bình</span>
              <TrendingUp className="w-4 h-4 text-[var(--color-electric)]" aria-hidden="true" />
            </div>
            <div className="text-3xl font-bold font-mono tabular-nums text-[var(--color-electric)]">{statistics.averageScore} <span className="text-xs text-[var(--color-muted)] font-normal">/ 10</span></div>
            <p className="text-[11px] text-[var(--color-muted)] mt-1 font-mono tabular-nums">Tự động chấm trên {students.length} bài nộp</p>
          </div>

          <div className="eg-cyber-card eg-folio-emerald p-5">
            <div className="flex items-center justify-between text-[var(--color-muted)] text-xs mb-2">
              <span className="font-semibold text-[11px] uppercase tracking-wider">Điểm cao nhất</span>
              <Award className="w-4 h-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
            </div>
            <div className="text-3xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">{statistics.maxScore} <span className="text-xs text-[var(--color-muted)] font-normal">/ 10</span></div>
            <p className="text-[11px] text-[var(--color-muted)] mt-1 font-mono tabular-nums">Điểm thấp nhất: {statistics.minScore}</p>
          </div>

          <div className="eg-cyber-card eg-folio-accent p-5">
            <div className="flex items-center justify-between text-[var(--color-muted)] text-xs mb-2">
              <span className="font-semibold text-[11px] uppercase tracking-wider">Tỷ lệ đạt (≥ 5.0)</span>
              <BarChart3 className="w-4 h-4 text-[var(--color-electric)]" aria-hidden="true" />
            </div>
            <div className="text-3xl font-bold font-mono tabular-nums text-[var(--color-ink)]">{statistics.passRate}%</div>
            <p className="text-[11px] text-[var(--color-muted)] mt-1 font-mono tabular-nums">{statistics.belowFive} bài dưới 5.0</p>
          </div>

          <div className="eg-cyber-card eg-folio-emerald p-5">
            <div className="flex items-center justify-between text-[var(--color-muted)] text-xs mb-2">
              <span className="font-semibold text-[11px] uppercase tracking-wider">Độ tin cậy</span>
              <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
            </div>
            <div className="text-3xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              {students.length > 0
                ? `${Math.round(students.reduce((sum, s) => sum + (Number(s.trustScore) || 0), 0) / students.length)}%`
                : '—'}
            </div>
            <p className="text-[11px] text-[var(--color-muted)] mt-1 font-mono">Điểm uy tín TB ca thi</p>
          </div>
        </div>

        {/* ── 3. CẢNH BÁO BẤT THƯỜNG CỦA HỆ THỐNG ── */}
        {abnormalQuestionAlerts && abnormalQuestionAlerts.length > 0 && (
          <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-5 shadow-sm">
            <div className="flex items-start justify-between">
              <div className="flex items-start space-x-3">
                <div className="w-9 h-9 rounded-2xl bg-amber-500/20 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-amber-800 dark:text-amber-300 uppercase tracking-wide">
                    Phát hiện bất thường của đề thi ({abnormalQuestionAlerts.length} câu cần rà soát)
                  </h2>
                  <p className="text-xs text-[var(--color-ink-2)] mt-1 max-w-2xl leading-relaxed">
                    Động cơ AI phân tích độ khó phát hiện tỷ lệ thí sinh chọn đáp án lệch bất thường so với đáp án gốc trong file đề.
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-4 space-y-3">
              {abnormalQuestionAlerts.map(alert => (
                <div key={alert.questionId} className="bg-[var(--color-paper)] border border-amber-500/30 rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center space-x-2">
                      <span className="px-2 py-0.5 bg-amber-500/20 text-amber-800 dark:text-amber-300 font-bold text-xs rounded-lg border border-amber-500/30">
                        Câu {alert.stt}
                      </span>
                      <span className="text-xs text-[var(--color-ink)] font-medium line-clamp-1">{alert.content}</span>
                    </div>
                    <p className="text-xs text-amber-800 dark:text-amber-300 font-medium">{alert.warning}</p>
                    <div className="text-[11px] text-[var(--color-ink-2)] flex items-center space-x-3 pt-1">
                      <span>Đáp án gốc: <b className="text-[var(--color-accent)]">{alert.officialAnswer}</b></span>
                      <span>Đa số chọn: <b className="text-amber-800 dark:text-amber-400">{alert.mostChosenAnswer} ({alert.ratio}%)</b></span>
                    </div>
                  </div>

                  {session.gradingStatus !== 'APPROVED' && session.gradingStatus !== 'PUBLISHED' && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAlert(alert);
                        setAdjustAction('ADD_VALID_ANSWER');
                        setAdjustReason('');
                      }}
                      className="px-4 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs rounded-xl shadow-sm transition shrink-0 cursor-pointer"
                    >
                      Xử lý câu này
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── 4. BẢNG ĐIỂM RỌC PHÁCH ẨN DANH ── */}
        <div className="eg-cyber-card overflow-hidden">
          <div className="p-5 border-b border-[var(--color-rule)] flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-[var(--color-ink)] flex items-center space-x-2">
                <span>Bảng Điểm Rọc Phách Ẩn Danh</span>
                <span className="text-xs text-[var(--color-muted)] font-mono tabular-nums">({filteredStudents.length} bài thi)</span>
              </h2>
              <p className="text-xs text-[var(--color-muted)] mt-0.5">Giảng viên chấm rà soát dựa trên Mã phách độc lập nhằm đảm bảo công bằng tuyệt đối</p>
            </div>

            <div className="flex items-center space-x-3">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--color-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                <input
                  type="text"
                  aria-label="Tìm theo mã phách, số báo danh hoặc họ tên thí sinh"
                  placeholder="Tìm mã phách, SBD..."
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                  className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-lg pl-8 pr-4 py-1.5 text-base sm:text-xs text-[var(--color-ink)] placeholder-[var(--color-muted)] focus:outline-none focus:border-[var(--color-focus)]"
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[1220px] text-left text-xs">
              <thead className="bg-[var(--color-paper)] text-[var(--color-muted)] font-semibold uppercase text-[11px] tracking-wider border-b border-[var(--color-rule)]">
                <tr>
                  <th className="py-3 px-4">STT</th>
                  <th className="py-3 px-4">Mã Phách</th>
                  <th className="py-3 px-4">Số Báo Danh</th>
                  <th className="py-3 px-4">Họ Tên Thí Sinh</th>
                  <th className="py-3 px-4">Số Câu Đúng</th>
                  <th className="py-3 px-4 text-right">Điểm Máy Chấm</th>
                  <th className="py-3 px-4 text-right">Điểm Rà Soát</th>
                  <th className="py-3 px-4 text-right">Điểm Chốt</th>
                  <th className="py-3 px-4 text-center">Điểm Uy Tín</th>
                  <th className="py-3 px-4 text-center">Kỷ Luật Quy Chế</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">Trạng Thái</th>
                  <th className="py-3 px-4 text-center sticky right-0 z-20 bg-[var(--color-paper)] border-l border-[var(--color-rule)] shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.12)] whitespace-nowrap">Bài Nộp &amp; Tệp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-rule)] text-[var(--color-ink-2)] font-medium">
                {filteredStudents.length === 0 ? (
                  <tr>
                    <td colSpan={12} className="py-12 px-4 text-center text-[var(--color-muted)]">
                      Chưa có bài thi hoặc không tìm thấy mã phách phù hợp trong ca thi này.
                    </td>
                  </tr>
                ) : (
                  filteredStudents.map((st, idx) => {
                  const isLockedGrade = session.gradingStatus === 'APPROVED' || session.gradingStatus === 'PUBLISHED';
                  return (
                  <tr key={st.id} className="hover:bg-[var(--color-paper)]/80 transition-colors">
                    <td className="py-3 px-4 text-[var(--color-muted)] font-mono tabular-nums">{idx + 1}</td>
                    <td className="py-3 px-4 font-mono font-bold text-[var(--color-electric)]">{st.blindCode}</td>
                    <td className="py-3 px-4 font-mono text-[var(--color-ink-2)]">{st.candidateCode}</td>
                    <td className="py-3 px-4 text-[var(--color-ink)] font-medium">
                      {st.studentName}
                      {!session.isIdentityRevealed && (
                        <span className="ml-1.5 inline-block whitespace-nowrap text-[11px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 font-bold">
                          ẨN DANH
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-[var(--color-ink-2)] font-mono">{st.totalCorrect}</td>
                    <td className="py-3 px-4 font-mono font-bold text-[var(--color-ink)] text-right">{st.autoGradeScore ?? '—'}</td>
                    <td className="py-3 px-4 font-mono font-bold text-[var(--color-accent)] text-right">{st.adjustedScore ?? '—'}</td>
                    <td className="py-3 px-4 font-mono font-extrabold text-emerald-700 dark:text-emerald-400 text-right">
                      {st.officialScore !== null ? st.officialScore : (st.adjustedScore ?? '—')}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                        st.trustScore >= 80 ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30' : 'bg-amber-500/15 text-amber-800 dark:text-amber-400 border border-amber-500/30'
                      }`}>
                        {st.trustScore}/100
                      </span>
                    </td>
                    <td className="py-3 px-4 text-center">
                      <select
                        aria-label={`Kỷ luật quy chế cho thí sinh ${st.blindCode}`}
                        value={st.disciplinePenalty || 'NONE'}
                        disabled={isLockedGrade}
                        onChange={async (e) => {
                          const pen = e.target.value;
                          try {
                            const r = await apiClient.post('/api/grading/apply-discipline', {
                              examStudentId: st.id,
                              disciplinePenalty: pen,
                              reason: `Áp dụng kỷ luật ${pen} khi rà soát`
                            });
                            if (r.data?.success) {
                              toast.success(r.data.message || 'Đã áp dụng kỷ luật quy chế');
                              setData(prev => {
                                if (!prev) return prev;
                                return {
                                  ...prev,
                                  students: prev.students.map(row =>
                                    row.id === st.id
                                      ? {
                                          ...row,
                                          disciplinePenalty: pen as any,
                                          adjustedScore: r.data.data.adjustedScore,
                                          status: r.data.data.status || row.status
                                        }
                                      : row
                                  )
                                };
                              });
                            }
                          } catch (err: any) {
                            toast.error(err.response?.data?.message || 'Lỗi áp dụng kỷ luật');
                          }
                        }}
                        className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-lg px-2 py-1 text-[11px] text-[var(--color-ink)] disabled:opacity-40 cursor-pointer"
                      >
                        <option value="NONE">Không (100%)</option>
                        <option value="REPRIMAND_25">Khiển trách (-25%)</option>
                        <option value="WARNING_50">Cảnh cáo (-50%)</option>
                        <option value="SUSPENSION_0">Đình chỉ (0đ)</option>
                      </select>
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span className="px-2 py-0.5 bg-[var(--color-paper-2)] text-[var(--color-ink-2)] rounded-full text-[11px] font-medium border border-[var(--color-rule)] whitespace-nowrap">
                        {st.status === 'SUBMITTED' ? 'Đã nộp bài' : st.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-center sticky right-0 z-20 bg-[var(--color-paper-2)] border-l border-[var(--color-rule)] shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.12)]">
                      <div className="flex items-center justify-center gap-1.5 whitespace-nowrap">
                        {st.wholeExamFile?.fileUrl && (() => {
                          const fCount = Array.isArray(st.wholeExamFile?.files) && st.wholeExamFile!.files!.length > 0
                            ? st.wholeExamFile!.files!.length
                            : 1;
                          return fCount > 1 ? (
                            <button
                              type="button"
                              onClick={() => navigate(`/exam-result/${st.id}?view=student&asLecturer=true&sessionId=${session.id}`)}
                              className="px-2 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              title={`Xem & tải ${fCount} tệp bài làm`}
                            >
                              <Download className="w-3 h-3" />
                              <span>{fCount} tệp</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              title={`Tải tệp chung: ${st.wholeExamFile.fileName || st.wholeExamFile.blindFileName || 'bai-lam-chung'}`}
                              onClick={async () => {
                                try {
                                  const res = await apiClient.get(st.wholeExamFile!.fileUrl!, { responseType: 'blob' });
                                  const disp = String(res.headers?.['content-disposition'] || '');
                                  const utfMatch = disp.match(/filename\*=UTF-8''([^;]+)/i);
                                  const asciiMatch = disp.match(/filename="([^"]+)"/i);
                                  const dlName = utfMatch
                                    ? decodeURIComponent(utfMatch[1])
                                    : asciiMatch
                                    ? asciiMatch[1]
                                    : (st.wholeExamFile?.fileName || 'bai-lam-chung');
                                  const url = window.URL.createObjectURL(new Blob([res.data]));
                                  const a = document.createElement('a');
                                  a.href = url;
                                  a.download = dlName;
                                  a.click();
                                  window.URL.revokeObjectURL(url);
                                } catch {
                                  toast.error('Không thể tải tệp bài làm chung!');
                                }
                              }}
                              className="px-2 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Download className="w-3 h-3" />
                              <span>Tải tệp</span>
                            </button>
                          );
                        })()}
                        <button
                          type="button"
                          onClick={() => navigate(`/exam-result/${st.id}?view=student&asLecturer=true&sessionId=${session.id}`)}
                          className="px-2 py-1 rounded-lg bg-[var(--color-paper-2)] hover:bg-[var(--color-paper-3)] border border-[var(--color-rule)] text-[var(--color-ink)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          title="Mở chi tiết bài làm để xem & chấm từng câu"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Xem bài</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* ── MODAL CAN THIỆP SỬA ĐÁP ÁN NHANH ── */}
      <Modal
        isOpen={!!selectedAlert}
        onClose={() => setSelectedAlert(null)}
        title={
          selectedAlert ? (
            <span className="flex items-center space-x-2">
              <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span>Xử lý Câu hỏi số {selectedAlert.stt}</span>
            </span>
          ) : (
            ''
          )
        }
        maxWidth="max-w-lg"
      >
        {selectedAlert && (
          <div className="space-y-4">
            <div className="bg-[var(--color-paper-2)] rounded-xl p-3 text-xs text-[var(--color-ink)] border border-[var(--color-rule)]">
              <p className="font-medium">{selectedAlert.content}</p>
              <div className="flex flex-wrap items-center gap-4 mt-2 text-[11px] text-[var(--color-ink-2)]">
                <span>Đáp án hiện tại: <b className="text-cyan-700 dark:text-cyan-400">{selectedAlert.officialAnswer}</b></span>
                <span>Phương án đề xuất bổ sung: <b className="text-amber-700 dark:text-amber-400">{selectedAlert.mostChosenAnswer} ({selectedAlert.ratio}%)</b></span>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <span className="text-[var(--color-ink-2)] block mb-1.5 font-medium">Phương thức can thiệp:</span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={adjustAction === 'ADD_VALID_ANSWER'}
                    onClick={() => setAdjustAction('ADD_VALID_ANSWER')}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                      adjustAction === 'ADD_VALID_ANSWER'
                        ? 'bg-[var(--color-electric)]/15 border-[var(--color-azure)]/50 text-[var(--color-accent)] font-bold shadow-xs'
                        : 'bg-[var(--color-paper-2)] border-[var(--color-rule)] text-[var(--color-ink-2)]'
                    }`}
                  >
                    <div>Công nhận thêm đáp án</div>
                    <div className="text-[11px] text-[var(--color-ink-2)] font-normal mt-0.5">Cả 2 phương án đều đạt điểm</div>
                  </button>

                  <button
                    type="button"
                    aria-pressed={adjustAction === 'CANCEL_QUESTION'}
                    onClick={() => setAdjustAction('CANCEL_QUESTION')}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                      adjustAction === 'CANCEL_QUESTION'
                        ? 'bg-amber-500/15 border-amber-500 text-amber-800 dark:text-amber-300 font-bold'
                        : 'bg-[var(--color-paper-2)] border-[var(--color-rule)] text-[var(--color-ink-2)]'
                    }`}
                  >
                    <div>Hủy câu / Tặng điểm</div>
                    <div className="text-[11px] text-[var(--color-ink-2)] font-normal mt-0.5">Tất cả SV đều được cộng điểm</div>
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="adjust-reason-textarea" className="text-[var(--color-ink-2)] block mb-1 font-medium">
                  Lý do điều chỉnh (Lưu nhật ký khảo thí):
                </label>
                <textarea
                  id="adjust-reason-textarea"
                  rows={3}
                  value={adjustReason}
                  onChange={e => setAdjustReason(e.target.value)}
                  placeholder="VD: Đề bài in thiếu điều kiện, cả đáp án A và B đều đạt chuẩn học phần..."
                  className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl p-3 text-base sm:text-xs text-[var(--color-ink)] placeholder-[var(--color-ink-2)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                ></textarea>
              </div>
            </div>

            <div className="flex items-center space-x-3 pt-2">
              <button
                type="button"
                onClick={() => setSelectedAlert(null)}
                className="flex-1 py-2.5 bg-[var(--color-paper-2)] border border-[var(--color-rule)] hover:opacity-90 text-[var(--color-ink)] text-xs font-medium rounded-xl transition cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={handleConfirmAdjust}
                className="flex-1 py-2.5 bg-cyan-700 hover:bg-cyan-600 text-white font-bold text-xs rounded-xl shadow-md transition cursor-pointer"
              >
                Lưu & Chấm lại ngay
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* ── MODAL DANH SÁCH TOÀN BỘ CA THI CẦN RÀ SOÁT & CHỐT ĐIỂM ── */}
      <Modal
        isOpen={isSessionModalOpen}
        onClose={() => setIsSessionModalOpen(false)}
        title={
          <span className="flex items-center space-x-2">
            <Layers className="w-5 h-5 text-[var(--color-accent)]" aria-hidden="true" />
            <span>Danh Mục Ca Thi Khảo Thí ({sessionList.length} Ca)</span>
          </span>
        }
        maxWidth="max-w-3xl"
      >
        <div className="space-y-4">
          <p className="text-xs text-[var(--color-ink-2)]">
            Chọn bất kỳ ca thi nào để tiến hành rà soát đáp án, đối soát rọc phách hoặc công bố điểm.
          </p>

          {/* Filter Toolbar */}
          <div className="py-3 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 border-y border-[var(--color-rule)]">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[var(--color-ink-2)] absolute left-3 top-2.5 pointer-events-none" aria-hidden="true" />
              <input
                type="text"
                aria-label="Tìm theo mã ca thi, tên môn học hoặc tiêu đề"
                value={sessionFilterTerm}
                onChange={e => setSessionFilterTerm(e.target.value)}
                placeholder="Tìm theo mã ca thi, tên môn học, tiêu đề..."
                className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl pl-9 pr-3 py-2 text-base sm:text-xs text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {(['ALL', 'PENDING', 'APPROVED', 'PUBLISHED'] as const).map(tab => (
                <button
                  key={tab}
                  type="button"
                  aria-pressed={sessionStatusFilter === tab}
                  onClick={() => setSessionStatusFilter(tab)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                    sessionStatusFilter === tab
                      ? 'bg-[var(--color-azure)] text-white shadow-xs'
                      : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                  }`}
                >
                  {tab === 'ALL' ? `Tất cả (${sessionList.length})` :
                   tab === 'PENDING' ? 'Chờ rà soát' :
                   tab === 'APPROVED' ? 'Đã duyệt' : 'Đã công bố'}
                </button>
              ))}
            </div>
          </div>

          {/* Session Cards List */}
          <div className="max-h-[52vh] overflow-y-auto space-y-3 pr-1">
            {filteredSessions.map((s: any) => {
              const isCurrent = s._id === session.id;
              return (
                <button
                  key={s._id}
                  type="button"
                  onClick={() => {
                    handleChangeSession(s._id);
                    setIsSessionModalOpen(false);
                  }}
                  className={`w-full text-left p-4 rounded-2xl border transition-all cursor-pointer flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] ${
                    isCurrent
                      ? 'bg-[var(--color-azure)]/10 border-[var(--color-azure)]/50 ring-1 ring-[var(--color-azure)]/40'
                      : 'bg-[var(--color-paper-2)] border-[var(--color-rule)] hover:border-[var(--color-azure)]/50'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[var(--color-accent)]">{s.code}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                        s.gradingStatus === 'PUBLISHED'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30'
                          : s.gradingStatus === 'APPROVED'
                          ? 'bg-blue-500/15 text-blue-700 dark:text-sky-200 border border-blue-500/40'
                          : 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30'
                      }`}>
                        {s.gradingStatus === 'PUBLISHED' ? 'Đã công bố' : s.gradingStatus === 'APPROVED' ? 'Đã phê duyệt' : 'Chờ rà soát'}
                      </span>
                      {isCurrent && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-black uppercase bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30">
                          Đang mở
                        </span>
                      )}
                    </div>
                    <h3 className="font-bold text-sm text-[var(--color-ink)]">{s.title}</h3>
                    <p className="text-xs text-[var(--color-ink-2)] flex flex-wrap items-center gap-x-2">
                      <span>Phòng: <b className="text-[var(--color-ink)]">{s.room?.name || 'Chưa gán phòng'}</b></span>
                      <span>•</span>
                      <span>Bắt đầu: <b className="text-[var(--color-ink)]">{new Date(s.startTime).toLocaleDateString('vi-VN')}</b></span>
                      <span>•</span>
                      <span>Thời lượng: <b className="text-[var(--color-ink)]">{s.durationMinutes || 60} phút</b></span>
                    </p>
                  </div>

                  <span
                    className={`px-4 py-2 rounded-xl text-xs font-bold transition shrink-0 ${
                      isCurrent
                        ? 'bg-[var(--color-azure)] text-white shadow-sm'
                        : 'bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-accent)]'
                    }`}
                  >
                    {isCurrent ? 'Đang rà soát ca này' : 'Vào rà soát ca này →'}
                  </span>
                </button>
              );
            })}

            {filteredSessions.length === 0 && (
              <div className="py-12 text-center text-[var(--color-ink-2)] text-xs">
                Không tìm thấy ca thi nào khớp với điều kiện lọc.
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-[var(--color-rule)] flex justify-end">
            <button
              type="button"
              onClick={() => setIsSessionModalOpen(false)}
              className="px-4 py-2 bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink)] rounded-xl text-xs font-semibold transition cursor-pointer"
            >
              Đóng
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={confirmAction === 'APPROVE'}
        onClose={() => setConfirmAction(null)}
        onConfirm={handleApprove}
        loading={isApproving}
        variant="primary"
        title="Phê duyệt bảng điểm ca thi?"
        description="Sau khi phê duyệt, bảng điểm sẽ được khóa để chuẩn bị công bố chính thức cho thí sinh."
        confirmLabel="Phê duyệt bảng điểm"
      />

      <ConfirmDialog
        isOpen={confirmAction === 'PUBLISH'}
        onClose={() => setConfirmAction(null)}
        onConfirm={handlePublish}
        loading={isPublishing}
        variant="warning"
        title="Công bố kết quả & đáp án?"
        description="Sinh viên sẽ ngay lập tức tra cứu được điểm số chính thức và xem toàn bộ đáp án cùng giải thích chi tiết."
        confirmLabel="Công bố kết quả"
      />
    </div>
  );
}
