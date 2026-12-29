import { ReactNode, useMemo, useState, useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  GraduationCap,
  UserSquare2,
  Calendar,
  BookOpen,
  ClipboardCheck,
  Building2,
  Presentation,
  Award,
  Newspaper,
  ScanFace,
  FileCheck2,
  Eye,
  Monitor,
  Bell,
  Search,
  Moon,
  Sun,
  LogOut,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ShieldCheck,
  Users,
  Settings,
  Layers,
  Menu,
  X,
  ArrowRight,
  CheckCircle2,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { ConfirmDialog } from './ConfirmDialog';

export function foldVietnamese(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

interface NavItem {
  name: string;
  path: string;
  icon: any;
  permission?: string;
  badge?: string;
  category?: string;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const defaultNavGroups: NavGroup[] = [
  {
    title: 'Tổng quan',
    items: [
      { name: 'Tổng quan', path: '/', icon: LayoutDashboard, category: 'Tổng quan' },
      { name: 'Bản tin', path: '/newsfeed', icon: Newspaper, category: 'Tổng quan' },
    ]
  },
  {
    title: 'Khảo thí',
    items: [
      { name: 'Lịch & Ca thi', path: '/exam-sessions', icon: Calendar, category: 'Khảo thí' },
      { name: 'Đề thi', path: '/exam-papers', icon: BookOpen, category: 'Khảo thí' },
      { name: 'Giám thị 3D', path: '/live-proctor', icon: Eye, badge: 'Trực tiếp', category: 'Giám sát 3D' },
      { name: 'Duyệt điểm', path: '/grading-review', icon: FileCheck2, category: 'Khảo thí' },
      { name: 'Timeline & Biên bản', path: '/exam-timeline', icon: ClipboardCheck, category: 'Khảo thí' },
      { name: 'Báo cáo tổng hợp', path: '/consolidated-reports', icon: Layers, category: 'Khảo thí' },
      { name: 'Phòng thi', path: '/exam/take', icon: Monitor, category: 'Thí sinh' },
      { name: 'Bảng điểm ca thi', path: '/exam/result?view=lecturer', icon: Award, category: 'Kết quả' },
      { name: 'Bài thi thí sinh', path: '/exam/result?view=student', icon: ClipboardCheck, category: 'Kết quả' },
    ]
  },
  {
    title: 'Đào tạo',
    items: [
      { name: 'Sinh viên', path: '/students', icon: GraduationCap, category: 'Đào tạo' },
      { name: 'Giảng viên', path: '/teachers', icon: UserSquare2, category: 'Đào tạo' },
      { name: 'Lớp học phần', path: '/classes', icon: Presentation, category: 'Đào tạo' },
      { name: 'Học phần', path: '/courses', icon: Layers, category: 'Đào tạo' },
      { name: 'Cơ sở & Phòng thi', path: '/campuses', icon: Building2, category: 'Cơ sở' },
    ]
  },
  {
    title: 'Hệ thống',
    items: [
      { name: 'Xác thực khuôn mặt', path: '/face-kyc', icon: ScanFace, category: 'Sinh trắc học' },
      { name: 'Quản lý người dùng', path: '/users', icon: Users, category: 'Hệ thống' },
      { name: 'Phân quyền', path: '/permissions', icon: ShieldCheck, category: 'Bảo mật' },
      { name: 'Cài đặt', path: '/settings', icon: Settings, category: 'Hệ thống' },
    ]
  }
];

const getRoleDisplayName = (user: any): string => {
  if (!user) return 'Chưa đăng nhập';
  const roleNames: string[] = [];

  if (user.roles && Array.isArray(user.roles) && user.roles.length > 0) {
    user.roles.forEach((r: any) => {
      const name = typeof r === 'object' ? r?.name : r;
      if (name && !roleNames.includes(String(name))) roleNames.push(String(name));
    });
  } else if (user.roleNames && Array.isArray(user.roleNames) && user.roleNames.length > 0) {
    user.roleNames.forEach((name: string) => {
      if (name && !roleNames.includes(String(name))) roleNames.push(String(name));
    });
  } else if (user.role) {
    const name = typeof user.role === 'object' ? user.role?.name : user.role;
    if (name) roleNames.push(String(name));
  }

  if (roleNames.length === 0) return 'Thành viên Khảo thí';

  const displayList = roleNames.map(rawRole => {
    const roleLower = String(rawRole).toLowerCase().trim();
    switch (roleLower) {
      case 'admin':
      case 'superadmin':
        return 'Quản trị viên Khảo thí';
      case 'teacher':
      case 'giảng viên':
        return 'Giảng viên / Giám thị';
      case 'student':
      case 'sinh viên':
        return 'Sinh viên Dự thi';
      case 'academic':
      case 'giáo vụ':
        return 'Giáo vụ Đào tạo';
      case 'inspector':
      case 'thanh_tra':
      case 'thanh tra':
        return 'Thanh tra Khảo thí';
      default:
        return rawRole;
    }
  });

  return displayList.join(' · ');
};

export function Layout({ children }: { children: ReactNode }) {
  const { user, logout, hasRole, loading } = useAuth();
  const { isDark, toggleTheme } = useTheme();

  const location = useLocation();
  const navigate = useNavigate();

  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(() => {
    const saved = localStorage.getItem('examguard_sidebar_collapsed');
    return saved === 'true';
  });
  const [isLogoutModalOpen, setIsLogoutModalOpen] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<string[]>([]);
  const [hoveredItem, setHoveredItem] = useState<string | null>(null);

  // Command Palette (Ctrl+K / Cmd+K) & Notifications
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [paletteSearch, setPaletteSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);

  const notificationsRef = useRef<HTMLDivElement | null>(null);
  const paletteListRef = useRef<HTMLDivElement | null>(null);

  const isNavItemActive = (itemPath: string): boolean => {
    if (itemPath.includes('?')) {
      return `${location.pathname}${location.search}` === itemPath;
    }
    if (itemPath === '/') {
      return location.pathname === '/';
    }
    return location.pathname === itemPath || location.pathname.startsWith(`${itemPath}/`);
  };

  // Lưu trạng thái thu gọn sidebar
  useEffect(() => {
    localStorage.setItem('examguard_sidebar_collapsed', String(isCollapsed));
  }, [isCollapsed]);

  // Đóng popover thông báo khi click ra ngoài
  useEffect(() => {
    if (!isNotificationsOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (notificationsRef.current && !notificationsRef.current.contains(event.target as Node)) {
        setIsNotificationsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isNotificationsOpen]);

  // Phím tắt Ctrl+K / Cmd+K & Escape toàn cục
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => {
          const next = !prev;
          if (next) setActiveIndex(0);
          return next;
        });
      }
      if (e.key === 'Escape') {
        setIsCommandPaletteOpen(false);
        setIsNotificationsOpen(false);
        setIsMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Xác định danh sách menu theo vai trò người dùng
  const isAdmin = hasRole('admin') || hasRole('superadmin');
  const isInspector = (hasRole('inspector') || hasRole('thanh_tra')) && !isAdmin && !hasRole('academic');

  const roleNavGroups = useMemo<NavGroup[]>(() => {
    if (loading || !user) return [];

    const isStudent = hasRole('student') && !isAdmin;
    const isTeacher = hasRole('teacher') && !isAdmin && !hasRole('academic');

    if (isStudent) {
      return [
        {
          title: 'Cổng Thí Sinh',
          items: [
            { name: 'Trang chủ', path: '/', icon: LayoutDashboard, category: 'Thí sinh' },
            { name: 'Hồ sơ & Lịch thi', path: '/student', icon: GraduationCap, category: 'Thí sinh' },
            { name: 'Vào phòng thi', path: '/exam/take', icon: Monitor, category: 'Làm bài' },
            { name: 'Kết quả thi', path: '/exam/result?view=student', icon: ClipboardCheck, category: 'Kết quả' },
          ]
        },
        {
          title: 'Thông tin',
          items: [
            { name: 'Bản tin', path: '/newsfeed', icon: Newspaper, category: 'Thông tin' },
          ]
        }
      ];
    }

    if (isInspector) {
      return [
        {
          title: 'Tổng quan',
          items: [
            { name: 'Tổng quan', path: '/', icon: LayoutDashboard, category: 'Tổng quan' },
            { name: 'Bản tin', path: '/newsfeed', icon: Newspaper, category: 'Tổng quan' },
          ]
        },
        {
          title: 'Thanh tra Khảo thí',
          items: [
            { name: 'Timeline & Biên bản', path: '/exam-timeline', icon: ClipboardCheck, category: 'Thanh tra' },
            { name: 'Cổng cá nhân', path: '/student', icon: GraduationCap, category: 'Cá nhân' },
          ]
        }
      ];
    }

    if (isTeacher) {
      return [
        {
          title: 'Giảng viên',
          items: [
            { name: 'Tổng quan', path: '/', icon: LayoutDashboard, category: 'Giảng viên' },
            { name: 'Hồ sơ giảng viên', path: '/teacher', icon: UserSquare2, category: 'Giảng viên' },
            { name: 'Bản tin', path: '/newsfeed', icon: Newspaper, category: 'Thông tin' },
          ]
        },
        {
          title: 'Khảo thí',
          items: [
            { name: 'Giám thị 3D', path: '/live-proctor', icon: Eye, badge: 'Trực tiếp', category: 'Giám sát 3D' },
            { name: 'Duyệt điểm', path: '/grading-review', icon: FileCheck2, category: 'Khảo thí' },
            { name: 'Timeline & Biên bản', path: '/exam-timeline', icon: ClipboardCheck, category: 'Khảo thí' },
            { name: 'Đề thi', path: '/exam-papers', icon: BookOpen, category: 'Khảo thí' },
            { name: 'Lịch & Ca thi', path: '/exam-sessions', icon: Calendar, category: 'Khảo thí' },
            { name: 'Bảng điểm', path: '/exam/result?view=lecturer', icon: Award, category: 'Kết quả' },
            { name: 'Bài thi thí sinh', path: '/exam/result?view=student', icon: ClipboardCheck, category: 'Kết quả' },
          ]
        },
        {
          title: 'Đào tạo',
          items: [
            { name: 'Lớp học phần', path: '/classes', icon: Presentation, category: 'Đào tạo' },
            { name: 'Sinh viên', path: '/students', icon: GraduationCap, category: 'Đào tạo' },
          ]
        }
      ];
    }

    if (!isAdmin) {
      const adminOnlyPaths = new Set(['/users', '/permissions', '/settings']);
      return defaultNavGroups
        .map((group) => ({
          ...group,
          items: group.items.filter((item) => !adminOnlyPaths.has(item.path)),
        }))
        .filter((group) => group.items.length > 0);
    }

    return defaultNavGroups;
  }, [user, loading, hasRole, isAdmin, isInspector]);

  useEffect(() => {
    if (roleNavGroups.length > 0) {
      setExpandedGroups(roleNavGroups.map((g) => g.title));
    }
  }, [roleNavGroups]);

  const allPaletteActions = useMemo(() => {
    const actions: Array<{ name: string; path: string; icon: any; category: string; badge?: string }> = [];
    roleNavGroups.forEach((g) => {
      g.items.forEach((it) => {
        actions.push({
          name: it.name,
          path: it.path,
          icon: it.icon,
          category: it.category || g.title,
          badge: it.badge
        });
      });
    });

    actions.push(
      { name: 'Đổi giao diện Sáng / Tối', path: '#toggle-theme', icon: isDark ? Sun : Moon, category: 'Tùy chỉnh' },
      { name: 'Đăng xuất', path: '#logout', icon: LogOut, category: 'Tài khoản' }
    );

    if (!paletteSearch.trim()) return actions;
    const rawQ = paletteSearch.toLowerCase().trim();
    const foldedQ = foldVietnamese(paletteSearch);
    return actions.filter((a) => {
      const nameLow = a.name.toLowerCase();
      const catLow = a.category.toLowerCase();
      if (nameLow.includes(rawQ) || catLow.includes(rawQ)) return true;
      return (
        foldVietnamese(a.name).includes(foldedQ) ||
        foldVietnamese(a.category).includes(foldedQ) ||
        foldVietnamese(a.path).includes(foldedQ)
      );
    });
  }, [roleNavGroups, paletteSearch, isDark]);

  // Giữ activeIndex hợp lệ và cuộn theo bàn phím
  useEffect(() => {
    setActiveIndex(0);
  }, [paletteSearch, isCommandPaletteOpen]);

  useEffect(() => {
    if (!isCommandPaletteOpen || !paletteListRef.current) return;
    const activeEl = paletteListRef.current.querySelector<HTMLButtonElement>(`[data-palette-idx="${activeIndex}"]`);
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, isCommandPaletteOpen]);

  const toggleGroup = (title: string) => {
    setExpandedGroups((prev) =>
      prev.includes(title) ? prev.filter((t) => t !== title) : [...prev, title]
    );
  };

  const confirmLogout = () => {
    setIsLogoutModalOpen(false);
    logout();
    navigate('/login');
  };

  const handlePaletteSelect = (path: string) => {
    setIsCommandPaletteOpen(false);
    setPaletteSearch('');
    setActiveIndex(0);
    if (path === '#toggle-theme') {
      toggleTheme();
    } else if (path === '#logout') {
      setIsLogoutModalOpen(true);
    } else {
      navigate(path);
    }
  };

  const handlePaletteInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (allPaletteActions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % allPaletteActions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + allPaletteActions.length) % allPaletteActions.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = allPaletteActions[activeIndex] || allPaletteActions[0];
      if (target) handlePaletteSelect(target.path);
    }
  };

  return (
    <div className="flex h-screen overflow-hidden font-sans relative bg-[var(--color-paper)] text-[var(--color-ink)]">
      {/* Skip-to-Content Link for Keyboard Navigation */}
      <a
        href="#main-content"
        onClick={(e) => {
          const mainEl = document.getElementById('main-content');
          if (mainEl) {
            e.preventDefault();
            mainEl.focus();
          }
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-4 focus:py-2 focus:rounded-xl focus:bg-[var(--color-accent)] focus:text-white focus:text-xs focus:font-bold focus:shadow-lg"
      >
        Bỏ qua điều hướng tới nội dung chính
      </a>

      {/* ── LOGOUT DIALOG ── */}
      <ConfirmDialog
        isOpen={isLogoutModalOpen}
        onClose={() => setIsLogoutModalOpen(false)}
        onConfirm={confirmLogout}
        title="Đăng xuất"
        description="Bạn muốn đăng xuất khỏi phiên làm việc hiện tại?"
        confirmLabel="Đăng xuất"
        cancelLabel="Ở lại"
        variant="danger"
      />

      {/* ── COMMAND PALETTE MODAL (Ctrl + K) ── */}
      <AnimatePresence>
        {isCommandPaletteOpen && (
          <div className="fixed inset-0 z-50 flex items-start justify-center pt-20 px-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsCommandPaletteOpen(false)}
              aria-hidden="true"
              className="fixed inset-0 bg-[#18181B]/60 backdrop-blur-xs"
            />
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Tìm kiếm nhanh điều hướng"
              initial={{ opacity: 0, scale: 0.98, y: -6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98, y: -6 }}
              transition={{ duration: 0.12 }}
              className="relative w-full max-w-xl rounded-xl eg-folio-accent bg-[var(--color-paper-2)] border border-[var(--color-rule)] shadow-xl overflow-hidden z-10"
            >
              <div className="flex items-center px-4 py-3 border-b border-[var(--color-rule)]">
                <Search className="w-5 h-5 text-[var(--color-muted)] mr-3 shrink-0" />
                <input
                  type="text"
                  autoFocus
                  value={paletteSearch}
                  onChange={(e) => setPaletteSearch(e.target.value)}
                  onKeyDown={handlePaletteInputKeyDown}
                  placeholder="Tìm trang, ca thi, chức năng…"
                  aria-label="Từ khóa tìm kiếm nhanh"
                  className="w-full bg-transparent text-sm font-medium text-[var(--color-ink)] placeholder:text-[var(--color-muted)] outline-none"
                />
                <button
                  type="button"
                  onClick={() => setIsCommandPaletteOpen(false)}
                  aria-label="Đóng bảng tìm kiếm"
                  className="px-2 py-1 text-[11px] font-mono font-bold rounded bg-[var(--color-paper-3)] text-[var(--color-muted)] border border-[var(--color-rule)] hover:text-[var(--color-ink)] cursor-pointer"
                >
                  ESC
                </button>
              </div>

              <div ref={paletteListRef} className="max-h-80 overflow-y-auto p-2 space-y-1">
                {allPaletteActions.length > 0 ? (
                  allPaletteActions.map((act, idx) => {
                    const Icon = act.icon;
                    const isActive = idx === activeIndex;
                    return (
                      <button
                        type="button"
                        key={act.name}
                        data-palette-idx={idx}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => handlePaletteSelect(act.path)}
                        className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-left text-xs font-semibold transition-colors group cursor-pointer ${
                          isActive
                            ? 'bg-[var(--color-electric)]/12 text-[var(--color-electric)] dark:text-[var(--color-azure)]'
                            : 'text-[var(--color-ink-2)] hover:bg-[var(--color-paper-3)]'
                        }`}
                      >
                        <div className="flex items-center space-x-3 truncate min-w-0">
                          <div
                            className={`p-1.5 rounded-lg transition-colors ${
                              isActive
                                ? 'bg-[var(--color-electric)]/20 text-[var(--color-electric)] dark:text-[var(--color-azure)]'
                                : 'bg-[var(--color-paper-3)] text-[var(--color-muted)]'
                            }`}
                          >
                            <Icon className="w-4 h-4" />
                          </div>
                          <span className="truncate">{act.name}</span>
                        </div>
                        <div className="flex items-center space-x-2 shrink-0">
                          {act.badge && (
                            <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-[var(--color-electric)]/15 text-[var(--color-electric)] dark:text-[var(--color-azure)] border border-[var(--color-electric)]/30 font-bold">
                              {act.badge}
                            </span>
                          )}
                          <span className="text-[11px] text-[var(--color-muted)] font-normal">
                            {act.category}
                          </span>
                          <ArrowRight
                            className={`w-3.5 h-3.5 transition-all text-[var(--color-electric)] dark:text-[var(--color-azure)] ${
                              isActive ? 'opacity-100 translate-x-0' : 'opacity-0 -translate-x-1'
                            }`}
                          />
                        </div>
                      </button>
                    );
                  })
                ) : (
                  <div className="py-8 text-center text-xs text-[var(--color-muted)]">
                    Không tìm thấy mục nào khớp với &ldquo;{paletteSearch}&rdquo;
                  </div>
                )}
              </div>

              <div className="px-4 py-2 border-t border-[var(--color-rule)] bg-[var(--color-paper-3)] flex items-center justify-between text-[11px] text-[var(--color-muted)]">
                <span>↑ ↓ chọn · Enter mở · Esc đóng</span>
                <span className="font-mono font-semibold text-[var(--color-electric)] dark:text-[var(--color-azure)]">
                  ExamGuard AI
                </span>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── DESKTOP SIDEBAR (Committed Academic Claret Rail) ── */}
      <aside
        className={`hidden md:flex flex-col relative shrink-0 transition-[width] duration-200 ease-out border-r z-30 bg-[var(--color-rail)] border-[var(--color-rail-border)] text-[var(--color-rail-ink)] ${
          isCollapsed ? 'w-[64px]' : 'w-[240px]'
        }`}
      >
        <div className="h-13 flex items-center justify-between border-b border-[var(--color-rail-border)] px-3.5">
          <div className="flex items-center space-x-2.5 overflow-hidden">
            <img
              src="/logo.png"
              alt="ExamGuard AI"
              className="w-8 h-8 object-contain shrink-0 rounded-lg p-0.5 bg-white/95 border border-white/20"
            />
            {!isCollapsed && (
              <div className="min-w-0">
                <span className="text-sm font-bold tracking-tight text-white block leading-none">
                  ExamGuard AI
                </span>
                <span className="text-[11px] font-medium text-[var(--color-rail-muted)] block mt-0.5">
                  ĐH Nguyễn Trãi
                </span>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setIsCollapsed(!isCollapsed)}
            title={isCollapsed ? 'Mở rộng menu' : 'Thu gọn menu'}
            aria-label={isCollapsed ? 'Mở rộng menu điều hướng' : 'Thu gọn menu điều hướng'}
            className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-md border border-white/15 text-[var(--color-rail-muted)] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            {isCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav
          aria-label="Điều hướng chính"
          className="flex-1 px-2.5 pt-3 pb-10 space-y-4 overflow-y-auto overflow-x-hidden sidebar-scrollbar"
        >
          {roleNavGroups.map((group) => (
            <div key={group.title} className="space-y-0.5">
              {!isCollapsed && (
                <button
                  type="button"
                  onClick={() => toggleGroup(group.title)}
                  aria-expanded={expandedGroups.includes(group.title)}
                  className="flex items-center justify-between w-full px-2 py-1 text-[11px] font-semibold text-[var(--color-rail-muted)] uppercase tracking-wider hover:text-white transition-colors cursor-pointer"
                >
                  <span className="truncate">{group.title}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      expandedGroups.includes(group.title) ? '' : '-rotate-90'
                    }`}
                  />
                </button>
              )}

              {(isCollapsed || expandedGroups.includes(group.title)) && (
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const isActive = isNavItemActive(item.path);

                    return (
                      <div
                        key={item.path}
                        className="relative"
                        onMouseEnter={() => setHoveredItem(item.name)}
                        onMouseLeave={() => setHoveredItem(null)}
                      >
                        <Link
                          to={item.path}
                          aria-label={isCollapsed ? item.name : undefined}
                          title={isCollapsed ? item.name : undefined}
                          aria-current={isActive ? 'page' : undefined}
                          className={`flex items-center text-[13px] font-medium rounded-lg transition-colors duration-150 group relative ${
                            isCollapsed ? 'px-0 justify-center h-10' : 'px-2.5 py-2'
                          } ${
                            isActive
                              ? 'eg-nav-active text-white'
                              : 'text-[var(--color-rail-muted)] hover:bg-white/[0.07] hover:text-white'
                          }`}
                        >
                          <Icon
                            className={`w-4 h-4 shrink-0 transition-colors ${
                              isActive ? 'text-white' : 'text-[var(--color-rail-muted)] group-hover:text-white'
                            } ${isCollapsed ? '' : 'mr-2.5'}`}
                          />
                          {!isCollapsed && (
                            <>
                              <span className="truncate flex-1 tracking-tight">{item.name}</span>
                              {item.badge && (
                                <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded shrink-0 uppercase tracking-wider bg-white/15 text-white border border-white/15">
                                  {item.badge}
                                </span>
                              )}
                            </>
                          )}
                        </Link>

                        {isCollapsed && hoveredItem === item.name && (
                          <div className="absolute left-full ml-2.5 top-1/2 -translate-y-1/2 z-50 pointer-events-none">
                            <div className="px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap border bg-[var(--color-rail)] text-white border-white/20 flex items-center space-x-2">
                              <span>{item.name}</span>
                              {item.badge && (
                                <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white/15 text-white font-semibold">
                                  {item.badge}
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </nav>

        <div className="px-2.5 py-2.5 border-t border-[var(--color-rail-border)] bg-black/15 flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-white text-[var(--color-rail)] font-bold text-xs flex items-center justify-center shrink-0">
              {user?.fullName?.charAt(0)?.toUpperCase() || 'A'}
            </div>
            {!isCollapsed && (
              <div className="min-w-0 leading-tight">
                <p className="text-[11px] font-bold text-white truncate">
                  {user?.fullName || 'Quản trị'}
                </p>
                <p className="text-[10.5px] text-[var(--color-rail-muted)] truncate">
                  {isAdmin ? 'Ban Khảo thí' : getRoleDisplayName(user)}
                </p>
              </div>
            )}
          </div>

          {!isCollapsed && (
            <div className="flex items-center space-x-1 shrink-0">
              <button
                type="button"
                onClick={toggleTheme}
                title={isDark ? 'Chuyển sang chế độ Sáng' : 'Chuyển sang chế độ Tối'}
                aria-label={isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
                className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-md border border-white/15 text-[var(--color-rail-muted)] hover:text-white hover:bg-white/10 transition cursor-pointer"
              >
                {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => setIsLogoutModalOpen(true)}
                title="Đăng xuất"
                aria-label="Đăng xuất khỏi hệ thống"
                className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-md border border-transparent text-[var(--color-rail-muted)] hover:text-white hover:bg-white/10 transition cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* ── MOBILE HEADER BAR (Committed Claret Header) ── */}
      <header className="md:hidden fixed top-0 left-0 right-0 h-14 border-b border-[var(--color-rail-border)] bg-[var(--color-rail)] text-[var(--color-rail-ink)] z-40 flex items-center justify-between px-4">
        <div className="flex items-center space-x-2">
          <img
            src="/logo.png"
            alt="ExamGuard AI"
            className="w-7 h-7 object-contain rounded-md bg-white/95 p-0.5"
          />
          <span className="font-bold text-sm tracking-tight text-white">ExamGuard AI</span>
        </div>
        <div className="flex items-center space-x-2">
          <button
            type="button"
            onClick={() => setIsCommandPaletteOpen(true)}
            aria-label="Mở tìm kiếm nhanh"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg border border-white/15 text-[var(--color-rail-ink)] hover:bg-white/10 cursor-pointer"
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Đổi sang giao diện Sáng' : 'Đổi sang giao diện Tối'}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg border border-white/15 text-[var(--color-rail-ink)] hover:bg-white/10 cursor-pointer"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            aria-label={isMobileMenuOpen ? 'Đóng menu điều hướng' : 'Mở menu điều hướng'}
            aria-expanded={isMobileMenuOpen}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg border border-white/15 text-[var(--color-rail-ink)] hover:bg-white/10 cursor-pointer"
          >
            {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {/* Mobile Drawer + Backdrop */}
      <AnimatePresence>
        {isMobileMenuOpen && (
          <div className="md:hidden fixed inset-0 z-50">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsMobileMenuOpen(false)}
              aria-hidden="true"
              className="fixed inset-0 bg-[#18181B]/65 backdrop-blur-xs"
            />
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Menu điều hướng"
              initial={{ opacity: 0, x: -280 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -280 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-y-0 left-0 w-72 z-10 flex flex-col border-r border-[var(--color-rail-border)] bg-[var(--color-rail)] text-[var(--color-rail-ink)]"
            >
              <div className="flex items-center justify-between border-b border-[var(--color-rail-border)] px-4 py-3">
                <span className="font-bold text-sm text-white">Danh Mục Khảo Thí</span>
                <button
                  type="button"
                  onClick={() => setIsMobileMenuOpen(false)}
                  aria-label="Đóng menu điều hướng"
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[var(--color-rail-muted)] hover:text-white hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav aria-label="Menu di động" className="flex-1 p-4 space-y-4 overflow-y-auto">
                {roleNavGroups.map((group) => (
                  <div key={group.title} className="space-y-1">
                    <span className="text-[11px] font-bold text-[var(--color-rail-muted)] uppercase tracking-wider block px-2">
                      {group.title}
                    </span>
                    {group.items.map((item) => {
                      const active = isNavItemActive(item.path);
                      return (
                        <Link
                          key={item.path}
                          to={item.path}
                          aria-current={active ? 'page' : undefined}
                          onClick={() => setIsMobileMenuOpen(false)}
                          className={`flex items-center min-h-[40px] px-3 py-2 text-xs font-semibold rounded-lg ${
                            active
                              ? 'eg-nav-active text-white'
                              : 'text-[var(--color-rail-muted)] hover:bg-white/10 hover:text-white'
                          }`}
                        >
                          <item.icon className="w-4 h-4 mr-2.5 shrink-0" />
                          <span className="truncate">{item.name}</span>
                        </Link>
                      );
                    })}
                  </div>
                ))}
              </nav>
              <div className="p-4 border-t border-[var(--color-rail-border)] bg-black/15 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white truncate">{user?.fullName || 'Quản trị viên'}</p>
                  <p className="text-[11px] text-[var(--color-rail-muted)] truncate">
                    {getRoleDisplayName(user)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    setIsLogoutModalOpen(true);
                  }}
                  aria-label="Đăng xuất"
                  className="min-h-[40px] px-3 py-2 rounded-lg bg-white/10 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-white/20 cursor-pointer shrink-0"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Đăng xuất</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── MAIN CONTENT AREA ── */}
      <div className="flex-1 flex flex-col h-screen overflow-hidden relative">
        {/* Top Command Bar (Archival Monograph Paper) */}
        <header className="h-13 border-b border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink)] hidden md:flex items-center justify-between px-6 shrink-0 z-20 sticky top-0">
          <div className="flex items-center space-x-3 w-80 lg:w-96">
            <button
              type="button"
              onClick={() => setIsCommandPaletteOpen(true)}
              className="flex items-center w-full px-3 py-1.5 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-[var(--color-muted)] hover:border-[var(--color-rule-strong)] hover:text-[var(--color-ink)] text-xs transition-colors cursor-pointer whitespace-nowrap"
            >
              <Search className="w-3.5 h-3.5 mr-2 shrink-0 text-[var(--color-electric)]" />
              <span className="text-xs truncate flex-1 text-left">Tìm nhanh ca thi, phòng, thí sinh…</span>
              <kbd className="px-1.5 py-0.5 text-[11px] font-mono font-semibold rounded border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink-2)]">
                ⌘K
              </kbd>
            </button>
          </div>

          <div className="flex items-center space-x-2.5">
            <div className="hidden lg:inline-flex eg-state-cell eg-state-cell--safe font-mono">
              <span className="h-1.5 w-1.5 rounded-full bg-current" />
              <span>
                {hasRole('student') && !isAdmin
                  ? 'Thí sinh · Sẵn sàng'
                  : isInspector
                  ? 'Thanh tra · Kết nối'
                  : hasRole('teacher') && !isAdmin && !hasRole('academic')
                  ? 'Giám thị 3D · Kết nối'
                  : 'Cụm khảo thí · Kết nối'}
              </span>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              title={isDark ? 'Chuyển sang chế độ Sáng' : 'Chuyển sang chế độ Tối'}
              aria-label={isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:border-[var(--color-rule-strong)] transition cursor-pointer"
            >
              {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-[var(--color-electric)]" />}
            </button>

            <div ref={notificationsRef} className="relative">
              <button
                type="button"
                onClick={() => setIsNotificationsOpen(!isNotificationsOpen)}
                title="Thông báo"
                aria-label="Thông báo"
                aria-expanded={isNotificationsOpen}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:border-[var(--color-rule-strong)] transition relative cursor-pointer"
              >
                <Bell className="w-4 h-4" />
              </button>

              <AnimatePresence>
                {isNotificationsOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 8, scale: 0.97 }}
                    transition={{ duration: 0.14 }}
                    className="absolute right-0 mt-2 w-80 rounded-xl eg-folio-accent bg-[var(--color-paper-2)] border border-[var(--color-rule)] p-3.5 z-50 text-[var(--color-ink)] shadow-lg"
                  >
                    <div className="flex items-center justify-between pb-2.5 border-b border-[var(--color-rule)]">
                      <span className="text-xs font-bold">Thông báo hệ thống</span>
                      <span className="text-[11px] font-mono text-[var(--color-muted)]">
                        Phiên hiện tại
                      </span>
                    </div>
                    <div className="py-3 space-y-2.5 text-xs">
                      <div className="p-2.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)]">
                        <p className="font-semibold flex items-center gap-1.5 text-[var(--color-ink)]">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <span>Cổng khảo thí đã kết nối</span>
                        </p>
                        <p className="text-[11px] text-[var(--color-muted)] mt-1 leading-relaxed">
                          Xem lịch thi, quy chế và thông báo mới tại Bản tin.
                        </p>
                      </div>
                      <Link
                        to="/newsfeed"
                        onClick={() => setIsNotificationsOpen(false)}
                        className="w-full min-h-[36px] px-3 py-2 rounded-lg bg-[var(--color-electric)]/10 border border-[var(--color-electric)]/25 text-[var(--color-electric)] font-semibold flex items-center justify-between hover:bg-[var(--color-electric)]/15 transition-colors"
                      >
                        <span>Mở Bản tin</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </header>

        {/* Scrollable Page Body */}
        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 overflow-y-auto pt-14 md:pt-0 bg-[var(--color-paper)] transition-colors duration-200 focus:outline-none"
        >
          <div className="w-full max-w-[1600px] mx-auto p-4 sm:p-6 lg:p-8 space-y-6">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
