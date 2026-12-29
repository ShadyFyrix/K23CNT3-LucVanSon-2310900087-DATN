import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  Newspaper, Pin, Heart, MessageSquare, Send, Plus, Search,
  Shield, Building2, Users, User, X, Paperclip,
  Megaphone, Award, FileText, Calendar,
  ChevronDown, ChevronUp, Eye, ExternalLink
} from 'lucide-react';
import { apiClient } from '../api/apiClient';
import { useAuth } from '../context/AuthContext';
import { toast } from 'react-hot-toast';
import { AceternityPageBanner } from '../components/ui/aceternity-examguard';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Modal } from '../components/Modal';

const CATEGORY_MAP: Record<string, { label: string; icon: any; color: string; badge: string }> = {
  announcement: { label: 'Thông báo khảo thí & Lịch thi', icon: Megaphone, color: 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/60', badge: 'bg-amber-600' },
  event: { label: 'Sự kiện thi & Hướng dẫn', icon: Calendar, color: 'text-sky-700 dark:text-sky-400 bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-800/60', badge: 'bg-sky-600' },
  policy: { label: 'Quy chế thi & Kỷ luật phòng thi', icon: FileText, color: 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/60', badge: 'bg-emerald-600' },
  recognition: { label: 'Công bố điểm & Khen thưởng', icon: Award, color: 'text-rose-500 bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/60', badge: 'bg-rose-500' },
  general: { label: 'Tin tức chung', icon: Newspaper, color: 'text-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800/60', badge: 'bg-indigo-500' }
};

function sanitizeSafeUrl(rawUrl: unknown, allowExternal = true): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  if (!allowExternal) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export default function Newsfeed() {
  const navigate = useNavigate();
  const { user, can, hasRole } = useAuth();
  const canCreatePost = hasRole('admin') || hasRole('superadmin') || hasRole('academic') || hasRole('teacher') || can('create_post');
  const isManager = hasRole('admin') || hasRole('superadmin') || hasRole('academic') || hasRole('teacher');

  const [posts, setPosts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeCategory, setActiveCategory] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');

  // 1 thời điểm chỉ cho phép mở rộng 1 bản tin duy nhất để đọc
  const [expandedPostId, setExpandedPostId] = useState<string | null>(null);

  // Create Modal State
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [deletingPost, setDeletingPost] = useState(false);
  const [newPost, setNewPost] = useState({
    title: '',
    content: '',
    category: 'announcement',
    isPinned: false,
    targetType: 'all',
    targetDepartments: [] as string[],
    targetRoles: [] as string[],
    targetUsers: [] as string[],
    attachmentUrl: '',
    actionLink: '',
    actionText: '',
    examSessionCode: ''
  });

  // Comment Inputs state for each post
  const [commentInputs, setCommentInputs] = useState<Record<string, string>>({});

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      const resPosts = await apiClient
        .get(`/posts?category=${activeCategory}&search=${searchTerm}`)
        .catch(() => ({ data: { success: true, data: [] } }));

      if (resPosts.data?.success && Array.isArray(resPosts.data.data)) {
        setPosts(resPosts.data.data);
      }
    } catch (_) {
      setPosts([]);
    } finally {
      setLoading(false);
    }
  }, [activeCategory, searchTerm]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const hasActiveFilter = Boolean(searchTerm.trim() || activeCategory !== 'all');

  const createSubmittingRef = React.useRef(false);
  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (createSubmittingRef.current) return;
    if (!newPost.title.trim() || !newPost.content.trim()) {
      return toast.error("Vui lòng nhập đầy đủ tiêu đề và nội dung thông báo");
    }
    if (newPost.targetType === 'roles' && newPost.targetRoles.length === 0) {
      return toast.error("Vui lòng chọn ít nhất một vai trò nhận thông báo");
    }

    createSubmittingRef.current = true;
    try {
      setSubmitting(true);
      const payload = {
        ...newPost,
        attachments: newPost.attachmentUrl.trim() ? [newPost.attachmentUrl.trim()] : []
      };

      const res = await apiClient.post('/posts', payload);
      if (res.data.success) {
        toast.success("Đã đăng thông báo khảo thí & học vụ thành công!");
        setIsCreateModalOpen(false);
        setNewPost({
          title: '',
          content: '',
          category: 'announcement',
          isPinned: false,
          targetType: 'all',
          targetDepartments: [],
          targetRoles: [],
          targetUsers: [],
          attachmentUrl: '',
          actionLink: '',
          actionText: '',
          examSessionCode: ''
        });
        fetchData();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Không thể đăng bản tin");
    } finally {
      createSubmittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleToggleLike = async (postId: string) => {
    try {
      const res = await apiClient.post(`/posts/${postId}/like`);
      if (res.data.success) {
        setPosts(prev => prev.map(p => {
          if (p._id === postId) {
            const userId = user?._id || (user as any)?.id;
            const currentLikes = p.likes || [];
            const hasLiked = currentLikes.some((u: any) => (u._id || u).toString() === userId?.toString());
            const newLikes = hasLiked
              ? currentLikes.filter((u: any) => (u._id || u).toString() !== userId?.toString())
              : [...currentLikes, userId];
            return { ...p, likes: newLikes };
          }
          return p;
        }));
      }
    } catch (err) {
      toast.error("Lỗi tương tác bài viết");
    }
  };

  const handleTogglePin = async (postId: string, currentStatus: boolean) => {
    try {
      const res = await apiClient.put(`/posts/${postId}`, { isPinned: !currentStatus });
      if (res.data.success) {
        toast.success(!currentStatus ? "Đã ghim bài viết lên đầu trang" : "Đã bỏ ghim bài viết");
        fetchData();
      }
    } catch (err) {
      toast.error("Không thể thay đổi trạng thái ghim");
    }
  };

  const handleAddComment = async (postId: string) => {
    const text = commentInputs[postId];
    if (!text || !text.trim()) return;

    try {
      const res = await apiClient.post(`/posts/${postId}/comments`, { content: text });
      if (res.data.success) {
        setCommentInputs(prev => ({ ...prev, [postId]: '' }));
        setPosts(prev => prev.map(p => p._id === postId ? { ...p, comments: res.data.data } : p));
        toast.success("Đã đăng bình luận");
      }
    } catch (err) {
      toast.error("Không thể đăng bình luận");
    }
  };

  const handleConfirmDeletePost = async () => {
    if (!deleteTargetId) return;
    try {
      setDeletingPost(true);
      const res = await apiClient.delete(`/posts/${deleteTargetId}`);
      if (res.data.success) {
        toast.success("Đã xóa thông báo");
        if (expandedPostId === deleteTargetId) setExpandedPostId(null);
        setDeleteTargetId(null);
        fetchData();
      }
    } catch (err) {
      toast.error("Không thể xóa thông báo");
    } finally {
      setDeletingPost(false);
    }
  };

  const toggleExpandPost = (postId: string) => {
    if (expandedPostId === postId) {
      setExpandedPostId(null);
    } else {
      setExpandedPostId(postId);
    }
  };

  const applyTemplate = (type: 'schedule' | 'grade' | 'policy') => {
    if (type === 'schedule') {
      setNewPost({
        title: '[Khảo thí] Lịch thi học kỳ 1 và hướng dẫn vào phòng thi',
        content: `Hội đồng Khảo thí thông báo lịch thi Kết thúc Học phần Học kỳ 1. Thí sinh và cán bộ coi thi thực hiện xác thực khuôn mặt trước giờ mở phòng 15 phút.\n\nYêu cầu:\n1. Mang thẻ sinh viên hoặc CCCD để đối soát tại phòng thi.\n2. Kiểm tra trạng thái xác thực khuôn mặt trên trang cá nhân.\n3. Đúng giờ phát đề, hệ thống tự động mở bài làm và bật giám sát.`,
        category: 'announcement',
        isPinned: true,
        targetType: 'all',
        targetDepartments: [],
        targetRoles: [],
        targetUsers: [],
        attachmentUrl: '',
        actionLink: '/exam-sessions',
        actionText: 'Xem lịch thi & sơ đồ phòng',
        examSessionCode: 'CA-20261025-P302-300'
      });
    } else if (type === 'grade') {
      setNewPost({
        title: '[Công bố điểm] Kết quả thi học phần Kỹ thuật lập trình',
        content: `Bộ môn Kỹ thuật Lập trình đã hoàn tất chấm bài và rọc phách điểm thi.\n\nThống kê ca thi:\n• Điểm trung bình: 7.85 / 10.00\n• Tỷ lệ đạt (>= 5.0): 94.2%\n• Điểm cao nhất: 10.00\n\nSinh viên bấm nút bên dưới để xem bảng điểm và đáp án chi tiết. Hạn gửi đơn phúc khảo: 17/11/2026.`,
        category: 'recognition',
        isPinned: true,
        targetType: 'all',
        targetDepartments: [],
        targetRoles: [],
        targetUsers: [],
        attachmentUrl: '',
        actionLink: '/exam/result?view=student',
        actionText: 'Xem bảng điểm & đáp án',
        examSessionCode: 'CA-20261025-P302-300'
      });
    } else if (type === 'policy') {
      setNewPost({
        title: '[Quy chế] Quy định phòng thi và xử lý vi phạm',
        content: `Ban Giám thị Khảo thí ban hành quy định giám sát phòng thi trực tuyến:\n\nCác hành vi sau sẽ bị hệ thống ghi nhận và trừ điểm uy tín:\n1. Quay đầu khỏi màn hình quá 5 giây.\n2. Có người thứ hai xuất hiện hoặc rời khỏi chỗ ngồi.\n3. Chuyển thẻ trình duyệt, cắm màn hình phụ hoặc USB trái phép.\n4. Dùng tai nghe hoặc thiết bị ngoại vi không hợp lệ.`,
        category: 'policy',
        isPinned: false,
        targetType: 'all',
        targetDepartments: [],
        targetRoles: [],
        targetUsers: [],
        attachmentUrl: '',
        actionLink: '/student',
        actionText: 'Xem quy chế phòng thi',
        examSessionCode: ''
      });
    }
  };

  const pinnedPosts = posts.filter(p => p.isPinned);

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
      className="space-y-6 max-w-5xl mx-auto pb-16 font-sans"
    >
      {/* ─── 1. BENTO HERO HEADER STAGE ─── */}
      <AceternityPageBanner
        title="Bản tin"
        description="Thông báo lịch thi, quy chế và hướng dẫn phòng thi."
        icon={<Newspaper className="w-3.5 h-3.5 text-[var(--color-azure)]" />}
        actions={
          canCreatePost ? (
            <button
              type="button"
              onClick={() => setIsCreateModalOpen(true)}
              className="eg-btn-gradient px-5 py-2.5 flex items-center gap-2 text-xs font-bold cursor-pointer active:scale-95 shadow-md text-white rounded-xl"
            >
              <Plus className="w-4 h-4 stroke-[3]" />
              <span>Đăng thông báo mới</span>
            </button>
          ) : undefined
        }
      />

      {/* ─── 2. PINNED ANNOUNCEMENT BANNER ─── */}
      {pinnedPosts.length > 0 && (
        <motion.div variants={itemVariants} className="space-y-3">
          <h2 className="flex items-center gap-2 text-xs font-black text-[var(--color-azure)] uppercase tracking-widest px-1">
            <Pin className="w-4 h-4 fill-[var(--color-azure)] text-[var(--color-azure)]" /> Thông báo Ghim Nổi Bật (<span className="tabular-nums">{pinnedPosts.length}</span>)
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {pinnedPosts.map(post => (
              <div key={post._id} className="relative eg-cyber-card p-6 border-[var(--color-electric)]/40 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span className="eg-glass-pill text-[11px] font-black uppercase px-3 py-1 rounded-full tracking-wider flex items-center gap-1 text-[var(--color-azure)]">
                      <Pin className="w-3 h-3 fill-[var(--color-azure)]" /> TIN NỔI BẬT
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-bold font-mono tabular-nums">
                      {new Date(post.createdAt).toLocaleDateString('vi-VN')}
                    </span>
                  </div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white mb-2 leading-snug">{post.title}</h3>
                  <p className="text-slate-600 dark:text-slate-300 text-xs line-clamp-2 leading-relaxed whitespace-pre-line font-medium">{post.content}</p>
                </div>

                {sanitizeSafeUrl(post.actionLink) && (
                  <div className="mt-4 pt-3 border-t border-slate-200/60 dark:border-white/10">
                    <button
                      type="button"
                      onClick={() => {
                        const safe = sanitizeSafeUrl(post.actionLink);
                        if (!safe) return;
                        if (safe.startsWith('/')) navigate(safe);
                        else window.open(safe, '_blank', 'noopener,noreferrer');
                      }}
                      className="w-full eg-btn-gradient py-2 px-3 rounded-xl text-xs font-black text-white flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition-all cursor-pointer"
                    >
                      <span>{post.actionText || 'Xem Ngay'}</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <div className="mt-4 pt-3 border-t border-slate-200/60 dark:border-white/10 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-full bg-gradient-to-tr from-[var(--color-electric)] to-[var(--color-azure)] text-white font-bold flex items-center justify-center text-xs">
                      {post.author?.fullName?.charAt(0) || 'A'}
                    </div>
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200">{post.author?.fullName || 'Hội đồng Khảo thí'}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setExpandedPostId(post._id);
                      setTimeout(() => {
                        const el = document.getElementById(`post-${post._id}`);
                        if (el) el.scrollIntoView({ behavior: 'smooth' });
                      }, 100);
                    }}
                    className="text-xs font-bold text-[var(--color-azure)] hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    Đọc bản tin <Eye className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </motion.div>
      )}

      {/* ─── 3. FILTER TABS & SEARCH ─── */}
      <motion.div variants={itemVariants} className="eg-cyber-card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 w-full lg:w-auto">
          <button
            type="button"
            aria-pressed={activeCategory === 'all'}
            onClick={() => setActiveCategory('all')}
            className={`px-4 py-2 rounded-full text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
              activeCategory === 'all' ? 'eg-glass-pill shadow-xs text-[var(--color-azure)]' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Tất cả bài viết (<span className="tabular-nums">{posts.length}</span>)
          </button>
          {Object.entries(CATEGORY_MAP).map(([key, item]) => {
            const Icon = item.icon;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={activeCategory === key}
                onClick={() => setActiveCategory(key)}
                className={`px-3.5 py-2 rounded-full text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5 cursor-pointer ${
                  activeCategory === key ? 'eg-glass-pill shadow-xs text-[var(--color-azure)]' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 w-full md:w-auto">
          <div className="relative flex-1 md:w-72">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 pointer-events-none" />
            <input
              type="text"
              aria-label="Tìm kiếm thông báo"
              placeholder="Tìm kiếm thông báo, điểm thi..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full bg-slate-100/80 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-full pl-10 pr-4 py-2 text-xs font-bold text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:border-[var(--color-electric)] outline-none transition-all"
            />
          </div>
          {hasActiveFilter && (
            <button
              type="button"
              onClick={() => {
                setSearchTerm('');
                setActiveCategory('all');
              }}
              className="px-3.5 py-2 rounded-full text-xs font-bold text-[var(--color-electric)] bg-[var(--color-electric)]/10 border border-[var(--color-electric)]/25 hover:bg-[var(--color-electric)]/15 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Xóa bộ lọc
            </button>
          )}
        </div>
      </motion.div>

      {/* ─── 4. POSTS LIST (ACCORDION SINGLE EXPANDED) ─── */}
      <h2 className="sr-only">Danh sách bảng tin và thông báo khảo thí</h2>
      {loading ? (
        <div className="flex justify-center p-12">
          <div className="w-10 h-10 border-4 border-[var(--color-electric)] border-t-transparent rounded-full animate-spin"></div>
        </div>
      ) : posts.length === 0 ? (
        <div className="eg-cyber-card p-12 text-center border-dashed border-slate-300 dark:border-white/20 space-y-3">
          <Newspaper className="w-12 h-12 text-slate-400 dark:text-slate-500 mx-auto" />
          <h3 className="font-extrabold text-slate-800 dark:text-slate-100 text-base">
            {hasActiveFilter ? 'Không tìm thấy thông báo phù hợp với bộ lọc' : 'Chưa có thông báo khảo thí nào'}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {hasActiveFilter
              ? 'Thử thay đổi từ khóa tìm kiếm hoặc đặt lại bộ lọc chuyên mục để xem toàn bộ thông báo.'
              : 'Hội đồng khảo thí và Giảng viên chưa đăng thông báo lịch thi hoặc công bố điểm. Bạn có thể bấm "Đăng thông báo mới" để tạo bài viết.'}
          </p>
          {hasActiveFilter ? (
            <button
              type="button"
              onClick={() => {
                setSearchTerm('');
                setActiveCategory('all');
              }}
              className="px-4 py-2 rounded-xl text-xs font-bold text-[var(--color-electric)] bg-[var(--color-electric)]/10 border border-[var(--color-electric)]/30 hover:bg-[var(--color-electric)]/15 transition-colors cursor-pointer mt-2"
            >
              Xóa bộ lọc
            </button>
          ) : canCreatePost ? (
            <button
              type="button"
              onClick={() => setIsCreateModalOpen(true)}
              className="eg-btn-gradient px-4 py-2 rounded-xl text-xs font-black text-white inline-flex items-center gap-1.5 shadow-md active:scale-95 cursor-pointer mt-2"
            >
              <Plus className="w-4 h-4" /> Tạo thông báo đầu tiên
            </button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-4">
          {posts.map(post => {
            const cat = CATEGORY_MAP[post.category] || CATEGORY_MAP.general;
            const CategoryIcon = cat.icon;
            const userId = user?._id || (user as any)?.id;
            const isLiked = (post.likes || []).some((u: any) => (u._id || u).toString() === userId?.toString());
            const commentsList = post.comments || [];
            const isExpanded = expandedPostId === post._id;
            const isAuthor = userId && (post.author?._id || post.author)?.toString() === userId?.toString();

            return (
              <article
                id={`post-${post._id}`}
                key={post._id}
                className={`eg-cyber-card transition-all duration-300 ${
                  isExpanded ? 'border-[var(--color-electric)] ring-2 ring-[var(--color-electric)]/20 shadow-xl' : 'hover:border-slate-300 dark:hover:border-white/20'
                }`}
              >
                {/* Author Header */}
                <div className="p-5 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[var(--color-electric)] to-[var(--color-azure)] text-white font-black flex items-center justify-center text-base shadow-md shrink-0">
                      {post.author?.fullName?.charAt(0)?.toUpperCase() || 'U'}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-black text-slate-900 dark:text-white text-sm leading-tight">
                          {post.author?.fullName || 'Hội đồng Khảo thí'}
                        </p>
                        <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-black uppercase border ${cat.color} flex items-center gap-1`}>
                          <CategoryIcon className="w-3 h-3" />
                          {cat.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 dark:text-slate-400 font-medium mt-0.5 tabular-nums">
                        {post.author?.email || 'khao-thi@examguard.edu.vn'} · {new Date(post.createdAt).toLocaleString('vi-VN')}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {/* Target Audience Badge */}
                    <span className="hidden sm:flex text-[11px] font-black text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-white/5 px-3 py-1 rounded-full border border-slate-200 dark:border-white/10 items-center gap-1">
                      {post.targetType === 'all' && <><Users className="w-3 h-3 text-emerald-500" /> Toàn trường</>}
                      {post.targetType === 'department' && <><Building2 className="w-3 h-3 text-indigo-500" /> Khoa CNTT</>}
                      {post.targetType === 'roles' && <><Shield className="w-3 h-3 text-amber-500" /> Theo vai trò</>}
                      {post.targetType === 'users' && <><User className="w-3 h-3 text-purple-500" /> Chỉ định</>}
                    </span>

                    {/* Pin/Unpin Button for Manager */}
                    {isManager && (
                      <button
                        type="button"
                        aria-label={post.isPinned ? 'Bỏ ghim bài viết' : 'Ghim bài viết'}
                        aria-pressed={Boolean(post.isPinned)}
                        onClick={() => handleTogglePin(post._id, Boolean(post.isPinned))}
                        className={`p-2 rounded-xl border transition-all cursor-pointer ${
                          post.isPinned
                            ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30'
                            : 'text-slate-600 dark:text-slate-400 hover:text-amber-700 dark:hover:text-amber-400 border-slate-200 dark:border-white/10 hover:bg-slate-100 dark:hover:bg-white/5'
                        }`}
                        title={post.isPinned ? "Bỏ ghim" : "Ghim bài viết"}
                      >
                        <Pin className={`w-4 h-4 ${post.isPinned ? 'fill-amber-500' : ''}`} />
                      </button>
                    )}

                    {/* Delete button */}
                    {(isAuthor || hasRole('admin') || hasRole('superadmin')) && (
                      <button
                        type="button"
                        aria-label="Xóa bài viết"
                        onClick={() => setDeleteTargetId(post._id)}
                        className="text-slate-400 hover:text-rose-500 p-2 rounded-xl hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-all cursor-pointer"
                        title="Xóa bài"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* POST CONTENT BODY (COLLAPSED PREVIEW VS EXPANDED) */}
                <div className="px-6 pb-4 space-y-3">
                  <h3 className="text-lg font-black text-slate-900 dark:text-white leading-snug">
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => toggleExpandPost(post._id)}
                      className="text-left hover:text-[var(--color-azure)] transition-colors cursor-pointer"
                    >
                      {post.title}
                    </button>
                  </h3>

                  {isExpanded ? (
                    <div className="space-y-4">
                      <div className="text-slate-700 dark:text-slate-200 text-sm leading-relaxed whitespace-pre-line font-medium bg-slate-50 dark:bg-white/[0.03] p-4 rounded-2xl border border-slate-200/60 dark:border-white/10">
                        {post.content}
                      </div>

                      {/* Attachments */}
                      {post.attachments && post.attachments.length > 0 && (
                        <div className="pt-2 flex flex-wrap gap-2">
                          {post.attachments.map((url: string, idx: number) => {
                            const safeUrl = sanitizeSafeUrl(url);
                            if (!safeUrl) return null;
                            return (
                              <a
                                key={idx}
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-xs font-bold px-3.5 py-2 rounded-xl flex items-center gap-2 transition-all shadow-sm"
                              >
                                <Paperclip className="w-4 h-4 text-indigo-600 dark:text-indigo-400" /> Tệp đính kèm #{idx + 1}
                              </a>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => toggleExpandPost(post._id)}
                      className="w-full text-left text-slate-600 dark:text-slate-300 text-xs leading-relaxed font-medium line-clamp-2 cursor-pointer hover:text-slate-900 dark:hover:text-white"
                    >
                      {post.content}
                    </button>
                  )}

                  {/* DIRECT ACTION CTA BUTTON FOR EXAM SESSIONS / GRADE LOOKUP */}
                  {sanitizeSafeUrl(post.actionLink) && (
                    <div className="mt-3 p-3.5 rounded-2xl bg-gradient-to-r from-slate-100/90 to-slate-50/90 dark:from-white/[0.04] dark:to-white/[0.01] border border-slate-200 dark:border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <Megaphone className="w-4 h-4 text-[var(--color-azure)] shrink-0" />
                        <div>
                          <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                            Hành động trực tiếp: {post.actionText || 'Tra cứu ngay'}
                          </div>
                          {post.examSessionCode && (
                            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              Mã ca thi: <span className="text-[var(--color-azure)] font-bold">{post.examSessionCode}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          const safe = sanitizeSafeUrl(post.actionLink);
                          if (!safe) return;
                          if (safe.startsWith('/')) navigate(safe);
                          else window.open(safe, '_blank', 'noopener,noreferrer');
                        }}
                        className="eg-btn-gradient px-4 py-2 rounded-xl text-xs font-black text-white flex items-center justify-center gap-2 shadow-md hover:scale-[1.02] active:scale-95 transition-all cursor-pointer shrink-0"
                      >
                        <span>{post.actionText || 'Truy Cập Ngay'}</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* BOTTOM FOOTER WITH SINGLE EXPAND/COLLAPSE ACTION */}
                <div className="px-6 py-3 bg-slate-50/80 dark:bg-white/[0.02] border-t border-slate-200/60 dark:border-white/10 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      aria-pressed={isLiked}
                      onClick={() => handleToggleLike(post._id)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer ${
                        isLiked
                          ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800'
                          : 'bg-white dark:bg-white/5 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-white/10 hover:bg-slate-100 dark:hover:bg-white/10'
                      }`}
                    >
                      <Heart className={`w-3.5 h-3.5 ${isLiked ? 'fill-rose-500 text-rose-500' : ''}`} />
                      <span className="tabular-nums">{post.likes?.length || 0} Yêu thích</span>
                    </button>

                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => toggleExpandPost(post._id)}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 rounded-xl text-xs font-black hover:bg-slate-100 dark:hover:bg-white/10 transition-all cursor-pointer"
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-[var(--color-azure)]" />
                      <span className="tabular-nums">{commentsList.length} Bình luận</span>
                    </button>
                  </div>

                  {/* BUTTON XEM THÊM (READ MORE / COLLAPSE) */}
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => toggleExpandPost(post._id)}
                    className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-1.5 shadow-sm cursor-pointer ${
                      isExpanded
                        ? 'bg-slate-200 dark:bg-white/10 text-slate-800 dark:text-white hover:bg-slate-300 dark:hover:bg-white/20'
                        : 'eg-btn-gradient text-white shadow-md'
                    }`}
                  >
                    {isExpanded ? (
                      <>Thu gọn <ChevronUp className="w-4 h-4 stroke-[3]" /></>
                    ) : (
                      <>Xem chi tiết <ChevronDown className="w-4 h-4 stroke-[3]" /></>
                    )}
                  </button>
                </div>

                {/* COMMENTS THREAD (ONLY RENDERED WHEN EXPANDED) */}
                {isExpanded && (
                  <div className="bg-slate-50/80 dark:bg-white/[0.02] p-6 border-t border-slate-200 dark:border-white/10 space-y-4">
                    <h4 className="text-xs font-black text-slate-600 dark:text-slate-300 uppercase tracking-widest flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-[var(--color-azure)]" /> Ý kiến trao đổi & giải đáp (<span className="tabular-nums">{commentsList.length}</span>)
                    </h4>

                    {/* Add Comment */}
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-[var(--color-electric)] to-[var(--color-azure)] text-white font-bold flex items-center justify-center text-xs shrink-0 shadow-sm">
                        {user?.fullName?.charAt(0) || 'U'}
                      </div>
                      <div className="flex-1 flex gap-2">
                        <input
                          type="text"
                          aria-label="Viết thắc mắc hoặc phản hồi của bạn"
                          placeholder="Viết thắc mắc hoặc phản hồi của bạn..."
                          value={commentInputs[post._id] || ''}
                          onChange={e => setCommentInputs({ ...commentInputs, [post._id]: e.target.value })}
                          onKeyDown={e => { if (e.key === 'Enter') handleAddComment(post._id); }}
                          className="flex-1 bg-white dark:bg-[var(--color-paper-2)] border border-slate-200 dark:border-white/10 rounded-2xl px-4 py-2.5 text-xs font-medium text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:border-[var(--color-electric)] shadow-xs"
                        />
                        <button
                          type="button"
                          aria-label="Gửi bình luận"
                          onClick={() => handleAddComment(post._id)}
                          className="eg-btn-gradient text-white p-2.5 rounded-2xl transition-all shadow-md shrink-0 cursor-pointer"
                        >
                          <Send className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Comments Thread */}
                    <div className="space-y-3">
                      {commentsList.map((c: any, idx: number) => (
                        <div key={idx} className="flex gap-3 bg-white dark:bg-[var(--color-paper-2)] p-3.5 rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-xs">
                          <div className="w-8 h-8 rounded-full bg-indigo-100 dark:bg-white/10 text-indigo-700 dark:text-indigo-300 font-bold flex items-center justify-center text-xs shrink-0">
                            {c.user?.fullName?.charAt(0) || 'U'}
                          </div>
                          <div className="flex-1">
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-xs text-slate-900 dark:text-white">{c.user?.fullName || 'Thành viên'}</span>
                              <span className="text-[11px] text-slate-400 font-medium tabular-nums">{new Date(c.createdAt).toLocaleString('vi-VN')}</span>
                            </div>
                            <p className="text-xs text-slate-700 dark:text-slate-300 mt-1 font-medium leading-relaxed">{c.content}</p>
                          </div>
                        </div>
                      ))}
                      {commentsList.length === 0 && (
                        <p className="text-xs text-slate-400 italic text-center py-2">Chưa có bình luận nào. Hãy gửi ý kiến của bạn!</p>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* ─── 5. CREATE POST MODAL (FOR LECTURER / ADMIN) ─── */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        maxWidth="max-w-2xl"
        title={
          <span className="flex items-center gap-2">
            <Megaphone className="w-5 h-5 text-[var(--color-azure)] shrink-0" />
            <span>Đăng Thông Báo Khảo Thí & Học Vụ</span>
          </span>
        }
      >
        <div className="space-y-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Đăng thông báo lịch thi, công bố bảng điểm, hoặc phổ biến quy chế thi cho toàn trường.
          </p>

            {/* QUICK TEMPLATE SELECTION FOR LECTURERS & ADMIN */}
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 space-y-2">
              <span className="text-xs font-black uppercase text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-[var(--color-azure)]" /> Chọn nhanh biểu mẫu thông báo:
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => applyTemplate('schedule')}
                  className="p-2.5 rounded-xl text-left border border-amber-300 dark:border-amber-700/50 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-xs font-bold transition-all cursor-pointer flex items-center gap-2"
                >
                  <Calendar className="w-4 h-4 shrink-0 text-amber-500" />
                  <span>Lịch Thi Học Kỳ</span>
                </button>
                <button
                  type="button"
                  onClick={() => applyTemplate('grade')}
                  className="p-2.5 rounded-xl text-left border border-rose-300 dark:border-rose-700/50 bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 text-xs font-bold transition-all cursor-pointer flex items-center gap-2"
                >
                  <Award className="w-4 h-4 shrink-0 text-rose-500" />
                  <span>Công Bố Bảng Điểm</span>
                </button>
                <button
                  type="button"
                  onClick={() => applyTemplate('policy')}
                  className="p-2.5 rounded-xl text-left border border-emerald-300 dark:border-emerald-700/50 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-bold transition-all cursor-pointer flex items-center gap-2"
                >
                  <FileText className="w-4 h-4 shrink-0 text-emerald-500" />
                  <span>Quy Chế Phòng Thi</span>
                </button>
              </div>
            </div>

            <form onSubmit={handleCreatePost} className="space-y-4">
              <div>
                <label htmlFor="post-title" className="block text-xs font-black text-slate-600 dark:text-slate-300 uppercase mb-1.5">
                  Tiêu đề thông báo *
                </label>
                <input
                  id="post-title"
                  required
                  type="text"
                  placeholder="Ví dụ: [KHẢO THÍ] Lịch Thi KTHP Kỹ thuật lập trình Học kỳ 1..."
                  value={newPost.title}
                  onChange={e => setNewPost({ ...newPost, title: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-2xl px-4 py-3 text-base sm:text-sm font-bold text-slate-900 dark:text-white outline-none focus:border-[var(--color-electric)]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="post-category" className="block text-xs font-black text-slate-600 dark:text-slate-300 uppercase mb-1.5">Chuyên mục</label>
                  <select
                    id="post-category"
                    value={newPost.category}
                    onChange={e => setNewPost({ ...newPost, category: e.target.value })}
                    className="w-full bg-slate-50 dark:bg-[var(--color-paper-2)] border border-slate-200 dark:border-white/10 rounded-2xl px-4 py-3 text-xs font-bold text-slate-900 dark:text-white outline-none"
                  >
                    {Object.entries(CATEGORY_MAP).map(([k, v]) => (
                      <option key={k} value={k} className="dark:bg-[var(--color-paper-2)]">{v.label}</option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center pt-6">
                  <label htmlFor="post-pinned" className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      id="post-pinned"
                      type="checkbox"
                      checked={newPost.isPinned}
                      onChange={e => setNewPost({ ...newPost, isPinned: e.target.checked })}
                      className="w-5 h-5 rounded-lg text-amber-500 focus:ring-amber-500"
                    />
                    <span className="text-xs font-black text-amber-700 dark:text-amber-400 flex items-center gap-1">
                      <Pin className="w-4 h-4 fill-amber-500" /> Ghim bài viết lên đầu trang
                    </span>
                  </label>
                </div>
              </div>

              {/* TARGET AUDIENCE / ROLES SELECTOR */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="post-target-type" className="text-xs font-black text-slate-700 dark:text-slate-300 uppercase flex items-center gap-2">
                    <Shield className="w-4 h-4 text-[var(--color-azure)]" /> Đối tượng nhận thông báo
                  </label>
                  <select
                    id="post-target-type"
                    value={newPost.targetType}
                    onChange={e => setNewPost({
                      ...newPost,
                      targetType: e.target.value,
                      targetRoles: e.target.value === 'roles' ? newPost.targetRoles : []
                    })}
                    className="bg-white dark:bg-[var(--color-paper-2)] border border-slate-200 dark:border-white/10 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-900 dark:text-white outline-none"
                  >
                    <option value="all">Toàn trường (Công khai)</option>
                    <option value="roles">Theo nhóm vai trò cụ thể</option>
                  </select>
                </div>

                {newPost.targetType === 'roles' && (
                  <div className="space-y-2 pt-1">
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block">
                      Chọn các vai trò được phép xem bản tin này:
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {[
                        { value: 'student', label: 'Sinh viên' },
                        { value: 'teacher', label: 'Giảng viên / Giám thị' },
                        { value: 'academic', label: 'Giáo vụ / Khảo thí' },
                        { value: 'inspector', label: 'Thanh tra' }
                      ].map((roleOpt) => {
                        const checked = newPost.targetRoles.includes(roleOpt.value);
                        return (
                          <button
                            key={roleOpt.value}
                            type="button"
                            aria-pressed={checked}
                            onClick={() => {
                              const nextRoles = checked
                                ? newPost.targetRoles.filter((r) => r !== roleOpt.value)
                                : [...newPost.targetRoles, roleOpt.value];
                              setNewPost({ ...newPost, targetRoles: nextRoles });
                            }}
                            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                              checked
                                ? 'bg-[var(--color-electric)]/15 border-[var(--color-azure)] text-[var(--color-azure)]'
                                : 'bg-white dark:bg-white/5 border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {roleOpt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* ACTION LINK / EXAM SESSION INTEGRATION */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 space-y-3">
                <span className="text-xs font-black text-slate-700 dark:text-slate-300 uppercase flex items-center gap-2">
                  <ExternalLink className="w-4 h-4 text-[var(--color-azure)]" /> Nút điều hướng
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="post-action-link" className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block mb-1">Đường dẫn liên kết:</label>
                    <input
                      id="post-action-link"
                      type="text"
                      placeholder="/exam-sessions hoặc /exam/result"
                      value={newPost.actionLink}
                      onChange={e => setNewPost({ ...newPost, actionLink: e.target.value })}
                      className="w-full bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-medium text-slate-900 dark:text-white outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="post-action-text" className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block mb-1">Tên nút bấm:</label>
                    <input
                      id="post-action-text"
                      type="text"
                      placeholder="Xem Lịch Thi / Tra Cứu Điểm"
                      value={newPost.actionText}
                      onChange={e => setNewPost({ ...newPost, actionText: e.target.value })}
                      className="w-full bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-medium text-slate-900 dark:text-white outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="post-session-code" className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block mb-1">Mã ca thi (nếu có):</label>
                    <input
                      id="post-session-code"
                      type="text"
                      placeholder="CA-20261025-P302-300"
                      value={newPost.examSessionCode}
                      onChange={e => setNewPost({ ...newPost, examSessionCode: e.target.value })}
                      className="w-full bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-medium text-slate-900 dark:text-white outline-none"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="post-content" className="block text-xs font-black text-slate-600 dark:text-slate-300 uppercase mb-1.5">Nội dung chi tiết *</label>
                <textarea
                  id="post-content"
                  required
                  rows={5}
                  placeholder="Nhập nội dung thông báo, thời gian, phòng thi hoặc hướng dẫn làm bài..."
                  value={newPost.content}
                  onChange={e => setNewPost({ ...newPost, content: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-2xl p-4 text-xs font-medium text-slate-900 dark:text-white outline-none focus:border-[var(--color-electric)]"
                />
              </div>

              <div className="space-y-2">
                <label htmlFor="post-attachment-url" className="block text-xs font-black text-slate-600 dark:text-slate-300 uppercase">
                  Tệp / Link tài liệu đính kèm (nếu có)
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="post-attachment-url"
                    type="text"
                    placeholder="https://... hoặc tải tệp trực tiếp bên cạnh"
                    value={newPost.attachmentUrl}
                    onChange={e => setNewPost({ ...newPost, attachmentUrl: e.target.value })}
                    className="flex-1 bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 rounded-2xl px-4 py-2.5 text-xs font-bold text-slate-900 dark:text-white outline-none"
                  />
                  <label
                    htmlFor="post-attachment-file"
                    className={`px-4 py-2.5 rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/15 text-xs font-bold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition ${
                      uploadingAttachment ? 'opacity-60 pointer-events-none' : ''
                    }`}
                  >
                    <Paperclip className="w-3.5 h-3.5 text-[var(--color-azure)]" />
                    <span>{uploadingAttachment ? 'Đang tải...' : 'Tải tệp lên'}</span>
                    <input
                      id="post-attachment-file"
                      type="file"
                      accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.png,.jpg,.jpeg,.webp,.zip"
                      className="sr-only"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        try {
                          setUploadingAttachment(true);
                          const fd = new FormData();
                          fd.append('file', f);
                          const upRes = await apiClient.post('/posts/upload-attachment', fd, {
                            headers: { 'Content-Type': 'multipart/form-data' }
                          });
                          if (upRes.data?.success && upRes.data?.data?.url) {
                            setNewPost((prev) => ({ ...prev, attachmentUrl: upRes.data.data.url }));
                            toast.success(`Đã đính kèm tệp "${f.name}"`);
                          }
                        } catch (err: any) {
                          toast.error(err?.response?.data?.message || 'Không thể tải tệp đính kèm');
                        } finally {
                          setUploadingAttachment(false);
                          e.target.value = '';
                        }
                      }}
                    />
                  </label>
                </div>
              </div>

              <div className="flex gap-3 pt-4 border-t border-slate-200 dark:border-white/10">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="flex-1 py-3 bg-slate-100 dark:bg-white/10 font-bold text-slate-600 dark:text-slate-300 rounded-2xl hover:bg-slate-200 dark:hover:bg-white/20 transition-all cursor-pointer"
                >
                  Hủy bỏ
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-[2] py-3 eg-btn-gradient text-white font-black rounded-2xl shadow-lg uppercase tracking-wider text-xs disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? "Đang xuất bản..." : "Xuất Bản Thông Báo"}
                </button>
              </div>
            </form>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(deleteTargetId)}
        onClose={() => setDeleteTargetId(null)}
        onConfirm={handleConfirmDeletePost}
        title="Xóa thông báo"
        description="Bạn có chắc chắn muốn xóa thông báo này khỏi bảng tin khảo thí? Hành động không thể hoàn tác."
        confirmLabel="Xóa thông báo"
        variant="danger"
        loading={deletingPost}
      />
    </motion.div>
  );
}
