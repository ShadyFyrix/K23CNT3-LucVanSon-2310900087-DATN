import React, { useState, useEffect } from 'react';
import {
  RefreshCw,
  Building2,
  BarChart3,
  ShieldCheck,
  Eye,
  FileCheck2,
  ScanFace,
  Activity,
  BookOpen,
  ChevronRight,
  Sliders,
  CalendarRange,
  Search,
  ClipboardCheck,
  Newspaper,
  GraduationCap,
  Layers
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell
} from 'recharts';
import { apiClient } from '../api/apiClient';
import { useAuth } from '../context/AuthContext';
import { Link } from 'react-router-dom';
import StudentDashboard from './dashboard/StudentDashboard';
import LecturerDashboard from './dashboard/LecturerDashboard';
import { Tabs as AceternityTabs } from '@/components/ui/tabs';

const VIOLATION_COLORS: { [key: string]: string } = {
  LOOK_AWAY: '#b45309',
  MULTIPLE_FACES: '#b91c1c',
  NO_FACE: '#c2410c',
  PHONE_DETECTED: '#991b1b',
  EARPHONE_DETECTED: '#be185d',
  SUSPICIOUS_OBJECT: '#6d28d9',
  PROCTOR_INSPECTION: '#15803d',
  SEB_INTEGRITY_BREACH: '#be123c',
  MANUAL_WARNING: '#5c5c64',
  TAB_SWITCH: '#d97706',
  COPY_PASTE: '#7c3aed',
  RIGHT_CLICK: '#64748b',
  DEVTOOLS_OPEN: '#dc2626',
  FULLSCREEN_EXIT: '#ea580c',
  HEAD_POSE_PHONE: '#991b1b',
  SUSPICIOUS_SIDE: '#d97706',
  IMPERSONATION_DETECTED: '#7f1d1d',
  POSTURE_ABSENT: '#c2410c',
  POSTURE_STANDING: '#b45309',
  POSTURE_COLLAPSE: '#e11d48',
  POSTURE_IRREGULAR_POSTURE: '#a16207',
  POSTURE_TURN_SIDE: '#ca8a04',
  POSTURE_HAND_RAISE: '#0284c7',
  POSTURE_HEAD_DOWN: '#a16207',
  BOOK_DETECTED: '#7c3aed',
  CROWDING_DETECTED: '#b91c1c',
  PROLONGED_IMMOBILITY: '#9333ea',
  FORCE_CHECKIN_OVERRIDE: '#0369a1',
  CHECKIN_LOCKED: '#be123c',
  TWIN_VERIFICATION_REQUIRED: '#0e7490',
  FACE_OCCLUDED: '#b45309',
  SPOOF_DETECTED: '#9f1239',
  EYE_GAZE_AWAY: '#d97706',
  WINDOW_BLUR: '#c2410c',
  DEVICE_CHANGED: '#dc2626',
  CAMERA_TELEMETRY_LOST: '#ea580c',
  VIRTUAL_CAMERA_DETECTED: '#be123c',
  SCREEN_SHARE_STOPPED: '#b91c1c',
  SCREEN_SHARE_NOT_FULL: '#d97706',
  UNAUTHORIZED_APP: '#be123c',
  REMOTE_CONTROL_APP_DETECTED: '#991b1b',
  PEER_MOVEMENT_IGNORED: '#475569',
  AUDIO_ANOMALY: '#6d28d9'
};

