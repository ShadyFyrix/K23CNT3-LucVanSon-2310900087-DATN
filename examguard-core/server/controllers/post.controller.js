const fs = require('fs');
const mongoose = require('mongoose');
const Post = require('../models/post.model');
const { getUserRoleNames, userHasAnyRole } = require('../utils/roleHelper');
const { escapeRegex } = require('../configs/envValidator');

function sanitizeSafeUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return trimmed;
  } catch (_) {}
  return '';
}

function canUserViewPost(user, post) {
  if (!post) return false;
  if (post.targetType === 'all' || !post.targetType) return true;
  if (!user) return false;
  if (userHasAnyRole(user, ['admin', 'superadmin', 'manager'])) return true;
  if (post.author && String(post.author) === String(user._id)) return true;
  if (post.targetType === 'department' && user.department && (post.targetDepartments || []).includes(user.department)) return true;
  if (post.targetType === 'roles') {
    const roles = getUserRoleNames(user);
    if (roles.some((r) => (post.targetRoles || []).includes(r))) return true;
  }
  if (post.targetType === 'users' && (post.targetUsers || []).some((u) => String(u) === String(user._id))) return true;
  return false;
}

// 1. Lấy danh sách tin tức (Lọc theo phân quyền người xem)
exports.getPosts = async (req, res) => {
  try {
    const { category, search, isPinned } = req.query;
    const user = req.user || null;
    const userId = user?._id ? user._id.toString() : null;
    const userDept = user?.department || '';
    const userRoleNames = user ? getUserRoleNames(user) : [];
    const isAdmin = user ? userHasAnyRole(user, ['admin', 'superadmin', 'manager']) : false;

    const filter = {};

    if (category && category !== 'all') {
      filter.category = category;
    }

    if (isPinned === 'true') {
      filter.isPinned = true;
    }

    if (search && typeof search === 'string') {
      const safeSearch = escapeRegex(search.trim());
      filter.$or = [
        { title: { $regex: safeSearch, $options: 'i' } },
        { content: { $regex: safeSearch, $options: 'i' } }
      ];
    }

    // Nếu không phải Admin, lọc tin theo Target Audience (Công khai, theo phòng ban, theo vai trò, hoặc chỉ định cá nhân)
    if (!isAdmin) {
      filter.$and = filter.$and || [];
      const audienceConditions = [{ targetType: 'all' }];
      if (userId) {
        audienceConditions.push({ author: user._id });
        if (userDept) audienceConditions.push({ targetType: 'department', targetDepartments: userDept });
        if (userRoleNames.length > 0) audienceConditions.push({ targetType: 'roles', targetRoles: { $in: userRoleNames } });
        audienceConditions.push({ targetType: 'users', targetUsers: user._id });
      }
      filter.$and.push({ $or: audienceConditions });
    }

    const posts = await Post.find(filter)
      .populate('author', 'fullName email avatar department role roles')
      .populate('comments.user', 'fullName email avatar')
      .populate('targetUsers', 'fullName email')
      .sort({ isPinned: -1, createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: posts.length,
      data: posts
    });
  } catch (error) {
    console.error('Error fetching posts:', error);
    return res.status(200).json({
      success: true,
      count: 0,
      data: []
    });
  }
};

// 2. Đăng tin mới
exports.createPost = async (req, res) => {
  try {
    const {
      title,
      content,
      category = 'announcement',
      isPinned = false,
      targetType = 'all',
      targetDepartments = [],
      targetRoles = [],
      targetUsers = [],
      attachments = [],
      actionLink = '',
      actionText = '',
      examSessionCode = ''
    } = req.body || {};

    if (!title || !content) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập tiêu đề và nội dung thông báo'
      });
    }

    const safeAttachments = Array.isArray(attachments)
      ? attachments.map((a) => (typeof a === 'string' ? sanitizeSafeUrl(a) : '')).filter(Boolean)
      : [];
    const safeActionLink = sanitizeSafeUrl(actionLink);

    const post = await Post.create({
      title,
      content,
      category,
      isPinned: Boolean(isPinned),
      author: req.user._id,
      targetType,
      targetDepartments,
      targetRoles,
      targetUsers,
      attachments: safeAttachments,
      actionLink: safeActionLink,
      actionText: actionText || '',
      examSessionCode: examSessionCode || ''
    });

    const populated = await Post.findById(post._id)
      .populate('author', 'fullName email avatar department role roles')
      .populate('targetUsers', 'fullName email');

    return res.status(201).json({
      success: true,
      message: 'Đã đăng thông báo khảo thí & học vụ thành công!',
      data: populated
    });
  } catch (error) {
    console.error('Lỗi tạo thông báo:', error);
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi đăng thông báo',
      error: error.message
    });
  }
};

