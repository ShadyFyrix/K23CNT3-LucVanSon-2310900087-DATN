import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, ShieldAlert, FileWarning } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { apiClient } from '../../../api/apiClient';
import { Modal } from '../../../components/Modal';

interface PairSide {
  examStudentId: string;
  blindCode: string;
  candidateCode: string | null;
  studentCode: string | null;
  studentName: string | null;
  kind: 'FILE' | 'TEXT';
  fileName: string | null;
}

interface SimilarityPair {
  questionStt: number;
  similarity: number;
  structural: number;
  raw: number;
  identicalFile: boolean;
  sharedFingerprints: number;
  a: PairSide;
  b: PairSide;
}

interface SimilarityReport {
  sessionCode: string;
  gradingStatus: string;
  identityRevealed: boolean;
  threshold: number;
  stats: {
    questionsAnalyzed: number;
    documents: number;
    pairsCompared: number;
    skipped: Record<string, number>;
    truncated: boolean;
  };
  pairs: SimilarityPair[];
  totalPairsAboveThreshold: number;
  identicalGroups: Array<{ questionStt: number; sha256: string; members: PairSide[] }>;
}

const SKIP_LABEL: Record<string, string> = {
  TOO_SHORT: 'quá ngắn để so sánh',
  UNSUPPORTED_TYPE: 'định dạng không đọc được (.pdf/.rar/.7z/ảnh)',
  FILE_MISSING: 'không còn tệp trên máy chủ',
  ZIP_UNREADABLE: '.zip không đọc được',
  OFFICE_UNREADABLE: 'tệp Office không đọc được',
};

function sideLabel(s: PairSide, revealed: boolean) {
  if (revealed) return `${s.studentName || 'Thí sinh'} (${s.studentCode || s.candidateCode || s.blindCode})`;
  return s.blindCode;
}

export function SimilarityReportModal({
  isOpen,
  onClose,
  sessionId,
}: {
  isOpen: boolean;
  onClose: () => void;
  sessionId: string;
}) {
  const [threshold, setThreshold] = useState(0.6);
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<SimilarityReport | null>(null);

  const run = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.get(`/api/grading/similarity/${sessionId}`, { params: { threshold } });
      setReport(res.data?.data || null);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Không phân tích được độ giống bài nộp');
    } finally {
      setLoading(false);
    }
  }, [sessionId, threshold]);

  useEffect(() => {
    if (isOpen) run();
  }, [isOpen, run]);

  const revealed = Boolean(report?.identityRevealed);
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  const color = (n: number) =>
    n >= 0.9
      ? 'bg-rose-600 text-white'
      : n >= 0.75
      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/40'
      : 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/40';

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Rà soát độ giống bài nộp" maxWidth="max-w-4xl">
      <div className="space-y-4 text-xs">
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 flex gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Công cụ <b>hỗ trợ</b> rà soát (thuật toán Winnowing kiểu MOSS), không thay thế kết luận của Giảng viên/Hội
            đồng. Trước khi công bố điểm, hệ thống chỉ hiển thị <b>Mã phách</b>.
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="sim-threshold" className="font-semibold">
            Ngưỡng báo: <b className="font-mono">{pct(threshold)}</b>
          </label>
          <input
            id="sim-threshold"
            type="range"
            min={0.4}
            max={0.95}
            step={0.05}
            value={threshold}
            onChange={(e) => setThreshold(Number(e.target.value))}
            className="w-48"
          />
          <button
            type="button"
            onClick={run}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg bg-[var(--color-accent)] text-white font-semibold flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
          >
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>Phân tích lại</span>
          </button>
        </div>

        {loading && !report && (
          <div className="py-10 text-center text-[var(--color-muted)]">Đang trích văn bản và so sánh các bài…</div>
        )}

        {report && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                ['Câu được so', report.stats.questionsAnalyzed],
                ['Bài đã đọc', report.stats.documents],
                ['Cặp đã so', report.stats.pairsCompared],
                ['Cặp ≥ ngưỡng', report.totalPairsAboveThreshold],
              ].map(([label, val]) => (
                <div key={String(label)} className="p-2.5 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)]">
                  <div className="text-[11px] text-[var(--color-muted)]">{label}</div>
                  <div className="text-lg font-bold font-mono tabular-nums">{val}</div>
                </div>
              ))}
            </div>

            {Object.keys(report.stats.skipped).length > 0 && (
              <div className="text-[11px] text-[var(--color-muted)]">
                Bỏ qua:{' '}
                {Object.entries(report.stats.skipped)
                  .map(([k, v]) => `${v} bài ${SKIP_LABEL[k] || k}`)
                  .join(' · ')}
                {report.stats.truncated && ' · (đã giới hạn 400 bài/câu)'}
              </div>
            )}

            {report.identicalGroups.length > 0 && (
              <div className="p-3 rounded-xl bg-rose-600/10 border border-rose-600/40 space-y-1.5">
                <div className="font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                  <FileWarning className="w-4 h-4" /> Tệp trùng 100% (cùng SHA-256)
                </div>
                {report.identicalGroups.map((g) => (
                  <div key={`${g.questionStt}-${g.sha256}`} className="font-mono text-[11px]">
                    {g.questionStt === 0 ? 'Cả bài' : `Câu ${g.questionStt}`}: {g.members.map((m) => sideLabel(m, revealed)).join(' = ')}
                  </div>
                ))}
              </div>
            )}

            {report.pairs.length === 0 ? (
              <div className="py-8 text-center text-[var(--color-muted)] border border-dashed border-[var(--color-rule)] rounded-xl">
                Không có cặp bài nào vượt ngưỡng {pct(report.threshold)}.
              </div>
            ) : (
              <div className="overflow-x-auto border border-[var(--color-rule)] rounded-xl">
                <table className="w-full text-left">
                  <thead className="bg-[var(--color-paper-2)] text-[11px] uppercase text-[var(--color-muted)]">
                    <tr>
                      <th className="px-3 py-2">Câu</th>
                      <th className="px-3 py-2">Bài A</th>
                      <th className="px-3 py-2">Bài B</th>
                      <th className="px-3 py-2 text-right">Độ giống</th>
                      <th className="px-3 py-2 text-right">Cấu trúc / Nguyên văn</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.pairs.map((p, i) => (
                      <tr key={`${p.a.examStudentId}-${p.b.examStudentId}-${p.questionStt}-${i}`} className="border-t border-[var(--color-rule)]">
                        <td className="px-3 py-2 font-mono">{p.questionStt === 0 ? 'Cả bài' : p.questionStt}</td>
                        <td className="px-3 py-2 font-mono">
                          {sideLabel(p.a, revealed)}
                          {p.a.fileName && <div className="text-[10px] text-[var(--color-muted)]">{p.a.fileName}</div>}
                        </td>
                        <td className="px-3 py-2 font-mono">
                          {sideLabel(p.b, revealed)}
                          {p.b.fileName && <div className="text-[10px] text-[var(--color-muted)]">{p.b.fileName}</div>}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <span className={`px-2 py-0.5 rounded-full font-bold font-mono ${color(p.similarity)}`}>
                            {pct(p.similarity)}
                          </span>
                          {p.identicalFile && <div className="text-[10px] text-rose-600 font-bold mt-0.5">tệp trùng hoàn toàn</div>}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-[11px]">
                          {pct(p.structural)} / {pct(p.raw)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
