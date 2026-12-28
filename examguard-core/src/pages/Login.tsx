import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import {
  ShieldCheck,
  Lock,
  Mail,
  Loader2,
  Fingerprint,
  ScanFace,
  Eye,
  EyeOff,
  AlertCircle,
  Sun,
  Moon,
  GraduationCap,
  User
} from 'lucide-react';
import { motion } from 'motion/react';
import { toast } from 'react-hot-toast';

const PIPELINE_STEPS = [
  {
    step: '01',
    title: 'Định danh sinh trắc',
    desc: 'YuNet & ArcFace 512-D chống giả mạo dưới 1s.'
  },
  {
    step: '02',
    title: 'Giám sát phòng 3D',
    desc: 'WebSocket thời gian thực và lọc cảnh báo giám thị.'
  },
  {
    step: '03',
    title: 'Rọc phách ẩn danh',
    desc: 'Tách danh tính chấm tự luận & lưu vết bất biến.'
  }
];

const DEMO_ACCOUNTS = [
  {
    id: 'admin',
    roleLabel: 'Quản trị',
    subLabel: 'Khảo thí',
    email: 'admin@examguard.edu.vn',
    icon: ShieldCheck
  },
  {
    id: 'teacher',
    roleLabel: 'Giảng viên',
    subLabel: 'Coi thi',
    email: 'anguyen@examguard.edu.vn',
    icon: GraduationCap
  },
  {
    id: 'student',
    roleLabel: 'Sinh viên',
    subLabel: 'Dự thi',
    email: 'son.luc@sinhvien.edu.vn',
    icon: User
  }
] as const;

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [mounted, setMounted] = useState(false);

  const { login } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from?.pathname || '/';

  const normalizedEmail = email.trim().toLowerCase();
  const selectedRole =
    normalizedEmail === 'admin@examguard.edu.vn'
      ? 'admin'
      : normalizedEmail === 'anguyen@examguard.edu.vn'
      ? 'teacher'
      : normalizedEmail === 'son.luc@sinhvien.edu.vn'
      ? 'student'
      : null;

  useEffect(() => {
    setMounted(true);
    let clearNoticeTimer: number | undefined;

    const applyAuthNotice = (notice: string | null) => {
      if (!notice) return;
      setErrorMessage(notice);
      toast.error(notice, { id: 'auth-force-logout-notice' });
      clearNoticeTimer = window.setTimeout(() => {
        try {
          window.sessionStorage.removeItem('examguard_auth_notice');
        } catch {
          // ignore
        }
      }, 1500);
    };

    try {
      const notice = window.sessionStorage.getItem('examguard_auth_notice');
      applyAuthNotice(notice);
    } catch {
      // ignore sessionStorage errors
    }

    const handleAuthNoticeEvent = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (detail) applyAuthNotice(detail);
    };

    window.addEventListener('examguard:auth-notice', handleAuthNoticeEvent);
    return () => {
      if (clearNoticeTimer) window.clearTimeout(clearNoticeTimer);
      window.removeEventListener('examguard:auth-notice', handleAuthNoticeEvent);
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setErrorMessage('');
    try {
      window.sessionStorage.removeItem('examguard_auth_notice');
    } catch {
      // ignore
    }

    try {
      await login(email, password);
      toast.success('Đăng nhập hệ thống thành công!');
      navigate(from, { replace: true });
    } catch (error: any) {
      const msg = error.response?.data?.message || error.message || 'Mật khẩu hoặc tài khoản không chính xác';
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] font-sans grid grid-cols-1 lg:grid-cols-12">
      {/* LEFT INSTITUTIONAL SHOWCASE (Committed Deep Academic Claret) */}
      <aside
        className="lg:col-span-7 bg-[var(--color-rail)] text-[var(--color-rail-ink)] p-6 sm:p-8 lg:p-10 flex flex-col justify-between gap-6 border-b lg:border-b-0 lg:border-r border-[var(--color-rail-border)]"
        style={{
          backgroundImage:
            'linear-gradient(rgba(255,255,255,0.03) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.03) 1px, transparent 1px)',
          backgroundSize: '32px 32px'
        }}
      >
        {/* Top Brand Header */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <img
              src="/logo.png"
              alt="ExamGuard AI Logo"
              className="w-11 h-11 object-contain rounded-lg bg-white/95 p-1 border border-white/20 shrink-0"
            />
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white">
                ExamGuard AI
              </h1>
              <p className="text-xs font-medium text-[var(--color-rail-muted)] truncate mt-0.5">
                Trường Đại học Nguyễn Trãi · Trung tâm Khảo thí
              </p>
            </div>
          </div>

          {/* Mobile Light/Dark Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
            className="lg:hidden min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg border border-white/20 text-[var(--color-rail-ink)] hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        {/* Middle Hero Statement & Framed Editorial Artwork */}
        <div className="space-y-5 my-auto">
          <div className="space-y-2">
            <h2 className="text-xl sm:text-2xl font-bold leading-snug tracking-tight text-white max-w-[34ch]">
              Nền tảng khảo thí trực tuyến bảo mật đa tầng và giám sát phòng thi 3D.
            </h2>
            <p className="text-xs sm:text-sm text-[var(--color-rail-muted)] leading-relaxed max-w-[58ch]">
              Thiết kế chuyên biệt cho phòng máy đại học — minh bạch từ khâu điểm danh khuôn mặt đến chấm rọc phách và công bố kết quả.
            </p>
          </div>

          <div className="rounded-lg border border-white/15 bg-black/25 p-1.5 overflow-hidden">
            <div className="rounded-md overflow-hidden bg-[#f7f6f2] dark:bg-[#22262e]">
              <img
                src="/illustrations/login-exam-hall.jpg"
                alt="Minh họa phòng khảo thí số Đại học Nguyễn Trãi với giám sát thông minh"
                className="w-full aspect-[16/9] max-h-[290px] object-cover dark:brightness-95 dark:contrast-105"
              />
            </div>
            <div className="px-2.5 pt-2 pb-1 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[var(--color-rail-muted)]">
              <span>Phòng khảo thí số · ĐH Nguyễn Trãi</span>
              <span>YuNet + ArcFace · 3D Realtime</span>
            </div>
          </div>

          {/* 3-Column Sequential Integrity Strip */}
          <ol className="hidden sm:grid sm:grid-cols-3 gap-2.5">
            {PIPELINE_STEPS.map((item) => (
              <li
                key={item.step}
                className="rounded-lg bg-white/[0.04] border border-white/10 p-3.5 space-y-1.5"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono tabular-nums text-[11px] font-bold px-1.5 py-0.5 rounded bg-white/10 text-white border border-white/15 shrink-0">
                    {item.step}
                  </span>
                  <span className="text-xs font-semibold text-white truncate">{item.title}</span>
                </div>
                <p className="text-[11px] text-[var(--color-rail-muted)] leading-relaxed">
                  {item.desc}
                </p>
              </li>
            ))}
          </ol>
        </div>

        {/* Bottom Left Colophon */}
        <div className="hidden lg:flex items-center justify-between pt-4 border-t border-[var(--color-rail-border)] text-xs text-[var(--color-rail-muted)]">
          <span>Đồ án Tốt nghiệp CNTT · NTU</span>
          <span className="font-mono tabular-nums">v2.0 · CPU-First ONNX</span>
        </div>
      </aside>

      {/* RIGHT SIGN-IN FOLIO (Archival Paper Ground with Subtle Ledger Dot Texture) */}
      <main
        className="lg:col-span-5 bg-[var(--color-paper)] flex flex-col justify-between p-6 sm:p-10 lg:p-12 relative"
        style={{
          backgroundImage: 'radial-gradient(var(--color-rule) 1px, transparent 1px)',
          backgroundSize: '24px 24px'
        }}
      >
        <div className="hidden lg:flex items-center justify-between">
          <div className="eg-state-cell eg-state-cell--safe font-mono">
            <span className="h-1.5 w-1.5 rounded-full bg-current" />
            <span>Cổng khảo thí trực tuyến · Sẵn sàng</span>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
            className="min-h-[36px] px-3 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:border-[var(--color-rule-strong)] text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            {isDark ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-[var(--color-electric)]" />}
            <span>{isDark ? 'Chế độ Sáng' : 'Chế độ Tối'}</span>
          </button>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: mounted ? 1 : 0, y: mounted ? 0 : 8 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          className="max-w-[420px] w-full mx-auto my-auto py-4"
        >
          {/* Top-Ruled Monograph Login Folio */}
          <div className="eg-hero-card rounded-lg p-6 sm:p-7">
            <div className="mb-5 pb-4 border-b border-[var(--color-rule)]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[var(--color-ink)]">
                  Đăng nhập hệ thống
                </h2>
                <span className="text-[11px] font-mono font-semibold text-[var(--color-muted)] shrink-0">
                  Tài khoản NTU
                </span>
              </div>
              <p className="text-xs text-[var(--color-muted)] mt-1 leading-relaxed">
                Sử dụng tài khoản Đại học Nguyễn Trãi để truy cập phiên khảo thí.
              </p>
            </div>

            {errorMessage && (
              <div
                role="alert"
                className="mb-5 p-3.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-rose-900 dark:text-rose-100">Đăng nhập không thành công</p>
                  <p className="mt-0.5 leading-relaxed">{errorMessage}</p>
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="login-email" className="block text-xs font-semibold text-[var(--color-ink-2)]">
                  Email nhà trường
                </label>
                <div className="relative group">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-muted)] group-focus-within:text-[var(--color-electric)] transition-colors pointer-events-none" />
                  <input
                    id="login-email"
                    type="email"
                    autoComplete="username"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (errorMessage) setErrorMessage('');
                    }}
                    className="w-full pl-10 pr-3.5 py-2.5 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-lg text-[var(--color-ink)] placeholder-[var(--color-muted)] focus:outline-none focus:border-[var(--color-focus)] focus:ring-2 focus:ring-[var(--color-electric)]/15 transition-colors text-base sm:text-sm"
                    placeholder="admin@examguard.edu.vn"
                    required
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="login-password" className="block text-xs font-semibold text-[var(--color-ink-2)]">
                  Mật khẩu
                </label>
                <div className="relative group">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-muted)] group-focus-within:text-[var(--color-electric)] transition-colors pointer-events-none" />
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errorMessage) setErrorMessage('');
                    }}
                    className="w-full pl-10 pr-11 py-2.5 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-lg text-[var(--color-ink)] placeholder-[var(--color-muted)] focus:outline-none focus:border-[var(--color-focus)] focus:ring-2 focus:ring-[var(--color-electric)]/15 transition-colors text-base sm:text-sm"
                    placeholder="••••••••••"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    aria-pressed={showPassword}
                    title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-md text-[var(--color-muted)] hover:text-[var(--color-ink)] transition-colors cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isLoading}
                  className="eg-btn-gradient w-full h-11 rounded-lg text-sm gap-2 disabled:opacity-60 cursor-pointer"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Đang đăng nhập…</span>
                    </>
                  ) : (
                    <>
                      <Fingerprint className="w-4 h-4" />
                      <span>Đăng nhập</span>
                    </>
                  )}
                </button>
              </div>
            </form>

            {/* Tactile Demo Role Selector (chỉ hiển thị ở môi trường phát triển DEV) */}
            {import.meta.env.DEV && (
            <div className="mt-6 pt-5 border-t border-[var(--color-rule)] space-y-2.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--color-muted)]">
                <span className="font-semibold">Tài khoản trải nghiệm ĐATN (DEV)</span>
                <span className="font-mono">Điền nhanh 1 chạm</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {DEMO_ACCOUNTS.map((acct) => {
                  const Icon = acct.icon;
                  const isActive = selectedRole === acct.id;
                  return (
                    <button
                      key={acct.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => {
                        setEmail(acct.email);
                        setPassword('123456');
                        if (errorMessage) setErrorMessage('');
                      }}
                      className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer flex flex-col gap-1 ${
                        isActive
                          ? 'border-[var(--color-electric)] bg-[var(--color-electric)]/10 text-[var(--color-ink)]'
                          : 'border-[var(--color-rule)] bg-[var(--color-paper-3)] text-[var(--color-ink)] hover:border-[var(--color-rule-strong)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <Icon
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isActive ? 'text-[var(--color-electric)]' : 'text-[var(--color-muted)]'
                          }`}
                        />
                        <span className="text-[11px] font-mono text-[var(--color-muted)] truncate">
                          {acct.subLabel}
                        </span>
                      </div>
                      <span className="text-xs font-semibold truncate">{acct.roleLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            )}
          </div>
        </motion.div>

        {/* Bottom Assurance & Colophon */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-2 text-[var(--color-muted)] text-xs pt-4 border-t border-[var(--color-rule)]">
          <div className="flex flex-wrap items-center justify-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              Mã hóa phiên thi
            </span>
            <span className="opacity-30">·</span>
            <span className="inline-flex items-center gap-1.5">
              <ScanFace className="w-3.5 h-3.5 text-[var(--color-electric)]" />
              Xác thực Face ID
            </span>
            <span className="opacity-30">·</span>
            <span className="inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              Chống gian lận SEB
            </span>
          </div>
          <span className="text-[11px]">© 2026 ExamGuard AI · ĐH Nguyễn Trãi</span>
        </div>
      </main>
    </div>
  );
}