const VIOLATION_LABELS: { [key: string]: string } = {
  LOOK_AWAY: 'Quay mặt (>5s)',
  MULTIPLE_FACES: 'Nhiều khuôn mặt',
  NO_FACE: 'Rời khỏi khung hình',
  PHONE_DETECTED: 'Phát hiện điện thoại',
  EARPHONE_DETECTED: 'Phát hiện tai nghe',
  SUSPICIOUS_OBJECT: 'Vật dụng khả nghi',
  PROCTOR_INSPECTION: 'Giám thị ghé bàn (0đ)',
  SEB_INTEGRITY_BREACH: 'Vi phạm toàn vẹn SEB',
  MANUAL_WARNING: 'Cảnh báo thủ công',
  TAB_SWITCH: 'Chuyển tab trình duyệt',
  COPY_PASTE: 'Sao chép / Dán',
  RIGHT_CLICK: 'Click chuột phải',
  DEVTOOLS_OPEN: 'Mở công cụ DevTools',
  FULLSCREEN_EXIT: 'Thoát toàn màn hình',
  HEAD_POSE_PHONE: 'Cúi nhìn điện thoại',
  SUSPICIOUS_SIDE: 'Liếc nhìn sang bên',
  IMPERSONATION_DETECTED: 'Nghi vấn thi hộ',
  POSTURE_ABSENT: 'Rời khỏi vị trí ghế',
  POSTURE_STANDING: 'Đứng dậy trong giờ thi',
  POSTURE_COLLAPSE: 'Gục xuống bàn / Sự cố',
  POSTURE_IRREGULAR_POSTURE: 'Tư thế bất thường',
  POSTURE_TURN_SIDE: 'Xoay người nhìn bài',
  POSTURE_HAND_RAISE: 'Giơ tay gọi giám thị',
  POSTURE_HEAD_DOWN: 'Cúi gục đầu xuống bàn',
  BOOK_DETECTED: 'Phát hiện tài liệu / sách',
  CROWDING_DETECTED: 'Tụ tập trao đổi gần',
  PROLONGED_IMMOBILITY: 'Bất động kéo dài (>45s)',
  FORCE_CHECKIN_OVERRIDE: 'Đặc cách Check-in',
  CHECKIN_LOCKED: 'Khóa cổng Check-in',
  TWIN_VERIFICATION_REQUIRED: 'Xác nhận song sinh 2 lớp',
  FACE_OCCLUDED: 'Che mặt / Khẩu trang',
  SPOOF_DETECTED: 'Giả mạo ảnh / màn hình',
  EYE_GAZE_AWAY: 'Liếc mắt / Đảo con ngươi',
  WINDOW_BLUR: 'Mất tiêu điểm cửa sổ',
  DEVICE_CHANGED: 'Đổi thiết bị giữa giờ',
  CAMERA_TELEMETRY_LOST: 'Mất tín hiệu webcam',
  VIRTUAL_CAMERA_DETECTED: 'Phát hiện camera ảo',
  SCREEN_SHARE_STOPPED: 'Dừng chia sẻ màn hình',
  SCREEN_SHARE_NOT_FULL: 'Chia sẻ thiếu toàn màn',
  UNAUTHORIZED_APP: 'Ứng dụng ngoài danh sách',
  REMOTE_CONTROL_APP_DETECTED: 'Điều khiển từ xa / Quay MH',
  PEER_MOVEMENT_IGNORED: 'Thí sinh khác đi ngang',
  AUDIO_ANOMALY: 'Âm thanh bất thường'
};

