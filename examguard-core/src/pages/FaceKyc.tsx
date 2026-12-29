import React, { useState, useEffect, useMemo } from 'react';
import {
  ScanFace,
  CheckCircle,
  AlertCircle,
  Search,
  Camera,
  RefreshCw,
  UserX,
  Users,
  GraduationCap,
  ShieldCheck,
  CheckCircle2
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { apiClient } from '../api/apiClient';
import { FaceRegistrationModal } from '../components/FaceRegistrationModal';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import { AceternityPageBanner, AceternityStatTile } from '@/components/ui/aceternity-examguard';
import { Tabs as AceternityTabs } from '@/components/ui/tabs';

export default function FaceKyc() {
  const { user: currentUser, hasRole } = useAuth();
  const navigate = useNavigate();
  const isAdmin = hasRole('admin') || hasRole('superadmin') || hasRole('academic');

  const [students, setStudents] = useState<any[]>([]);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'STUDENT' | 'TEACHER'>('STUDENT');
  const [searchTerm, setSearchTerm] = useState('');
  const [kycFilter, setKycFilter] = useState<'ALL' | 'KYC_DONE' | 'KYC_PENDING'>('ALL');

  // Modal State
  const [selectedPerson, setSelectedPerson] = useState<any>(null);
  const [isFaceModalOpen, setIsFaceModalOpen] = useState(false);
  const [aiHealthy, setAiHealthy] = useState<boolean | null>(null);
  const [kycSummary, setKycSummary] = useState<string>('5/5 góc · Chính diện bắt buộc · Chống trùng');

  const fetchData = async () => {
    try {
      setLoading(true);
      const [resStudents, resTeachers, resHealth, resPublicCfg] = await Promise.all([
        apiClient.get('/students?limit=1000').catch(() => ({ data: { data: [] } })),
        apiClient.get('/teachers?limit=1000').catch(() => ({ data: { data: [] } })),
        apiClient.get('/face/health').catch(() => ({ data: { data: { healthy: false } } })),
        apiClient.get('/proctor/config/public').catch(() => ({ data: { config: null } })),
      ]);

      if (resStudents.data?.data) {
        setStudents(resStudents.data.data);
      }
      if (resTeachers.data?.data) {
        setTeachers(resTeachers.data.data);
      }
      const healthData = resHealth.data?.data;
      setAiHealthy(Boolean(healthData?.healthy ?? resHealth.data?.success));

      const cfg = resPublicCfg.data?.config;
      if (cfg) {
        const minAngles = Number(cfg.kycMinRequiredAngles || 5);
        const parts = [`Tối thiểu ${minAngles}/5 góc`];
        if (cfg.kycRequireStraightAngle !== false) parts.push('Bắt buộc Chính diện');
        if (cfg.kycRejectOcclusion !== false) parts.push('Chặn che mặt');
        if (cfg.kycPreventDuplicateFace !== false) parts.push('Chống trùng SV');
        setKycSummary(parts.join(' · '));
      }
    } catch (e: any) {
      console.error('Fetch error:', e);
      toast.error('Không thể tải dữ liệu danh sách người dùng');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAdmin) {
      fetchData();
    } else {
      setLoading(false);
    }
  }, [isAdmin]);

  // Filtered List (kept above conditional return to uphold Rules of Hooks)
  const targetList = activeTab === 'STUDENT' ? students : teachers;

  const filteredList = useMemo(() => {
    return targetList.filter((item) => {
      const isKyc = item.isFaceKyc || item.userId?.isFaceRegistered || (Array.isArray(item.faceEmbedding) && item.faceEmbedding.length > 0);
      if (kycFilter === 'KYC_DONE' && !isKyc) return false;
      if (kycFilter === 'KYC_PENDING' && isKyc) return false;

      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const code = (item.studentCode || item.teacherCode || '').toLowerCase();
        const name = (item.fullName || item.name || '').toLowerCase();
        const email = (item.email || '').toLowerCase();
        return code.includes(q) || name.includes(q) || email.includes(q);
      }
      return true;
    });
  }, [targetList, kycFilter, searchTerm]);

  // Thống kê
  const studentTotal = students.length;
  const studentKycCount = students.filter(s => s.isFaceKyc || s.userId?.isFaceRegistered || (Array.isArray(s.faceEmbedding) && s.faceEmbedding.length > 0)).length;
  const teacherTotal = teachers.length;
  const teacherKycCount = teachers.filter(t => t.isFaceKyc || t.userId?.isFaceRegistered || (Array.isArray(t.faceEmbedding) && t.faceEmbedding.length > 0)).length;

  // Nếu không phải Admin, chặn hoàn toàn giao diện và không cho xem danh sách sinh viên khác
  if (!isAdmin) {
    return (
      <div className="min-h-[65vh] flex flex-col items-center justify-center text-center p-8">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 shadow-xl">
          <div className="w-16 h-16 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto mb-4">
            <ShieldCheck className="w-8 h-8" />
          </div>
          <span className="px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/40">
            Giới hạn quyền truy cập
          </span>
          <h2 className="text-xl font-black text-slate-900 dark:text-white mt-3">
            Chỉ dành cho Quản trị viên
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 leading-relaxed font-medium">
            Sinh viên không được phép xem dữ liệu khuôn mặt của người khác. Việc đăng ký và xác minh chỉ thực hiện tại trang của <strong>Quản trị viên Khảo thí</strong>.
          </p>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="mt-6 w-full py-3 eg-btn-gradient text-white font-bold text-xs uppercase tracking-wider rounded-xl transition shadow-md cursor-pointer active:scale-95"
          >
            Quay lại trang chủ
          </button>
        </div>
      </div>
    );
  }

  const handleOpenKyc = (item: any) => {
    const isKyc = Boolean(item.isFaceKyc || item.userId?.isFaceRegistered || (Array.isArray(item.faceEmbedding) && item.faceEmbedding.length > 0));
    const linkedUserId =
      typeof item.userId === 'object' && item.userId?._id
        ? item.userId._id
        : typeof item.userId === 'string'
        ? item.userId
        : undefined;
    setSelectedPerson({
      _id: item._id,
      userId: linkedUserId,
      entityType: activeTab,
      fullName: item.fullName || item.name,
      email: item.email,
      department: activeTab === 'STUDENT' ? (item.class?.name || 'Sinh viên') : (item.department?.name || 'Giảng viên'),
      code: item.studentCode || item.teacherCode,
      isFaceRegistered: isKyc,
      isFaceKyc: isKyc,
    });
    setIsFaceModalOpen(true);
  };

  const handleSelfKyc = () => {
    if (!currentUser) return;
    const u = currentUser as any;
    const isKyc = Boolean(u.isFaceKyc || u.isFaceRegistered || u.facePhoto);
    const roleLabel =
      typeof u.role === 'string'
        ? u.role
        : (u.role?.displayName || u.role?.name || 'Cán bộ / Thí sinh');
    setSelectedPerson({
      _id: u._id || u.id,
      fullName: u.fullName || u.name,
      email: u.email,
      department: roleLabel,
      code: u.username || u.email,
      isFaceRegistered: isKyc,
      isFaceKyc: isKyc,
    });
    setIsFaceModalOpen(true);
  };

  return (
    <div className="space-y-6 font-sans">
      <div className="space-y-6">
        {/* Page Banner */}
        <AceternityPageBanner
          icon={<ScanFace className="w-6 h-6" />}
          title="Xác thực"
          highlight="khuôn mặt"
          description="Đăng ký và quản lý dữ liệu khuôn mặt bắt buộc cho thí sinh và giám thị."
          actions={
            <>
              <button
                type="button"
                onClick={handleSelfKyc}
                className="eg-btn-gradient px-4 py-2.5 rounded-xl text-xs font-bold text-white flex items-center gap-2 shadow-md cursor-pointer active:scale-95 transition"
              >
                <Camera className="w-4 h-4" />
                <span>Quét khuôn mặt ({currentUser?.fullName || 'Cá nhân'})</span>
              </button>
              <button
                type="button"
                aria-label="Làm mới danh sách xác thực khuôn mặt"
                onClick={fetchData}
                className="p-2.5 eg-glass-pill text-slate-600 dark:text-slate-300 rounded-xl transition cursor-pointer"
                title="Làm mới"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </>
          }
        />

        {/* 4 Stat Tiles */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <AceternityStatTile
            delay={0}
            label="Sinh viên đã xác thực"
            value={
              <span className="tabular-nums">
                {studentKycCount}{' '}
                <span className="text-xs font-medium text-slate-400">/ {studentTotal} SV</span>
              </span>
            }
            sublabel={
              <span className="tabular-nums" style={{ color: 'var(--color-electric)' }}>
                {studentTotal > 0 ? Math.round((studentKycCount / studentTotal) * 100) : 0}% hoàn thành
              </span>
            }
            icon={<GraduationCap className="w-5 h-5" />}
          />
          <AceternityStatTile
            delay={0.05}
            label="Giảng viên đã xác thực"
            value={
              <span className="tabular-nums">
                {teacherKycCount}{' '}
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">/ {teacherTotal} GV</span>
              </span>
            }
            sublabel={
              <span className="tabular-nums" style={{ color: 'var(--color-electric)' }}>
                {teacherTotal > 0 ? Math.round((teacherKycCount / teacherTotal) * 100) : 0}% hoàn thành
              </span>
            }
            icon={<ShieldCheck className="w-5 h-5" />}
          />
          <AceternityStatTile
            delay={0.1}
            label="Chưa xác thực"
            value={
              <span className="text-amber-600 dark:text-amber-400 tabular-nums">
                {(studentTotal - studentKycCount) + (teacherTotal - teacherKycCount)}{' '}
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">người</span>
              </span>
            }
            sublabel="Chờ quét khuôn mặt 5 góc"
            icon={<UserX className="w-5 h-5" />}
          />
          <AceternityStatTile
            delay={0.15}
            label="Dịch vụ nhận diện AI"
            value={
              aiHealthy === null ? (
                <span className="flex items-center gap-2 text-lg text-muted-token tabular-nums">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                  Đang kiểm tra...
                </span>
              ) : aiHealthy ? (
                <span className="flex items-center gap-2 text-lg text-emerald-700 dark:text-emerald-400 tabular-nums">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                  Trực tuyến · Cổng 8000
                </span>
              ) : (
                <span className="flex items-center gap-2 text-lg text-rose-700 dark:text-rose-400 tabular-nums">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                  Ngoại tuyến · Kiểm tra AI
                </span>
              )
            }
            sublabel={kycSummary || 'Nhận diện khuôn mặt eKYC'}
            icon={<ScanFace className="w-5 h-5" />}
          />
        </div>

        {/* Toolbar & Tabs */}
        <div className="eg-cyber-card flex flex-col md:flex-row md:items-center justify-between gap-4 rounded-2xl p-4">
          <AceternityTabs
            showContent={false}
            value={activeTab}
            onValueChange={(v) => setActiveTab(v as 'STUDENT' | 'TEACHER')}
            tabs={[
              { title: 'Sinh viên', value: 'STUDENT', icon: <GraduationCap className="w-4 h-4" />, badge: students.length },
              { title: 'Giảng viên', value: 'TEACHER', icon: <ShieldCheck className="w-4 h-4" />, badge: teachers.length },
            ]}
          />

          {/* Search box */}
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-3 pointer-events-none" />
            <input
              type="text"
              aria-label="Tìm kiếm theo mã định danh, họ tên hoặc email"
              placeholder={activeTab === 'STUDENT' ? "Tìm theo MSSV, họ tên, email..." : "Tìm theo Mã GV, họ tên, email..."}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl pl-9 pr-4 py-2 text-xs text-slate-900 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
            />
          </div>

          {/* Filter KYC Status */}
          <div className="flex items-center space-x-1 bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200/80 dark:border-slate-800 shrink-0">
            <button
              type="button"
              aria-pressed={kycFilter === 'ALL'}
              onClick={() => setKycFilter('ALL')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                kycFilter === 'ALL' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-bold shadow-xs' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Tất cả
            </button>
            <button
              type="button"
              aria-pressed={kycFilter === 'KYC_PENDING'}
              onClick={() => setKycFilter('KYC_PENDING')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer flex items-center space-x-1 ${
                kycFilter === 'KYC_PENDING' ? 'bg-amber-50 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 font-bold border border-amber-200 dark:border-amber-500/30' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <AlertCircle className="w-3.5 h-3.5" />
              <span>Chưa xác thực</span>
            </button>
            <button
              type="button"
              aria-pressed={kycFilter === 'KYC_DONE'}
              onClick={() => setKycFilter('KYC_DONE')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer flex items-center space-x-1 ${
                kycFilter === 'KYC_DONE' ? 'bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-200 dark:border-emerald-500/30' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <CheckCircle className="w-3.5 h-3.5" />
              <span>Đã xác thực</span>
            </button>
          </div>
        </div>

        {/* Bảng danh sách người dùng */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50/70 dark:bg-slate-950/80 border-b border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold uppercase tracking-wider">
                  <th className="py-3.5 px-4 w-14 text-center">STT</th>
                  <th className="py-3.5 px-4">Họ và Tên</th>
                  <th className="py-3.5 px-4">Mã Định Danh</th>
                  <th className="py-3.5 px-4">Đơn Vị / Lớp</th>
                  <th className="py-3.5 px-4">Trạng thái xác thực</th>
                  <th className="py-3.5 px-4 text-right">Thao Tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 text-slate-700 dark:text-slate-300">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-16 text-center text-slate-400">
                      <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-cyan-600 dark:text-cyan-400" />
                      <p>Đang tải dữ liệu hồ sơ...</p>
                    </td>
                  </tr>
                ) : filteredList.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-16 text-center text-slate-600 dark:text-slate-400">
                      <Users className="w-8 h-8 mx-auto mb-2 text-slate-500 dark:text-slate-400" />
                      <p className="font-semibold text-slate-700 dark:text-slate-300">Không tìm thấy bản ghi phù hợp</p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">Vui lòng thay đổi từ khóa hoặc bộ lọc tìm kiếm.</p>
                      {(searchTerm || kycFilter !== 'ALL') && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchTerm('');
                            setKycFilter('ALL');
                          }}
                          className="mt-3 px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          Xóa bộ lọc
                        </button>
                      )}
                    </td>
                  </tr>
                ) : (
                  filteredList.map((item, idx) => {
                    const isKyc = item.isFaceKyc || item.userId?.isFaceRegistered || (Array.isArray(item.faceEmbedding) && item.faceEmbedding.length > 0);
                    const code = item.studentCode || item.teacherCode || '---';
                    const name = item.fullName || item.name || '---';
                    const deptOrClass = activeTab === 'STUDENT' ? (item.class?.name || item.class?.code || 'Chưa phân lớp') : (item.department?.name || 'Bộ môn');

                    return (
                      <tr key={item._id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors group">
                        <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-600 dark:text-slate-400">{idx + 1}</td>
                        <td className="py-3 px-4">
                          <div className="flex items-center space-x-3">
                            <div className="w-8 h-8 rounded-xl bg-[var(--color-electric)]/15 border border-[var(--color-azure)]/30 flex items-center justify-center text-[var(--color-azure)] font-bold text-xs shrink-0 shadow-xs">
                              {name.charAt(0)}
                            </div>
                            <div>
                              <p className="font-bold text-slate-900 dark:text-white group-hover:text-[var(--color-azure)] transition-colors">{name}</p>
                              <p className="text-[11px] text-slate-600 dark:text-slate-400">{item.email}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono font-bold text-[var(--color-azure)] tabular-nums">{code}</td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{deptOrClass}</td>
                        <td className="py-3 px-4">
                          {isKyc ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/20">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Đã xác thực 5 góc</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-500/20">
                              <AlertCircle className="w-3.5 h-3.5" />
                              <span>Chưa xác thực</span>
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => handleOpenKyc(item)}
                            className={`inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer shadow-xs ${
                              isKyc
                                ? 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
                                : 'eg-btn-gradient text-white shadow-md'
                            }`}
                          >
                            <Camera className="w-3.5 h-3.5" />
                            <span>{isKyc ? 'Cập nhật khuôn mặt' : 'Đăng ký khuôn mặt'}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Modal Quét Face KYC */}
        {isFaceModalOpen && selectedPerson && (
          <FaceRegistrationModal
            isOpen={isFaceModalOpen}
            onClose={() => {
              setIsFaceModalOpen(false);
              setSelectedPerson(null);
            }}
            user={selectedPerson}
            onSuccess={(action) => {
              fetchData();
              if (action !== 'delete') {
                toast.success(`Đã hoàn tất đăng ký khuôn mặt cho ${selectedPerson.fullName}!`);
              }
            }}
          />
        )}
      </div>
    </div>
  );
}
