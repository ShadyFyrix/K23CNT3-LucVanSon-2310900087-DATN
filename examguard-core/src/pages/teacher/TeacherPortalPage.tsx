import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  UserSquare2,
  Calendar,
  Eye,
  FileCheck2,
  BookOpen,
  ChevronRight,
  RefreshCw,
  Building2,
  PlusCircle
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../api/apiClient';
import { Tabs as AceternityTabs } from '@/components/ui/tabs';

export default function TeacherPortalPage() {
  const { user, hasRole } = useAuth();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<'SHIFTS' | 'GRADING' | 'PAPERS' | 'PROFILE'>('SHIFTS');
  const [loading, setLoading] = useState(true);
  const [teacherProfile, setTeacherProfile] = useState<any>(null);
  const [sessions, setSessions] = useState<any[]>([]);
  const [papers, setPapers] = useState<any[]>([]);

  const shouldFetchTeacherProfile =
    hasRole('teacher') || hasRole('lecturer') || hasRole('proctor') ||
    (!hasRole('admin') && !hasRole('superadmin'));

  const fetchTeacherData = useCallback(async () => {
    try {
      setLoading(true);
      const [profileRes, sessionsRes, papersRes] = await Promise.allSettled([
        shouldFetchTeacherProfile ? apiClient.get('/teachers/me') : Promise.resolve(null),
        apiClient.get('/exams/sessions?assignedToMe=1'),
        apiClient.get('/exams/papers')
      ]);

      if (profileRes.status === 'fulfilled' && profileRes.value?.data?.success) {
        setTeacherProfile(profileRes.value.data.data);
      }

      if (sessionsRes.status === 'fulfilled' && sessionsRes.value.data?.success) {
        setSessions(sessionsRes.value.data.data || []);
      }

      if (papersRes.status === 'fulfilled' && papersRes.value.data?.success) {
        setPapers(papersRes.value.data.data || []);
      }
    } catch (err: any) {
      console.warn('Lỗi tải dữ liệu giảng viên:', err.message);
    } finally {
      setLoading(false);
    }
  }, [shouldFetchTeacherProfile]);

  useEffect(() => {
    fetchTeacherData();
  }, [fetchTeacherData]);

  // Ca thi chưa hoàn thành (lịch coi thi)
  const scheduledSessions = useMemo(() => {
    return sessions.filter((s: any) => s.status !== 'COMPLETED' && s.status !== 'CANCELLED');
  }, [sessions]);

  // Ca thi đã xong cần duyệt điểm
  const gradingSessions = useMemo(() => {
    return sessions.filter(
      (s: any) => s.status === 'COMPLETED' && (s.gradingStatus === 'AUTO_GRADED' || s.gradingStatus === 'REVIEWING' || s.gradingStatus === 'NOT_GRADED')
    );
  }, [sessions]);

  const academicRankDisplay = teacherProfile?.academicRank || 'Giảng viên';
  const departmentDisplay = teacherProfile?.department?.name || 'Chưa cập nhật';
  const teacherCodeDisplay = teacherProfile?.teacherCode || 'Chưa cập nhật';

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16 font-sans">
      {/* ── 1. DIGITAL LECTURER BADGE HEADER ── */}
      <div className="eg-hero-card p-6 lg:p-7 rounded-lg transition-all">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
          <div className="flex items-center space-x-5">
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg bg-[var(--color-rail)] text-white font-bold text-2xl flex items-center justify-center border border-[var(--color-rule)] shrink-0">
              {user?.fullName?.charAt(0)?.toUpperCase() || 'G'}
            </div>

            <div>
              <div className="flex items-center space-x-2.5 flex-wrap gap-y-1">
                <h1 className="text-xl lg:text-2xl font-bold tracking-tight text-[var(--color-ink)]">
                  {teacherProfile?.fullName || user?.fullName || 'Giảng viên / Giám thị'}
                </h1>
                <span className="eg-state-cell eg-state-cell--accent">
                  {academicRankDisplay} · Cán bộ Coi thi
                </span>
              </div>
              <p className="text-xs text-[var(--color-muted)] mt-1 font-medium">
                Khoa / Bộ môn: <span className="font-semibold text-[var(--color-ink)]">{departmentDisplay}</span>
                {' · '}Mã GV: <span className="font-mono font-semibold text-[var(--color-ink)]">{teacherCodeDisplay}</span>
              </p>

              <div className="mt-2.5 flex items-center gap-2 flex-wrap">
                <span className="eg-state-cell eg-state-cell--safe">
                  <span className="w-1.5 h-1.5 rounded-full bg-current" />
                  Đang trực giám thị phòng 3D
                </span>
                <span className="text-xs text-[var(--color-muted)] font-mono">Email: {user?.email || 'Chưa cập nhật'}</span>
              </div>
            </div>
          </div>

          {/* Quick Metrics + Editorial Thumbnail */}
          <div className="flex items-center gap-3 w-full lg:w-auto">
            <div className="flex-1 lg:flex-none px-4 py-3 eg-cyber-card eg-folio-accent text-center min-w-[100px]">
              <div className="text-[11px] font-semibold text-[var(--color-muted)] uppercase">Ca Coi Thi</div>
              <div className="text-xl font-bold text-[var(--color-electric)] font-mono tabular-nums mt-0.5">
                {scheduledSessions.length}
              </div>
            </div>

            <div className="flex-1 lg:flex-none px-4 py-3 eg-cyber-card eg-folio-amber text-center min-w-[100px]">
              <div className="text-[11px] font-semibold text-[var(--color-muted)] uppercase">Chờ Duyệt</div>
              <div className="text-xl font-bold text-[var(--color-ink)] font-mono tabular-nums mt-0.5">
                {gradingSessions.length}
              </div>
            </div>

            <div className="flex-1 lg:flex-none px-4 py-3 eg-cyber-card eg-folio-emerald text-center min-w-[100px]">
              <div className="text-[11px] font-semibold text-[var(--color-muted)] uppercase">Đề Thi</div>
              <div className="text-xl font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums mt-0.5">
                {papers.length}
              </div>
            </div>

            <div className="hidden xl:block w-36 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e] shrink-0">
              <img
                src="/illustrations/lecturer-proctor-3d.jpg"
                alt="Minh họa phòng giám thị máy tính ExamGuard AI"
                className="w-full aspect-[16/10] object-cover dark:brightness-90 dark:contrast-105"
              />
            </div>

            <button
              type="button"
              onClick={fetchTeacherData}
              disabled={loading}
              aria-label="Đồng bộ dữ liệu giảng viên"
              title="Đồng bộ dữ liệu"
              className="min-w-[40px] min-h-[40px] p-2.5 rounded-lg eg-glass-pill transition cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-4 h-4 text-[var(--color-electric)] ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* ── 2. NAVIGATION TABS ── */}
      <div className="pb-2 border-b border-[var(--color-rule)] flow-root">
        <AceternityTabs
          showContent={false}
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as 'SHIFTS' | 'GRADING' | 'PAPERS' | 'PROFILE')}
          tabs={[
            { title: 'Lịch coi thi', value: 'SHIFTS', icon: <Calendar className="w-4 h-4" />, badge: scheduledSessions.length },
            { title: 'Duyệt điểm', value: 'GRADING', icon: <FileCheck2 className="w-4 h-4" />, badge: gradingSessions.length },
            { title: 'Đề thi', value: 'PAPERS', icon: <BookOpen className="w-4 h-4" />, badge: papers.length },
            { title: 'Hồ sơ', value: 'PROFILE', icon: <UserSquare2 className="w-4 h-4" /> },
          ]}
        />
      </div>

      {/* ── TAB CONTENT ── */}
      <h2 className="sr-only">
        {activeTab === 'SHIFTS'
          ? 'Lịch coi thi được phân công'
          : activeTab === 'GRADING'
          ? 'Danh sách ca thi chờ duyệt điểm'
          : activeTab === 'PAPERS'
          ? 'Ngân hàng đề thi bộ môn'
          : 'Thông tin hồ sơ giảng viên'}
      </h2>
      {/* 1. LỊCH COI THI & BUỒNG GIÁM THỊ 3D */}
      {activeTab === 'SHIFTS' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {scheduledSessions.length === 0 ? (
            <div className="col-span-full eg-cyber-card p-10 flex flex-col items-center text-center space-y-3">
              <div className="w-48 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
                <img
                  src="/illustrations/lecturer-proctor-3d.jpg"
                  alt="Minh họa phòng thi chưa có ca trực phân công"
                  loading="lazy"
                  className="w-full aspect-[16/10] object-cover dark:brightness-90 dark:contrast-105"
                />
              </div>
              <p className="text-sm font-bold text-[var(--color-ink)]">Chưa có ca coi thi nào được phân công</p>
              <p className="text-xs text-[var(--color-muted)] max-w-md">
                Khi có lịch gác thi mới từ Ban Khảo thí, bạn có thể mở thẳng không gian phòng máy 3D tại đây.
              </p>
            </div>
          ) : (
            scheduledSessions.map((s: any) => (
              <div
                key={s._id}
                className="eg-cyber-card p-5 rounded-lg transition-colors flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-[var(--color-paper)] text-[var(--color-electric)] border border-[var(--color-rule)]">
                      {s.code}
                    </span>
                    <span className="text-[11px] font-semibold text-[var(--color-muted)] font-mono tabular-nums">
                      {s.durationMinutes || 60} phút
                    </span>
                  </div>

                  <h3 className="font-bold text-sm text-[var(--color-ink)] mt-3 line-clamp-2">
                    {s.title}
                  </h3>

                  <div className="mt-4 space-y-1.5 text-xs text-[var(--color-ink-2)]">
                    <p className="flex items-center font-mono"><Calendar className="w-3.5 h-3.5 mr-1.5 text-[var(--color-muted)]" /> {new Date(s.startTime).toLocaleString('vi-VN')}</p>
                    <p className="flex items-center"><Building2 className="w-3.5 h-3.5 mr-1.5 text-[var(--color-muted)]" /> {s.room?.name || 'Chưa xếp phòng'}</p>
                    <p className="flex items-center">Môn: <strong className="text-[var(--color-ink)] ml-1">{s.subject?.name || 'Chưa cập nhật môn'}</strong></p>
                  </div>
                </div>

                <div className="mt-5 pt-3 border-t border-[var(--color-rule)] flex items-center justify-between">
                  <span className="eg-state-cell eg-state-cell--safe">
                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                    Sẵn sàng giám sát
                  </span>

                  <button
                    type="button"
                    onClick={() => navigate(`/live-proctor/${s._id}`)}
                    className="px-3.5 py-1.5 rounded-lg eg-glass-pill text-xs flex items-center space-x-1 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 text-[var(--color-electric)]" />
                    <span>Mở phòng 3D</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* 2. RÀ SOÁT & DUYỆT ĐIỂM */}
      {activeTab === 'GRADING' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {gradingSessions.length === 0 ? (
              <div className="col-span-full eg-cyber-card p-10 flex flex-col items-center text-center space-y-3">
                <div className="w-44 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
                  <img
                    src="/illustrations/lecturer-blind-grading.jpg"
                    alt="Minh họa không có ca thi đang chờ duyệt điểm"
                    loading="lazy"
                    className="w-full aspect-[4/3] object-cover dark:brightness-90 dark:contrast-105"
                  />
                </div>
                <p className="text-sm font-bold text-[var(--color-ink)]">Không có ca thi nào chờ duyệt điểm</p>
              </div>
            ) : (
              gradingSessions.map((s: any) => (
                <div
                  key={s._id}
                  className="eg-cyber-card p-5 rounded-lg transition-colors"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono font-bold text-[var(--color-muted)]">{s.code}</span>
                    <span className="eg-state-cell eg-state-cell--warn">
                      Chờ Rà Soát
                    </span>
                  </div>

                  <h3 className="font-bold text-sm text-[var(--color-ink)] mt-2">
                    {s.title}
                  </h3>

                  <p className="text-xs text-[var(--color-muted)] mt-2">
                    {s.subject?.name || 'Chưa cập nhật môn'} · {s.room?.name || 'Chưa xếp phòng'}
                  </p>

                  <div className="mt-5 pt-3 border-t border-[var(--color-rule)] flex items-center justify-between">
                    <span className="text-xs text-[var(--color-muted)]">
                      Đã chấm tự động AI
                    </span>

                    <button
                      type="button"
                      onClick={() => navigate(`/grading-review/${s._id}`)}
                      className="px-3.5 py-1.5 rounded-lg eg-glass-pill text-xs flex items-center space-x-1 cursor-pointer"
                    >
                      <FileCheck2 className="w-3.5 h-3.5 text-[var(--color-electric)]" />
                      <span>Duyệt điểm</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 3. NGÂN HÀNG ĐỀ THI */}
      {activeTab === 'PAPERS' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <p className="text-xs text-[var(--color-muted)]">
              Tổng số đề thi do bộ môn biên soạn: <strong className="tabular-nums font-mono text-[var(--color-ink)]">{papers.length}</strong> đề thi
            </p>
            <button
              type="button"
              onClick={() => navigate('/exam-papers')}
              className="px-4 py-2 rounded-lg eg-btn-gradient text-xs flex items-center space-x-1.5 cursor-pointer"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Soạn đề mới</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {papers.length === 0 ? (
              <div className="col-span-full eg-cyber-card p-10 flex flex-col items-center text-center space-y-3">
                <div className="w-44 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
                  <img
                    src="/illustrations/lecturer-exam-bank.jpg"
                    alt="Minh họa tập đề thi chưa có dữ liệu"
                    loading="lazy"
                    className="w-full aspect-[4/3] object-cover dark:brightness-90 dark:contrast-105"
                  />
                </div>
                <p className="text-sm font-bold text-[var(--color-ink)]">Chưa có đề thi nào trong ngân hàng đề bộ môn</p>
              </div>
            ) : (
              papers.map((p: any) => (
                <div
                  key={p._id}
                  className="eg-cyber-card p-5 rounded-lg transition-colors"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-[var(--color-paper)] text-[var(--color-electric)] border border-[var(--color-rule)]">
                      {p.code}
                    </span>
                    <span className="text-[11px] font-semibold text-[var(--color-muted)] font-mono tabular-nums">
                      {p.durationMinutes ?? 0} phút · {p.totalScore ?? 10}đ
                    </span>
                  </div>

                  <h3 className="font-bold text-sm text-[var(--color-ink)] mt-2.5 line-clamp-1">
                    {p.title}
                  </h3>

                  <p className="text-xs text-[var(--color-muted)] mt-1">
                    {p.subjectName || 'Chưa phân môn'}
                  </p>

                  <div className="mt-4 pt-3 border-t border-[var(--color-rule)] flex items-center justify-between text-xs">
                    <span className="text-[var(--color-muted)] font-mono tabular-nums">
                      {p.totalQuestions ?? p.questions?.length ?? 0} câu hỏi
                    </span>
                    <button
                      type="button"
                      onClick={() => navigate('/exam-papers')}
                      className="text-[var(--color-electric)] hover:underline font-semibold flex items-center space-x-1 cursor-pointer"
                    >
                      <span>Xem đề thi</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 4. HỒ SƠ GIẢNG VIÊN & XÁC THỰC GIÁM THỊ */}
      {activeTab === 'PROFILE' && (
        <div className="eg-cyber-card p-6 rounded-lg space-y-6">
          <h3 className="font-bold text-sm text-[var(--color-ink)] uppercase tracking-wider border-b pb-2 border-[var(--color-rule)]">
            Hồ sơ giảng viên
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 text-xs">
            <div>
              <span className="text-slate-500 dark:text-slate-400 block mb-1">Họ tên</span>
              <span className="font-semibold text-[var(--color-ink)] text-sm">
                {teacherProfile?.fullName || user?.fullName || 'Chưa cập nhật'}
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block mb-1">Học vị</span>
              <span className="font-semibold text-[var(--color-ink)]">
                {academicRankDisplay}
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block mb-1">Mã GV</span>
              <span className="font-mono font-semibold text-[var(--color-ink)]">
                {teacherCodeDisplay}
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block mb-1">Email</span>
              <span className="font-mono font-semibold text-[var(--color-ink)]">{user?.email || 'Chưa cập nhật'}</span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block mb-1">Số điện thoại</span>
              <span className="font-semibold text-[var(--color-ink)]">{teacherProfile?.phone || 'Chưa cập nhật'}</span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block mb-1">Khoa / Bộ môn</span>
              <span className="font-semibold text-[var(--color-ink)]">{departmentDisplay}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
