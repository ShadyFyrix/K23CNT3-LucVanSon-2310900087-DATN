import React from 'react';
import { ShieldAlert, Check } from 'lucide-react';

export interface SecurityAlertData {
  eventType?: string;
  title: string;
  message: string;
  penalty: number;
  newScore: number;
}

export interface DirectWarningData {
  message: string;
  timestamp?: Date;
}

interface TopWarningBannerProps {
  securityAlert: SecurityAlertData | null;
  directWarning: DirectWarningData | null;
  onDismissSecurityAlert: () => void;
  onDismissDirectWarning: () => void;
}

/**
 * Hiển thị thanh thông báo vi phạm và nhắc nhở từ giám thị ở đầu màn hình
 */
export const TopWarningBanner: React.FC<TopWarningBannerProps> = ({
  securityAlert,
  directWarning,
  onDismissSecurityAlert,
  onDismissDirectWarning,
}) => {
  if (!securityAlert && !directWarning) return null;

  return (
    <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[9999] w-[calc(100%-1.5rem)] max-w-4xl flex flex-col gap-2 pointer-events-none">
      {/* ── CẢNH BÁO VI PHẠM AN NINH ── */}
      {securityAlert && (
        <div
          role="alert"
          aria-live="assertive"
          className="pointer-events-auto bg-white dark:bg-slate-900/95 border-2 border-red-500/90 backdrop-blur-md rounded-2xl shadow-2xl p-3 sm:px-4 sm:py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-slate-900 dark:text-white"
        >
          <div className="flex items-start sm:items-center space-x-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-red-500/15 border border-red-500/35 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-500/15 text-red-700 dark:text-red-300 border border-red-500/30 uppercase tracking-wider shrink-0">
                  Cảnh báo vi phạm
                </span>
                <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white break-words">
                  {securityAlert.title}
                </span>
              </div>
              <p className="text-xs text-red-700 dark:text-red-200 mt-1 font-medium leading-relaxed break-words">
                &ldquo;{securityAlert.message}&rdquo;
              </p>
            </div>
          </div>

          <div className="flex items-center justify-end space-x-2 sm:space-x-3 shrink-0">
            <div className="flex items-center space-x-2 bg-slate-100 dark:bg-slate-950/80 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 text-xs">
              <span className="text-red-600 dark:text-red-400 font-bold tabular-nums">-{securityAlert.penalty}đ</span>
              <span className="text-slate-400 dark:text-slate-600">|</span>
              <span className="text-slate-600 dark:text-slate-400 text-[11px]">Uy tín:</span>
              <span
                className={`font-bold tabular-nums ${
                  securityAlert.newScore >= 80
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : securityAlert.newScore >= 50
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-red-700 dark:text-red-400'
                }`}
              >
                {securityAlert.newScore}/100
              </span>
            </div>

            <button
              type="button"
              onClick={onDismissSecurityAlert}
              aria-label="Đã hiểu cảnh báo vi phạm"
              className="min-h-[36px] px-3.5 py-1.5 bg-red-600 hover:bg-red-500 text-white font-bold text-xs rounded-xl transition shadow-sm flex items-center space-x-1.5 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Đã hiểu</span>
            </button>
          </div>
        </div>
      )}

      {/* ── NHẮC NHỞ TRỰC TIẾP TỪ GIÁM THỊ ── */}
      {directWarning && (
        <div
          role="alert"
          aria-live="assertive"
          className="pointer-events-auto bg-white dark:bg-slate-900/95 border-2 border-amber-500/90 backdrop-blur-md rounded-2xl shadow-2xl p-3 sm:px-4 sm:py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-slate-900 dark:text-white"
        >
          <div className="flex items-start sm:items-center space-x-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 uppercase tracking-wider shrink-0">
                  Nhắc nhở từ giám thị
                </span>
                <span className="text-xs sm:text-sm font-bold text-amber-800 dark:text-amber-300 break-words">
                  Yêu cầu tuân thủ quy chế phòng thi
                </span>
              </div>
              <p className="text-xs text-slate-700 dark:text-amber-100 mt-1 font-medium leading-relaxed break-words">
                &ldquo;{directWarning.message}&rdquo;
              </p>
            </div>
          </div>

          <div className="flex items-center justify-end space-x-2 shrink-0">
            <span className="hidden sm:inline text-xs text-amber-800 dark:text-amber-300 font-semibold bg-amber-500/10 px-2.5 py-1 rounded-xl border border-amber-500/25">
              {directWarning.timestamp
                ? `Nhắc nhở lúc ${new Date(directWarning.timestamp).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`
                : 'Nhắc nhở trực tiếp'}
            </span>
            <button
              type="button"
              onClick={onDismissDirectWarning}
              aria-label="Đóng nhắc nhở từ giám thị và tiếp tục làm bài"
              className="min-h-[36px] px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-xl transition shadow-sm flex items-center space-x-1.5 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Tiếp tục làm bài</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
