import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  ShieldCheck,
  ShieldAlert,
  HelpCircle,
  Upload,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  FileSpreadsheet,
  ExternalLink,
  Loader2,
  Lock,
} from 'lucide-react';
import axios from 'axios';

type MatchState = 'UNCHECKED' | 'COMPUTING' | 'MATCH' | 'MISMATCH' | 'UNAVAILABLE';

const CP1252_REVERSE_MAP: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84,
  0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88,
  0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c,
  0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93,
  0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
  0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b,
  0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};

function normalizeCertText(input?: string): string {
  if (!input) return '';
  const bytes: number[] = [];
  let hasHighByte = false;
  for (let i = 0; i < input.length; i++) {
    const cp = input.charCodeAt(i);
    if (cp <= 0xff) {
      if (cp >= 0x80) hasHighByte = true;
      bytes.push(cp);
    } else if (CP1252_REVERSE_MAP[cp] !== undefined) {
      hasHighByte = true;
      bytes.push(CP1252_REVERSE_MAP[cp]);
    } else {
      return input;
    }
  }
  if (!hasHighByte) return input;
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes));
    return decoded && !decoded.includes('\uFFFD') ? decoded : input;
  } catch {
    return input;
  }
}

async function computeFileSha256Hex(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const digest = await window.crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export default function VerifyReportPage() {
  const { qrToken } = useParams();
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<any>(null);

  const [matchState, setMatchState] = useState<MatchState>('UNCHECKED');
  const [selectedFileName, setSelectedFileName] = useState('');
  const [localSha256, setLocalSha256] = useState('');

  useEffect(() => {
    if (!qrToken) {
      setLoading(false);
      setErrorMsg('Thiếu mã tra cứu QR.');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    setMatchState('UNCHECKED');
    setSelectedFileName('');
    setLocalSha256('');

    axios
      .get(`/api/reports/public/verify/${encodeURIComponent(qrToken)}`)
      .then((res) => {
        setReport(res.data?.data || null);
      })
      .catch((err) => {
        setReport(null);
        setErrorMsg(
          err?.response?.data?.message ||
            'Không thể kết nối máy chủ ExamGuard để tra cứu mã QR. Vui lòng kiểm tra mạng và thử lại.'
        );
      })
      .finally(() => setLoading(false));
  }, [qrToken]);

  const [isDragOver, setIsDragOver] = useState(false);

  const processExcelFile = async (file?: File | null) => {
    if (!file) return;
    setSelectedFileName(file.name);

    if (!report?.fileSha256) {
      setMatchState('UNAVAILABLE');
      return;
    }
    if (!window.crypto?.subtle) {
      setMatchState('UNAVAILABLE');
      return;
    }

    setMatchState('COMPUTING');
    try {
      const hex = await computeFileSha256Hex(file);
      setLocalSha256(hex);
      if (hex.toLowerCase() === String(report.fileSha256).toLowerCase()) {
        setMatchState('MATCH');
      } else {
        setMatchState('MISMATCH');
      }
    } catch {
      setMatchState('UNAVAILABLE');
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    await processExcelFile(e.target.files?.[0]);
  };

  return (
    <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] py-8 px-4">
      <div className="max-w-3xl mx-auto space-y-5">
        {/* Top brand bar */}
        <header className="flex items-center justify-between border-b border-[var(--color-rule)] pb-4">
          <div className="flex items-center gap-3">
            <img src="/logo.png" alt="ExamGuard AI" className="w-10 h-10 object-contain" />
            <div>
              <h1 className="text-lg font-bold">Xác minh Biên bản & Báo cáo ExamGuard</h1>
              <p className="text-xs text-[var(--color-muted)]">
                Tra cứu bản đã phát hành và đối chiếu tệp Excel ngay trên trình duyệt (không tải dữ liệu thí sinh lên máy chủ)
              </p>
            </div>
          </div>
          <Link
            to="/login"
            className="text-xs font-semibold text-[var(--color-accent)] hover:underline whitespace-nowrap shrink-0"
          >
            Đăng nhập hệ thống
          </Link>
        </header>

        <main className="space-y-5">

        {loading ? (
          <div className="p-10 rounded-2xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] flex flex-col items-center gap-2 text-xs text-[var(--color-muted)]">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--color-accent)]" />
            <span>Đang tra cứu thông tin bản phát hành từ ExamGuard...</span>
          </div>
        ) : errorMsg || !report ? (
          <div className="p-6 rounded-2xl border border-rose-500/30 bg-rose-500/10 space-y-2">
            <div className="flex items-center gap-2 text-rose-700 dark:text-rose-300 font-bold text-sm">
              <ShieldAlert className="w-5 h-5" />
              <span>Chưa thể kiểm tra</span>
            </div>
            <p className="text-xs text-rose-700 dark:text-rose-300">{errorMsg}</p>
          </div>
        ) : (
          <>
            {/* Amendment alert if this original report has published amendments */}
            {Array.isArray(report.amendments) && report.amendments.length > 0 && (
              <div className="p-4 rounded-xl border border-orange-500/40 bg-orange-500/10 space-y-2">
                <div className="flex items-center gap-2 text-orange-800 dark:text-orange-300 font-bold text-xs">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Lưu ý: Bản gốc này vẫn giữ nguyên giá trị đối chiếu, nhưng đã có {report.amendments.length} Biên bản đính chính được phát hành sau đó:
                  </span>
                </div>
                <div className="space-y-1.5">
                  {report.amendments.map((am: any) => (
                    <div
                      key={am.qrToken}
                      className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-[var(--color-paper)] border border-orange-500/30 text-xs"
                    >
                      <div>
                        <span className="font-mono font-bold">{am.reportCode}</span> · {am.amendmentNote}{' '}
                        <span className="text-[var(--color-muted)]">({am.publishedAtVn})</span>
                      </div>
                      <Link
                        to={`/verify-report/${am.qrToken}`}
                        className="text-orange-700 dark:text-orange-300 font-semibold flex items-center gap-1 hover:underline"
                      >
                        Xem bản đính chính <ExternalLink className="w-3 h-3" />
                      </Link>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Published metadata card */}
            <div className="p-5 rounded-2xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-emerald-600" />
                  <span className="font-mono font-bold text-base">{report.reportCode}</span>
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-semibold">
                    Đã phát hành chính thức
                  </span>
                </div>
                <span className="text-xs text-[var(--color-muted)]">
                  Phát hành (VN): <strong>{report.publishedAtVn}</strong>
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)]">
                  <div className="text-[var(--color-muted)]">Loại tài liệu</div>
                  <div className="font-semibold mt-0.5">
                    {report.documentCategory === 'CONSOLIDATED'
                      ? 'Báo cáo tổng hợp nhiều ca'
                      : report.documentCategory === 'AMENDMENT'
                      ? `Biên bản đính chính #${report.versionNumber}`
                      : `Biên bản từng ca · Phiên bản v${report.versionNumber}`}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)]">
                  <div className="text-[var(--color-muted)]">Mã ca thi liên kết</div>
                  <div className="font-mono font-semibold mt-0.5">
                    {(report.sessionCodes || []).join(', ') || '—'}
                  </div>
                </div>
              </div>

              {report.parentReport && (
                <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-xs flex items-center justify-between">
                  <span>
                    Liên kết với biên bản gốc: <strong className="font-mono">{report.parentReport.reportCode}</strong> ({report.parentReport.publishedAtVn})
                  </span>
                  <Link
                    to={`/verify-report/${report.parentReport.qrToken}`}
                    className="text-sky-700 dark:text-sky-300 font-semibold hover:underline"
                  >
                    Xem bản gốc
                  </Link>
                </div>
              )}

              {/* Signers list */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-[var(--color-ink)]">
                  Danh sách chữ ký số đã xác nhận ({(report.signatures || []).length})
                </div>
                <div className="space-y-2">
                  {(report.signatures || []).map((s: any, idx: number) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-[var(--color-ink)]">
                          {s.roleLabel}: {s.signerName}
                        </div>
                        <div className="text-[11px] text-[var(--color-muted)] font-mono">
                          {normalizeCertText(s.certSubject)} · {s.providerType}
                        </div>
                      </div>
                      <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                        {s.signedAtVn}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Client-side Excel File Matching Card */}
            <div className="p-5 rounded-2xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-[var(--color-accent)]" />
                    Đối chiếu tệp Excel (.xlsx) trên thiết bị của bạn
                  </h2>
                  <p className="text-xs text-[var(--color-muted)] mt-0.5 flex items-center gap-1">
                    <Lock className="w-3 h-3" />
                    Mã băm SHA-256 được tính trực tiếp trên trình duyệt — tệp và dữ liệu thí sinh KHÔNG được gửi lên máy chủ.
                  </p>
                </div>

                {/* Status pill */}
                {matchState === 'UNCHECKED' && (
                  <span className="px-3 py-1 rounded-full text-xs font-semibold bg-slate-500/15 text-slate-700 dark:text-slate-300 border border-slate-500/30 flex items-center gap-1.5 whitespace-nowrap shrink-0">
                    <HelpCircle className="w-3.5 h-3.5" />
                    Chưa đối chiếu tệp
                  </span>
                )}
                {matchState === 'MATCH' && (
                  <span className="px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 flex items-center gap-1.5 whitespace-nowrap shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Tệp khớp
                  </span>
                )}
                {matchState === 'MISMATCH' && (
                  <span className="px-3 py-1 rounded-full text-xs font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 flex items-center gap-1.5 whitespace-nowrap shrink-0">
                    <XCircle className="w-3.5 h-3.5" />
                    Tệp không khớp
                  </span>
                )}
                {matchState === 'UNAVAILABLE' && (
                  <span className="px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 flex items-center gap-1.5 whitespace-nowrap shrink-0">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Chưa thể kiểm tra
                  </span>
                )}
              </div>

              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDragOver(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDragOver(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDragOver(false);
                  const dropped = e.dataTransfer?.files?.[0];
                  if (dropped) void processExcelFile(dropped);
                }}
                className={`block p-5 rounded-xl border-2 border-dashed text-center cursor-pointer transition-colors ${
                  isDragOver
                    ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/10'
                    : 'border-[var(--color-rule)] hover:border-[var(--color-accent)] bg-[var(--color-paper)]'
                }`}
              >
                <input
                  type="file"
                  accept=".xlsx"
                  onChange={handleFileSelected}
                  className="hidden"
                />
                <Upload className="w-6 h-6 mx-auto text-[var(--color-accent)] mb-1.5" />
                <div className="text-xs font-semibold">
                  {selectedFileName
                    ? `Đã chọn: ${selectedFileName} (bấm hoặc kéo thả tệp khác)`
                    : 'Kéo thả hoặc bấm để chọn tệp .xlsx đối chiếu với bản đã phát hành'}
                </div>
              </label>

              {matchState === 'MATCH' && (
                <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-800 dark:text-emerald-300">
                  <strong>Khớp hoàn toàn 100%:</strong> Tệp Excel trên thiết bị trùng khớp từng byte với bản đã ký duyệt phát hành <code>{report.reportCode}</code>.
                </div>
              )}

              {matchState === 'MISMATCH' && (
                <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-800 dark:text-rose-300">
                  <strong>Không khớp:</strong> Tệp bạn chọn đã bị chỉnh sửa nội dung sau khi ký hoặc là tệp của ca thi / phiên bản khác!
                </div>
              )}

              <div className="text-[11px] font-mono text-[var(--color-muted)] space-y-1 break-all">
                <div>SHA-256 bản phát hành: {report.fileSha256}</div>
                {localSha256 && <div>SHA-256 tệp bạn chọn : {localSha256}</div>}
              </div>
            </div>
          </>
        )}
        </main>
      </div>
    </div>
  );
}
