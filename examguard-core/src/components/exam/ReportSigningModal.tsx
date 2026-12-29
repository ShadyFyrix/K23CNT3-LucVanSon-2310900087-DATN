import React, { useEffect, useState, useCallback } from 'react';
import {
  FileSpreadsheet,
  ShieldCheck,
  PenTool,
  Download,
  QrCode,
  AlertTriangle,
  RefreshCw,
  CheckCircle2,
  Clock,
  FilePlus2,
  ExternalLink,
  X,
  Lock,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { apiClient } from '../../api/apiClient';
import { useAuth } from '../../context/AuthContext';
import { Modal } from '../Modal';

interface ReportSignature {
  level: number;
  roleCode: 'PROCTOR_1' | 'PROCTOR_2' | 'EXAM_OFFICE';
  roleLabel: string;
  signerName: string;
  signerEmail?: string;
  signedAt: string;
  providerType: string;
  certSubject?: string;
  certSerial?: string;
  signaturePartPath?: string;
}

interface ReportVersion {
  _id: string;
  reportCode: string;
  reportKind: 'SESSION_MINUTES' | 'AMENDMENT';
  versionNumber: number;
  status: 'LOCKED_FOR_SIGNING' | 'SIGNED_P1' | 'SIGNED_P2' | 'PUBLISHED' | 'SUPERSEDED';
  revisionReason?: string;
  amendmentNote?: string;
  fileName?: string;
  fileSha256?: string;
  qrToken: string;
  qrActive: boolean;
  publishedAt?: string;
  createdAt: string;
  signatures: ReportSignature[];
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  sessionId: string;
  sessionCode: string;
  onUpdated?: () => void;
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  LOCKED_FOR_SIGNING: { label: 'Chờ Giám thị 1 ký (0/3)', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30' },
  SIGNED_P1: { label: 'Chờ Giám thị 2 ký (1/3)', cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30' },
  SIGNED_P2: { label: 'Chờ Phòng khảo thí duyệt (2/3)', cls: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30' },
  PUBLISHED: { label: 'Đã phát hành (3/3 · QR kích hoạt)', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30' },
  SUPERSEDED: { label: 'Đã hủy hiệu lực (có bản mới)', cls: 'bg-slate-500/15 text-slate-600 dark:text-slate-400 border-slate-500/30' },
};

export const ReportSigningModal: React.FC<Props> = ({
  isOpen,
  onClose,
  sessionId,
  sessionCode,
  onUpdated,
}) => {
  const { user, hasRole } = useAuth();
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [versions, setVersions] = useState<ReportVersion[]>([]);
  const [sessionInfo, setSessionInfo] = useState<any>(null);
  const [readiness, setReadiness] = useState<any>(null);
  const [providerType, setProviderType] = useState<'TEST_CERT' | 'REMOTE_SIGNING' | 'USB_TOKEN'>('TEST_CERT');
  const [signComment, setSignComment] = useState('');
  const [revisionReason, setRevisionReason] = useState('');
  const [showRevisionForm, setShowRevisionForm] = useState(false);
  const [amendmentNote, setAmendmentNote] = useState('');
  const [amendmentTargetId, setAmendmentTargetId] = useState<string | null>(null);
  const busyActionRef = React.useRef(false);

  const loadVersions = useCallback(async () => {
    if (!sessionId) return;
    setLoading(true);
    try {
      const res = await apiClient.get(`/reports/sessions/${sessionId}/versions`);
      setVersions(res.data?.data?.versions || []);
      setSessionInfo(res.data?.data?.session || null);
      setReadiness(res.data?.data?.readiness || null);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Không tải được danh sách phiên bản biên bản');
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    if (isOpen) {
      loadVersions();
    }
  }, [isOpen, loadVersions]);

  if (!isOpen) return null;

  const activeDraft = versions.find(
    (v) => v.reportKind === 'SESSION_MINUTES' && ['LOCKED_FOR_SIGNING', 'SIGNED_P1', 'SIGNED_P2'].includes(v.status)
  );
  const publishedMain = versions.find(
    (v) => v.reportKind === 'SESSION_MINUTES' && v.status === 'PUBLISHED'
  );

  const handleCreateVersion = async () => {
    if (activeDraft && !revisionReason.trim()) {
      toast.error('Vui lòng nhập lý do tạo phiên bản mới trước phát hành');
      return;
    }
    setBusyAction('create');
    try {
      const res = await apiClient.post(`/reports/sessions/${sessionId}/versions`, {
        revisionReason: revisionReason.trim(),
      });
      toast.success(res.data?.message || 'Đã chốt biên bản mới');
      setRevisionReason('');
      setShowRevisionForm(false);
      await loadVersions();
      onUpdated?.();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Không thể chốt biên bản');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSign = async (versionId: string) => {
    if (busyActionRef.current) return;
    busyActionRef.current = true;
    setBusyAction(`sign:${versionId}`);
    try {
      const res = await apiClient.post(`/reports/versions/${versionId}/sign`, {
        providerType,
        comment: signComment.trim(),
      });
      toast.success(res.data?.message || 'Ký số thành công');
      setSignComment('');
      await loadVersions();
      onUpdated?.();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Ký số thất bại');
    } finally {
      busyActionRef.current = false;
      setBusyAction(null);
    }
  };

  const handleCreateAmendment = async (parentId: string) => {
    if (!amendmentNote.trim()) {
      toast.error('Vui lòng nhập nội dung biên bản đính chính');
      return;
    }
    setBusyAction(`amend:${parentId}`);
    try {
      const res = await apiClient.post(`/reports/versions/${parentId}/amendments`, {
        amendmentNote: amendmentNote.trim(),
      });
      toast.success(res.data?.message || 'Đã lập biên bản đính chính');
      setAmendmentNote('');
      setAmendmentTargetId(null);
      await loadVersions();
      onUpdated?.();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Không thể lập biên bản đính chính');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownload = async (v: ReportVersion) => {
    try {
      const res = await apiClient.get(`/reports/versions/${v._id}/download`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = v.fileName || `${v.reportCode}.xlsx`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (err: any) {
      toast.error('Không tải được tệp Excel');
    }
  };

  const handleInspectSignatures = async (v: ReportVersion) => {
    try {
      const res = await apiClient.get(`/reports/versions/${v._id}/inspect-signatures`);
      const info = res.data?.data;
      if (info?.allValid) {
        toast.success(`Tệp toàn vẹn: ${info.signatureCount} chữ ký OOXML hợp lệ`);
      } else {
        toast.error(`Cảnh báo: phát hiện ${info?.signatureCount || 0} chữ ký, toàn vẹn = ${String(info?.allValid)}`);
      }
    } catch {
      toast.error('Không kiểm tra được chữ ký nhúng');
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="max-w-4xl"
      title={
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-base font-bold text-[var(--color-ink)]">
              Biên bản Ca thi & Ký số 3 cấp · {sessionCode}
            </div>
            <p className="text-xs font-normal text-[var(--color-muted)] mt-0.5">
              Thứ tự bắt buộc: Giám thị 1 → Giám thị 2 → Phòng khảo thí · Khung chữ ký hiển thị ở cuối Sheet 1 & chữ ký số X.509 nhúng trực tiếp trong tệp .xlsx
            </p>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
          {sessionInfo && sessionInfo.status !== 'COMPLETED' && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                Ca thi đang ở trạng thái <strong>{sessionInfo.status}</strong>. Quy trình chốt biên bản và ký số 3 cấp chỉ bắt đầu sau khi ca thi đã <strong>KẾT THÚC (COMPLETED)</strong>.
              </span>
            </div>
          )}

          {readiness && !readiness.isReady && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{readiness.message}</span>
            </div>
          )}

          {/* Signing Provider & Action bar */}
          <div className="p-3.5 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-[var(--color-ink)]">Phương thức ký:</span>
              <select
                value={providerType}
                onChange={(e) => setProviderType(e.target.value as any)}
                className="px-2.5 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-[var(--color-ink)] text-xs"
              >
                <option value="TEST_CERT">Giai đoạn 1 · Chứng thư thử nghiệm (Demo)</option>
                <option value="REMOTE_SIGNING">Giai đoạn 2 · Ký số từ xa (Remote Signing)</option>
                <option value="USB_TOKEN">Giai đoạn 2 · USB Token (PKCS#11)</option>
              </select>
              <input
                type="text"
                value={signComment}
                onChange={(e) => setSignComment(e.target.value)}
                placeholder="Ghi chú chữ ký (tùy chọn)..."
                className="px-2.5 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-[var(--color-ink)] text-xs w-52"
              />
            </div>

            <div className="flex items-center gap-2">
              {!publishedMain && !activeDraft && (
                <button
                  disabled={busyAction !== null || sessionInfo?.status !== 'COMPLETED'}
                  onClick={handleCreateVersion}
                  className="px-3 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  Chốt biên bản v1
                </button>
              )}
              {!publishedMain && activeDraft && (
                <button
                  onClick={() => setShowRevisionForm((s) => !s)}
                  className="px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-semibold flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Tạo phiên bản mới (ký lại từ đầu)
                </button>
              )}
            </div>
          </div>

          {/* Revision reason form (pre-publish) */}
          {showRevisionForm && activeDraft && (
            <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2">
              <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                Tạo phiên bản mới trước phát hành (khóa bản {activeDraft.reportCode} cũ, bản mới bắt đầu với 0 chữ ký):
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={revisionReason}
                  onChange={(e) => setRevisionReason(e.target.value)}
                  placeholder="Nhập lý do phát hiện sai sót cần chốt lại..."
                  className="flex-1 px-3 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-xs"
                />
                <button
                  disabled={busyAction !== null}
                  onClick={handleCreateVersion}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold"
                >
                  Xác nhận tạo bản mới
                </button>
              </div>
            </div>
          )}

          {/* Versions list */}
          {loading ? (
            <div className="py-10 text-center text-xs text-[var(--color-muted)]">Đang tải phiên bản biên bản...</div>
          ) : versions.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--color-muted)] border border-dashed border-[var(--color-rule)] rounded-xl">
              Chưa có phiên bản biên bản nào cho ca thi này. Sau khi ca thi kết thúc, bấm <strong>Chốt biên bản v1</strong> để bắt đầu ký 3 cấp.
            </div>
          ) : (
            <div className="space-y-3">
              {versions.map((v) => {
                const badge = STATUS_BADGE[v.status] || { label: v.status, cls: '' };
                const canSign = ['LOCKED_FOR_SIGNING', 'SIGNED_P1', 'SIGNED_P2'].includes(v.status);
                const nextLevelLabel =
                  v.status === 'LOCKED_FOR_SIGNING'
                    ? 'Ký cấp 1 (Giám thị 1)'
                    : v.status === 'SIGNED_P1'
                    ? 'Ký cấp 2 (Giám thị 2)'
                    : 'Ký duyệt cấp 3 (Phòng khảo thí)';

                const isExamOffice =
                  hasRole('admin') || hasRole('superadmin') || hasRole('academic') || hasRole('giao_vu') || hasRole('academic_staff');
                const myEmail = String(user?.email || '').trim().toLowerCase();
                const myId = String(user?._id || '');
                const matchesProctor = (p: any) => {
                  if (!p) return false;
                  const pId = String(p._id || p.id || p || '');
                  const pEmail = String(p.email || '').trim().toLowerCase();
                  return (myId && pId === myId) || (myEmail && pEmail && pEmail === myEmail);
                };
                const canCurrentUserSignNext =
                  v.status === 'LOCKED_FOR_SIGNING'
                    ? matchesProctor(sessionInfo?.proctor1)
                    : v.status === 'SIGNED_P1'
                    ? matchesProctor(sessionInfo?.proctor2)
                    : v.status === 'SIGNED_P2'
                    ? isExamOffice
                    : false;
                const nextSignerHint =
                  v.status === 'LOCKED_FOR_SIGNING'
                    ? `Đang chờ Giám thị 1 (${sessionInfo?.proctor1?.fullName || 'chưa phân công'}) ký cấp 1`
                    : v.status === 'SIGNED_P1'
                    ? `Đang chờ Giám thị 2 (${sessionInfo?.proctor2?.fullName || 'chưa phân công'}) ký cấp 2`
                    : 'Đang chờ Phòng khảo thí / Admin ký duyệt cấp 3';

                return (
                  <div
                    key={v._id}
                    className="p-4 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                        <span className="font-mono font-bold text-sm text-[var(--color-ink)]">
                          {v.reportCode}
                        </span>
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-muted)]">
                          {v.reportKind === 'AMENDMENT' ? `Đính chính #${v.versionNumber}` : `Phiên bản v${v.versionNumber}`}
                        </span>
                        <span className={`text-[11px] px-2 py-0.5 rounded-full border font-medium ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {canSign && (
                          <button
                            disabled={busyAction !== null || !canCurrentUserSignNext}
                            title={!canCurrentUserSignNext ? nextSignerHint : nextLevelLabel}
                            onClick={() => handleSign(v._id)}
                            className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                          >
                            <PenTool className="w-3.5 h-3.5" />
                            {canCurrentUserSignNext ? nextLevelLabel : `Chờ ${v.status === 'SIGNED_P1' ? 'Giám thị 2' : v.status === 'SIGNED_P2' ? 'Phòng khảo thí' : 'Giám thị 1'} ký`}
                          </button>
                        )}
                        <button
                          onClick={() => handleDownload(v)}
                          className="px-2.5 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-xs font-medium flex items-center gap-1"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Tải .xlsx
                        </button>
                        {v.signatures.length > 0 && (
                          <button
                            onClick={() => handleInspectSignatures(v)}
                            className="px-2.5 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-xs font-medium flex items-center gap-1"
                          >
                            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                            Kiểm tra XMLDSig
                          </button>
                        )}
                        {v.qrActive && v.status === 'PUBLISHED' && (
                          <a
                            href={`/verify-report/${v.qrToken}`}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-semibold flex items-center gap-1"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            Trang QR
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        {v.status === 'PUBLISHED' && v.reportKind === 'SESSION_MINUTES' && (
                          <button
                            onClick={() => setAmendmentTargetId(amendmentTargetId === v._id ? null : v._id)}
                            className="px-2.5 py-1.5 rounded-lg border border-orange-500/40 bg-orange-500/10 text-orange-700 dark:text-orange-300 text-xs font-semibold"
                          >
                            Lập đính chính
                          </button>
                        )}
                      </div>
                    </div>

                    {v.revisionReason && (
                      <p className="text-xs text-amber-700 dark:text-amber-300">
                        Lý do lập phiên bản mới: {v.revisionReason}
                      </p>
                    )}
                    {v.amendmentNote && (
                      <p className="text-xs text-orange-700 dark:text-orange-300">
                        Nội dung đính chính: {v.amendmentNote}
                      </p>
                    )}

                    {/* 3-level signature stepper */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                      {[1, 2, 3].map((lvl) => {
                        const sig = v.signatures.find((s) => s.level === lvl);
                        const defaultRole = lvl === 1 ? 'Giám thị 1' : lvl === 2 ? 'Giám thị 2' : 'Phòng khảo thí';
                        return (
                          <div
                            key={lvl}
                            className={`p-2.5 rounded-lg border text-xs ${
                              sig
                                ? 'bg-emerald-500/10 border-emerald-500/30'
                                : 'bg-[var(--color-paper)] border-[var(--color-rule)]'
                            }`}
                          >
                            <div className="flex items-center justify-between font-semibold">
                              <span>
                                Cấp {lvl}: {defaultRole}
                              </span>
                              {sig ? (
                                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                              ) : v.status === 'SUPERSEDED' ? (
                                <Lock className="w-3.5 h-3.5 text-slate-400" />
                              ) : (
                                <Clock className="w-3.5 h-3.5 text-[var(--color-muted)]" />
                              )}
                            </div>
                            {sig ? (
                              <div className="mt-2 rounded-lg border-2 border-dashed border-emerald-600/50 bg-emerald-50/70 dark:bg-emerald-950/35 px-2.5 py-2 space-y-1 text-[11px]">
                                <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                                  <span>Đã ký số điện tử · Hợp lệ</span>
                                </div>
                                <div className="text-xs font-bold text-[var(--color-ink)] leading-snug">
                                  {sig.signerName}
                                </div>
                                <div className="text-[10.5px] text-[var(--color-muted)]">
                                  Ký lúc: {new Date(sig.signedAt).toLocaleString('vi-VN')}
                                </div>
                                {sig.certSerial && (
                                  <div className="font-mono text-[10px] text-emerald-800/80 dark:text-emerald-300/80 truncate" title={sig.certSerial}>
                                    Serial: {sig.certSerial}
                                  </div>
                                )}
                                <div className="font-mono text-[10px] text-[var(--color-muted)] truncate">
                                  {sig.signaturePartPath} · {sig.providerType}
                                </div>
                              </div>
                            ) : (
                              <div className="mt-2 rounded-lg border border-dashed border-[var(--color-rule)] px-2.5 py-3 text-center text-[11px] text-[var(--color-muted)]">
                                {v.status === 'SUPERSEDED' ? 'Đã khóa (có bản mới)' : 'Chưa ký số'}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {v.fileSha256 && (
                      <div className="text-[11px] font-mono text-[var(--color-muted)] truncate">
                        SHA-256: {v.fileSha256}
                      </div>
                    )}

                    {/* Amendment form */}
                    {amendmentTargetId === v._id && (
                      <div className="p-3 rounded-lg bg-orange-500/10 border border-orange-500/30 space-y-2">
                        <p className="text-xs font-semibold text-orange-800 dark:text-orange-300">
                          Lập Biên bản đính chính (giữ nguyên bản gốc {v.reportCode} và liên kết khi quét QR):
                        </p>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={amendmentNote}
                            onChange={(e) => setAmendmentNote(e.target.value)}
                            placeholder="Nhập nội dung cần đính chính..."
                            className="flex-1 px-3 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-xs"
                          />
                          <button
                            disabled={busyAction !== null}
                            onClick={() => handleCreateAmendment(v._id)}
                            className="px-3 py-1.5 rounded-lg bg-orange-600 text-white text-xs font-semibold"
                          >
                            Tạo đính chính
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
      </div>
    </Modal>
  );
};
