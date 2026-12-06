import React, { useEffect, useId, useState } from 'react';
import { AlertTriangle, Info, ShieldAlert } from 'lucide-react';
import { Modal } from './Modal';

export interface ConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (reason?: string) => void | Promise<void>;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'warning' | 'primary';
  requireReason?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  defaultReason?: string;
  loading?: boolean;
}

export function ConfirmDialog({
  isOpen,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Xác nhận',
  cancelLabel = 'Hủy',
  variant = 'primary',
  requireReason = false,
  reasonLabel = 'Lý do thực hiện',
  reasonPlaceholder = 'Nhập lý do chi tiết...',
  defaultReason = '',
  loading = false,
}: ConfirmDialogProps) {
  const [reason, setReason] = useState(defaultReason);
  const reasonId = useId();

  useEffect(() => {
    if (isOpen) {
      setReason(defaultReason);
    }
  }, [isOpen, defaultReason]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    if (requireReason && !reason.trim()) return;
    await onConfirm(requireReason ? reason.trim() : reason.trim() || undefined);
  };

  const badgeStyle =
    variant === 'danger'
      ? 'bg-rose-500/10 border-rose-500/25 text-rose-600 dark:text-rose-400'
      : variant === 'warning'
      ? 'bg-amber-500/10 border-amber-500/25 text-amber-600 dark:text-amber-400'
      : 'bg-[var(--color-accent)]/10 border-[var(--color-accent)]/25 text-[var(--color-accent)]';

  const confirmBtnStyle =
    variant === 'danger'
      ? 'bg-rose-600 hover:bg-rose-500 text-white'
      : variant === 'warning'
      ? 'bg-amber-600 hover:bg-amber-500 text-white'
      : 'bg-[var(--color-accent)] hover:opacity-90 text-white';

  const Icon = variant === 'danger' ? ShieldAlert : variant === 'warning' ? AlertTriangle : Info;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} maxWidth="max-w-md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-start gap-3">
          <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${badgeStyle}`}>
            <Icon className="w-5 h-5" />
          </div>
          <p className="text-sm text-[var(--color-ink-2)] leading-relaxed pt-0.5">{description}</p>
        </div>

        {requireReason && (
          <div className="space-y-1.5">
            <label htmlFor={reasonId} className="block text-xs font-semibold text-[var(--color-ink)]">
              {reasonLabel} <span className="text-rose-500">*</span>
            </label>
            <textarea
              id={reasonId}
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={reasonPlaceholder}
              required
              className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--color-paper-3)] border border-[var(--color-rule)] text-sm text-[var(--color-ink)] placeholder-[var(--color-muted)] focus:outline-none focus:border-[var(--color-focus)]"
            />
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-3)] text-[var(--color-ink)] text-sm font-semibold hover:opacity-90 transition cursor-pointer disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="submit"
            disabled={loading || (requireReason && !reason.trim())}
            className={`min-h-[40px] px-4 py-2 rounded-xl text-sm font-semibold transition cursor-pointer disabled:opacity-50 ${confirmBtnStyle}`}
          >
            {loading ? 'Đang xử lý...' : confirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
