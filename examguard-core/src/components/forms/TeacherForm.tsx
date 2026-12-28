import React, { useState, useEffect, useRef } from 'react';
import { apiClient } from '../../api/apiClient';
import { toast } from 'react-hot-toast';
import {
  User, GraduationCap, DollarSign, Globe, Landmark,
  MapPin, Award, Github, Linkedin, Shield,
  Clock, KeyRound, Eye, EyeOff, ShieldCheck, Loader2
} from 'lucide-react';

interface TeacherFormProps {
  onSubmit: (data: any) => void | Promise<void>;
  onCancel: () => void;
  initialData?: any;
}

export function TeacherForm({ onSubmit, onCancel, initialData }: TeacherFormProps) {
  const [formData, setFormData] = useState<any>({
    fullName: '',
    email: '',
    phone: '',
    teacherCode: '',
    birthday: '',
    gender: 'male',
    address: '',
    avatar: '',
    specialization: '', // Sẽ convert sang mảng
    skills: '',         // Sẽ convert sang mảng
    experience: '',
    degree: '',
    bio: '',
    type: 'full-time',
    status: 'active',
    baseSalary: '',
    hourlyRate: '',
    bankInfo: { bankName: '', accountNumber: '', accountHolder: '' },
    socialLinks: { linkedin: '', github: '', portfolio: '' },
    password: ''
  });

  const [showPassword, setShowPassword] = useState(false);
  const [showAvatarUrlInput, setShowAvatarUrlInput] = useState(false);
  const [avatarUrlDraft, setAvatarUrlDraft] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        toast.error('Kích thước ảnh không được vượt quá 5MB');
        return;
      }
      try {
        const formDataPayload = new FormData();
        formDataPayload.append('image', file);

        const res = await apiClient.post('/images/upload', formDataPayload, {
          headers: {
            'Content-Type': 'multipart/form-data',
          },
        });

        if (res.data && res.data.success) {
          const absoluteUrl = res.data.imageUrl;
          setFormData({ ...formData, avatar: absoluteUrl });
          toast.success('Tải ảnh lên thành công!');
        } else {
          toast.error('Tải ảnh lên thất bại!');
        }
      } catch (error: any) {
        console.error('Lỗi khi tải ảnh:', error);
        toast.error(error.response?.data?.message || 'Lỗi khi tải ảnh lên');
      }
    }
  };

  useEffect(() => {
    if (initialData) {
      setFormData({
        ...initialData,
        specialization: Array.isArray(initialData.specialization)
          ? initialData.specialization.join(', ')
          : (initialData.specialization || ''),
        skills: Array.isArray(initialData.skills)
          ? initialData.skills.join(', ')
          : (initialData.skills || ''),
        birthday: initialData.birthday ? new Date(initialData.birthday).toISOString().split('T')[0] : '',
        bankInfo: initialData.bankInfo || { bankName: '', accountNumber: '', accountHolder: '' },
        socialLinks: initialData.socialLinks || { linkedin: '', github: '', portfolio: '' }
      });
    } else {
      // Tự động generate teacherCode khi thêm mới
      const generateTeacherCode = async () => {
        try {
          const res = await apiClient.get('/teachers?limit=1');
          if (res.data && res.data.success) {
            const total = res.data.total || 0;
            const year = new Date().getFullYear();
            const nextId = (total + 1).toString().padStart(3, '0');
            setFormData((prev: any) => ({ ...prev, teacherCode: `GV${year}-${nextId}` }));
          }
        } catch (err) {
          console.error('Lỗi khi tạo mã giảng viên tự động:', err);
        }
      };
      generateTeacherCode();
    }
  }, [initialData]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || isSubmitting) return;

    const specArray = typeof formData.specialization === 'string'
      ? formData.specialization.split(',')
        .map((item: string) => item.trim())
        .filter((item: string) => item !== '')
      : formData.specialization;

    const skillsArray = typeof formData.skills === 'string'
      ? formData.skills.split(',')
        .map((item: string) => item.trim())
        .filter((item: string) => item !== '')
      : formData.skills;

    const payload = {
      ...formData,
      specialization: specArray,
      skills: skillsArray,
      experience: Number(formData.experience) || 0,
      baseSalary: Number(formData.baseSalary) || 0,
      hourlyRate: Number(formData.hourlyRate) || 0,
    };

    // Xóa các trường rỗng để tránh lỗi duplicate key (teacherCode) và CastError (birthday)
    if (!payload.teacherCode || payload.teacherCode.trim() === '') {
      delete payload.teacherCode;
    }
    if (!payload.birthday) {
      delete payload.birthday;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      await onSubmit(payload);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const SectionTitle = ({ icon: Icon, title }: any) => (
    <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2 mb-4 mt-6 first:mt-0">
      <div className="p-1.5 bg-indigo-50 dark:bg-indigo-950/50 rounded-lg text-indigo-600 dark:text-indigo-400">
        <Icon className="w-4 h-4" />
      </div>
      <h3 className="font-bold text-slate-800 dark:text-slate-100 uppercase text-xs tracking-wider">{title}</h3>
    </div>
  );

  return (
    <form onSubmit={handleSubmit} className="space-y-4 max-h-[85vh] overflow-y-auto px-1 pr-3 custom-scrollbar">

      {/* 1. THÔNG TIN CÁ NHÂN */}
      <section>
        <SectionTitle icon={User} title="Thông tin cá nhân" />

        {/* Avatar Section */}
        <div className="flex flex-col items-center gap-2 mb-6 mt-2">
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileChange}
            accept="image/*"
            className="hidden"
          />
          <button
            type="button"
            aria-label="Tải ảnh đại diện giảng viên"
            className="relative w-28 h-28 rounded-full overflow-hidden border-4 border-indigo-50 dark:border-indigo-950/60 shadow-md bg-slate-100 dark:bg-slate-800 cursor-pointer group"
            onClick={() => fileInputRef.current?.click()}
          >
            {formData.avatar ? (
              <img src={formData.avatar} alt="Avatar" className="w-full h-full object-cover" />
            ) : (
              <span className="w-full h-full flex items-center justify-center bg-slate-100 dark:bg-slate-800">
                <User className="w-12 h-12 text-slate-400 dark:text-slate-500" />
              </span>
            )}
            <span className="absolute inset-0 bg-indigo-900/60 flex flex-col items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
              <User className="w-6 h-6 text-white mb-1" />
              <span className="text-white text-[11px] font-bold uppercase tracking-widest">Tải ảnh</span>
            </span>
          </button>
          <div className="flex flex-col items-center gap-1.5 w-full max-w-xs">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Nhấn vào để tải ảnh lên</p>
            <button
              type="button"
              onClick={() => {
                setAvatarUrlDraft(formData.avatar || '');
                setShowAvatarUrlInput(prev => !prev);
              }}
              className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline font-bold cursor-pointer"
            >
              Hoặc nhập URL ảnh
            </button>
            {showAvatarUrlInput && (
              <div className="flex items-center gap-1.5 w-full pt-1">
                <input
                  type="url"
                  aria-label="URL ảnh đại diện giảng viên"
                  value={avatarUrlDraft}
                  onChange={e => setAvatarUrlDraft(e.target.value)}
                  placeholder="https://example.com/avatar.jpg"
                  className="flex-1 px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={() => {
                    setFormData({ ...formData, avatar: avatarUrlDraft.trim() });
                    setShowAvatarUrlInput(false);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold cursor-pointer"
                >
                  Áp dụng
                </button>
                <button
                  type="button"
                  onClick={() => setShowAvatarUrlInput(false)}
                  className="px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-semibold cursor-pointer"
                >
                  Hủy
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label htmlFor="teacher-fullname" className="text-xs font-bold text-slate-700 dark:text-slate-300 ml-1">Họ và tên *</label>
            <input id="teacher-fullname" required className="form-input-custom" placeholder="Nguyễn Văn A" value={formData.fullName} onChange={e => setFormData({ ...formData, fullName: e.target.value })} />
          </div>
          <div className="space-y-1">
            <label htmlFor="teacher-code" className="text-xs font-bold text-slate-700 dark:text-slate-300 ml-1">Mã giảng viên *</label>
            <input id="teacher-code" required className="form-input-custom font-mono tabular-nums" placeholder="2024-001" value={formData.teacherCode} onChange={e => setFormData({ ...formData, teacherCode: e.target.value })} />
          </div>
          <div className="space-y-1">
            <label htmlFor="teacher-phone" className="text-xs font-bold text-slate-700 dark:text-slate-300 ml-1">Số điện thoại *</label>
            <input id="teacher-phone" required className="form-input-custom tabular-nums" placeholder="090..." value={formData.phone} onChange={e => setFormData({ ...formData, phone: e.target.value })} />
          </div>
          <div className="space-y-1">
            <label htmlFor="teacher-email" className="text-xs font-bold text-slate-700 dark:text-slate-300 ml-1">Email *</label>
            <input id="teacher-email" required type="email" className="form-input-custom" placeholder="teacher@examguard.edu.vn" value={formData.email} onChange={e => setFormData({ ...formData, email: e.target.value })} />
          </div>
          <div className="space-y-1">
            <label htmlFor="teacher-birthday" className="text-xs font-bold text-slate-700 dark:text-slate-300 ml-1">Ngày sinh *</label>
            <input id="teacher-birthday" required type="date" className="form-input-custom" value={formData.birthday} onChange={e => setFormData({ ...formData, birthday: e.target.value })} />
          </div>
          <div className="space-y-1">
            <label htmlFor="teacher-gender" className="text-xs font-bold text-slate-700 dark:text-slate-300 ml-1">Giới tính</label>
            <select id="teacher-gender" className="form-input-custom" value={formData.gender} onChange={e => setFormData({ ...formData, gender: e.target.value })}>
              <option value="male" className="dark:bg-slate-900">Nam</option>
              <option value="female" className="dark:bg-slate-900">Nữ</option>
              <option value="other" className="dark:bg-slate-900">Khác</option>
            </select>
          </div>
          <div className="md:col-span-2 space-y-1">
            <label htmlFor="teacher-address" className="text-xs font-bold text-slate-700 dark:text-slate-300 ml-1 flex items-center gap-1"><MapPin className="w-3 h-3" /> Địa chỉ hiện tại</label>
            <input id="teacher-address" className="form-input-custom" placeholder="Số nhà, tên đường, Quận/Huyện..." value={formData.address} onChange={e => setFormData({ ...formData, address: e.target.value })} />
          </div>
        </div>
      </section>

      {/* 2. CHUYÊN MÔN & KỸ NĂNG */}
      <section>
        <SectionTitle icon={GraduationCap} title="Trình độ & Chuyên môn" />
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label htmlFor="teacher-degree" className="text-xs font-bold text-slate-700 dark:text-slate-300 ml-1">Bằng cấp cao nhất</label>
              <input id="teacher-degree" className="form-input-custom" placeholder="Thạc sĩ, Cử nhân..." value={formData.degree} onChange={e => setFormData({ ...formData, degree: e.target.value })} />
            </div>
            <div className="space-y-1">
              <label htmlFor="teacher-experience" className="text-xs font-bold text-slate-700 dark:text-slate-300 ml-1">Số năm kinh nghiệm</label>
              <input id="teacher-experience" type="number" className="form-input-custom tabular-nums" placeholder="VD: 5" value={formData.experience} onChange={e => setFormData({ ...formData, experience: e.target.value })} />
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor="teacher-specialization" className="text-xs font-bold text-slate-700 dark:text-slate-300 ml-1 flex items-center gap-1"><Award className="w-3 h-3 text-indigo-500" /> Mảng giảng dạy chính</label>
            <input id="teacher-specialization" className="form-input-custom" placeholder="Java, React, IELTS... (Cách nhau bằng dấu phẩy)" value={formData.specialization} onChange={e => setFormData({ ...formData, specialization: e.target.value })} />
          </div>
          <div className="space-y-1">
            <label htmlFor="teacher-skills" className="text-xs font-bold text-slate-700 dark:text-slate-300 ml-1">Kỹ năng chi tiết / Công nghệ</label>
            <input id="teacher-skills" className="form-input-custom" placeholder="Spring Boot, AWS, Speaking..." value={formData.skills} onChange={e => setFormData({ ...formData, skills: e.target.value })} />
          </div>
          <div className="space-y-1">
            <label htmlFor="teacher-bio" className="text-xs font-bold text-slate-700 dark:text-slate-300 ml-1">Giới thiệu ngắn</label>
            <textarea id="teacher-bio" rows={3} className="form-input-custom" placeholder="Mô tả tóm tắt về giảng viên..." value={formData.bio} onChange={e => setFormData({ ...formData, bio: e.target.value })} />
          </div>
        </div>
      </section>

      {/* 3. QUẢN LÝ & TÀI CHÍNH */}
      <section>
        <SectionTitle icon={Shield} title="Quản lý & Tài chính" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label htmlFor="teacher-contract-type" className="text-xs font-bold text-slate-700 dark:text-slate-300 ml-1">Hình thức hợp đồng</label>
            <select id="teacher-contract-type" className="form-input-custom font-bold text-indigo-700 dark:text-indigo-400" value={formData.type} onChange={e => setFormData({ ...formData, type: e.target.value })}>
              <option value="full-time" className="dark:bg-slate-900">Chính thức</option>
              <option value="part-time" className="dark:bg-slate-900">Bán thời gian</option>
              <option value="freelance" className="dark:bg-slate-900">Tự do</option>
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="teacher-status" className="text-xs font-bold text-slate-700 dark:text-slate-300 ml-1">Trạng thái công tác</label>
            <select id="teacher-status" className="form-input-custom font-bold text-emerald-700 dark:text-emerald-400" value={formData.status} onChange={e => setFormData({ ...formData, status: e.target.value })}>
              <option value="active" className="dark:bg-slate-900">Đang làm việc</option>
              <option value="on_leave" className="dark:bg-slate-900">Nghỉ phép</option>
              <option value="inactive" className="dark:bg-slate-900">Đã nghỉ việc</option>
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="teacher-base-salary" className="text-xs font-bold text-slate-700 dark:text-slate-300 ml-1">Lương cơ bản (VND)</label>
            <div className="relative">
              <input id="teacher-base-salary" type="number" className="form-input-custom pl-8 tabular-nums" placeholder="0" value={formData.baseSalary} onChange={e => setFormData({ ...formData, baseSalary: e.target.value })} />
              <DollarSign className="absolute left-3 top-3 w-4 h-4 text-slate-400" />
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor="teacher-hourly-rate" className="text-xs font-bold text-slate-700 dark:text-slate-300 ml-1">Thù lao mỗi giờ (VND)</label>
            <div className="relative">
              <input id="teacher-hourly-rate" type="number" className="form-input-custom pl-8 tabular-nums" placeholder="0" value={formData.hourlyRate} onChange={e => setFormData({ ...formData, hourlyRate: e.target.value })} />
              <Clock className="absolute left-3 top-3 w-4 h-4 text-slate-400" />
            </div>
          </div>
        </div>
      </section>

      {/* 4. TÀI KHOẢN NGÂN HÀNG */}
      <section className="p-4 bg-slate-50 dark:bg-slate-900/60 rounded-2xl border border-slate-200 dark:border-slate-800 mt-6">
        <SectionTitle icon={Landmark} title="Thông tin thanh toán" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <input aria-label="Tên ngân hàng" className="form-input-custom" placeholder="Tên ngân hàng" value={formData.bankInfo.bankName} onChange={e => setFormData({ ...formData, bankInfo: { ...formData.bankInfo, bankName: e.target.value } })} />
          <input aria-label="Số tài khoản" className="form-input-custom font-mono tabular-nums" placeholder="Số tài khoản" value={formData.bankInfo.accountNumber} onChange={e => setFormData({ ...formData, bankInfo: { ...formData.bankInfo, accountNumber: e.target.value } })} />
          <input aria-label="Chủ tài khoản" className="form-input-custom md:col-span-2" placeholder="Chủ tài khoản (Không dấu)" value={formData.bankInfo.accountHolder} onChange={e => setFormData({ ...formData, bankInfo: { ...formData.bankInfo, accountHolder: e.target.value.toUpperCase() } })} />
        </div>
      </section>

      {/* 5. MẠNG XÃ HỘI */}
      <section>
        <SectionTitle icon={Globe} title="Liên kết Profile" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="relative">
            <input aria-label="LinkedIn URL" className="form-input-custom pl-10" placeholder="LinkedIn URL" value={formData.socialLinks.linkedin} onChange={e => setFormData({ ...formData, socialLinks: { ...formData.socialLinks, linkedin: e.target.value } })} />
            <Linkedin className="absolute left-3 top-3 w-4 h-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="relative">
            <input aria-label="GitHub URL" className="form-input-custom pl-10" placeholder="GitHub URL" value={formData.socialLinks.github} onChange={e => setFormData({ ...formData, socialLinks: { ...formData.socialLinks, github: e.target.value } })} />
            <Github className="absolute left-3 top-3 w-4 h-4 text-slate-700 dark:text-slate-300" />
          </div>
        </div>
      </section>

      {/* 6. TÀI KHOẢN ĐĂNG NHẬP COI THI & KHẢO THÍ */}
      <section className="p-4 bg-indigo-50/70 dark:bg-indigo-950/30 rounded-2xl border border-indigo-100 dark:border-indigo-900/40 space-y-3 mt-6">
        <SectionTitle icon={KeyRound} title="Tài khoản đăng nhập coi thi & Mật khẩu" />
        <div className="flex items-start gap-2.5 text-xs text-indigo-900 dark:text-indigo-200">
          <ShieldCheck className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
          <span>
            <strong>Quy chế tài khoản:</strong> Giảng viên / Giám thị đăng nhập vào hệ thống coi thi bằng <strong>Email giảng viên</strong> và <strong>Mật khẩu</strong> cấp tại đây. Mặc định là <code className="font-mono font-bold text-indigo-600 dark:text-indigo-400">123456</code> nếu để trống.
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
          <div className="space-y-1.5">
            <label htmlFor="teacher-password" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between">
              <span>Mật khẩu tài khoản</span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-normal">
                {initialData ? '(Bỏ trống = Giữ nguyên pass cũ)' : '(Mặc định nếu để trống: 123456)'}
              </span>
            </label>
            <div className="relative">
              <input
                id="teacher-password"
                type={showPassword ? 'text' : 'password'}
                value={formData.password}
                onChange={e => setFormData({ ...formData, password: e.target.value })}
                placeholder={initialData ? 'Nhập mật khẩu mới (hoặc để trống)...' : 'Mặc định: 123456'}
                className="form-input-custom pr-10 font-mono"
              />
              <button
                type="button"
                aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 p-0.5 cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setFormData((prev: any) => ({ ...prev, password: '123456' }))}
              className="flex-1 py-2.5 px-3 bg-white dark:bg-slate-900 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
            >
              <KeyRound className="w-3.5 h-3.5" /> Gán "123456"
            </button>
            {initialData && (
              <button
                type="button"
                onClick={() => setFormData((prev: any) => ({ ...prev, password: '' }))}
                className="py-2.5 px-3 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs font-semibold rounded-xl transition-all cursor-pointer"
              >
                Xóa ô
              </button>
            )}
          </div>
        </div>
      </section>

      {/* FOOTER BUTTONS */}
      <div className="flex gap-3 pt-6 border-t border-slate-200 dark:border-slate-800 sticky bottom-0 bg-white dark:bg-slate-900 z-10">
        <button type="button" onClick={onCancel} disabled={isSubmitting} className="flex-1 py-3.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold rounded-2xl hover:bg-slate-200 dark:hover:bg-slate-700 transition-all cursor-pointer disabled:opacity-50">Hủy bỏ</button>
        <button type="submit" disabled={isSubmitting} className="flex-[2] py-3.5 bg-indigo-600 text-white font-bold rounded-2xl shadow-xl hover:bg-indigo-700 transition-all cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2">
          {isSubmitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Đang lưu...</span>
            </>
          ) : (
            initialData ? 'Cập nhật hồ sơ' : 'Kích hoạt giảng viên mới'
          )}
        </button>
      </div>
    </form>
  );
}