export default function Dashboard() {
  const { hasRole } = useAuth();
  const [adminViewOverride, setAdminViewOverride] = useState<'AUTO' | 'ADMIN' | 'LECTURER' | 'STUDENT'>('AUTO');
  const [loading, setLoading] = useState(true);
  const [statsData, setStatsData] = useState<any>(null);
  const [sessionSearch, setSessionSearch] = useState('');

  const isAdmin = hasRole('admin') || hasRole('superadmin');
  const isInspector = hasRole('inspector') && !isAdmin && !hasRole('academic');
  const isStudent = hasRole('student') && !isAdmin;
  const isTeacher = hasRole('teacher') && !isAdmin && !hasRole('academic');

  const showSchool = adminViewOverride === 'ADMIN' ||
    (adminViewOverride === 'AUTO' && !isStudent && !isTeacher);
  const [days, setDays] = useState('all');
  const [refresh, setRefresh] = useState(0);
  const [syncFailed, setSyncFailed] = useState(false);

  useEffect(() => {
    if (!showSchool) return;
    const controller = new AbortController();
    const { signal } = controller;
    let pending = false;
    const load = async () => {
      if (pending || signal.aborted) return;
      pending = true;
      setLoading(true);
      try {
        const res = await apiClient.get('/dashboard/stats', { params: { days }, signal });
        if (!res.data.success) throw new Error('Dashboard unavailable');
        if (!signal.aborted) {
          setStatsData(res.data.data);
          setSyncFailed(false);
        }
      } catch {
        if (!signal.aborted) setSyncFailed(true);
      } finally {
        pending = false;
        if (!signal.aborted) setLoading(false);
      }
    };
    load();
    const timer = window.setInterval(load, 30000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [days, refresh, showSchool]);

  const summary = statsData?.summary || {};
  const recentSessions = statsData?.recentSessions || [];
  const rawBreakdown = statsData?.violationBreakdown || [];

  const chartData = rawBreakdown.map((item: any) => ({
    name: VIOLATION_LABELS[item.type] || item.type,
    count: item.count,
    color: VIOLATION_COLORS[item.type] || '#64748b'
  }));

  const filteredSessions = recentSessions.filter((s: any) => {
    if (!sessionSearch.trim()) return true;
    const q = sessionSearch.toLowerCase().trim();
    return (
      s.title?.toLowerCase().includes(q) ||
      s.code?.toLowerCase().includes(q) ||
      s.subject?.name?.toLowerCase().includes(q) ||
      s.room?.code?.toLowerCase().includes(q)
    );
  });

  const activeSession = statsData?.featuredSession;

  if (isStudent && adminViewOverride === 'AUTO') {
    return <StudentDashboard />;
  }

  if (isTeacher && adminViewOverride === 'AUTO') {
    return <LecturerDashboard />;
  }

  if (adminViewOverride === 'STUDENT') {
    return (
      <div className="space-y-4">
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-700 dark:text-amber-300 flex items-center justify-between text-xs font-semibold shadow-xs">
          <div className="flex items-center space-x-2">
            <span className="w-2 h-2 rounded-full bg-amber-500" />
            <span>Chế độ Xem trước: <strong>Cổng Sinh Viên Dự Thi</strong></span>
          </div>
          <button
            type="button"
            onClick={() => setAdminViewOverride('ADMIN')}
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold shadow-xs transition cursor-pointer"
          >
            Quay lại Khảo thí Toàn trường
          </button>
        </div>
        <StudentDashboard />
      </div>
    );
  }

  if (adminViewOverride === 'LECTURER') {
    return (
      <div className="space-y-4">
        <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/25 text-blue-700 dark:text-blue-300 flex items-center justify-between text-xs font-semibold shadow-xs">
          <div className="flex items-center space-x-2">
            <span className="w-2 h-2 rounded-full bg-blue-500" />
            <span>Chế độ Xem trước: <strong>Bàn Làm Việc Giảng Viên / Giám Thị 3D</strong></span>
          </div>
          <button
            type="button"
            onClick={() => setAdminViewOverride('ADMIN')}
            className="px-3 py-1.5 rounded-lg bg-[var(--color-accent)] hover:opacity-90 text-white text-xs font-semibold shadow-xs transition cursor-pointer"
          >
            Quay lại Khảo thí Toàn trường
          </button>
        </div>
        <LecturerDashboard />
      </div>
    );
  }

  const avgTrust =
    summary.avgTrustScore !== undefined && summary.avgTrustScore !== null
      ? summary.avgTrustScore
      : '—';

  return (
    <div className="space-y-5 w-full pb-12 font-sans">
      {/* ─── 1. MONOGRAPH HEADER BAR ─── */}
      <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 pb-4 border-b border-[var(--color-rule)]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--color-ink)]">
              Tổng quan khảo thí
            </h1>
          </div>
          <p className="text-xs text-[var(--color-muted)] mt-1">
            Theo dõi ca thi, giám sát phòng 3D và xác thực khuôn mặt toàn trường.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isInspector && (
            <AceternityTabs
              showContent={false}
              value={adminViewOverride === 'AUTO' ? 'ADMIN' : adminViewOverride}
              onValueChange={(v) => setAdminViewOverride(v as 'ADMIN' | 'LECTURER' | 'STUDENT')}
              tabs={[
                { title: 'Toàn trường', value: 'ADMIN' },
                { title: 'Giảng viên', value: 'LECTURER' },
                { title: 'Thí sinh', value: 'STUDENT' },
              ]}
            />
          )}

          <button
            type="button"
            onClick={() => setRefresh(n => n + 1)}
            disabled={loading}
            aria-label="Làm mới dữ liệu"
            title="Làm mới dữ liệu"
            className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:border-[var(--color-electric)] transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>

          {isInspector ? (
            <Link
              to="/exam-timeline"
              className="eg-btn-gradient h-9 px-4 text-xs inline-flex items-center gap-1.5"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span>Timeline &amp; Biên bản</span>
            </Link>
          ) : (
            <>
              <Link
                to="/face-kyc"
                className="eg-glass-pill h-9 px-3.5 text-xs inline-flex items-center gap-1.5"
              >
                <ScanFace className="w-3.5 h-3.5 text-[var(--color-electric)]" />
                <span>Khuôn mặt</span>
              </Link>

              <Link
                to={activeSession ? `/live-proctor/${activeSession._id}` : '/live-proctor'}
                className="eg-btn-gradient h-9 px-4 text-xs inline-flex items-center gap-1.5"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Giám thị 3D</span>
              </Link>
            </>
          )}
        </div>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--color-muted)]">
        <label className="flex items-center gap-2">
          <CalendarRange className="w-4 h-4" />
          Ngày bắt đầu ca thi (GMT+7)
          <select value={days} className="rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper-2)] px-3 py-2 font-semibold text-[var(--color-ink)]"
            onChange={e => {
              setStatsData(null);
              setSyncFailed(false);
              setSessionSearch('');
              setDays(e.target.value);
            }}>
            <option value="all">Tất cả thời gian</option>
            <option value="1">Hôm nay</option>
            <option value="7">7 ngày qua</option>
            <option value="30">30 ngày qua</option>
          </select>
        </label>
        <span role="status">
          {syncFailed && <span className="text-[var(--color-electric)]">Không thể cập nhật · </span>}
          {statsData?.syncedAt && <>Đồng bộ lúc {new Date(statsData.syncedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })} · </>}
          {loading ? 'Đang cập nhật…' : 'Tự cập nhật mỗi 30 giây'}
        </span>
      </div>

      {statsData && <>
      {/* ─── 2. TOP-RULED 4-COL KPI FOLIO ─── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="eg-cyber-card eg-folio-accent p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--color-muted)]">
            <span>Ca thi</span>
            <CalendarRange className="w-4 h-4 text-[var(--color-electric)]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[var(--color-ink)]">
              {summary.totalSessions ?? 0}
            </span>
            <span className="text-xs font-medium text-[var(--color-muted)]">ca</span>
          </div>
          <div className="mt-2">
            <span className="eg-state-cell eg-state-cell--safe font-mono tabular-nums">
              <span className="w-1.5 h-1.5 rounded-full bg-current" />
              {summary.activeSessions ?? 0} đang thi
            </span>
          </div>
        </div>

        <div className="eg-cyber-card eg-folio-emerald p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--color-muted)]">
            <span>Điểm uy tín TB</span>
            <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[var(--color-ink)]">
              {avgTrust}
            </span>
            <span className="text-xs font-mono text-[var(--color-muted)]">/100</span>
          </div>
          <div className="mt-2 text-[11px] font-medium text-[var(--color-muted)]">
            Theo lượt dự thi
          </div>
        </div>

        <div className="eg-cyber-card eg-folio-accent p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--color-muted)]">
            <span>Sinh viên đã đăng ký khuôn mặt</span>
            <ScanFace className="w-4 h-4 text-[var(--color-electric)]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[var(--color-electric)]">
              {summary.kycStudents ?? 0}/{summary.totalStudents ?? 0}
            </span>
          </div>
          <div className="mt-2 text-[11px] font-medium text-[var(--color-muted)]">
            Toàn trường hiện tại · Không theo bộ lọc
          </div>
        </div>

        <div className="eg-cyber-card eg-folio-emerald p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--color-muted)]">
            <span>Đã duyệt điểm</span>
            <FileCheck2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              {summary.approvedSessions ?? 0}
            </span>
            <span className="text-xs font-medium text-[var(--color-muted)]">ca thi</span>
          </div>
          <div className="mt-2 text-[11px] font-medium text-[var(--color-muted)]">
            Đã duyệt hoặc công bố
          </div>
        </div>
      </div>

      {/* ─── 3. ASYMMETRIC 12-COL MONOGRAPH WORKSPACE ─── */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-8 space-y-5">
          {activeSession ? (
            <div className="eg-hero-card p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`eg-state-cell font-mono uppercase ${
                      activeSession.status === 'IN_PROGRESS' ? 'eg-state-cell--danger' : 'eg-state-cell--accent'
                    }`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-current" />
                    {activeSession.status === 'IN_PROGRESS' ? 'Phòng thi trực tiếp' : 'Ca thi gần nhất'}
                  </span>
                  <span className="eg-state-cell font-mono">
                    {activeSession.room?.code || 'Chưa phân phòng'}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-[var(--color-muted)]">
                    {activeSession.code || '—'} · {activeSession.durationMinutes ?? '—'} phút
                  </span>
                </div>
                <h2 className="text-base sm:text-lg font-bold text-[var(--color-ink)] truncate">
                  {activeSession.subject?.name || activeSession.title || 'Chưa đặt tên ca thi'}
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-4 shrink-0">
                <div className="flex items-center gap-4 px-3.5 py-2 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-xs">
                  <div>
                    <span className="block text-[11px] uppercase text-[var(--color-muted)] font-semibold">Thí sinh</span>
                    <span className="font-mono font-bold tabular-nums text-[var(--color-ink)]">
                      {activeSession.candidates}
                    </span>
                  </div>
                  <div className="h-6 w-px bg-[var(--color-rule)]" />
                  <div>
                    <span className="block text-[11px] uppercase text-[var(--color-muted)] font-semibold">Đã check-in</span>
                    <span className="font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{activeSession.checkedIn}/{activeSession.candidates}</span>
                  </div>
                  <div className="h-6 w-px bg-[var(--color-rule)]" />
                  <div>
                    <span className="block text-[11px] uppercase text-[var(--color-muted)] font-semibold">Cảnh báo</span>
                    <span className="font-mono font-bold tabular-nums text-[var(--color-electric)]">
                      {activeSession.violations} lượt
                    </span>
                  </div>
                </div>

                <Link
                  to={isInspector ? `/exam-timeline/${activeSession._id}` : `/live-proctor/${activeSession._id}`}
                  className="eg-glass-pill-subtle h-9 px-4 text-xs inline-flex items-center gap-1.5 shrink-0"
                >
                  {isInspector ? (
                    <ClipboardCheck className="w-3.5 h-3.5 text-[var(--color-electric)]" />
                  ) : (
                    <Eye className="w-3.5 h-3.5 text-[var(--color-electric)]" />
                  )}
                  <span>{isInspector ? 'Xem Timeline & Biên bản' : 'Mở phòng 3D'}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          ) : (
            <div className="eg-hero-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-[var(--color-ink)]">
                  Chưa có ca thi bắt đầu trong khoảng đã chọn
                </h2>
                <p className="text-xs text-[var(--color-muted)] mt-0.5">
                  Các ca đã hủy không hiển thị tại đây.
                </p>
              </div>
              {isInspector ? (
                <Link
                  to="/exam-timeline"
                  className="eg-btn-gradient h-9 px-4 text-xs inline-flex items-center gap-1.5 shrink-0"
                >
                  <ClipboardCheck className="w-3.5 h-3.5" />
                  <span>Xem Timeline &amp; Biên bản</span>
                </Link>
              ) : (
                <Link
                  to="/exam-sessions"
                  className="eg-btn-gradient h-9 px-4 text-xs inline-flex items-center gap-1.5 shrink-0"
                >
                  <CalendarRange className="w-3.5 h-3.5" />
                  <span>Tạo ca thi</span>
                </Link>
              )}
            </div>
          )}

          {/* Sessions Matrix Table */}
          <div className="eg-cyber-card overflow-hidden">
            <div className="px-5 py-4 border-b border-[var(--color-rule)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-[var(--color-ink)] flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[var(--color-electric)]" />
                  Ca thi gần đây
                </h2>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--color-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={sessionSearch}
                    onChange={(e) => setSessionSearch(e.target.value)}
                    aria-label="Lọc mã ca thi, môn học hoặc phòng thi"
                    placeholder="Lọc mã ca, môn học..."
                    className="h-8 pl-8 pr-3 rounded-lg text-base sm:text-xs bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink)] placeholder:text-[var(--color-muted)] outline-none focus:border-[var(--color-focus)] w-44 transition-colors"
                  />
                </div>
                <Link
                  to={isInspector ? '/exam-timeline' : '/exam-sessions'}
                  className="eg-glass-pill h-8 px-3 text-xs inline-flex items-center gap-1"
                >
                  <span>{isInspector ? 'Timeline' : 'Tất cả'}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--color-paper)] text-[var(--color-muted)] font-semibold uppercase tracking-wider text-[11px] border-b border-[var(--color-rule)]">
                  <tr>
                    <th className="px-5 py-3">Môn học &amp; Mã ca</th>
                    <th className="px-4 py-3">Phòng thi</th>
                    <th className="px-4 py-3">Khung giờ</th>
                    <th className="px-4 py-3">Trạng thái</th>
                    <th className="px-5 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-rule)] text-[var(--color-ink-2)]">
                  {filteredSessions.length > 0 ? (
                    filteredSessions.map((session: any) => (
                      <tr key={session._id} className="hover:bg-[var(--color-paper)]/80 transition-colors">
                        <td className="px-5 py-3">
                          <span className="font-semibold text-[var(--color-ink)] block">
                            {session.subject?.name || session.title}
                          </span>
                          <span className="text-[11px] text-[var(--color-muted)] font-mono">
                            {session.code}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-ink)]">
                            <Building2 className="w-3.5 h-3.5 text-[var(--color-electric)]" />
                            {session.room?.code || 'Chưa xếp phòng'}
                          </span>
                          <span className="block text-[11px] text-[var(--color-muted)] font-mono">
                            {session.room?.capacity ? `${session.room.capacity} máy` : '—'}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className="block font-mono tabular-nums font-medium text-[var(--color-ink)]">
                            <span className="block text-[11px] text-[var(--color-muted)]">{new Date(session.startTime).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</span>
                            {new Date(session.startTime).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' })} – {new Date(session.endTime).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' })}
                          </span>
                          <span className="text-[11px] text-[var(--color-muted)] font-mono tabular-nums">{session.durationMinutes} phút</span>
                        </td>
                        <td className="px-4 py-3">
                          {session.status === 'IN_PROGRESS' ? (
                            <span className="eg-state-cell eg-state-cell--safe">
                              <span className="w-1.5 h-1.5 rounded-full bg-current" />
                              Đang thi
                            </span>
                          ) : session.status === 'COMPLETED' ? (
                            <span className="eg-state-cell">
                              Đã kết thúc
                            </span>
                          ) : (
                            <span className="eg-state-cell eg-state-cell--accent">
                              {session.status === 'CHECKING_IN' ? 'Đang check-in' : 'Chưa bắt đầu'}
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-3 text-right whitespace-nowrap space-x-1.5">
                          {isInspector ? (
                            <Link
                              to={`/exam-timeline/${session._id}`}
                              className="eg-glass-pill px-2.5 py-1 rounded-md font-semibold text-[11px] inline-flex items-center gap-1"
                            >
                              <ClipboardCheck className="w-3 h-3 text-[var(--color-electric)]" />
                              <span>Timeline &amp; Biên bản</span>
                            </Link>
                          ) : (
                            <>
                              <Link
                                to={`/live-proctor/${session._id}`}
                                className="eg-glass-pill px-2.5 py-1 rounded-md font-semibold text-[11px] inline-flex items-center gap-1"
                              >
                                <Eye className="w-3 h-3 text-[var(--color-electric)]" />
                                <span>Giám thị</span>
                              </Link>
                              <Link
                                to={`/grading-review/${session._id}`}
                                className="eg-glass-pill px-2.5 py-1 rounded-md font-semibold text-[11px] inline-flex items-center"
                              >
                                Duyệt điểm
                              </Link>
                            </>
                          )}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={5} className="px-5 py-10 text-center text-[var(--color-muted)]">
                        Không có ca thi phù hợp.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* RIGHT 4 COLS: QUICK ACCESS + AI ANOMALY CHART */}
        <div className="xl:col-span-4 space-y-5">
          <div className="eg-cyber-card p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--color-muted)]">
                Truy cập nhanh
              </h2>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-2 gap-2">
              {(isInspector
                ? [
                    { label: 'Timeline & Biên bản', path: '/exam-timeline', icon: ClipboardCheck },
                    { label: 'Bản tin', path: '/newsfeed', icon: Newspaper },
                    { label: 'Cổng cá nhân', path: '/student', icon: GraduationCap },
                  ]
                : [
                    { label: 'Lịch & Ca thi', path: '/exam-sessions', icon: CalendarRange },
                    { label: 'Đề thi', path: '/exam-papers', icon: BookOpen },
                    { label: 'Giám thị 3D', path: '/live-proctor', icon: Eye },
                    { label: 'Duyệt điểm', path: '/grading-review', icon: FileCheck2 },
                    { label: 'Xác thực Face ID', path: '/face-kyc', icon: ScanFace },
                    ...(isAdmin
                      ? [{ label: 'Cài đặt', path: '/settings', icon: Sliders }]
                      : [{ label: 'Báo cáo tổng hợp', path: '/consolidated-reports', icon: Layers }]),
                  ]
              ).map((mod) => {
                const Icon = mod.icon;
                return (
                  <Link
                    key={mod.path}
                    to={mod.path}
                    className="flex items-center gap-2.5 p-2.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] hover:border-[var(--color-electric)] hover:bg-[var(--color-paper-2)] transition-colors group"
                  >
                    <div
                      className="w-7 h-7 rounded-md flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: 'rgba(var(--color-electric-rgb), 0.1)',
                        color: 'var(--color-electric)',
                      }}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </div>
                    <span className="text-xs font-semibold text-[var(--color-ink-2)] group-hover:text-[var(--color-ink)] truncate">
                      {mod.label}
                    </span>
                  </Link>
                );
              })}
            </div>
          </div>

          <div className="eg-cyber-card p-5 space-y-4">
            <div>
              <h2 className="text-sm font-bold text-[var(--color-ink)] flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-[var(--color-electric)]" />
                Cảnh báo toàn trường
              </h2>
              <p className="text-[11px] text-[var(--color-muted)] mt-0.5">
                {summary.activeViolations} lượt chưa bác bỏ · Theo ca trong khoảng đã chọn
              </p>
            </div>

            {chartData.length > 0 ? (
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} layout="vertical" margin={{ left: 12, right: 12, top: 4, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--color-rule-strong)" opacity={0.5} />
                    <XAxis type="number" tick={{ fontSize: 10, fill: 'var(--color-muted)' }} stroke="var(--color-rule-strong)" />
                    <YAxis dataKey="name" type="category" width={165} tick={{ fontSize: 10, fill: 'var(--color-ink-2)' }} stroke="var(--color-rule-strong)" />
                    <Tooltip
                      formatter={(value: any) => [`${value} lượt`, 'Tần suất']}
                      contentStyle={{
                        backgroundColor: 'var(--color-paper-2)',
                        border: '1px solid var(--color-rule)',
                        color: 'var(--color-ink)',
                        borderRadius: '8px',
                        fontSize: '11px',
                      }}
                      itemStyle={{ color: 'var(--color-ink)' }}
                    />
                    <Bar dataKey="count" radius={[0, 4, 4, 0]}>
                      {chartData.map((entry: any, index: number) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-52 rounded-lg border border-dashed border-[var(--color-rule-strong)] bg-[var(--color-paper)] flex flex-col items-center justify-center text-center px-4">
                <ShieldCheck className="w-8 h-8 text-emerald-700 dark:text-emerald-400 mb-2" />
                <p className="text-xs font-medium text-[var(--color-ink-2)]">
                  Không có cảnh báo trong khoảng đã chọn.
                </p>
              </div>
            )}

          </div>
        </div>
      </div>
      </>}
    </div>
  );
}
