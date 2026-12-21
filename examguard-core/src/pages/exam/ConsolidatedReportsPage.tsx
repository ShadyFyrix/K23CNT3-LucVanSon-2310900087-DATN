import React, { useEffect, useState, useCallback } from 'react';
import {
  Layers,
  FileSpreadsheet,
  PenTool,
  Download,
  QrCode,
  ExternalLink,
  CheckCircle2,
  ShieldCheck,
  Plus,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { apiClient } from '../../api/apiClient';

export default function ConsolidatedReportsPage() {
  const [loading, setLoading] = useState(false);
  const [reports, setReports] = useState<any[]>([]);
  const [eligible, setEligible] = useState<any[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [periodType, setPeriodType] = useState<'DAILY' | 'EXAM_WAVE'>('DAILY');
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.get('/reports/consolidated');
      setReports(res.data?.data?.reports || []);
      setEligible(res.data?.data?.eligibleSessionReports || []);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Chỉ Phòng khảo thí mới truy cập được trang Báo cáo tổng hợp');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleCreate = async () => {
    if (selectedIds.length === 0) {
      toast.error('Vui lòng chọn ít nhất 1 ca thi đã ký đủ 3 cấp (PUBLISHED)');
      return;
    }
    setBusy(true);
    try {
      const res = await apiClient.post('/reports/consolidated', {
        title: title.trim() || `Báo cáo tổng hợp (${selectedIds.length} ca thi)`,
        periodType,
        reportVersionIds: selectedIds,
      });
      toast.success(res.data?.message || 'Đã tạo báo cáo tổng hợp');
      setTitle('');
      setSelectedIds([]);
      await loadAll();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Không thể tạo báo cáo tổng hợp');
    } finally {
      setBusy(false);
    }
  };

  const handleSign = async (id: string) => {
    setBusy(true);
    try {
      const res = await apiClient.post(`/reports/consolidated/${id}/sign`, {
        providerType: 'TEST_CERT',
      });
      toast.success(res.data?.message || 'Đã ký phát hành báo cáo tổng hợp');
      await loadAll();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Ký số thất bại');
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = async (r: any) => {
    try {
      const res = await apiClient.get(`/reports/consolidated/${r._id}/download`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = r.fileName || `${r.reportCode}.xlsx`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch {
      toast.error('Không tải được tệp Excel');
    }
  };

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto space-y-5">
      <div>
        <h1 className="text-xl font-bold text-[var(--color-ink)] flex items-center gap-2">
          <Layers className="w-5 h-5 text-[var(--color-accent)]" />
          Báo cáo Tổng hợp Nhiều ca (Phòng khảo thí)
        </h1>
        <p className="text-xs text-[var(--color-muted)] mt-1">
          Chỉ cho phép tổng hợp các ca thi đã ký đủ 3 cấp (Giám thị 1 → Giám thị 2 → Phòng khảo thí). Xuất tệp Excel 3 trang tính và ký số riêng của Phòng khảo thí.
        </p>
      </div>

      {/* Create consolidated report */}
      <div className="p-4 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] space-y-3">
        <div className="font-semibold text-sm text-[var(--color-ink)]">
          1. Chọn các ca thi đủ điều kiện (đã ký đủ 3 cấp · {eligible.length} ca)
        </div>

        {eligible.length === 0 ? (
          <div className="text-xs text-[var(--color-muted)] py-4 text-center border border-dashed border-[var(--color-rule)] rounded-lg">
            Chưa có ca thi nào hoàn tất ký đủ 3 cấp (PUBLISHED).
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-56 overflow-y-auto">
            {eligible.map((item) => {
              const checked = selectedIds.includes(item._id);
              return (
                <label
                  key={item._id}
                  className={`p-2.5 rounded-lg border text-xs flex items-start gap-2.5 cursor-pointer ${
                    checked
                      ? 'bg-emerald-500/10 border-emerald-500/40'
                      : 'bg-[var(--color-paper)] border-[var(--color-rule)]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleSelect(item._id)}
                    className="mt-0.5"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="font-mono font-bold text-[var(--color-ink)]">
                      {item.sessionCode} · {item.reportCode}
                    </div>
                    <div className="text-[11px] text-[var(--color-muted)] truncate">
                      {item.session?.title || 'Ca thi'} · Phát hành:{' '}
                      {item.publishedAt ? new Date(item.publishedAt).toLocaleString('vi-VN') : '—'}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-2">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Tiêu đề báo cáo tổng hợp (VD: Báo cáo tổng hợp ngày 21/12/2026)..."
            className="flex-1 min-w-[240px] px-3 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-xs"
          />
          <select
            value={periodType}
            onChange={(e) => setPeriodType(e.target.value as any)}
            className="px-3 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-xs"
          >
            <option value="DAILY">Theo ngày thi</option>
            <option value="EXAM_WAVE">Theo đợt thi</option>
          </select>
          <button
            disabled={busy || selectedIds.length === 0}
            onClick={handleCreate}
            className="px-3.5 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            Tạo báo cáo tổng hợp ({selectedIds.length} ca)
          </button>
        </div>
      </div>

      {/* Existing consolidated reports */}
      <div className="space-y-3">
        <div className="font-semibold text-sm text-[var(--color-ink)]">
          2. Danh sách Báo cáo tổng hợp ({reports.length})
        </div>
        {loading ? (
          <div className="text-xs text-[var(--color-muted)]">Đang tải...</div>
        ) : (
          reports.map((r) => (
            <div
              key={r._id}
              className="p-4 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] flex flex-wrap items-center justify-between gap-3"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                  <span className="font-mono font-bold text-sm">{r.reportCode}</span>
                  <span className="text-xs font-medium text-[var(--color-ink)]">{r.title}</span>
                  {r.status === 'PUBLISHED' ? (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Đã ký phát hành
                    </span>
                  ) : (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                      Chờ Phòng khảo thí ký
                    </span>
                  )}
                </div>
                <div className="text-xs text-[var(--color-muted)]">
                  Gồm {r.includedSessionCodes?.length || 0} ca: {(r.includedSessionCodes || []).join(', ')}
                </div>
                {r.signature?.signerName && (
                  <div className="text-[11px] text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Đã ký bởi {r.signature.signerName} lúc {new Date(r.signature.signedAt).toLocaleString('vi-VN')}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2">
                {r.status !== 'PUBLISHED' && (
                  <button
                    disabled={busy}
                    onClick={() => handleSign(r._id)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <PenTool className="w-3.5 h-3.5" />
                    Phòng khảo thí ký số
                  </button>
                )}
                <button
                  onClick={() => handleDownload(r)}
                  className="px-2.5 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-xs font-medium flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  Tải .xlsx
                </button>
                {r.qrActive && r.status === 'PUBLISHED' && (
                  <a
                    href={`/verify-report/${r.qrToken}`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2.5 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-semibold flex items-center gap-1"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    Trang QR
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
