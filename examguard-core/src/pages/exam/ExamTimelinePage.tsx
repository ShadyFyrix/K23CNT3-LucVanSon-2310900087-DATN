import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  FileSpreadsheet,
  Search,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
  Wifi,
  WifiOff,
  Play,
  Calendar,
  ListChecks,
  Users,
  Eye,
  Download,
  Layers,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { io, Socket } from 'socket.io-client';
import { apiClient } from '../../api/apiClient';
import { useAuthStore } from '../../store/useAuthStore';
import { useAuth } from '../../context/AuthContext';
import { ReportSigningModal } from '../../components/exam/ReportSigningModal';
import { Modal } from '../../components/Modal';

type TabKey = 'schedule' | 'events' | 'students';

export default function ExamTimelinePage() {
  const { sessionId: routeSessionId } = useParams();
  const navigate = useNavigate();
  const { accessToken } = useAuthStore();
  const { hasRole } = useAuth();

  const [sessionsList, setSessionsList] = useState<any[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string>(routeSessionId || '');
  const [activeTab, setActiveTab] = useState<TabKey>('events');
  const [loading, setLoading] = useState(false);
  const [connected, setConnected] = useState(false);
  const [timelineError, setTimelineError] = useState<string | null>(null);

  const [scheduleRows, setScheduleRows] = useState<any[]>([]);
  const [eventRows, setEventRows] = useState<any[]>([]);
  const [studentRows, setStudentRows] = useState<any[]>([]);
  const [readinessBySession, setReadinessBySession] = useState<Record<string, any>>({});

  // Temporary UI filters (strictly separate from official Excel / signing dataset!)
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [severityFilter, setSeverityFilter] = useState('ALL');

  const [selectedEventDetail, setSelectedEventDetail] = useState<any>(null);
  const [signingModalOpen, setSigningModalOpen] = useState(false);

  const socketRef = useRef<Socket | null>(null);

  // Sync route param changes into selectedSessionId
  useEffect(() => {
    if (routeSessionId) {
      setSelectedSessionId(routeSessionId);
    }
  }, [routeSessionId]);

  const isExamOffice =
    hasRole('admin') || hasRole('superadmin') || hasRole('academic') || hasRole('giao_vu') || hasRole('academic_staff');

  // Load accessible sessions for selector
  useEffect(() => {
    const endpoint = isExamOffice ? '/exam/sessions' : '/exam/sessions?assignedToMe=1';
    apiClient
      .get(endpoint)
      .then((res) => {
        const list = res.data?.data || [];
        setSessionsList(list);
        if (!routeSessionId && list.length > 0 && !selectedSessionId) {
          setSelectedSessionId(list[0]._id);
        }
      })
      .catch(() => {});
  }, [routeSessionId, selectedSessionId, isExamOffice]);

  const fetchCanonicalTimeline = useCallback(async (sid: string) => {
    if (!sid) return;
    setLoading(true);
    setTimelineError(null);
    try {
      const res = await apiClient.get(`/reports/timeline?sessionId=${encodeURIComponent(sid)}`);
      const payload = res.data?.data || {};
      setScheduleRows(payload.scheduleRows || []);
      setEventRows(payload.eventRows || []);
      setStudentRows(payload.studentTrackingRows || []);
      setReadinessBySession(payload.readinessBySession || {});
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        'Không tìm thấy ca thi hoặc bạn không có quyền xem dữ liệu Timeline này.';
      setTimelineError(msg);
      setScheduleRows([]);
      setEventRows([]);
      setStudentRows([]);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedSessionId) {
      fetchCanonicalTimeline(selectedSessionId);
    }
  }, [selectedSessionId, fetchCanonicalTimeline]);

  // Real-time Socket.IO sync + full re-sync on reconnect (chỉ mở socket với ObjectId hợp lệ)
  useEffect(() => {
    if (!selectedSessionId || !/^[0-9a-fA-F]{24}$/.test(selectedSessionId)) {
      setConnected(false);
      return;
    }
    const socket = io(window.location.origin, {
      auth: { token: accessToken },
      withCredentials: true,
      transports: ['websocket', 'polling'],
    });
    socketRef.current = socket;

    const joinRoom = () => {
      setConnected(true);
      socket.emit('proctor:join_room', { sessionId: selectedSessionId });
      // Always re-sync full canonical log on connect/reconnect to prevent drift across windows
      fetchCanonicalTimeline(selectedSessionId);
    };

    socket.on('connect', joinRoom);
    socket.on('disconnect', () => setConnected(false));

    socket.on('session:timeline_event', (payload: any) => {
      if (String(payload?.sessionId) !== String(selectedSessionId) || !payload?.event) return;
      const incoming = payload.event;
      setEventRows((prev) => {
        if (prev.some((e) => e.id === incoming.id)) return prev;
        const next = [...prev, { ...incoming, rowNo: prev.length + 1 }];
        next.sort((a, b) => {
          const ta = a.occurredAt ? new Date(a.occurredAt).getTime() : 0;
          const tb = b.occurredAt ? new Date(b.occurredAt).getTime() : 0;
          if (ta !== tb) return ta - tb;
          return (a.seq || 0) - (b.seq || 0);
        });
        return next.map((e, idx) => ({ ...e, rowNo: idx + 1 }));
      });
    });

    socket.on('session:status_changed', () => fetchCanonicalTimeline(selectedSessionId));
    socket.on('report:status_changed', () => fetchCanonicalTimeline(selectedSessionId));
    socket.on('session:proctor_missing', (data: any) => {
      if (String(data?.sessionId) === String(selectedSessionId)) {
        toast.error(data?.message || 'Ca thi còn thiếu giám thị để mở thi!');
        fetchCanonicalTimeline(selectedSessionId);
      }
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [selectedSessionId, accessToken, fetchCanonicalTimeline]);

  const currentSchedule = scheduleRows[0] || null;
  const currentReadiness = selectedSessionId ? readinessBySession[selectedSessionId] : null;

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return eventRows.filter((ev) => {
      if (categoryFilter !== 'ALL' && ev.category !== categoryFilter) return false;
      if (severityFilter !== 'ALL' && ev.severity !== severityFilter) return false;
      if (!q) return true;
      return (
        String(ev.sessionCode || '').toLowerCase().includes(q) ||
        String(ev.eventType || '').toLowerCase().includes(q) ||
        String(ev.studentCode || '').toLowerCase().includes(q) ||
        String(ev.studentName || '').toLowerCase().includes(q) ||
        String(ev.summary || '').toLowerCase().includes(q)
      );
    });
  }, [eventRows, searchQuery, categoryFilter, severityFilter]);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return studentRows;
    return studentRows.filter(
      (st) =>
        String(st.studentCode || '').toLowerCase().includes(q) ||
        String(st.candidateCode || '').toLowerCase().includes(q) ||
        String(st.studentName || '').toLowerCase().includes(q) ||
        String(st.statusLabel || '').toLowerCase().includes(q)
    );
  }, [studentRows, searchQuery]);

  const handleManualOpenSession = async () => {
    if (!selectedSessionId) return;
    try {
      const res = await apiClient.post(`/exam/sessions/${selectedSessionId}/open-session`, {
        targetStatus: 'IN_PROGRESS',
      });
      toast.success(res.data?.message || 'Đã mở ca thi thành công');
      fetchCanonicalTimeline(selectedSessionId);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Không thể mở ca thi');
    }
  };

  const handleDownloadPreview = async () => {
    if (!selectedSessionId) return;
    try {
      const res = await apiClient.get(`/reports/sessions/${selectedSessionId}/export-preview`, {
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `preview_${currentSchedule?.sessionCode || selectedSessionId}.xlsx`;
      a.click();
      window.URL.revokeObjectURL(url);
      toast.success('Đã xuất bản xem trước Excel (3 trang tính đầy đủ, không phụ thuộc bộ lọc tạm)');
    } catch {
      toast.error('Không thể xuất tệp Excel xem trước');
    }
  };

  return (
    <div className="p-4 md:p-6 max-w-[1600px] mx-auto space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[var(--color-ink)] flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-[var(--color-accent)]" />
            Bảng Timeline Ca thi & Biên bản Ký số
          </h1>
          <p className="text-xs text-[var(--color-muted)] mt-0.5">
            Dữ liệu 3 bảng đồng bộ realtime như Excel (Lịch thi · Nhật ký ca thi · Theo dõi thí sinh), liên kết theo Mã ca thi.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`px-2.5 py-1 rounded-full text-xs font-medium flex items-center gap-1.5 border ${
              connected
                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                : 'bg-slate-500/10 text-slate-600 border-slate-500/30'
            }`}
          >
            {connected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {connected ? 'Realtime' : 'Đang kết nối lại...'}
          </span>

          {!((hasRole('inspector') || hasRole('thanh_tra')) && !hasRole('admin') && !hasRole('superadmin') && !hasRole('academic') && !hasRole('teacher') && !hasRole('proctor')) && (
            <button
              onClick={() => navigate('/consolidated-reports')}
              className="px-3 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-xs font-semibold flex items-center gap-1.5"
            >
              <Layers className="w-3.5 h-3.5" />
              Báo cáo tổng hợp nhiều ca
            </button>
          )}

          <button
            onClick={handleDownloadPreview}
            disabled={!selectedSessionId || Boolean(timelineError)}
            className="px-3 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Xuất Excel xem trước
          </button>

          {!((hasRole('inspector') || hasRole('thanh_tra')) && !hasRole('admin') && !hasRole('superadmin') && !hasRole('academic') && !hasRole('teacher') && !hasRole('proctor')) && (
            <button
              onClick={() => setSigningModalOpen(true)}
              disabled={!selectedSessionId || Boolean(timelineError)}
              className="px-3.5 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Biên bản & Ký số 3 cấp
            </button>
          )}
        </div>
      </div>

      {/* Session selector & Proctor Readiness Banner */}
      <div className="p-3.5 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0 w-full sm:w-auto">
          <label htmlFor="timeline-session-select" className="text-xs font-semibold text-[var(--color-muted)] shrink-0">Chọn ca thi:</label>
          <select
            id="timeline-session-select"
            value={sessionsList.some((s) => s._id === selectedSessionId) ? selectedSessionId : ''}
            onChange={(e) => {
              const nextId = e.target.value;
              setTimelineError(null);
              setSelectedSessionId(nextId);
              if (routeSessionId && nextId) {
                navigate(`/exam-timeline/${nextId}`, { replace: true });
              }
            }}
            className="px-3 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-xs font-medium w-full max-w-full min-w-0 sm:w-auto sm:min-w-[260px]"
          >
            {!sessionsList.some((s) => s._id === selectedSessionId) && (
              <option value="" disabled>
                -- Chọn ca thi hợp lệ --
              </option>
            )}
            {sessionsList.map((s) => (
              <option key={s._id} value={s._id}>
                {s.code} — {s.title} ({s.status})
              </option>
            ))}
          </select>

          <button
            onClick={() => fetchCanonicalTimeline(selectedSessionId)}
            className="p-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] hover:bg-[var(--color-paper-2)] shrink-0"
            title="Đồng bộ lại dữ liệu gốc"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          {!((hasRole('inspector') || hasRole('thanh_tra')) && !hasRole('admin') && !hasRole('superadmin') && !hasRole('academic') && !hasRole('teacher') && !hasRole('proctor')) &&
            currentSchedule &&
            ['SCHEDULED', 'CHECKING_IN'].includes(currentSchedule.status) && (
            <button
              onClick={handleManualOpenSession}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5" />
              Mở ca thi
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-[var(--color-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Lọc xem tạm (MSSV, sự kiện...)..."
              className="pl-8 pr-3 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-xs w-56"
            />
          </div>
          {activeTab === 'events' && (
            <>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-xs"
              >
                <option value="ALL">Mọi nhóm sự kiện</option>
                <option value="LIFECYCLE">Vòng đời ca thi</option>
                <option value="CHECKIN">Check-in</option>
                <option value="DELIVERY">Phát đề</option>
                <option value="SUBMISSION">Nộp bài</option>
                <option value="ALERT">Cảnh báo</option>
                <option value="REPORT_SIGNING">Ký duyệt biên bản</option>
              </select>
              <select
                value={severityFilter}
                onChange={(e) => setSeverityFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-xs"
              >
                <option value="ALL">Mọi mức độ</option>
                <option value="INFO">INFO</option>
                <option value="LOW">LOW</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="HIGH">HIGH</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
            </>
          )}
        </div>
      </div>

      {currentReadiness && !currentReadiness.isReady && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-rose-700 dark:text-rose-300 font-medium">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{currentReadiness.message}</span>
          </div>
          {!((hasRole('inspector') || hasRole('thanh_tra')) && !hasRole('admin') && !hasRole('superadmin') && !hasRole('academic') && !hasRole('teacher') && !hasRole('proctor')) && (
            <button
              onClick={() => navigate('/exam-sessions')}
              className="px-3 py-1 rounded-lg bg-rose-600 text-white text-xs font-semibold"
            >
              Bổ sung phân công giám thị
            </button>
          )}
        </div>
      )}

      {/* 3 Excel-like Tabs or Error State */}
      {timelineError ? (
        <div
          role="alert"
          className="p-8 rounded-2xl bg-[var(--color-paper-2)] border border-rose-500/30 text-center space-y-4"
        >
          <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[var(--color-ink)]">
              Không tìm thấy dữ liệu Timeline của ca thi
            </h2>
            <p className="text-xs text-[var(--color-ink-2)] max-w-md mx-auto">
              {timelineError}
            </p>
            {selectedSessionId && (
              <p className="text-[11px] font-mono text-[var(--color-muted)] pt-1 break-all">
                Mã tham chiếu: {selectedSessionId}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => navigate('/exam-sessions')}
              className="px-4 py-2 rounded-lg bg-[var(--color-accent)] text-white text-xs font-semibold cursor-pointer"
            >
              Quay lại Lịch thi &amp; Ca thi
            </button>
            {sessionsList.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const firstId = sessionsList[0]._id;
                  setTimelineError(null);
                  setSelectedSessionId(firstId);
                  navigate(`/exam-timeline/${firstId}`, { replace: true });
                }}
                className="px-4 py-2 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-xs font-semibold text-[var(--color-ink)] cursor-pointer"
              >
                Chuyển sang ca thi hợp lệ ({sessionsList[0].code})
              </button>
            )}
          </div>
        </div>
      ) : (
      <div className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--color-rule)] px-3 pt-2 bg-[var(--color-paper)]">
          <div className="flex gap-1">
            {[
              { key: 'schedule', label: `1. Lịch thi (${scheduleRows.length})`, icon: Calendar },
              { key: 'events', label: `2. Nhật ký ca thi (${filteredEvents.length}/${eventRows.length})`, icon: ListChecks },
              { key: 'students', label: `3. Theo dõi thí sinh (${filteredStudents.length}/${studentRows.length})`, icon: Users },
            ].map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  onClick={() => setActiveTab(t.key as TabKey)}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-t-lg border-t border-x flex items-center gap-1.5 transition-colors ${
                    active
                      ? 'bg-[var(--color-paper-2)] text-[var(--color-accent)] border-[var(--color-rule)] -mb-px'
                      : 'bg-transparent text-[var(--color-muted)] border-transparent hover:text-[var(--color-ink)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>
          <span className="text-[11px] text-[var(--color-muted)] hidden md:inline">
            * Bộ lọc trên web chỉ dùng để xem tạm — tệp Excel ký số luôn gồm đủ 100% sự kiện gốc
          </span>
        </div>

        {/* Spreadsheet Grid */}
        <div className="overflow-x-auto max-h-[60vh]">
          {activeTab === 'schedule' && (
            <table className="w-full text-xs border-collapse">
              <thead className="bg-[var(--color-paper)] sticky top-0 z-10">
                <tr className="border-b border-[var(--color-rule)] text-left text-[var(--color-muted)]">
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Mã ca thi</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Môn thi</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Phòng</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Khung giờ (VN)</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Giám thị 1</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Giám thị 2</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Trạng thái ca</th>
                  <th className="p-2.5">Biên bản</th>
                </tr>
              </thead>
              <tbody>
                {scheduleRows.map((r) => (
                  <tr key={r.sessionId} className="border-b border-[var(--color-rule)] hover:bg-[var(--color-paper)]/60">
                    <td className="p-2.5 font-mono font-semibold border-r border-[var(--color-rule)]">{r.sessionCode}</td>
                    <td className="p-2.5 border-r border-[var(--color-rule)]">{r.subjectName}</td>
                    <td className="p-2.5 border-r border-[var(--color-rule)]">{r.roomCode}</td>
                    <td className="p-2.5 font-mono border-r border-[var(--color-rule)]">{r.timeRangeVn}</td>
                    <td className="p-2.5 border-r border-[var(--color-rule)]">{r.proctor1Name}</td>
                    <td className="p-2.5 border-r border-[var(--color-rule)]">{r.proctor2Name}</td>
                    <td className="p-2.5 font-semibold border-r border-[var(--color-rule)]">{r.status}</td>
                    <td className="p-2.5 font-mono">{r.reportCode} ({r.reportStatus})</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {activeTab === 'events' && (
            <table className="w-full text-xs border-collapse">
              <thead className="bg-[var(--color-paper)] sticky top-0 z-10">
                <tr className="border-b border-[var(--color-rule)] text-left text-[var(--color-muted)]">
                  <th className="p-2.5 border-r border-[var(--color-rule)] w-12">STT</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Mã ca thi</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Thời điểm (VN)</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Loại sự kiện</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Mức độ</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">MSSV / Thí sinh</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Chi tiết</th>
                  <th className="p-2.5 w-16">Xem</th>
                </tr>
              </thead>
              <tbody>
                {filteredEvents.map((ev) => (
                  <tr key={ev.id} className="border-b border-[var(--color-rule)] hover:bg-[var(--color-paper)]/60">
                    <td className="p-2.5 font-mono border-r border-[var(--color-rule)]">{ev.rowNo}</td>
                    <td className="p-2.5 font-mono border-r border-[var(--color-rule)]">{ev.sessionCode}</td>
                    <td className="p-2.5 font-mono border-r border-[var(--color-rule)] whitespace-nowrap">{ev.occurredAtVn}</td>
                    <td className="p-2.5 font-mono font-semibold border-r border-[var(--color-rule)]">{ev.eventType}</td>
                    <td className="p-2.5 border-r border-[var(--color-rule)]">{ev.severity}</td>
                    <td className="p-2.5 border-r border-[var(--color-rule)]">
                      {ev.studentCode ? `${ev.studentCode} · ${ev.studentName}` : ev.actorName}
                    </td>
                    <td className="p-2.5 border-r border-[var(--color-rule)] max-w-md truncate">{ev.summary}</td>
                    <td className="p-2.5 text-center">
                      <button
                        onClick={() => setSelectedEventDetail(ev)}
                        className="p-1 rounded hover:bg-[var(--color-paper)] text-[var(--color-accent)]"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredEvents.length === 0 && (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-[var(--color-muted)]">
                      Không có sự kiện nào khớp bộ lọc.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}

          {activeTab === 'students' && (
            <table className="w-full text-xs border-collapse">
              <thead className="bg-[var(--color-paper)] sticky top-0 z-10">
                <tr className="border-b border-[var(--color-rule)] text-left text-[var(--color-muted)]">
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Mã ca thi</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">SBD</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">MSSV</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Họ và tên</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Xác thực</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Giờ vào thi (VN)</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Cảnh báo</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Điểm uy tín</th>
                  <th className="p-2.5 border-r border-[var(--color-rule)]">Giờ nộp bài (VN)</th>
                  <th className="p-2.5">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {filteredStudents.map((st) => (
                  <tr key={st.examStudentId} className="border-b border-[var(--color-rule)] hover:bg-[var(--color-paper)]/60">
                    <td className="p-2.5 font-mono border-r border-[var(--color-rule)]">{st.sessionCode}</td>
                    <td className="p-2.5 font-mono border-r border-[var(--color-rule)]">{st.candidateCode}</td>
                    <td className="p-2.5 font-mono font-semibold border-r border-[var(--color-rule)]">{st.studentCode}</td>
                    <td className="p-2.5 border-r border-[var(--color-rule)]">{st.studentName}</td>
                    <td className="p-2.5 border-r border-[var(--color-rule)]">{st.checkinStatus}</td>
                    <td className="p-2.5 font-mono border-r border-[var(--color-rule)]">{st.startedAtVn}</td>
                    <td className="p-2.5 font-mono text-center border-r border-[var(--color-rule)]">{st.alertCount}</td>
                    <td className="p-2.5 font-mono text-center border-r border-[var(--color-rule)]">{st.trustScore}</td>
                    <td className="p-2.5 font-mono border-r border-[var(--color-rule)]">{st.submittedAtVn}</td>
                    <td className="p-2.5 font-medium">{st.statusLabel}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      )}

      {/* Event detail modal */}
      <Modal
        isOpen={Boolean(selectedEventDetail)}
        onClose={() => setSelectedEventDetail(null)}
        title={
          selectedEventDetail
            ? `Chi tiết sự kiện · ${selectedEventDetail.eventType}`
            : 'Chi tiết sự kiện'
        }
        maxWidth="max-w-lg"
      >
        {selectedEventDetail && (
          <div className="space-y-2 text-xs text-[var(--color-ink)]">
            <div><strong>Mã ca:</strong> {selectedEventDetail.sessionCode}</div>
            <div><strong>Thời điểm (VN):</strong> {selectedEventDetail.occurredAtVn}</div>
            <div><strong>Thí sinh:</strong> {selectedEventDetail.studentCode || '—'} {selectedEventDetail.studentName}</div>
            <div><strong>Nguồn / Người ghi:</strong> {selectedEventDetail.actorName} ({selectedEventDetail.source})</div>
            <div><strong>Mô tả:</strong> {selectedEventDetail.summary}</div>
            {selectedEventDetail.snapshotUrl && (
              <img
                src={selectedEventDetail.snapshotUrl}
                alt="Ảnh bằng chứng sự kiện"
                className="w-full max-h-56 object-contain rounded-lg border border-[var(--color-rule)] mt-2"
              />
            )}
          </div>
        )}
      </Modal>

      {/* 3-level Signing Modal */}
      {selectedSessionId && (
        <ReportSigningModal
          isOpen={signingModalOpen}
          onClose={() => setSigningModalOpen(false)}
          sessionId={selectedSessionId}
          sessionCode={currentSchedule?.sessionCode || selectedSessionId}
          onUpdated={() => fetchCanonicalTimeline(selectedSessionId)}
        />
      )}
    </div>
  );
}
