import React, { useState, useEffect, useCallback, useRef } from 'react';
import { motion } from 'motion/react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import {
  AlertTriangle,
  RefreshCcw,
  Plus,
  Search,
  Calendar,
  Users,
  User,
  Clock,
  MapPin,
  ChevronRight,
  Trash2,
  Edit2,
  Loader2,
  Building2,
  DoorOpen,
  ListChecks,
  Info,
  GraduationCap
} from 'lucide-react';
import { Modal } from '../components/Modal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { apiClient } from '../api/apiClient';
import { toast } from 'react-hot-toast';
import { AceternityPageBanner } from '../components/ui/aceternity-examguard';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const dayNames = [
  { value: 1, label: 'Thứ Hai' },
  { value: 2, label: 'Thứ Ba' },
  { value: 3, label: 'Thứ Tư' },
  { value: 4, label: 'Thứ Năm' },
  { value: 5, label: 'Thứ Sáu' },
  { value: 6, label: 'Thứ Bảy' },
  { value: 0, label: 'Chủ Nhật' },
];

function getCourseTotalSessions(course: any): number {
  const direct = Number(course?.totalSessions);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const credits = Number(course?.credits);
  if (Number.isFinite(credits) && credits > 0) return Math.min(30, credits * 5);
  return 15;
}

