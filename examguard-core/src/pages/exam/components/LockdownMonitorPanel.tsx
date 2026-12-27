import React, { useCallback, useEffect, useState } from 'react';
import { Monitor, Terminal, Lock, AlertTriangle, CheckCircle2, Flag, Ban, EyeOff, Loader2 } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { apiClient } from '../../../api/apiClient';

interface AgentApp {
  name: string;
  title?: string;
}

interface AgentDecision {
  appName: string;
  action: 'IGNORED' | 'FLAGGED' | 'SUSPENDED';
  scope?: 'STUDENT' | 'SESSION';
  byName?: string;
  at?: string;
}

interface LockdownStatus {
  requireSebLockdown: boolean;
  requireScreenShare: boolean;
  requireProcessAgent: boolean;
  allowedExternalApps: string[];
  prohibitedExternalApps?: string[];
  studentStatus?: string;
  trustScore?: number;
  disciplinePenalty?: string;
  screen: { at: string; ageSec: number; fresh: boolean; displaySurface: string; reason: string } | null;
  agent: {
    at: string;
    ageSec: number;
    fresh: boolean;
    host: string;
    agentVersion: string;
    windowedCount: number;
    allowed: AgentApp[];
    prohibited?: AgentApp[];
    unauthorized: AgentApp[];
    remote: AgentApp[];
    ignored?: AgentApp[];
    decisions?: Record<string, AgentDecision>;
  } | null;
}

/**
 * Bảng giám sát khóa môi trường trong modal điều khiển bàn thi của Giám thị:
 * ảnh toàn màn hình mới nhất (tải theo yêu cầu) + danh sách ứng dụng Agent báo cáo
 * kèm 3 nút duyệt trực tiếp: Bỏ qua / Đánh dấu bài / Cấm dùng — Cho tạch ngay (0đ).
 * Tự ẩn nếu ca thi không bật lớp khóa nào.
 */
