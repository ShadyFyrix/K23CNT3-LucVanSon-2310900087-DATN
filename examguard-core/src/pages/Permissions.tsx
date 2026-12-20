import React, { useState, useEffect, useCallback } from 'react';
import { motion } from 'motion/react';
import {
  Shield,
  ShieldCheck,
  Plus,
  Search,
  Check,
  UserCog,
  Info,
  Loader2,
  Save,
  Users,
  ShieldAlert
} from 'lucide-react';
import { apiClient } from '../api/apiClient';
import { toast } from 'react-hot-toast';
import { PERMISSION_GROUPS, PERMISSIONS } from '../constants/permissions';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { AceternityPageBanner } from '../components/ui/aceternity-examguard';
import { Modal } from '../components/Modal';
import { ConfirmDialog } from '../components/ConfirmDialog';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export default function Permissions() {
  const [roles, setRoles] = useState<any[]>([]);
  const [selectedRole, setSelectedRole] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [isAddRoleModalOpen, setIsAddRoleModalOpen] = useState(false);
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleDesc, setNewRoleDesc] = useState('');
  const [addingRole, setAddingRole] = useState(false);

  // 1. Tải danh sách vai trò từ Server
  const fetchRoles = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiClient.get('/roles');
      if (res.data.success) {
        const BLUEPRINT_ROLES = ['admin', 'academic', 'teacher', 'student'];
        const rawList = res.data.data || [];
        const rolesList = rawList.filter((r: any) =>
          BLUEPRINT_ROLES.includes(String(r.name).toLowerCase().trim())
        );
        setRoles(rolesList);

        setSelectedRole((prev: any) => {
          if (!prev && rolesList.length > 0) {
            return rolesList[0];
          }
          if (prev) {
            const updated = rolesList.find((r: any) => r._id === prev._id);
            return updated || prev;
          }
          return null;
        });
      }
    } catch (error: any) {
      toast.error("Không thể tải danh sách vai trò");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRoles();
  }, [fetchRoles]);

  // 2. Logic Bật/Tắt quyền
  const handleTogglePermission = (permId: string) => {
    // Không cho sửa Admin tối cao hoặc các quyền 'all'
    if (selectedRole?.permissions.includes('all') || selectedRole?.name?.toLowerCase() === 'admin') {
      toast.error("Vai trò quản trị tối cao có toàn quyền hệ thống");
      return;
    }

    if (permId === PERMISSIONS?.SYLLABUS?.MANAGE) {
      toast.error("Chỉ Quản trị viên mới có quyền chỉnh sửa Khung chương trình");
      return;
    }

    const currentPerms = [...selectedRole.permissions];
    const index = currentPerms.indexOf(permId);

    if (index > -1) {
      currentPerms.splice(index, 1);
    } else {
      currentPerms.push(permId);
    }

    setSelectedRole({ ...selectedRole, permissions: currentPerms });
  };

  // Logic Chọn/Bỏ chọn nhanh cho toàn bộ nhóm quyền
  const handleToggleGroupPermissions = (groupPermIds: string[], selectAll: boolean) => {
    if (selectedRole?.permissions.includes('all') || selectedRole?.name?.toLowerCase() === 'admin') {
      toast.error("Vai trò quản trị tối cao có toàn quyền hệ thống");
      return;
    }

    let updatedPerms = [...selectedRole.permissions];

    if (selectAll) {
      groupPermIds.forEach(id => {
        // Chỉ duy nhất Admin được Syllabus.MANAGE
        if (id === PERMISSIONS?.SYLLABUS?.MANAGE && selectedRole?.name?.toLowerCase() !== 'admin') {
          return;
        }
        if (!updatedPerms.includes(id)) {
          updatedPerms.push(id);
        }
      });
      toast.success("Đã chọn tất cả quyền trong nhóm");
    } else {
      updatedPerms = updatedPerms.filter(id => !groupPermIds.includes(id));
      toast.success("Đã bỏ chọn các quyền trong nhóm");
    }

    setSelectedRole({ ...selectedRole, permissions: updatedPerms });
  };

  const isGroupAllSelected = (groupPerms: any[]) => {
    if (!selectedRole) return false;
    return groupPerms.every(p => selectedRole.permissions.includes(p.id));
  };

  // 3. Lưu thay đổi xuống Database
  const handleSave = async () => {
    if (!selectedRole) return;

    const payload = {
      id: selectedRole._id,
      name: selectedRole.name,
      description: selectedRole.description,
      permissions: selectedRole.permissions
    };

    setSaving(true);
    try {
      const res = await apiClient.post('/roles', payload);
      if (res.data.success) {
        toast.success("Đã cập nhật quyền hạn thành công!");
        fetchRoles();
      } else {
        toast.error(res.data.message || "Lỗi lưu cấu hình");
      }
    } catch (error: any) {
      const errorMsg = error.response?.data?.message || "Không thể kết nối đến máy chủ";
      toast.error(errorMsg);
    } finally {
      setSaving(false);
    }
  };

  // 4. Xóa Vai trò
  const handleConfirmDeleteRole = async () => {
    if (!selectedRole) return;
    if (selectedRole.isSystem || selectedRole.name?.toLowerCase() === 'admin') {
      toast.error("Không thể xóa vai trò hệ thống!");
      setIsDeleteConfirmOpen(false);
      return;
    }

    try {
      const res = await apiClient.delete(`/roles/${selectedRole._id}`);
      if (res.data.success) {
        toast.success("Đã xóa vai trò");
        setSelectedRole(null);
        fetchRoles();
      }
    } catch (error) {
      toast.error("Lỗi khi xóa vai trò");
    } finally {
      setIsDeleteConfirmOpen(false);
    }
  };

  // 5. Thêm vai trò mới
  const handleSubmitNewRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoleName.trim()) return;

    try {
      setAddingRole(true);
      const res = await apiClient.post('/roles', {
        name: newRoleName.trim(),
        permissions: [],
        description: newRoleDesc.trim() || "Vai trò mới được tạo"
      });
      if (res.data.success) {
        toast.success("Đã thêm vai trò mới");
        setIsAddRoleModalOpen(false);
        setNewRoleName('');
        setNewRoleDesc('');
        fetchRoles();
      }
    } catch (error) {
      toast.error("Vai trò đã tồn tại hoặc thao tác chưa thể hoàn tất.");
    } finally {
      setAddingRole(false);
    }
  };

  const containerVariants = {
    hidden: { opacity: 0 },
    show: {
      opacity: 1,
      transition: { staggerChildren: 0.04 }
    }
  };

  return (
    <motion.div
      variants={containerVariants}
      initial="hidden"
      animate="show"
      className="space-y-6 max-w-7xl mx-auto pb-16 font-sans"
    >
      {/* ─── 1. BENTO HERO HEADER STAGE ─── */}
      <AceternityPageBanner
        title="Phân quyền"
        description="Thiết lập vai trò và quyền truy cập từng chức năng."
        icon={<ShieldCheck className="w-3.5 h-3.5 text-[var(--color-azure)]" />}
        actions={
          <button
            type="button"
            onClick={() => setIsAddRoleModalOpen(true)}
            className="eg-btn-gradient px-5 py-2.5 flex items-center gap-2 text-xs font-bold cursor-pointer active:scale-95 shadow-md"
          >
            <Plus className="w-4 h-4 stroke-[3]" />
            <span>Tạo vai trò mới</span>
          </button>
        }
      />

      {/* ─── 2. MAIN CONTAINER ─── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* LEFT COLUMN: ROLES LIST */}
        <div className="lg:col-span-4 space-y-4">
          <div className="relative rounded-full">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              type="text"
              aria-label="Tìm nhanh vai trò"
              placeholder="Tìm nhanh vai trò..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-white/95 dark:bg-[var(--color-paper-2)] pr-4 py-2.5 rounded-full border border-slate-200/80 dark:border-white/10 shadow-sm text-base sm:text-xs font-bold text-slate-900 dark:text-white outline-none placeholder:text-slate-400 focus:border-[var(--color-azure)] transition-all"
              style={{ paddingLeft: '2.6rem' }}
            />
          </div>

          <div className="space-y-3">
            {loading && roles.length === 0 ? (
              <div className="eg-cyber-card p-12 text-center flex flex-col items-center justify-center">
                <Loader2 className="animate-spin text-[var(--color-azure)] w-8 h-8" />
                <span className="text-slate-500 dark:text-slate-400 text-xs mt-3 font-medium">Đang tải danh sách vai trò...</span>
              </div>
            ) : (
              roles.filter(r => r.name.toLowerCase().includes(searchTerm.toLowerCase())).map((role) => {
                const isActive = selectedRole?._id === role._id;
                return (
                  <button
                    key={role._id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setSelectedRole(role)}
                    className={cn(
                      "w-full text-left p-4 rounded-2xl border transition-all duration-300 group relative flex flex-col cursor-pointer",
                      isActive
                        ? 'bg-[var(--color-electric)]/15 border-[var(--color-azure)]/60 shadow-lg ring-1 ring-[var(--color-azure)]/40'
                        : 'bg-white/95 dark:bg-[var(--color-paper-2)] border-slate-200/80 dark:border-white/10 hover:border-[var(--color-azure)]/50 hover:bg-slate-50 dark:hover:bg-white/5'
                    )}
                  >
                    <div className="flex items-center justify-between gap-3 w-full mb-2">
                      <div className={cn(
                        "p-2.5 rounded-2xl transition-colors shrink-0",
                        isActive ? "bg-gradient-to-tr from-[var(--color-royal)] to-[var(--color-electric)] text-white shadow-sm" : "bg-slate-100 dark:bg-white/5 text-slate-500 dark:text-slate-400 group-hover:text-[var(--color-azure)]"
                      )}>
                        <ShieldCheck className="w-5 h-5 shrink-0" />
                      </div>
                      <span className={cn(
                        "inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors shrink-0 tabular-nums",
                        isActive
                          ? "eg-glass-pill font-bold shadow-xs"
                          : "bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-white/10"
                      )}>
                        <Users className="w-3.5 h-3.5 shrink-0 text-current" />
                        <span>{role.userCount || 0} nhân sự</span>
                      </span>
                    </div>
                    <h3 className="font-bold text-slate-900 dark:text-white text-base tracking-tight">{role.name}</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2 leading-relaxed font-medium">
                      {role.description || "Chưa có mô tả chi tiết cho vai trò này."}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: PERMISSIONS EDITOR */}
        <div className="lg:col-span-8">
          {selectedRole ? (
            <div className="eg-cyber-card overflow-hidden flex flex-col">
              {/* SELECTED ROLE BANNER */}
              <div className="p-6 border-b border-slate-200/70 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.02] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="p-3 bg-gradient-to-tr from-[var(--color-royal)] to-[var(--color-electric)] text-white rounded-2xl shadow-sm">
                    <UserCog className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="font-black text-slate-900 dark:text-white text-lg">{selectedRole.name}</h2>
                      {selectedRole.isSystem ? (
                        <span className="text-[11px] font-bold bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-white/10 px-2.5 py-0.5 rounded-full">Hệ Thống</span>
                      ) : (
                        <span className="text-[11px] font-bold bg-blue-500/10 text-blue-700 dark:text-sky-200 border border-blue-500/20 px-2.5 py-0.5 rounded-full">Tự Định Nghĩa</span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-medium uppercase tracking-wider">Cấu hình phân quyền hệ thống</p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={saving}
                    className="eg-btn-gradient px-5 py-2.5 text-xs font-bold uppercase tracking-wider flex items-center gap-2 cursor-pointer shadow-md active:scale-95 disabled:opacity-50"
                  >
                    {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    <span>Lưu cấu hình</span>
                  </button>
                </div>
              </div>

              {/* PERMISSION CHECKBOXES AREA */}
              <div className="p-6 space-y-8">
                {selectedRole.permissions.includes('all') ? (
                  <div className="p-10 text-center space-y-4 bg-gradient-to-br from-teal-50/70 via-slate-50 to-blue-50/50 dark:from-slate-900 dark:via-slate-800 dark:to-teal-950 text-slate-900 dark:text-white rounded-2xl border border-teal-100 dark:border-slate-700 shadow-sm">
                    <div className="w-16 h-16 bg-teal-500/15 dark:bg-teal-500/20 text-teal-600 dark:text-teal-400 rounded-full flex items-center justify-center mx-auto border border-teal-500/30">
                      <ShieldCheck className="w-10 h-10" />
                    </div>
                    <div className="space-y-2">
                      <h3 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">Toàn quyền hệ thống</h3>
                      <p className="text-slate-600 dark:text-slate-300 text-sm max-w-md mx-auto leading-relaxed">
                        Vai trò <b className="text-slate-900 dark:text-white">{selectedRole.name}</b> đã được thiết lập quyền quản trị hệ thống đầy đủ.
                        Không cần cấu hình thủ công vì vai trò này tự động sở hữu mọi đặc quyền.
                      </p>
                    </div>
                  </div>
                ) : (
                  PERMISSION_GROUPS.map((group) => {
                    const allSelected = isGroupAllSelected(group.permissions);
                    return (
                      <div key={group.title} className="space-y-4">
                        {/* Group Header Banner */}
                        <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800 px-1">
                          <div className="flex items-center gap-2">
                            <div className="h-3.5 w-1 bg-teal-500 rounded-full" />
                            <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">{group.title}</h3>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleToggleGroupPermissions(group.permissions.map(p => p.id), !allSelected)}
                            className={cn(
                              "text-[11px] font-bold px-2.5 py-1 rounded-lg border transition-all cursor-pointer active:scale-95",
                              allSelected
                                ? "bg-rose-50/50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/50 text-rose-600 dark:text-rose-400 hover:bg-rose-100/50"
                                : "bg-teal-50/50 dark:bg-teal-950/30 border-teal-200 dark:border-teal-900/50 text-teal-700 dark:text-teal-300 hover:bg-teal-100/50"
                            )}
                          >
                            {allSelected ? "Bỏ chọn tất cả" : "Chọn tất cả"}
                          </button>
                        </div>

                        {/* Permission Grid */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                          {group.permissions.map((perm) => {
                            const isChecked = selectedRole.permissions.includes(perm.id);
                            return (
                              <button
                                key={perm.id}
                                type="button"
                                role="checkbox"
                                aria-checked={isChecked}
                                onClick={() => handleTogglePermission(perm.id)}
                                className={cn(
                                  "w-full text-left flex items-center justify-between p-4 rounded-xl border cursor-pointer transition-all duration-200 group focus-visible:outline-2 focus-visible:outline-[var(--color-focus)]",
                                  isChecked
                                    ? 'bg-teal-50/30 dark:bg-teal-950/30 border-teal-500 shadow-sm ring-1 ring-teal-500/10'
                                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50/55 dark:hover:bg-slate-800/40'
                                )}
                              >
                                <span className="flex items-center gap-3.5 flex-1 min-w-0">
                                  {/* Custom Checkbox */}
                                  <span className={cn(
                                    "w-5 h-5 rounded-md border flex items-center justify-center transition-all shrink-0",
                                    isChecked
                                      ? "bg-teal-600 border-teal-600 text-white shadow-sm scale-105"
                                      : "bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 group-hover:border-teal-400"
                                  )}>
                                    {isChecked && <Check className="w-3.5 h-3.5 stroke-[3.5]" />}
                                  </span>

                                  {/* Title & ID */}
                                  <span className="flex flex-col min-w-0">
                                    <span className={cn(
                                      "text-sm font-semibold transition-colors truncate",
                                      isChecked ? 'text-teal-950 dark:text-teal-200 font-bold' : 'text-slate-700 dark:text-slate-200'
                                    )}>
                                      {perm.name}
                                    </span>
                                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 font-medium block mt-0.5">
                                      {perm.id}
                                    </span>
                                  </span>
                                </span>

                                <span className="flex items-center gap-2 shrink-0 ml-2">
                                  {perm.id === PERMISSIONS?.SYLLABUS?.MANAGE && (
                                    <span className="text-[11px] font-bold bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-900/50 px-1.5 py-0.5 rounded uppercase tracking-wider scale-90">
                                      Chỉ Admin
                                    </span>
                                  )}
                                  <Info className="w-4 h-4 text-slate-400 dark:text-slate-500 group-hover:text-slate-600 dark:group-hover:text-slate-300 transition-colors" />
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
                )}

                {/* DANGER ZONE */}
                {(!selectedRole.isSystem && selectedRole.name?.toLowerCase() !== 'admin') && (
                  <div className="pt-6 border-t border-slate-200 dark:border-slate-800 mt-8">
                    <div className="p-5 bg-rose-50/30 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/40 rounded-2xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                      <div className="flex gap-3">
                        <div className="p-2.5 bg-rose-100 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 rounded-xl shrink-0 mt-0.5 md:mt-0">
                          <ShieldAlert className="w-5 h-5" />
                        </div>
                        <div>
                          <p className="text-base font-bold text-rose-950 dark:text-rose-200 leading-tight">Xóa vai trò "{selectedRole.name}"</p>
                          <p className="text-xs text-rose-600 dark:text-rose-400 font-medium mt-1">Lưu ý: Hành động này không thể hoàn tác. Tất cả nhân sự thuộc nhóm này sẽ bị thu hồi quyền truy cập tương ứng.</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsDeleteConfirmOpen(true)}
                        className="px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs rounded-xl hover:shadow-md transition-all active:scale-[0.98] uppercase tracking-widest cursor-pointer whitespace-nowrap"
                      >
                        Xóa vĩnh viễn
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-24 text-center flex flex-col items-center justify-center space-y-4">
              <div className="w-16 h-16 bg-slate-50 dark:bg-slate-800 text-slate-300 dark:text-slate-600 rounded-full flex items-center justify-center border border-slate-200/50 dark:border-slate-700">
                <Shield className="w-8 h-8 opacity-40" />
              </div>
              <div>
                <p className="font-bold text-sm text-slate-800 dark:text-white">Không có vai trò nào được chọn</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xs leading-relaxed">Vui lòng bấm chọn một vai trò ở danh sách bên trái để bắt đầu thiết lập quyền truy cập.</p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Modal tạo vai trò mới */}
      <Modal
        isOpen={isAddRoleModalOpen}
        onClose={() => setIsAddRoleModalOpen(false)}
        title="Tạo vai trò mới"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSubmitNewRole} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="new-role-name" className="text-xs font-bold text-[var(--color-ink)] block">
              Tên vai trò <span className="text-rose-500">*</span>
            </label>
            <input
              id="new-role-name"
              type="text"
              required
              value={newRoleName}
              onChange={(e) => setNewRoleName(e.target.value)}
              placeholder="Ví dụ: giám_thị, trợ_giảng..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink)] text-base sm:text-sm font-semibold focus:outline-none focus:border-[var(--color-azure)]"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="new-role-desc" className="text-xs font-bold text-[var(--color-ink)] block">
              Mô tả vai trò
            </label>
            <input
              id="new-role-desc"
              type="text"
              value={newRoleDesc}
              onChange={(e) => setNewRoleDesc(e.target.value)}
              placeholder="Mô tả phạm vi nhiệm vụ..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink)] text-base sm:text-sm font-medium focus:outline-none focus:border-[var(--color-azure)]"
            />
          </div>
          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={() => setIsAddRoleModalOpen(false)}
              className="flex-1 py-2.5 rounded-xl border border-[var(--color-rule)] text-[var(--color-ink-2)] text-xs font-bold hover:bg-[var(--color-paper-2)] transition cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={addingRole}
              className="flex-1 py-2.5 rounded-xl eg-btn-gradient text-white text-xs font-bold shadow-md cursor-pointer disabled:opacity-50"
            >
              {addingRole ? 'Đang tạo...' : 'Tạo vai trò'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        isOpen={isDeleteConfirmOpen}
        onClose={() => setIsDeleteConfirmOpen(false)}
        onConfirm={handleConfirmDeleteRole}
        variant="danger"
        title="Xác nhận xóa vai trò"
        description={`Bạn có chắc chắn muốn xóa vai trò "${selectedRole?.name || ''}"? Tất cả nhân sự thuộc nhóm này sẽ bị thu hồi quyền truy cập tương ứng.`}
        confirmLabel="Xóa vai trò"
        cancelLabel="Hủy"
      />
    </motion.div>
  );
}