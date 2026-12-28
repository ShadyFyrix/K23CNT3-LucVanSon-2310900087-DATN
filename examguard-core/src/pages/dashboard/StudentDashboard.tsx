import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calendar,
  Clock,
  ScanFace,
  CheckCircle2,
  AlertTriangle,
  Monitor,
  ArrowRight,
  ShieldCheck,
  RefreshCw,
  ExternalLink,
  ChevronRight,
  Laptop,
  Wifi,
  Eye,
  AlertCircle
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../api/apiClient';
import { toast } from 'react-hot-toast';
import { Tabs as AceternityTabs } from '@/components/ui/tabs';

interface StudentExamItem {
  id: string;
  candidateCode: string;
  seatRow?: number;
  seatCol?: number;
  seatPin?: string;
  status: string;
  trustScore?: number;
  officialScore?: number | null;
  isEnded: boolean;
  isUpcoming: boolean;
  isHappening: boolean;
  countdownSeconds?: number;
  session: {
    id: string;
    code: string;
    title: string;
    subjectName: string;
    roomName: string;
    startTime: string;
    endTime: string;
    durationMinutes: number;
    status: string;
    gradingStatus: string;
  };
}

export default function StudentDashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'UPCOMING' | 'HISTORY'>('UPCOMING');
  const [activeSession, setActiveSession] = useState<StudentExamItem | null>(null);
  const [nextSession, setNextSession] = useState<StudentExamItem | null>(null);
  const [allSessions, setAllSessions] = useState<StudentExamItem[]>([]);
  const [countdown, setCountdown] = useState<number>(0);

  // Lấy lịch thi và tiến độ thí sinh từ backend
  const fetchStudentSchedule = useCallback(async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const res = await apiClient.get('/exams/student-schedule', {
        params: { email: user?.email }
      });

      if (res.data?.success) {
        const active = res.data.activeSession || null;
        const next = res.data.nextUpcomingSession || null;
        const sessions: StudentExamItem[] = res.data.sessions || [];

        setActiveSession(active);
        setNextSession(next);
        setAllSessions(sessions);
        setCountdown(next?.countdownSeconds ? Number(next.countdownSeconds) : 0);
      }
    } catch (err: any) {
      console.error('Không thể tải lịch thi sinh viên:', err);
      setLoadError('Không thể tải lịch thi của bạn. Vui lòng thử lại.');
      toast.error('Không thể tải lịch thi sinh viên');
      setActiveSession(null);
      setNextSession(null);
      setAllSessions([]);
      setCountdown(0);
    } finally {
      setLoading(false);
    }
  }, [user?.email]);

  useEffect(() => {
    fetchStudentSchedule();
  }, [fetchStudentSchedule]);

  const hasCountdown = countdown > 0;

  // Bộ đếm ngược thời gian thực cho ca thi kế tiếp
  useEffect(() => {
    if (!hasCountdown) return;
    const interval = setInterval(() => {
      setCountdown(prev => {
        if (prev <= 1) {
          fetchStudentSchedule();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [hasCountdown, fetchStudentSchedule]);

  // Format thời gian đếm ngược
  const formatCountdown = (seconds: number) => {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const upcomingList = useMemo(() => {
    return allSessions.filter(s => !s.isEnded);
  }, [allSessions]);

  const historyList = useMemo(() => {
    return allSessions.filter(s => s.isEnded || s.status === 'SUBMITTED');
  }, [allSessions]);

  return (
    <div className="space-y-6 pb-12 font-sans">
      {/* ── 1. DIGITAL STUDENT FOLIO HEADER ── */}
      <div className="eg-hero-card p-5 lg:p-6">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-5">
          <div className="flex items-center space-x-4 sm:space-x-5">
            <div className="relative">
              <div className="w-16 h-16 rounded-lg bg-[var(--color-rail)] text-white font-bold text-xl flex items-center justify-center border border-[var(--color-rule)] overflow-hidden shrink-0">
                {user?.facePhoto ? (
                  <img src={user.facePhoto} alt={user.fullName} className="w-full h-full object-cover" />
                ) : (
                  user?.fullName?.charAt(0)?.toUpperCase() || 'S'
                )}
              </div>
              {user?.isFaceRegistered && (
                <div className="absolute -bottom-1 -right-1 bg-emerald-600 text-white p-0.5 rounded-full border border-white" title="Đã xác thực khuôn mặt">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center space-x-2.5 flex-wrap gap-y-1">
                <h1 className="text-xl lg:text-2xl font-bold tracking-tight text-[var(--color-ink)]">
                  {user?.fullName || 'Sinh viên Dự thi'}
                </h1>
                <span className="eg-state-cell eg-state-cell--accent">
                  Thí sinh NTU
                </span>
              </div>
              <p className="text-xs text-[var(--color-muted)] mt-1 font-mono">
                <span className="font-semibold text-[var(--color-ink-2)]">{user?.email}</span>
                {user?.department && <span> · Khoa: {user.department}</span>}
              </p>

              <div className="mt-2.5 flex items-center space-x-3">
                {user?.isFaceRegistered ? (
                  <div className="eg-state-cell eg-state-cell--safe">
                    <ScanFace className="w-3.5 h-3.5" />
                    <span>Đã xác thực khuôn mặt</span>
                  </div>
                ) : (
                  <div
                    className="eg-state-cell eg-state-cell--warn !whitespace-normal sm:!whitespace-nowrap leading-snug"
                    title="Việc quét khuôn mặt được thực hiện bởi Quản trị viên Khảo thí tại phòng thi"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>Chưa xác thực KYC (liên hệ giám thị)</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 w-full lg:w-auto">
            <div className="flex-1 lg:flex-none px-4 py-3 eg-cyber-card eg-folio-accent text-center min-w-[110px]">
              <div className="text-[11px] font-semibold text-[var(--color-muted)] uppercase">Ca sắp tới</div>
              <div className="text-xl font-bold text-[var(--color-electric)] mt-0.5 font-mono tabular-nums">
                {upcomingList.length}
              </div>
            </div>

            <div className="flex-1 lg:flex-none px-4 py-3 eg-cyber-card eg-folio-emerald text-center min-w-[110px]">
              <div className="text-[11px] font-semibold text-[var(--color-muted)] uppercase">Môn đã thi</div>
              <div className="text-xl font-bold text-emerald-700 dark:text-emerald-400 mt-0.5 font-mono tabular-nums">
                {historyList.length}
              </div>
            </div>

            <button
              type="button"
              onClick={fetchStudentSchedule}
              disabled={loading}
              aria-label="Làm mới lịch thi"
              title="Làm mới lịch thi"
              className="min-w-[40px] min-h-[40px] p-2.5 eg-glass-pill transition cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 text-[var(--color-electric)] ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* Inline Error & Retry Banner */}
      {loadError && (
        <div
          role="alert"
          className="p-4 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-800 dark:text-rose-200 flex items-center justify-between gap-4 text-xs font-semibold"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={fetchStudentSchedule}
            className="px-3.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-600 text-white text-xs font-bold transition cursor-pointer shrink-0"
          >
            Thử lại
          </button>
        </div>
      )}

      {/* ── 2. SPOTLIGHT EXAM ACTION FOLIO ── */}
      {activeSession ? (
        <div className="eg-hero-card p-6 lg:p-7">
          <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
            <div className="space-y-2 flex-1">
              <div className="eg-state-cell eg-state-cell--danger">
                <span className="w-1.5 h-1.5 rounded-full bg-current" />
                <span>Ca thi đang diễn ra</span>
              </div>
              <h2 className="text-2xl font-bold text-[var(--color-ink)]">
                {activeSession.session.title || activeSession.session.subjectName}
              </h2>
              <div className="flex flex-wrap gap-4 text-xs font-medium text-[var(--color-ink-2)] pt-1">
                <span className="flex items-center font-mono"><Calendar className="w-3.5 h-3.5 mr-1 text-[var(--color-electric)]" /> {activeSession.session.code}</span>
                <span className="flex items-center font-mono tabular-nums"><Clock className="w-3.5 h-3.5 mr-1 text-[var(--color-electric)]" /> {activeSession.session.durationMinutes} phút</span>
                <span className="flex items-center"><Monitor className="w-3.5 h-3.5 mr-1 text-[var(--color-electric)]" /> {activeSession.session.roomName}</span>
                <span className="flex items-center font-mono font-bold text-[var(--color-electric)]">SBD: {activeSession.candidateCode}</span>
              </div>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => navigate(`/take-exam/${activeSession.id}`)}
                  className="w-full sm:w-auto min-h-[42px] px-6 py-2.5 eg-btn-gradient font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Monitor className="w-4 h-4" />
                  <span>Vào phòng thi</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="w-full sm:w-56 lg:w-64 shrink-0 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
              <img
                src="/illustrations/student-exam-hero.jpg"
                alt="Minh họa sinh viên làm bài thi trực tuyến ExamGuard AI"
                className="w-full aspect-[16/10] object-cover dark:brightness-90 dark:contrast-105"
              />
            </div>
          </div>
        </div>
      ) : nextSession ? (
        <div className="eg-hero-card p-6 lg:p-7">
          <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
            <div className="space-y-2 flex-1">
              <div className="eg-state-cell eg-state-cell--accent">
                <Clock className="w-3.5 h-3.5" />
                <span>Ca thi tiếp theo</span>
              </div>
              <h2 className="text-xl lg:text-2xl font-bold text-[var(--color-ink)]">
                {nextSession.session.title || nextSession.session.subjectName}
              </h2>
              <div className="flex flex-wrap gap-4 text-xs font-medium text-[var(--color-ink-2)]">
                <span>Phòng: <strong className="text-[var(--color-ink)]">{nextSession.session.roomName}</strong></span>
                <span className="font-mono tabular-nums">Thời lượng: <strong className="text-[var(--color-ink)]">{nextSession.session.durationMinutes} phút</strong></span>
                <span>SBD: <strong className="text-[var(--color-electric)] font-mono">{nextSession.candidateCode}</strong></span>
                {nextSession.seatPin && (
                  <span>PIN bàn: <strong className="font-mono bg-[var(--color-paper-3)] px-2 py-0.5 rounded border border-[var(--color-rule)] text-[var(--color-electric)]">{nextSession.seatPin}</strong></span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <div className="px-4 py-2 eg-cyber-card text-center shrink-0">
                  <span className="text-[10.5px] font-semibold text-[var(--color-muted)] uppercase tracking-wider block">Mở phòng sau</span>
                  <span className="text-xl font-bold font-mono tabular-nums text-[var(--color-electric)]">
                    {formatCountdown(countdown)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => navigate(`/take-exam/${nextSession.id}`)}
                  className="min-h-[42px] px-5 py-2.5 eg-btn-gradient font-semibold text-sm flex items-center justify-center space-x-2 shrink-0 cursor-pointer"
                >
                  <Monitor className="w-4 h-4" />
                  <span>Vào Phòng Chờ</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="w-full sm:w-56 lg:w-64 shrink-0 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
              <img
                src="/illustrations/student-exam-hero.jpg"
                alt="Minh họa sinh viên chuẩn bị vào phòng thi trực tuyến"
                className="w-full aspect-[16/10] object-cover dark:brightness-90 dark:contrast-105"
              />
            </div>
          </div>
        </div>
      ) : !loadError ? (
        <div className="eg-hero-card p-5 lg:p-6 flex flex-col sm:flex-row items-center justify-between gap-5">
          <div className="flex items-start space-x-3.5 flex-1">
            <div className="w-10 h-10 rounded-lg bg-[var(--color-electric)]/10 text-[var(--color-electric)] flex items-center justify-center shrink-0 mt-0.5">
              <Calendar className="w-5 h-5" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-[var(--color-ink)]">
                Hôm nay chưa có lịch thi
              </h3>
              <p className="text-xs text-[var(--color-muted)] max-w-lg leading-relaxed">
                Kiểm tra thiết bị webcam, đường truyền mạng và ôn tập danh mục môn học cho các ca thi sắp tới.
              </p>
              <div className="pt-1 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => navigate('/take-exam')}
                  className="px-3.5 py-1.5 eg-btn-gradient rounded-lg text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span>Mở phòng chờ thi</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/exam/result?view=student')}
                  className="px-3.5 py-1.5 eg-glass-pill rounded-lg text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Tra cứu điểm thi</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="w-full sm:w-52 lg:w-60 shrink-0 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
            <img
              src="/illustrations/student-exam-hero.jpg"
              alt="Minh họa sinh viên ôn tập tại bàn học"
              className="w-full aspect-[16/10] object-cover dark:brightness-90 dark:contrast-105"
            />
          </div>
        </div>
      ) : null}

      {/* ── 3. INTERACTIVE TABS: MY EXAMS & RESULTS ── */}
      <div className="space-y-5 flow-root">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3 border-[var(--color-rule)]">
          <AceternityTabs
            showContent={false}
            value={activeTab}
            onValueChange={(v) => setActiveTab(v as 'UPCOMING' | 'HISTORY')}
            tabs={[
              { title: 'Lịch thi sắp tới', value: 'UPCOMING', badge: upcomingList.length },
              { title: 'Kết quả & Bảng điểm', value: 'HISTORY', badge: historyList.length },
            ]}
          />

          <button
            type="button"
            onClick={() => navigate('/exam/result?view=student')}
            className="text-xs font-semibold text-[var(--color-electric)] hover:underline flex items-center space-x-1 cursor-pointer"
          >
            <span>Xem chi tiết tra cứu</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>

        {activeTab === 'UPCOMING' && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {upcomingList.length === 0 ? (
              <div className="col-span-full eg-cyber-card p-8 flex flex-col items-center text-center space-y-3">
                <div className="w-44 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
                  <img
                    src="/illustrations/student-schedule-empty.jpg"
                    alt="Minh họa bàn học trống chưa có ca thi"
                    loading="lazy"
                    className="w-full aspect-[4/3] object-cover dark:brightness-90 dark:contrast-105"
                  />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-bold text-[var(--color-ink)]">Chưa có ca thi nào sắp tới</p>
                  <p className="text-xs text-[var(--color-muted)] max-w-md">
                    Hiện tại bạn chưa được phân ca thi mới. Khi hội đồng khảo thí xếp lịch, thẻ ca thi sẽ xuất hiện tại đây.
                  </p>
                </div>
              </div>
            ) : (
              upcomingList.map((item) => (
                <div
                  key={item.id}
                  className="eg-cyber-card p-5 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-[var(--color-paper)] text-[var(--color-electric)] border border-[var(--color-rule)]">
                        {item.session.code}
                      </span>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-[var(--color-paper-3)] text-[var(--color-ink-2)] font-mono tabular-nums">
                        {item.session.durationMinutes} phút
                      </span>
                    </div>

                    <h3 className="font-bold text-sm text-[var(--color-ink)] mt-3 line-clamp-2">
                      {item.session.title || item.session.subjectName}
                    </h3>

                    <div className="mt-4 space-y-1.5 text-xs text-[var(--color-ink-2)] font-medium">
                      <p className="flex items-center font-mono"><Calendar className="w-3.5 h-3.5 mr-1.5 text-[var(--color-muted)]" /> {new Date(item.session.startTime).toLocaleString('vi-VN')}</p>
                      <p className="flex items-center"><Monitor className="w-3.5 h-3.5 mr-1.5 text-[var(--color-muted)]" /> {item.session.roomName}</p>
                      <p className="flex items-center font-mono">SBD: <strong className="text-[var(--color-ink)] ml-1">{item.candidateCode}</strong></p>
                    </div>
                  </div>

                  <div className="mt-5 pt-3 border-t border-[var(--color-rule)] flex items-center justify-between">
                    <span className="eg-state-cell eg-state-cell--safe">
                      <span className="w-1.5 h-1.5 rounded-full bg-current" />
                      Sẵn sàng thi
                    </span>

                    <button
                      type="button"
                      onClick={() => navigate(`/take-exam/${item.id}`)}
                      className="px-3.5 py-1.5 eg-btn-gradient text-xs font-semibold flex items-center space-x-1 cursor-pointer"
                    >
                      <span>Vào thi</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'HISTORY' && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {historyList.length === 0 ? (
              <div className="col-span-full eg-cyber-card p-8 flex flex-col items-center text-center space-y-3">
                <div className="w-44 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
                  <img
                    src="/illustrations/student-schedule-empty.jpg"
                    alt="Minh họa chưa có kết quả thi"
                    loading="lazy"
                    className="w-full aspect-[4/3] object-cover dark:brightness-90 dark:contrast-105"
                  />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-bold text-[var(--color-ink)]">Chưa có kết quả bài thi</p>
                  <p className="text-xs text-[var(--color-muted)] max-w-md">
                    Bạn chưa hoàn thành bài thi nào để hiển thị kết quả và bảng điểm chính thức.
                  </p>
                </div>
              </div>
            ) : (
              historyList.map((item) => (
                <div
                  key={item.id}
                  className="eg-cyber-card p-5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono font-bold text-[var(--color-muted)]">{item.session.code}</span>
                    <span className="eg-state-cell eg-state-cell--safe">
                      Đã nộp bài
                    </span>
                  </div>

                  <h3 className="font-bold text-sm text-[var(--color-ink)] mt-2">
                    {item.session.title || item.session.subjectName}
                  </h3>

                  <div className="mt-4 p-3 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] flex items-center justify-between">
                    <div>
                      <div className="text-[11px] uppercase font-semibold text-[var(--color-muted)]">Điểm chính thức</div>
                      <div className="text-2xl font-bold text-[var(--color-electric)] mt-0.5 font-mono tabular-nums">
                        {item.session?.gradingStatus === 'PUBLISHED' &&
                        item.officialScore !== null &&
                        item.officialScore !== undefined
                          ? `${Number(item.officialScore).toFixed(1)} / 10`
                          : 'Chờ công bố'}
                      </div>
                    </div>
                    {item.trustScore !== undefined && (
                      <div className="text-right">
                        <div className="text-[11px] uppercase font-semibold text-[var(--color-muted)]">Điểm uy tín</div>
                        <div className={`text-sm font-bold mt-0.5 font-mono tabular-nums ${
                          (item.trustScore || 100) >= 80 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
                        }`}>
                          {item.trustScore}%
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="mt-4 flex items-center justify-between">
                    <span className="text-[11px] text-[var(--color-muted)] font-mono">
                      {new Date(item.session.startTime).toLocaleDateString('vi-VN')}
                    </span>
                    <button
                      type="button"
                      onClick={() => navigate(`/exam/result?view=student&sessionStudentId=${item.id}`)}
                      className="px-3 py-1.5 eg-glass-pill text-xs font-semibold flex items-center space-x-1 cursor-pointer"
                    >
                      <span>Xem chi tiết &amp; Đáp án</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* ── 4. AI PROCTORING & ROOM CHECKLIST ── */}
      <div className="space-y-3 pt-4">
        <div className="flex items-center space-x-2">
          <ShieldCheck className="w-5 h-5 text-[var(--color-electric)]" />
          <h2 className="text-sm font-bold text-[var(--color-ink)]">
            Lưu ý chuẩn bị phòng thi
          </h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <div className="lg:col-span-4 eg-cyber-card overflow-hidden flex flex-col">
            <div className="bg-[#f7f6f2] dark:bg-[#22262e] border-b border-[var(--color-rule)]">
              <img
                src="/illustrations/student-face-kyc.jpg"
                alt="Minh họa hướng dẫn ngồi chính diện camera để xác thực khuôn mặt"
                loading="lazy"
                className="w-full aspect-[4/3] object-cover dark:brightness-90 dark:contrast-105"
              />
            </div>
            <div className="p-4 flex-1 flex flex-col justify-center">
              <h4 className="font-bold text-xs text-[var(--color-ink)]">Chuẩn bị thiết bị &amp; xác thực khuôn mặt</h4>
              <p className="text-[11px] text-[var(--color-muted)] mt-1 leading-relaxed">
                Giữ khuôn mặt rõ nét trong khung hình trước khi mở đề và suốt quá trình làm bài trực tuyến.
              </p>
            </div>
          </div>

          <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="eg-cyber-card p-4">
              <div className="w-8 h-8 rounded-lg bg-[var(--color-electric)]/10 text-[var(--color-electric)] flex items-center justify-center mb-2.5">
                <Eye className="w-4 h-4" />
              </div>
              <h4 className="font-bold text-xs text-[var(--color-ink)]">Ánh sáng &amp; Góc quay</h4>
              <p className="text-[11px] text-[var(--color-muted)] mt-1 leading-relaxed">
                Ngồi chính diện camera, đủ sáng, không đeo khẩu trang hay kính râm.
              </p>
            </div>

            <div className="eg-cyber-card p-4">
              <div className="w-8 h-8 rounded-lg bg-[var(--color-electric)]/10 text-[var(--color-electric)] flex items-center justify-center mb-2.5">
                <Laptop className="w-4 h-4" />
              </div>
              <h4 className="font-bold text-xs text-[var(--color-ink)]">Khóa màn hình</h4>
              <p className="text-[11px] text-[var(--color-muted)] mt-1 leading-relaxed">
                Không chuyển thẻ trình duyệt, không mở ứng dụng ngoài hay màn hình phụ.
              </p>
            </div>

            <div className="eg-cyber-card p-4">
              <div className="w-8 h-8 rounded-lg bg-[var(--color-electric)]/10 text-[var(--color-electric)] flex items-center justify-center mb-2.5">
                <Wifi className="w-4 h-4" />
              </div>
              <h4 className="font-bold text-xs text-[var(--color-ink)]">Mạng &amp; Nguồn điện</h4>
              <p className="text-[11px] text-[var(--color-muted)] mt-1 leading-relaxed">
                Cắm sạc máy tính trong suốt ca thi, sử dụng mạng dây hoặc Wifi ổn định.
              </p>
            </div>

            <div className="eg-cyber-card p-4">
              <div className="w-8 h-8 rounded-lg bg-[var(--color-electric)]/10 text-[var(--color-electric)] flex items-center justify-center mb-2.5">
                <AlertCircle className="w-4 h-4" />
              </div>
              <h4 className="font-bold text-xs text-[var(--color-ink)]">Không gian yên tĩnh</h4>
              <p className="text-[11px] text-[var(--color-muted)] mt-1 leading-relaxed">
                Không có người thứ hai trong phòng, không giao tiếp hoặc dùng điện thoại.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
