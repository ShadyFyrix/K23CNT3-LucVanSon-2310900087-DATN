import { matchesExam, roomSchedule } from '../roomSchedule';
import React, { useState, useMemo } from 'react';
import {
  ShieldCheck,
  Calendar,
  Clock,
  User,
  ArrowRight,
  CheckCircle2,
  RefreshCw,
  LogOut,
  Sun,
  Moon,
  ScanFace,
  LayoutGrid,
  Eye,
  AlertCircle,
  HelpCircle,
  Hourglass
} from 'lucide-react';
import { useTheme } from '../../../context/ThemeContext';
import type { StudentSessionItem } from '../types';

interface ExamWaitingLobbyProps {
  studentProfile: {
    id?: string;
    name?: string;
    fullName?: string;
    studentCode?: string;
    className?: string;
    departmentName?: string;
  };
  sessions: StudentSessionItem[];
  offset: number;
  remembered: string | null;
  isLoading: boolean;
  onSelectSession: (sessionItem: StudentSessionItem) => void;
  onRefresh: () => void;
  onBackToPortal: () => void;
}

export const ExamWaitingLobby: React.FC<ExamWaitingLobbyProps> = ({
  studentProfile,
  sessions: items,
  offset,
  remembered,
  isLoading,
  onSelectSession,
  onRefresh,
  onBackToPortal
}) => {
  const { isDark, toggleTheme } = useTheme();
  const [filterTab, setFilterTab] = useState<'ALL' | 'ACTIVE_UPCOMING' | 'ENDED'>('ALL');

  const [query, setQuery] = useState('');
  const [clock, setClock] = useState(Date.now);
  React.useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const sessions = useMemo(() => roomSchedule(items, remembered, clock + offset), [items, remembered, clock, offset]);
  const activeSession = sessions.find(s => !s.isEnded && s.status !== 'SUSPENDED');
  const filteredSessions = sessions.filter(item => {
    if (filterTab === 'ACTIVE_UPCOMING' && item.isEnded) return false;
    if (filterTab === 'ENDED' && !item.isEnded) return false;
    const s = item.session;
    return matchesExam(query, [s.code, s.title, s.subjectName, s.roomName, item.candidateCode,
      new Date(s.startTime).toLocaleDateString('vi-VN')]);
  });

  const activeCount = sessions.filter(s => s.isHappening).length;
  const upcomingCount = sessions.filter(s => s.isUpcoming).length;
  const endedCount = sessions.filter(s => s.isEnded || s.status === 'SUBMITTED').length;

  return (
    <div className="min-h-screen flex flex-col justify-between font-sans relative overflow-x-hidden transition-colors duration-200 bg-[var(--color-paper)] text-[var(--color-ink)]">
      {/* ── TOP HEADER ── */}
      <header className="sticky top-0 z-30 px-4 sm:px-6 py-3 border-b bg-[var(--color-paper-2)] border-[var(--color-rule)] transition-colors">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
          {/* Logo & Brand */}
          <div className="flex items-center space-x-3 min-w-0">
            <div className="p-2 rounded-lg bg-[var(--color-rail)] text-white border border-white/15 shrink-0">
              <ShieldCheck className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base sm:text-lg font-bold tracking-tight text-[var(--color-ink)]">
                  EXAMGUARD <span className="text-[var(--color-electric)]">AI</span>
                </h1>
                <span className="eg-state-cell eg-state-cell--accent">
                  Phòng chờ vào thi
                </span>
              </div>
              <p className="text-xs text-[var(--color-muted)] hidden sm:block truncate">
                Trường Đại học Nguyễn Trãi · Xác thực Sinh trắc học An toàn
              </p>
            </div>
          </div>

          {/* Student Info & Utility Actions */}
          <div className="flex items-center space-x-2 shrink-0">
            <div className="hidden md:flex items-center space-x-2.5 px-3 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper-3)] text-xs">
              <div className="w-6 h-6 rounded-md bg-[var(--color-electric)]/12 text-[var(--color-electric)] flex items-center justify-center font-bold text-[11px]">
                <User className="w-3.5 h-3.5" />
              </div>
              <div>
                <span className="font-bold text-[var(--color-ink)] block text-xs leading-tight">
                  {studentProfile.name || studentProfile.fullName || 'Sinh viên'}
                </span>
                <span className="text-[11px] text-[var(--color-muted)] font-mono">
                  {studentProfile.studentCode ? `MSSV: ${studentProfile.studentCode}` : 'Thí sinh'}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              title="Làm mới danh sách ca thi"
              aria-label="Làm mới danh sách ca thi"
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg eg-glass-pill cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-[var(--color-electric)]' : ''}`} />
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              title={isDark ? 'Chuyển sang chế độ Sáng' : 'Chuyển sang chế độ Tối'}
              aria-label={isDark ? 'Chuyển sang chế độ Sáng' : 'Chuyển sang chế độ Tối'}
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg eg-glass-pill cursor-pointer"
            >
              {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-[var(--color-ink-2)]" />}
            </button>

            <button
              type="button"
              onClick={onBackToPortal}
              className="min-h-[38px] flex items-center space-x-1.5 px-3 py-1.5 rounded-lg eg-glass-pill text-xs cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 rotate-180" />
              <span className="hidden sm:inline">Cổng sinh viên</span>
            </button>
          </div>
        </div>
      </header>

      {/* ── MAIN CONTENT CONTAINER ── */}
      <main className="max-w-6xl mx-auto w-full px-4 sm:px-6 py-6 sm:py-8 flex-1 space-y-6 sm:space-y-8 relative z-10">

        {/* HERO CARD: CA THI ĐANG MỞ */}
        {activeSession ? (
          <div className="eg-hero-card p-6 sm:p-7">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="space-y-3 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="eg-state-cell eg-state-cell--safe uppercase">
                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                    <span>{activeSession.isHappening ? 'Đang trong giờ thi' : activeSession.waiting ? 'Đang chờ phát đề' : activeSession.isGateOpen ? 'Phòng chờ đã mở' : 'Ca thi tiếp theo'}</span>
                  </span>
                  <span className="text-xs px-2.5 py-0.5 rounded-lg font-mono bg-[var(--color-paper)] text-[var(--color-ink-2)] border border-[var(--color-rule)]">
                    Mã ca: {activeSession.session.code}
                  </span>
                </div>

                <h2 className="text-xl sm:text-2xl font-bold text-[var(--color-ink)] tracking-tight">
                  {activeSession.session.title}
                </h2>

                <div className="flex flex-wrap items-center gap-y-2 gap-x-4 text-xs sm:text-sm text-[var(--color-ink-2)]">
                  <div className="flex items-center space-x-1.5">
                    <Calendar className="w-4 h-4 text-[var(--color-electric)]" />
                    <span>Học phần: <b className="text-[var(--color-ink)]">{activeSession.session.subjectName || activeSession.session.title}</b></span>
                  </div>
                  <span aria-hidden="true">•</span>
                  <div className="flex items-center space-x-1.5">
                    <LayoutGrid className="w-4 h-4 text-[var(--color-electric)]" />
                    <span>Phòng máy: <b className="text-[var(--color-electric)] font-mono">{activeSession.session.roomName}</b></span>
                  </div>
                  <span aria-hidden="true">•</span>
                  <div className="flex items-center space-x-1.5">
                    <Clock className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                    <span>Thời lượng: <b className="text-[var(--color-ink)] font-mono">{activeSession.session.durationMinutes} phút</b></span>
                  </div>
                </div>

                <div className="inline-flex flex-wrap items-center gap-3 p-2.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs">
                  <span className="text-[var(--color-muted)]">
                    Số báo danh: <b className="text-[var(--color-electric)] font-mono">{activeSession.candidateCode}</b>
                  </span>
                  <span className="text-[var(--color-rule-strong)]">|</span>
                  <span className="text-[var(--color-muted)]">
                    Chỗ ngồi: <b className="text-[var(--color-ink)] font-mono">Dãy H{activeSession.seatRow} - Cột C{activeSession.seatCol}</b>
                  </span>
                  {activeSession.seatPin && (
                    <>
                      <span className="text-[var(--color-rule-strong)]">|</span>
                      <span className="text-[var(--color-muted)]">
                        Mã PIN: <b className="text-amber-700 dark:text-amber-400 font-mono">{activeSession.seatPin}</b>
                      </span>
                    </>
                  )}
                </div>

                <div className="pt-1 flex flex-col sm:flex-row sm:items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onSelectSession(activeSession)}
                    className="min-h-[44px] py-2.5 px-6 eg-btn-gradient text-xs sm:text-sm uppercase tracking-wider rounded-lg flex items-center justify-center space-x-2 group cursor-pointer"
                  >
                    <ScanFace className="w-4 h-4" />
                    <span>{activeSession.waiting ? 'Quay lại phòng thi' : activeSession.isUpcoming ? 'Xem phòng chờ' : 'Điểm danh & vào thi'}</span>
                    <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                  </button>
                  <p className="text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                    {new Date(activeSession.session.startTime).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}
                    {activeSession.isUpcoming && ` · Phát đề sau ${Math.floor(activeSession.countdownSeconds / 60)} phút ${activeSession.countdownSeconds % 60}s`}
                  </p>
                </div>
              </div>

              <div className="w-full lg:w-64 shrink-0 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
                <img
                  src="/illustrations/student-exam-hero.jpg"
                  alt="Minh họa sinh viên xác thực khuôn mặt chuẩn bị vào thi"
                  className="w-full aspect-[16/10] object-cover dark:brightness-90 dark:contrast-105"
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="eg-hero-card p-6 sm:p-7 flex flex-col md:flex-row items-center justify-between gap-6">
            <div className="space-y-2 text-center md:text-left flex-1">
              <div className="eg-state-cell eg-state-cell--accent mx-auto md:mx-0">
                <Clock className="w-3.5 h-3.5" />
                <span>Trạng thái phòng chờ</span>
              </div>
              <h2 className="text-lg font-bold text-[var(--color-ink)]">
                Hiện tại chưa có ca thi nào đang trong giờ làm bài
              </h2>
              <p className="text-xs text-[var(--color-muted)] max-w-xl leading-relaxed">
                Vui lòng theo dõi danh sách các ca thi sắp diễn ra bên dưới. Khi đến giờ mở phòng thi, nút xác thực khuôn mặt sẽ tự động kích hoạt.
              </p>
            </div>
            <div className="w-48 shrink-0 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
              <img
                src="/illustrations/student-schedule-empty.jpg"
                alt="Minh họa bàn học chuẩn bị chờ giờ mở phòng thi"
                className="w-full aspect-[4/3] object-cover dark:brightness-90 dark:contrast-105"
              />
            </div>
          </div>
        )}

        {/* ── SECTION: DANH SÁCH CA THI ── */}
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row flex-wrap sm:items-center justify-between gap-3 pb-2 border-b border-[var(--color-rule)]">
            <div>
              <h3 className="text-base sm:text-lg font-bold text-[var(--color-ink)] flex items-center space-x-2">
                <Calendar className="w-5 h-5 text-[var(--color-electric)]" />
                <span>Danh sách ca thi của bạn</span>
                <span className="eg-state-cell eg-state-cell--accent font-mono">
                  {sessions.length} ca thi
                </span>
              </h3>
              <p className="text-xs text-[var(--color-muted)] mt-0.5">
                Các môn thi được hội đồng khảo thí xếp lịch cho học kỳ hiện tại
              </p>
            </div>

            <input type="search" aria-label="Tìm ca thi" value={query} onChange={e => setQuery(e.target.value)}
              placeholder="Tìm môn, phòng, mã ca, SBD, ngày…"
              className="min-w-0 w-full sm:w-64 px-3 py-2 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-sm text-[var(--color-ink)]" />
            {/* Filter Tabs */}
            <div className="eg-tab-bar self-start sm:self-auto text-xs">
              <button
                type="button"
                onClick={() => setFilterTab('ALL')}
                className={`eg-tab-item px-3 py-1.5 cursor-pointer ${
                  filterTab === 'ALL' ? 'active' : ''
                }`}
              >
                Tất cả ({sessions.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterTab('ACTIVE_UPCOMING')}
                className={`eg-tab-item px-3 py-1.5 flex items-center space-x-1.5 cursor-pointer ${
                  filterTab === 'ACTIVE_UPCOMING' ? 'active' : ''
                }`}
              >
                <span>Chưa thi ({activeCount + upcomingCount})</span>
                {activeCount > 0 && (
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setFilterTab('ENDED')}
                className={`eg-tab-item px-3 py-1.5 cursor-pointer ${
                  filterTab === 'ENDED' ? 'active' : ''
                }`}
              >
                Đã thi ({endedCount})
              </button>
            </div>
          </div>

          {filteredSessions.length === 0 ? (
            <div className="eg-cyber-card py-10 px-6 flex flex-col items-center text-center space-y-3">
              <div className="w-40 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
                <img
                  src="/illustrations/student-schedule-empty.jpg"
                  alt="Minh họa chưa có ca thi trong danh mục"
                  loading="lazy"
                  className="w-full aspect-[4/3] object-cover dark:brightness-90 dark:contrast-105"
                />
              </div>
              <p className="text-sm font-bold text-[var(--color-ink)]">
                {query.trim() ? 'Không tìm thấy ca thi phù hợp' : 'Không có ca thi nào trong danh mục này'}
              </p>
              <p className="text-xs text-[var(--color-muted)]">
                {query.trim() ? 'Thử mã ca, tên môn hoặc tên phòng khác.' : 'Hãy liên hệ với Cán bộ Khảo thí nếu bạn chưa được xếp lịch thi.'}
              </p>
              {(query.trim() || filterTab !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setFilterTab('ALL');
                  }}
                  className="mt-1 px-4 py-2 rounded-xl text-xs font-bold text-[var(--color-electric)] bg-[var(--color-electric)]/10 border border-[var(--color-electric)]/30 hover:bg-[var(--color-electric)]/15 transition-colors cursor-pointer"
                >
                  Xóa bộ lọc
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredSessions.map((item) => {
                const s = item.session;
                const isOpening = item.isHappening;
                const isWaiting = item.isUpcoming;
                const isFinished = item.isEnded || item.status === 'SUBMITTED';

                return (
                  <div
                    key={item.id}
                    className={`eg-cyber-card p-5 transition-colors flex flex-col justify-between ${
                      isOpening ? 'eg-folio-emerald' : isWaiting ? 'eg-folio-accent' : ''
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-mono text-[var(--color-electric)] font-semibold">
                          {s.code}
                        </span>
                        <div>
                          {isOpening ? (
                            <span className="eg-state-cell eg-state-cell--safe uppercase">
                              <span className="w-1.5 h-1.5 rounded-full bg-current" />
                              <span>Đang mở ca</span>
                            </span>
                          ) : isWaiting ? (
                            <span className="eg-state-cell eg-state-cell--accent">
                              <Hourglass className="w-3 h-3" />
                              <span>Sắp diễn ra</span>
                            </span>
                          ) : (
                            <span className="eg-state-cell bg-[var(--color-paper-3)] text-[var(--color-ink-2)] border-[var(--color-rule)]">
                              Đã kết thúc / Đã nộp
                            </span>
                          )}
                        </div>
                      </div>

                      <div>
                        <h4 className="text-base font-bold text-[var(--color-ink)] leading-snug">
                          {s.title}
                        </h4>
                        <p className="text-xs text-[var(--color-muted)] mt-0.5">
                          {s.subjectName || 'Học phần Khảo thí'}
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                        <div className="p-2.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] space-y-0.5">
                          <span className="text-[11px] text-[var(--color-muted)] block">Khung giờ thi:</span>
                          <span className="font-mono tabular-nums text-[var(--color-ink)] font-bold block">
                            {new Date(s.startTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                            {' - '}
                            {new Date(s.endTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          <span className="text-[11px] text-[var(--color-muted)] font-mono">
                            {new Date(s.startTime).toLocaleDateString('vi-VN')} ({s.durationMinutes} phút)
                          </span>
                        </div>

                        <div className="p-2.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] space-y-0.5">
                          <span className="text-[11px] text-[var(--color-muted)] block">Địa điểm &amp; SBD:</span>
                          <span className="font-bold text-[var(--color-electric)] block truncate">
                            {s.roomName}
                          </span>
                          <span className="text-[11px] text-[var(--color-ink-2)] font-mono block">
                            SBD: <b className="text-[var(--color-ink)]">{item.candidateCode}</b> · Bàn H{item.seatRow}-C{item.seatCol}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="pt-4 mt-3 border-t border-slate-200 dark:border-slate-800/60 flex items-center justify-between gap-2">
                      <div className="text-xs text-slate-600 dark:text-slate-400">
                        {isWaiting && (
                          <div className="space-y-0.5">
                            <span className="text-amber-700 dark:text-amber-400 font-mono tabular-nums text-xs font-semibold flex items-center space-x-1">
                              <Clock className="w-3.5 h-3.5" />
                              <span>
                                Phát đề sau: {Math.floor(item.countdownSeconds / 60)} phút {item.countdownSeconds % 60}s
                              </span>
                            </span>
                            {item.openEntryAt && item.enableEarlyEntryLimit !== false && (
                              <span className="block text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                                {item.isGateOpen
                                  ? `Cổng vào thi đã mở (trước ${item.earlyCheckInMinutes ?? 30}p)`
                                  : `Mở phòng lúc ${new Date(item.openEntryAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} (trước ${item.earlyCheckInMinutes ?? 30}p)`}
                              </span>
                            )}
                          </div>
                        )}
                        {isOpening && (
                          <span className="text-emerald-700 dark:text-emerald-400 text-xs font-semibold flex items-center space-x-1">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Sẵn sàng điểm danh</span>
                          </span>
                        )}
                        {isFinished && (
                          <span className="text-slate-600 dark:text-slate-400 text-xs">
                            {item.officialScore !== null && item.officialScore !== undefined ? (
                              <span>Điểm số: <b className="text-emerald-700 dark:text-emerald-400 font-mono font-bold">{item.officialScore}/10đ</b></span>
                            ) : (
                              <span>Đã niêm phong bài làm</span>
                            )}
                          </span>
                        )}
                      </div>

                      <div>
                        {isOpening ? (
                          <button
                            type="button"
                            onClick={() => onSelectSession(item)}
                            className="min-h-[38px] py-2 px-3.5 bg-emerald-700 hover:bg-emerald-600 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center space-x-1.5 cursor-pointer"
                          >
                            <ScanFace className="w-3.5 h-3.5" />
                            <span>Điểm danh &amp; vào thi</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        ) : isWaiting ? (
                          <button
                            type="button"
                            onClick={() => onSelectSession(item)}
                            className="min-h-[38px] py-2 px-3.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-semibold text-xs rounded-xl transition flex items-center space-x-1.5 cursor-pointer"
                          >
                            <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                            <span>Xem phòng chờ</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onSelectSession(item)}
                            className="min-h-[38px] py-2 px-3 bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-xs font-medium rounded-xl transition flex items-center space-x-1.5 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Trạng thái bài</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* ── QUY TRÌNH 3 BƯỚC ── */}
        <div className="rounded-2xl p-5 sm:p-6 border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 space-y-3 shadow-xs">
          <div className="flex items-center space-x-2 text-slate-900 dark:text-slate-100 font-bold text-sm">
            <HelpCircle className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Quy trình 3 bước tham gia phòng thi</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800/80 space-y-1">
              <div className="font-bold text-blue-700 dark:text-blue-400 flex items-center space-x-1.5">
                <span className="w-5 h-5 rounded-full bg-blue-500/15 flex items-center justify-center text-[11px] font-mono">1</span>
                <span>Chọn ca thi đang mở</span>
              </div>
              <p className="text-slate-600 dark:text-slate-400 text-xs leading-relaxed">
                Kiểm tra số báo danh và phòng máy, bấm <b>Điểm danh &amp; vào thi</b> để mở cổng điểm danh.
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800/80 space-y-1">
              <div className="font-bold text-teal-700 dark:text-teal-400 flex items-center space-x-1.5">
                <span className="w-5 h-5 rounded-full bg-teal-500/15 flex items-center justify-center text-[11px] font-mono">2</span>
                <span>Xác thực khuôn mặt</span>
              </div>
              <p className="text-slate-600 dark:text-slate-400 text-xs leading-relaxed">
                Nhìn thẳng vào camera máy tính để hệ thống đối chiếu danh tính và vị trí chỗ ngồi hợp lệ.
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800/80 space-y-1">
              <div className="font-bold text-emerald-700 dark:text-emerald-400 flex items-center space-x-1.5">
                <span className="w-5 h-5 rounded-full bg-emerald-500/15 flex items-center justify-center text-[11px] font-mono">3</span>
                <span>Làm bài thi an toàn</span>
              </div>
              <p className="text-slate-600 dark:text-slate-400 text-xs leading-relaxed">
                Đề thi mở khóa, bài làm được lưu tự động theo thời gian thực và giám sát xuyên suốt ca thi.
              </p>
            </div>
          </div>
        </div>
      </main>

      {/* ── FOOTER ── */}
      <footer className="text-center text-xs text-slate-500 dark:text-slate-400 py-4 border-t border-slate-200 dark:border-slate-800/60 relative z-10">
        ExamGuard AI · Trường Đại học Nguyễn Trãi · Phòng Chờ Khảo Thí
      </footer>
    </div>
  );
};
