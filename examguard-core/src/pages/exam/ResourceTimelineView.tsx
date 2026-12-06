import React, { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calendar as CalendarIcon,
  Clock,
  ChevronLeft,
  ChevronRight,
  Users,
  Plus,
  Edit3,
  Copy,
  Trash2,
  Ban,
  Eye,
  ShieldCheck,
  Globe
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { Modal } from '../../components/Modal';

export interface ExamSessionItem {
  _id: string;
  code: string;
  title: string;
  subject?: { _id?: string; name: string; courseCode?: string };
  examPaper?: { _id?: string; code?: string; title?: string; durationMinutes?: number };
  room?: { _id?: string; code: string; name: string; capacity: number; rows?: number; cols?: number; campus?: any; layoutConfig?: any; customSeats?: any[] };
  startTime: string;
  endTime: string;
  durationMinutes: number;
  examType: string;
  status: string;
  gradingStatus: string;
  proctor1?: { _id?: string; fullName: string; email?: string };
  proctor2?: { _id?: string; fullName: string; email?: string };
  inspector?: { _id?: string; fullName: string; email?: string };
  proctorConfig?: Record<string, any>;
  studentCount?: number;
  isGamifiedQuiz?: boolean;
}

interface RoomItem {
  _id: string;
  code: string;
  name: string;
  capacity: number;
  rows?: number;
  cols?: number;
  roomType?: string;
  status?: string;
  isVirtualOnlineRow?: boolean;
}

interface ResourceTimelineViewProps {
  sessions: ExamSessionItem[];
  rooms: RoomItem[];
  canCreateSession?: boolean;
  onOpenCreateModal: (roomId?: string, defaultStartTime?: string) => void;
  onOpenCandidateManager: (session: ExamSessionItem) => void;
  onEditSession?: (session: ExamSessionItem) => void;
  onDuplicateSession?: (session: ExamSessionItem) => void;
  onCancelSession?: (session: ExamSessionItem) => void;
  onDeleteSession?: (session: ExamSessionItem) => void;
  onEndSession: (session: ExamSessionItem) => void;
}

function toLocalDateKey(input: Date | string): string {
  const d = typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input)
    ? (() => {
        const [y, m, day] = input.split('-').map(Number);
        return new Date(y, m - 1, day);
      })()
    : new Date(input);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function parseLocalDateFromKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/**
 * Xếp làn dọc chống đè khi có nhiều ca thi sát hoặc trùng giờ trên cùng 1 hàng phòng
 */
function assignLanes(roomSessions: ExamSessionItem[]) {
  const sorted = [...roomSessions].sort(
    (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
  );
  const laneEndTimes: number[] = [];
  const laneAssignments = sorted.map((session) => {
    const startMs = new Date(session.startTime).getTime();
    const endMs = session.endTime
      ? new Date(session.endTime).getTime()
      : startMs + (session.durationMinutes || 60) * 60000;

    let assignedLane = laneEndTimes.findIndex((lastEnd) => startMs >= lastEnd);
    if (assignedLane === -1) {
      assignedLane = laneEndTimes.length;
      laneEndTimes.push(endMs);
    } else {
      laneEndTimes[assignedLane] = endMs;
    }
    return { session, lane: assignedLane };
  });

  return {
    laneCount: Math.max(1, laneEndTimes.length),
    items: laneAssignments,
  };
}

export function ResourceTimelineView({
  sessions,
  rooms,
  canCreateSession = true,
  onOpenCreateModal,
  onOpenCandidateManager,
  onEditSession,
  onDuplicateSession,
  onCancelSession,
  onDeleteSession,
  onEndSession,
}: ResourceTimelineViewProps) {
  const navigate = useNavigate();
  const { isDark } = useTheme();

  const [timeRangeMode, setTimeRangeMode] = useState<'24H' | '12H'>('24H');

  const startHour = timeRangeMode === '24H' ? 0 : 7;
  const endHour = timeRangeMode === '24H' ? 24 : 19;
  const totalHours = endHour - startHour;

  const [selectedDate, setSelectedDate] = useState<string>(() => toLocalDateKey(new Date()));
  const [activeSessionDetail, setActiveSessionDetail] = useState<ExamSessionItem | null>(null);

  const handlePrevDay = () => {
    const d = parseLocalDateFromKey(selectedDate);
    d.setDate(d.getDate() - 1);
    setSelectedDate(toLocalDateKey(d));
  };

  const handleNextDay = () => {
    const d = parseLocalDateFromKey(selectedDate);
    d.setDate(d.getDate() + 1);
    setSelectedDate(toLocalDateKey(d));
  };

  const handleToday = () => {
    setSelectedDate(toLocalDateKey(new Date()));
  };

  const formattedDateTitle = useMemo(() => {
    const d = parseLocalDateFromKey(selectedDate);
    return d.toLocaleDateString('vi-VN', {
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  }, [selectedDate]);

  const isToday = useMemo(() => selectedDate === toLocalDateKey(new Date()), [selectedDate]);

  const currentTimePercentage = useMemo(() => {
    if (!isToday) return null;
    const now = new Date();
    const currentHour = now.getHours() + now.getMinutes() / 60;
    if (currentHour < startHour || currentHour > endHour) return null;
    return ((currentHour - startHour) / totalHours) * 100;
  }, [isToday, startHour, endHour, totalHours]);

  // Lọc các ca thi diễn ra trong ngày được chọn theo giờ địa phương
  const sessionsOnDate = useMemo(() => {
    return sessions.filter((s) => {
      if (!s.startTime) return false;
      return toLocalDateKey(s.startTime) === selectedDate;
    });
  }, [sessions, selectedDate]);

  // Danh sách hàng phòng thi + hàng Online cho ca thi không gán phòng vật lý
  const displayRooms: RoomItem[] = useMemo(() => {
    const base = [...(rooms || [])];
    base.push({
      _id: '__ONLINE__',
      code: 'ONLINE',
      name: 'Thi Trực Tuyến & Quiz Arena (Không gán phòng máy)',
      capacity: 0,
      roomType: 'ONLINE',
      isVirtualOnlineRow: true,
    });
    return base;
  }, [rooms]);

  const getSessionPosition = (session: ExamSessionItem) => {
    const start = new Date(session.startTime);
    const sHour = start.getHours() + start.getMinutes() / 60;
    const durationHours = (session.durationMinutes || 60) / 60;

    const clampedStart = Math.max(startHour, Math.min(endHour, sHour));
    const clampedEnd = Math.max(startHour, Math.min(endHour, sHour + durationHours));

    const leftPercent = ((clampedStart - startHour) / totalHours) * 100;
    const widthPercent = Math.max(4.5, ((clampedEnd - clampedStart) / totalHours) * 100);

    return { leftPercent, widthPercent, sHour, durationHours };
  };

  const getSessionStyle = (session: ExamSessionItem) => {
    const now = Date.now();
    const start = session.startTime ? new Date(session.startTime).getTime() : now;
    const end = session.endTime ? new Date(session.endTime).getTime() : start + (session.durationMinutes || 60) * 60000;

    if (session.status === 'CANCELLED') {
      return {
        bg: isDark ? 'bg-rose-950/40 border-rose-500/40 text-rose-200 opacity-75' : 'bg-rose-50 border-rose-300 text-rose-800 opacity-80',
        badge: 'bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-500/30',
        label: 'Đã hủy',
        glow: 'shadow-none',
        isEnded: true,
      };
    }
    if (session.gradingStatus === 'PUBLISHED') {
      return {
        bg: isDark ? 'bg-emerald-950/70 border-emerald-500/50 text-emerald-200' : 'bg-emerald-50 border-emerald-400 text-emerald-900',
        badge: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border-emerald-500/30',
        label: 'Đã công bố',
        glow: 'shadow-xs',
        isEnded: true,
      };
    }
    if (session.status === 'COMPLETED' || now > end) {
      return {
        bg: isDark ? 'bg-slate-900 border-slate-700/80 text-slate-300' : 'bg-slate-100 border-slate-300 text-slate-700',
        badge: 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] border-[var(--color-rule)]',
        label: 'Đã kết thúc',
        glow: 'shadow-none',
        isEnded: true,
      };
    }
    if (now >= start && now <= end) {
      return {
        bg: isDark
          ? 'bg-gradient-to-r from-[var(--color-royal)]/40 to-[var(--color-electric)]/40 border-[var(--color-azure)] text-white ring-2 ring-[var(--color-azure)]/40'
          : 'bg-gradient-to-r from-[var(--color-frosted-ice)] to-white border-[var(--color-azure)] text-[var(--color-royal)] ring-2 ring-[var(--color-azure)]/30',
        badge: 'bg-[var(--color-electric)]/20 text-blue-700 dark:text-blue-400 border-[var(--color-azure)]',
        label: 'Đang thi',
        glow: 'shadow-md shadow-[var(--accent-glow)]',
        isEnded: false,
      };
    }
    return {
      bg: isDark ? 'bg-[var(--color-royal)]/20 border-[var(--color-azure)]/50 text-white' : 'bg-[var(--color-frosted-ice)]/30 border-[var(--color-azure)]/40 text-[var(--color-royal)]',
      badge: 'bg-[var(--color-electric)]/15 text-blue-700 dark:text-blue-400 border-[var(--color-azure)]/30',
      label: 'Sắp thi',
      glow: 'shadow-xs',
      isEnded: false,
    };
  };

  // 6 khoảng đều (24H: 00->24 mỗi ô 4h; 12H: 07->19 mỗi ô 2h) để đường kẻ khớp chính xác với %
  const hourSlots = useMemo(() => {
    if (timeRangeMode === '24H') {
      return [0, 4, 8, 12, 16, 20];
    }
    return [7, 9, 11, 13, 15, 17];
  }, [timeRangeMode]);

  return (
    <div className="space-y-4 font-sans">
      {/* ── THANH ĐIỀU HƯỚNG THỜI GIAN & CHỌN NGÀY ── */}
      <div
        className={`flex flex-col md:flex-row md:items-center justify-between gap-4 border rounded-2xl p-4 shadow-sm backdrop-blur-md transition-colors ${
          isDark ? 'bg-slate-900/90 border-slate-800' : 'bg-white border-slate-200'
        }`}
      >
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-[var(--color-electric)]/10 border border-[var(--color-azure)]/20 flex items-center justify-center text-[var(--color-azure)]">
            <CalendarIcon className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <h2 className={`text-base font-bold capitalize ${isDark ? 'text-white' : 'text-slate-900'}`}>
                {formattedDateTitle}
              </h2>
              {isToday && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[var(--color-electric)]/15 text-[var(--color-azure)] border border-[var(--color-azure)]/30">
                  HÔM NAY
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400">
              Có <b className="text-[var(--color-azure)] font-bold">{sessionsOnDate.length} ca thi</b> trong ngày tại{' '}
              <b className={isDark ? 'text-white' : 'text-slate-900'}>{rooms.length} phòng máy</b> & phòng trực tuyến.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-1 rounded-full border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-xs">
            <button
              type="button"
              aria-pressed={timeRangeMode === '24H'}
              onClick={() => setTimeRangeMode('24H')}
              className={`px-3 py-1 rounded-full font-bold transition-all cursor-pointer ${
                timeRangeMode === '24H' ? 'eg-glass-pill shadow-xs' : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
              }`}
            >
              24 Giờ (00–24h)
            </button>
            <button
              type="button"
              aria-pressed={timeRangeMode === '12H'}
              onClick={() => setTimeRangeMode('12H')}
              className={`px-3 py-1 rounded-full font-bold transition-all cursor-pointer ${
                timeRangeMode === '12H' ? 'eg-glass-pill shadow-xs' : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
              }`}
            >
              Học Thuật (07–19h)
            </button>
          </div>

          <div className="flex items-center space-x-1 p-1 rounded-full border border-[var(--color-rule)] bg-[var(--color-paper-2)]">
            <button
              type="button"
              aria-label="Ngày trước"
              onClick={handlePrevDay}
              className="p-1.5 rounded-full text-[var(--color-ink-2)] hover:text-[var(--color-ink)] transition cursor-pointer"
              title="Ngày trước"
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleToday}
              className={`px-3.5 py-1 text-xs font-bold rounded-full transition-all cursor-pointer ${
                isToday ? 'eg-glass-pill shadow-xs' : 'text-[var(--color-ink)] hover:bg-[var(--color-paper)]'
              }`}
            >
              Hôm nay
            </button>
            <button
              type="button"
              aria-label="Ngày sau"
              onClick={handleNextDay}
              className="p-1.5 rounded-full text-[var(--color-ink-2)] hover:text-[var(--color-ink)] transition cursor-pointer"
              title="Ngày sau"
            >
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <input
            type="date"
            aria-label="Chọn ngày xem lịch thi"
            value={selectedDate}
            onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
            className="rounded-full px-3.5 py-1.5 text-base sm:text-xs font-mono border border-[var(--color-rule)] bg-[var(--color-paper)] text-[var(--color-ink)] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] transition-all"
          />

          {canCreateSession && (
            <button
              type="button"
              onClick={() => onOpenCreateModal(undefined, `${selectedDate}T08:00`)}
              className="flex items-center space-x-1.5 px-4 py-2 eg-btn-gradient text-white rounded-full text-xs font-extrabold shadow-md transition active:scale-95 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Thêm Ca Thi</span>
            </button>
          )}
        </div>
      </div>

      {/* ── BẢNG GANTT / RESOURCE TIMELINE CHÍNH ── */}
      <div
        className={`border rounded-2xl shadow-xl overflow-hidden backdrop-blur-md transition-colors ${
          isDark ? 'bg-slate-900/90 border-slate-800' : 'bg-white border-slate-200'
        }`}
      >
        {/* Header các cột giờ */}
        <div
          className={`flex border-b sticky top-0 z-20 ${
            isDark ? 'bg-slate-950/90 border-slate-800' : 'bg-slate-50 border-slate-200'
          }`}
        >
          <div className="w-64 min-w-[240px] p-3 text-xs font-bold text-slate-400 uppercase tracking-wider border-r border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span>Phòng thi</span>
            <span className="text-[11px] text-slate-500 font-normal">{rooms.length} phòng + Online</span>
          </div>

          <div className="flex-1 relative flex">
            {hourSlots.map((hour, idx) => {
              const hourLabel = `${String(hour).padStart(2, '0')}:00`;
              const isLast = idx === hourSlots.length - 1;
              return (
                <div
                  key={hour}
                  className="flex-1 py-2.5 px-2 border-r border-slate-200/80 dark:border-slate-800/60 text-xs font-mono font-medium text-slate-500 dark:text-slate-400 flex justify-between items-center"
                >
                  <span>{hourLabel}</span>
                  {isLast && <span>{String(endHour).padStart(2, '0')}:00</span>}
                </div>
              );
            })}
          </div>
        </div>

        {/* Danh sách Hàng Phòng Thi */}
        <div className="divide-y divide-[var(--color-rule)] relative">
          {displayRooms.map((room) => {
            const isVirtual = Boolean(room.isVirtualOnlineRow);
            const roomSessions = sessionsOnDate.filter((s) => {
              if (isVirtual) {
                return !s.room || (!s.room._id && !s.room.code);
              }
              if (s.room?._id && room._id && s.room._id.toString() === room._id.toString()) return true;
              if (s.room?.code && room.code && s.room.code.toUpperCase() === room.code.toUpperCase()) return true;
              return false;
            });

            const { laneCount, items: lanedItems } = assignLanes(roomSessions);
            const rowMinHeight = Math.max(105, laneCount * 86 + 16);

            return (
              <div
                key={room._id || room.code}
                className="flex group hover:bg-[var(--color-paper-2)]/50 transition"
                style={{ minHeight: `${rowMinHeight}px` }}
              >
                {/* CỘT TRÁI: THÔNG TIN PHÒNG THI */}
                <div className="w-64 min-w-[240px] p-3 border-r border-[var(--color-rule)] bg-[var(--color-paper-2)]/40 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center space-x-2">
                      {isVirtual ? (
                        <Globe className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)] shrink-0" aria-hidden="true" />
                      ) : (
                        <span className="w-2.5 h-2.5 rounded-full bg-teal-600 dark:bg-teal-400 shrink-0" aria-hidden="true" />
                      )}
                      <h4 className="font-bold text-sm truncate text-[var(--color-ink)]">{room.code}</h4>
                      <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink)] uppercase">
                        {room.roomType || 'LAB_PC'}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--color-ink-2)] mt-0.5 truncate">{room.name}</p>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-[var(--color-ink-2)] pt-2 border-t border-[var(--color-rule)]">
                    <span className="flex items-center space-x-1">
                      <Users className="w-3 h-3" aria-hidden="true" />
                      <span>{isVirtual ? 'Không giới hạn' : `${room.capacity} máy thi`}</span>
                    </span>
                    {canCreateSession && (
                      <button
                        type="button"
                        onClick={() => onOpenCreateModal(isVirtual ? undefined : room._id, `${selectedDate}T08:00`)}
                        className="text-teal-700 dark:text-teal-400 font-semibold opacity-75 group-hover:opacity-100 focus-visible:opacity-100 transition flex items-center space-x-1 cursor-pointer"
                        title={isVirtual ? 'Lên lịch ca thi trực tuyến' : 'Lên lịch ca thi tại phòng này'}
                      >
                        <Plus className="w-3 h-3" aria-hidden="true" />
                        <span>Xếp ca</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* CỘT PHẢI: TRỤC GANTT TIMELINE */}
                <div className="flex-1 relative overflow-hidden">
                  <div className="absolute inset-0 flex pointer-events-none">
                    {hourSlots.map((_, idx) => (
                      <div key={idx} className="flex-1 border-r border-[var(--color-rule)] border-dashed" />
                    ))}
                  </div>

                  {currentTimePercentage !== null && (
                    <div
                      className="absolute top-0 bottom-0 z-10 w-0.5 bg-rose-500 shadow-sm pointer-events-none"
                      style={{ left: `${currentTimePercentage}%` }}
                    >
                      <div className="w-2.5 h-2.5 rounded-full bg-rose-500 -ml-[4px] -mt-1 shadow-sm" />
                    </div>
                  )}

                  {lanedItems.map(({ session, lane }) => {
                    const pos = getSessionPosition(session);
                    const style = getSessionStyle(session);
                    const startTimeFormatted = new Date(session.startTime).toLocaleTimeString('vi-VN', {
                      hour: '2-digit',
                      minute: '2-digit',
                    });
                    const endTimeFormatted = new Date(
                      session.endTime || new Date(new Date(session.startTime).getTime() + (session.durationMinutes || 60) * 60000)
                    ).toLocaleTimeString('vi-VN', {
                      hour: '2-digit',
                      minute: '2-digit',
                    });

                    const proctorName = session.proctor1?.fullName || 'Chưa phân công';
                    const initials = proctorName.split(' ').map((n) => n[0]).join('').slice(-2).toUpperCase();

                    return (
                      <button
                        key={session._id}
                        type="button"
                        onClick={() => setActiveSessionDetail(session)}
                        aria-label={`Chi tiết ca thi ${session.title} (${session.code})`}
                        className={`text-left absolute rounded-2xl border p-2 cursor-pointer transition-all hover:scale-[1.01] hover:z-20 shadow-sm flex flex-col justify-between focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] ${style.bg} ${style.glow}`}
                        style={{
                          left: `${pos.leftPercent}%`,
                          width: `${pos.widthPercent}%`,
                          top: `${8 + lane * 86}px`,
                          height: '78px',
                        }}
                      >
                        <div className="flex items-center justify-between gap-1 overflow-hidden w-full">
                          <div className="flex items-center space-x-1.5 min-w-0">
                            <span className="w-5 h-5 rounded-full bg-blue-700 text-white font-bold text-[11px] flex items-center justify-center shrink-0">
                              {initials}
                            </span>
                            <span className="text-[11px] font-semibold truncate">{proctorName}</span>
                          </div>
                          <span className="font-mono text-[11px] opacity-80 shrink-0">
                            {startTimeFormatted} - {endTimeFormatted}
                          </span>
                        </div>

                        <div className="w-full overflow-hidden">
                          <span className="block font-bold text-xs truncate leading-tight">{session.title}</span>
                          <span className="block text-[11px] opacity-75 font-mono truncate">
                            {session.code} • {session.subject?.name || 'Môn thi'}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-[11px] w-full">
                          <span className="flex items-center space-x-1 font-semibold text-teal-700 dark:text-teal-400">
                            <Users className="w-3 h-3" aria-hidden="true" />
                            <span>{session.studentCount ?? 0} SV</span>
                          </span>
                          <span className={`px-1.5 py-0 rounded text-[10px] font-bold border ${style.badge}`}>
                            {style.label}
                          </span>
                        </div>
                      </button>
                    );
                  })}

                  {roomSessions.length === 0 ? (
                    canCreateSession ? (
                      <button
                        type="button"
                        onClick={() => onOpenCreateModal(isVirtual ? undefined : room._id, `${selectedDate}T08:00`)}
                        className="w-full h-full absolute inset-0 m-auto border-2 border-dashed border-[var(--color-rule)] hover:border-teal-500/60 hover:text-teal-700 dark:hover:text-teal-400 rounded-2xl flex items-center justify-center text-xs text-[var(--color-ink-2)] transition cursor-pointer"
                      >
                        <span className="flex items-center space-x-1.5 font-semibold">
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{isVirtual ? 'Nhấn để xếp ca thi trực tuyến' : 'Phòng trống • Nhấn để xếp ca'}</span>
                        </span>
                      </button>
                    ) : (
                      <div className="absolute inset-2 border-2 border-dashed border-[var(--color-rule)] rounded-2xl flex items-center justify-center text-xs text-[var(--color-ink-2)] opacity-70">
                        <span className="font-semibold">Không có ca thi nào trong ngày</span>
                      </div>
                    )
                  ) : (
                    canCreateSession && (
                      <button
                        type="button"
                        onClick={() => onOpenCreateModal(isVirtual ? undefined : room._id, `${selectedDate}T14:00`)}
                        className="absolute right-2 top-2 bottom-2 w-24 border border-dashed border-[var(--color-rule)] hover:border-teal-500/60 rounded-xl text-[11px] text-[var(--color-ink-2)] hover:text-teal-700 dark:hover:text-teal-400 flex items-center justify-center transition cursor-pointer bg-[var(--color-paper)]/60"
                        title="Lên lịch ca tiếp theo"
                      >
                        <span>+ Xếp thêm ca</span>
                      </button>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer Legend */}
        <div className="p-3 border-t border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink-2)] flex flex-wrap items-center justify-between text-xs gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <span className="font-semibold text-[var(--color-ink)]">Trạng thái:</span>
            <span className="flex items-center space-x-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[var(--color-electric)]" aria-hidden="true" />
              <span className="text-blue-700 dark:text-[var(--color-azure)] font-bold">Đang thi</span>
            </span>
            <span className="flex items-center space-x-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[var(--color-azure)]/60" aria-hidden="true" />
              <span>Lên lịch / Sắp thi</span>
            </span>
            <span className="flex items-center space-x-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-slate-500" aria-hidden="true" />
              <span>Đã kết thúc</span>
            </span>
            <span className="flex items-center space-x-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 dark:bg-emerald-400" aria-hidden="true" />
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">Đã công bố điểm</span>
            </span>
            <span className="flex items-center space-x-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500" aria-hidden="true" />
              <span>Đã hủy</span>
            </span>
          </div>

          <div className="flex items-center space-x-2 text-[11px] text-[var(--color-ink-2)]">
            <span className="w-2 h-2 rounded-full bg-rose-500" aria-hidden="true" />
            <span>Vạch đỏ: Hiện tại ({new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })})</span>
          </div>
        </div>
      </div>

      {/* Modal chi tiết ca thi */}
      <Modal
        isOpen={!!activeSessionDetail}
        onClose={() => setActiveSessionDetail(null)}
        title={
          activeSessionDetail ? (
            <div className="flex items-center space-x-2.5">
              <div className="w-8 h-8 rounded-xl bg-[var(--color-electric)] text-white flex items-center justify-center font-bold shrink-0">
                <Clock className="w-4 h-4" aria-hidden="true" />
              </div>
              <div>
                <div className="font-bold text-sm text-[var(--color-ink)]">{activeSessionDetail.title}</div>
                <span className="text-[11px] font-mono font-normal text-[var(--color-ink-2)] block">
                  {activeSessionDetail.code} • {getSessionStyle(activeSessionDetail).label}
                </span>
              </div>
            </div>
          ) : (
            ''
          )
        }
        maxWidth="max-w-lg"
      >
        {activeSessionDetail && (() => {
          const st = getSessionStyle(activeSessionDetail);
          const isDeletable = activeSessionDetail.status === 'SCHEDULED' || activeSessionDetail.status === 'CANCELLED';
          const isCancellable = activeSessionDetail.status !== 'COMPLETED' && activeSessionDetail.status !== 'CANCELLED';
          const isEditable = activeSessionDetail.status !== 'COMPLETED' && activeSessionDetail.status !== 'CANCELLED';

          return (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-xs space-y-2 text-[var(--color-ink)]">
                <div className="flex justify-between">
                  <span className="text-[var(--color-ink-2)]">Môn học:</span>
                  <span className="font-semibold">{activeSessionDetail.subject?.name || '—'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--color-ink-2)]">Đề thi:</span>
                  <span className="font-semibold">{activeSessionDetail.examPaper?.title || activeSessionDetail.examPaper?.code || '—'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--color-ink-2)]">Thời gian thi:</span>
                  <span className="font-mono font-bold">
                    {new Date(activeSessionDetail.startTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} –{' '}
                    {new Date(activeSessionDetail.endTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} ({activeSessionDetail.durationMinutes} phút)
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--color-ink-2)]">Phòng thi:</span>
                  <span className="font-bold text-teal-700 dark:text-teal-400">
                    {activeSessionDetail.room?.code ? `${activeSessionDetail.room.code} (${activeSessionDetail.room.capacity || 40} máy)` : 'Thi trực tuyến (Không gán phòng)'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--color-ink-2)]">Thí sinh đã xếp:</span>
                  <span className="font-bold text-blue-700 dark:text-[var(--color-azure)]">{activeSessionDetail.studentCount ?? 0} thí sinh</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--color-ink-2)]">Giám thị 1 / 2:</span>
                  <span className="font-semibold text-right">
                    {activeSessionDetail.proctor1?.fullName || 'Chưa phân công'}
                    {activeSessionDetail.proctor2?.fullName ? ` • ${activeSessionDetail.proctor2.fullName}` : ''}
                  </span>
                </div>
                {activeSessionDetail.inspector?.fullName && (
                  <div className="flex justify-between">
                    <span className="text-[var(--color-ink-2)]">Thanh tra:</span>
                    <span className="font-semibold">{activeSessionDetail.inspector.fullName}</span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                {canCreateSession && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = activeSessionDetail;
                      setActiveSessionDetail(null);
                      onOpenCandidateManager(target);
                    }}
                    className="py-2.5 rounded-xl eg-btn-gradient text-white font-bold text-xs transition shadow-sm cursor-pointer flex items-center justify-center space-x-1.5"
                  >
                    <Users className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Quản lý Thí sinh</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const id = activeSessionDetail._id;
                    setActiveSessionDetail(null);
                    navigate(`/live-proctor/${id}`);
                  }}
                  className="py-2.5 rounded-xl eg-btn-proctor text-white font-bold text-xs transition shadow-sm cursor-pointer flex items-center justify-center space-x-1.5"
                >
                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Giám sát 3D</span>
                </button>

                {canCreateSession && isEditable && onEditSession && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = activeSessionDetail;
                      setActiveSessionDetail(null);
                      onEditSession(target);
                    }}
                    className="py-2 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink)] font-semibold text-xs transition cursor-pointer flex items-center justify-center space-x-1.5 hover:border-[var(--color-azure)]"
                  >
                    <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Sửa lịch thi</span>
                  </button>
                )}

                {canCreateSession && onDuplicateSession && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = activeSessionDetail;
                      setActiveSessionDetail(null);
                      onDuplicateSession(target);
                    }}
                    className="py-2 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink)] font-semibold text-xs transition cursor-pointer flex items-center justify-center space-x-1.5 hover:border-[var(--color-azure)]"
                  >
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Nhân bản ca</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const id = activeSessionDetail._id;
                    setActiveSessionDetail(null);
                    navigate(`/grading-review/${id}`);
                  }}
                  className="py-2 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink)] font-semibold text-xs transition cursor-pointer flex items-center justify-center space-x-1.5"
                >
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{st.isEnded ? 'Rà soát điểm' : 'Xem bảng điểm'}</span>
                </button>

                {canCreateSession && !st.isEnded && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = activeSessionDetail;
                      setActiveSessionDetail(null);
                      onEndSession(target);
                    }}
                    className="py-2 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-400 font-semibold text-xs transition cursor-pointer hover:bg-rose-500/20"
                  >
                    Kết thúc & Thu bài
                  </button>
                )}

                {canCreateSession && isCancellable && onCancelSession && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = activeSessionDetail;
                      setActiveSessionDetail(null);
                      onCancelSession(target);
                    }}
                    className="py-2 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300 font-semibold text-xs transition cursor-pointer flex items-center justify-center space-x-1.5 hover:bg-amber-500/20"
                  >
                    <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Hủy ca thi</span>
                  </button>
                )}

                {canCreateSession && isDeletable && onDeleteSession && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = activeSessionDetail;
                      setActiveSessionDetail(null);
                      onDeleteSession(target);
                    }}
                    className="py-2 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-400 font-semibold text-xs transition cursor-pointer flex items-center justify-center space-x-1.5 hover:bg-rose-500/20"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Xóa ca thi</span>
                  </button>
                )}
              </div>
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}
