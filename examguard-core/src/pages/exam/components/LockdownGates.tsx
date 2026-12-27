import React, { useCallback, useEffect, useState } from 'react';
import { Monitor, ShieldAlert, Terminal, Download, Copy, RefreshCw, Loader2, Lock } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { apiClient } from '../../../api/apiClient';
import type { ScreenShareStatus } from '../hooks/useScreenShareMonitor';

export interface LockdownBlockInfo {
  code: string;
  message: string;
  mode?: string | null;
  intervalSec?: number | null;
}

interface ScreenShareControl {
  status: ScreenShareStatus;
  errorMsg: string;
  start: () => Promise<boolean>;
}

const shell =
  'min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] flex items-center justify-center p-6';
const card =
  'w-full max-w-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-3xl p-7 space-y-4 shadow-xl';

function ScreenShareStep({ screenShare, intro }: { screenShare: ScreenShareControl; intro?: string }) {
  const busy = screenShare.status === 'starting';
  return (
    <div className="space-y-3">
      {intro && <p className="text-sm text-[var(--color-ink-2)]">{intro}</p>}
      <ul className="text-xs text-[var(--color-ink-2)] list-disc pl-5 space-y-1">
        <li>
          Bấm nút bên dưới → chọn thẻ <b>“Toàn bộ màn hình” (Entire screen)</b> → bấm <b>Chia sẻ</b>.
        </li>
        <li>Hệ thống chỉ gửi 1 ảnh nén mỗi ~20 giây (không quay video, không ghi âm).</li>
        <li>Nếu bấm “Dừng chia sẻ”, bài làm sẽ bị khóa và ghi nhận vi phạm.</li>
      </ul>
      {screenShare.errorMsg && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
          {screenShare.errorMsg}
        </div>
      )}
      <button
        type="button"
        onClick={() => screenShare.start()}
        disabled={busy}
        className="w-full py-3 rounded-xl bg-[var(--color-accent)] text-white font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Monitor className="w-4 h-4" />}
        <span>{busy ? 'Đang chờ bạn chọn màn hình…' : 'Chia sẻ toàn bộ màn hình'}</span>
      </button>
    </div>
  );
}