export default function Classes() {
  const [shouldRegenerate, setShouldRegenerate] = useState(false);
  const [allStudents, setAllStudents] = useState<any[]>([]);
  const [searchStudent, setSearchStudent] = useState('');

  const [classes, setClasses] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Open' | 'Running' | 'Closed'>('ALL');
  const [courses, setCourses] = useState<any[]>([]);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [campuses, setCampuses] = useState<any[]>([]);
  const [rooms, setRooms] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isScheduleViewOpen, setIsScheduleViewOpen] = useState(false);
  const [currentClassSchedules, setCurrentClassSchedules] = useState<any[]>([]);

  const [editingClass, setEditingClass] = useState<any>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);

  // Builder Lịch học (Giữ nguyên dạng mảng để khớp với Model mới)
  const [weeklySchedule, setWeeklySchedule] = useState<any[]>([]);
  const [selectedCourse, setSelectedCourse] = useState<any>(null);
  const [selectedCampusId, setSelectedCampusId] = useState('');

  const [isMembersModalOpen, setIsMembersModalOpen] = useState(false);
  const [classMembers, setClassMembers] = useState<any[]>([]);
  const [selectedClassForMembers, setSelectedClassForMembers] = useState<any>(null);

  const [formData, setFormData] = useState({
    code: '',
    name: '',
    course: '',
    teacher: '',
    campus: '',
    room: '',
    startDate: '',
    capacity: 20,
    status: 'Open'
  });

  const fetchData = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const [resClasses, resCourses, resTeachers, resCampuses, resRooms] = await Promise.all([
        apiClient.get('/classes'),
        apiClient.get('/courses'),
        apiClient.get('/teachers'),
        apiClient.get('/campuses'),
        apiClient.get('/rooms')
      ]);

      if (resClasses.data.success) {
        setClasses(resClasses.data.data || []);
      }
      if (resCourses.data.success) setCourses(resCourses.data.data);
      if (resTeachers.data.success) setTeachers(resTeachers.data.data);
      if (resCampuses.data.success) setCampuses(resCampuses.data.data);
      if (resRooms.data.success) setRooms(resRooms.data.data);
    } catch (error) {
      toast.error("Lỗi tải dữ liệu hệ thống");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  // --- LOGIC TỰ ĐỘNG SINH LỊCH DẠY (SESSIONS) ---
  const autoGenerateSchedules = async (classId: string, classInfo: any, courseInfo: any) => {
    if (!classInfo?.startDate || weeklySchedule.length === 0) return;
    const totalSessions = getCourseTotalSessions(courseInfo);
    const toastId = toast.loading(`Đang khởi tạo ${totalSessions} buổi học...`);
    try {
      const currentDate = new Date(classInfo.startDate);
      if (Number.isNaN(currentDate.getTime())) {
        toast.dismiss(toastId);
        return;
      }
      let sessionCount = 0;
      let guardDays = 0;
      const selectedDays = weeklySchedule.map(s => s.day);
      const roomLabel = rooms.find(r => r._id === classInfo.room)?.name || 'Phòng học';
      const courseTitle = courseInfo?.name || classInfo.name || 'Học phần';

      while (sessionCount < totalSessions && guardDays < 365) {
        guardDays++;
        const dayOfWeek = currentDate.getDay();
        if (selectedDays.includes(dayOfWeek)) {
          sessionCount++;
          const timeInfo = weeklySchedule.find(s => s.day === dayOfWeek);

          const start = new Date(currentDate);
          const [sh, sm] = String(timeInfo.startTime || '08:00').split(':').map(Number);
          start.setHours(sh || 0, sm || 0, 0, 0);

          const end = new Date(currentDate);
          const [eh, em] = String(timeInfo.endTime || '10:00').split(':').map(Number);
          end.setHours(eh || 0, em || 0, 0, 0);

          await apiClient.post('/schedules', {
            class: classId,
            sessionNumber: sessionCount,
            title: `Buổi ${sessionCount}: ${courseTitle}`,
            teacher: classInfo.teacher,
            startTime: start,
            endTime: end,
            room: roomLabel
          });
        }
        currentDate.setDate(currentDate.getDate() + 1);
      }
      toast.success("Đã đồng bộ lịch dạy chi tiết!", { id: toastId });
    } catch (error) {
      toast.error("Lỗi khi sinh lịch học", { id: toastId });
    }
  };

  // --- XEM CHI TIẾT LỊCH DẠY ---
  const handleViewSchedules = async (cls: any) => {
    try {
      setEditingClass(cls);
      const res = await apiClient.get(`/schedules/class/${cls._id}`);
      if (res.data.success) {
        setCurrentClassSchedules(res.data.data);
        setIsScheduleViewOpen(true);
      }
    } catch (error) {
      toast.error("Không thể lấy lịch dạy");
    }
  };

  // 1. Lấy danh sách học viên trong lớp
  const handleViewMembers = async (cls: any) => {
    setSelectedClassForMembers(cls);
    try {
      const res = await apiClient.get(`/classes/${cls._id}/students`);
      if (res.data.success) {
        setClassMembers(res.data.data);
        setIsMembersModalOpen(true);
      }
    } catch (error) { toast.error("Không thể tải danh sách học viên"); }
  };

  // 2. Thêm học viên vào lớp & đồng bộ tức thì sĩ số thẻ lớp nền (BUG-R5-06)
  const addStudentToClass = async (studentId: string) => {
    if (!selectedClassForMembers?._id) return;
    try {
      const res = await apiClient.post(`/classes/${selectedClassForMembers._id}/students`, { studentId });
      if (res.data.success) {
        toast.success("Đã thêm học viên vào lớp!");
        setSearchStudent('');
        await Promise.all([
          handleViewMembers(selectedClassForMembers),
          fetchData(true)
        ]);
      }
    } catch (error: any) {
      toast.error(error.response?.data?.message || "Lỗi thêm học viên");
    }
  };

  // 3. Load danh sách học viên toàn hệ thống để tìm kiếm
  useEffect(() => {
    if (isMembersModalOpen) {
      apiClient.get('/students').then(res => setAllStudents(res.data.data || []));
    }
  }, [isMembersModalOpen]);

  const savingRef = useRef<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  const handleSaveClass = async (e: React.FormEvent) => {
    e.preventDefault();

    // 1. NGĂN CHẶN GỌI TRÙNG LẶP (Lock đồng bộ)
    if (savingRef.current || saving) return;

    const trimmedCode = formData.code.trim().toUpperCase();
    const trimmedName = formData.name.trim();
    if (!trimmedCode) {
      toast.error("Vui lòng nhập mã lớp học");
      return;
    }
    if (!trimmedName) {
      toast.error("Vui lòng nhập tên lớp học");
      return;
    }

    savingRef.current = true;
    setSaving(true); // Khóa nút bấm ngay lập tức

    const payload = {
      ...formData,
      code: trimmedCode,
      name: trimmedName,
      capacity: Math.max(1, Number(formData.capacity) || 40),
      schedule: weeklySchedule,
      regenerateSchedule: shouldRegenerate
    };

    try {
      const isEdit = !!editingClass;
      const url = isEdit ? `/classes/${editingClass._id}` : '/classes';
      const method = isEdit ? 'put' : 'post';

      const res = await apiClient[method](url, payload);

      if (res.data.success) {
        const savedClassId = res.data.data?._id || editingClass?._id;
        // 2. CHỈ SINH LỊCH KHI CÓ LỊCH TUẦN & NGÀY KHAI GIẢNG
        if (savedClassId && (!isEdit || shouldRegenerate) && weeklySchedule.length > 0 && payload.startDate) {
          if (isEdit && shouldRegenerate) {
            await apiClient.delete(`/schedules/class/${savedClassId}`).catch(() => {});
          }
          await autoGenerateSchedules(savedClassId, payload, selectedCourse);
        }

        toast.success(isEdit ? "Cập nhật thành công" : "Đã kích hoạt lớp học");
        setIsModalOpen(false);
        await fetchData(true);
      }
    } catch (error: any) {
      toast.error(error.response?.data?.message || "Lỗi lưu dữ liệu");
    } finally {
      savingRef.current = false;
      setSaving(false); // Mở khóa
    }
  };

  const handleEditClick = (cls: any) => {
    setEditingClass(cls);

    setShouldRegenerate(false); // Quan trọng: Mặc định không reset lịch
    const course = courses.find(c => c._id === (cls.course?._id || cls.course));
    setSelectedCourse(course);
    setSelectedCampusId(cls.campus?._id || cls.campus || '');

    setFormData({
      code: cls.code || '',
      name: cls.name || '',
      course: course?._id || cls.course?._id || cls.course || '',
      teacher: cls.teacher?._id || cls.teacher || cls.advisor?._id || cls.advisor || '',
      campus: cls.campus?._id || cls.campus || '',
      room: cls.room?._id || cls.room || '',
      startDate: cls.startDate ? new Date(cls.startDate).toISOString().split('T')[0] : '',
      capacity: cls.capacity ?? 40,
      status: cls.status || 'Open'
    });

    setWeeklySchedule(cls.schedule || []);
    setIsModalOpen(true);
  };

  const handleOpenCreate = () => {
    setEditingClass(null);
    setShouldRegenerate(true);

    setSelectedCourse(null);
    setSelectedCampusId('');
    setWeeklySchedule([]);
    setFormData({ code: '', name: '', course: '', teacher: '', campus: '', room: '', startDate: '', capacity: 20, status: 'Open' });
    setIsModalOpen(true);
  };

  const handleConfirmDeleteClass = async () => {
    if (!deleteTarget) return;
    const toastId = toast.loading("Đang xóa dữ liệu lớp học...");
    try {
      const res = await apiClient.delete(`/classes/${deleteTarget.id}`);

      if (res.data.success) {
        toast.success("Đã xóa lớp học và lịch dạy liên quan!", { id: toastId });
        fetchData();
      }
    } catch (error: any) {
      console.error("Delete Error:", error);
      toast.error(error.response?.data?.message || "Lỗi khi xóa lớp học", { id: toastId });
    } finally {
      setDeleteTarget(null);
    }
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

  const filteredClasses = classes.filter((cls) => {
    if (statusFilter !== 'ALL') {
      if (statusFilter === 'Closed') {
        if (cls.status === 'Open' || cls.status === 'Running') return false;
      } else if (cls.status !== statusFilter) {
        return false;
      }
    }
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      String(cls.code || '').toLowerCase().includes(q) ||
      String(cls.name || '').toLowerCase().includes(q) ||
      String(cls.course?.name || '').toLowerCase().includes(q) ||
      String(cls.course?.courseCode || '').toLowerCase().includes(q) ||
      String(cls.teacher?.fullName || cls.advisor?.fullName || '').toLowerCase().includes(q) ||
      String(cls.campus?.name || '').toLowerCase().includes(q)
    );
  });

  const hasActiveFilter = Boolean(searchTerm.trim()) || statusFilter !== 'ALL';

  return (
    <motion.div
      variants={containerVariants}
      initial="hidden"
      animate="show"
      className="space-y-6 max-w-7xl mx-auto pb-16 font-sans"
    >
      {/* ─── 1. BENTO HERO HEADER STAGE ─── */}
      <AceternityPageBanner
        title="Lớp học phần"
        description="Quản lý sĩ số, lịch học và danh sách thí sinh theo lớp."
        icon={<GraduationCap className="w-3.5 h-3.5 text-[var(--color-azure)]" />}
        actions={
          <button
            type="button"
            onClick={handleOpenCreate}
            className="eg-btn-gradient px-5 py-2.5 flex items-center gap-2 text-xs font-bold cursor-pointer active:scale-95 shadow-md"
          >
            <Plus className="w-4 h-4 stroke-[3]" />
            <span>Mở lớp học mới</span>
          </button>
        }
      />

      {/* ─── SEARCH & STATUS FILTER BAR ─── */}
      <motion.div variants={itemVariants} className="eg-cyber-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            aria-label="Tìm theo mã lớp, tên lớp, học phần hoặc giảng viên"
            placeholder="Tìm theo mã lớp, tên lớp, học phần, giảng viên..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pr-4 py-2 bg-slate-100/80 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-full text-base sm:text-xs font-bold text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:border-[var(--color-azure)] transition-all"
            style={{ paddingLeft: '2.6rem' }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Lọc theo trạng thái lớp học"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'Open' | 'Running' | 'Closed')}
            className="px-3.5 py-2 bg-slate-100/80 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-full text-xs font-bold text-slate-800 dark:text-slate-200 outline-none focus:border-[var(--color-azure)] cursor-pointer"
          >
            <option value="ALL">Tất cả trạng thái</option>
            <option value="Open">Đang tuyển sinh</option>
            <option value="Running">Đang giảng dạy</option>
            <option value="Closed">Đã kết thúc</option>
          </select>
          {hasActiveFilter && (
            <button
              type="button"
              onClick={() => {
                setSearchTerm('');
                setStatusFilter('ALL');
              }}
              className="px-3.5 py-2 rounded-full text-xs font-bold text-[var(--color-electric)] bg-[var(--color-electric)]/10 border border-[var(--color-electric)]/25 hover:bg-[var(--color-electric)]/15 transition-colors cursor-pointer shrink-0"
            >
              Xóa bộ lọc
            </button>
          )}
          <span className="text-xs font-mono tabular-nums font-bold text-slate-500 dark:text-slate-400 px-2 shrink-0">
            {filteredClasses.length} / {classes.length} Lớp học
          </span>
        </div>
      </motion.div>

      {/* ─── 2. CLASSES GRID ─── */}
      <h2 className="sr-only">Danh sách lớp học phần</h2>
      {loading ? (
        <div className="flex flex-col items-center justify-center py-20 gap-4">
          <Loader2 className="animate-spin text-[var(--color-azure)] w-12 h-12" />
          <p className="text-slate-500 dark:text-slate-400 font-bold uppercase tracking-widest text-xs">Đang đồng bộ danh sách lớp học...</p>
        </div>
      ) : filteredClasses.length === 0 ? (
        <div className="eg-cyber-card p-12 text-center space-y-3">
          <GraduationCap className="w-12 h-12 text-slate-400 dark:text-slate-600 mx-auto" />
          <h3 className="text-lg font-bold text-slate-800 dark:text-slate-200">
            {hasActiveFilter ? 'Không tìm thấy lớp học phù hợp' : 'Chưa có lớp học nào'}
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {hasActiveFilter
              ? 'Không có lớp học nào khớp với từ khóa hoặc trạng thái đang lọc.'
              : 'Nhấn "Mở lớp học mới" để tạo lớp học phần và sinh lịch dạy tự động.'}
          </p>
          {hasActiveFilter && (
            <button
              type="button"
              onClick={() => {
                setSearchTerm('');
                setStatusFilter('ALL');
              }}
              className="mt-2 px-4 py-2 rounded-xl text-xs font-bold text-[var(--color-electric)] bg-[var(--color-electric)]/10 border border-[var(--color-electric)]/30 hover:bg-[var(--color-electric)]/15 transition-colors cursor-pointer"
            >
              Xóa bộ lọc
            </button>
          )}
        </div>
      ) : (
        <motion.div variants={containerVariants} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {filteredClasses.map((cls) => (
            <motion.div
              key={cls._id}
              variants={itemVariants}
              whileHover={{ y: -4 }}
              transition={{ type: 'spring', stiffness: 300, damping: 20 }}
              className="relative eg-cyber-card overflow-hidden group flex flex-col justify-between"
            >
              <div className="p-6 sm:p-7">
                {/* 1. HEADER: TRẠNG THÁI & TÊN LỚP */}
                <div className="flex justify-between items-start mb-6">
                  <div>
                    <div className="flex items-center gap-2 mb-2">
                      <span className={cn(
                        "px-3 py-1 text-[11px] font-black rounded-full uppercase border shadow-2xs",
                        cls.status === 'Open' ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30' :
                          cls.status === 'Running' ? 'bg-[var(--color-electric)]/15 text-[var(--color-azure)] border-[var(--color-azure)]/30' :
                          'bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-white/10'
                      )}>
                        {cls.status === 'Open' ? 'Đang tuyển sinh' : cls.status === 'Running' ? 'Đang giảng dạy' : 'Đã kết thúc'}
                      </span>
                      <span className="text-[11px] font-mono font-bold text-slate-600 dark:text-slate-300 uppercase">
                        {cls.code || `ID: ${cls._id?.slice(-6)}`}
                      </span>
                    </div>
                    <h3 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white leading-tight group-hover:text-[var(--color-azure)] transition-colors line-clamp-1">
                      {cls.name}
                    </h3>
                    <p className="text-xs text-[var(--color-azure)] font-bold uppercase mt-1 tracking-wide line-clamp-1">
                      {cls.course?.name || 'Chưa gán khóa học'}
                    </p>
                  </div>

                  {/* Nút Sửa & Xóa nhanh */}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleEditClick(cls)}
                      aria-label={`Chỉnh sửa lớp học ${cls.name}`}
                      className="p-2.5 bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-[var(--color-electric)] hover:text-white rounded-xl transition-all cursor-pointer border border-slate-200/50 dark:border-white/10"
                      title="Chỉnh sửa lớp học"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget({ id: cls._id, name: cls.name })}
                      aria-label={`Xóa lớp học ${cls.name}`}
                      className="p-2.5 text-rose-500 hover:bg-rose-500 hover:text-white bg-rose-500/10 rounded-xl transition-all cursor-pointer border border-rose-500/20"
                      title="Xóa lớp học"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* 2. GRID THÔNG TIN CHI TIẾT */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Giảng viên */}
                  <div className="p-3.5 bg-slate-50 dark:bg-white/[0.03] rounded-2xl flex items-center gap-3.5 border border-slate-200/70 dark:border-white/5">
                    <div className="w-10 h-10 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 flex items-center justify-center text-[var(--color-azure)] shrink-0">
                      <User className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-black uppercase tracking-widest">Giảng viên chính</p>
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">{cls.teacher?.fullName || cls.advisor?.fullName || 'Chưa gán'}</p>
                    </div>
                  </div>

                  {/* Sĩ số thực tế */}
                  <div className={cn(
                    "p-3.5 rounded-2xl flex items-center gap-3.5 border transition-all",
                    ((cls.studentCount || 0) >= (cls.capacity ?? 40))
                      ? "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900/40"
                      : "bg-slate-50 dark:bg-white/[0.03] border-slate-200/70 dark:border-white/5"
                  )}>
                    <div className={cn(
                      "w-10 h-10 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 flex items-center justify-center shrink-0",
                      ((cls.studentCount || 0) >= (cls.capacity ?? 40)) ? "text-rose-500" : "text-emerald-600 dark:text-emerald-400"
                    )}>
                      <Users className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-black uppercase tracking-widest">Sĩ số thực tế</p>
                      <p className={cn(
                        "text-xs font-mono tabular-nums font-black",
                        ((cls.studentCount || 0) >= (cls.capacity ?? 40)) ? "text-rose-600 dark:text-rose-400" : "text-slate-800 dark:text-slate-200"
                      )}>
                        {cls.studentCount || 0} / {cls.capacity ?? 40}
                      </p>
                    </div>
                  </div>

                  {/* Cơ sở / Địa điểm */}
                  <div className="p-3.5 bg-slate-50 dark:bg-white/[0.03] rounded-2xl flex items-center gap-3.5 border border-slate-200/70 dark:border-white/5">
                    <div className="w-10 h-10 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 flex items-center justify-center text-[var(--color-azure)] shrink-0">
                      <Building2 className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-black uppercase tracking-widest">Cơ sở &amp; Phòng</p>
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">
                        {cls.campus?.name || 'Chưa gán'} - {cls.room?.name || cls.room?.code || '---'}
                      </p>
                    </div>
                  </div>

                  {/* Tiến độ học tập */}
                  <div className="p-3.5 bg-slate-50 dark:bg-white/[0.03] rounded-2xl flex items-center gap-3.5 border border-slate-200/70 dark:border-white/5">
                    <div className="w-10 h-10 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
                      <ListChecks className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-black uppercase tracking-widest">Tiến độ buổi học</p>
                      <p className="text-xs font-mono tabular-nums font-bold text-slate-800 dark:text-slate-200">
                        {cls.completedSessions || 0} / {cls.course ? getCourseTotalSessions(cls.course) : '--'} buổi
                      </p>
                    </div>
                  </div>

                  {/* Ngày khai giảng */}
                  <div className="p-3.5 bg-slate-50 dark:bg-white/[0.03] rounded-2xl flex items-center gap-3.5 border border-slate-200/70 dark:border-white/5 col-span-full md:col-span-1">
                    <div className="w-10 h-10 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 flex items-center justify-center text-amber-500 shrink-0">
                      <Calendar className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-black uppercase tracking-widest">Ngày bắt đầu</p>
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        {cls.startDate ? new Date(cls.startDate).toLocaleDateString('vi-VN') : 'Chưa định ngày'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* 3. LỊCH HỌC CỐ ĐỊNH TRONG TUẦN */}
                <div className="mt-5 p-4 bg-[var(--color-electric)]/5 dark:bg-white/[0.02] rounded-2xl border border-[var(--color-azure)]/15 dark:border-white/5 flex items-start gap-3.5">
                  <div className="w-9 h-9 rounded-xl bg-white dark:bg-slate-800 border border-[var(--color-azure)]/20 dark:border-white/10 flex items-center justify-center text-[var(--color-azure)] shrink-0">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div className="flex-1 space-y-1.5">
                    <p className="text-[11px] font-black text-[var(--color-azure)] uppercase tracking-wider">Lịch học hàng tuần</p>
                    <div className="flex flex-wrap gap-2">
                      {cls.schedule && cls.schedule.length > 0 ? (
                        cls.schedule.map((s: any, i: number) => (
                          <div key={i} className="bg-white dark:bg-white/5 px-3 py-1 rounded-full border border-[var(--color-azure)]/20 dark:border-white/10 flex items-center gap-1.5 text-xs">
                            <span className="font-black text-[var(--color-azure)]">
                              {dayNames.find(d => d.value === s.day)?.label || 'Thứ ?'}:
                            </span>
                            <span className="font-semibold text-slate-700 dark:text-slate-300">{s.startTime} - {s.endTime}</span>
                          </div>
                        ))
                      ) : (
                        <p className="text-xs text-slate-500 dark:text-slate-400 italic">Chưa thiết lập lịch tuần cụ thể</p>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* 4. FOOTER: NHÓM HỌC VIÊN & LINK CHI TIẾT */}
              <div className="px-6 sm:px-7 py-4 bg-slate-50/70 dark:bg-white/[0.02] border-t border-slate-200/60 dark:border-white/10 flex justify-between items-center gap-2 flex-wrap">
                <div className="flex items-center gap-3">
                  <div className="flex -space-x-2 overflow-hidden">
                    {Array.from({ length: Math.min(cls.studentCount || 0, 4) }).map((_, i) => (
                      <div key={i} className="w-7 h-7 rounded-full border-2 border-white dark:border-[var(--color-paper)] bg-[var(--color-electric)]/20 flex items-center justify-center text-[11px] font-black text-[var(--color-azure)] shadow-xs">
                        {String.fromCharCode(65 + i)}
                      </div>
                    ))}
                    {(cls.studentCount > 4) && (
                      <div className="w-7 h-7 rounded-full border-2 border-white dark:border-[var(--color-paper)] bg-slate-800 dark:bg-white/10 flex items-center justify-center text-[11px] font-black text-white shadow-xs">
                        +{cls.studentCount - 4}
                      </div>
                    )}
                  </div>
                  {cls.studentCount > 0 ? (
                    <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-tight">Học viên đang theo học</p>
                  ) : (
                    <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase italic">Lớp chưa có học viên</p>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleViewSchedules(cls)}
                    className="flex items-center gap-1 text-slate-600 dark:text-slate-300 font-bold text-xs hover:text-[var(--color-azure)] cursor-pointer transition-colors"
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    <span>Lịch dạy</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleViewMembers(cls)}
                    className="flex items-center gap-1.5 text-[var(--color-azure)] font-black text-xs uppercase tracking-wider hover:underline cursor-pointer"
                  >
                    <span>Danh sách học viên</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </motion.div>
          ))}
        </motion.div>
      )}

      {/* MODAL FORM TẠO/SỬA */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingClass ? "Cập nhật lớp học" : "Thiết lập lớp học & Sinh lịch tự động"}
      >
        <form onSubmit={handleSaveClass} className="space-y-6 max-h-[85vh] overflow-y-auto pr-2 custom-scrollbar">
          {/* 1. THÔNG TIN CƠ BẢN */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="class-code" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                Mã lớp học <span className="text-rose-500">*</span>
              </label>
              <input
                id="class-code"
                required
                className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl outline-none text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:border-blue-500 text-base sm:text-sm font-mono font-semibold uppercase transition-all"
                value={formData.code}
                onChange={e => setFormData({ ...formData, code: e.target.value.toUpperCase() })}
                placeholder="VD: K23CNT3, IT201-N01"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="class-name" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                Tên lớp học <span className="text-rose-500">*</span>
              </label>
              <input
                id="class-name"
                required
                className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl outline-none text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:border-blue-500 text-base sm:text-sm font-semibold transition-all"
                value={formData.name}
                onChange={e => setFormData({ ...formData, name: e.target.value })}
                placeholder="VD: Lớp Web Fullstack J24"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="class-course" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                Khóa học <span className="text-rose-500">*</span>
              </label>
              <select id="class-course" required className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl outline-none text-slate-900 dark:text-slate-100 text-base sm:text-sm font-semibold transition-all" value={formData.course} onChange={(e) => {
                const course = courses.find(c => c._id === e.target.value);
                setSelectedCourse(course);
                setFormData({ ...formData, course: e.target.value });
                if (!editingClass) setWeeklySchedule([]);
              }}>
                <option value="">-- Chọn khóa học --</option>
                {courses.map(c => (
                  <option key={c._id} value={c._id}>
                    {c.courseCode ? `${c.courseCode} — ` : ''}{c.name} ({getCourseTotalSessions(c)} buổi)
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="class-teacher" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                Giảng viên <span className="text-rose-500">*</span>
              </label>
              <select id="class-teacher" required className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl outline-none text-slate-900 dark:text-slate-100 text-base sm:text-sm font-semibold transition-all" value={formData.teacher} onChange={e => setFormData({ ...formData, teacher: e.target.value })}>
                <option value="">-- Chọn giảng viên --</option>
                {teachers.map(t => <option key={t._id} value={t._id}>{t.fullName}</option>)}
              </select>
            </div>
          </div>

          {/* 2. ĐỊA ĐIỂM */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 bg-slate-50 dark:bg-slate-950/60 rounded-2xl border border-slate-200/80 dark:border-slate-800">
            <div className="space-y-1.5">
              <label htmlFor="class-campus" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-2"><Building2 className="w-4 h-4 text-blue-500" /> Cơ sở đào tạo</label>
              <select id="class-campus" className="w-full px-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl outline-none text-slate-900 dark:text-slate-100 text-base sm:text-sm font-semibold transition-all" value={selectedCampusId} onChange={(e) => {
                setSelectedCampusId(e.target.value);
                setFormData({ ...formData, campus: e.target.value, room: '' });
              }}>
                <option value="">-- Chọn cơ sở --</option>
                {campuses.map(c => <option key={c._id} value={c._id}>{c.name}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="class-room" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-2"><DoorOpen className="w-4 h-4 text-teal-500" /> Phòng học</label>
              <select id="class-room" disabled={!selectedCampusId} className="w-full px-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl disabled:opacity-50 outline-none text-slate-900 dark:text-slate-100 text-base sm:text-sm font-semibold transition-all" value={formData.room} onChange={e => setFormData({ ...formData, room: e.target.value })}>
                <option value="">-- Chọn phòng --</option>
                {(() => {
                  const matched = rooms.filter(r => String(r.campus?._id || r.campus || '') === String(selectedCampusId));
                  const list = matched.length > 0 ? matched : rooms;
                  return list.map(r => (
                    <option key={r._id} value={r._id}>{r.name} (Sức chứa: {r.capacity})</option>
                  ));
                })()}
              </select>
            </div>
          </div>

          {/* 3. TÙY CHỌN RESET LỊCH (CHỈ HIỆN KHI EDIT) */}
          {editingClass && (
            <div className={cn(
              "p-4 rounded-2xl border transition-all",
              shouldRegenerate
                ? "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900/40"
                : "bg-blue-50/60 dark:bg-blue-950/40 border-blue-100 dark:border-blue-900/40"
            )}>
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-1 w-4 h-4 text-blue-600 rounded focus:ring-blue-500"
                  checked={shouldRegenerate}
                  onChange={(e) => setShouldRegenerate(e.target.checked)}
                />
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <RefreshCcw className={cn("w-4 h-4 text-blue-500", shouldRegenerate && "animate-spin text-rose-500")} />
                    Thiết lập lại toàn bộ lịch dạy cho lớp
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Tích chọn nếu bạn muốn xóa lịch cũ và tạo lại {getCourseTotalSessions(selectedCourse)} buổi học mới dựa trên lịch tuần bên dưới.
                  </p>
                  {shouldRegenerate && (
                    <div className="mt-2 flex items-center gap-2 text-[11px] font-black text-rose-600 dark:text-rose-400 uppercase">
                      <AlertTriangle className="w-3 h-3 shrink-0" /> Cảnh báo: Toàn bộ dữ liệu ĐIỂM DANH của lớp này sẽ bị XÓA VĨNH VIỄN.
                    </div>
                  )}
                </div>
              </label>
            </div>
          )}

          {/* 4. BUILDER LỊCH HỌC (ARRAY BASED) */}
          <div className={cn(
            "p-5 rounded-2xl text-white space-y-4 shadow-xl transition-all duration-300",
            (shouldRegenerate || !editingClass) ? "bg-slate-900 dark:bg-slate-950 border border-slate-800 opacity-100" : "bg-slate-800 opacity-40 grayscale pointer-events-none"
          )}>
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2 text-sm font-bold uppercase tracking-widest text-teal-400">
                <Calendar className="w-4 h-4 text-teal-500" /> {editingClass ? "Lịch tuần mới" : "Lịch tuần"}
              </div>
              <div className="flex gap-1">
                {dayNames.map(day => (
                  <button key={day.value} type="button" onClick={() => {
                    const startTime = "18:30";
                    const [h, m] = startTime.split(':').map(Number);
                    const hours = selectedCourse?.hoursPerSession || 2;
                    const totalMin = h * 60 + m + (hours * 60);
                    const endTime = `${String(Math.floor(totalMin / 60) % 24).padStart(2, '0')}:${String(totalMin % 60).padStart(2, '0')}`;
                    setWeeklySchedule([...weeklySchedule, { day: day.value, startTime, endTime }]);
                  }} className="w-8 h-8 rounded-lg bg-slate-800 text-[11px] font-bold hover:bg-teal-600 transition-all cursor-pointer">
                    {day.label.replace('Thứ ', 'T')}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              {weeklySchedule.map((item, index) => (
                <div key={index} className="flex items-center gap-3 p-3 bg-slate-800/80 rounded-xl border border-slate-700/60">
                  <span className="text-xs font-bold text-teal-400 w-16">{dayNames.find(d => d.value === item.day)?.label}</span>
                  <div className="flex-1 flex items-center gap-2">
                    <input type="time" aria-label={`Giờ bắt đầu ${dayNames.find(d => d.value === item.day)?.label || ''}`} value={item.startTime} onChange={(e) => {
                      const start = e.target.value;
                      const [h, m] = start.split(':').map(Number);
                      const hours = selectedCourse?.hoursPerSession || 2;
                      const totalMin = h * 60 + m + (hours * 60);
                      const end = `${String(Math.floor(totalMin / 60) % 24).padStart(2, '0')}:${String(totalMin % 60).padStart(2, '0')}`;
                      const temp = [...weeklySchedule];
                      temp[index] = { ...temp[index], startTime: start, endTime: end };
                      setWeeklySchedule(temp);
                    }} className="bg-slate-700 text-white px-2 py-1 rounded text-xs outline-none focus:ring-1 focus:ring-teal-500" />
                    <span className="text-xs text-slate-400">đến</span>
                    <span className="text-xs font-bold text-slate-300">{item.endTime}</span>
                  </div>
                  <button type="button" aria-label="Xóa buổi học" onClick={() => setWeeklySchedule(weeklySchedule.filter((_, i) => i !== index))} className="text-rose-400 hover:text-rose-500 cursor-pointer"><Trash2 className="w-4 h-4" /></button>
                </div>
              ))}
              {weeklySchedule.length === 0 && <p className="text-[11px] text-slate-400 italic text-center py-2">Bấm các Thứ phía trên để thiết lập lịch học</p>}
            </div>
          </div>

          {/* 5. PHẦN CHÂN FORM */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="class-start-date" className="text-xs font-bold text-slate-700 dark:text-slate-300">Ngày khai giảng</label>
              <input id="class-start-date" type="date" className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl outline-none text-slate-900 dark:text-slate-100 text-base sm:text-sm font-semibold transition-all" value={formData.startDate} onChange={e => setFormData({ ...formData, startDate: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="class-capacity" className="text-xs font-bold text-slate-700 dark:text-slate-300">Sĩ số tối đa</label>
              <input id="class-capacity" type="number" min={1} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl outline-none text-slate-900 dark:text-slate-100 text-base sm:text-sm font-semibold transition-all" value={formData.capacity} onChange={e => setFormData({ ...formData, capacity: Number(e.target.value) })} />
            </div>
          </div>

          <div className="flex gap-3 pt-4 sticky bottom-0 bg-white dark:bg-slate-900 border-t border-slate-100 dark:border-slate-800 py-4">
            <button type="button" disabled={saving} onClick={() => setIsModalOpen(false)} className="flex-1 py-3 text-slate-500 dark:text-slate-400 font-bold hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors cursor-pointer disabled:opacity-50">Hủy</button>
            <button
              type="submit"
              disabled={saving}
              className={cn(
                "flex-[2] py-3 text-white rounded-2xl font-black shadow-md transition-all uppercase tracking-widest text-xs cursor-pointer active:scale-95 disabled:opacity-60 flex items-center justify-center gap-2",
                shouldRegenerate ? "bg-rose-600 hover:bg-rose-700" : "eg-btn-gradient"
              )}
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang lưu...</span>
                </>
              ) : editingClass ? (
                shouldRegenerate ? "Ghi đè & tạo lịch mới" : "Lưu thông tin lớp"
              ) : (
                "Kích hoạt & tạo lịch"
              )}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL XEM CHI TIẾT SESSIONS */}
      <Modal isOpen={isScheduleViewOpen} onClose={() => setIsScheduleViewOpen(false)} title={`Lịch dạy: ${editingClass?.name}`}>
        <div className="space-y-3 max-h-[70vh] overflow-y-auto pr-2 custom-scrollbar">
          {currentClassSchedules.map((s) => (
            <div key={s._id} className="flex gap-4 items-center p-4 bg-slate-50 dark:bg-slate-950/60 rounded-2xl border border-slate-100 dark:border-slate-800 hover:border-[var(--color-azure)]/50 transition-all">
              <div className="w-10 h-10 bg-white dark:bg-slate-800 rounded-xl flex flex-col items-center justify-center border border-slate-200 dark:border-slate-700 shadow-xs">
                <span className="text-[8px] font-black text-slate-500 dark:text-slate-400 uppercase leading-none">B.</span>
                <span className="text-sm font-black text-[var(--color-azure)]">{s.sessionNumber}</span>
              </div>
              <div className="flex-1">
                <h3 className="font-bold text-slate-900 dark:text-white text-xs">
                  {new Date(s.startTime).toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 font-medium mt-0.5">
                  <Clock className="w-3 h-3 text-[var(--color-azure)]" /> {new Date(s.startTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} - {new Date(s.endTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                </p>
              </div>
              <div className="text-right">
                <span className={`px-2 py-0.5 rounded-md text-[8px] font-black uppercase border ${s.status === 'Scheduled' ? 'bg-[var(--color-electric)]/15 text-[var(--color-azure)] border-[var(--color-azure)]/30' : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'}`}>
                  {s.status === 'Scheduled' ? 'Sắp dạy' : 'Đã dạy'}
                </span>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 font-bold mt-1 flex items-center justify-end gap-1 uppercase">
                  <MapPin className="w-2.5 h-2.5" /> {s.room}
                </p>
              </div>
            </div>
          ))}
          {currentClassSchedules.length === 0 && (
            <div className="py-20 text-center">
              <Info className="w-12 h-12 text-slate-300 dark:text-slate-700 mx-auto mb-2" />
              <p className="text-slate-500 dark:text-slate-400 italic">Chưa có lịch dạy chi tiết cho lớp học này.</p>
            </div>
          )}
        </div>
      </Modal>

      <Modal
        isOpen={isMembersModalOpen}
        onClose={() => setIsMembersModalOpen(false)}
        title={`Học viên lớp: ${selectedClassForMembers?.name}`}
      >
        <div className="space-y-6">
          {/* Khu vực tìm kiếm & thêm học viên */}
          <div className="bg-[var(--color-electric)]/10 p-4 rounded-2xl border border-[var(--color-azure)]/30">
            <label htmlFor="class-member-search" className="text-[11px] font-black uppercase text-[var(--color-azure)] mb-2 block">Thêm học viên mới</label>
            <div className="relative">
              <Search className="absolute left-3 top-3 w-4 h-4 text-[var(--color-azure)] pointer-events-none" />
              <input
                id="class-member-search"
                placeholder="Tìm tên hoặc email học viên..."
                className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-blue-200 dark:border-blue-900/50 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 outline-none text-base sm:text-sm placeholder-slate-400"
                value={searchStudent}
                onChange={(e) => setSearchStudent(e.target.value)}
              />
            </div>

            {/* Dropdown kết quả tìm kiếm */}
            {searchStudent && (
              <div className="mt-2 bg-white dark:bg-slate-900 rounded-xl shadow-lg border border-slate-200 dark:border-slate-800 max-h-40 overflow-y-auto">
                {allStudents
                  .filter(s => s.fullName.toLowerCase().includes(searchStudent.toLowerCase()))
                  .map(s => (
                    <button
                      key={s._id}
                      type="button"
                      onClick={() => addStudentToClass(s._id)}
                      className="w-full text-left px-4 py-2 text-sm hover:bg-blue-50 dark:hover:bg-slate-800 transition-colors border-b border-slate-100 dark:border-slate-800 last:border-0 cursor-pointer text-slate-800 dark:text-slate-200"
                    >
                      {s.fullName} - <span className="text-slate-500 dark:text-slate-400 text-xs">{s.email}</span>
                    </button>
                  ))
                }
              </div>
            )}
          </div>

          {/* Danh sách học viên hiện tại */}
          <div className="max-h-[40vh] overflow-y-auto custom-scrollbar pr-2 space-y-2">
            {classMembers.map((student: any) => (
              <div key={student._id} className="flex items-center justify-between p-3 bg-white dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 rounded-xl">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center text-[11px] font-bold shrink-0">
                    {student.fullName?.charAt(0)}
                  </div>
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">{student.fullName}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      {student.email}
                      <span className="ml-2 px-1.5 py-0.5 bg-slate-100 dark:bg-slate-800 rounded text-slate-600 dark:text-slate-300 font-bold">
                        Tổng khóa: {selectedClassForMembers?.course?.totalSessions || '--'} buổi
                      </span>
                    </p>
                    {/* Thống kê điểm danh & Thanh tiến độ */}
                    <div className="mt-2 space-y-1.5">
                      <div className="flex justify-between items-center text-[11px] font-black uppercase tracking-wider">
                        <span className="text-slate-500 dark:text-slate-400">Tỷ lệ AF (Nghỉ / Tổng khóa)</span>
                        <span className={cn(
                          "font-mono tabular-nums font-bold inline-flex items-center gap-1",
                          ((student.attendance.absentCount || 0) / (selectedClassForMembers?.course?.totalSessions || 1) * 100) > 10
                            ? "text-rose-600 dark:text-rose-400"
                            : "text-indigo-600 dark:text-indigo-400"
                        )}>
                          {selectedClassForMembers?.course?.totalSessions > 0
                            ? Math.round(((student.attendance.absentCount || 0) / selectedClassForMembers.course.totalSessions) * 100)
                            : 0}%
                          {((student.attendance.absentCount || 0) / (selectedClassForMembers?.course?.totalSessions || 1) * 100) > 10 && <AlertTriangle className="w-3 h-3 inline" />}
                        </span>
                      </div>
                      <div className="w-full h-1 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className={cn(
                            "h-full transition-all duration-500",
                            ((student.attendance.absentCount || 0) / (selectedClassForMembers?.course?.totalSessions || 1) * 100) > 10
                              ? "bg-rose-500"
                              : "bg-indigo-500"
                          )}
                          style={{
                            width: `${selectedClassForMembers?.course?.totalSessions > 0
                              ? ((student.attendance.absentCount || 0) / selectedClassForMembers.course.totalSessions) * 100
                              : 0}%`
                          }}
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <span className="text-[11px] bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 px-1.5 py-0.5 rounded-md font-bold border border-emerald-200 dark:border-emerald-500/30">
                          Đi học: {(student.attendance.presentCount || 0) + (student.attendance.lateCount || 0)}
                        </span>
                        <span className="text-[11px] bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 px-1.5 py-0.5 rounded-md font-bold border border-rose-200 dark:border-rose-500/30">
                          Vắng: {student.attendance?.absentCount || 0}
                        </span>
                        <span className="text-[11px] bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 px-1.5 py-0.5 rounded-md font-bold border border-amber-200 dark:border-amber-500/30">
                          Muộn: {student.attendance?.lateCount || 0}
                        </span>
                        {student.attendance?.excusedCount > 0 && (
                          <span className="text-[11px] bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 px-1.5 py-0.5 rounded-md font-bold border border-blue-200 dark:border-blue-500/30">
                            Phép: {student.attendance?.excusedCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={`Xóa ${student.fullName} khỏi lớp`}
                  onClick={async () => {
                    try {
                      await apiClient.delete(`/classes/${selectedClassForMembers._id}/students`, { data: { studentId: student._id } });
                      toast.success("Đã xóa học viên");
                      await Promise.all([
                        handleViewMembers(selectedClassForMembers),
                        fetchData(true)
                      ]);
                    } catch (err: any) {
                      toast.error(err.response?.data?.message || "Lỗi khi xóa học viên");
                    }
                  }}
                  className="text-slate-400 hover:text-rose-500 transition-colors cursor-pointer p-1"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDeleteClass}
        variant="danger"
        title="Xác nhận xóa lớp học"
        description={`Bạn có chắc chắn muốn xóa lớp "${deleteTarget?.name || ''}"? Toàn bộ lịch dạy chi tiết của lớp này cũng sẽ bị xóa vĩnh viễn và không thể khôi phục.`}
        confirmLabel="Xóa lớp học"
        cancelLabel="Hủy"
      />
    </motion.div>
  );
}