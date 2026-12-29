import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calendar,
  ScanFace,
  CheckCircle2,
  Monitor,
  Award,
  ArrowRight,
  ShieldCheck,
  RefreshCw,
  ChevronRight,
  User,
  Camera,
  AlertCircle,
  Key,
  Edit3,
  Info,
  Eye,
  EyeOff
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../api/apiClient';
import { toast } from 'react-hot-toast';
import { Tabs as AceternityTabs } from '@/components/ui/tabs';
import { Modal } from '../../components/Modal';

export default function StudentPortalPage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<'SCHEDULE' | 'TRANSCRIPT' | 'PROFILE' | 'RULES'>('SCHEDULE');
  const [showPwdFields, setShowPwdFields] = useState<{ cur: boolean; next: boolean; confirm: boolean }>({ cur: false, next: false, confirm: false });
  const [loading, setLoading] = useState(true);
  const [studentProfile, setStudentProfile] = useState<any>(null);
  const [scheduleData, setScheduleData] = useState<any>({ sessions: [], activeSession: null, nextUpcomingSession: null });

  // Modal Edit Profile
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editFullName, setEditFullName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  // Modal Change Password
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSavingPassword, setIsSavingPassword] = useState(false);

  const handleOpenEdit = () => {
    setEditFullName(studentProfile?.fullName || user?.fullName || '');
    setEditPhone(studentProfile?.phone || '');
    setIsEditModalOpen(true);
  };

  const fetchStudentData = useCallback(async () => {
    try {
      setLoading(true);
      const [profileRes, scheduleRes] = await Promise.allSettled([
        apiClient.get('/students/me'),
        apiClient.get('/exams/student-schedule', { params: { email: user?.email } })
      ]);

      if (profileRes.status === 'fulfilled' && profileRes.value.data?.success) {
        setStudentProfile(profileRes.value.data.data);
      }

      if (scheduleRes.status === 'fulfilled' && scheduleRes.value.data?.success) {
        setScheduleData(scheduleRes.value.data);
      }
    } catch (err: any) {
      console.warn('Lỗi tải dữ liệu sinh viên:', err.message);
    } finally {
      setLoading(false);
    }
  }, [user?.email]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSavingProfile(true);
      const res = await apiClient.put('/auth/profile', {
        fullName: editFullName,
        phone: editPhone
      });
      if (res.data.success) {
        toast.success('Cập nhật thông tin thành công!');
        setIsEditModalOpen(false);
        fetchStudentData();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi cập nhật thông tin');
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword || !newPassword) {
      toast.error('Vui lòng điền đầy đủ mật khẩu');
      return;
    }
    if (newPassword.length < 8) {
      toast.error('Mật khẩu mới phải có tối thiểu 8 ký tự.');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('Xác nhận mật khẩu mới không khớp');
      return;
    }
    try {
      setIsSavingPassword(true);
      const res = await apiClient.put('/auth/change-password', {
        currentPassword,
        newPassword
      });
      if (res.data.success) {
        toast.success('Đổi mật khẩu thành công! Hãy ghi nhớ mật khẩu mới.');
        setIsPasswordModalOpen(false);
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Mật khẩu hiện tại không chính xác');
    } finally {
      setIsSavingPassword(false);
    }
  };

  useEffect(() => {
    fetchStudentData();
  }, [fetchStudentData]);

  const sessions = scheduleData.sessions || [];
  const activeSession = scheduleData.activeSession;

  const upcomingSessions = useMemo(() => sessions.filter((s: any) => !s.isEnded), [sessions]);
  const historySessions = useMemo(() => sessions.filter((s: any) => s.isEnded || s.status === 'SUBMITTED'), [sessions]);

  // Tính điểm trung bình tích lũy CHỈ từ các bài thi đã công bố điểm (PUBLISHED)
  const averageScore = useMemo(() => {
    const scoredList = historySessions.filter(
      (s: any) =>
        s.session?.gradingStatus === 'PUBLISHED' &&
        s.officialScore !== null &&
        s.officialScore !== undefined
    );
    if (scoredList.length === 0) return '—';
    const sum = scoredList.reduce((acc: number, curr: any) => acc + Number(curr.officialScore), 0);
    return (sum / scoredList.length).toFixed(1);
  }, [historySessions]);

  const studentCodeDisplay = studentProfile?.studentCode || 'Chưa cập nhật';
  const departmentDisplay = studentProfile?.department?.name || 'Chưa cập nhật';
  const classDisplay = studentProfile?.class?.name || 'Chưa cập nhật';

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16 font-sans">
      {/* ── 1. DIGITAL STUDENT BADGE HEADER ── */}
      <div className="eg-hero-card p-6 lg:p-7 rounded-lg transition-all">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
          <div className="flex items-center space-x-5">
            <div className="relative">
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg bg-[var(--color-rail)] text-white font-bold text-2xl flex items-center justify-center border border-[var(--color-rule)] overflow-hidden">
                {user?.facePhoto || studentProfile?.facePhoto ? (
                  <img
                    src={user?.facePhoto || studentProfile?.facePhoto}
                    alt={user?.fullName}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  user?.fullName?.charAt(0)?.toUpperCase() || 'S'
                )}
              </div>
              <div
                className={`absolute -bottom-1 -right-1 p-1 rounded-full border border-white text-white ${
                  user?.isFaceRegistered || studentProfile?.isFaceRegistered ? 'bg-emerald-600' : 'bg-[var(--color-electric)]'
                }`}
                title={user?.isFaceRegistered ? 'Đã xác thực khuôn mặt' : 'Xác thực khuôn mặt tại cổng thi'}
              >
                {user?.isFaceRegistered || studentProfile?.isFaceRegistered ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <ScanFace className="w-3.5 h-3.5" />
                )}
              </div>
            </div>

            <div>
              <div className="flex items-center space-x-2.5 flex-wrap gap-y-1">
                <h1 className="text-xl lg:text-2xl font-bold tracking-tight text-[var(--color-ink)]">
                  {studentProfile?.fullName || user?.fullName || 'Sinh viên Dự thi'}
                </h1>
                <span className="eg-state-cell eg-state-cell--accent font-mono">
                  {studentCodeDisplay}
                </span>
              </div>
              <p className="text-xs text-[var(--color-muted)] mt-1 font-medium">
                Khoa: <span className="font-semibold text-[var(--color-ink)]">{departmentDisplay}</span>
                {' · '}Lớp: <span className="font-semibold text-[var(--color-ink)]">{classDisplay}</span>
              </p>

              <div className="mt-2.5 flex items-center gap-2 flex-wrap">
                {user?.isFaceRegistered || studentProfile?.isFaceRegistered ? (
                  <span className="eg-state-cell eg-state-cell--safe">
                    <ScanFace className="w-3.5 h-3.5" />
                    <span>Đã xác thực khuôn mặt</span>
                  </span>
                ) : (
                  <span className="eg-state-cell eg-state-cell--warn">
                    <ScanFace className="w-3.5 h-3.5" />
                    <span>Xác thực tại cổng thi</span>
                  </span>
                )}
                <span className="text-xs text-[var(--color-muted)] font-mono">Hệ: Chính quy</span>
              </div>
            </div>
          </div>

          {/* Quick Metrics & Editorial Portrait */}
          <div className="flex items-center gap-3 w-full lg:w-auto">
            <div className="flex-1 lg:flex-none px-4 py-3 eg-cyber-card eg-folio-accent text-center min-w-[105px]">
              <div className="text-[11px] font-semibold text-[var(--color-muted)] uppercase">Ca Sắp Tới</div>
              <div className="text-xl font-bold text-[var(--color-electric)] font-mono tabular-nums mt-0.5">
                {upcomingSessions.length}
              </div>
            </div>

            <div className="flex-1 lg:flex-none px-4 py-3 eg-cyber-card eg-folio-emerald text-center min-w-[105px]">
              <div className="text-[11px] font-semibold text-[var(--color-muted)] uppercase">Điểm TB</div>
              <div className="text-xl font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums mt-0.5">
                {averageScore}
              </div>
            </div>

            <div className="hidden xl:block w-36 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e] shrink-0">
              <img
                src="/illustrations/student-exam-hero.jpg"
                alt="Minh họa sinh viên dự thi trực tuyến"
                className="w-full aspect-[16/10] object-cover dark:brightness-90 dark:contrast-105"
              />
            </div>

            <button
              type="button"
              onClick={fetchStudentData}
              disabled={loading}
              aria-label="Làm mới thông tin sinh viên"
              title="Làm mới thông tin"
              className="min-w-[40px] min-h-[40px] p-2.5 eg-glass-pill rounded-lg transition cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-4 h-4 text-[var(--color-electric)] ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* ── 2. SPOTLIGHT ACTIVE EXAM (IF HAPPENING) ── */}
      {activeSession && (
        <div className="eg-cyber-card eg-folio-danger p-6 transition-all">
          <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
            <div>
              <span className="eg-state-cell eg-state-cell--danger mb-2">
                <span className="w-1.5 h-1.5 rounded-full bg-current" />
                Ca thi đang diễn ra
              </span>
              <h2 className="text-xl font-bold text-[var(--color-ink)]">
                {activeSession.session.title || activeSession.session.subjectName}
              </h2>
              <p className="text-xs text-[var(--color-ink-2)] mt-1">
                Phòng thi: <strong className="text-[var(--color-ink)]">{activeSession.session.roomName}</strong>
                {' · '}Số báo danh: <strong className="text-[var(--color-electric)] font-mono">{activeSession.candidateCode}</strong>
                {activeSession.seatPin && <span>{' · '}PIN: <strong className="font-mono bg-[var(--color-paper-3)] px-2 py-0.5 rounded border border-[var(--color-rule)] text-[var(--color-electric)]">{activeSession.seatPin}</strong></span>}
              </p>
            </div>

            <button
              type="button"
              onClick={() => navigate(`/take-exam/${activeSession.id}`)}
              className="px-6 py-3 rounded-lg eg-btn-gradient font-bold text-sm transition flex items-center space-x-2 shrink-0 cursor-pointer"
            >
              <Monitor className="w-4 h-4" />
              <span>Vào phòng thi</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* ── 3. NAVIGATION TABS ── */}
      <div className="pb-2 border-b border-[var(--color-rule)] flow-root">
        <AceternityTabs
          showContent={false}
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as 'SCHEDULE' | 'TRANSCRIPT' | 'PROFILE' | 'RULES')}
          tabs={[
            { title: 'Lịch thi & Phòng thi', value: 'SCHEDULE', icon: <Calendar className="w-4 h-4" />, badge: upcomingSessions.length },
            { title: 'Bảng điểm & Bài thi', value: 'TRANSCRIPT', icon: <Award className="w-4 h-4" />, badge: historySessions.length },
            { title: 'Hồ sơ & Xác thực', value: 'PROFILE', icon: <User className="w-4 h-4" /> },
            { title: 'Quy chế phòng thi', value: 'RULES', icon: <ShieldCheck className="w-4 h-4" /> },
          ]}
        />
      </div>

      {/* ── TAB CONTENT ── */}
      {/* 1. LỊCH THI */}
      {activeTab === 'SCHEDULE' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {upcomingSessions.length === 0 ? (
            <div className="col-span-full eg-cyber-card p-10 flex flex-col items-center text-center space-y-3">
              <div className="w-44 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
                <img
                  src="/illustrations/student-schedule-empty.jpg"
                  alt="Minh họa chưa có lịch thi sắp tới"
                  loading="lazy"
                  className="w-full aspect-[4/3] object-cover dark:brightness-90 dark:contrast-105"
                />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-bold text-[var(--color-ink)]">Hiện tại bạn không có ca thi nào sắp tới</p>
                <p className="text-xs text-[var(--color-muted)] max-w-md">
                  Khi có ca thi được hội đồng khảo thí xếp lịch, thẻ ca thi và mã PIN vào phòng sẽ hiển thị tại đây.
                </p>
              </div>
            </div>
          ) : (
            upcomingSessions.map((item: any) => (
              <div
                key={item.id}
                className="eg-cyber-card p-5 rounded-lg transition-colors flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-[var(--color-paper)] text-[var(--color-electric)] border border-[var(--color-rule)]">
                      {item.session.code}
                    </span>
                    <span className="text-[11px] font-semibold text-[var(--color-muted)] font-mono tabular-nums">
                      {item.session.durationMinutes} phút
                    </span>
                  </div>

                  <h3 className="font-bold text-sm text-[var(--color-ink)] mt-3 line-clamp-2">
                    {item.session.title || item.session.subjectName}
                  </h3>

                  <div className="mt-4 space-y-1.5 text-xs text-[var(--color-ink-2)]">
                    <p className="flex items-center font-mono"><Calendar className="w-3.5 h-3.5 mr-1.5 text-[var(--color-muted)]" /> {new Date(item.session.startTime).toLocaleString('vi-VN')}</p>
                    <p className="flex items-center"><Monitor className="w-3.5 h-3.5 mr-1.5 text-[var(--color-muted)]" /> {item.session.roomName}</p>
                    <p className="flex items-center font-mono">Số báo danh: <strong className="text-[var(--color-ink)] ml-1">{item.candidateCode}</strong></p>
                  </div>
                </div>

                <div className="mt-5 pt-3 border-t border-[var(--color-rule)] flex items-center justify-between">
                  <span className="eg-state-cell eg-state-cell--safe">
                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                    Sẵn sàng
                  </span>

                  <button
                    type="button"
                    onClick={() => navigate(`/take-exam/${item.id}`)}
                    className="px-4 py-1.5 rounded-lg eg-btn-gradient text-xs flex items-center space-x-1 cursor-pointer"
                  >
                    <span>Vào thi</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* 2. BẢNG ĐIỂM & BÀI THI */}
      {activeTab === 'TRANSCRIPT' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {historySessions.length === 0 ? (
              <div className="col-span-full eg-cyber-card p-10 flex flex-col items-center text-center space-y-3">
                <div className="w-44 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
                  <img
                    src="/illustrations/student-schedule-empty.jpg"
                    alt="Minh họa chưa có kết quả bài thi"
                    loading="lazy"
                    className="w-full aspect-[4/3] object-cover dark:brightness-90 dark:contrast-105"
                  />
                </div>
                <p className="text-sm font-bold text-[var(--color-ink)]">Chưa có kết quả bài thi nào được ghi nhận</p>
              </div>
            ) : (
              historySessions.map((item: any) => (
                <div
                  key={item.id}
                  className="eg-cyber-card p-5 rounded-lg transition-all"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono font-bold text-[var(--color-muted)]">{item.session.code}</span>
                    <span className="eg-state-cell eg-state-cell--safe">
                      Đã nộp bài
                    </span>
                  </div>

                  <h3 className="font-bold text-sm text-[var(--color-ink)] mt-2">
                    {item.session.title || item.session.subjectName}
                  </h3>

                  <div className="mt-4 p-3 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] flex items-center justify-between">
                    <div>
                      <div className="text-[11px] uppercase font-semibold text-[var(--color-muted)]">Điểm Chính Thức</div>
                      <div className="text-2xl font-bold text-[var(--color-electric)] font-mono tabular-nums mt-0.5">
                        {item.session?.gradingStatus === 'PUBLISHED' &&
                        item.officialScore !== null &&
                        item.officialScore !== undefined
                          ? `${Number(item.officialScore).toFixed(1)} / 10`
                          : 'Chờ công bố'}
                      </div>
                    </div>
                    {item.trustScore !== undefined && (
                      <div className="text-right">
                        <div className="text-[11px] uppercase font-semibold text-[var(--color-muted)]">Điểm Uy Tín</div>
                        <div className={`text-sm font-bold font-mono tabular-nums mt-0.5 ${
                          (item.trustScore || 100) >= 80 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
                        }`}>
                          {item.trustScore}%
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="mt-4 flex items-center justify-between">
                    <span className="text-[11px] text-[var(--color-muted)] font-mono">
                      {new Date(item.session.startTime).toLocaleDateString('vi-VN')}
                    </span>
                    <button
                      type="button"
                      onClick={() => navigate(`/exam/result?view=student&sessionStudentId=${item.id}`)}
                      className="px-3.5 py-1.5 rounded-lg eg-glass-pill text-xs font-semibold transition flex items-center space-x-1 cursor-pointer"
                    >
                      <span>Xem đáp án &amp; Phúc khảo</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 3. HỒ SƠ CÁ NHÂN & FACE KYC */}
      {activeTab === 'PROFILE' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="eg-cyber-card p-6 rounded-lg space-y-4 text-center lg:col-span-1">
            {user?.facePhoto || studentProfile?.facePhoto ? (
              <div className="w-28 h-28 mx-auto rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] overflow-hidden flex items-center justify-center">
                <img
                  src={user?.facePhoto || studentProfile?.facePhoto}
                  alt="Ảnh khuôn mặt"
                  className="w-full h-full object-cover"
                />
              </div>
            ) : (
              <div className="w-44 mx-auto rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
                <img
                  src="/illustrations/student-face-kyc.jpg"
                  alt="Minh họa hồ sơ xác thực khuôn mặt sinh viên"
                  loading="lazy"
                  className="w-full aspect-[4/3] object-cover dark:brightness-90 dark:contrast-105"
                />
              </div>
            )}

            <div>
              <h3 className="font-bold text-base text-[var(--color-ink)]">
                {studentProfile?.fullName || user?.fullName}
              </h3>
              <p className="text-xs text-[var(--color-muted)] font-mono mt-0.5">
                {studentCodeDisplay}
              </p>
            </div>

            {(user?.isFaceRegistered || studentProfile?.isFaceKyc || user?.facePhoto || studentProfile?.facePhoto) ? (
              <div className="p-3.5 bg-emerald-500/10 border border-emerald-500/25 rounded-lg text-left space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Khuôn mặt: Đã xác thực</span>
                </div>
                <p className="text-[11px] text-[var(--color-ink-2)] leading-tight">
                  Hồ sơ khuôn mặt đã được Hội đồng Khảo thí xác minh để tự động điểm danh khi vào thi.
                </p>
              </div>
            ) : (
              <div className="p-3.5 bg-amber-500/10 border border-amber-500/25 rounded-lg text-left space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>Khuôn mặt: Chưa xác thực</span>
                </div>
                <p className="text-[11px] text-[var(--color-ink-2)] leading-tight">
                  Việc xác thực khuôn mặt do <strong>Quản trị viên Khảo thí</strong> thực hiện tại phòng máy.
                </p>
              </div>
            )}
          </div>

          <div className="eg-cyber-card p-6 rounded-lg space-y-5 lg:col-span-2">
            <h3 className="font-bold text-sm text-[var(--color-ink)] uppercase tracking-wider border-b pb-2 border-[var(--color-rule)]">
              Chi Tiết Hồ Sơ Đào Tạo
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <span className="text-[var(--color-muted)] block mb-1">Họ và tên thí sinh</span>
                <span className="font-semibold text-[var(--color-ink)]">{studentProfile?.fullName || user?.fullName || 'Chưa cập nhật'}</span>
              </div>
              <div>
                <span className="text-[var(--color-muted)] block mb-1">Mã số sinh viên (MSSV)</span>
                <span className="font-mono font-semibold text-[var(--color-ink)]">{studentCodeDisplay}</span>
              </div>
              <div>
                <span className="text-[var(--color-muted)] block mb-1">Email trường cấp</span>
                <span className="font-mono font-semibold text-[var(--color-ink)]">{user?.email || 'Chưa cập nhật'}</span>
              </div>
              <div>
                <span className="text-[var(--color-muted)] block mb-1">Số điện thoại liên hệ</span>
                <span className="font-semibold text-[var(--color-ink)]">{studentProfile?.phone || 'Chưa cập nhật'}</span>
              </div>
              <div>
                <span className="text-[var(--color-muted)] block mb-1">Khoa / Bộ môn</span>
                <span className="font-semibold text-[var(--color-ink)]">{departmentDisplay}</span>
              </div>
              <div>
                <span className="text-[var(--color-muted)] block mb-1">Lớp sinh hoạt</span>
                <span className="font-semibold text-[var(--color-ink)]">{classDisplay}</span>
              </div>
            </div>

            {/* Action Buttons for Student */}
            <div className="pt-4 border-t border-[var(--color-rule)] flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleOpenEdit}
                className="px-5 py-2.5 rounded-lg eg-btn-gradient text-xs flex items-center space-x-2 cursor-pointer"
              >
                <Edit3 className="w-4 h-4" />
                <span>Chỉnh sửa thông tin cá nhân</span>
              </button>

              <button
                type="button"
                onClick={() => setIsPasswordModalOpen(true)}
                className="px-4 py-2.5 rounded-lg eg-glass-pill text-xs flex items-center space-x-2 cursor-pointer"
              >
                <Key className="w-4 h-4 text-[var(--color-electric)]" />
                <span>Đổi mật khẩu tài khoản</span>
              </button>
            </div>

            {/* Security Notice */}
            <div className="p-3.5 rounded-lg bg-[var(--color-paper-3)] border border-[var(--color-rule)] text-xs text-[var(--color-ink-2)] flex items-start space-x-2.5">
              <Info className="w-4 h-4 text-[var(--color-electric)] shrink-0 mt-0.5" />
              <span>
                <strong>Lưu ý bảo mật:</strong> Mật khẩu ban đầu do Hội đồng Khảo thí cấp. Bạn nên đổi mật khẩu ngay sau lần đăng nhập đầu tiên để bảo đảm an toàn dữ liệu và quyền lợi thi cử của chính mình.
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL: CHỈNH SỬA THÔNG TIN CÁ NHÂN ── */}
      <Modal
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        title="Chỉnh Sửa Thông Tin Cá Nhân"
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div>
            <label htmlFor="student-edit-fullname" className="text-xs font-bold text-[var(--color-ink)] block mb-1.5">
              Họ và tên thí sinh
            </label>
            <input
              id="student-edit-fullname"
              type="text"
              autoComplete="name"
              value={editFullName}
              onChange={(e) => setEditFullName(e.target.value)}
              required
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink)] text-base sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>

          <div>
            <label htmlFor="student-edit-phone" className="text-xs font-bold text-[var(--color-ink)] block mb-1.5">
              Số điện thoại liên hệ
            </label>
            <input
              id="student-edit-phone"
              type="tel"
              autoComplete="tel"
              value={editPhone}
              onChange={(e) => setEditPhone(e.target.value)}
              placeholder="Nhập số điện thoại liên hệ"
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink)] text-base sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>

          <div className="p-3 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[11px] text-[var(--color-ink-2)] space-y-1 font-mono">
            <p>MSSV: {studentCodeDisplay} (Cố định do trường cấp)</p>
            <p>Email: {user?.email || 'Chưa cập nhật'} (Duy nhất trên hệ thống)</p>
          </div>

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={() => setIsEditModalOpen(false)}
              className="flex-1 px-4 py-2.5 rounded-xl border border-[var(--color-rule)] text-[var(--color-ink-2)] text-xs font-bold hover:bg-[var(--color-paper-2)] transition cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSavingProfile}
              className="flex-1 px-5 py-2.5 rounded-full eg-btn-gradient text-white text-xs font-bold shadow-md transition flex items-center justify-center space-x-1.5 cursor-pointer"
            >
              {isSavingProfile && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
              <span>Lưu thay đổi</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* ── MODAL: ĐỔI MẬT KHẨU TÀI KHOẢN ── */}
      <Modal
        isOpen={isPasswordModalOpen}
        onClose={() => setIsPasswordModalOpen(false)}
        title="Đổi Mật Khẩu Cá Nhân"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleChangePassword} className="space-y-4">
          <div>
            <label htmlFor="student-current-password" className="text-xs font-bold text-[var(--color-ink)] block mb-1.5">
              Mật khẩu hiện tại (Do Admin cấp)
            </label>
            <div className="relative">
              <input
                id="student-current-password"
                type={showPwdFields.cur ? 'text' : 'password'}
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Nhập mật khẩu hiện tại..."
                required
                className="w-full px-3.5 pr-11 py-2.5 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink)] text-base sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
              <button
                type="button"
                aria-label={showPwdFields.cur ? 'Ẩn mật khẩu hiện tại' : 'Hiện mật khẩu hiện tại'}
                onClick={() => setShowPwdFields((p) => ({ ...p, cur: !p.cur }))}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer"
              >
                {showPwdFields.cur ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="student-new-password" className="text-xs font-bold text-[var(--color-ink)] block mb-1.5">
              Mật khẩu mới
            </label>
            <div className="relative">
              <input
                id="student-new-password"
                type={showPwdFields.next ? 'text' : 'password'}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Tối thiểu 8 ký tự..."
                minLength={8}
                required
                className="w-full px-3.5 pr-11 py-2.5 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink)] text-base sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
              <button
                type="button"
                aria-label={showPwdFields.next ? 'Ẩn mật khẩu mới' : 'Hiện mật khẩu mới'}
                onClick={() => setShowPwdFields((p) => ({ ...p, next: !p.next }))}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer"
              >
                {showPwdFields.next ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="student-confirm-password" className="text-xs font-bold text-[var(--color-ink)] block mb-1.5">
              Xác nhận mật khẩu mới
            </label>
            <div className="relative">
              <input
                id="student-confirm-password"
                type={showPwdFields.confirm ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Nhập lại mật khẩu mới..."
                required
                className="w-full px-3.5 pr-11 py-2.5 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink)] text-base sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
              <button
                type="button"
                aria-label={showPwdFields.confirm ? 'Ẩn xác nhận mật khẩu' : 'Hiện xác nhận mật khẩu'}
                onClick={() => setShowPwdFields((p) => ({ ...p, confirm: !p.confirm }))}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer"
              >
                {showPwdFields.confirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={() => setIsPasswordModalOpen(false)}
              className="flex-1 px-4 py-2.5 rounded-xl border border-[var(--color-rule)] text-[var(--color-ink-2)] text-xs font-bold hover:bg-[var(--color-paper-2)] transition cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSavingPassword}
              className="flex-1 px-4 py-2.5 rounded-full eg-btn-gradient text-white text-xs font-bold shadow-md shadow-[var(--accent-glow)] transition flex items-center justify-center space-x-1.5 cursor-pointer"
            >
              {isSavingPassword && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
              <span>Đổi mật khẩu ngay</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* 4. QUY CHẾ PHÒNG THI AI */}
      {activeTab === 'RULES' && (
        <div className="eg-cyber-card p-6 lg:p-7 rounded-lg space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[var(--color-rule)]">
            <div className="flex items-center space-x-3">
              <div className="w-10 h-10 rounded-lg bg-[var(--color-electric)]/10 text-[var(--color-electric)] flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-base text-[var(--color-ink)]">
                  Nội quy phòng thi trực tuyến ExamGuard AI
                </h3>
                <p className="text-xs text-[var(--color-muted)] mt-0.5">
                  Giám sát khuôn mặt tự động và khóa rời màn hình khi thi
                </p>
              </div>
            </div>
            <div className="w-full md:w-52 rounded-lg border border-[var(--color-rule)] overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e] shrink-0">
              <img
                src="/illustrations/student-face-kyc.jpg"
                alt="Minh họa tư thế ngồi chuẩn trong phòng thi trực tuyến"
                loading="lazy"
                className="w-full aspect-[4/3] object-cover dark:brightness-90 dark:contrast-105"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs leading-relaxed">
            <div className="p-4 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] space-y-2">
              <h4 className="font-bold text-[var(--color-ink)] flex items-center">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 mr-2 shrink-0" />
                Hành vi bắt buộc
              </h4>
              <ul className="list-disc list-inside space-y-1.5 text-[var(--color-ink-2)] pl-1">
                <li>Bật webcam liên tục trong suốt thời gian làm bài.</li>
                <li>Ngồi chính diện, đủ sáng, không che mặt.</li>
                <li>Xác thực khuôn mặt trước khi vào phòng thi.</li>
                <li>Nộp bài trước khi hết thời gian đếm ngược.</li>
              </ul>
            </div>

            <div className="p-4 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] space-y-2">
              <h4 className="font-bold text-rose-700 dark:text-rose-400 flex items-center">
                <AlertCircle className="w-4 h-4 mr-2 shrink-0" />
                Hành vi bị trừ điểm uy tín
              </h4>
              <ul className="list-disc list-inside space-y-1.5 text-[var(--color-ink-2)] pl-1">
                <li>Quay mặt sang hai bên quá 3 giây liên tiếp.</li>
                <li>Xuất hiện người thứ hai trong khung hình camera.</li>
                <li>Rời khỏi vị trí ngồi trong lúc ca thi đang diễn ra.</li>
                <li>Chuyển thẻ trình duyệt hoặc thoát chế độ toàn màn hình.</li>
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