function AgentStep({ sessionStudentId, onRetry }: { sessionStudentId: string; onRetry: () => void }) {
  const [token, setToken] = useState('');
  const [serverUrl, setServerUrl] = useState('');
  const [err, setErr] = useState('');
  const [downloadingCmd, setDownloadingCmd] = useState(false);

  useEffect(() => {
    let alive = true;
    apiClient
      .post('/api/proctor/agent/token', { sessionStudentId })
      .then((res) => {
        if (!alive) return;
        setToken(res.data?.token || '');
        setServerUrl(res.data?.serverUrl || window.location.origin);
      })
      .catch((e) => alive && setErr(e?.response?.data?.message || 'Không lấy được token Agent'));
    return () => {
      alive = false;
    };
  }, [sessionStudentId]);

  // Tự kiểm tra lại mỗi 6 giây cho tới khi Agent báo cáo lần đầu
  useEffect(() => {
    const id = window.setInterval(onRetry, 6000);
    return () => window.clearInterval(id);
  }, [onRetry]);

  const command = `powershell -ExecutionPolicy Bypass -File .\\ExamGuardAgent.ps1 -Server "${serverUrl}" -Token "${token}"`;

  const downloadOneClickCmd = async () => {
    try {
      setDownloadingCmd(true);
      const res = await apiClient.post(
        '/api/proctor/agent/launcher',
        { sessionStudentId },
        { responseType: 'blob' }
      );
      const url = window.URL.createObjectURL(new Blob([res.data], { type: 'text/plain;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Chay_ExamGuard_Agent.cmd';
      a.click();
      window.URL.revokeObjectURL(url);
      toast.success('Đã tải Chay_ExamGuard_Agent.cmd — Hãy bấm đúp tệp vừa tải để chạy!');
    } catch (e: any) {
      toast.error(e?.response?.data?.message || 'Không tải được tệp chạy nhanh (.cmd)');
    } finally {
      setDownloadingCmd(false);
    }
  };

  const downloadScript = async () => {
    try {
      const res = await apiClient.get('/api/proctor/agent/script', { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'ExamGuardAgent.ps1';
      a.click();
      window.URL.revokeObjectURL(url);
    } catch {
      toast.error('Không tải được ExamGuardAgent.ps1');
    }
  };

  return (
    <div className="space-y-3">
      <div className="p-3.5 rounded-2xl bg-[var(--color-paper)] border border-[var(--color-rule)] space-y-2.5">
        <div className="text-xs font-bold text-[var(--color-ink)]">
          Cách nhanh nhất (2 bước — không cần mở PowerShell hay copy lệnh):
        </div>
        <ol className="text-xs text-[var(--color-ink-2)] list-decimal pl-5 space-y-1">
          <li>
            Bấm nút <b>“Tải tệp chạy nhanh (.cmd)”</b> bên dưới (đã gắn sẵn mã phiên thi của bạn).
          </li>
          <li>
            <b>Bấm đúp chuột</b> vào tệp <code>Chay_ExamGuard_Agent.cmd</code> vừa tải và giữ nguyên cửa sổ đó trong suốt giờ thi.
            Trang này sẽ tự mở đề sau vài giây.
          </li>
        </ol>
        <p className="text-[11px] text-[var(--color-muted)]">
          Nếu Windows hiện cảnh báo SmartScreen, bấm <b>More info</b> → <b>Run anyway</b>. Agent chỉ gửi tên ứng dụng + tiêu đề cửa sổ đang mở để Giám thị đối chiếu, không đọc tệp cá nhân.
        </p>
        <button
          type="button"
          onClick={downloadOneClickCmd}
          disabled={downloadingCmd}
          className="w-full py-3 rounded-xl bg-[var(--color-accent)] text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer shadow-sm"
        >
          {downloadingCmd ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          <span>{downloadingCmd ? 'Đang tạo tệp chạy nhanh…' : 'Tải tệp chạy nhanh (.cmd) — Chỉ cần bấm đúp'}</span>
        </button>
      </div>

      {err && <div className="p-3 rounded-xl bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300">{err}</div>}

      <details className="rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper)] p-3 text-xs">
        <summary className="cursor-pointer font-semibold text-[var(--color-ink-2)] select-none">
          Cách thay thế: Chạy thủ công bằng PowerShell (dành cho kỹ thuật / phòng Lab)
        </summary>
        <div className="mt-2.5 space-y-2.5">
          <button
            type="button"
            onClick={downloadScript}
            className="w-full py-2 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Tải ExamGuardAgent.ps1</span>
          </button>
          <div className="relative">
            <pre className="p-3 pr-12 rounded-xl bg-slate-950 text-emerald-300 text-[11px] font-mono whitespace-pre-wrap break-all">
              {token ? command : 'Đang tạo token…'}
            </pre>
            <button
              type="button"
              disabled={!token}
              onClick={() => {
                navigator.clipboard?.writeText(command);
                toast.success('Đã chép lệnh chạy Agent');
              }}
              className="absolute top-2 right-2 p-1.5 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer disabled:opacity-40"
              aria-label="Chép lệnh"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </details>
    </div>
  );
}

/** Màn hình chặn trước khi phát đề: SEB / chia sẻ màn hình / Agent */
export function LockdownGate({
  block,
  sessionStudentId,
  sessionCode,
  screenShare,
  onRetry,
}: {
  block: LockdownBlockInfo;
  sessionStudentId: string;
  sessionCode?: string;
  screenShare: ScreenShareControl;
  onRetry: () => void;
}) {
  const stableRetry = useCallback(() => onRetry(), [onRetry]);
  const title =
    block.code === 'SEB_REQUIRED'
      ? 'Ca thi yêu cầu Safe Exam Browser'
      : block.code === 'SCREEN_SHARE_REQUIRED'
      ? 'Ca thi yêu cầu chia sẻ toàn màn hình'
      : block.code === 'AGENT_REQUIRED'
      ? 'Ca thi yêu cầu ExamGuard Agent'
      : 'Môi trường thi chưa đạt yêu cầu';
  const Icon = block.code === 'SEB_REQUIRED' ? Lock : block.code === 'AGENT_REQUIRED' ? Terminal : Monitor;

  return (
    <div className={shell}>
      <div className={card}>
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-amber-500/15 text-amber-700 dark:text-amber-300 flex items-center justify-center">
            <Icon className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold">{title}</h1>
            {sessionCode && <p className="text-xs font-mono text-[var(--color-muted)]">{sessionCode}</p>}
          </div>
        </div>

        {block.code !== 'SCREEN_SHARE_REQUIRED' && block.code !== 'AGENT_REQUIRED' && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-900 dark:text-amber-200 flex gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{block.message}</span>
          </div>
        )}

        {block.code === 'SEB_REQUIRED' && (
          <div className="space-y-2 text-xs text-[var(--color-ink-2)]">
            <p>
              Hãy đóng trình duyệt hiện tại và mở ca thi bằng <b>Safe Exam Browser</b> với đúng tệp <b>.seb</b> của ca
              thi (nhờ Giám thị cung cấp).
            </p>
            <p className="text-[11px] text-[var(--color-muted)]">
              Máy chủ xác thực chữ ký của SEB trên từng yêu cầu — đổi User-Agent của Chrome không có tác dụng.
            </p>
          </div>
        )}
        {block.code === 'SCREEN_SHARE_REQUIRED' && <ScreenShareStep screenShare={screenShare} intro={block.message} />}
        {block.code === 'AGENT_REQUIRED' && <AgentStep sessionStudentId={sessionStudentId} onRetry={stableRetry} />}

        <button
          type="button"
          onClick={stableRetry}
          className="w-full py-2.5 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper)] text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Kiểm tra lại</span>
        </button>
      </div>
    </div>
  );
}

/** Lớp phủ giữa giờ thi: thí sinh dừng chia sẻ màn hình → khóa bài cho tới khi chia sẻ lại */
export function ScreenShareOverlay({
  visible,
  screenShare,
}: {
  visible: boolean;
  screenShare: ScreenShareControl;
}) {
  if (!visible) return null;
  return (
    <div className="fixed inset-0 z-[90] bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-6">
      <div className={card}>
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-rose-500/15 text-rose-600 flex items-center justify-center">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold">
              {screenShare.status === 'stopped' ? 'Chia sẻ màn hình đã bị dừng' : 'Cần chia sẻ toàn bộ màn hình để tiếp tục'}
            </h2>
            <p className="text-xs text-[var(--color-muted)]">
              {screenShare.status === 'stopped' ? 'Sự kiện đã được ghi nhận gửi Giám thị.' : 'Ca thi yêu cầu chia sẻ màn hình trong suốt giờ làm bài.'}
            </p>
          </div>
        </div>
        <ScreenShareStep
          screenShare={screenShare}
          intro="Bạn cần chia sẻ lại TOÀN BỘ màn hình để tiếp tục làm bài. Bài làm đã nhập vẫn được giữ nguyên."
        />
      </div>
    </div>
  );
}
