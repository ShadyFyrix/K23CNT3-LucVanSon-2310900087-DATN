import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calendar,
  Clock,
  Eye,
  FileCheck2,
  BookOpen,
  Award,
  ChevronRight,
  RefreshCw,
  Building2,
  ArrowRight
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../api/apiClient';
import { toast } from 'react-hot-toast';

interface ExamSessionItem {
  _id: string;
  code: string;
  title: string;
  subject?: { name: string; courseCode: string };
  examPaper?: { code: string; title: string; durationMinutes: number; totalScore: number };
  room?: { name: string; campus?: { name: string } };
  startTime: string;
  endTime?: string;
  durationMinutes?: number;
  status: string;
  gradingStatus: string;
  proctor1?: { _id: string; fullName: string; email: string };
  proctor2?: { _id: string; fullName: string; email: string };
}

export default function LecturerDashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [sessions, setSessions] = useState<ExamSessionItem[]>([]);
  const [examPapersCount, setExamPapersCount] = useState<number>(0);

  const fetchLecturerData = useCallback(async () => {
    try {
      setLoading(true);
      const [sessionsRes, papersRes] = await Promise.allSettled([
        apiClient.get('/exams/sessions?assignedToMe=1'),
        apiClient.get('/exams/papers')
      ]);

      if (sessionsRes.status === 'fulfilled' && sessionsRes.value.data?.success) {
        setSessions(sessionsRes.value.data.data || []);
      }

      if (papersRes.status === 'fulfilled' && papersRes.value.data?.success) {
        const papers = papersRes.value.data.data || [];
        setExamPapersCount(papers.length);
      }
    } catch (err: any) {
      console.error('Lỗi tải dữ liệu giảng viên:', err);
      toast.error('Không thể đồng bộ dữ liệu ca coi thi');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchLecturerData();
  }, [fetchLecturerData]);

  // Lọc ca thi hôm nay hoặc đang diễn ra
  const todaySessions = useMemo(() => {
    return sessions.filter(s => s.status !== 'COMPLETED' && s.status !== 'CANCELLED');
  }, [sessions]);

  // Ca thi đang diễn ra ngay lúc này
  const liveSession = useMemo(() => {
    return sessions.find(s => s.status === 'IN_PROGRESS' || s.status === 'CHECKING_IN') || todaySessions[0] || null;
  }, [sessions, todaySessions]);

  // Ca thi cần rà soát & duyệt điểm
  const pendingGradingSessions = useMemo(() => {
    return sessions.filter(
      s => s.status === 'COMPLETED' && (s.gradingStatus === 'AUTO_GRADED' || s.gradingStatus === 'REVIEWING' || s.gradingStatus === 'NOT_GRADED')
    );
  }, [sessions]);

  return (
    <div className="space-y-6 pb-12 font-sans">
      {/* ── 1. LECTURER MONOGRAPH HEADER FOLIO ── */}
      <div className="eg-hero-card p-5 lg:p-6">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-5">
          <div className="flex items-center space-x-4 sm:space-x-5">
            <div className="w-16 h-16 rounded-lg bg-[var(--color-rail)] text-white font-bold text-xl flex items-center justify-center border border-[var(--color-rule)] shrink-0">
              {user?.fullName?.charAt(0)?.toUpperCase() || 'G'}
            </div>

            <div>
              <div className="flex items-center space-x-2.5 flex-wrap gap-y-1">
                <h1 className="text-xl lg:text-2xl font-bold tracking-tight text-[var(--color-ink)]">
                  {user?.fullName || 'Giảng viên / Giám thị'}
                </h1>
                <span className="eg-state-cell eg-state-cell--accent">
                  Cán bộ Khảo thí
                </span>
              </div>
              <p className="text-xs text-[var(--color-muted)] mt-1 font-mono">
                <span className="font-semibold text-[var(--color-ink-2)]">{user?.email}</span>
                {user?.department && <span> · Bộ môn: {user.department}</span>}
              </p>

              <div className="mt-2.5 flex items-center space-x-2">
                <span className="eg-state-cell eg-state-cell--safe">
                  <span className="w-1.5 h-1.5 rounded-full bg-current" />
                  Sẵn sàng coi thi &amp; giám sát 3D
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-stretch gap-3 w-full lg:w-auto">
            <div className="flex-1 lg:flex-none px-4 py-3 eg-cyber-card eg-folio-accent text-center min-w-[115px] flex flex-col justify-center">
              <div className="text-[11px] font-semibold text-[var(--color-muted)] uppercase whitespace-nowrap">Ca coi thi</div>
              <div className="text-xl font-bold text-[var(--color-electric)] mt-0.5 font-mono tabular-nums">
                {todaySessions.length}
              </div>
            </div>

            <div className="flex-1 lg:flex-none px-4 py-3 eg-cyber-card eg-folio-amber text-center min-w-[115px] flex flex-col justify-center">
              <div className="text-[11px] font-semibold text-[var(--color-muted)] uppercase whitespace-nowrap">Chờ duyệt</div>
              <div className="text-xl font-bold text-[var(--color-ink)] mt-0.5 font-mono tabular-nums">
                {pendingGradingSessions.length}
              </div>
            </div>

            <button
              type="button"
              onClick={fetchLecturerData}
              disabled={loading}
              aria-label="Đồng bộ dữ liệu ca coi thi"
              title="Đồng bộ dữ liệu"
              className="min-w-[40px] min-h-[40px] p-2.5 eg-glass-pill transition cursor-pointer self-center"
            >
              <RefreshCw className={`w-4 h-4 text-[var(--color-electric)] ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* ── 2. LIVE PROCTORING DIRECT ACTION FOLIO ── */}
      {liveSession ? (
        <div className="eg-hero-card p-6 lg:p-7">
          <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
            <div className="space-y-2 flex-1">
              <span className="eg-state-cell eg-state-cell--safe">
                <Eye className="w-3.5 h-3.5" />
                <span>Phòng giám thị 3D sẵn sàng</span>
              </span>
              <h2 className="text-xl lg:text-2xl font-bold text-[var(--color-ink)]">
                {liveSession.title}
              </h2>
              <div className="flex flex-wrap gap-4 text-xs font-medium text-[var(--color-ink-2)] pt-1">
                <span className="flex items-center font-mono"><Calendar className="w-3.5 h-3.5 mr-1 text-[var(--color-electric)]" /> {liveSession.code}</span>
                <span className="flex items-center"><Building2 className="w-3.5 h-3.5 mr-1 text-[var(--color-electric)]" /> {liveSession.room?.name || 'Chưa xếp phòng'}</span>
                <span className="flex items-center font-mono tabular-nums"><Clock className="w-3.5 h-3.5 mr-1 text-[var(--color-electric)]" /> {liveSession.durationMinutes || 60} phút</span>
                <span className="flex items-center font-semibold text-[var(--color-electric)]">
                  Môn: {liveSession.subject?.name || 'Chưa cập nhật môn học'}
                </span>
              </div>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => navigate(`/live-proctor/${liveSession._id}`)}
                  className="w-full sm:w-auto min-h-[42px] px-6 py-2.5 eg-btn-gradient font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Eye className="w-4 h-4" />
                  <span>Vào phòng giám thị 3D</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="w-full sm:w-56 lg:w-64 shrink-0 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
              <img
                src="/illustrations/lecturer-proctor-3d.jpg"
                alt="Minh họa phòng giám thị máy tính 3D ExamGuard AI"
                className="w-full aspect-[16/10] object-cover dark:brightness-90 dark:contrast-105"
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="eg-hero-card p-6 lg:p-7 flex flex-col sm:flex-row items-center justify-between gap-6">
          <div className="space-y-2 flex-1">
            <span className="eg-state-cell eg-state-cell--accent">
              <Eye className="w-3.5 h-3.5" />
              <span>Trạng thái trực coi thi</span>
            </span>
            <h2 className="text-lg lg:text-xl font-bold text-[var(--color-ink)]">
              Hiện chưa có ca thi đang diễn ra
            </h2>
            <p className="text-xs text-[var(--color-muted)] max-w-xl leading-relaxed">
              Khi có ca thi mở, giảng viên có thể giám sát trực tiếp phòng máy 3D, tạm dừng cảnh báo AI khi kiểm tra tại bàn và duyệt điểm rọc phách.
            </p>
            <div className="pt-1 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => navigate('/live-proctor')}
                className="px-4 py-2 eg-btn-gradient rounded-lg text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Mở phòng giám thị 3D</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('/exam-sessions')}
                className="px-4 py-2 eg-glass-pill rounded-lg text-xs inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Xem lịch &amp; ca thi</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="w-full sm:w-56 lg:w-64 shrink-0 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
            <img
              src="/illustrations/lecturer-proctor-3d.jpg"
              alt="Minh họa phòng thi 3D sẵn sàng vận hành"
              className="w-full aspect-[16/10] object-cover dark:brightness-90 dark:contrast-105"
            />
          </div>
        </div>
      )}

      {/* ── 3. PENDING GRADING & ASSIGNED SESSIONS ── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="eg-cyber-card p-6 space-y-4">
          <div className="flex items-center justify-between border-b pb-3 border-[var(--color-rule)]">
            <div className="flex items-center space-x-2">
              <FileCheck2 className="w-5 h-5 text-[var(--color-electric)]" />
              <h3 className="font-bold text-sm text-[var(--color-ink)]">
                Chờ duyệt điểm ({pendingGradingSessions.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={() => navigate('/grading-review')}
              className="text-xs font-semibold text-[var(--color-electric)] hover:underline flex items-center space-x-1 cursor-pointer"
            >
              <span>Xem tất cả</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-3">
            {pendingGradingSessions.length === 0 ? (
              <div className="py-6 flex flex-col items-center text-center space-y-3">
                <div className="w-40 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
                  <img
                    src="/illustrations/lecturer-blind-grading.jpg"
                    alt="Minh họa túi bài rọc phách đã được rà soát"
                    loading="lazy"
                    className="w-full aspect-[4/3] object-cover dark:brightness-90 dark:contrast-105"
                  />
                </div>
                <p className="text-xs text-[var(--color-muted)] max-w-xs">
                  Không có ca thi nào đang chờ duyệt điểm. Tất cả bài thi đã được phê duyệt.
                </p>
              </div>
            ) : (
              pendingGradingSessions.slice(0, 4).map((s) => (
                <div
                  key={s._id}
                  className="p-4 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] transition flex items-center justify-between hover:border-[var(--color-electric)]"
                >
                  <div>
                    <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-[var(--color-paper-2)] text-[var(--color-electric)] border border-[var(--color-rule)]">
                      {s.code}
                    </span>
                    <h4 className="font-bold text-xs text-[var(--color-ink)] mt-1.5 line-clamp-1">
                      {s.title}
                    </h4>
                    <p className="text-[11px] text-[var(--color-muted)] mt-0.5 font-medium">
                      {s.subject?.name || 'Chưa cập nhật môn học'} · {s.room?.name || 'Chưa xếp phòng'}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => navigate(`/grading-review/${s._id}`)}
                    className="px-3.5 py-1.5 eg-glass-pill text-xs font-semibold flex items-center space-x-1 shrink-0 ml-3 cursor-pointer"
                  >
                    <FileCheck2 className="w-3.5 h-3.5 text-[var(--color-electric)]" />
                    <span>Duyệt điểm</span>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="eg-cyber-card p-6 space-y-4">
          <div className="flex items-center justify-between border-b pb-3 border-[var(--color-rule)]">
            <div className="flex items-center space-x-2">
              <Calendar className="w-5 h-5 text-[var(--color-electric)]" />
              <h3 className="font-bold text-sm text-[var(--color-ink)]">
                Lịch coi thi ({todaySessions.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={() => navigate('/exam-sessions')}
              className="text-xs font-semibold text-[var(--color-electric)] hover:underline flex items-center space-x-1 cursor-pointer"
            >
              <span>Xem lịch biểu</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-3">
            {todaySessions.length === 0 ? (
              <div className="py-6 flex flex-col items-center text-center space-y-3">
                <div className="w-40 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
                  <img
                    src="/illustrations/student-schedule-empty.jpg"
                    alt="Minh họa lịch coi thi hiện đang trống"
                    loading="lazy"
                    className="w-full aspect-[4/3] object-cover dark:brightness-90 dark:contrast-105"
                  />
                </div>
                <p className="text-xs text-[var(--color-muted)] max-w-xs">
                  Hiện tại không có ca coi thi nào trong lịch trực.
                </p>
              </div>
            ) : (
              todaySessions.slice(0, 4).map((s) => (
                <div
                  key={s._id}
                  className="p-4 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] transition flex items-center justify-between hover:border-[var(--color-electric)]"
                >
                  <div>
                    <div className="flex items-center space-x-2">
                      <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-[var(--color-paper-2)] text-[var(--color-electric)] border border-[var(--color-rule)]">
                        {s.code}
                      </span>
                      <span className="text-[11px] font-bold text-[var(--color-muted)] font-mono tabular-nums">
                        {new Date(s.startTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <h4 className="font-bold text-xs text-[var(--color-ink)] mt-1.5 line-clamp-1">
                      {s.title}
                    </h4>
                    <p className="text-[11px] text-[var(--color-muted)] mt-0.5">
                      {s.room?.name || 'Chưa xếp phòng'} · {s.durationMinutes || 60} phút
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => navigate(`/live-proctor/${s._id}`)}
                    className="px-3.5 py-1.5 eg-glass-pill text-xs font-semibold transition flex items-center space-x-1 shrink-0 ml-3 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Phòng 3D</span>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* ── 4. QUICK ACTION FOLIOS ── */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
        <button
          type="button"
          onClick={() => navigate('/exam-papers')}
          className="text-left eg-cyber-card overflow-hidden flex flex-col cursor-pointer hover:border-[var(--color-electric)] focus-visible:outline-2 focus-visible:outline-[var(--color-focus)] group"
        >
          <div className="bg-[#f7f6f2] dark:bg-[#22262e] border-b border-[var(--color-rule)] overflow-hidden">
            <img
              src="/illustrations/lecturer-exam-bank.jpg"
              alt="Minh họa tập đề thi và học liệu biên soạn"
              loading="lazy"
              className="w-full aspect-[16/9] object-cover dark:brightness-90 dark:contrast-105 group-hover:scale-[1.02] transition-transform duration-200"
            />
          </div>
          <div className="p-5 flex-1 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 mb-1.5">
                <BookOpen className="w-4 h-4 text-[var(--color-electric)]" />
                <h4 className="font-bold text-sm text-[var(--color-ink)]">Ngân hàng đề</h4>
              </div>
              <p className="text-xs text-[var(--color-muted)]">
                Soạn đề trắc nghiệm, tự luận hoặc nhập file Word/PDF.
              </p>
            </div>
            <div className="mt-3 text-xs font-semibold text-[var(--color-electric)] flex items-center space-x-1 tabular-nums">
              <span>{examPapersCount} đề thi đã tạo</span>
              <ChevronRight className="w-3 h-3" />
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/live-proctor')}
          className="text-left eg-cyber-card overflow-hidden flex flex-col cursor-pointer hover:border-[var(--color-electric)] focus-visible:outline-2 focus-visible:outline-[var(--color-focus)] group"
        >
          <div className="bg-[#f7f6f2] dark:bg-[#22262e] border-b border-[var(--color-rule)] overflow-hidden">
            <img
              src="/illustrations/lecturer-proctor-3d.jpg"
              alt="Minh họa phòng máy giám thị 3D"
              loading="lazy"
              className="w-full aspect-[16/9] object-cover dark:brightness-90 dark:contrast-105 group-hover:scale-[1.02] transition-transform duration-200"
            />
          </div>
          <div className="p-5 flex-1 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 mb-1.5">
                <Eye className="w-4 h-4 text-[var(--color-electric)]" />
                <h4 className="font-bold text-sm text-[var(--color-ink)]">Giám thị 3D</h4>
              </div>
              <p className="text-xs text-[var(--color-muted)]">
                Theo dõi phòng thi 3D, bù giờ và tạm dừng AI khi hỗ trợ.
              </p>
            </div>
            <div className="mt-3 text-xs font-semibold text-[var(--color-electric)] flex items-center space-x-1">
              <span>Mở phòng 3D</span>
              <ChevronRight className="w-3 h-3" />
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/exam/result?view=lecturer')}
          className="text-left eg-cyber-card overflow-hidden flex flex-col cursor-pointer hover:border-[var(--color-electric)] focus-visible:outline-2 focus-visible:outline-[var(--color-focus)] group"
        >
          <div className="bg-[#f7f6f2] dark:bg-[#22262e] border-b border-[var(--color-rule)] overflow-hidden">
            <img
              src="/illustrations/lecturer-blind-grading.jpg"
              alt="Minh họa rà soát điểm và phổ điểm ca thi"
              loading="lazy"
              className="w-full aspect-[16/9] object-cover dark:brightness-90 dark:contrast-105 group-hover:scale-[1.02] transition-transform duration-200"
            />
          </div>
          <div className="p-5 flex-1 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 mb-1.5">
                <Award className="w-4 h-4 text-[var(--color-electric)]" />
                <h4 className="font-bold text-sm text-[var(--color-ink)]">Bảng điểm &amp; phổ điểm</h4>
              </div>
              <p className="text-xs text-[var(--color-muted)]">
                Xem phổ điểm ca thi, thống kê câu hỏi và xuất Excel.
              </p>
            </div>
            <div className="mt-3 text-xs font-semibold text-[var(--color-electric)] flex items-center space-x-1">
              <span>Tra cứu phổ điểm</span>
              <ChevronRight className="w-3 h-3" />
            </div>
          </div>
        </button>
      </div>
    </div>
  );
}
