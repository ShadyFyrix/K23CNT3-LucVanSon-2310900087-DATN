import React, { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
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
  Globe,
  Monitor,
  PenTool,
} from 'lucide-react';
import { Modal } from '../../components/Modal';

export interface ExamSessionItem {
  _id: string;
  code: string;
  title: string;
  subject?: { _id?: string; name: string; courseCode?: string };
  examPaper?: { _id?: string; code?: string; title?: string; durationMinutes?: number };
  room?: {
    _id?: string;
    code: string;
    name: string;
    capacity: number;
    rows?: number;
    cols?: number;
    campus?: any;
    layoutConfig?: any;
    customSeats?: any[];
  };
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
  onOpenReportSigning?: (session: ExamSessionItem) => void;
  onEditSession?: (session: ExamSessionItem) => void;
  onDuplicateSession?: (session: ExamSessionItem) => void;
  onCancelSession?: (session: ExamSessionItem) => void;
  onDeleteSession?: (session: ExamSessionItem) => void;
  onEndSession: (session: ExamSessionItem) => void;
}

function toLocalDateKey(input: Date | string): string {
  const d =
    typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input)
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

function formatRoomTypeLabel(raw?: string): string {
  const normalized = String(raw || '').trim();
  const map: Record<string, string> = {
    LAB_PC: 'Phòng máy',
    Lab: 'Phòng máy',
    BYOD_LAPTOP: 'Laptop BYOD',
    Theory: 'Laptop BYOD',
    ONLINE: 'Trực tuyến',
    ONLINE_EXAM: 'Trực tuyến',
    ONLINE_QUIZ: 'Trực tuyến',
    Meeting: 'Hội trường',
  };
  return map[normalized] || normalized || 'Phòng máy';
}

/**
 * Xếp làn dọc chống đè cả theo thời gian thực lẫn chiều rộng tối thiểu hiển thị trên trục
 */