// 3. Cập nhật bản tin
exports.updatePost = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(String(id))) {
      return res.status(400).json({ success: false, message: 'ID bài viết không hợp lệ!' });
    }
    const body = req.body || {};
    const post = await Post.findById(id);

    if (!post) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy bài viết'
      });
    }

    const canManage = userHasAnyRole(req.user, ['admin', 'superadmin', 'teacher', 'academic']);
    if (post.author.toString() !== req.user._id.toString() && !canManage) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền chỉnh sửa tin bài này'
      });
    }

    const allowedFields = [
      'title', 'content', 'category', 'isPinned', 'targetType',
      'targetDepartments', 'targetRoles', 'targetUsers', 'actionText', 'examSessionCode',
    ];
    const updatePayload = {};
    for (const k of allowedFields) {
      if (body[k] !== undefined) updatePayload[k] = body[k];
    }
    if (body.actionLink !== undefined) {
      updatePayload.actionLink = sanitizeSafeUrl(body.actionLink);
    }
    if (Array.isArray(body.attachments)) {
      updatePayload.attachments = body.attachments
        .map((a) => (typeof a === 'string' ? sanitizeSafeUrl(a) : ''))
        .filter(Boolean);
    }

    const updated = await Post.findByIdAndUpdate(id, { $set: updatePayload }, { returnDocument: 'after' })
      .populate('author', 'fullName email avatar department role roles')
      .populate('comments.user', 'fullName email avatar');

    return res.status(200).json({
      success: true,
      message: 'Cập nhật bản tin thành công',
      data: updated
    });
  } catch (error) {
    console.error('Lỗi cập nhật bản tin:', error);
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi cập nhật bài viết',
      error: error.message
    });
  }
};

// 4. Xóa bài viết
exports.deletePost = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(String(id))) {
      return res.status(400).json({ success: false, message: 'ID bài viết không hợp lệ!' });
    }
    const post = await Post.findById(id);

    if (!post) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy bài viết'
      });
    }

    const canManage = userHasAnyRole(req.user, ['admin', 'superadmin']);
    const isTeacherAuthor = post.author.toString() === req.user._id.toString();
    if (!isTeacherAuthor && !canManage) {
      return res.status(403).json({
        success: false,
        message: 'Bạn không có quyền xóa tin bài này'
      });
    }

    await Post.findByIdAndDelete(id);

    return res.status(200).json({
      success: true,
      message: 'Đã xóa thông báo thành công'
    });
  } catch (error) {
    console.error('Lỗi xóa bản tin:', error);
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi xóa bài viết',
      error: error.message
    });
  }
};

// 5. Thả tim / Bỏ thả tim bài viết
exports.toggleLike = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(String(id))) {
      return res.status(400).json({ success: false, message: 'ID bài viết không hợp lệ!' });
    }
    const userId = req.user._id;

    const post = await Post.findById(id);
    if (!post) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy bài viết'
      });
    }
    if (!canUserViewPost(req.user, post)) {
      return res.status(403).json({ success: false, message: 'Bạn không thuộc phạm vi xem bản tin này.' });
    }

    const userIdStr = userId.toString();
    const hasLiked = post.likes.some(u => (u._id || u).toString() === userIdStr);
    if (hasLiked) {
      post.likes = post.likes.filter(u => (u._id || u).toString() !== userIdStr);
    } else {
      post.likes.push(userId);
    }

    await post.save();
    return res.status(200).json({
      success: true,
      liked: !hasLiked,
      likesCount: post.likes.length
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi tương tác bài viết',
      error: error.message
    });
  }
};

// 6. Bình luận bài viết
exports.addComment = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(String(id))) {
      return res.status(400).json({ success: false, message: 'ID bài viết không hợp lệ!' });
    }
    const { content } = req.body || {};

    if (!content || !content.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Nội dung bình luận không được để trống'
      });
    }

    const post = await Post.findById(id);
    if (!post) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy bài viết'
      });
    }
    if (!canUserViewPost(req.user, post)) {
      return res.status(403).json({ success: false, message: 'Bạn không thuộc phạm vi xem bản tin này.' });
    }

    post.comments.push({
      user: req.user._id,
      content: content.trim(),
      createdAt: new Date()
    });

    await post.save();
    const updated = await Post.findById(id).populate('comments.user', 'fullName email avatar');

    return res.status(200).json({
      success: true,
      message: 'Đã thêm bình luận',
      data: updated.comments
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi thêm bình luận',
      error: error.message
    });
  }
};

// 7. Tải lên tệp đính kèm trực tiếp cho thông báo bản tin (chặn tệp 0 byte)
exports.uploadPostAttachment = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        code: 'MISSING_ATTACHMENT_FILE',
        message: 'Chưa có tệp đính kèm nào được tải lên!'
      });
    }
    const diskSize =
      req.file.path && fs.existsSync(req.file.path)
        ? fs.statSync(req.file.path).size
        : req.file.size;
    if (!diskSize || diskSize <= 0) {
      try {
        if (req.file.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      } catch (_) {}
      return res.status(422).json({
        success: false,
        code: 'EMPTY_FILE',
        message: 'Tệp đính kèm rỗng (0 byte). Vui lòng chọn tệp hợp lệ!'
      });
    }

    const { validateUploadedFileMagicSync } = require('../utils/submissionFile.helper');
    const magicRes = validateUploadedFileMagicSync(req.file.path, req.file.originalname);
    if (!magicRes.valid) {
      try {
        if (req.file.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      } catch (_) {}
      return res.status(422).json({
        success: false,
        code: magicRes.code || 'INVALID_FILE_SIGNATURE',
        message: magicRes.message || 'Tệp tải lên có chữ ký không hợp lệ!'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Đã tải lên tệp đính kèm thành công!',
      data: {
        url: `/uploads/post-attachments/${req.file.filename}`,
        fileName: req.file.originalname,
        fileSize: diskSize,
        mimeType: req.file.mimetype
      }
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi tải lên tệp đính kèm',
      error: error.message
    });
  }
};
