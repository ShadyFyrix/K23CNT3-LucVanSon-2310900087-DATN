import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  Search, UserPlus, ShieldCheck, Mail,
  Lock, Unlock, Key, Briefcase, Trash2, Edit2, Loader2, Shield,
  Users as UsersIcon, Phone, RotateCcw, LayoutGrid, List,
  CheckCircle, X, MapPin, ScanFace
} from 'lucide-react';
import { Modal } from '../components/Modal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { UserForm } from '../components/forms/UserForm';
import { FaceRegistrationModal } from '../components/FaceRegistrationModal';
import { apiClient } from '../api/apiClient';
import { toast } from 'react-hot-toast';
import { AceternityPageBanner, AceternityStatTile } from '../components/ui/aceternity-examguard';

// Helper để format avatar URL
const getAvatarUrl = (avatar?: string) => {
  if (!avatar) return '';
  if (avatar.startsWith('http://') || avatar.startsWith('https://') || avatar.startsWith('data:')) {
    return avatar;
  }
  if (avatar.startsWith('/')) {
    return avatar;
  }
  if (/^[0-9a-fA-F]{24}$/.test(avatar)) {
    return `/api/images/${avatar}`;
  }
  return `/uploads/${avatar}`;
};

// Component Avatar thông minh với icon mặc định và fallback khi lỗi
function UserAvatar({
  avatar,
  name,
  className = "w-14 h-14 rounded-2xl",
  iconSize = "w-6 h-6",
  status
}: {
  avatar?: string;
  name?: string;
  className?: string;
  iconSize?: string;
  status?: string;
}) {
  const [hasError, setHasError] = useState(false);
  const avatarUrl = getAvatarUrl(avatar);

  useEffect(() => {
    setHasError(false);
  }, [avatar]);

  return (
    <div className={`relative shrink-0 ${className}`}>
      {avatarUrl && !hasError ? (
        <img
          src={avatarUrl}
          alt={name || 'Avatar'}
          onError={() => setHasError(true)}
          className="w-full h-full object-cover"
          style={{ borderRadius: 'inherit' }}
        />
      ) : (
        <div
          className="w-full h-full flex items-center justify-center bg-gradient-to-br from-slate-100 via-slate-50 to-blue-50/70 dark:from-slate-800 dark:via-slate-800 dark:to-slate-750 border border-slate-200/80 dark:border-slate-700 text-slate-400 dark:text-slate-500 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors shadow-inner"
          style={{ borderRadius: 'inherit' }}
        >
          <UsersIcon className={`${iconSize} stroke-[1.8] text-slate-400 dark:text-slate-500`} />
        </div>
      )}
      {status && (
        <span
          className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-white dark:border-slate-900 ring-1 ring-slate-100 dark:ring-slate-800 shadow-xs ${
            status === 'active' ? 'bg-emerald-500' : 'bg-rose-500'
          }`}
          title={status === 'active' ? 'Đang hoạt động' : 'Đã khóa'}
        />
      )}
    </div>
  );
}

// Helper map màu sắc Role chuẩn theo SYSTEM_BLUEPRINT.md
const getRoleStyle = (roleName: string) => {
  const name = roleName?.toLowerCase() || '';
  if (name.includes('admin')) return 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-900/50';
  if (name.includes('academic') || name.includes('giáo vụ')) return 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-900/50';
  if (name.includes('inspector') || name.includes('thanh tra')) return 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-400 border-purple-200 dark:border-purple-900/50';
  if (name.includes('teacher') || name.includes('giảng viên')) return 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-900/50';
  if (name.includes('student') || name.includes('sinh viên')) return 'bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-400 border-teal-200 dark:border-teal-900/50';
  return 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700';
};

const getRoleViLabel = (roleName: string) => {
  const key = String(roleName || '').trim().toLowerCase();
  const map: Record<string, string> = {
    superadmin: 'Quản trị hệ thống',
    admin: 'Quản trị viên',
    academic: 'Giáo vụ',
    giao_vu: 'Giáo vụ',
    academic_staff: 'Giáo vụ',
    inspector: 'Thanh tra khảo thí',
    thanh_tra: 'Thanh tra khảo thí',
    teacher: 'Giảng viên',
    lecturer: 'Giảng viên',
    proctor: 'Giám thị',
    student: 'Sinh viên',
  };
  return map[key] || roleName;
};

const DEPT_MAP: Record<string, string> = {
  khao_thi: 'Phòng Khảo thí & ĐBCL',
  dao_tao: 'Phòng Quản lý Đào tạo',
  cntt: 'Khoa Công nghệ Thông tin',
  dien_tu: 'Khoa Điện - Điện tử',
  kinh_te: 'Khoa Kinh tế & Quản trị',
  ngoai_ngu: 'Khoa Ngoại ngữ',
  giang_vien: 'Tổ Giảng viên / Giám thị',
  sinh_vien: 'Khối Sinh viên / Thí sinh'
};

export default function Users() {
  const [users, setUsers] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<any>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);

  // Face Registration Modal State
  const [selectedUserForFace, setSelectedUserForFace] = useState<any>(null);
  const [isFaceModalOpen, setIsFaceModalOpen] = useState(false);
  const [faceAiStatus, setFaceAiStatus] = useState<{ healthy: boolean; status?: string; app_name?: string } | null>(null);

  // Filters & View State
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDept, setSelectedDept] = useState('all');
  const [selectedRole, setSelectedRole] = useState('all');
  const [selectedStatus, setSelectedStatus] = useState<'all' | 'active' | 'inactive'>('all');
  const [selectedFaceFilter, setSelectedFaceFilter] = useState<'all' | 'registered' | 'unregistered'>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // Kiểm tra sức khỏe Face AI Microservice
  const checkFaceAiHealth = useCallback(async () => {
    try {
      const res = await apiClient.get('/face/health');
      if (res.data?.success && res.data?.data) {
        setFaceAiStatus(res.data.data);
      } else {
        setFaceAiStatus({ healthy: false });
      }
    } catch {
      setFaceAiStatus({ healthy: false });
    }
  }, []);

  // Fetch dữ liệu người dùng & vai trò
  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      const [resUsers, resRoles] = await Promise.all([
        apiClient.get('/users'),
        apiClient.get('/roles')
      ]);

      if (resUsers.data.success) {
        setUsers(resUsers.data.data || []);
      }
      if (resRoles.data.success) {
        setRoles(resRoles.data.data || []);
      }
    } catch (error) {
      toast.error("Lỗi tải danh sách người dùng");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
    checkFaceAiHealth();
  }, [fetchData, checkFaceAiHealth]);

  // Xóa tài khoản
  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await apiClient.delete(`/users/${deleteTarget.id}`);
      if (res.data.success) {
        toast.success("Đã xóa tài khoản thành công");
        fetchData();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Không thể xóa tài khoản");
    } finally {
      setDeleteTarget(null);
    }
  };

  // Khóa / Mở khóa tài khoản
  const toggleStatus = async (user: any) => {
    const newStatus = user.status === 'active' ? 'inactive' : 'active';
    try {
      const res = await apiClient.put(`/users/${user._id}`, { status: newStatus });
      if (res.data.success) {
        toast.success(`Đã ${newStatus === 'active' ? 'mở khóa' : 'tạm khóa'} tài khoản ${user.fullName}`);
        fetchData();
      }
    } catch (err) {
      toast.error("Lỗi cập nhật trạng thái");
    }
  };

  // Lấy danh sách tên vai trò
  const getUserRolesList = (user: any) => {
    if (user.roles && Array.isArray(user.roles) && user.roles.length > 0) {
      return user.roles.map((r: any) => (typeof r === 'object' ? r.name : r)).filter(Boolean);
    }
    const singleRole = typeof user.role === 'object' ? user.role?.name : user.role;
    return singleRole ? [singleRole] : ['Chưa gán vai trò'];
  };

  // Lọc người dùng theo các điều kiện
  const filteredUsers = useMemo(() => {
    return users.filter(user => {
      if (searchTerm.trim()) {
        const query = searchTerm.toLowerCase().trim();
        const matchName = user.fullName?.toLowerCase().includes(query);
        const matchEmail = user.email?.toLowerCase().includes(query);
        const matchPhone = user.phone?.toLowerCase().includes(query);
        if (!matchName && !matchEmail && !matchPhone) return false;
      }

      if (selectedDept !== 'all') {
        if (user.department !== selectedDept) return false;
      }

      if (selectedStatus !== 'all') {
        if (selectedStatus === 'inactive') {
          if (user.status === 'active') return false;
        } else if (user.status !== selectedStatus) {
          return false;
        }
      }

      if (selectedRole !== 'all') {
        const roleNames = getUserRolesList(user);
        const hasRole = roleNames.some((r: string) => r.toLowerCase() === selectedRole.toLowerCase());
        if (!hasRole) return false;
      }

      if (selectedFaceFilter === 'registered') {
        if (!user.isFaceRegistered && !user.facePhoto) return false;
      } else if (selectedFaceFilter === 'unregistered') {
        if (user.isFaceRegistered || user.facePhoto) return false;
      }

      return true;
    });
  }, [users, searchTerm, selectedDept, selectedStatus, selectedRole, selectedFaceFilter]);

  // Thống kê nhanh
  const stats = useMemo(() => {
    const total = users.length;
    const active = users.filter(u => u.status === 'active').length;
    const inactive = users.filter(u => u.status === 'inactive' || u.status === 'locked').length;
    const faceCount = users.filter(u => u.isFaceRegistered || u.facePhoto).length;
    const adminCount = users.filter(u => {
      const rolesList = getUserRolesList(u);
      return rolesList.some((r: string) => r.toLowerCase().includes('admin') || r.toLowerCase().includes('director'));
    }).length;
    return { total, active, inactive, faceCount, adminCount };
  }, [users]);

  const resetFilters = () => {
    setSearchTerm('');
    setSelectedDept('all');
    setSelectedRole('all');
    setSelectedStatus('all');
    setSelectedFaceFilter('all');
  };

  const containerVariants = {
    hidden: { opacity: 0 },
    show: {
      opacity: 1,
      transition: { staggerChildren: 0.04 }
    }
  };

  const itemVariants = {
    hidden: { opacity: 0, y: 16 },
    show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: [0.16, 1, 0.3, 1] as const } }
  };

  return (
    <motion.div
      variants={containerVariants}
      initial="hidden"
      animate="show"
      className="space-y-6 max-w-[1600px] mx-auto pb-16 font-sans"
    >
      {/* ── 1. BENTO HERO HEADER STAGE ────────────────────────── */}
      <AceternityPageBanner
        title="Tài khoản"
        description="Quản lý nhân sự, vai trò truy cập và trạng thái xác thực khuôn mặt."
        icon={<ShieldCheck className="w-3.5 h-3.5 text-[var(--color-azure)]" />}
        actions={
          <div className="flex items-center gap-3 flex-wrap">
            {/* Trạng thái dịch vụ khuôn mặt */}
            <div
              className={`rounded-full border px-3.5 py-1.5 text-xs font-bold flex items-center gap-2 ${
                faceAiStatus?.healthy
                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-300'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${faceAiStatus?.healthy ? 'bg-emerald-500' : 'bg-rose-500'}`} />
              <span className="font-mono text-[11px]">{faceAiStatus?.healthy ? 'Dịch vụ khuôn mặt: Sẵn sàng' : 'Dịch vụ khuôn mặt: Ngắt kết nối'}</span>
            </div>

            <Link
              to="/face-kyc"
              className="eg-glass-pill px-4 py-2 flex items-center gap-2 text-xs font-bold cursor-pointer active:scale-95 shadow-xs"
              title="Mở trang xác thực khuôn mặt"
            >
              <ScanFace className="w-3.5 h-3.5 text-[var(--color-azure)]" />
              <span>Xác thực khuôn mặt</span>
            </Link>

            <button
              type="button"
              onClick={() => { fetchData(); checkFaceAiHealth(); }}
              disabled={loading}
              aria-label="Làm mới danh sách người dùng"
              className="p-2 eg-glass-pill rounded-full transition-all disabled:opacity-50 cursor-pointer text-[var(--color-azure)]"
              title="Làm mới dữ liệu"
            >
              <RotateCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => { setSelectedUser(null); setIsModalOpen(true); }}
              className="eg-btn-gradient px-5 py-2.5 flex items-center gap-2 text-xs font-bold cursor-pointer active:scale-95 shadow-md"
            >
              <UserPlus className="w-4 h-4 stroke-[3]" />
              <span>Tạo tài khoản mới</span>
            </button>
          </div>
        }
      />

      {/* ── 2. KPI METRICS THỐNG KÊ ────────────────────────────────── */}
      <motion.div variants={itemVariants} className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <AceternityStatTile
          label="Tổng nhân sự"
          value={stats.total}
          icon={<UsersIcon className="w-5 h-5" />}
        />
        <AceternityStatTile
          label="Đang hoạt động"
          value={<span className="text-emerald-600 dark:text-emerald-400">{stats.active}</span>}
          icon={<CheckCircle className="w-5 h-5 text-emerald-500" />}
        />
        <AceternityStatTile
          label="Đang tạm khóa"
          value={<span className="text-rose-600 dark:text-rose-400">{stats.inactive}</span>}
          icon={<Lock className="w-5 h-5 text-rose-500" />}
        />
        <AceternityStatTile
          label="Quản trị & Lãnh đạo"
          value={stats.adminCount}
          icon={<ShieldCheck className="w-5 h-5" />}
        />
      </motion.div>

      {/* ── BỘ LỌC & TÌM KIẾM ──────────────────────────────────── */}
      <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-3">
        <h2 className="text-sm font-bold text-slate-800 dark:text-slate-100">
          Danh sách tài khoản người dùng
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          {/* Ô tìm kiếm */}
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              type="text"
              aria-label="Tìm tài khoản theo họ tên, email hoặc số điện thoại"
              placeholder="Tìm theo họ tên, email hoặc số điện thoại..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl pr-9 py-2.5 text-base sm:text-sm font-medium text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 focus:bg-white dark:focus:bg-slate-850 outline-none transition-all placeholder-slate-400 dark:placeholder-slate-500"
              style={{ paddingLeft: '2.6rem' }}
            />
            {searchTerm && (
              <button
                type="button"
                aria-label="Xóa từ khóa tìm kiếm"
                onClick={() => setSearchTerm('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Lọc phòng ban */}
          <select
            aria-label="Lọc theo phòng ban"
            value={selectedDept}
            onChange={(e) => setSelectedDept(e.target.value)}
            className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-base sm:text-xs font-bold text-slate-700 dark:text-slate-200 outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
          >
            <option value="all">Tất cả phòng ban</option>
            {Object.entries(DEPT_MAP).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>

          {/* Lọc vai trò */}
          <select
            aria-label="Lọc theo vai trò"
            value={selectedRole}
            onChange={(e) => setSelectedRole(e.target.value)}
            className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-base sm:text-xs font-bold text-slate-700 dark:text-slate-200 outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
          >
            <option value="all">Tất cả vai trò</option>
            {roles.map(r => (
              <option key={r._id} value={r.name}>{r.name}</option>
            ))}
          </select>

          {/* Lọc khuôn mặt */}
          <select
            aria-label="Lọc theo trạng thái khuôn mặt"
            value={selectedFaceFilter}
            onChange={(e) => setSelectedFaceFilter(e.target.value as any)}
            className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-base sm:text-xs font-bold text-slate-700 dark:text-slate-200 outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
          >
            <option value="all">Khuôn mặt: Tất cả ({users.length})</option>
            <option value="registered">Đã đăng ký ({stats.faceCount})</option>
            <option value="unregistered">Chưa đăng ký ({users.length - stats.faceCount})</option>
          </select>

          {/* Lọc trạng thái */}
          <div className="bg-slate-100 dark:bg-slate-800 p-1 rounded-xl flex items-center shrink-0 border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              aria-pressed={selectedStatus === 'all'}
              onClick={() => setSelectedStatus('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                selectedStatus === 'all'
                  ? 'bg-white dark:bg-slate-900 text-slate-800 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
            >
              Tất cả
            </button>
            <button
              type="button"
              aria-pressed={selectedStatus === 'active'}
              onClick={() => setSelectedStatus('active')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                selectedStatus === 'active'
                  ? 'eg-btn-gradient text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
            >
              Hoạt động
            </button>
            <button
              type="button"
              aria-pressed={selectedStatus === 'inactive'}
              onClick={() => setSelectedStatus('inactive')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                selectedStatus === 'inactive'
                  ? 'bg-rose-500 text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
            >
              Đã khóa
            </button>
          </div>

          {/* Chuyển đổi View Mode */}
          <div className="bg-slate-100 dark:bg-slate-800 p-1 rounded-xl flex items-center shrink-0 border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              aria-label="Xem dạng thẻ"
              aria-pressed={viewMode === 'grid'}
              onClick={() => setViewMode('grid')}
              className={`p-2 rounded-lg transition-all cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
              title="Xem dạng thẻ"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Xem dạng bảng"
              aria-pressed={viewMode === 'list'}
              onClick={() => setViewMode('list')}
              className={`p-2 rounded-lg transition-all cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
              title="Xem dạng bảng"
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Thông tin số lượng kết quả */}
        {(searchTerm || selectedDept !== 'all' || selectedRole !== 'all' || selectedStatus !== 'all' || selectedFaceFilter !== 'all') && (
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
            <span>
              Tìm thấy <strong className="text-slate-800 dark:text-slate-200 font-bold tabular-nums">{filteredUsers.length}</strong> kết quả phù hợp
            </span>
            <button
              type="button"
              onClick={resetFilters}
              className="text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 font-bold hover:underline cursor-pointer"
            >
              Xóa bộ lọc
            </button>
          </div>
        )}
      </div>

      {/* ── NỘI DUNG CHÍNH (GRID HOẶC TABLE) ─────────────────────── */}
      {loading ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-16 border border-slate-200/80 dark:border-slate-800 shadow-xs flex flex-col items-center justify-center gap-3">
          <Loader2 className="w-10 h-10 animate-spin text-blue-600 dark:text-blue-400" />
          <p className="text-slate-500 dark:text-slate-400 text-sm font-medium">Đang tải danh sách người dùng...</p>
        </div>
      ) : filteredUsers.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-16 border border-slate-200/80 dark:border-slate-800 shadow-xs text-center space-y-4">
          <div className="w-16 h-16 rounded-2xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto border border-blue-100 dark:border-blue-900/50">
            <UsersIcon className="w-8 h-8" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-800 dark:text-white">Không tìm thấy tài khoản nào</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Thử thay đổi từ khóa tìm kiếm hoặc đặt lại các bộ lọc trạng thái, phòng ban.
            </p>
          </div>
          {(searchTerm || selectedDept !== 'all' || selectedRole !== 'all' || selectedStatus !== 'all' || selectedFaceFilter !== 'all') && (
            <button
              type="button"
              onClick={resetFilters}
              className="px-4 py-2 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/40 text-blue-600 dark:text-blue-400 rounded-xl text-xs font-bold transition-colors cursor-pointer border border-blue-200 dark:border-blue-800"
            >
              Đặt lại toàn bộ lọc
            </button>
          )}
        </div>
      ) : (
        <>
          {/* VIEW DẠNG GRID */}
          {viewMode === 'grid' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredUsers.map((user: any) => {
                const userRolesList = getUserRolesList(user);
                return (
                  <div
                    key={user._id}
                    className="bg-white dark:bg-slate-900 rounded-2xl shadow-xs border border-slate-200/80 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-700 hover:shadow-xl transition-all duration-200 flex flex-col justify-between group overflow-hidden"
                  >
                    <div className="p-6 space-y-5">
                      {/* Top Header Card: Avatar + Tên + Hành động nhanh */}
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <UserAvatar
                              avatar={user.avatar}
                              name={user.fullName}
                              status={user.status}
                              className="w-12 h-12 rounded-2xl shadow-sm border border-slate-200/70 dark:border-slate-700 shrink-0"
                              iconSize="w-5 h-5"
                            />
                            <div className="min-w-0">
                              <h3
                                title={user.fullName || 'Chưa đặt tên'}
                                className="font-black text-slate-900 dark:text-white text-base leading-snug line-clamp-1 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors"
                              >
                                {user.fullName || 'Chưa đặt tên'}
                              </h3>
                              {user.phone && (
                                <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5">
                                  <Phone className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                                  <span>{user.phone}</span>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Nút Edit & Delete */}
                          <div className="flex items-center gap-1 shrink-0 opacity-80 group-hover:opacity-100 transition-opacity">
                            <button
                              type="button"
                              onClick={() => { setSelectedUser(user); setIsModalOpen(true); }}
                              aria-label={`Chỉnh sửa tài khoản ${user.fullName}`}
                              className="p-2 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-xl transition-colors cursor-pointer"
                              title="Chỉnh sửa tài khoản"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget({ id: user._id, name: user.fullName })}
                              aria-label={`Xóa tài khoản ${user.fullName}`}
                              className="p-2 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition-colors cursor-pointer"
                              title="Xóa tài khoản"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        <div
                          title={user.email}
                          className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 font-medium break-all"
                        >
                          <Mail className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                          <span>{user.email}</span>
                        </div>
                      </div>

                      {/* Các vai trò */}
                      <div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-black uppercase tracking-wider mb-1.5 flex items-center gap-1">
                          <Shield className="w-3 h-3 text-blue-500 dark:text-blue-400" />
                          Vai trò ({userRolesList.length})
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {userRolesList.map((rName: string, i: number) => (
                            <span
                              key={i}
                              title={getRoleViLabel(rName)}
                              className={`px-2.5 py-1 rounded-lg border text-[11px] font-black tracking-wider shadow-2xs ${getRoleStyle(rName)}`}
                            >
                              {getRoleViLabel(rName)}
                            </span>
                          ))}
                        </div>
                      </div>

                      {/* Thông tin phòng ban & Trạng thái */}
                      <div className="grid grid-cols-2 gap-2.5 pt-1">
                        <div className="bg-slate-50 dark:bg-slate-800/40 p-3 rounded-xl border border-slate-100 dark:border-slate-800">
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider mb-0.5 flex items-center gap-1">
                            <Briefcase className="w-3 h-3 text-slate-500 dark:text-slate-400" /> Bộ phận
                          </p>
                          <p
                            title={DEPT_MAP[user.department] || user.department || 'Chưa chọn'}
                            className="text-xs font-bold text-slate-700 dark:text-slate-200 truncate"
                          >
                            {DEPT_MAP[user.department] || user.department || 'Chưa chọn'}
                          </p>
                        </div>
                        <div className="bg-slate-50 dark:bg-slate-800/40 p-3 rounded-xl border border-slate-100 dark:border-slate-800">
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider mb-0.5">
                            Trạng thái
                          </p>
                          <span className={`inline-flex items-center gap-1 text-[11px] font-black ${
                            user.status === 'active' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                          }`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${user.status === 'active' ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                            {user.status === 'active' ? 'HOẠT ĐỘNG' : 'ĐÃ KHÓA'}
                          </span>
                        </div>
                      </div>

                      {/* Đăng ký khuôn mặt */}
                      <div className="bg-slate-50/80 dark:bg-slate-800/40 p-3 rounded-2xl border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                            user.isFaceRegistered || user.facePhoto
                              ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800'
                              : 'bg-slate-200/80 dark:bg-slate-700 text-slate-500 dark:text-slate-400 border border-slate-300/60 dark:border-slate-600'
                          }`}>
                            <ScanFace className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider mb-0.5 leading-none">
                              Khuôn mặt
                            </p>
                            <p
                              title={user.isFaceRegistered || user.facePhoto ? 'Đã đăng ký' : 'Chưa đăng ký'}
                              className="text-xs font-black truncate"
                            >
                              {user.isFaceRegistered || user.facePhoto ? (
                                <span className="text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                                  <CheckCircle className="w-3 h-3 text-emerald-700 dark:text-emerald-400 inline" /> Đã đăng ký
                                </span>
                              ) : (
                                <span className="text-slate-600 dark:text-slate-400 font-semibold">Chưa đăng ký</span>
                              )}
                            </p>
                          </div>
                        </div>

                        {user.isFaceRegistered || user.facePhoto ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => { setSelectedUserForFace(user); setIsFaceModalOpen(true); }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 rounded-xl text-xs font-bold transition-all shadow-2xs cursor-pointer"
                              title="Đăng ký lại khuôn mặt cho tài khoản này"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Đăng ký lại
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => { setSelectedUserForFace(user); setIsFaceModalOpen(true); }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer shrink-0"
                            title="Đăng ký nhận diện khuôn mặt"
                          >
                            <ScanFace className="w-3.5 h-3.5" />
                            Đăng ký khuôn mặt
                          </button>
                        )}
                      </div>

                      {/* Quê quán / Năm sinh nếu có */}
                      {(user.hometown || user.yearOfBirth) && (
                        <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 font-medium pt-0.5">
                          {user.hometown && (
                            <span className="flex items-center gap-1 truncate">
                              <MapPin className="w-3 h-3 shrink-0" /> {user.hometown}
                            </span>
                          )}
                          {user.yearOfBirth && (
                            <span>Sinh năm {user.yearOfBirth}</span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Bottom Actions Bar */}
                    <div className="bg-slate-50/70 dark:bg-slate-800/60 px-5 py-3.5 flex items-center gap-2.5 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => toggleStatus(user)}
                        className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                          user.status === 'active'
                            ? 'bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/50 hover:bg-rose-50 dark:hover:bg-rose-950/40 shadow-2xs'
                            : 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-xs'
                        }`}
                      >
                        {user.status === 'active' ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                        {user.status === 'active' ? 'Khóa' : 'Mở khóa'}
                      </button>

                      <button
                        type="button"
                        onClick={() => { setSelectedUser(user); setIsModalOpen(true); }}
                        className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-600 dark:hover:text-blue-400 transition-all shadow-2xs cursor-pointer"
                      >
                        <Key className="w-3.5 h-3.5 text-amber-500" /> Sửa / Đổi MK
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* VIEW DẠNG TABLE */
            <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xs border border-slate-200/80 dark:border-slate-800 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50/80 dark:bg-slate-800/60 border-b border-slate-200/80 dark:border-slate-800">
                      <th className="px-6 py-4 text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider">Nhân sự</th>
                      <th className="px-6 py-4 text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider">Liên hệ</th>
                      <th className="px-6 py-4 text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider">Các vai trò</th>
                      <th className="px-6 py-4 text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider">Phòng ban</th>
                      <th className="px-6 py-4 text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider">Khuôn mặt</th>
                      <th className="px-6 py-4 text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider">Trạng thái</th>
                      <th className="px-6 py-4 text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredUsers.map((user: any) => {
                      const userRolesList = getUserRolesList(user);
                      const isFaceDone = Boolean(user.isFaceRegistered || user.facePhoto);
                      return (
                        <tr key={user._id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors group">
                          {/* Cột Nhân sự: Avatar + Tên */}
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-3.5">
                              <UserAvatar
                                avatar={user.avatar}
                                name={user.fullName}
                                status={user.status}
                                className="w-11 h-11 rounded-xl shadow-2xs border border-slate-200/60 dark:border-slate-700"
                                iconSize="w-5 h-5"
                              />
                              <div>
                                <p title={user.fullName || 'Chưa đặt tên'} className="font-bold text-slate-900 dark:text-white text-sm leading-tight group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                                  {user.fullName || 'Chưa đặt tên'}
                                </p>
                                <p title={user.email} className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5 break-all">{user.email}</p>
                              </div>
                            </div>
                          </td>

                          {/* Cột Liên hệ */}
                          <td className="px-6 py-4 text-xs font-medium text-slate-600 dark:text-slate-300">
                            {user.phone ? (
                              <span className="flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-200">
                                <Phone className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                                {user.phone}
                              </span>
                            ) : (
                              <span className="text-slate-500 dark:text-slate-400 italic">Chưa có SĐT</span>
                            )}
                          </td>

                          {/* Cột Các vai trò */}
                          <td className="px-6 py-4">
                            <div className="flex flex-wrap gap-1">
                              {userRolesList.map((rName: string, i: number) => (
                                <span
                                  key={i}
                                  className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-black uppercase tracking-wider ${getRoleStyle(rName)}`}
                                >
                                  {rName}
                                </span>
                              ))}
                            </div>
                          </td>

                          {/* Cột Phòng ban */}
                          <td className="px-6 py-4 text-xs font-bold text-slate-700 dark:text-slate-200">
                            <span className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                              {DEPT_MAP[user.department] || user.department || 'Chưa chọn'}
                            </span>
                          </td>

                          {/* Cột Nhận diện Khuôn mặt */}
                          <td className="px-6 py-4">
                            {isFaceDone ? (
                              <div className="flex items-center gap-2">
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-black bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                                  <CheckCircle className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                  Đã đăng ký
                                </span>
                                <button
                                  type="button"
                                  onClick={() => { setSelectedUserForFace(user); setIsFaceModalOpen(true); }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 border border-slate-200 dark:border-slate-700 hover:border-emerald-200 rounded-lg text-xs font-bold transition-all cursor-pointer"
                                  title="Đăng ký lại khuôn mặt"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Đăng ký lại
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => { setSelectedUserForFace(user); setIsFaceModalOpen(true); }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-teal-50 dark:bg-teal-950/40 hover:bg-teal-600 text-teal-700 dark:text-teal-300 hover:text-white border border-teal-200 dark:border-teal-800 hover:border-teal-600 rounded-xl text-xs font-bold transition-all cursor-pointer shadow-2xs"
                                title="Đăng ký nhận diện khuôn mặt"
                              >
                                <ScanFace className="w-3.5 h-3.5" />
                                Đăng ký khuôn mặt
                              </button>
                            )}
                          </td>

                          {/* Cột Trạng thái */}
                          <td className="px-6 py-4">
                            <span className={`inline-flex items-center gap-1.5 text-[11px] font-black px-2.5 py-1 rounded-md border ${
                              user.status === 'active'
                                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800'
                                : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-800'
                            }`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${user.status === 'active' ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                              {user.status === 'active' ? 'HOẠT ĐỘNG' : 'ĐÃ KHÓA'}
                            </span>
                          </td>

                          {/* Cột Thao tác */}
                          <td className="px-6 py-4">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => toggleStatus(user)}
                                aria-label={user.status === 'active' ? `Khóa tài khoản ${user.fullName}` : `Mở khóa tài khoản ${user.fullName}`}
                                title={user.status === 'active' ? 'Khóa tài khoản' : 'Mở khóa tài khoản'}
                                className={`p-2 rounded-xl transition-all cursor-pointer ${
                                  user.status === 'active'
                                    ? 'text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                                    : 'text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                                }`}
                              >
                                {user.status === 'active' ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => { setSelectedUser(user); setIsModalOpen(true); }}
                                aria-label={`Chỉnh sửa và đổi mật khẩu ${user.fullName}`}
                                title="Chỉnh sửa & Đổi mật khẩu"
                                className="p-2 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-xl transition-colors cursor-pointer"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget({ id: user._id, name: user.fullName })}
                                aria-label={`Xóa tài khoản ${user.fullName}`}
                                title="Xóa tài khoản"
                                className="p-2 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* ── MODAL TẠO & CẬP NHẬT TÀI KHOẢN ───────────────────────── */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => { setIsModalOpen(false); setSelectedUser(null); }}
        title={selectedUser ? `Cập nhật tài khoản: ${selectedUser.fullName}` : "Tạo tài khoản nhân viên mới"}
      >
        <UserForm
          initialData={selectedUser}
          roles={roles}
          onSuccess={() => { setIsModalOpen(false); fetchData(); }}
          onCancel={() => { setIsModalOpen(false); setSelectedUser(null); }}
        />
      </Modal>

      {/* ── MODAL ĐĂNG KÝ KHUÔN MẶT ───────────────────────────────── */}
      {isFaceModalOpen && (
        <FaceRegistrationModal
          isOpen={isFaceModalOpen}
          onClose={() => { setIsFaceModalOpen(false); setSelectedUserForFace(null); }}
          user={selectedUserForFace}
          onSuccess={() => fetchData()}
        />
      )}

      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        variant="danger"
        title="Xác nhận xóa tài khoản"
        description={`Xác nhận xóa tài khoản "${deleteTarget?.name || 'này'}"? Hành động này không thể hoàn tác.`}
        confirmLabel="Xóa tài khoản"
        cancelLabel="Hủy"
      />
    </motion.div>
  );
}