function assignLanes(roomSessions: ExamSessionItem[], minVisualMinutes: number) {
  const sorted = [...roomSessions].sort(
    (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
  );
  const laneEndTimes: number[] = [];
  const laneAssignments = sorted.map((session) => {
    const startMs = new Date(session.startTime).getTime();
    const realEndMs = session.endTime
      ? new Date(session.endTime).getTime()
      : startMs + (session.durationMinutes || 60) * 60000;
    const visualEndMs = Math.max(realEndMs, startMs + minVisualMinutes * 60000);

    let assignedLane = laneEndTimes.findIndex((lastEnd) => startMs >= lastEnd);
    if (assignedLane === -1) {
      assignedLane = laneEndTimes.length;
      laneEndTimes.push(visualEndMs);
    } else {
      laneEndTimes[assignedLane] = visualEndMs;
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
  onOpenReportSigning,
  onEditSession,
  onDuplicateSession,
  onCancelSession,
  onDeleteSession,
  onEndSession,
}: ResourceTimelineViewProps) {
  const navigate = useNavigate();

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

  const currentTimeInfo = useMemo(() => {
    if (!isToday) return null;
    const now = new Date();
    const currentHour = now.getHours() + now.getMinutes() / 60;
    if (currentHour < startHour || currentHour > endHour) return null;
    return {
      percent: ((currentHour - startHour) / totalHours) * 100,
      label: now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
    };
  }, [isToday, startHour, endHour, totalHours]);

  const sessionsOnDate = useMemo(() => {
    return sessions.filter((s) => {
      if (!s.startTime) return false;
      return toLocalDateKey(s.startTime) === selectedDate;
    });
  }, [sessions, selectedDate]);

  const displayRooms: RoomItem[] = useMemo(() => {
    const base = [...(rooms || [])];
    base.push({
      _id: '__ONLINE__',
      code: 'ONLINE',
      name: 'Thi Trực Tuyến & Quiz Arena',
      capacity: 0,
      roomType: 'ONLINE',
      isVirtualOnlineRow: true,
    });
    return base;
  }, [rooms]);

  // Chiều rộng tối thiểu theo % trục để ca thi ngắn (5–15 phút) luôn đủ chỗ hiển thị rõ ràng
  const minWidthPercent = timeRangeMode === '24H' ? 18 : 22;
  const minVisualMinutes = timeRangeMode === '24H' ? 260 : 160;

  const getSessionPosition = (session: ExamSessionItem) => {
    const start = new Date(session.startTime);
    const sHour = start.getHours() + start.getMinutes() / 60;
    const durationHours = (session.durationMinutes || 60) / 60;

    const clampedStart = Math.max(startHour, Math.min(endHour, sHour));
    const clampedEnd = Math.max(startHour, Math.min(endHour, sHour + durationHours));

    const rawLeft = ((clampedStart - startHour) / totalHours) * 100;
    const realWidth = ((clampedEnd - clampedStart) / totalHours) * 100;
    const widthPercent = Math.min(100, Math.max(minWidthPercent, realWidth));
    const leftPercent = Math.max(0, Math.min(rawLeft, 100 - widthPercent));

    return { leftPercent, widthPercent };
  };

  const getSessionStyle = (session: ExamSessionItem) => {
    const now = Date.now();
    const start = session.startTime ? new Date(session.startTime).getTime() : now;
    const end = session.endTime
      ? new Date(session.endTime).getTime()
      : start + (session.durationMinutes || 60) * 60000;

    if (session.status === 'CANCELLED') {
      return {
        card: 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-300 dark:border-rose-800/70 text-rose-950 dark:text-rose-100',
        dot: 'bg-[#b91c1c]',
        badge: 'bg-rose-100/90 dark:bg-rose-950/70 text-[#b91c1c] dark:text-rose-300',
        label: 'Đã hủy',
        isEnded: true,
      };
    }
    if (session.gradingStatus === 'PUBLISHED') {
      return {
        card: 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800/70 text-emerald-950 dark:text-emerald-100',
        dot: 'bg-[#15803d]',
        badge: 'bg-emerald-100/90 dark:bg-emerald-950/70 text-[#15803d] dark:text-emerald-300',
        label: 'Đã công bố',
        isEnded: true,
      };
    }
    if (session.status === 'COMPLETED' || now > end) {
      return {
        card: 'bg-[var(--color-paper-2)] border-[var(--color-rule)] hover:border-[var(--color-ink-2)]/40 text-[var(--color-ink)]',
        dot: 'bg-slate-500',
        badge: 'bg-[var(--color-paper)] text-[var(--color-ink-2)] border border-[var(--color-rule)]',
        label: 'Đã kết thúc',
        isEnded: true,
      };
    }
    if (now >= start && now <= end) {
      return {
        card: 'bg-[var(--color-frosted-ice)]/75 dark:bg-[var(--color-frosted-ice)]/60 border-[var(--color-electric)] text-[var(--color-royal)] dark:text-rose-50',
        dot: 'bg-[var(--color-electric)]',
        badge: 'bg-[var(--color-electric)] text-white',
        label: 'Đang thi',
        isEnded: false,
      };
    }
    return {
      card: 'bg-amber-50/85 dark:bg-amber-950/25 border-amber-300 dark:border-amber-700/60 text-amber-950 dark:text-amber-100',
      dot: 'bg-[#b45309]',
      badge: 'bg-amber-100 dark:bg-amber-900/50 text-[#b45309] dark:text-amber-300',
      label: 'Sắp thi',
      isEnded: false,
    };
  };

  const hourSlots = useMemo(() => {
    if (timeRangeMode === '24H') {
      return [0, 4, 8, 12, 16, 20];
    }
    return [7, 9, 11, 13, 15, 17];
  }, [timeRangeMode]);

  return (
    <div className="font-sans">
      {/* ── KHỐI LỊCH TÀI NGUYÊN HỢP NHẤT (ARCHIVAL FOLIO LEDGER) ── */}
      <div className="border border-[var(--color-rule)] rounded-xl bg-[var(--color-paper)] overflow-hidden">
        {/* Thanh điều hướng ngày & khung giờ gắn liền đầu bảng */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 px-4 py-3 border-b border-[var(--color-rule)] bg-[var(--color-paper)]">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper-2)] p-0.5">
              <button
                type="button"
                aria-label="Ngày trước"
                onClick={handlePrevDay}
                className="p-1.5 rounded-md text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:bg-[var(--color-paper)] transition cursor-pointer"
                title="Ngày trước"
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={handleToday}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition cursor-pointer ${
                  isToday
                    ? 'bg-[var(--color-paper)] text-[var(--color-ink)] border border-[var(--color-rule)]'
                    : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                }`}
              >
                Hôm nay
              </button>
              <button
                type="button"
                aria-label="Ngày sau"
                onClick={handleNextDay}
                className="p-1.5 rounded-md text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:bg-[var(--color-paper)] transition cursor-pointer"
                title="Ngày sau"
              >
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
              <h2 className="text-base font-bold capitalize tracking-[-0.015em] text-[var(--color-ink)]">
                {formattedDateTitle}
              </h2>
              <span className="text-xs text-[var(--color-ink-2)] tabular-nums">
                <strong className="font-semibold text-[var(--color-electric)]">{sessionsOnDate.length} ca thi</strong>
                {' · '}
                {rooms.length} phòng máy & trực tuyến
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-0.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-xs">
              <button
                type="button"
                aria-pressed={timeRangeMode === '24H'}
                onClick={() => setTimeRangeMode('24H')}
                className={`px-2.5 py-1 rounded-md font-semibold transition cursor-pointer ${
                  timeRangeMode === '24H'
                    ? 'bg-[var(--color-paper)] text-[var(--color-ink)] border border-[var(--color-rule)]'
                    : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                }`}
              >
                24 giờ (00–24h)
              </button>
              <button
                type="button"
                aria-pressed={timeRangeMode === '12H'}
                onClick={() => setTimeRangeMode('12H')}
                className={`px-2.5 py-1 rounded-md font-semibold transition cursor-pointer ${
                  timeRangeMode === '12H'
                    ? 'bg-[var(--color-paper)] text-[var(--color-ink)] border border-[var(--color-rule)]'
                    : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                }`}
              >
                Học thuật (07–19h)
              </button>
            </div>

            <input
              type="date"
              aria-label="Chọn ngày xem lịch thi"
              value={selectedDate}
              onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
              className="rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink)] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-electric)]/40 transition"
            />
          </div>
        </div>

        {/* Thước giờ & Lưới phòng thi (cuộn ngang an toàn trên màn hình nhỏ) */}
        <div className="overflow-x-auto">
          <div className="min-w-[820px]">
            {/* Header các cột giờ */}
            <div className="flex border-b border-[var(--color-rule)] bg-[var(--color-paper-2)]/80 sticky top-0 z-20">
              <div className="w-60 min-w-[240px] px-4 py-2.5 text-[11px] font-mono font-semibold uppercase tracking-[0.06em] text-[var(--color-ink-2)] border-r border-[var(--color-rule)] flex items-center justify-between">
                <span>Phòng thi</span>
                <span className="font-normal tabular-nums">{rooms.length} + Online</span>
              </div>

              <div className="flex-1 relative flex">
                {hourSlots.map((hour, idx) => {
                  const hourLabel = `${String(hour).padStart(2, '0')}:00`;
                  const isLast = idx === hourSlots.length - 1;
                  return (
                    <div
                      key={hour}
                      className="flex-1 py-2.5 px-2 border-r last:border-r-0 border-[var(--color-rule)]/80 text-[11px] font-mono font-semibold tabular-nums text-[var(--color-ink-2)] flex justify-between items-center"
                    >
                      <span>{hourLabel}</span>
                      {isLast && <span>{String(endHour).padStart(2, '0')}:00</span>}
                    </div>
                  );
                })}

                {/* Nhãn giờ hiện tại căn giữa gọn trên thước giờ */}
                {currentTimeInfo && (
                  <div
                    className="absolute top-1/2 -translate-y-1/2 z-30 -translate-x-1/2 pointer-events-none"
                    style={{ left: `${currentTimeInfo.percent}%` }}
                  >
                    <span className="inline-block px-2 py-0.5 rounded-md bg-[var(--color-electric)] text-white text-[11px] font-mono font-bold tabular-nums leading-tight">
                      {currentTimeInfo.label}
                    </span>
                  </div>
                )}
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

                const { laneCount, items: lanedItems } = assignLanes(roomSessions, minVisualMinutes);
                const laneHeight = 86;
                const rowMinHeight = Math.max(96, laneCount * laneHeight + 16);

                return (
                  <div
                    key={room._id || room.code}
                    className="flex group hover:bg-[var(--color-paper-2)]/35 transition-colors"
                    style={{ minHeight: `${rowMinHeight}px` }}
                  >
                    {/* CỘT TRÁI: THÔNG TIN PHÒNG THI */}
                    <div className="w-60 min-w-[240px] px-4 py-3 border-r border-[var(--color-rule)] bg-[var(--color-paper-2)]/30 flex flex-col justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          {isVirtual ? (
                            <Globe className="w-3.5 h-3.5 text-[var(--color-electric)] shrink-0" aria-hidden="true" />
                          ) : (
                            <Monitor className="w-3.5 h-3.5 text-[#15803d] dark:text-emerald-400 shrink-0" aria-hidden="true" />
                          )}
                          <h3 className="font-bold text-sm truncate text-[var(--color-ink)]">{room.code}</h3>
                          <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink-2)] shrink-0">
                            {formatRoomTypeLabel(room.roomType || (room as any).type)}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--color-ink-2)] mt-0.5 truncate" title={room.name}>
                          {room.name}
                        </p>
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-[var(--color-ink-2)] pt-1.5 border-t border-[var(--color-rule)]/70">
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Users className="w-3 h-3" aria-hidden="true" />
                          <span>{isVirtual ? 'Không giới hạn' : `${room.capacity} máy thi`}</span>
                        </span>
                        {canCreateSession && (
                          <button
                            type="button"
                            onClick={() => onOpenCreateModal(isVirtual ? undefined : room._id, `${selectedDate}T08:00`)}
                            className="text-[var(--color-electric)] hover:underline font-semibold inline-flex items-center gap-0.5 cursor-pointer"
                            title={isVirtual ? 'Lên lịch ca thi trực tuyến' : 'Lên lịch ca thi tại phòng này'}
                          >
                            <Plus className="w-3 h-3" aria-hidden="true" />
                            <span>Xếp ca</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* CỘT PHẢI: TRỤC GANTT TIMELINE */}
                    <div className="flex-1 relative">
                      {/* Lưới giờ dọc */}
                      <div className="absolute inset-0 flex pointer-events-none">
                        {hourSlots.map((_, idx) => (
                          <div
                            key={idx}
                            className="flex-1 border-r last:border-r-0 border-[var(--color-rule)]/60 border-dashed"
                          />
                        ))}
                      </div>

                      {/* Vùng click nhanh xếp ca khi phòng trống (chỉ hiện chữ khi hover để không bị vạch giờ hiện tại cắt ngang) */}
                      {roomSessions.length === 0 && canCreateSession && (
                        <button
                          type="button"
                          onClick={() => onOpenCreateModal(isVirtual ? undefined : room._id, `${selectedDate}T08:00`)}
                          aria-label={isVirtual ? 'Xếp ca thi trực tuyến' : `Xếp ca thi tại phòng ${room.code}`}
                          className="absolute inset-0 w-full h-full flex items-center justify-start px-5 text-xs text-[var(--color-ink-2)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-dashed border-[var(--color-rule)] bg-[var(--color-paper)] text-[var(--color-ink-2)] hover:border-[var(--color-electric)] hover:text-[var(--color-electric)] font-medium">
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{isVirtual ? 'Nhấn để xếp ca trực tuyến' : 'Phòng trống · Nhấn để xếp ca'}</span>
                          </span>
                        </button>
                      )}

                      {/* Vạch chỉ báo giờ hiện tại (nằm dưới thẻ ca thi, mảnh và êm mắt) */}
                      {currentTimeInfo && (
                        <div
                          className="absolute top-0 bottom-0 z-10 w-px bg-[var(--color-electric)]/55 pointer-events-none"
                          style={{ left: `${currentTimeInfo.percent}%` }}
                        />
                      )}

                      {/* Các khối ca thi */}
                      {lanedItems.map(({ session, lane }) => {
                        const pos = getSessionPosition(session);
                        const style = getSessionStyle(session);
                        const startTimeFormatted = new Date(session.startTime).toLocaleTimeString('vi-VN', {
                          hour: '2-digit',
                          minute: '2-digit',
                        });
                        const endTimeFormatted = new Date(
                          session.endTime ||
                            new Date(new Date(session.startTime).getTime() + (session.durationMinutes || 60) * 60000)
                        ).toLocaleTimeString('vi-VN', {
                          hour: '2-digit',
                          minute: '2-digit',
                        });
                        const proctorName = session.proctor1?.fullName || 'Chưa phân công';

                        return (
                          <button
                            key={session._id}
                            type="button"
                            onClick={() => setActiveSessionDetail(session)}
                            aria-label={`Chi tiết ca thi ${session.title} (${session.code})`}
                            title={`${session.title} (${startTimeFormatted}–${endTimeFormatted}) · ${session.studentCount ?? 0} SV · ${proctorName}`}
                            className={`text-left absolute z-20 rounded-lg border px-3 py-2 cursor-pointer transition-colors hover:z-30 flex flex-col justify-between focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-electric)] ${style.card}`}
                            style={{
                              left: `${pos.leftPercent}%`,
                              width: `${pos.widthPercent}%`,
                              minWidth: '220px',
                              top: `${8 + lane * laneHeight}px`,
                              height: '76px',
                            }}
                          >
                            {/* Hàng 1: Tên môn/ca + Trạng thái không gãy dòng */}
                            <div className="flex items-center justify-between gap-2 w-full min-w-0">
                              <span className="font-bold text-xs truncate leading-tight" title={session.subject?.name || session.title}>
                                {session.subject?.name || session.title}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[11px] font-semibold whitespace-nowrap shrink-0 leading-none ${style.badge}`}
                              >
                                {style.label}
                              </span>
                            </div>

                            {/* Hàng 2: Giờ thi + Sĩ số */}
                            <div className="flex items-center justify-between gap-2 text-[11px] opacity-85 w-full min-w-0">
                              <span className="font-mono tabular-nums whitespace-nowrap shrink-0">
                                {startTimeFormatted}–{endTimeFormatted}
                              </span>
                              <span className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 font-semibold tabular-nums">
                                <Users className="w-3 h-3" aria-hidden="true" />
                                {session.studentCount ?? 0} SV
                              </span>
                            </div>

                            {/* Hàng 3: Giám thị chiếm trọn chiều rộng thẻ để không bị cắt ngắn */}
                            <div className="text-[11px] opacity-85 truncate w-full" title={`Giám thị: ${proctorName}`}>
                              GT: {proctorName}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer Legend đồng nhất màu với hệ Academic Monograph */}
        <div className="px-4 py-2.5 border-t border-[var(--color-rule)] bg-[var(--color-paper-2)]/70 text-[var(--color-ink-2)] flex flex-wrap items-center justify-between text-xs gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-semibold text-[var(--color-ink)]">Trạng thái:</span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[var(--color-electric)]" aria-hidden="true" />
              <span className="text-[var(--color-electric)] font-semibold">Đang thi</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#b45309]" aria-hidden="true" />
              <span>Lên lịch / Sắp thi</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-slate-500" aria-hidden="true" />
              <span>Đã kết thúc</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#15803d]" aria-hidden="true" />
              <span>Đã công bố điểm</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#b91c1c]" aria-hidden="true" />
              <span>Đã hủy</span>
            </span>
          </div>

          <div className="inline-flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-[var(--color-ink-2)]">
            <span className="w-2 h-2 rounded-full bg-[var(--color-electric)]" aria-hidden="true" />
            <span>
              Hiện tại: {new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
            </span>
          </div>
        </div>
      </div>

      {/* Modal chi tiết ca thi */}
      <Modal
        isOpen={!!activeSessionDetail}
        onClose={() => setActiveSessionDetail(null)}
        title={
          activeSessionDetail ? (
            <div className="flex items-center space-x-3">
              <div className="w-9 h-9 rounded-lg bg-[var(--color-electric)]/10 text-[var(--color-electric)] border border-[var(--color-electric)]/20 flex items-center justify-center shrink-0">
                <Clock className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-sm text-[var(--color-ink)] truncate">{activeSessionDetail.title}</div>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="text-[11px] font-mono text-[var(--color-ink-2)]">
                    {activeSessionDetail.code}
                  </span>
                  <span className={`px-1.5 py-0.5 rounded text-[11px] font-semibold leading-none ${getSessionStyle(activeSessionDetail).badge}`}>
                    {getSessionStyle(activeSessionDetail).label}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            ''
          )
        }
        maxWidth="max-w-lg"
      >
        {activeSessionDetail &&
          (() => {
            const st = getSessionStyle(activeSessionDetail);
            const isDeletable =
              activeSessionDetail.status === 'SCHEDULED' || activeSessionDetail.status === 'CANCELLED';
            const isCancellable =
              activeSessionDetail.status !== 'COMPLETED' && activeSessionDetail.status !== 'CANCELLED';
            const isEditable =
              activeSessionDetail.status !== 'COMPLETED' && activeSessionDetail.status !== 'CANCELLED';

            return (
              <div className="space-y-4">
                <div className="px-4 py-1 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-xs divide-y divide-[var(--color-rule)]/70 text-[var(--color-ink)]">
                  <div className="flex items-center justify-between gap-4 py-2.5">
                    <span className="text-[var(--color-ink-2)] shrink-0">Môn học</span>
                    <span className="font-semibold text-right">{activeSessionDetail.subject?.name || '—'}</span>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-2.5">
                    <span className="text-[var(--color-ink-2)] shrink-0">Đề thi</span>
                    <span className="font-semibold text-right">
                      {activeSessionDetail.examPaper?.title || activeSessionDetail.examPaper?.code || '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-2.5">
                    <span className="text-[var(--color-ink-2)] shrink-0">Thời gian thi</span>
                    <span className="font-mono font-semibold tabular-nums text-right">
                      {new Date(activeSessionDetail.startTime).toLocaleTimeString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      –{' '}
                      {new Date(activeSessionDetail.endTime).toLocaleTimeString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      <span className="text-[var(--color-ink-2)] font-normal">({activeSessionDetail.durationMinutes} phút)</span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-2.5">
                    <span className="text-[var(--color-ink-2)] shrink-0">Phòng thi</span>
                    <span className="font-semibold text-right">
                      {activeSessionDetail.room?.code
                        ? `${activeSessionDetail.room.code} (${activeSessionDetail.room.capacity || 40} máy)`
                        : 'Thi trực tuyến (Không gán phòng)'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-2.5">
                    <span className="text-[var(--color-ink-2)] shrink-0">Thí sinh đã xếp</span>
                    <span className="font-mono font-semibold tabular-nums text-[var(--color-electric)]">
                      {activeSessionDetail.studentCount ?? 0} thí sinh
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-2.5">
                    <span className="text-[var(--color-ink-2)] shrink-0">Giám thị 1 / 2</span>
                    <span className="font-semibold text-right">
                      {activeSessionDetail.proctor1?.fullName || 'Chưa phân công'}
                      {activeSessionDetail.proctor2?.fullName ? ` · ${activeSessionDetail.proctor2.fullName}` : ''}
                    </span>
                  </div>
                  {activeSessionDetail.inspector?.fullName && (
                    <div className="flex items-center justify-between gap-4 py-2.5">
                      <span className="text-[var(--color-ink-2)] shrink-0">Thanh tra</span>
                      <span className="font-semibold text-right">{activeSessionDetail.inspector.fullName}</span>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5 pt-3 border-t border-[var(--color-rule)]">
                  {canCreateSession && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = activeSessionDetail;
                        setActiveSessionDetail(null);
                        onOpenCandidateManager(target);
                      }}
                      className="py-2.5 min-h-[38px] rounded-lg bg-[var(--color-electric)] hover:bg-[var(--color-royal)] text-white font-semibold text-xs transition cursor-pointer flex items-center justify-center gap-1.5"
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
                    className="py-2.5 min-h-[38px] rounded-lg border border-[var(--color-electric)]/35 bg-[var(--color-paper)] text-[var(--color-electric)] hover:bg-[var(--color-electric)]/8 font-semibold text-xs transition cursor-pointer flex items-center justify-center gap-1.5"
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
                      className="py-2 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-[var(--color-ink)] font-semibold text-xs transition cursor-pointer flex items-center justify-center gap-1.5 hover:bg-[var(--color-paper-2)]"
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
                      className="py-2 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-[var(--color-ink)] font-semibold text-xs transition cursor-pointer flex items-center justify-center gap-1.5 hover:bg-[var(--color-paper-2)]"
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
                    className="py-2 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-[var(--color-ink)] font-semibold text-xs transition cursor-pointer flex items-center justify-center gap-1.5 hover:bg-[var(--color-paper-2)]"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{st.isEnded ? 'Rà soát điểm' : 'Xem bảng điểm'}</span>
                  </button>

                  {onOpenReportSigning && activeSessionDetail.status !== 'CANCELLED' && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = activeSessionDetail;
                        setActiveSessionDetail(null);
                        onOpenReportSigning(target);
                      }}
                      className={`py-2 rounded-lg font-semibold text-xs transition cursor-pointer flex items-center justify-center gap-1.5 ${
                        st.isEnded
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm'
                          : 'border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
                      }`}
                    >
                      <PenTool className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Biên bản & Ký số</span>
                    </button>
                  )}

                  {canCreateSession && !st.isEnded && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = activeSessionDetail;
                        setActiveSessionDetail(null);
                        onEndSession(target);
                      }}
                      className="py-2 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-[#b91c1c] dark:text-rose-300 font-semibold text-xs transition cursor-pointer hover:bg-rose-100 dark:hover:bg-rose-950/50"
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
                      className="py-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-[#b45309] dark:text-amber-300 font-semibold text-xs transition cursor-pointer flex items-center justify-center gap-1.5 hover:bg-amber-100"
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
                      className="py-2 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-[#b91c1c] dark:text-rose-300 font-semibold text-xs transition cursor-pointer flex items-center justify-center gap-1.5 hover:bg-rose-100"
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
