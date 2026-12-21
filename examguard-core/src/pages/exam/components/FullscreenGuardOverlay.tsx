import React from 'react';
import { Maximize2, ShieldAlert } from 'lucide-react';

interface FullscreenGuardOverlayProps {
  visible: boolean;
  graceSecondsLeft: number | null;
  exitedDuringExam: boolean;
  onEnterFullscreen: () => void;
}

/**
 * Màn che bắt buộc chế độ Toàn màn hình (Fullscreen) khi đang làm bài thi.
 * - Khi thí sinh mới vào thi (hoặc F5 vào lại): yêu cầu bật Fullscreen để mở đề (không phạt).
 * - Khi thí sinh nhấn Esc thoát giữa giờ: đếm ngược 5 giây ân hạn trước khi ghi nhận vi phạm FULLSCREEN_EXIT.
 */
export const FullscreenGuardOverlay: React.FC<FullscreenGuardOverlayProps> = ({
  visible,
  graceSecondsLeft,
  exitedDuringExam,
  onEnterFullscreen,
}) => {
  if (!visible) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Yêu cầu chế độ toàn màn hình"
      className="fixed inset-0 z-[70] bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div className="max-w-md w-full rounded-2xl border border-slate-700/80 bg-slate-900 text-slate-100 p-6 sm:p-7 shadow-2xl text-center space-y-5">
        <div
          className={`w-14 h-14 rounded-2xl mx-auto flex items-center justify-center border ${
            exitedDuringExam
              ? 'bg-amber-500/15 border-amber-500/40 text-amber-400'
              : 'bg-blue-500/15 border-blue-500/40 text-blue-400'
          }`}
        >
          {exitedDuringExam ? <ShieldAlert className="w-7 h-7" /> : <Maximize2 className="w-7 h-7" />}
        </div>

        <div className="space-y-2">
          <h2 className="text-lg font-bold text-white">
            {exitedDuringExam ? 'Bạn vừa thoát chế độ Toàn màn hình' : 'Bật Toàn màn hình để làm bài thi'}
          </h2>
          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
            {exitedDuringExam
              ? 'Quy chế phòng thi yêu cầu duy trì chế độ Toàn màn hình trong suốt thời gian làm bài. Đề thi được tạm che để bảo vệ phiên thi.'
              : 'Nhấn nút bên dưới để chuyển sang chế độ Toàn màn hình và tiếp tục làm bài thi.'}
          </p>
        </div>

        {exitedDuringExam && graceSecondsLeft !== null && (
          <div
            className={`px-4 py-2.5 rounded-xl border text-xs font-semibold ${
              graceSecondsLeft > 0
                ? 'bg-amber-500/10 border-amber-500/35 text-amber-300'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
            }`}
          >
            {graceSecondsLeft > 0 ? (
              <>
                Vui lòng quay lại Toàn màn hình trong <span className="font-mono font-extrabold text-sm">{graceSecondsLeft}s</span> để không bị ghi nhận vi phạm.
              </>
            ) : (
              'Đã ghi nhận cảnh báo thoát Toàn màn hình (FULLSCREEN_EXIT). Hãy bật lại Toàn màn hình để tiếp tục làm bài.'
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onEnterFullscreen}
          className="w-full py-3.5 px-5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-sm shadow-lg shadow-blue-900/40 flex items-center justify-center gap-2 transition cursor-pointer"
        >
          <Maximize2 className="w-4 h-4" />
          <span>{exitedDuringExam ? 'Quay lại Toàn màn hình ngay' : 'Bật Toàn màn hình & Làm bài'}</span>
        </button>
      </div>
    </div>
  );
};
