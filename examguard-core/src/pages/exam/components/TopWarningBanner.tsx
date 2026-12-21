import React, { useEffect } from 'react';
import { ShieldAlert, Check, AlertTriangle, Info, X } from 'lucide-react';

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

const CRITICAL_EVENT_TYPES = new Set([
  'IMPERSONATION_DETECTED',
  'MULTIPLE_FACES',
  'SPOOF_DETECTED',
  'DEVTOOLS_OPEN',
  'PHONE_DETECTED',
  'SEB_INTEGRITY_BREACH',
]);

function getAlertTier(alert: SecurityAlertData): 1 | 2 | 3 {
  const code = String(alert.eventType || '').toUpperCase();
  if (CRITICAL_EVENT_TYPES.has(code) || alert.penalty >= 20 || alert.newScore <= 30) {
    return 3; // Nghiêm trọng: cố định yêu cầu bấm "Đã hiểu"
  }
  if (alert.penalty <= 0 || code.endsWith('_WARNING')) {
    return 1; // Nhắc nhở nhẹ: toast nhỏ tự tắt sau 4s
  }
  return 2; // Vi phạm trung bình: banner gọn tự tắt sau 6s
}

/**
 * Hệ thống thông báo 3 cấp trong lúc thi:
 *  - Cấp 1 (Nhắc nhở nhẹ, 0đ): Toast nhỏ góc trên tự tắt sau 4s
 *  - Cấp 2 (Vi phạm trung bình): Banner cảnh báo gọn tự tắt sau 6s
 *  - Cấp 3 (Nghiêm trọng / Giám thị gửi trực tiếp): Banner cố định bắt buộc bấm "Đã hiểu"
 */
export const TopWarningBanner: React.FC<TopWarningBannerProps> = ({
  securityAlert,
  directWarning,
  onDismissSecurityAlert,
  onDismissDirectWarning,
}) => {
  const tier = securityAlert ? getAlertTier(securityAlert) : null;

  useEffect(() => {
    if (!securityAlert || !tier || tier === 3) return;
    const ms = tier === 1 ? 4000 : 6000;
    const t = setTimeout(() => {
      onDismissSecurityAlert();
    }, ms);
    return () => clearTimeout(t);
  }, [securityAlert, tier, onDismissSecurityAlert]);

  if (!securityAlert && !directWarning) return null;

  return (
    <>
      {/* ── CẤP 1: TOAST NHẮC NHỞ NHẸ (Tự tắt sau 4s, không che đề) ── */}
      {securityAlert && tier === 1 && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-16 right-4 z-[9998] max-w-sm w-[calc(100%-2rem)] pointer-events-auto bg-white/95 dark:bg-slate-900/95 border border-amber-400/70 backdrop-blur-md rounded-xl shadow-xl px-3.5 py-2.5 flex items-start gap-2.5 text-slate-900 dark:text-slate-100"
        >
          <Info className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold text-amber-800 dark:text-amber-300">{securityAlert.title}</div>
            <p className="text-[11px] text-slate-700 dark:text-slate-300 leading-snug mt-0.5">{securityAlert.message}</p>
          </div>
          <button
            type="button"
            onClick={onDismissSecurityAlert}
            aria-label="Đóng nhắc nhở"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ── CẤP 2 & CẤP 3 & NHẮC NHỞ GIÁM THỊ ── */}
      {(directWarning || (securityAlert && (tier === 2 || tier === 3))) && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[9999] w-[calc(100%-1.5rem)] max-w-3xl flex flex-col gap-2 pointer-events-none">
          {/* CẤP 2: VI PHẠM TRUNG BÌNH (Banner gọn, tự đóng sau 6s) */}
          {securityAlert && tier === 2 && (
            <div
              role="alert"
              aria-live="polite"
              className="pointer-events-auto bg-white/95 dark:bg-slate-900/95 border border-amber-500/80 backdrop-blur-md rounded-xl shadow-xl px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-slate-900 dark:text-white"
            >
              <div className="flex items-start sm:items-center space-x-2.5 min-w-0">
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                      {securityAlert.title}
                    </span>
                    <span className="text-[11px] font-mono font-bold text-rose-600 dark:text-rose-400">
                      -{securityAlert.penalty}đ · Uy tín {securityAlert.newScore}/100
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-snug">
                    {securityAlert.message}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onDismissSecurityAlert}
                aria-label="Đóng cảnh báo"
                className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 text-xs font-semibold shrink-0 cursor-pointer self-end sm:self-center"
              >
                Đóng
              </button>
            </div>
          )}

          {/* CẤP 3: VI PHẠM NGHIÊM TRỌNG (Cố định, bắt buộc bấm Đã hiểu) */}
          {securityAlert && tier === 3 && (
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
                      Vi phạm nghiêm trọng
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
                  <span className="font-bold tabular-nums">{securityAlert.newScore}/100</span>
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

          {/* NHẮC NHỞ TRỰC TIẾP TỪ GIÁM THỊ (Luôn cố định yêu cầu bấm Đã hiểu) */}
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
                <button
                  type="button"
                  onClick={onDismissDirectWarning}
                  aria-label="Đã hiểu nhắc nhở của giám thị"
                  className="min-h-[36px] px-3.5 py-1.5 bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs rounded-xl transition shadow-sm flex items-center space-x-1.5 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Đã hiểu</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
};
