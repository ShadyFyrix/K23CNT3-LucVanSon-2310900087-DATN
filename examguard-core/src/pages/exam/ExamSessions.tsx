import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calendar,
  Clock,
  Plus,
  Play,
  Eye,
  ShieldCheck,
  CheckCircle,
  Users,
  Search,
  Loader2,
  Lock,
  LayoutGrid,
  CalendarRange,
  Trophy,
  Zap,
  Heart,
  Flame,
  Sliders,
  Laptop,
  Monitor,
  Globe,
  Edit3,
  Copy,
  Ban,
  Trash2,
  PenTool
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { apiClient } from '../../api/apiClient';
import { CandidateManagerModal } from './CandidateManagerModal';
import { ResourceTimelineView, type ExamSessionItem } from './ResourceTimelineView';
import { CreateSessionModal } from './CreateSessionModal';
import { ReportSigningModal } from '../../components/exam/ReportSigningModal';
import { useAuth } from '../../context/AuthContext';
import { AceternityPageBanner } from '@/components/ui/aceternity-examguard';
import { Tabs as AceternityTabs } from '@/components/ui/tabs';
import { Modal } from '../../components/Modal';
import { ConfirmDialog } from '../../components/ConfirmDialog';

function toLocalDateKey(input: Date | string): string {
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export default function ExamSessions() {
  const navigate = useNavigate();
  const { user, hasRole, can } = useAuth();
  const [sessions, setSessions] = useState<ExamSessionItem[]>([]);
  const [rooms, setRooms] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'TIMELINE' | 'CARDS'>('TIMELINE');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [selectedSessionForCandidates, setSelectedSessionForCandidates] = useState<ExamSessionItem | null>(null);
  const [signingSession, setSigningSession] = useState<ExamSessionItem | null>(null);

  // Confirm Dialog states
  const [closingSessionId, setClosingSessionId] = useState<string | null>(null);
  const [confirmEndSession, setConfirmEndSession] = useState<ExamSessionItem | null>(null);
  const [confirmCancelSession, setConfirmCancelSession] = useState<ExamSessionItem | null>(null);
  const [cancellingSessionId, setCancellingSessionId] = useState<string | null>(null);
  const [confirmDeleteSession, setConfirmDeleteSession] = useState<ExamSessionItem | null>(null);
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);

  // State Modal Thêm / Sửa / Nhân bản Ca Thi
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [createPresetRoomId, setCreatePresetRoomId] = useState<string | undefined>(undefined);
  const [createPresetStartTime, setCreatePresetStartTime] = useState<string | undefined>(undefined);
  const [editingSession, setEditingSession] = useState<ExamSessionItem | null>(null);
  const [duplicateSession, setDuplicateSession] = useState<ExamSessionItem | null>(null);

  // Phân quyền: Giảng viên & Admin quản lý ca thi; Sinh viên chỉ xem
  const isAdmin =
    (user as any)?.role?.name === 'admin' ||
    (user as any)?.role === 'admin' ||
    (user as any)?.department === 'admin' ||
    hasRole('admin') ||
    hasRole('superadmin');
  const isTeacher =
    (user as any)?.role?.name === 'teacher' ||
    (user as any)?.role === 'teacher' ||
    (user as any)?.department === 'teacher' ||
    hasRole('teacher') ||
    hasRole('academic');
  const canCreateSession = isAdmin || can('exams.manage');
  const isStudentUser = (user as any)?.role?.name === 'student' || (user as any)?.role === 'student';

  // State Modal Tạo Phòng Quiz Nhanh
  const [isCreateQuizModalOpen, setIsCreateQuizModalOpen] = useState(false);
  const [quizTitle, setQuizTitle] = useState('');
  const [selectedPaperId, setSelectedPaperId] = useState('');
  const [availablePapers, setAvailablePapers] = useState<any[]>([]);
  const [quizSeconds, setQuizSeconds] = useState(30);
  const [scoringType, setScoringType] = useState<'SPEED_BONUS' | 'CLASSIC'>('SPEED_BONUS');
  const [enableHearts, setEnableHearts] = useState<boolean>(true);
  const [timerType, setTimerType] = useState<'PER_QUESTION_TIMER' | 'MANUAL_HOST'>('PER_QUESTION_TIMER');
  const [showLeaderboardLive, setShowLeaderboardLive] = useState<boolean>(true);
  const [isCreatingQuiz, setIsCreatingQuiz] = useState(false);

  const openCreateQuizModal = async () => {
    try {
      const res = await apiClient.get('/api/exam/papers');
      if (res.data && res.data.success) {
        const paperList = res.data.data || [];
        setAvailablePapers(paperList);
        if (paperList.length > 0) setSelectedPaperId(paperList[0]._id);
      }
    } catch (err) {
      console.warn('Lỗi lấy đề thi:', err);
    }
    setIsCreateQuizModalOpen(true);
  };

  const handleCreateQuickQuiz = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPaperId) {
      toast.error('Vui lòng chọn một đề thi từ ngân hàng!');
      return;
    }
    setIsCreatingQuiz(true);
    try {
      const res = await apiClient.post('/api/quiz-arena/create-room', {
        title: quizTitle || undefined,
        examPaperId: selectedPaperId,
        gameRules: {
          scoringType,
          timerType,
          secondsPerQuestion: quizSeconds,
          enableHearts,
          maxHearts: 3,
          showLeaderboard: showLeaderboardLive,
        },
      });
      if (res.data && res.data.success) {
        toast.success('Đã tạo phòng Quiz thành công!');
        setIsCreateQuizModalOpen(false);
        navigate(`/quiz-arena/host/${res.data.data._id}`);
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi tạo phòng Quiz');
    } finally {
      setIsCreatingQuiz(false);
    }
  };

  const fetchSessions = async () => {
    try {
      setLoading(true);
      const [resSessions, resRooms] = await Promise.all([
        apiClient.get('/api/exam/sessions'),
        apiClient.get('/api/exam/rooms').catch(() => ({ data: { success: false, data: [] } })),
      ]);
      if (resSessions.data && resSessions.data.success) {
        setSessions(resSessions.data.data);
      }
      if (resRooms.data && resRooms.data.success) {
        setRooms(resRooms.data.data);
      }
    } catch (e: any) {
      console.error('Lỗi fetch ca thi:', e);
      toast.error('Không thể tải danh sách ca thi');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSessions();
  }, []);

  const openNewSessionModal = (roomId?: string, defaultStartTime?: string) => {
    setEditingSession(null);
    setDuplicateSession(null);
    setCreatePresetRoomId(roomId);
    setCreatePresetStartTime(defaultStartTime);
    setIsCreateModalOpen(true);
  };

  const openEditSessionModal = (session: ExamSessionItem) => {
    setDuplicateSession(null);
    setEditingSession(session);
    setCreatePresetRoomId(undefined);
    setCreatePresetStartTime(undefined);
    setIsCreateModalOpen(true);
  };

  const openDuplicateSessionModal = (session: ExamSessionItem) => {
    setEditingSession(null);
    setDuplicateSession(session);
    setCreatePresetRoomId(undefined);
    setCreatePresetStartTime(undefined);
    setIsCreateModalOpen(true);
  };

  const formatTimeRange = (startStr?: string, endStr?: string) => {
    if (!startStr) return 'Chưa xếp lịch';
    const start = new Date(startStr);
    const end = endStr ? new Date(endStr) : new Date(start.getTime() + 60 * 60000);
    const dateFormatted = start.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const sTime = start.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    const eTime = end.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    return `${sTime} - ${eTime} • ${dateFormatted}`;
  };

  const getSessionStatus = (s: ExamSessionItem) => {
    const now = Date.now();
    const start = s.startTime ? new Date(s.startTime).getTime() : now;
    const end = s.endTime ? new Date(s.endTime).getTime() : start + (s.durationMinutes || 60) * 60000;

    if (s.status === 'CANCELLED') {
      return {
        key: 'CANCELLED',
        label: 'Đã hủy',
        isEnded: true,
        isCancelled: true,
        isOngoing: false,
        isUpcoming: false,
        badgeClass: 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-500/30',
      };
    }
    if (s.gradingStatus === 'PUBLISHED') {
      return {
        key: 'PUBLISHED',
        label: 'Đã công bố điểm',
        isEnded: true,
        isCancelled: false,
        isOngoing: false,
        isUpcoming: false,
        badgeClass: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30',
      };
    }
    if (s.status === 'COMPLETED' || now > end) {
      return {
        key: 'COMPLETED',
        label: 'Đã kết thúc',
        isEnded: true,
        isCancelled: false,
        isOngoing: false,
        isUpcoming: false,
        badgeClass: 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] border border-[var(--color-rule)]',
      };
    }
    if (now >= start && now <= end) {
      const remainingMinutes = Math.max(0, Math.round((end - now) / 60000));
      return {
        key: 'IN_PROGRESS',
        label: `Đang thi (Còn ${remainingMinutes}p)`,
        isEnded: false,
        isCancelled: false,
        isOngoing: true,
        isUpcoming: false,
        badgeClass: 'bg-[var(--color-electric)]/10 text-blue-700 dark:text-[var(--color-azure)] border border-[var(--color-azure)]/30',
      };
    }
    const waitMinutes = Math.max(0, Math.round((start - now) / 60000));
    return {
      key: 'SCHEDULED',
      label: waitMinutes < 60 ? `Sắp thi (Sau ${waitMinutes}p)` : 'Lên lịch',
      isEnded: false,
      isCancelled: false,
      isOngoing: false,
      isUpcoming: true,
      badgeClass: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-400 border border-indigo-500/30',
    };
  };

  const handleEndSession = async (session: ExamSessionItem) => {
    try {
      setClosingSessionId(session._id);
      const res = await apiClient.post(`/api/exam/sessions/${session._id}/end-session`);
      if (res.data && res.data.success) {
        toast.success(res.data.message || 'Đã kết thúc ca thi thành công!');
        setConfirmEndSession(null);
        await fetchSessions();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi khi kết thúc ca thi');
    } finally {
      setClosingSessionId(null);
    }
  };

  const handleCancelSession = async (session: ExamSessionItem) => {
    try {
      setCancellingSessionId(session._id);
      const res = await apiClient.post(`/api/exam/sessions/${session._id}/cancel`);
      if (res.data && res.data.success) {
        toast.success(res.data.message || 'Đã hủy ca thi!');
        setConfirmCancelSession(null);
        await fetchSessions();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Không thể hủy ca thi');
    } finally {
      setCancellingSessionId(null);
    }
  };

  const handleDeleteSession = async (session: ExamSessionItem) => {
    try {
      setDeletingSessionId(session._id);
      const res = await apiClient.delete(`/api/exam/sessions/${session._id}`);
      if (res.data && res.data.success) {
        toast.success(res.data.message || 'Đã xóa ca thi!');
        setConfirmDeleteSession(null);
        await fetchSessions();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Không thể xóa ca thi');
    } finally {
      setDeletingSessionId(null);
    }
  };

  const filtered = sessions.filter((s) => {
    const q = searchTerm.toLowerCase();
    const matchSearch =
      s.title.toLowerCase().includes(q) ||
      s.code.toLowerCase().includes(q) ||
      (s.subject?.name || '').toLowerCase().includes(q);
    const lifeStatus = getSessionStatus(s);
    const matchStatus =
      statusFilter === 'ALL' ||
      s.status === statusFilter ||
      s.gradingStatus === statusFilter ||
      lifeStatus.key === statusFilter;
    const matchType = typeFilter === 'ALL' || s.examType === typeFilter;
    return matchSearch && matchStatus && matchType;
  });

  const stats = useMemo(() => {
    const todayKey = toLocalDateKey(new Date());
    let todayCount = 0;
    let inProgressCount = 0;
    let scheduledCount = 0;
    let completedCount = 0;
    let offlineRoomCount = 0;
    let onlineCount = 0;
    let aiEnabledCount = 0;

    for (const s of sessions) {
      if (s.startTime && toLocalDateKey(s.startTime) === todayKey && s.status !== 'CANCELLED') {
        todayCount++;
      }
      const st = getSessionStatus(s);
      if (st.isOngoing) inProgressCount++;
      else if (st.isUpcoming) scheduledCount++;
      else if (st.key === 'COMPLETED' || st.key === 'PUBLISHED') completedCount++;

      if (s.examType === 'ONLINE_EXAM' || s.examType === 'ONLINE_QUIZ') onlineCount++;
      else offlineRoomCount++;

      if (s.proctorConfig?.enableFaceCheckIn !== false && s.examType !== 'ONLINE_QUIZ') {
        aiEnabledCount++;
      }
    }

    const aiRatio = sessions.length > 0 ? Math.round((aiEnabledCount / sessions.length) * 100) : 0;
    return {
      todayCount,
      inProgressCount,
      scheduledCount,
      completedCount,
      offlineRoomCount,
      onlineCount,
      aiRatio,
    };
  }, [sessions]);

  const activeSession =
    sessions.find((s) => getSessionStatus(s).isOngoing) ||
    sessions.find((s) => getSessionStatus(s).isUpcoming) ||
    sessions[0];

  return (
    <div className="space-y-6 font-sans">
      <div className="w-full max-w-[1600px] mx-auto space-y-5">
        {/* ── 1. HEADER BENTO ── */}
        <AceternityPageBanner
          badge={stats.inProgressCount > 0 ? `${stats.inProgressCount} ca đang thi` : undefined}
          icon={<CalendarRange className="w-6 h-6" aria-hidden="true" />}
          title="Lịch thi &"
          highlight="ca thi"
          description="Điều phối phòng thi, kiểm tra xung đột tự động, biểu đồ lịch và phòng giám sát 3D."
          actions={
            <>
              {canCreateSession && (
                <button
                  type="button"
                  onClick={() => openNewSessionModal(undefined, undefined)}
                  className="flex items-center space-x-1.5 px-4 py-2.5 eg-btn-gradient text-white rounded-full text-xs font-bold shadow-md transition active:scale-95 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" aria-hidden="true" />
                  <span>Thêm Ca Thi</span>
                </button>
              )}

              {canCreateSession && (
                <button
                  type="button"
                  onClick={openCreateQuizModal}
                  className="flex items-center space-x-1.5 px-4 py-2.5 eg-glass-pill text-xs font-bold transition active:scale-95 cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Tạo đấu trường</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => navigate('/take-exam')}
                className="flex items-center space-x-1.5 px-4 py-2.5 eg-glass-pill-subtle rounded-full text-xs font-bold transition active:scale-95 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                <span>Cổng Thí Sinh</span>
              </button>
            </>
          }
        />

        {/* ── 2. TỔNG QUAN ĐIỀU PHỐI (ARCHIVAL FOLIO STRIP) ── */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Ca thi nổi bật / gần nhất */}
          <div className="lg:col-span-7 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg font-bold tracking-[-0.015em] text-[var(--color-ink)] truncate">
                  {activeSession?.subject?.name || activeSession?.title || 'Chưa có ca thi đang mở'}
                </h2>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1 text-xs text-[var(--color-ink-2)]">
                  <span className="inline-flex items-center gap-1 font-medium text-[var(--color-ink)]">
                    <Monitor className="w-3.5 h-3.5 text-[var(--color-electric)]" aria-hidden="true" />
                    {activeSession
                      ? activeSession.room?.code
                        ? `${activeSession.room.code} (${activeSession.room.capacity ?? 0} máy thi)`
                        : 'Thi Trực Tuyến (Online)'
                      : 'Chưa gán phòng thi'}
                  </span>
                  {activeSession && (
                    <>
                      <span className="text-[var(--color-rule)]">·</span>
                      <span className="font-mono tabular-nums">
                        {new Date(activeSession.startTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}–
                        {new Date(activeSession.endTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} ({activeSession.durationMinutes || 60} phút)
                      </span>
                    </>
                  )}
                </div>
              </div>

              <span className="px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold tabular-nums bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink-2)] shrink-0">
                {activeSession?.code || 'Chưa có mã ca'}
              </span>
            </div>

            <div className="pt-3 border-t border-[var(--color-rule)] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                <span className="text-[#15803d] dark:text-emerald-400 font-semibold font-mono tabular-nums">
                  {activeSession?.studentCount ?? 0} thí sinh
                </span>
                <span className="text-[var(--color-rule)]">·</span>
                <span className="text-[var(--color-ink-2)]">
                  Giám thị: <strong className="font-medium text-[var(--color-ink)]">{activeSession?.proctor1?.fullName || 'Chưa phân công'}</strong>
                </span>
              </div>
              <button
                type="button"
                disabled={!activeSession?._id}
                onClick={() => activeSession?._id && navigate(`/live-proctor/${activeSession._id}`)}
                className="px-3.5 py-1.5 rounded-lg border border-[var(--color-electric)]/40 bg-[var(--color-frosted-ice)]/55 hover:bg-[var(--color-frosted-ice)] text-[var(--color-royal)] dark:text-rose-200 text-xs font-semibold transition inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Vào Phòng 3D</span>
              </button>
            </div>
          </div>

          {/* Bảng chỉ số gọn 2 cột chia bởi đường kẻ 1px */}
          <div className="lg:col-span-5 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl grid grid-cols-2 divide-x divide-[var(--color-rule)]">
            <div className="p-4 sm:p-5 flex flex-col justify-between">
              <span className="text-[11px] font-mono font-semibold uppercase tracking-[0.06em] text-[var(--color-ink-2)]">
                Ca thi hôm nay
              </span>
              <div className="my-2">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold font-mono tabular-nums text-[var(--color-ink)] leading-none">
                    {stats.todayCount}
                  </span>
                  <span className="text-xs font-mono tabular-nums text-[var(--color-ink-2)]">/ {sessions.length} ca</span>
                </div>
                <p className="text-xs text-[var(--color-ink-2)] mt-1">{stats.scheduledCount} ca sắp diễn ra</p>
              </div>
              <div className="pt-2 border-t border-[var(--color-rule)] flex items-center justify-between text-[11px] font-medium tabular-nums">
                <span className="text-[#15803d] dark:text-emerald-400 font-semibold">{stats.inProgressCount} đang thi</span>
                <span className="text-[var(--color-ink-2)]">{stats.completedCount} đã xong</span>
              </div>
            </div>

            <div className="p-4 sm:p-5 flex flex-col justify-between">
              <span className="text-[11px] font-mono font-semibold uppercase tracking-[0.06em] text-[var(--color-ink-2)]">
                Giám sát AI
              </span>
              <div className="my-2">
                <div className="text-2xl font-bold font-mono tabular-nums text-[var(--color-ink)] leading-none">
                  {stats.aiRatio}%
                </div>
                <p className="text-xs text-[var(--color-ink-2)] mt-1">Bật xác thực khuôn mặt</p>
              </div>
              <div className="pt-2 border-t border-[var(--color-rule)] flex items-center justify-between text-[11px] font-medium tabular-nums text-[var(--color-ink-2)]">
                <span className="text-[var(--color-ink)] font-semibold">{stats.offlineRoomCount} phòng máy</span>
                <span>{stats.onlineCount} trực tuyến</span>
              </div>
            </div>
          </div>
        </div>

        {/* ── 3. THANH LỌC & CHUYỂN CHẾ ĐỘ XEM (1 HÀNG GỌN) ── */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            {/* Chuyển chế độ xem */}
            <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--color-paper-2)] border border-[var(--color-rule)]">
              <button
                type="button"
                aria-pressed={viewMode === 'TIMELINE'}
                onClick={() => setViewMode('TIMELINE')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
                  viewMode === 'TIMELINE'
                    ? 'bg-[var(--color-electric)] text-white'
                    : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                }`}
              >
                <CalendarRange className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Biểu đồ lịch</span>
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'CARDS'}
                onClick={() => setViewMode('CARDS')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
                  viewMode === 'CARDS'
                    ? 'bg-[var(--color-electric)] text-white'
                    : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Lưới thẻ</span>
                <span className={`px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums leading-none ${
                  viewMode === 'CARDS' ? 'bg-white/20 text-white' : 'bg-[var(--color-paper)] text-[var(--color-ink-2)]'
                }`}>
                  {filtered.length}
                </span>
              </button>
            </div>

            {/* Ô tìm kiếm */}
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-[var(--color-ink-2)] absolute left-3 top-2.5 pointer-events-none" aria-hidden="true" />
              <input
                type="text"
                aria-label="Lọc ca thi hoặc môn học"
                placeholder="Lọc mã ca, tên ca, môn học..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-lg pl-8 pr-3 py-1.5 text-xs text-[var(--color-ink)] placeholder-[var(--color-ink-2)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-electric)]/40 transition"
              />
            </div>
          </div>

          {/* Bộ lọc gọn bằng dropdown đồng nhất */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Lọc theo hình thức thi"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="rounded-lg px-2.5 py-1.5 text-xs font-medium bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink)] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-electric)]/40"
            >
              <option value="ALL">Hình thức: Tất cả</option>
              <option value="LAB_PC">Phòng máy Lab PC</option>
              <option value="BYOD_LAPTOP">Laptop cá nhân (BYOD)</option>
              <option value="ONLINE_EXAM">Thi trực tuyến (Online)</option>
              <option value="ONLINE_QUIZ">Đấu trường Quiz</option>
            </select>

            <select
              aria-label="Lọc theo trạng thái ca thi"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg px-2.5 py-1.5 text-xs font-medium bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink)] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-electric)]/40"
            >
              <option value="ALL">Trạng thái: Tất cả</option>
              <option value="IN_PROGRESS">Đang thi</option>
              <option value="SCHEDULED">Lên lịch / Sắp thi</option>
              <option value="COMPLETED">Đã kết thúc</option>
              <option value="CANCELLED">Đã hủy</option>
            </select>

            {(searchTerm || typeFilter !== 'ALL' || statusFilter !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  setTypeFilter('ALL');
                  setStatusFilter('ALL');
                }}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[var(--color-electric)] hover:bg-[var(--color-frosted-ice)]/50 transition cursor-pointer"
              >
                Xóa lọc
              </button>
            )}
          </div>
        </div>

        {/* ── 4. THÂN CHÍNH: TIMELINE HOẶC CARDS ── */}
        {viewMode === 'TIMELINE' ? (
          <ResourceTimelineView
            sessions={filtered}
            rooms={rooms}
            canCreateSession={canCreateSession}
            onOpenCreateModal={(roomId, defaultTime) => {
              if (!canCreateSession) return;
              openNewSessionModal(roomId, defaultTime);
            }}
            onOpenCandidateManager={(s) => setSelectedSessionForCandidates(s)}
            onOpenReportSigning={!isStudentUser ? (s) => setSigningSession(s) : undefined}
            onEditSession={(s) => openEditSessionModal(s)}
            onDuplicateSession={(s) => openDuplicateSessionModal(s)}
            onCancelSession={(s) => setConfirmCancelSession(s)}
            onDeleteSession={(s) => setConfirmDeleteSession(s)}
            onEndSession={(s) => setConfirmEndSession(s)}
          />
        ) : (
          <div className="space-y-4">
            <h2 className="text-sm font-bold text-[var(--color-ink)]">
              Danh sách ca thi ({filtered.length})
            </h2>
            {loading ? (
              <div className="py-20 text-center text-[var(--color-ink-2)]">
                <Loader2 className="w-8 h-8 mx-auto mb-2 text-cyan-600 dark:text-cyan-400 animate-spin" aria-hidden="true" />
                <p className="text-xs">Đang tải danh sách ca thi...</p>
              </div>
            ) : filtered.length === 0 ? (
              <div className="py-20 text-center bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-2xl p-8 shadow-sm">
                <Calendar className="w-10 h-10 mx-auto mb-3 text-[var(--color-ink-2)]" aria-hidden="true" />
                <h3 className="text-sm font-bold text-[var(--color-ink)]">Không có ca thi nào phù hợp</h3>
                <p className="text-xs text-[var(--color-ink-2)] mt-1">Vui lòng thay đổi từ khóa hoặc bộ lọc tìm kiếm.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {filtered.map((s) => {
                  const statusInfo = getSessionStatus(s);
                  const isQuizSession = s.examType === 'ONLINE_QUIZ' || Boolean(s.isGamifiedQuiz);
                  const isEditable = s.status !== 'COMPLETED' && s.status !== 'CANCELLED';
                  const isCancellable = s.status !== 'COMPLETED' && s.status !== 'CANCELLED';
                  const isDeletable = s.status === 'SCHEDULED' || s.status === 'CANCELLED';

                  return (
                    <div
                      key={s._id}
                      className="bg-[var(--color-paper)] border border-[var(--color-rule)] hover:border-[var(--color-azure)]/50 hover:shadow-lg rounded-2xl p-6 shadow-sm flex flex-col justify-between transition-all duration-300 group"
                    >
                      <div className="space-y-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center space-x-2">
                            <span className="font-mono text-xs font-bold text-blue-700 dark:text-sky-200 px-2.5 py-1 rounded-full bg-blue-500/15 border border-blue-500/30">
                              {s.code}
                            </span>
                            <span
                              className={`px-2.5 py-1 rounded-full text-[11px] font-bold flex items-center gap-1 ${
                                s.examType === 'ONLINE_QUIZ'
                                  ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30'
                                  : s.examType === 'BYOD_LAPTOP'
                                  ? 'bg-purple-500/15 text-purple-800 dark:text-sky-200 border border-purple-500/30'
                                  : s.examType === 'ONLINE_EXAM'
                                  ? 'bg-cyan-500/15 text-cyan-800 dark:text-cyan-300 border border-cyan-500/30'
                                  : 'bg-blue-500/15 text-blue-800 dark:text-sky-200 border border-blue-500/30'
                              }`}
                            >
                              {s.examType === 'ONLINE_QUIZ' ? (
                                <>
                                  <Zap className="w-3 h-3 text-amber-600 dark:text-amber-400" aria-hidden="true" /> Đấu trường
                                </>
                              ) : s.examType === 'BYOD_LAPTOP' ? (
                                <>
                                  <Laptop className="w-3 h-3 text-purple-700 dark:text-purple-400" aria-hidden="true" /> Laptop
                                </>
                              ) : s.examType === 'ONLINE_EXAM' ? (
                                <>
                                  <Globe className="w-3 h-3 text-cyan-700 dark:text-cyan-400" aria-hidden="true" /> Trực tuyến
                                </>
                              ) : (
                                <>
                                  <Monitor className="w-3 h-3 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" /> Phòng máy
                                </>
                              )}
                            </span>
                          </div>

                          <span className={`px-3 py-1 rounded-full text-[11px] font-bold ${statusInfo.badgeClass}`}>
                            {statusInfo.label}
                          </span>
                        </div>

                        <h3 className="text-base font-bold text-[var(--color-ink)] group-hover:text-blue-700 dark:group-hover:text-sky-200 transition-colors line-clamp-1" title={s.title}>
                          {s.title}
                        </h3>

                        <div className="flex items-center space-x-2 text-xs font-mono text-blue-800 dark:text-sky-200 bg-[var(--color-paper-2)] border border-[var(--color-rule)] px-3.5 py-2 rounded-full">
                          <Clock className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)] shrink-0" aria-hidden="true" />
                          <span className="truncate font-semibold">{formatTimeRange(s.startTime, s.endTime)}</span>
                        </div>

                        <div className="space-y-2 text-xs text-[var(--color-ink-2)] bg-[var(--color-paper-2)] p-3.5 rounded-2xl border border-[var(--color-rule)]">
                          <div className="flex justify-between">
                            <span>Môn học:</span>
                            <span className="text-[var(--color-ink)] font-medium">{s.subject?.name || 'Chưa gán môn học'}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Phòng thi:</span>
                            <span className="text-[var(--color-ink)] font-bold">
                              {s.room?.code ? `${s.room.code} (${s.room.capacity ?? 0} bàn)` : 'Thi trực tuyến'}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>Thời lượng:</span>
                            <span className="text-[var(--color-ink)]">{s.durationMinutes} phút</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Thí sinh đã xếp:</span>
                            <span className="text-blue-700 dark:text-[var(--color-azure)] font-bold">
                              {s.studentCount !== undefined ? s.studentCount : '—'} thí sinh
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>Cán bộ coi thi:</span>
                            <span className="text-[var(--color-ink)]">{s.proctor1?.fullName || 'Chưa phân công'}</span>
                          </div>
                        </div>
                      </div>

                      {/* Nút nghiệp vụ & Điều khiển ca thi */}
                      <div className="space-y-2 pt-4 border-t border-[var(--color-rule)] mt-4 text-xs font-semibold">
                        {canCreateSession && (
                          <button
                            type="button"
                            onClick={() => setSelectedSessionForCandidates(s)}
                            className="w-full py-2 bg-[var(--color-paper-2)] hover:opacity-90 text-[var(--color-ink)] border border-[var(--color-rule)] rounded-full transition flex items-center justify-center space-x-1.5 shadow-sm cursor-pointer"
                          >
                            <Users className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                            <span>Quản Lý Thí Sinh & SBD ({s.studentCount !== undefined ? s.studentCount : '—'})</span>
                          </button>
                        )}

                        {statusInfo.isCancelled ? (
                          <div className="w-full py-2 bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 rounded-full flex items-center justify-center space-x-1.5 text-center">
                            <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Ca Thi Đã Hủy</span>
                          </div>
                        ) : statusInfo.isEnded ? (
                          <div className="w-full py-2 bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink-2)] rounded-full flex items-center justify-center space-x-1.5 text-center">
                            <Lock className="w-3.5 h-3.5 text-[var(--color-ink-2)]" aria-hidden="true" />
                            <span>Buồng Thi Đã Đóng (Đã Thu Bài)</span>
                          </div>
                        ) : isQuizSession ? (
                          <button
                            type="button"
                            onClick={() => navigate(isStudentUser ? `/quiz-arena/play/${s._id}` : `/quiz-arena/host/${s._id}`)}
                            className="w-full py-2 eg-btn-gradient text-white font-bold rounded-full transition flex items-center justify-center space-x-1.5 shadow-md active:scale-95 cursor-pointer"
                          >
                            <Trophy className="w-3.5 h-3.5 text-white" aria-hidden="true" />
                            <span>{isStudentUser ? 'Vào đấu trường trắc nghiệm' : 'Mở đấu trường trắc nghiệm'}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => navigate('/take-exam')}
                            className="w-full py-2 eg-btn-gradient text-white rounded-full transition flex items-center justify-center space-x-1.5 shadow-md active:scale-95 cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5 fill-white" aria-hidden="true" />
                            <span>Vào Phòng Thi</span>
                          </button>
                        )}

                        {canCreateSession && !statusInfo.isEnded && (
                          <button
                            type="button"
                            onClick={() => setConfirmEndSession(s)}
                            disabled={closingSessionId === s._id}
                            className="w-full py-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/30 rounded-full transition flex items-center justify-center space-x-1.5 active:scale-95 disabled:opacity-50 cursor-pointer"
                          >
                            {closingSessionId === s._id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Lock className="w-3.5 h-3.5 text-rose-700 dark:text-rose-400" aria-hidden="true" />
                            )}
                            <span>Kết thúc ca thi</span>
                          </button>
                        )}

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => navigate(`/live-proctor/${s._id}`)}
                            className="p-2 eg-btn-proctor rounded-full text-xs font-bold transition flex items-center justify-center space-x-1.5 cursor-pointer shadow-sm"
                          >
                            <Eye className="w-3.5 h-3.5 text-white" aria-hidden="true" />
                            <span>Giám sát 3D</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => navigate(`/grading-review/${s._id}`)}
                            className={`p-2 rounded-full transition flex items-center justify-center space-x-1 cursor-pointer ${
                              statusInfo.isEnded && !statusInfo.isCancelled
                                ? 'eg-btn-gradient text-white font-bold shadow-md'
                                : 'bg-[var(--color-paper-2)] hover:opacity-90 text-[var(--color-ink)] border border-[var(--color-rule)]'
                            }`}
                          >
                            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{statusInfo.isEnded ? 'Rà soát điểm' : 'Xem điểm'}</span>
                          </button>
                        </div>

                        {!isStudentUser && !statusInfo.isCancelled && (
                          <button
                            type="button"
                            onClick={() => setSigningSession(s)}
                            className={`w-full py-2 rounded-full text-xs font-bold transition flex items-center justify-center space-x-1.5 cursor-pointer ${
                              statusInfo.isEnded
                                ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-md'
                                : 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                            }`}
                          >
                            <PenTool className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Biên bản & Ký số 3 cấp</span>
                          </button>
                        )}

                        {canCreateSession && (
                          <div className="flex items-center justify-end gap-1.5 pt-1">
                            {isEditable && (
                              <button
                                type="button"
                                onClick={() => openEditSessionModal(s)}
                                className="px-2.5 py-1 rounded-lg bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[11px] text-[var(--color-ink)] hover:border-[var(--color-azure)] flex items-center gap-1 cursor-pointer"
                                title="Chỉnh sửa ca thi"
                              >
                                <Edit3 className="w-3 h-3" aria-hidden="true" />
                                <span>Sửa</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openDuplicateSessionModal(s)}
                              className="px-2.5 py-1 rounded-lg bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[11px] text-[var(--color-ink)] hover:border-[var(--color-azure)] flex items-center gap-1 cursor-pointer"
                              title="Nhân bản ca thi"
                            >
                              <Copy className="w-3 h-3" aria-hidden="true" />
                              <span>Nhân bản</span>
                            </button>
                            {isCancellable && (
                              <button
                                type="button"
                                onClick={() => setConfirmCancelSession(s)}
                                className="px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 flex items-center gap-1 cursor-pointer"
                                title="Hủy ca thi"
                              >
                                <Ban className="w-3 h-3" aria-hidden="true" />
                                <span>Hủy</span>
                              </button>
                            )}
                            {isDeletable && (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteSession(s)}
                                className="px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-700 dark:text-rose-400 hover:bg-rose-500/20 flex items-center gap-1 cursor-pointer"
                                title="Xóa vĩnh viễn ca thi"
                              >
                                <Trash2 className="w-3 h-3" aria-hidden="true" />
                                <span>Xóa</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Modal Quản lý Thí sinh & SBD */}
      {selectedSessionForCandidates && (
        <CandidateManagerModal
          isOpen={!!selectedSessionForCandidates}
          onClose={() => setSelectedSessionForCandidates(null)}
          session={selectedSessionForCandidates}
          onRefreshParent={fetchSessions}
        />
      )}

      {/* Modal Biên bản Ca thi & Ký số 3 cấp */}
      {signingSession && (
        <ReportSigningModal
          isOpen={!!signingSession}
          onClose={() => setSigningSession(null)}
          sessionId={signingSession._id}
          sessionCode={signingSession.code}
          onUpdated={fetchSessions}
        />
      )}

      {/* Modal Lên Lịch / Sửa / Nhân Bản Ca Thi */}
      <CreateSessionModal
        isOpen={isCreateModalOpen}
        onClose={() => {
          setIsCreateModalOpen(false);
          setEditingSession(null);
          setDuplicateSession(null);
        }}
        onCreated={fetchSessions}
        initialRoomId={createPresetRoomId}
        initialStartTime={createPresetStartTime}
        editSession={editingSession}
        duplicateFromSession={duplicateSession}
      />

      {/* Modal Tạo Nhanh Phòng Quiz Arena */}
      <Modal
        isOpen={isCreateQuizModalOpen}
        onClose={() => setIsCreateQuizModalOpen(false)}
        title={
          <span className="flex items-center space-x-2">
            <Zap className="w-5 h-5 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
            <span>Tạo nhanh đấu trường trắc nghiệm</span>
          </span>
        }
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <p className="text-xs text-[var(--color-ink-2)]">
            Giảng viên chủ động tạo phòng tương tác gameshow, tự động sinh mã PIN.
          </p>

          <form onSubmit={handleCreateQuickQuiz} className="space-y-4">
            <div>
              <label htmlFor="quiz-title-input" className="block text-xs font-bold text-[var(--color-ink)] uppercase mb-1">
                Tên Phòng Quiz
              </label>
              <input
                id="quiz-title-input"
                type="text"
                placeholder="Ví dụ: Đấu trường 15p - Kỹ thuật lập trình C"
                value={quizTitle}
                onChange={(e) => setQuizTitle(e.target.value)}
                className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl px-4 py-2.5 text-base sm:text-sm text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
              />
            </div>

            <div>
              <label htmlFor="quiz-paper-select" className="block text-xs font-bold text-[var(--color-ink)] uppercase mb-1">
                Chọn Đề Thi từ Ngân Hàng <span className="text-rose-600 dark:text-rose-400">*</span>
              </label>
              <select
                id="quiz-paper-select"
                required
                value={selectedPaperId}
                onChange={(e) => setSelectedPaperId(e.target.value)}
                className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl px-4 py-2.5 text-base sm:text-sm text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
              >
                {availablePapers.length === 0 ? (
                  <option value="">Chưa có đề thi nào trong ngân hàng</option>
                ) : (
                  availablePapers.map((p: any) => (
                    <option key={p._id} value={p._id}>
                      {p.code} - {p.title} ({p.questions?.length || 0} câu)
                    </option>
                  ))
                )}
              </select>
              <div className="flex items-center justify-between mt-1.5 text-xs">
                <span className="text-[var(--color-ink-2)]">Muốn tạo đề trắc nghiệm mới cho Quiz?</span>
                <button
                  type="button"
                  onClick={() => {
                    setIsCreateQuizModalOpen(false);
                    navigate('/exam-papers?mode=quiz');
                  }}
                  className="text-blue-700 dark:text-[var(--color-azure)] hover:underline font-bold flex items-center gap-1 cursor-pointer transition"
                >
                  <Zap className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                  <span>Mở trình soạn đề trắc nghiệm →</span>
                </button>
              </div>
            </div>

            {/* Tùy Biến Luật Chơi */}
            <div className="space-y-3 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[var(--color-ink)] uppercase flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                  <span>Tùy chỉnh quy tắc phòng thi</span>
                </span>
                <span className="text-[11px] text-blue-700 dark:text-[var(--color-azure)] font-mono font-bold">Thời gian thực</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  aria-pressed={scoringType === 'SPEED_BONUS'}
                  onClick={() => setScoringType('SPEED_BONUS')}
                  className={`p-2.5 rounded-xl border text-left text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
                    scoringType === 'SPEED_BONUS'
                      ? 'border-[var(--color-azure)] bg-[var(--color-electric)]/10 text-blue-700 dark:text-[var(--color-azure)] shadow-sm'
                      : 'border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                  }`}
                >
                  <Flame className="w-4 h-4 shrink-0 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                  <div>
                    <div>Đua Tốc Độ</div>
                    <div className="text-[11px] font-normal text-[var(--color-ink-2)]">Trả lời nhanh điểm cao</div>
                  </div>
                </button>

                <button
                  type="button"
                  aria-pressed={scoringType === 'CLASSIC'}
                  onClick={() => setScoringType('CLASSIC')}
                  className={`p-2.5 rounded-xl border text-left text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
                    scoringType === 'CLASSIC'
                      ? 'border-[var(--color-azure)] bg-[var(--color-electric)]/10 text-blue-700 dark:text-[var(--color-azure)] shadow-sm'
                      : 'border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                  }`}
                >
                  <CheckCircle className="w-4 h-4 shrink-0 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                  <div>
                    <div>Điểm Cố Định</div>
                    <div className="text-[11px] font-normal text-[var(--color-ink-2)]">Đúng nhận điểm chuẩn</div>
                  </div>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  aria-pressed={enableHearts}
                  onClick={() => setEnableHearts(!enableHearts)}
                  className={`p-2.5 rounded-xl border text-left text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
                    enableHearts
                      ? 'border-rose-500 bg-rose-500/10 text-rose-700 dark:text-rose-400 shadow-sm'
                      : 'border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                  }`}
                >
                  <Heart className={`w-4 h-4 shrink-0 ${enableHearts ? 'fill-rose-500 text-rose-500' : 'text-[var(--color-ink-2)]'}`} aria-hidden="true" />
                  <div>
                    <div>Sinh Tồn: {enableHearts ? '3 Tim' : 'Vô Hạn'}</div>
                    <div className="text-[11px] font-normal text-[var(--color-ink-2)]">
                      {enableHearts ? 'Sai 3 câu là bị loại' : 'Không giới hạn mạng'}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  aria-pressed={showLeaderboardLive}
                  onClick={() => setShowLeaderboardLive(!showLeaderboardLive)}
                  className={`p-2.5 rounded-xl border text-left text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
                    showLeaderboardLive
                      ? 'border-[var(--color-azure)] bg-[var(--color-electric)]/10 text-blue-700 dark:text-[var(--color-azure)] shadow-sm'
                      : 'border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                  }`}
                >
                  <Trophy className="w-4 h-4 shrink-0 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                  <div>
                    <div>BXH Trực Tiếp</div>
                    <div className="text-[11px] font-normal text-[var(--color-ink-2)]">
                      {showLeaderboardLive ? 'Hiện Top 10 mỗi câu' : 'Chỉ hiện cuối giờ'}
                    </div>
                  </div>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="quiz-seconds-select" className="block text-[11px] font-bold text-[var(--color-ink-2)] mb-1">
                    Thời Lượng / Câu
                  </label>
                  <select
                    id="quiz-seconds-select"
                    value={quizSeconds}
                    onChange={(e) => setQuizSeconds(Number(e.target.value))}
                    className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl px-3 py-2 text-base sm:text-xs text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                  >
                    <option value={10}>10 giây / câu (Siêu tốc)</option>
                    <option value={15}>15 giây / câu (Nhanh)</option>
                    <option value={20}>20 giây / câu (Chuẩn)</option>
                    <option value={30}>30 giây / câu (Vừa)</option>
                    <option value={45}>45 giây / câu (Suy luận)</option>
                    <option value={60}>60 giây / câu (Tính toán)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="quiz-timer-select" className="block text-[11px] font-bold text-[var(--color-ink-2)] mb-1">
                    Cơ Chế Bấm Giờ
                  </label>
                  <select
                    id="quiz-timer-select"
                    value={timerType}
                    onChange={(e) => setTimerType(e.target.value as any)}
                    className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl px-3 py-2 text-base sm:text-xs text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                  >
                    <option value="PER_QUESTION_TIMER">Đếm ngược tự động</option>
                    <option value="MANUAL_HOST">Giảng viên chuyển câu thủ công</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[var(--color-electric)]/10 border border-[var(--color-azure)]/30 text-xs text-blue-800 dark:text-sky-200 leading-relaxed">
              <strong>Dành cho giảng viên:</strong> Đấu trường trắc nghiệm hoạt động trực tiếp trên lớp, không cần đăng ký phòng máy vật lý. Sau khi tạo, bạn sẽ vào ngay màn hình điều phối.
            </div>

            <div className="flex items-center justify-end space-x-3 pt-2">
              <button
                type="button"
                onClick={() => setIsCreateQuizModalOpen(false)}
                className="px-5 py-2.5 rounded-xl text-xs font-bold text-[var(--color-ink)] bg-[var(--color-paper-2)] border border-[var(--color-rule)] hover:opacity-90 transition cursor-pointer"
              >
                Hủy Bỏ
              </button>
              <button
                type="submit"
                disabled={isCreatingQuiz || availablePapers.length === 0}
                className="px-6 py-2.5 rounded-xl eg-btn-gradient text-white font-extrabold text-xs shadow-md transition active:scale-95 disabled:opacity-50 cursor-pointer"
              >
                {isCreatingQuiz ? 'Đang Khởi Tạo...' : 'Bắt Đầu Đấu Trường Ngay'}
              </button>
            </div>
          </form>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={!!confirmEndSession}
        onClose={() => setConfirmEndSession(null)}
        onConfirm={() => confirmEndSession && handleEndSession(confirmEndSession)}
        loading={!!confirmEndSession && closingSessionId === confirmEndSession._id}
        variant="danger"
        title={confirmEndSession ? `Kết thúc ca thi "${confirmEndSession.code}"?` : 'Kết thúc ca thi?'}
        description="Toàn bộ bài thi chưa nộp của sinh viên sẽ được tự động thu nhận, chấm điểm tự động, khóa buồng thi và chuyển ca thi sang trạng thái Đã kết thúc."
        confirmLabel="Kết thúc & Thu bài"
      />

      <ConfirmDialog
        isOpen={!!confirmCancelSession}
        onClose={() => setConfirmCancelSession(null)}
        onConfirm={() => confirmCancelSession && handleCancelSession(confirmCancelSession)}
        loading={!!confirmCancelSession && cancellingSessionId === confirmCancelSession._id}
        variant="warning"
        title={confirmCancelSession ? `Hủy ca thi "${confirmCancelSession.code}"?` : 'Hủy ca thi?'}
        description="Ca thi sẽ chuyển sang trạng thái Đã hủy nhằm giải phóng phòng thi và lịch giám thị, nhưng vẫn giữ lại lịch sử kiểm toán."
        confirmLabel="Xác nhận hủy ca"
      />

      <ConfirmDialog
        isOpen={!!confirmDeleteSession}
        onClose={() => setConfirmDeleteSession(null)}
        onConfirm={() => confirmDeleteSession && handleDeleteSession(confirmDeleteSession)}
        loading={!!confirmDeleteSession && deletingSessionId === confirmDeleteSession._id}
        variant="danger"
        title={confirmDeleteSession ? `Xóa vĩnh viễn ca thi "${confirmDeleteSession.code}"?` : 'Xóa ca thi?'}
        description="Hành động này sẽ xóa hoàn toàn ca thi và danh sách thí sinh đã gán khỏi hệ thống (chỉ áp dụng khi ca chưa phát sinh bài nộp)."
        confirmLabel="Xóa vĩnh viễn"
      />
    </div>
  );
}