export function LockdownMonitorPanel({
  examStudentId,
  onReviewed,
}: {
  examStudentId: string;
  onReviewed?: () => void;
}) {
  const [status, setStatus] = useState<LockdownStatus | null>(null);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [imgAt, setImgAt] = useState('');
  const [ignoreRoomWide, setIgnoreRoomWide] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmSuspendApp, setConfirmSuspendApp] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiClient.get(`/api/proctor/lockdown-status/${examStudentId}`);
      const data: LockdownStatus = res.data?.data;
      setStatus(data);
      if (data?.requireScreenShare && data.screen) {
        try {
          const img = await apiClient.get(`/api/proctor/screen-snapshot/${examStudentId}`, { responseType: 'blob' });
          const next = window.URL.createObjectURL(img.data);
          setImgUrl((prev) => {
            if (prev) window.URL.revokeObjectURL(prev);
            return next;
          });
          setImgAt(String(img.headers?.['x-snapshot-at'] || data.screen.at));
        } catch {
          /* chưa có ảnh */
        }
      }
    } catch {
      setStatus(null);
    }
  }, [examStudentId]);

  useEffect(() => {
    load();
    const id = window.setInterval(load, 10000);
    return () => {
      window.clearInterval(id);
    };
  }, [load]);

  useEffect(() => {
    return () => {
      if (imgUrl) window.URL.revokeObjectURL(imgUrl);
    };
  }, [imgUrl]);

  const handleReviewApp = async (app: AgentApp, action: 'IGNORE' | 'FLAG' | 'SUSPEND') => {
    const key = `${app.name}:${action}`;
    try {
      setBusyKey(key);
      const res = await apiClient.post('/api/proctor/agent/review', {
        sessionStudentId: examStudentId,
        examStudentId,
        appName: app.name,
        appTitle: app.title || '',
        action,
        scope: action === 'IGNORE' && ignoreRoomWide ? 'SESSION' : 'STUDENT',
      });
      toast.success(res.data?.message || 'Đã cập nhật xử lý ứng dụng.');
      setConfirmSuspendApp(null);
      await load();
      onReviewed?.();
    } catch (e: any) {
      toast.error(e?.response?.data?.message || 'Không thể xử lý ứng dụng này.');
    } finally {
      setBusyKey(null);
    }
  };

  if (!status || (!status.requireSebLockdown && !status.requireScreenShare && !status.requireProcessAgent)) {
    return null;
  }

  const ageLabel = (sec: number) => (sec < 60 ? `${sec} giây trước` : `${Math.round(sec / 60)} phút trước`);
  const decisions = status.agent?.decisions || {};
  const isSuspended = status.studentStatus === 'SUSPENDED';

  const renderAppRow = (app: AgentApp, kind: 'PROHIBITED' | 'REMOTE' | 'UNAUTHORIZED', idx: number) => {
    const exeKey = app.name.toLowerCase();
    const dec = decisions[exeKey];
    const confirming = confirmSuspendApp === exeKey;
    const rowBusy = busyKey?.startsWith(`${app.name}:`) || false;

    return (
      <li
        key={`${kind}-${app.name}-${idx}`}
        className={`p-2 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
          kind === 'PROHIBITED' || kind === 'REMOTE'
            ? 'bg-rose-600/10 border-rose-600/40 text-rose-800 dark:text-rose-200'
            : 'bg-[var(--color-paper)] border-rose-500/25 text-[var(--color-ink)]'
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[11px] font-bold break-all">{app.name}</span>
            {kind === 'PROHIBITED' && (
              <span className="px-1.5 py-0.5 rounded bg-rose-700 text-white text-[10px] font-bold">
                ỨNG DỤNG BỊ CẤM
              </span>
            )}
            {kind === 'REMOTE' && (
              <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold">
                Điều khiển từ xa / Quay MH
              </span>
            )}
            {dec?.action === 'FLAGGED' && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-500/40 text-[10px] font-bold">
                Đã đánh dấu bài
              </span>
            )}
            {dec?.action === 'SUSPENDED' && (
              <span className="px-1.5 py-0.5 rounded bg-rose-700 text-white text-[10px] font-bold">
                Đã đình chỉ (0đ)
              </span>
            )}
          </div>
          <div className="text-[11px] text-[var(--color-muted)] truncate" title={app.title || '(không tiêu đề)'}>
            {app.title || '(không tiêu đề)'}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 shrink-0">
          {confirming ? (
            <>
              <button
                type="button"
                disabled={rowBusy}
                onClick={() => handleReviewApp(app, 'SUSPEND')}
                className="px-2 py-1 rounded-md bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                {busyKey === `${app.name}:SUSPEND` ? <Loader2 className="w-3 h-3 animate-spin" /> : <Ban className="w-3 h-3" />}
                <span>Xác nhận cho 0đ</span>
              </button>
              <button
                type="button"
                disabled={rowBusy}
                onClick={() => setConfirmSuspendApp(null)}
                className="px-2 py-1 rounded-md border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink-2)] text-[11px] font-semibold cursor-pointer"
              >
                Hủy
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={rowBusy}
                onClick={() => handleReviewApp(app, 'IGNORE')}
                title={ignoreRoomWide ? 'Bỏ qua ứng dụng này cho toàn bộ ca thi' : 'Bỏ qua ứng dụng vô hại này'}
                className="px-2 py-1 rounded-md border border-emerald-600/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                {busyKey === `${app.name}:IGNORE` ? <Loader2 className="w-3 h-3 animate-spin" /> : <EyeOff className="w-3 h-3" />}
                <span>Bỏ qua</span>
              </button>
              <button
                type="button"
                disabled={rowBusy || isSuspended}
                onClick={() => handleReviewApp(app, 'FLAG')}
                title="Đánh dấu bài thi có ứng dụng khả nghi để Giảng viên lưu ý khi chấm"
                className="px-2 py-1 rounded-md border border-amber-600/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-900 dark:text-amber-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                {busyKey === `${app.name}:FLAG` ? <Loader2 className="w-3 h-3 animate-spin" /> : <Flag className="w-3 h-3" />}
                <span>Đánh dấu bài</span>
              </button>
              <button
                type="button"
                disabled={rowBusy || isSuspended}
                onClick={() => setConfirmSuspendApp(exeKey)}
                title="Xác nhận sử dụng ứng dụng bị cấm — Đình chỉ thi (0 điểm) và khóa bài ngay"
                className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <Ban className="w-3 h-3" />
                <span>Tạch (0đ)</span>
              </button>
            </>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="p-3.5 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 font-bold text-[var(--color-ink)]">
          <span>Khóa môi trường thi</span>
          {status.requireSebLockdown && (
            <span className="px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 flex items-center gap-1 text-[11px]">
              <Lock className="w-3 h-3" /> Bắt buộc SEB
            </span>
          )}
          {isSuspended && (
            <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[11px] font-bold">
              ĐÃ ĐÌNH CHỈ (0 ĐIỂM)
            </span>
          )}
        </div>
      </div>

      {status.requireScreenShare && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold">
              <Monitor className="w-3.5 h-3.5" /> Màn hình thí sinh
            </span>
            {status.screen ? (
              <span className={`text-[11px] font-mono ${status.screen.fresh ? 'text-emerald-600' : 'text-rose-600 font-bold'}`}>
                {status.screen.fresh ? 'Đang chia sẻ' : 'MẤT TÍN HIỆU'} · {ageLabel(status.screen.ageSec)}
              </span>
            ) : (
              <span className="text-[11px] font-bold text-rose-600">Chưa chia sẻ màn hình</span>
            )}
          </div>
          {imgUrl ? (
            <div className="rounded-lg overflow-hidden border border-[var(--color-rule)] bg-slate-950">
              <img src={imgUrl} alt="Màn hình thí sinh" className="w-full object-contain max-h-72" />
              <div className="px-2 py-1 text-[10px] text-slate-400 font-mono bg-slate-950">
                Chụp lúc {imgAt ? new Date(imgAt).toLocaleTimeString('vi-VN') : '—'} · {status.screen?.reason || ''}
              </div>
            </div>
          ) : (
            <div className="p-4 text-center text-[11px] text-[var(--color-muted)] border border-dashed border-[var(--color-rule)] rounded-lg">
              Chưa có ảnh màn hình.
            </div>
          )}
        </div>
      )}

      {status.requireProcessAgent && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold">
              <Terminal className="w-3.5 h-3.5" /> ExamGuard Agent
            </span>
            {status.agent ? (
              <span className={`text-[11px] font-mono ${status.agent.fresh ? 'text-emerald-600' : 'text-rose-600 font-bold'}`}>
                {status.agent.fresh ? 'Đang báo cáo' : 'AGENT NGẮT KẾT NỐI'} · {ageLabel(status.agent.ageSec)}
              </span>
            ) : (
              <span className="text-[11px] font-bold text-rose-600">Agent chưa chạy</span>
            )}
          </div>

          <p className="text-[11px] text-[var(--color-muted)]">
            Agent chỉ ghi log cảnh báo (không tự trừ điểm). Giám thị xem trực tiếp rồi chọn <b>Bỏ qua</b>,{' '}
            <b>Đánh dấu bài</b> hoặc <b>Tạch (0đ)</b> nếu đúng là ứng dụng bị cấm.
          </p>

          {(status.allowedExternalApps.length > 0 || (status.prohibitedExternalApps || []).length > 0) && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] p-2 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)]">
              {status.allowedExternalApps.length > 0 && (
                <span className="text-emerald-700 dark:text-emerald-400">
                  <b>Cho phép:</b> {status.allowedExternalApps.join(', ')}
                </span>
              )}
              {(status.prohibitedExternalApps || []).length > 0 && (
                <span className="text-rose-700 dark:text-rose-300">
                  <b>Cấm dùng:</b> {(status.prohibitedExternalApps || []).join(', ')}
                </span>
              )}
            </div>
          )}

          {status.agent && (
            <div className="space-y-2">
              {((status.agent.prohibited || []).length > 0 ||
                status.agent.remote.length > 0 ||
                status.agent.unauthorized.length > 0) ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Ứng dụng cần Giám thị xem xét (
                      {(status.agent.prohibited || []).length + status.agent.remote.length + status.agent.unauthorized.length}):
                    </span>
                    <label className="flex items-center gap-1.5 text-[11px] text-[var(--color-ink-2)] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={ignoreRoomWide}
                        onChange={(e) => setIgnoreRoomWide(e.target.checked)}
                        className="rounded border-[var(--color-rule)]"
                      />
                      <span>Áp dụng “Bỏ qua” cho cả phòng thi</span>
                    </label>
                  </div>

                  <ul className="space-y-1.5">
                    {(status.agent.prohibited || []).map((a, i) => renderAppRow(a, 'PROHIBITED', i))}
                    {status.agent.remote.map((a, i) => renderAppRow(a, 'REMOTE', i))}
                    {status.agent.unauthorized.map((a, i) => renderAppRow(a, 'UNAUTHORIZED', i))}
                  </ul>
                </div>
              ) : (
                <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Không còn ứng dụng khả nghi ({status.agent.windowedCount} cửa sổ)
                </div>
              )}

              <div className="flex flex-wrap gap-1 items-center">
                {status.agent.allowed.map((a, i) => (
                  <span
                    key={`ok-${a.name}-${i}`}
                    className="px-1.5 py-0.5 rounded bg-[var(--color-paper)] border border-[var(--color-rule)] font-mono text-[10px]"
                    title={a.title}
                  >
                    {a.name}
                  </span>
                ))}
                {(status.agent.ignored || []).map((a, i) => (
                  <span
                    key={`ign-${a.name}-${i}`}
                    className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-800 dark:text-emerald-300 font-mono text-[10px]"
                    title={`Đã bỏ qua · ${a.title || ''}`}
                  >
                    ✓ bỏ qua: {a.name}
                  </span>
                ))}
              </div>
              <div className="text-[10px] text-[var(--color-muted)] font-mono">
                {status.agent.host} · Agent v{status.agent.agentVersion || '?'}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
