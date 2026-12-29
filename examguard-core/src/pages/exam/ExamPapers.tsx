import React, { useState, useEffect, useRef } from 'react';
import {
  FileText,
  Search,
  BookOpen,
  Eye,
  X,
  Loader2,
  Upload,
  Check,
  FileCheck,
  Download,
  Layers,
  CheckSquare,
  Edit3,
  Sliders,
  AlignLeft,
  Info,
  ExternalLink,
  ZoomIn,
  ZoomOut,
  Monitor,
  Scissors,
  Crop,
  UploadCloud,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  SplitSquareVertical,
  Zap,
  Gamepad2,
  Trash2,
  AlertTriangle,
  ShieldCheck
} from 'lucide-react';
import { AceternityPageBanner } from '../../components/ui/aceternity-examguard';
import { toast } from 'react-hot-toast';
import { apiClient } from '../../api/apiClient';
import { EduTechExamBuilder, BuilderQuestion } from './components/EduTechExamBuilder';
import { Modal } from '../../components/Modal';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { extractQuestionImagesFromPdf } from '../../utils/pdfQuestionImageExtractor';

interface ConfiguredQuestion {
  stt: number;
  type: 'MULTIPLE_CHOICE' | 'ESSAY';
  score: number;
  options: string[];
  selectionMode: 'SINGLE' | 'MULTIPLE' | 'ALTERNATIVE';
  correctAnswers: number[]; // [0] for A, [0, 2] for A and C
  prompt?: string;
  content?: string;
  image?: string;
  submissionMethod?: 'AUTO' | 'MCQ_SELECT' | 'TEXT_EDITOR' | 'FILE_UPLOAD' | 'HYBRID_TEXT_FILE';
  minWords?: number;
  explanation?: string;
  gradingGuide?: string;
}

interface ExamPaperItem {
  _id: string;
  code: string;
  title: string;
  subjectName?: string;
  durationMinutes: number;
  totalScore: number;
  questions: any[];
  status: string;
  createdAt: string;
  paperType?: 'STRUCTURED_QUIZ' | 'FILE_ATTACHED';
  structureType?: 'PURE_MCQ' | 'HYBRID' | 'PURE_ESSAY';
  mcqCount?: number;
  essayCount?: number;
  fileUrl?: string;
  fileName?: string;
  fileSize?: number;
  totalQuestions?: number;
  submissionMode?: string;
  isQuizArena?: boolean;
}

export default function ExamPapers() {
  const [papers, setPapers] = useState<ExamPaperItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [difficultyFilter, setDifficultyFilter] = useState<'ALL' | 'EASY' | 'MEDIUM' | 'HARD'>('ALL');
  const [chapterFilter, setChapterFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [selectedPaper, setSelectedPaper] = useState<ExamPaperItem | null>(null);
  const [builderMode, setBuilderMode] = useState<'EDUTECH' | 'DUAL_VIEW'>('EDUTECH');
  const [isQuizModeForBuilder, setIsQuizModeForBuilder] = useState(false);

  // Quản lý Chỉnh sửa & Xóa đề thi
  const [editingPaperId, setEditingPaperId] = useState<string | null>(null);
  const [editingEduTechData, setEditingEduTechData] = useState<{
    id: string;
    title: string;
    code: string;
    duration: number;
    courseId: string;
    isQuizArena: boolean;
    containsEmbeddedAnswers: boolean;
    hideOriginalFile: boolean;
    questions: BuilderQuestion[];
  } | null>(null);
  const [paperToDelete, setPaperToDelete] = useState<ExamPaperItem | null>(null);
  const [isDeletingPaper, setIsDeletingPaper] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'quiz' || params.get('createQuiz') === 'true') {
      setBuilderMode('EDUTECH');
      setIsQuizModeForBuilder(true);
      setEditingEduTechData(null);
      setEditingPaperId(null);
      setShowCreateModal(true);
    }
  }, []);

  const handleSaveEduTechPaper = async (paperData: any) => {
    try {
      const payload = {
        title: paperData.title,
        code: paperData.code,
        durationMinutes: paperData.duration,
        totalScore: paperData.totalScore,
        subject: paperData.courseId || selectedCourseId || (courses[0]?._id),
        paperType: 'STRUCTURED_QUIZ',
        submissionMode: 'ONLINE_ONLY',
        structureType: paperData.isQuizArena ? 'PURE_MCQ' : 'HYBRID',
        isQuizArena: Boolean(paperData.isQuizArena),
        containsEmbeddedAnswers: Boolean(paperData.containsEmbeddedAnswers),
        hideOriginalFileFromCandidate: Boolean(paperData.hideOriginalFileFromCandidate),
        quizSettings: paperData.quizSettings || { defaultTimePerQuestion: 20, speedBonus: true },
        totalQuestions: paperData.questions.length,
        questions: paperData.questions.map((q: any, i: number) => {
          const corrArr = Array.isArray(q.correctAnswers) ? q.correctAnswers : [];
          return {
            stt: i + 1,
            type: q.type,
            score: q.score,
            timeLimitSeconds: q.timeLimitSeconds || 20,
            options: q.options || [],
            correctAnswers: corrArr,
            correctAnswer: corrArr.length > 1 ? corrArr : (corrArr[0] ?? 0),
            selectionMode: q.selectionMode || (corrArr.length > 1 ? 'MULTIPLE' : 'SINGLE'),
            scoringMode: q.scoringMode || (q.selectionMode === 'MULTIPLE' ? 'PARTIAL_NEGATIVE' : 'ALL_OR_NOTHING'),
            content: q.prompt || q.content || `Câu ${i + 1}`,
            explanation: q.explanation || '',
            difficulty: q.difficulty || 'MEDIUM',
            chapter: q.chapter || '',
            tags: Array.isArray(q.tags) ? q.tags : [],
            gradingGuide: q.gradingGuide || '',
            minWords: q.minWords || 0,
            submissionMethod: q.submissionMethod || (q.type === 'ESSAY' ? 'TEXT_EDITOR' : 'AUTO'),
            attachments: Array.isArray(q.attachments) ? q.attachments : [],
            image: q.imageUrl || q.image || null,
            imageCaption: q.imageCaption || '',
            blankTemplate: q.blankTemplate || '',
            blankAnswers: q.blankAnswers || [],
            audioUrl: q.audioUrl || null,
            audioName: q.audioName || null,
            playLimit: q.playLimit || 2,
            geometryData: q.type === 'GEOMETRY_CANVAS' || q.geometryType ? {
              geometryType: q.geometryType || 'TRIANGLE',
              bhLength: q.bhLength,
              chLength: q.chLength,
              radius: q.radius,
              chordDist: q.chordDist,
              widthA: q.widthA,
              widthB: q.widthB,
              heightH: q.heightH,
              x1: q.x1,
              y1: q.y1,
              x2: q.x2,
              y2: q.y2,
              targetUnknown: q.targetUnknown,
              expectedAnswer: q.expectedAnswer,
              proofGuidelines: q.proofGuidelines
            } : (q.geometryData || null),
            codeLanguage: q.codeLanguage || 'cpp',
            buggyCode: q.buggyCode || '',
            fixedCode: q.fixedCode || '',
            starterCode: q.starterCode || '',
            testCases: q.testCases || []
          };
        })
      };

      const res = paperData.id
        ? await apiClient.put(`/exam/papers/${paperData.id}`, payload)
        : await apiClient.post('/exam/papers', payload);

      if (res.data?.success || res.status === 200 || res.status === 201) {
        toast.success(paperData.id ? 'Đã cập nhật đề thi!' : 'Đã tạo đề thi!');
        setShowCreateModal(false);
        setEditingEduTechData(null);
        setEditingPaperId(null);
        fetchPapers();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || err.message || 'Lỗi khi lưu đề thi');
      throw err;
    }
  };

  // Danh sách môn học & môn được chọn
  const [courses, setCourses] = useState<Array<{ _id: string; name: string; courseCode: string }>>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');

  // Form State tạo đề
  const [createMode, setCreateMode] = useState<'FILE_ATTACHED' | 'STRUCTURED'>('FILE_ATTACHED');
  const [newTitle, setNewTitle] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newDuration, setNewDuration] = useState(60);
  const [newTotalScore, setNewTotalScore] = useState(10.0);

  // Cấu trúc đề thi (100% Trắc nghiệm vs Hỗn hợp vs 100% Tự luận)
  const [structureType, setStructureType] = useState<'PURE_MCQ' | 'HYBRID' | 'PURE_ESSAY'>('PURE_MCQ');
  const [mcqCountInput, setMcqCountInput] = useState<number>(40);
  const [essayCountInput, setEssayCountInput] = useState<number>(0);

  // File upload state & AI Parser info
  const [fileUrl, setFileUrl] = useState<string>('');
  const [fileName, setFileName] = useState<string>('');
  const [fileSize, setFileSize] = useState<number>(0);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [parsedExamInfo, setParsedExamInfo] = useState<{
    detectedQuestionsCount: number;
    mcqCount: number;
    essayCount: number;
    hasAnswers: boolean;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Danh sách các câu hỏi đã cấu hình cho đề thi
  const [configuredQuestions, setConfiguredQuestions] = useState<ConfiguredQuestion[]>([]);
  const [rawQuickKeyInput, setRawQuickKeyInput] = useState<string>('');
  const [previewTab, setPreviewTab] = useState<'FILE' | 'FORMATTED' | 'CANDIDATE'>('FORMATTED');
  const [previewZoom, setPreviewZoom] = useState<number>(100);
  const [filterQuestionType, setFilterQuestionType] = useState<'ALL' | 'MCQ' | 'ESSAY' | 'MULTI_CORRECT'>('ALL');
  const [editingQuestionStt, setEditingQuestionStt] = useState<number | null>(null);

  // Kiểm soát file lỗi, lạc chủ đề & bảo mật file chứa đáp án ở Chế độ Kép
  const [uploadErrorMsg, setUploadErrorMsg] = useState<string | null>(null);
  const [topicWarning, setTopicWarning] = useState<{
    isMismatch: boolean;
    detectedTopic?: string | null;
    suggestedCourse?: { _id: string; name: string; courseCode: string } | null;
    reason?: string;
  } | null>(null);
  const [topicWarningConfirmed, setTopicWarningConfirmed] = useState<boolean>(false);
  const [containsEmbeddedAnswers, setContainsEmbeddedAnswers] = useState<boolean>(false);
  const [hideOriginalFile, setHideOriginalFile] = useState<boolean>(false);

  // Công cụ cắt ảnh từ tài liệu đề thi (Document Snipping / Crop Tool)
  const [showCropModal, setShowCropModal] = useState(false);
  const [cropTargetQIndex, setCropTargetQIndex] = useState<number>(0);
  const [cropPageNum, setCropPageNum] = useState<number>(1);
  const [cropTotalPages, setCropTotalPages] = useState<number>(1);
  const [cropSelection, setCropSelection] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [isSelecting, setIsSelecting] = useState(false);
  const [startPos, setStartPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [croppedPreviewUrl, setCroppedPreviewUrl] = useState<string | null>(null);
  const cropCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfRendering, setPdfRendering] = useState(false);

  // Thay đổi ảnh minh họa của câu hỏi
  const handleQuestionImageChange = (qIndex: number, imageUrl: string) => {
    setConfiguredQuestions(prev => {
      const updated = [...prev];
      updated[qIndex] = { ...updated[qIndex], image: imageUrl };
      return updated;
    });
    if (imageUrl) {
      toast.success(`Đã gắn ảnh vào Câu ${qIndex + 1}!`);
    } else {
      toast('Đã gỡ ảnh câu hỏi.');
    }
  };

  // Render trang tài liệu (PDF hoặc Ảnh) lên Canvas cắt ảnh
  const renderDocToCanvas = async (pageNum: number) => {
    if (!fileUrl || !cropCanvasRef.current) return;
    const canvas = cropCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    setPdfRendering(true);
    setCropSelection(null);
    setCroppedPreviewUrl(null);

    const isPdf = (fileName || '').toLowerCase().endsWith('.pdf') || (fileUrl || '').toLowerCase().includes('.pdf');

    if (isPdf) {
      try {
        const pdfjsLib = (window as any).pdfjsLib;
        if (pdfjsLib) {
          pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
          const loadingTask = pdfjsLib.getDocument(fileUrl);
          const pdf = await loadingTask.promise;
          setCropTotalPages(pdf.numPages || 1);
          const targetPage = Math.min(Math.max(1, pageNum), pdf.numPages);
          const page = await pdf.getPage(targetPage);
          const viewport = page.getViewport({ scale: 1.5 });
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          await page.render({ canvasContext: ctx, viewport }).promise;
        }
      } catch (err) {
        console.error('Lỗi render PDF lên canvas:', err);
      } finally {
        setPdfRendering(false);
      }
    } else {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        canvas.width = img.naturalWidth || 800;
        canvas.height = img.naturalHeight || 1100;
        ctx.drawImage(img, 0, 0);
        setPdfRendering(false);
        setCropTotalPages(1);
      };
      img.onerror = () => {
        setPdfRendering(false);
      };
      img.src = fileUrl;
    }
  };

  useEffect(() => {
    if (showCropModal && fileUrl) {
      renderDocToCanvas(cropPageNum);
    }
  }, [showCropModal, cropPageNum, fileUrl]);

  // Hỗ trợ dán ảnh từ Clipboard (Ctrl+V) trong Modal cắt ảnh
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      if (!showCropModal) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.indexOf('image') !== -1) {
          const blob = item.getAsFile();
          if (blob) {
            const reader = new FileReader();
            reader.onload = (event) => {
              const dataUrl = event.target?.result as string;
              setCroppedPreviewUrl(dataUrl);
              toast.success('Đã dán ảnh từ Clipboard (Ctrl+V)!');
            };
            reader.readAsDataURL(blob);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [showCropModal]);

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!cropCanvasRef.current) return;
    const canvas = cropCanvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * scaleY;
    setStartPos({ x, y });
    setIsSelecting(true);
    setCropSelection(null);
    setCroppedPreviewUrl(null);
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isSelecting || !cropCanvasRef.current) return;
    const canvas = cropCanvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const currentX = (e.clientX - rect.left) * scaleX;
    const currentY = (e.clientY - rect.top) * scaleY;

    const x = Math.min(startPos.x, currentX);
    const y = Math.min(startPos.y, currentY);
    const w = Math.abs(currentX - startPos.x);
    const h = Math.abs(currentY - startPos.y);

    setCropSelection({ x, y, w, h });
  };

  const handleCanvasMouseUp = () => {
    if (!isSelecting || !cropCanvasRef.current || !cropSelection) {
      setIsSelecting(false);
      return;
    }
    setIsSelecting(false);

    if (cropSelection.w > 15 && cropSelection.h > 15) {
      const sourceCanvas = cropCanvasRef.current;
      const cropCanvas = document.createElement('canvas');
      cropCanvas.width = cropSelection.w;
      cropCanvas.height = cropSelection.h;
      const ctx = cropCanvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(
          sourceCanvas,
          cropSelection.x,
          cropSelection.y,
          cropSelection.w,
          cropSelection.h,
          0,
          0,
          cropSelection.w,
          cropSelection.h
        );
        const dataUrl = cropCanvas.toDataURL('image/png');
        setCroppedPreviewUrl(dataUrl);
      }
    }
  };

  const handleApplyCropToQuestion = () => {
    if (!croppedPreviewUrl) {
      toast.error('Vui lòng kéo chuột chọn vùng ảnh sơ đồ cần cắt trước!');
      return;
    }
    setConfiguredQuestions(prev => {
      const updated = [...prev];
      if (updated[cropTargetQIndex]) {
        updated[cropTargetQIndex] = { ...updated[cropTargetQIndex], image: croppedPreviewUrl };
      }
      return updated;
    });
    const targetQNum = configuredQuestions[cropTargetQIndex]?.stt || (cropTargetQIndex + 1);
    toast.success(`Đã cắt và gắn ảnh sơ đồ vào Câu ${targetQNum} thành công!`);
    setShowCropModal(false);
  };

  // Lấy danh sách đề thi từ server
  const fetchPapers = async () => {
    try {
      setLoading(true);
      const res = await apiClient.get('/exam/papers');
      if (res.data && res.data.success) {
        setPapers(res.data.data);
      }
    } catch (e) {
      console.error(e);
      toast.error('Không thể tải ngân hàng đề thi');
    } finally {
      setLoading(false);
    }
  };

  // Lấy danh sách môn học từ server
  const fetchCourses = async () => {
    try {
      const res = await apiClient.get('/courses');
      if (res.data) {
        const list = Array.isArray(res.data.data) ? res.data.data : Array.isArray(res.data) ? res.data : [];
        setCourses(list);
        if (list.length > 0) {
          setSelectedCourseId(prev => prev || list[0]._id);
        }
      }
    } catch (_) {}
  };

  useEffect(() => {
    fetchPapers();
    fetchCourses();
  }, []);

  // Tự động khởi tạo cấu trúc câu hỏi khi thay đổi số lượng MCQ hoặc Essay
  const generateQuestionsList = (mcqCount: number, essayCount: number, totalScore: number) => {
    const list: ConfiguredQuestion[] = [];
    const totalQ = mcqCount + essayCount;
    if (totalQ === 0) return;

    let scorePerMcq = 0.25;
    let scorePerEssay = 2.0;

    if (mcqCount > 0 && essayCount === 0) {
      scorePerMcq = Math.round((totalScore / mcqCount) * 100) / 100;
    } else if (mcqCount === 0 && essayCount > 0) {
      scorePerEssay = Math.round((totalScore / essayCount) * 100) / 100;
    } else {
      // Hỗn hợp: Đề xuất Trắc nghiệm 6.0đ, Tự luận 4.0đ
      const mcqBudget = totalScore >= 10 ? 6.0 : totalScore * 0.6;
      const essayBudget = totalScore - mcqBudget;
      scorePerMcq = Math.round((mcqBudget / mcqCount) * 100) / 100;
      scorePerEssay = Math.round((essayBudget / essayCount) * 100) / 100;
    }

    // Sinh các câu Trắc nghiệm trước (1..mcqCount)
    for (let i = 1; i <= mcqCount; i++) {
      list.push({
        stt: i,
        type: 'MULTIPLE_CHOICE',
        score: scorePerMcq,
        options: ['A', 'B', 'C', 'D'],
        selectionMode: 'SINGLE',
        correctAnswers: [0], // Mặc định đáp án A
        explanation: `Đáp án câu số ${i}`
      });
    }

    // Sinh các câu Tự luận tiếp theo (mcqCount+1..totalQ)
    for (let j = 1; j <= essayCount; j++) {
      const qNum = mcqCount + j;
      list.push({
        stt: qNum,
        type: 'ESSAY',
        score: scorePerEssay,
        options: [],
        selectionMode: 'SINGLE',
        correctAnswers: [],
        minWords: 50,
        explanation: `Câu tự luận số ${j} (Câu ${qNum} đề thi)`
      });
    }

    setConfiguredQuestions(list);
  };

  // Mở modal tạo đề thi với giá trị mặc định chuẩn hóa
  const handleOpenCreateModal = () => {
    setEditingPaperId(null);
    setEditingEduTechData(null);
    setNewCode(`DE-EXAM-${Date.now().toString().slice(-4)}`);
    setNewTitle('');
    setNewDuration(60);
    setNewTotalScore(10.0);
    setCreateMode('FILE_ATTACHED');
    setStructureType('PURE_MCQ');
    setMcqCountInput(40);
    setEssayCountInput(0);
    setFileUrl('');
    setFileName('');
    setFileSize(0);
    setRawQuickKeyInput('');
    setPreviewTab('FORMATTED');
    setPreviewZoom(100);
    setParsedExamInfo(null);
    setUploadErrorMsg(null);
    setTopicWarning(null);
    setTopicWarningConfirmed(false);
    setContainsEmbeddedAnswers(false);
    setHideOriginalFile(false);
    setEditingQuestionStt(null);
    if (courses.length > 0 && !selectedCourseId) {
      setSelectedCourseId(courses[0]._id);
    }
    generateQuestionsList(40, 0, 10.0);
    setShowCreateModal(true);
  };

  // Mở trình chỉnh sửa đề thi có sẵn
  const handleEditPaper = async (paper: ExamPaperItem) => {
    const toastId = toast.loading('Đang nạp chi tiết đề thi...');
    try {
      const res = await apiClient.get(`/exam/papers/${paper._id}`);
      const full = res.data?.data;
      if (!full) throw new Error('Không tìm thấy dữ liệu đề thi!');

      const subjectId = typeof full.subject === 'object' ? full.subject?._id : full.subject;
      toast.dismiss(toastId);

      if (full.paperType === 'FILE_ATTACHED') {
        setBuilderMode('DUAL_VIEW');
        setEditingPaperId(full._id);
        setEditingEduTechData(null);
        setNewCode(full.code || '');
        setNewTitle(full.title || '');
        setNewDuration(full.durationMinutes || 60);
        setNewTotalScore(full.totalScore || 10);
        if (subjectId) setSelectedCourseId(subjectId);
        setCreateMode('FILE_ATTACHED');
        setFileUrl(full.fileUrl || '');
        setFileName(full.fileName || '');
        setFileSize(full.fileSize || 0);
        setContainsEmbeddedAnswers(Boolean(full.containsEmbeddedAnswers));
        setHideOriginalFile(Boolean(full.hideOriginalFileFromCandidate));
        setUploadErrorMsg(null);
        setTopicWarning(null);
        setTopicWarningConfirmed(false);

        const mappedQs: ConfiguredQuestion[] = (full.questions || []).map((q: any, idx: number) => ({
          stt: q.stt || idx + 1,
          type: q.type === 'ESSAY' ? 'ESSAY' : 'MULTIPLE_CHOICE',
          score: q.score || 0.25,
          options: q.options || ['A', 'B', 'C', 'D'],
          selectionMode: q.selectionMode || 'SINGLE',
          correctAnswers: Array.isArray(q.correctAnswers) && q.correctAnswers.length > 0
            ? q.correctAnswers
            : Array.isArray(q.correctAnswer)
            ? q.correctAnswer
            : q.correctAnswer !== undefined && q.correctAnswer !== null
            ? [Number(q.correctAnswer)]
            : [0],
          prompt: q.content || '',
          content: q.content || '',
          image: q.image || undefined,
          submissionMethod: q.submissionMethod || 'FILE_UPLOAD',
          minWords: q.minWords || 0,
          explanation: q.explanation || '',
          gradingGuide: q.gradingGuide || ''
        }));
        setConfiguredQuestions(mappedQs);
        setMcqCountInput(mappedQs.filter((q) => q.type === 'MULTIPLE_CHOICE').length);
        setEssayCountInput(mappedQs.filter((q) => q.type === 'ESSAY').length);
        setShowCreateModal(true);
      } else {
        const mappedBuilderQs: BuilderQuestion[] = (full.questions || []).map((q: any, idx: number) => {
          const g = q.geometryData || {};
          return {
            stt: q.stt || idx + 1,
            type: q.type || 'MULTIPLE_CHOICE',
            score: q.score || 1.0,
            prompt: q.content || '',
            explanation: q.explanation || '',
            difficulty: (['EASY', 'MEDIUM', 'HARD'].includes(String(q.difficulty || '').toUpperCase())
              ? String(q.difficulty).toUpperCase()
              : 'MEDIUM') as 'EASY' | 'MEDIUM' | 'HARD',
            chapter: q.chapter || '',
            tags: Array.isArray(q.tags) ? q.tags : [],
            timeLimitSeconds: q.timeLimitSeconds || 20,
            options: q.options || [],
            selectionMode: q.selectionMode || 'SINGLE',
            scoringMode: q.scoringMode || 'ALL_OR_NOTHING',
            correctAnswers: Array.isArray(q.correctAnswers) && q.correctAnswers.length > 0
              ? q.correctAnswers
              : Array.isArray(q.correctAnswer)
              ? q.correctAnswer
              : q.correctAnswer !== undefined && q.correctAnswer !== null
              ? [Number(q.correctAnswer)]
              : [0],
            blankTemplate: q.blankTemplate || '',
            blankAnswers: q.blankAnswers || [],
            imageUrl: q.image || '',
            imageCaption: q.imageCaption || '',
            audioUrl: q.audioUrl || '',
            audioName: q.audioName || '',
            playLimit: q.playLimit || 2,
            geometryType: g.geometryType || 'TRIANGLE',
            targetUnknown: g.targetUnknown || '',
            expectedAnswer: g.expectedAnswer || '',
            proofGuidelines: g.proofGuidelines || '',
            bhLength: g.bhLength,
            chLength: g.chLength,
            radius: g.radius,
            chordDist: g.chordDist,
            widthA: g.widthA,
            widthB: g.widthB,
            heightH: g.heightH,
            x1: g.x1,
            y1: g.y1,
            x2: g.x2,
            y2: g.y2,
            codeLanguage: q.codeLanguage || 'cpp',
            buggyCode: q.buggyCode || '',
            fixedCode: q.fixedCode || '',
            starterCode: q.starterCode || '',
            testCases: q.testCases || [],
            minWords: q.minWords || 0,
            submissionMethod: q.submissionMethod || 'TEXT_EDITOR',
            attachments: Array.isArray(q.attachments) ? q.attachments : [],
            gradingGuide: q.gradingGuide || ''
          };
        });

        setEditingEduTechData({
          id: full._id,
          title: full.title || '',
          code: full.code || '',
          duration: full.durationMinutes || 60,
          courseId: subjectId || courses[0]?._id || '',
          isQuizArena: Boolean(full.isQuizArena),
          containsEmbeddedAnswers: Boolean(full.containsEmbeddedAnswers),
          hideOriginalFile: Boolean(full.hideOriginalFileFromCandidate),
          questions: mappedBuilderQs
        });
        setBuilderMode('EDUTECH');
        setIsQuizModeForBuilder(Boolean(full.isQuizArena));
        setShowCreateModal(true);
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || err.message || 'Không thể tải chi tiết đề thi', { id: toastId });
    }
  };

  // Xóa đề thi sau khi xác nhận
  const handleConfirmDeletePaper = async () => {
    if (!paperToDelete) return;
    setIsDeletingPaper(true);
    try {
      const res = await apiClient.delete(`/exam/papers/${paperToDelete._id}`);
      if (res.data?.success) {
        toast.success(res.data.message || 'Đã xóa đề thi thành công!');
        setPaperToDelete(null);
        fetchPapers();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Không thể xóa đề thi');
    } finally {
      setIsDeletingPaper(false);
    }
  };

  // Chuyển đổi cấu trúc mẫu
  const handleApplyStructurePreset = (preset: 'PURE_MCQ' | 'HYBRID' | 'PURE_ESSAY') => {
    setStructureType(preset);
    if (preset === 'PURE_MCQ') {
      setMcqCountInput(40);
      setEssayCountInput(0);
      generateQuestionsList(40, 0, newTotalScore);
    } else if (preset === 'HYBRID') {
      setMcqCountInput(30);
      setEssayCountInput(2);
      generateQuestionsList(30, 2, newTotalScore);
    } else if (preset === 'PURE_ESSAY') {
      setMcqCountInput(0);
      setEssayCountInput(4);
      generateQuestionsList(0, 4, newTotalScore);
    }
  };

  // Upload file đề thi lên Server và tự động trích xuất câu hỏi & đáp án
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('file', file);
    if (selectedCourseId) {
      formData.append('courseId', selectedCourseId);
    }

    try {
      setIsUploading(true);
      setUploadErrorMsg(null);
      const res = await apiClient.post('/exam/upload-paper-file', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      if (res.data && res.data.success) {
        const d = res.data.data;
        setFileUrl(d.fileUrl);
        setFileName(d.fileName);
        setFileSize(d.fileSize);

        const hasEmbedded = Boolean(d.containsEmbeddedAnswers);
        setContainsEmbeddedAnswers(hasEmbedded);
        setHideOriginalFile(Boolean(d.autoHideOriginalFile || hasEmbedded));

        if (d.topicCheck?.isMismatch) {
          setTopicWarning(d.topicCheck);
          setTopicWarningConfirmed(false);
        } else {
          setTopicWarning(null);
          setTopicWarningConfirmed(false);
        }

        const parsed = d.parsed;
        if (parsed && parsed.canParseText && parsed.detectedQuestionsCount > 0) {
          setParsedExamInfo({
            detectedQuestionsCount: parsed.detectedQuestionsCount,
            mcqCount: parsed.mcqCount,
            essayCount: parsed.essayCount,
            hasAnswers: parsed.hasAnswers
          });
          let finalParsedQuestions = parsed.questions;
          let extractedDiagramCount = finalParsedQuestions.filter((q: any) => Boolean(q.image)).length;
          if (file.name.toLowerCase().endsWith('.pdf')) {
            const pdfImgMap = await extractQuestionImagesFromPdf(file, finalParsedQuestions, {
              stopAtFirstHet: true
            });
            if (pdfImgMap.size > 0) {
              finalParsedQuestions = finalParsedQuestions.map((q: any) => {
                const foundUrl = pdfImgMap.get(Number(q.stt));
                return foundUrl && !q.image ? { ...q, image: foundUrl } : q;
              });
              extractedDiagramCount = finalParsedQuestions.filter((q: any) => Boolean(q.image)).length;
            }
          }
          setConfiguredQuestions(finalParsedQuestions);
          setMcqCountInput(parsed.mcqCount);
          setEssayCountInput(parsed.essayCount);
          setRawQuickKeyInput(parsed.quickAnswerString || '');

          // Tự động nhận diện và điền siêu dữ liệu đề thi (Metadata) từ tệp
          if (parsed.metadata) {
            if (parsed.metadata.code) {
              const c = parsed.metadata.code.trim();
              setNewCode(c.length <= 3 ? `DE-${c}` : c);
            }
            if (parsed.metadata.duration && parsed.metadata.duration > 0) {
              setNewDuration(parsed.metadata.duration);
            }
            if (!newTitle) {
              const selectedCourseObj = courses.find((c) => c._id === selectedCourseId);
              const subj = parsed.metadata.subject || selectedCourseObj?.name || 'Học phần';
              const codeStr = parsed.metadata.code ? ` (Mã đề ${parsed.metadata.code})` : '';
              setNewTitle(parsed.metadata.title || `Kiểm tra Kết thúc Học phần ${subj}${codeStr}`);
            }
          }

          // Tự động đồng bộ thang điểm tổng
          const sumScore = parsed.questions.reduce((sum: number, q: any) => sum + (Number(q.score) || 0), 0);
          if (sumScore > 0) {
            setNewTotalScore(Math.round(sumScore * 100) / 100);
          }

          if (parsed.essayCount > 0 && parsed.mcqCount > 0) {
            setStructureType('HYBRID');
          } else if (parsed.essayCount > 0 && parsed.mcqCount === 0) {
            setStructureType('PURE_ESSAY');
          } else {
            setStructureType('PURE_MCQ');
          }

          setPreviewTab('FORMATTED');

          const diagramSuffix =
            extractedDiagramCount > 0 ? ` • Tự động trích xuất ${extractedDiagramCount} hình vẽ/sơ đồ` : '';
          toast.success(
            hasEmbedded
              ? `Đã bóc tách ${parsed.detectedQuestionsCount} câu hỏi${diagramSuffix}, tách sạch đáp án & khóa file gốc với thí sinh!`
              : `Đã bóc tách đề thi: Nhận diện ${parsed.detectedQuestionsCount} câu hỏi (${parsed.mcqCount} trắc nghiệm, ${parsed.essayCount} tự luận)${diagramSuffix}!`,
            { duration: 6000 }
          );
        } else {
          setParsedExamInfo(null);
          toast.success(`Đã tải lên tệp đề thi dạng ảnh/scan: ${d.fileName}`);
        }
      }
    } catch (err: any) {
      const errMsg = err.response?.data?.message || 'Lỗi khi tải file lên máy chủ';
      setUploadErrorMsg(errMsg);
      setFileUrl('');
      setFileName('');
      setFileSize(0);
      setParsedExamInfo(null);
      setTopicWarning(null);
      setContainsEmbeddedAnswers(false);
      toast.error(errMsg, { duration: 6000 });
    } finally {
      setIsUploading(false);
      e.target.value = '';
    }
  };

  // Xử lý chọn đáp án đúng cho câu hỏi trắc nghiệm (Hỗ trợ cả 1 đáp án và Nhiều đáp án đúng)
  const handleToggleOptionAnswer = (qIndex: number, optIdx: number) => {
    setConfiguredQuestions(prev => {
      const updated = [...prev];
      const q = { ...updated[qIndex] };
      const currentList = Array.isArray(q.correctAnswers) ? [...q.correctAnswers] : [];

      if (q.selectionMode === 'SINGLE') {
        // Chọn 1 đáp án duy nhất (Radio behavior)
        q.correctAnswers = [optIdx];
      } else {
        // Nhiều đáp án đúng hoặc Đáp án tương đương (Checkbox toggle)
        const idx = currentList.indexOf(optIdx);
        if (idx >= 0) {
          // Bỏ chọn nếu còn > 1 đáp án
          if (currentList.length > 1) {
            currentList.splice(idx, 1);
          } else {
            toast('Câu trắc nghiệm phải có ít nhất 1 đáp án đúng', { icon: 'ℹ️' });
            return prev;
          }
        } else {
          currentList.push(optIdx);
          currentList.sort((a, b) => a - b);
        }
        q.correctAnswers = currentList;
      }

      updated[qIndex] = q;
      return updated;
    });
  };

  // Thay đổi phương thức nộp bài của câu tự luận (Gõ text vs Chụp ảnh giấy/Upfile vs Kết hợp)
  const handleChangeSubmissionMethod = (qIndex: number, method: 'TEXT_EDITOR' | 'FILE_UPLOAD' | 'HYBRID_TEXT_FILE') => {
    setConfiguredQuestions(prev => {
      const updated = [...prev];
      updated[qIndex] = { ...updated[qIndex], submissionMethod: method };
      return updated;
    });
  };

  // Thay đổi chế độ chọn của câu (1 đáp án vs Nhiều đáp án đúng vs Đáp án tương đương)
  const handleChangeSelectionMode = (qIndex: number, mode: 'SINGLE' | 'MULTIPLE' | 'ALTERNATIVE') => {
    setConfiguredQuestions(prev => {
      const updated = [...prev];
      const q = { ...updated[qIndex] };
      q.selectionMode = mode;
      // Nếu chuyển về SINGLE mà đang có nhiều đáp án, giữ lại đáp án đầu tiên
      if (mode === 'SINGLE' && q.correctAnswers.length > 1) {
        q.correctAnswers = [q.correctAnswers[0]];
      }
      updated[qIndex] = q;
      return updated;
    });
  };

  // Chuyển đổi loại câu giữa Trắc nghiệm và Tự luận
  const handleToggleQuestionType = (qIndex: number) => {
    setConfiguredQuestions(prev => {
      const updated = [...prev];
      const q = { ...updated[qIndex] };
      if (q.type === 'MULTIPLE_CHOICE') {
        q.type = 'ESSAY';
        q.options = [];
        q.correctAnswers = [];
        q.score = 2.0;
        q.minWords = 50;
      } else {
        q.type = 'MULTIPLE_CHOICE';
        q.options = ['A', 'B', 'C', 'D'];
        q.selectionMode = 'SINGLE';
        q.correctAnswers = [0];
        q.score = 0.25;
      }
      updated[qIndex] = q;
      return updated;
    });
  };

  // Thay đổi điểm của một câu
  const handleQuestionScoreChange = (qIndex: number, newScore: number) => {
    setConfiguredQuestions(prev => {
      const updated = [...prev];
      updated[qIndex] = { ...updated[qIndex], score: Math.max(0, newScore) };
      return updated;
    });
  };

  // Phân tích và áp dụng chuỗi đáp án siêu tốc
  // Cú pháp hỗ trợ: "1A 2B 3C 4:A,C 5:TL 6:TL"
  const handleApplyQuickAnswerString = () => {
    if (!rawQuickKeyInput.trim()) return;

    const tokens = rawQuickKeyInput.trim().split(/\s+/);
    let successCount = 0;

    setConfiguredQuestions(prev => {
      const updated = [...prev];

      tokens.forEach(tok => {
        // Cú pháp 1: "5:TL" hoặc "5TL" -> Câu 5 là Tự luận
        const essayMatch = tok.toUpperCase().match(/^(\d+)[:=-]?(TL|TU_LUAN|ESSAY)$/);
        if (essayMatch) {
          const qIdx = parseInt(essayMatch[1]) - 1;
          if (qIdx >= 0 && qIdx < updated.length) {
            updated[qIdx] = {
              ...updated[qIdx],
              type: 'ESSAY',
              options: [],
              correctAnswers: [],
              score: updated[qIdx].score || 2.0
            };
            successCount++;
          }
          return;
        }

        // Cú pháp 2: "4:A,C" hoặc "4:AC" -> Câu 4 nhiều đáp án đúng A và C
        const multiMatch = tok.toUpperCase().match(/^(\d+)[:=-]?([A-E,]+)$/);
        if (multiMatch) {
          const qIdx = parseInt(multiMatch[1]) - 1;
          const lettersStr = multiMatch[2].replace(/,/g, '');
          const optIndices: number[] = [];

          for (const char of lettersStr) {
            const code = char.charCodeAt(0) - 65;
            if (code >= 0 && code <= 4 && !optIndices.includes(code)) {
              optIndices.push(code);
            }
          }

          if (qIdx >= 0 && qIdx < updated.length && optIndices.length > 0) {
            optIndices.sort((a, b) => a - b);
            const isMulti = optIndices.length > 1;
            updated[qIdx] = {
              ...updated[qIdx],
              type: 'MULTIPLE_CHOICE',
              options: ['A', 'B', 'C', 'D'],
              selectionMode: isMulti ? 'MULTIPLE' : 'SINGLE',
              correctAnswers: optIndices
            };
            successCount++;
          }
        }
      });

      return updated;
    });

    toast.success(`Đã cập nhật thành công ${successCount} câu từ chuỗi đáp án!`);
  };

  // Tính tổng điểm hiện tại của các câu
  const currentTotalScore = Math.round(
    configuredQuestions.reduce((sum, q) => sum + (Number(q.score) || 0), 0) * 100
  ) / 100;

  // Lưu đề thi chính thức
  const handleCreatePaper = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!newTitle.trim() || !newCode.trim()) {
      toast.error('Vui lòng nhập đầy đủ tiêu đề và mã đề thi!');
      return;
    }

    if (createMode === 'FILE_ATTACHED' && !fileUrl) {
      toast.error('Vui lòng tải lên tệp đề thi (PDF / Word / Ảnh) trước khi lưu!');
      return;
    }

    if (topicWarning?.isMismatch && !topicWarningConfirmed) {
      toast.error('Đề thi đang có cảnh báo lạc chủ đề! Vui lòng chuyển sang đúng học phần hoặc tích xác nhận cảnh báo trước khi lưu.');
      return;
    }

    if (configuredQuestions.length === 0) {
      toast.error('Đề thi phải có ít nhất 1 câu hỏi!');
      return;
    }

    try {
      // Chuẩn hóa mảng questions gửi lên server
      const formattedQuestions = configuredQuestions.map(q => {
        const isMcq = q.type === 'MULTIPLE_CHOICE';
        let corr: any = null;
        if (isMcq) {
          corr = q.selectionMode === 'SINGLE'
            ? (q.correctAnswers[0] ?? 0)
            : q.correctAnswers;
        }

        return {
          stt: q.stt,
          type: q.type,
          content: q.content || q.prompt || (isMcq ? `Câu ${q.stt}` : `Câu ${q.stt} (Tự luận)`),
          prompt: q.prompt || q.content || '',
          image: q.image || null,
          options: (q.options && q.options.length >= 2) ? q.options : (isMcq ? ['A', 'B', 'C', 'D'] : []),
          correctAnswer: corr,
          correctAnswers: q.correctAnswers,
          selectionMode: q.selectionMode,
          submissionMethod: q.submissionMethod || (isMcq ? 'MCQ_SELECT' : 'FILE_UPLOAD'),
          allowAttachment: q.submissionMethod !== 'TEXT_EDITOR',
          scoringMode: 'ALL_OR_NOTHING',
          score: Number(q.score) || 0.5,
          minWords: q.minWords || 0,
          explanation: q.explanation || '',
          gradingGuide: q.gradingGuide || ''
        };
      });

      const mcqCount = formattedQuestions.filter(q => q.type === 'MULTIPLE_CHOICE').length;
      const essayCount = formattedQuestions.filter(q => q.type === 'ESSAY').length;

      let effectiveStructure: 'PURE_MCQ' | 'HYBRID' | 'PURE_ESSAY' = 'PURE_MCQ';
      let effectiveSubMode = 'OMR_BUBBLE_SHEET';

      if (mcqCount > 0 && essayCount > 0) {
        effectiveStructure = 'HYBRID';
        effectiveSubMode = 'HYBRID';
      } else if (mcqCount === 0 && essayCount > 0) {
        effectiveStructure = 'PURE_ESSAY';
        effectiveSubMode = 'ESSAY_TEXT';
      }

      const payload = {
        code: newCode.trim().toUpperCase(),
        title: newTitle.trim(),
        subject: selectedCourseId || (courses[0] ? courses[0]._id : undefined),
        durationMinutes: newDuration,
        totalScore: Number(newTotalScore) || 10.0,
        paperType: createMode === 'FILE_ATTACHED' ? 'FILE_ATTACHED' : 'STRUCTURED_QUIZ',
        structureType: effectiveStructure,
        mcqCount,
        essayCount,
        fileUrl: createMode === 'FILE_ATTACHED' ? fileUrl : null,
        fileName: createMode === 'FILE_ATTACHED' ? fileName : null,
        fileSize: createMode === 'FILE_ATTACHED' ? fileSize : 0,
        containsEmbeddedAnswers,
        hideOriginalFileFromCandidate: hideOriginalFile,
        totalQuestions: formattedQuestions.length,
        submissionMode: effectiveSubMode,
        questions: formattedQuestions
      };

      const res = editingPaperId
        ? await apiClient.put(`/exam/papers/${editingPaperId}`, payload)
        : await apiClient.post('/exam/papers', payload);

      if (res.data && res.data.success) {
        toast.success(editingPaperId ? 'Cập nhật đề thi thành công!' : 'Soạn đề thi mới và cấu hình đáp án thành công!');
        setShowCreateModal(false);
        setEditingPaperId(null);
        fetchPapers();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi khi lưu đề thi');
    }
  };

  // Lọc danh sách đề thi theo tìm kiếm và metadata (độ khó, chương, nhãn tag)
  const hasActivePaperFilters = Boolean(
    searchTerm.trim() || difficultyFilter !== 'ALL' || chapterFilter.trim() || tagFilter.trim()
  );

  const filtered = papers.filter((p) => {
    const qs = Array.isArray(p.questions) ? p.questions : [];
    const qLower = searchTerm.trim().toLowerCase();
    if (qLower) {
      const matchCore =
        (p.title || '').toLowerCase().includes(qLower) ||
        (p.code || '').toLowerCase().includes(qLower) ||
        (p.subjectName || '').toLowerCase().includes(qLower);
      const matchMeta = qs.some(
        (q: any) =>
          String(q?.chapter || '').toLowerCase().includes(qLower) ||
          (Array.isArray(q?.tags) && q.tags.some((t: any) => String(t || '').toLowerCase().includes(qLower)))
      );
      if (!matchCore && !matchMeta) return false;
    }

    if (difficultyFilter !== 'ALL') {
      const hasDiff = qs.some(
        (q: any) => String(q?.difficulty || 'MEDIUM').toUpperCase() === difficultyFilter
      );
      if (!hasDiff) return false;
    }

    const chLower = chapterFilter.trim().toLowerCase();
    if (chLower) {
      const hasChapter = qs.some((q: any) =>
        String(q?.chapter || '').toLowerCase().includes(chLower)
      );
      if (!hasChapter) return false;
    }

    const tgLower = tagFilter.trim().toLowerCase();
    if (tgLower) {
      const hasTag = qs.some(
        (q: any) =>
          Array.isArray(q?.tags) &&
          q.tags.some((t: any) => String(t || '').toLowerCase().includes(tgLower))
      );
      if (!hasTag) return false;
    }

    return true;
  });

  // Lọc câu hỏi trong ma trận đáp án của modal
  const filteredConfigQuestions = configuredQuestions.filter(q => {
    if (filterQuestionType === 'MCQ') return q.type === 'MULTIPLE_CHOICE';
    if (filterQuestionType === 'ESSAY') return q.type === 'ESSAY';
    if (filterQuestionType === 'MULTI_CORRECT') {
      return q.type === 'MULTIPLE_CHOICE' && q.correctAnswers.length > 1;
    }
    return true;
  });

  // Khóa scroll nền & xử lý phím Escape cho Dual-View / Crop modal
  useEffect(() => {
    const hasFullscreenOverlay = showCropModal || (showCreateModal && builderMode === 'DUAL_VIEW');
    if (!hasFullscreenOverlay) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showCropModal) {
          setShowCropModal(false);
        } else if (showCreateModal && builderMode === 'DUAL_VIEW') {
          setShowCreateModal(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showCropModal, showCreateModal, builderMode]);

  return (
    <div className="min-h-screen font-sans text-[var(--color-ink)] transition-colors">
      <div className="w-full max-w-[1600px] mx-auto space-y-6">
        {/* ── 1. HEADER ── */}
        <AceternityPageBanner
          badge={`${papers.length} đề thi`}
          icon={<BookOpen className="w-6 h-6" aria-hidden="true" />}
          title="Ngân hàng"
          highlight="đề thi"
          description="Soạn thảo đề trắc nghiệm, tự luận và nhập từ PDF/Word."
          actions={
            <>
              <button
                type="button"
                onClick={() => {
                  setBuilderMode('EDUTECH');
                  setIsQuizModeForBuilder(true);
                  handleOpenCreateModal();
                }}
                className="flex items-center space-x-1.5 px-4 py-2 eg-btn-gradient rounded-lg text-xs cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Tạo đề đấu trường</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setBuilderMode('EDUTECH');
                  setIsQuizModeForBuilder(false);
                  handleOpenCreateModal();
                }}
                className="flex items-center space-x-1.5 px-4 py-2 eg-glass-pill text-xs rounded-lg cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5 text-[var(--color-accent)]" aria-hidden="true" />
                <span>Soạn đề thi</span>
              </button>
            </>
          }
        />

        {/* ── 2. TOP-RULED MONOGRAPH OVERVIEW BAR ── */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="eg-cyber-card eg-folio-accent p-5 flex flex-col justify-between relative overflow-hidden">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--color-muted)] uppercase tracking-wider">Kho đề thi khảo thí</span>
              <BookOpen className="w-4 h-4 text-[var(--color-electric)]" aria-hidden="true" />
            </div>
            <div className="my-2">
              <div className="text-3xl font-bold font-mono tabular-nums text-[var(--color-ink)] tracking-tight">
                {papers.length}
              </div>
              <p className="text-xs text-[var(--color-muted)] mt-0.5">Đề thi đã được kiểm duyệt</p>
            </div>
            <div className="pt-2.5 border-t border-[var(--color-rule)] flex items-center justify-between text-xs font-semibold">
              <span className="text-emerald-700 dark:text-emerald-400">100% Khảo thí số</span>
              <span className="text-[var(--color-muted)] font-mono">Đầy đủ ma trận</span>
            </div>
          </div>

          <div className="eg-cyber-card eg-folio-emerald p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--color-muted)] uppercase tracking-wider">Hình thức câu hỏi</span>
              <CheckSquare className="w-4 h-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
            </div>
            <div className="my-2">
              <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 tracking-tight">
                Trắc nghiệm + Tự luận
              </div>
              <p className="text-xs text-[var(--color-muted)] mt-0.5">Tự động xáo trộn đề &amp; mã đề</p>
            </div>
            <div className="pt-2.5 border-t border-[var(--color-rule)] flex items-center justify-between text-xs font-semibold">
              <span className="text-emerald-700 dark:text-emerald-400">Trắc nghiệm: Chấm tức thì</span>
              <span className="text-[var(--color-muted)]">Tự luận: Rọc phách</span>
            </div>
          </div>

          <div className="eg-cyber-card eg-folio-accent p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--color-muted)] uppercase tracking-wider">Đấu trường trắc nghiệm</span>
              <Zap className="w-4 h-4 text-[var(--color-electric)]" aria-hidden="true" />
            </div>
            <div className="my-2">
              <div className="text-3xl font-bold font-mono tabular-nums text-[var(--color-ink)] tracking-tight">
                {papers.filter(p => p.isQuizArena).length} <span className="text-xs font-normal text-[var(--color-muted)] font-sans">bộ đề Quiz</span>
              </div>
              <p className="text-xs text-[var(--color-muted)] mt-0.5">Bảng xếp hạng trực tiếp &amp; Điểm tốc độ</p>
            </div>
            <div className="pt-2.5 border-t border-[var(--color-rule)] flex items-center justify-between text-xs text-[var(--color-electric)] font-semibold">
              <span>Tương tác trực tiếp giảng đường</span>
              <span className="text-[var(--color-muted)] font-normal">Realtime</span>
            </div>
          </div>
        </div>

        {/* ── 3. TOOLBAR TÌM KIẾM & BỘ LỌC METADATA ── */}
        <div className="eg-cyber-card p-3 px-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[200px] sm:max-w-md">
              <Search className="w-3.5 h-3.5 text-[var(--color-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <input
                type="text"
                aria-label="Tìm kiếm mã đề, môn học, tiêu đề, chương hoặc tag"
                placeholder="Tìm mã đề, môn học, tiêu đề, chương, tag..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-lg pl-9 pr-4 py-2 text-base sm:text-xs text-[var(--color-ink)] placeholder-[var(--color-muted)] focus:outline-none focus:border-[var(--color-focus)] transition-all"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <select
                id="papers-filter-difficulty"
                aria-label="Lọc đề thi theo độ khó"
                value={difficultyFilter}
                onChange={(e) => setDifficultyFilter(e.target.value as 'ALL' | 'EASY' | 'MEDIUM' | 'HARD')}
                className="w-full sm:w-auto bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-lg px-2.5 py-2 text-base sm:text-xs text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-focus)]"
              >
                <option value="ALL">Độ khó: Tất cả</option>
                <option value="EASY">Dễ (EASY)</option>
                <option value="MEDIUM">Trung bình (MEDIUM)</option>
                <option value="HARD">Khó (HARD)</option>
              </select>
              <input
                id="papers-filter-chapter"
                type="text"
                aria-label="Lọc đề thi theo chương"
                placeholder="Lọc theo chương..."
                value={chapterFilter}
                onChange={(e) => setChapterFilter(e.target.value)}
                className="w-full sm:w-36 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-lg px-2.5 py-2 text-base sm:text-xs text-[var(--color-ink)] placeholder-[var(--color-muted)] focus:outline-none focus:border-[var(--color-focus)]"
              />
              <input
                id="papers-filter-tag"
                type="text"
                aria-label="Lọc đề thi theo nhãn tag"
                placeholder="Lọc theo tag..."
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
                className="w-full sm:w-32 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-lg px-2.5 py-2 text-base sm:text-xs text-[var(--color-ink)] placeholder-[var(--color-muted)] focus:outline-none focus:border-[var(--color-focus)]"
              />
              {hasActivePaperFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                    setDifficultyFilter('ALL');
                    setChapterFilter('');
                    setTagFilter('');
                  }}
                  className="px-2.5 py-2 rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] hover:border-[var(--color-electric)] text-xs font-semibold text-[var(--color-ink)] cursor-pointer shrink-0"
                >
                  Xóa lọc
                </button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--color-rule)]">
            <h2 className="text-sm font-bold text-[var(--color-ink)] shrink-0">
              Danh mục đề thi
            </h2>
            <span className="text-xs text-[var(--color-muted)] font-mono tabular-nums">
              Hiển thị {filtered.length} / {papers.length} đề thi
            </span>
          </div>
        </div>

        {/* Danh sách đề thi */}
        {loading ? (
          <div className="py-20 text-center text-[var(--color-muted)]">
            <Loader2 className="w-8 h-8 mx-auto mb-2 text-[var(--color-electric)] animate-spin" aria-hidden="true" />
            <p className="text-xs">Đang nạp ngân hàng đề thi…</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filtered.map(paper => {
              const isFileAttached = paper.paperType === 'FILE_ATTACHED' || !!paper.fileUrl;
              const isHybrid = paper.structureType === 'HYBRID' || (paper.mcqCount && paper.essayCount);

              return (
                <div
                  key={paper._id}
                  className="eg-cyber-card p-5 flex flex-col justify-between group"
                >
                  <div className="space-y-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink)]">
                          {paper.code}
                        </span>
                        {paper.isQuizArena ? (
                          <span className="eg-state-cell eg-state-cell--accent">
                            <Gamepad2 className="w-3 h-3" aria-hidden="true" /> Đấu trường
                          </span>
                        ) : isHybrid ? (
                          <span className="eg-state-cell eg-state-cell--accent">
                            <Zap className="w-3 h-3" aria-hidden="true" /> Hỗn hợp
                          </span>
                        ) : isFileAttached ? (
                          <span className="eg-state-cell eg-state-cell--accent">
                            <FileText className="w-3 h-3" aria-hidden="true" /> File đề
                          </span>
                        ) : (
                          <span className="eg-state-cell eg-state-cell--accent">
                            <Zap className="w-3 h-3" aria-hidden="true" /> Quiz số
                          </span>
                        )}
                      </div>
                      <span className="eg-state-cell eg-state-cell--safe shrink-0">
                        Đã duyệt
                      </span>
                    </div>

                    <h3 className="text-base font-bold text-[var(--color-ink)] group-hover:text-[var(--color-electric)] transition-colors line-clamp-2">
                      {paper.title}
                    </h3>

                    <div className="space-y-1.5 text-xs text-[var(--color-ink-2)] bg-[var(--color-paper)] p-3 rounded-lg border border-[var(--color-rule)]">
                      <div className="flex justify-between">
                        <span>Môn học:</span>
                        <span className="text-[var(--color-ink)] font-medium">{paper.subjectName || 'Chưa gán môn học'}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Cơ cấu câu hỏi:</span>
                        <span className="text-[var(--color-accent)] font-bold">
                          {paper.totalQuestions || paper.questions?.length || 0} câu
                          {paper.mcqCount ? ` (${paper.mcqCount} Trắc nghiệm` : ''}
                          {paper.essayCount ? `, ${paper.essayCount} Tự luận)` : paper.mcqCount ? ')' : ''}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Thời gian làm bài:</span>
                        <span className="text-[var(--color-ink)] font-semibold">{paper.durationMinutes} phút</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Phương thức nộp:</span>
                        <span className="text-[var(--color-ink)] font-medium">
                          {paper.submissionMode === 'HYBRID'
                            ? 'Phiếu OMR + Hộp Tự luận'
                            : paper.submissionMode === 'OMR_BUBBLE_SHEET'
                            ? 'Phiếu tô trắc nghiệm OMR'
                            : 'Bài làm tự luận'}
                        </span>
                      </div>
                    </div>

                    {(() => {
                      const qs = Array.isArray(paper.questions) ? paper.questions : [];
                      const diffCounts = { EASY: 0, MEDIUM: 0, HARD: 0 };
                      const chapterSet = new Set<string>();
                      const tagSet = new Set<string>();
                      for (const q of qs) {
                        const d = String(q?.difficulty || '').toUpperCase();
                        if (d === 'EASY' || d === 'MEDIUM' || d === 'HARD') diffCounts[d] += 1;
                        if (q?.chapter && String(q.chapter).trim()) chapterSet.add(String(q.chapter).trim());
                        if (Array.isArray(q?.tags)) {
                          for (const t of q.tags) {
                            if (t && String(t).trim()) tagSet.add(String(t).trim());
                          }
                        }
                      }
                      const chapters = Array.from(chapterSet).slice(0, 2);
                      const tags = Array.from(tagSet).slice(0, 3);
                      const hasAnyMeta =
                        diffCounts.EASY > 0 || diffCounts.MEDIUM > 0 || diffCounts.HARD > 0 ||
                        chapters.length > 0 || tags.length > 0;
                      if (!hasAnyMeta) return null;
                      return (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          {diffCounts.EASY > 0 && (
                            <span className="px-2 py-0.5 rounded-md font-semibold bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/25">
                              Dễ: {diffCounts.EASY}
                            </span>
                          )}
                          {diffCounts.MEDIUM > 0 && (
                            <span className="px-2 py-0.5 rounded-md font-semibold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/25">
                              TB: {diffCounts.MEDIUM}
                            </span>
                          )}
                          {diffCounts.HARD > 0 && (
                            <span className="px-2 py-0.5 rounded-md font-semibold bg-rose-500/15 text-rose-800 dark:text-rose-300 border border-rose-500/25">
                              Khó: {diffCounts.HARD}
                            </span>
                          )}
                          {chapters.map((ch) => (
                            <span
                              key={ch}
                              className="px-2 py-0.5 rounded-md font-medium bg-[var(--color-paper)] text-[var(--color-ink-2)] border border-[var(--color-rule)] truncate max-w-[160px]"
                              title={ch}
                            >
                              {ch}
                            </span>
                          ))}
                          {tags.map((tg) => (
                            <span
                              key={tg}
                              className="px-2 py-0.5 rounded-md font-mono bg-sky-500/15 text-sky-800 dark:text-sky-300 border border-sky-500/25"
                            >
                              #{tg}
                            </span>
                          ))}
                        </div>
                      );
                    })()}
                  </div>

                  <div className="mt-4 space-y-2">
                    {paper.fileUrl && (
                      <a
                        href={paper.fileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full py-2 bg-[var(--color-paper)] hover:border-[var(--color-electric)] text-[var(--color-ink)] border border-[var(--color-rule)] rounded-lg text-xs font-semibold transition flex items-center justify-center space-x-1.5 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5 text-[var(--color-accent)]" aria-hidden="true" />
                        <span>Xem File Đề Thi Gốc ({paper.fileName || 'PDF'})</span>
                      </a>
                    )}
                    <div className="flex items-center gap-2 pt-3 border-t border-[var(--color-rule)]">
                      <button
                        type="button"
                        onClick={() => setSelectedPaper(paper)}
                        className="flex-1 py-2 eg-glass-pill rounded-lg text-xs flex items-center justify-center space-x-1.5 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5 text-[var(--color-accent)]" aria-hidden="true" />
                        <span>Xem Ma Trận</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEditPaper(paper)}
                        title="Chỉnh sửa đề thi"
                        className="px-3 py-2 bg-[var(--color-paper-2)] hover:border-[var(--color-electric)] text-[var(--color-ink)] border border-[var(--color-rule-strong)] rounded-lg text-xs font-semibold transition flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-[var(--color-accent)]" aria-hidden="true" />
                        <span>Sửa</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Xóa đề thi ${paper.code}`}
                        onClick={() => setPaperToDelete(paper)}
                        title="Xóa đề thi"
                        className="p-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-400 border border-rose-500/30 rounded-lg text-xs transition cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── MODAL XEM CHI TIẾT ĐỀ THI ── */}
      <Modal
        isOpen={!!selectedPaper}
        onClose={() => setSelectedPaper(null)}
        title={
          selectedPaper ? (
            <div className="flex items-center space-x-3">
              <span className="font-mono text-xs font-bold text-cyan-800 dark:text-cyan-400 px-2.5 py-1 rounded bg-cyan-500/15 border border-cyan-500/30 shrink-0">
                {selectedPaper.code}
              </span>
              <span className="text-base font-bold text-[var(--color-ink)] truncate max-w-md">{selectedPaper.title}</span>
            </div>
          ) : (
            ''
          )
        }
        maxWidth="max-w-3xl"
      >
        {selectedPaper && (
          <div className="space-y-4">
            <div className="max-h-[60vh] overflow-y-auto custom-scrollbar space-y-4 pr-1">
              {selectedPaper.fileUrl && (
                <div className="p-4 bg-indigo-500/10 border border-indigo-500/30 rounded-2xl flex items-center justify-between gap-3">
                  <div className="flex items-center space-x-3 min-w-0">
                    <FileText className="w-8 h-8 text-indigo-700 dark:text-indigo-400 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[var(--color-ink)]">Tệp đề thi đính kèm:</p>
                      <p className="text-[11px] text-[var(--color-ink-2)] truncate">{selectedPaper.fileName || selectedPaper.fileUrl}</p>
                    </div>
                  </div>
                  <a
                    href={selectedPaper.fileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-1.5 eg-btn-gradient text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 shadow-sm shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Mở / Tải Tệp</span>
                  </a>
                </div>
              )}

              <div className="space-y-3">
                {selectedPaper.questions?.map((q, idx) => {
                  const isEssay = q.type === 'ESSAY' || q.type === 'CODING_PROBLEM';
                  return (
                    <div key={q._id || idx} className="p-4 bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl space-y-2 text-xs">
                      <div className="flex items-center justify-between font-bold">
                        <span className="text-cyan-700 dark:text-cyan-400">
                          Câu {q.stt || (idx + 1)} ({q.score} điểm)
                          {isEssay && <span className="ml-2 text-amber-800 dark:text-amber-300 bg-amber-500/15 px-2 py-0.5 rounded border border-amber-500/30">Tự luận</span>}
                        </span>
                        {!isEssay && (
                          <span className="text-emerald-700 dark:text-emerald-400">
                            Đáp án đúng:{' '}
                            {Array.isArray(q.correctAnswer)
                              ? q.correctAnswer.map((n: number) => String.fromCharCode(65 + Number(n))).join(', ')
                              : String.fromCharCode(65 + Number(q.correctAnswer))}
                          </span>
                        )}
                      </div>

                      <p className="text-[var(--color-ink)] font-medium text-sm leading-relaxed">{q.content}</p>

                      {isEssay ? (
                        <div className="p-3 bg-[var(--color-paper)] rounded-xl border border-[var(--color-rule)] text-[var(--color-ink-2)] text-xs">
                          <p>Thí sinh làm bài tự luận trong hộp bài làm trực tuyến.</p>
                          {q.minWords > 0 && <p className="text-[11px] text-[var(--color-ink-2)] mt-1">Yêu cầu tối thiểu: {q.minWords} từ.</p>}
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                          {q.options && q.options.map((opt: string, optI: number) => {
                            const letter = String.fromCharCode(65 + optI);
                            const isCorrect = Array.isArray(q.correctAnswer)
                              ? q.correctAnswer.map(Number).includes(optI)
                              : Number(q.correctAnswer) === optI;
                            return (
                              <div
                                key={optI}
                                className={`p-2 rounded-lg border flex items-center space-x-2 ${
                                  isCorrect
                                    ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-800 dark:text-emerald-300 font-bold'
                                    : 'bg-[var(--color-paper)] border-[var(--color-rule)] text-[var(--color-ink-2)]'
                                }`}
                              >
                                <span className="w-5 h-5 rounded bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink)] flex items-center justify-center font-bold text-[11px] shrink-0">
                                  {letter}
                                </span>
                                <span className="truncate">{opt}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="pt-3 border-t border-[var(--color-rule)] flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedPaper(null)}
                className="px-5 py-2 bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink)] text-xs font-semibold rounded-xl transition cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* ── MODAL SOẠN ĐỀ THI MỚI (CHUYÊN NGHIỆP: HỖ TRỢ TRẮC NGHIỆM, TỰ LUẬN & ĐA ĐÁP ÁN) ── */}
      {showCreateModal && (
        builderMode === 'EDUTECH' ? (
          <EduTechExamBuilder
            onClose={() => {
              setShowCreateModal(false);
              setIsQuizModeForBuilder(false);
              setEditingEduTechData(null);
            }}
            onSave={handleSaveEduTechPaper}
            courses={courses}
            initialId={editingEduTechData?.id}
            initialTitle={editingEduTechData?.title}
            initialCode={editingEduTechData?.code}
            initialDuration={editingEduTechData?.duration}
            initialCourseId={editingEduTechData?.courseId || selectedCourseId}
            initialQuestions={editingEduTechData?.questions}
            initialIsQuizArena={editingEduTechData ? editingEduTechData.isQuizArena : isQuizModeForBuilder}
            initialContainsEmbeddedAnswers={editingEduTechData?.containsEmbeddedAnswers}
            initialHideOriginalFile={editingEduTechData?.hideOriginalFile}
            autoOpenQuizModal={!editingEduTechData && isQuizModeForBuilder}
            onOpenDualView={() => setBuilderMode('DUAL_VIEW')}
            onTriggerSnippingTool={() => setShowCropModal(true)}
          />
        ) : (
          <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-2 sm:p-4">
            <form
              role="dialog"
              aria-modal="true"
              aria-labelledby="dual-view-builder-title"
              onSubmit={handleCreatePaper}
              className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-2xl w-[98vw] max-w-[1720px] h-[95vh] flex flex-col p-4 sm:p-5 shadow-2xl"
            >
            {/* Header: Title & Studio Badges */}
            <div className="flex items-center justify-between pb-3 border-b border-[var(--color-rule)] shrink-0">
              <div className="flex items-center space-x-3">
                <div className="w-9 h-9 rounded-xl eg-btn-gradient flex items-center justify-center text-white font-bold shadow-md">
                  <Edit3 className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <div className="flex items-center space-x-2">
                    <h3 id="dual-view-builder-title" className="text-base font-bold text-[var(--color-ink)]">Trình soạn đề trực quan</h3>
                    <span className="hidden sm:inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[var(--color-electric)]/10 text-[var(--color-accent)] border border-[var(--color-azure)]/30">
                      <Eye className="w-3 h-3 text-[var(--color-accent)]" aria-hidden="true" />
                      <span>Xem trước trực tiếp</span>
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--color-ink-2)]">Xem trước đề thi bên trái, cấu hình đáp án và điểm số bên phải</p>
                </div>
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => {
                    const mappedBuilderQuestions: BuilderQuestion[] = configuredQuestions.map((q, idx) => ({
                      stt: q.stt || idx + 1,
                      type: (q.type === 'ESSAY' ? 'ESSAY' : 'MULTIPLE_CHOICE') as BuilderQuestion['type'],
                      score: Number(q.score) || 0.25,
                      prompt: q.prompt || q.content || '',
                      options: q.type === 'ESSAY' ? [] : (q.options && q.options.length > 0 ? q.options : ['A', 'B', 'C', 'D']),
                      selectionMode: q.selectionMode || 'SINGLE',
                      correctAnswers: Array.isArray(q.correctAnswers) ? q.correctAnswers : [0],
                      imageUrl: q.image || '',
                      minWords: q.minWords || 0,
                      explanation: q.explanation || '',
                      gradingGuide: q.gradingGuide || '',
                    }));
                    setEditingEduTechData({
                      id: editingPaperId || undefined,
                      title: newTitle || '',
                      code: newCode || `DE-EXAM-${Date.now().toString().slice(-4)}`,
                      duration: Number(newDuration) || 60,
                      courseId: selectedCourseId || (courses[0]?._id || ''),
                      questions: mappedBuilderQuestions,
                      isQuizArena: false,
                      containsEmbeddedAnswers,
                      hideOriginalFile,
                    });
                    setBuilderMode('EDUTECH');
                  }}
                  className="flex items-center space-x-1.5 px-3 py-1.5 eg-glass-pill-subtle rounded-xl text-xs font-bold transition cursor-pointer"
                  title="Chuyển sang trình soạn đề đa khối"
                >
                  <Layers className="w-3.5 h-3.5 text-[var(--color-accent)]" aria-hidden="true" />
                  <span>Trình soạn đề đa khối</span>
                </button>
                <button
                  type="button"
                  aria-label="Đóng trình soạn đề"
                  onClick={() => setShowCreateModal(false)}
                  className="p-2 text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:bg-[var(--color-paper-2)] rounded-xl transition cursor-pointer"
                >
                  <X className="w-5 h-5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* BODY SPLIT-SCREEN (2 CỘT): TRÁI = LIVE PREVIEW ĐỀ THI, PHẢI = CẤU HÌNH & MA TRẬN ĐÁP ÁN */}
            <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 overflow-hidden min-h-0 my-3">
              
              {/* ── CỘT TRÁI (COL 1-7): LIVE PREVIEW ĐỀ THI ── */}
              <div className="lg:col-span-6 xl:col-span-7 flex flex-col bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl overflow-hidden shadow-inner min-h-0">
                {/* Thanh công cụ xem trước (Preview Toolbar) */}
                <div className="p-2.5 bg-[var(--color-paper)] border-b border-[var(--color-rule)] flex flex-wrap items-center justify-between gap-2 shrink-0">
                  {/* Các Tab xem trước */}
                  <div className="flex items-center space-x-1 bg-[var(--color-paper-2)] p-1 rounded-xl border border-[var(--color-rule)] text-xs">
                    <button
                      type="button"
                      aria-pressed={previewTab === 'FORMATTED'}
                      onClick={() => setPreviewTab('FORMATTED')}
                      className={`px-3 py-1.5 rounded-lg font-bold transition flex items-center space-x-1.5 cursor-pointer ${
                        previewTab === 'FORMATTED'
                          ? 'eg-btn-gradient text-white shadow-sm'
                          : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                      }`}
                    >
                      <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Đề Thi Chi Tiết</span>
                    </button>

                    <button
                      type="button"
                      aria-pressed={previewTab === 'FILE'}
                      onClick={() => setPreviewTab('FILE')}
                      className={`px-3 py-1.5 rounded-lg font-bold transition flex items-center space-x-1.5 cursor-pointer ${
                        previewTab === 'FILE'
                          ? 'eg-btn-gradient text-white shadow-sm'
                          : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Tệp Gốc</span>
                      {fileUrl && (
                        <span className="w-2 h-2 rounded-full bg-emerald-500 ml-0.5" aria-hidden="true"></span>
                      )}
                    </button>

                    <button
                      type="button"
                      aria-pressed={previewTab === 'CANDIDATE'}
                      onClick={() => setPreviewTab('CANDIDATE')}
                      className={`px-3 py-1.5 rounded-lg font-bold transition flex items-center space-x-1.5 cursor-pointer ${
                        previewTab === 'CANDIDATE'
                          ? 'eg-btn-gradient text-white shadow-sm'
                          : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                      }`}
                    >
                      <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Thí Sinh Thấy</span>
                    </button>
                  </div>

                  {/* Nhóm điều khiển Zoom & Thao tác */}
                  <div className="flex items-center space-x-1.5 text-xs text-[var(--color-ink-2)]">
                    <button
                      type="button"
                      aria-label="Thu nhỏ bản xem trước"
                      title="Thu nhỏ"
                      onClick={() => setPreviewZoom(z => Math.max(60, z - 10))}
                      className="p-1.5 hover:text-[var(--color-ink)] bg-[var(--color-paper-2)] rounded-lg border border-[var(--color-rule)] transition cursor-pointer"
                    >
                      <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      title="Đặt lại 100%"
                      onClick={() => setPreviewZoom(100)}
                      className="px-2 py-1 font-mono font-bold text-[11px] bg-[var(--color-paper-2)] rounded-lg border border-[var(--color-rule)] text-cyan-700 dark:text-cyan-300 transition cursor-pointer"
                    >
                      {previewZoom}%
                    </button>
                    <button
                      type="button"
                      aria-label="Phóng to bản xem trước"
                      title="Phóng to"
                      onClick={() => setPreviewZoom(z => Math.min(160, z + 10))}
                      className="p-1.5 hover:text-[var(--color-ink)] bg-[var(--color-paper-2)] rounded-lg border border-[var(--color-rule)] transition cursor-pointer"
                    >
                      <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>

                    {fileUrl && (
                      <a
                        href={fileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Mở tệp đề gốc trong tab mới"
                        title="Mở tệp đề gốc trong tab mới"
                        className="p-1.5 text-cyan-700 dark:text-cyan-400 bg-[var(--color-paper-2)] rounded-lg border border-[var(--color-rule)] transition"
                      >
                        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>

                {/* Vùng nội dung xem trước cuộn độc lập */}
                <div className="flex-1 overflow-y-auto custom-scrollbar p-3 sm:p-5 min-h-0">
                  <div style={{ zoom: `${previewZoom}%` }} className="transition-all duration-200">
                    {/* TAB 1: ĐỀ THI CHI TIẾT (CHUẨN HỌC THUẬT) */}
                    {previewTab === 'FORMATTED' && (
                      <div className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-2xl p-5 sm:p-7 text-[var(--color-ink)] shadow-sm space-y-6 max-w-4xl mx-auto">
                        {/* Header đề thi học thuật */}
                        <div className="grid grid-cols-2 gap-4 pb-4 border-b-2 border-[var(--color-rule)]">
                          <div className="text-center font-sans space-y-0.5">
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--color-ink-2)]">
                              {(() => {
                                try {
                                  const raw = window.localStorage.getItem('examguard_system_settings');
                                  const parsed = raw ? JSON.parse(raw) : null;
                                  return parsed?.orgName || 'TRƯỜNG ĐẠI HỌC NGUYỄN TRÃI';
                                } catch {
                                  return 'TRƯỜNG ĐẠI HỌC NGUYỄN TRÃI';
                                }
                              })()}
                            </p>
                            <p className="text-xs font-bold uppercase text-[var(--color-ink)]">
                              TRUNG TÂM KHẢO THÍ &amp; ĐẢM BẢO CHẤT LƯỢNG
                            </p>
                            <div className="w-16 h-0.5 bg-[var(--color-rule)] mx-auto mt-1"></div>
                          </div>
                          <div className="text-center font-sans space-y-0.5">
                            <p className="text-xs font-bold uppercase text-cyan-700 dark:text-cyan-400">
                              {newTitle?.trim() || 'ĐỀ THI KẾT THÚC HỌC PHẦN'}
                            </p>
                            <p className="text-[11px] text-[var(--color-ink)]">
                              Năm học {new Date().getMonth() >= 7 ? `${new Date().getFullYear()} - ${new Date().getFullYear() + 1}` : `${new Date().getFullYear() - 1} - ${new Date().getFullYear()}`}
                            </p>
                            <p className="text-[11px] text-[var(--color-ink-2)] italic">
                              (Đề thi gồm {configuredQuestions.length} câu • {newTotalScore} điểm)
                            </p>
                          </div>
                        </div>

                        {/* Metadata Box */}
                        <div className="bg-[var(--color-paper-2)] p-3.5 rounded-xl border border-[var(--color-rule)] text-xs grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <span className="text-[var(--color-ink-2)]">Học phần: </span>
                            <span className="font-bold text-[var(--color-ink)]">
                              {courses.find(c => c._id === selectedCourseId)?.name || 'Chưa chọn học phần'}
                            </span>
                          </div>
                          <div>
                            <span className="text-[var(--color-ink-2)]">Mã đề thi: </span>
                            <span className="font-mono font-bold text-cyan-800 dark:text-cyan-300 bg-cyan-500/15 px-2 py-0.5 rounded border border-cyan-500/30">
                              {newCode || 'CHƯA ĐẶT'}
                            </span>
                          </div>
                          <div>
                            <span className="text-[var(--color-ink-2)]">Thời gian làm bài: </span>
                            <span className="font-bold text-[var(--color-ink)]">{newDuration} phút</span>
                            <span className="text-[11px] text-[var(--color-ink-2)] ml-1">(Không kể phát đề)</span>
                          </div>
                          <div>
                            <span className="text-[var(--color-ink-2)]">Hình thức: </span>
                            <span className="font-bold text-indigo-700 dark:text-indigo-300">
                              {configuredQuestions.some(q => q.type === 'ESSAY')
                                ? configuredQuestions.some(q => q.type === 'MULTIPLE_CHOICE')
                                  ? 'Hỗn hợp (Trắc nghiệm + Tự luận)'
                                  : '100% Tự luận'
                                : '100% Trắc nghiệm'}
                            </span>
                          </div>
                          <div className="sm:col-span-2 text-[11px] text-[var(--color-ink-2)] italic pt-1 border-t border-[var(--color-rule)] flex items-center space-x-1.5">
                            <Info className="w-3.5 h-3.5 text-cyan-700 dark:text-cyan-400 shrink-0" aria-hidden="true" />
                            <span>Thí sinh KHÔNG được sử dụng tài liệu. Cán bộ coi thi không giải thích gì thêm.</span>
                          </div>
                        </div>

                        {/* Danh sách câu hỏi */}
                        {configuredQuestions.length === 0 ? (
                          <div className="text-center py-12 space-y-3">
                            <BookOpen className="w-12 h-12 text-[var(--color-ink-2)] mx-auto" aria-hidden="true" />
                            <p className="text-sm font-semibold text-[var(--color-ink)]">Chưa có câu hỏi nào trong đề thi</p>
                            <p className="text-xs text-[var(--color-ink-2)] max-w-md mx-auto">
                              Hãy tải tệp đề thi (Word / PDF) hoặc cấu hình số lượng câu hỏi trắc nghiệm & tự luận ở cột bên phải.
                            </p>
                          </div>
                        ) : (
                          <div className="space-y-6">
                            {/* PHẦN I: TRẮC NGHIỆM */}
                            {configuredQuestions.some(q => q.type === 'MULTIPLE_CHOICE') && (
                              <div className="space-y-3">
                                <div className="flex items-center justify-between pb-2 border-b border-[var(--color-rule)]">
                                  <h4 className="text-xs font-bold text-cyan-700 dark:text-cyan-400 uppercase tracking-wider flex items-center space-x-2">
                                    <CheckSquare className="w-4 h-4" aria-hidden="true" />
                                    <span>
                                      Phần I. Trắc Nghiệm (
                                      {configuredQuestions.filter(q => q.type === 'MULTIPLE_CHOICE').length} câu -{' '}
                                      {Math.round(
                                        configuredQuestions
                                          .filter(q => q.type === 'MULTIPLE_CHOICE')
                                          .reduce((sum, q) => sum + (Number(q.score) || 0), 0) * 100
                                      ) / 100}đ
                                      )
                                    </span>
                                  </h4>
                                  <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                                    Màu xanh: Đáp án đúng chuẩn
                                  </span>
                                </div>

                                <div className="space-y-3">
                                  {configuredQuestions
                                    .filter(q => q.type === 'MULTIPLE_CHOICE')
                                    .map(q => {
                                      return (
                                        <div
                                          key={q.stt}
                                          className="p-3.5 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] transition space-y-2.5"
                                        >
                                          <div className="flex items-start justify-between gap-2">
                                            <div className="text-xs font-medium text-[var(--color-ink)] leading-relaxed">
                                              <span className="font-bold text-cyan-700 dark:text-cyan-400 mr-1.5 font-mono">
                                                Câu {q.stt}:
                                              </span>
                                              <span>
                                                {q.prompt || q.content || `Chọn phương án đúng cho câu hỏi số ${q.stt}:`}
                                              </span>
                                            </div>
                                            <div className="flex items-center space-x-1.5 shrink-0">
                                              {q.selectionMode === 'MULTIPLE' && (
                                                <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 border border-indigo-500/30">
                                                  Nhiều đáp án đúng
                                                </span>
                                              )}
                                              <span className="text-[11px] font-mono text-cyan-800 dark:text-cyan-300 font-bold bg-cyan-500/15 px-2 py-0.5 rounded border border-cyan-500/30">
                                                {q.score}đ
                                              </span>
                                            </div>
                                          </div>

                                          {/* Ảnh / Sơ đồ đính kèm câu trắc nghiệm nếu có */}
                                          {q.image && (
                                            <div className="p-2 bg-[var(--color-paper)] rounded-lg border border-[var(--color-rule)] max-w-md mx-auto">
                                              <img
                                                src={q.image}
                                                alt={`Sơ đồ câu ${q.stt}`}
                                                className="max-h-48 w-full object-contain rounded"
                                              />
                                            </div>
                                          )}

                                          {/* Options Grid */}
                                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                                            {['A', 'B', 'C', 'D'].map((letter, optIdx) => {
                                              const isCorrect = q.correctAnswers?.includes(optIdx);
                                              const rawOpt = q.options && q.options[optIdx] ? q.options[optIdx] : '';
                                              const cleanText = rawOpt.replace(/^[A-E][.:)]\s*/i, '').trim() || `Phương án ${letter}`;
                                              return (
                                                <div
                                                  key={letter}
                                                  className={`flex items-start space-x-2 p-2 rounded-lg text-xs transition ${
                                                    isCorrect
                                                      ? 'bg-emerald-500/15 border border-emerald-500/50 text-emerald-800 dark:text-emerald-200 shadow-xs'
                                                      : 'bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink-2)]'
                                                  }`}
                                                >
                                                  <span
                                                    className={`w-5 h-5 rounded-md flex items-center justify-center font-bold text-[11px] shrink-0 ${
                                                      isCorrect
                                                        ? 'bg-emerald-500 text-slate-950 shadow-xs'
                                                        : 'bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink)]'
                                                    }`}
                                                  >
                                                    {letter}
                                                  </span>
                                                  <div className="flex-1 min-w-0">
                                                    <span className="break-words">
                                                      {cleanText}
                                                    </span>
                                                    {isCorrect && (
                                                      <span className="ml-2 text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold inline-flex items-center space-x-0.5">
                                                        <Check className="w-3 h-3" aria-hidden="true" />
                                                        <span>(Đáp án đúng)</span>
                                                      </span>
                                                    )}
                                                  </div>
                                                </div>
                                              );
                                            })}
                                          </div>
                                        </div>
                                      );
                                    })}
                                </div>
                              </div>
                            )}

                            {/* PHẦN II: TỰ LUẬN */}
                            {configuredQuestions.some(q => q.type === 'ESSAY') && (
                              <div className="space-y-3 pt-2">
                                <div className="flex items-center justify-between pb-2 border-b border-[var(--color-rule)]">
                                  <h4 className="text-xs font-bold text-amber-800 dark:text-amber-400 uppercase tracking-wider flex items-center space-x-2">
                                    <AlignLeft className="w-4 h-4" aria-hidden="true" />
                                    <span>
                                      Phần II. Tự Luận (
                                      {configuredQuestions.filter(q => q.type === 'ESSAY').length} câu -{' '}
                                      {Math.round(
                                        configuredQuestions
                                          .filter(q => q.type === 'ESSAY')
                                          .reduce((sum, q) => sum + (Number(q.score) || 0), 0) * 100
                                      ) / 100}đ
                                      )
                                    </span>
                                  </h4>
                                </div>

                                <div className="space-y-3">
                                  {configuredQuestions
                                    .filter(q => q.type === 'ESSAY')
                                    .map(q => {
                                      return (
                                        <div
                                          key={q.stt}
                                          className="p-3.5 rounded-xl bg-[var(--color-paper-2)] border border-amber-500/30 transition space-y-2.5"
                                        >
                                          <div className="flex items-start justify-between gap-2">
                                            <div className="text-xs font-medium text-[var(--color-ink)] leading-relaxed">
                                              <span className="font-bold text-amber-800 dark:text-amber-400 mr-1.5 font-mono">
                                                Câu {q.stt} (Tự luận):
                                              </span>
                                              <span>
                                                {q.prompt || q.content || `Yêu cầu tự luận cho câu số ${q.stt}: Trình bày chi tiết lý thuyết hoặc thuật toán theo yêu cầu đề bài.`}
                                              </span>
                                            </div>
                                            <span className="text-[11px] font-mono text-amber-900 dark:text-amber-300 font-bold bg-amber-500/15 px-2 py-0.5 rounded border border-amber-500/30 shrink-0">
                                              {q.score}đ
                                            </span>
                                          </div>

                                          {/* Ảnh / Sơ đồ đính kèm câu tự luận nếu có */}
                                          {q.image && (
                                            <div className="p-2 bg-[var(--color-paper)] rounded-lg border border-amber-500/30 max-w-md mx-auto">
                                              <img
                                                src={q.image}
                                                alt={`Sơ đồ câu ${q.stt}`}
                                                className="max-h-52 w-full object-contain rounded"
                                              />
                                            </div>
                                          )}

                                          {q.submissionMethod === 'TEXT_EDITOR' ? (
                                            <div className="p-3 bg-[var(--color-paper)] rounded-xl border border-[var(--color-rule)] text-[11px] text-[var(--color-ink-2)] italic">
                                              <span>Thí sinh gõ trực tiếp lời giải / công thức vào khung soạn thảo. Tiêu chuẩn: tối thiểu {q.minWords || 50} từ.</span>
                                            </div>
                                          ) : q.submissionMethod === 'HYBRID_TEXT_FILE' ? (
                                            <div className="p-3 bg-[var(--color-paper)] rounded-xl border border-[var(--color-rule)] text-[11px] text-[var(--color-ink-2)] space-y-1">
                                              <div className="flex items-center space-x-2 font-bold text-indigo-700 dark:text-indigo-300">
                                                <Sliders className="w-4 h-4" aria-hidden="true" />
                                                <span>Phương thức Kết hợp: Vừa gõ tóm tắt kết quả vừa đính kèm ảnh bài giải chi tiết</span>
                                              </div>
                                              <p className="text-[11px] text-[var(--color-ink-2)]">Thí sinh nhập đáp án số/công thức vào khung soạn thảo và đính kèm ảnh vẽ đồ thị/mạch logic.</p>
                                            </div>
                                          ) : (
                                            <div className="p-3 bg-[var(--color-paper)] rounded-xl border border-dashed border-amber-500/40 text-[11px] text-amber-900 dark:text-amber-200 space-y-1">
                                              <div className="flex items-center space-x-2 font-bold text-amber-800 dark:text-amber-300">
                                                <Upload className="w-4 h-4" aria-hidden="true" />
                                                <span>Phương thức: Chụp ảnh bài làm giấy / Tải tệp vẽ sơ đồ, mạch logic</span>
                                              </div>
                                              <p className="text-[11px] text-[var(--color-ink-2)]">
                                                Thí sinh quét mã QR bằng điện thoại để kích hoạt <b>Camera trực tiếp</b> (khóa thư viện ảnh). Webcam AI trên máy tính liên tục giám sát ánh mắt và bàn thi trong suốt quá trình chụp.
                                              </p>
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                </div>
                              </div>
                            )}

                            {/* Chân đề thi học thuật */}
                            <div className="text-center pt-6 pb-2 border-t border-[var(--color-rule)] space-y-1">
                              <p className="font-bold tracking-widest text-[var(--color-ink-2)] text-xs">HẾT</p>
                              <p className="text-[11px] text-[var(--color-ink-2)] italic">Cán bộ coi thi không giải thích gì thêm.</p>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* TAB 2: TỆP GỐC ĐÃ TẢI LÊN */}
                    {previewTab === 'FILE' && (
                      <div className="h-full flex flex-col justify-center">
                        {fileUrl ? (
                          fileName.toLowerCase().endsWith('.pdf') ? (
                            <iframe
                              src={`${fileUrl}#toolbar=0`}
                              title="Xem trước tệp PDF"
                              className="w-full h-[72vh] rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper)]"
                            />
                          ) : fileName.toLowerCase().match(/\.(png|jpe?g|webp)$/) ? (
                            <div className="flex items-center justify-center p-4 bg-[var(--color-paper)] rounded-xl border border-[var(--color-rule)]">
                              <img
                                src={fileUrl}
                                alt="Exam Document Preview"
                                className="max-w-full max-h-[72vh] object-contain rounded-lg shadow-md"
                              />
                            </div>
                          ) : (
                            <div className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-2xl p-8 text-center space-y-4 max-w-lg mx-auto">
                              <FileText className="w-16 h-16 text-cyan-700 dark:text-cyan-400 mx-auto" aria-hidden="true" />
                              <div>
                                <h4 className="font-bold text-[var(--color-ink)] text-base">{fileName}</h4>
                                <p className="text-xs text-[var(--color-ink-2)] mt-1">
                                  Tệp Word (.docx) hoặc tài liệu văn bản • Dung lượng:{' '}
                                  {fileSize < 1024 * 1024
                                    ? `${Math.max(1, Math.round(fileSize / 1024))} KB`
                                    : `${(fileSize / 1024 / 1024).toFixed(2)} MB`}
                                </p>
                              </div>
                              <p className="text-xs text-[var(--color-ink-2)] bg-[var(--color-paper-2)] p-3 rounded-xl border border-[var(--color-rule)]">
                                ExamGuard AI đã trích xuất toàn bộ câu hỏi và đáp án từ tệp này. Bạn có thể xem đề định dạng ở tab <b>"Đề Thi Chi Tiết"</b> hoặc tải tệp gốc về máy.
                              </p>
                              <div className="flex items-center justify-center space-x-3 pt-2">
                                <a
                                  href={fileUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-4 py-2 eg-btn-gradient text-white font-bold rounded-xl text-xs flex items-center space-x-2 transition"
                                >
                                  <ExternalLink className="w-4 h-4" aria-hidden="true" />
                                  <span>Mở tệp gốc</span>
                                </a>
                                <a
                                  href={fileUrl}
                                  download={fileName}
                                  className="px-4 py-2 bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink)] font-semibold rounded-xl text-xs flex items-center space-x-2 transition"
                                >
                                  <Download className="w-4 h-4" aria-hidden="true" />
                                  <span>Tải về</span>
                                </a>
                              </div>
                            </div>
                          )
                        ) : (
                          <div className="text-center py-16 space-y-3 bg-[var(--color-paper)] rounded-2xl border border-dashed border-[var(--color-rule)] p-8">
                            <Upload className="w-12 h-12 text-[var(--color-ink-2)] mx-auto" aria-hidden="true" />
                            <h4 className="text-sm font-bold text-[var(--color-ink)]">Chưa có tệp đề thi nào được tải lên</h4>
                            <p className="text-xs text-[var(--color-ink-2)] max-w-md mx-auto">
                              Kéo thả hoặc tải lên tệp PDF, Word (.docx) ở khu vực cấu hình bên phải để xem trực tiếp tại đây.
                            </p>
                          </div>
                        )}
                      </div>
                    )}

                    {/* TAB 3: THÍ SINH NHÌN THẤY (CANDIDATE SIMULATOR) */}
                    {previewTab === 'CANDIDATE' && (
                      <div className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-2xl p-5 sm:p-7 text-[var(--color-ink)] shadow-sm space-y-5 max-w-3xl mx-auto">
                        <div className="p-3 bg-indigo-500/10 border border-indigo-500/30 rounded-xl flex items-center space-x-3 text-xs text-indigo-900 dark:text-indigo-200">
                          <Monitor className="w-5 h-5 text-indigo-700 dark:text-indigo-400 shrink-0" aria-hidden="true" />
                          <div>
                            <span className="font-bold">Mô phỏng góc nhìn của Thí sinh: </span>
                            <span>Các đáp án đúng được bảo mật tuyệt đối, thí sinh sẽ tương tác chọn phương án hoặc viết bài tự luận như giao diện dưới đây.</span>
                          </div>
                        </div>

                        <div className="space-y-4">
                          {configuredQuestions.slice(0, 10).map(q => (
                            <div key={q.stt} className="p-4 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] space-y-3">
                              <div className="flex items-center justify-between text-xs font-bold text-[var(--color-ink)]">
                                <span>
                                  <span className="text-cyan-700 dark:text-cyan-400 font-mono">Câu {q.stt}:</span> {q.prompt || q.content || (q.type === 'ESSAY' ? 'Câu hỏi tự luận' : 'Chọn đáp án đúng')}
                                </span>
                                <span className="text-[var(--color-ink-2)] font-mono text-[11px]">{q.score} điểm</span>
                              </div>

                              {/* Hình ảnh sơ đồ đính kèm câu hỏi */}
                              {q.image && (
                                <div className="p-2.5 bg-[var(--color-paper)] rounded-xl border border-[var(--color-rule)] max-w-md mx-auto">
                                  <img
                                    src={q.image}
                                    alt={`Hình minh họa câu ${q.stt}`}
                                    className="max-h-56 w-full object-contain rounded"
                                  />
                                </div>
                              )}

                              {q.type === 'MULTIPLE_CHOICE' ? (
                                <div className="space-y-2 pt-1">
                                  {['A', 'B', 'C', 'D'].map((letter, optIdx) => {
                                    const rawOpt = q.options && q.options[optIdx] ? q.options[optIdx] : '';
                                    const cleanText = rawOpt.replace(/^[A-E][.:)]\s*/i, '').trim() || `Phương án ${letter}`;
                                    return (
                                      <label
                                        key={letter}
                                        className="flex items-center space-x-3 p-2.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] cursor-pointer text-xs text-[var(--color-ink)] transition"
                                      >
                                        <input
                                          type={q.selectionMode === 'MULTIPLE' ? 'checkbox' : 'radio'}
                                          name={`mock_q_${q.stt}`}
                                          disabled
                                          className="rounded border-[var(--color-rule)] text-cyan-600 focus:ring-0"
                                        />
                                        <span className="font-bold text-cyan-700 dark:text-cyan-400">{letter}.</span>
                                        <span>{cleanText}</span>
                                      </label>
                                    );
                                  })}
                                </div>
                              ) : (
                                <textarea
                                  disabled
                                  rows={3}
                                  placeholder="Thí sinh sẽ nhập nội dung bài làm tự luận vào đây..."
                                  className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl p-3 text-base sm:text-xs text-[var(--color-ink-2)] italic resize-none"
                                />
                              )}
                            </div>
                          ))}

                          {configuredQuestions.length > 10 && (
                            <p className="text-center text-xs text-[var(--color-ink-2)] italic py-2">
                              ... và còn {configuredQuestions.length - 10} câu hỏi khác tiếp theo trong đề thi.
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* ── CỘT PHẢI (COL 8-12): CẤU HÌNH & MA TRẬN ĐÁP ÁN ── */}
              <div className="lg:col-span-6 xl:col-span-5 flex flex-col overflow-y-auto custom-scrollbar pr-1.5 space-y-4 text-xs">
                
                {/* TAB SELECTOR: Phương Thức Soạn Đề */}
                <div className="flex items-center space-x-2 p-1 bg-[var(--color-paper-2)] rounded-2xl border border-[var(--color-rule)] shrink-0">
                  <button
                    type="button"
                    aria-pressed={createMode === 'FILE_ATTACHED'}
                    onClick={() => setCreateMode('FILE_ATTACHED')}
                    className={`flex-1 py-2 rounded-xl font-bold transition flex items-center justify-center space-x-2 cursor-pointer ${
                      createMode === 'FILE_ATTACHED'
                        ? 'eg-btn-gradient text-white shadow-md'
                        : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                    }`}
                  >
                    <FileText className="w-4 h-4" aria-hidden="true" />
                    <span>1. Đính Kèm File Đề & Tạo Phiếu</span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={createMode === 'STRUCTURED'}
                    onClick={() => setCreateMode('STRUCTURED')}
                    className={`flex-1 py-2 rounded-xl font-bold transition flex items-center justify-center space-x-2 cursor-pointer ${
                      createMode === 'STRUCTURED'
                        ? 'eg-btn-gradient text-white shadow-md'
                        : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                    }`}
                  >
                    <Edit3 className="w-4 h-4" aria-hidden="true" />
                    <span>2. Soạn Từng Câu Trực Tiếp</span>
                  </button>
                </div>

                {/* KHỐI 1: THÔNG TIN CƠ BẢN CỦA ĐỀ THI */}
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-[var(--color-paper-2)] p-4 rounded-2xl border border-[var(--color-rule)]">
                  <div className="sm:col-span-2">
                    <label htmlFor="paper-title-input" className="text-[var(--color-ink-2)] block mb-1 font-medium">Tiêu đề đề thi:</label>
                    <input
                      id="paper-title-input"
                      type="text"
                      placeholder="VD: Kiểm tra Kết thúc Học phần Kỹ thuật Lập trình C..."
                      value={newTitle}
                      onChange={e => setNewTitle(e.target.value)}
                      required
                      className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl p-2.5 text-base sm:text-xs text-[var(--color-ink)] font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                    />
                  </div>
                  <div>
                    <label htmlFor="paper-code-input" className="text-[var(--color-ink-2)] block mb-1 font-medium">Mã đề thi:</label>
                    <input
                      id="paper-code-input"
                      type="text"
                      value={newCode}
                      onChange={e => setNewCode(e.target.value)}
                      required
                      className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl p-2.5 text-base sm:text-xs text-cyan-800 dark:text-cyan-300 uppercase font-mono font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                    />
                  </div>
                  <div>
                    <label htmlFor="paper-duration-input" className="text-[var(--color-ink-2)] block mb-1 font-medium">Thời gian thi (phút):</label>
                    <input
                      id="paper-duration-input"
                      type="number"
                      min="5"
                      max="300"
                      value={newDuration}
                      onChange={e => setNewDuration(Number(e.target.value))}
                      className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl p-2.5 text-base sm:text-xs text-[var(--color-ink)] font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label htmlFor="paper-course-select" className="text-[var(--color-ink-2)] block mb-1 font-medium">Học phần / Môn học:</label>
                    <select
                      id="paper-course-select"
                      value={selectedCourseId}
                      onChange={e => {
                        const nextId = e.target.value;
                        setSelectedCourseId(nextId);
                        if (topicWarning?.suggestedCourse?._id && String(topicWarning.suggestedCourse._id) === String(nextId)) {
                          setTopicWarning(null);
                          setTopicWarningConfirmed(false);
                        }
                      }}
                      className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl p-2.5 text-base sm:text-xs text-[var(--color-ink)] font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                    >
                      {courses.map(c => (
                        <option key={c._id} value={c._id}>
                          {c.courseCode ? `[${c.courseCode}] ` : ''}{c.name}
                        </option>
                      ))}
                      {courses.length === 0 && (
                        <option value="">-- Chưa có học phần nào --</option>
                      )}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="paper-total-score-input" className="text-[var(--color-ink-2)] block mb-1 font-medium">Thang điểm tổng:</label>
                    <input
                      id="paper-total-score-input"
                      type="number"
                      step="0.5"
                      value={newTotalScore}
                      onChange={e => setNewTotalScore(Number(e.target.value))}
                      className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl p-2.5 text-base sm:text-xs text-emerald-700 dark:text-emerald-400 font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                    />
                  </div>
                </div>

              {/* KHỐI 2: KHU VỰC TẢI LÊN FILE ĐỀ THI (KHI CHỌN MODE FILE_ATTACHED) */}
              {createMode === 'FILE_ATTACHED' && (
                <div className="p-4 bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[var(--color-ink)] flex items-center space-x-2">
                      <Upload className="w-4 h-4 text-cyan-700 dark:text-cyan-400" aria-hidden="true" />
                      <span>Tệp đề thi gốc (PDF / Word .docx / Ảnh scan)</span>
                    </span>
                    {fileUrl ? (
                      <span className="text-[11px] text-emerald-800 dark:text-emerald-300 bg-emerald-500/15 px-2 py-0.5 rounded border border-emerald-500/30 font-bold">
                        Đã tải lên thành công
                      </span>
                    ) : (
                      <span className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-500/15 px-2 py-0.5 rounded border border-amber-500/30 font-semibold">
                        Bắt buộc tải file đề thi
                      </span>
                    )}
                  </div>

                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleFileUpload}
                    accept=".pdf,.doc,.docx,.txt,.png,.jpg,.jpeg,.webp"
                    className="hidden"
                  />

                  <div
                    className={`border-2 border-dashed rounded-2xl p-4 transition ${
                      uploadErrorMsg
                        ? 'border-rose-500/60 bg-rose-500/10'
                        : fileUrl
                        ? 'border-emerald-500/50 bg-emerald-500/10'
                        : 'border-[var(--color-rule)] hover:border-cyan-500 bg-[var(--color-paper)]'
                    }`}
                  >
                    {isUploading ? (
                      <div className="space-y-2 py-3 text-center">
                        <Loader2 className="w-8 h-8 text-cyan-600 dark:text-cyan-400 animate-spin mx-auto" aria-hidden="true" />
                        <p className="text-[var(--color-ink)] font-medium">Đang tải và kiểm tra cấu trúc, chủ đề & đáp án từ tệp...</p>
                      </div>
                    ) : fileUrl ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                        <div className="flex items-center space-x-3 text-left min-w-0">
                          <FileCheck className="w-8 h-8 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                          <div className="min-w-0">
                            <p className="font-bold text-[var(--color-ink)] text-sm truncate">{fileName}</p>
                            <p className="text-[11px] text-[var(--color-ink-2)]">
                              Dung lượng: {fileSize < 1024 * 1024
                                ? `${Math.max(1, Math.round(fileSize / 1024))} KB`
                                : `${(fileSize / 1024 / 1024).toFixed(2)} MB`}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center space-x-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="px-3 py-1.5 bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink)] rounded-xl text-xs font-semibold cursor-pointer"
                          >
                            Chọn tệp khác
                          </button>
                          <a
                            href={fileUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-3 py-1.5 bg-[var(--color-paper)] border border-[var(--color-rule)] text-cyan-700 dark:text-cyan-400 rounded-xl text-xs font-semibold flex items-center space-x-1"
                          >
                            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Xem thử</span>
                          </a>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="w-full space-y-1.5 py-3 text-center cursor-pointer"
                      >
                        <Upload className="w-8 h-8 text-cyan-700 dark:text-cyan-400 mx-auto" aria-hidden="true" />
                        <p className="font-bold text-[var(--color-ink)] text-sm">Nhấp để chọn tệp đề thi (Word / PDF / TXT / Ảnh)</p>
                        <p className="text-[11px] text-[var(--color-ink-2)]">
                          Hệ thống tự động kiểm tra định dạng, bóc tách đa form câu hỏi, tách lời giải và cảnh báo lạc chủ đề
                        </p>
                      </button>
                    )}
                  </div>

                  {/* HỘP BÁO LỖI TỆP SAI ĐỊNH DẠNG / KHÔNG PHẢI ĐỀ THI */}
                  {uploadErrorMsg && (
                    <div className="p-3 bg-rose-500/15 border border-rose-500/40 rounded-xl flex items-start justify-between gap-2 text-rose-800 dark:text-rose-200">
                      <div className="flex items-start space-x-2">
                        <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                        <div className="text-xs space-y-0.5">
                          <p className="font-bold">Từ chối tệp tải lên:</p>
                          <p className="text-[11px]">{uploadErrorMsg}</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setUploadErrorMsg(null)}
                        className="p-1 rounded hover:bg-rose-500/20 cursor-pointer shrink-0"
                        aria-label="Đóng thông báo lỗi"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* BANNER CẢNH BÁO LẠC CHỦ ĐỀ / SAI MÔN HỌC */}
                  {topicWarning?.isMismatch && (
                    <div className="p-3 bg-amber-500/15 border border-amber-500/40 rounded-xl space-y-2 text-amber-900 dark:text-amber-200">
                      <div className="flex items-start space-x-2">
                        <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        <div className="flex-1 text-xs space-y-1">
                          <p className="font-bold">Cảnh báo Lạc chủ đề / Sai môn học!</p>
                          <p className="text-[11px]">{topicWarning.reason}</p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pl-6">
                        <label className="inline-flex items-center space-x-2 text-[11px] font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={topicWarningConfirmed}
                            onChange={(e) => setTopicWarningConfirmed(e.target.checked)}
                            className="rounded accent-amber-600"
                          />
                          <span>Tôi xác nhận vẫn lưu đề này vào học phần đang chọn</span>
                        </label>
                        {topicWarning.suggestedCourse && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedCourseId(topicWarning.suggestedCourse!._id);
                              setTopicWarning(null);
                              setTopicWarningConfirmed(false);
                              toast.success(`Đã chuyển học phần sang "${topicWarning.suggestedCourse!.name}"`);
                            }}
                            className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold text-[11px] cursor-pointer"
                          >
                            Đổi sang môn "{topicWarning.suggestedCourse.name}"
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* BANNER BẢO MẬT KHI FILE GỐC CHỨA ĐÁP ÁN / LỜI GIẢI */}
                  {containsEmbeddedAnswers && (
                    <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl space-y-1.5 text-emerald-900 dark:text-emerald-200">
                      <div className="flex items-center space-x-2 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                        <ShieldCheck className="w-4 h-4 shrink-0" />
                        <span>Đã tách đáp án/lời giải &amp; kích hoạt khóa file gốc chống lộ đề</span>
                      </div>
                      <p className="text-[11px]">
                        Hệ thống đã loại bỏ lời giải khỏi nội dung đề bài để thí sinh không nhìn thấy. Khóa xem tệp gốc khi thi đang được <b>BẬT</b>.
                      </p>
                      <label className="inline-flex items-center space-x-2 text-[11px] font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={hideOriginalFile}
                          onChange={(e) => setHideOriginalFile(e.target.checked)}
                          className="rounded accent-emerald-600"
                        />
                        <span>Khóa xem/tải file đề gốc trong phòng thi của thí sinh (khuyến nghị)</span>
                      </label>
                    </div>
                  )}

                  {/* AI PARSER SMART BADGE */}
                  {parsedExamInfo && (
                    <div className="p-3 bg-cyan-500/10 border border-cyan-500/30 rounded-xl flex items-center justify-between gap-2 shadow-sm">
                      <div className="flex items-center space-x-2.5">
                        <div className="w-8 h-8 rounded-lg bg-cyan-500/20 text-cyan-700 dark:text-cyan-400 flex items-center justify-center shrink-0">
                          <FileCheck className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <div>
                          <p className="font-bold text-[var(--color-ink)] text-xs flex items-center space-x-1.5">
                            <span>Đã đọc &amp; bóc tách tệp đề thi thành công!</span>
                          </p>
                          <p className="text-[11px] text-cyan-800 dark:text-cyan-300">
                            Phát hiện: <b className="text-[var(--color-ink)]">{parsedExamInfo.detectedQuestionsCount} câu</b> ({parsedExamInfo.mcqCount} Trắc nghiệm, {parsedExamInfo.essayCount} Tự luận) • Đã tự động cấu hình Ma trận đáp án &amp; Hộp kiểm đa lựa chọn bên dưới.
                          </p>
                        </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-cyan-700 text-white shrink-0">
                        Tự động điền
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* KHỐI 3: CẤU TRÚC ĐỀ THI (TRẮC NGHIỆM & TỰ LUẬN) */}
              <div className="p-4 bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-[var(--color-ink)] flex items-center space-x-2">
                      <Layers className="w-4 h-4 text-cyan-700 dark:text-cyan-400" aria-hidden="true" />
                      <span>Cấu Trúc Đề Thi & Phân Loại Câu Hỏi</span>
                    </h4>
                    <p className="text-[11px] text-[var(--color-ink-2)]">
                      Chọn cấu trúc đề thi thuần trắc nghiệm, hỗn hợp hoặc thuần tự luận
                    </p>
                  </div>

                  {/* Nút Preset Cấu trúc */}
                  <div className="flex flex-wrap items-center gap-1 bg-[var(--color-paper)] p-1 rounded-xl border border-[var(--color-rule)] text-[11px]">
                    <button
                      type="button"
                      aria-pressed={structureType === 'PURE_MCQ'}
                      onClick={() => handleApplyStructurePreset('PURE_MCQ')}
                      className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                        structureType === 'PURE_MCQ' ? 'eg-btn-gradient text-white' : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                      }`}
                    >
                      100% Trắc nghiệm (40 câu)
                    </button>
                    <button
                      type="button"
                      aria-pressed={structureType === 'HYBRID'}
                      onClick={() => handleApplyStructurePreset('HYBRID')}
                      className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                        structureType === 'HYBRID' ? 'eg-btn-gradient text-white shadow-xs' : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                      }`}
                    >
                      Hỗn hợp (30 MCQ + 2 TL)
                    </button>
                    <button
                      type="button"
                      aria-pressed={structureType === 'PURE_ESSAY'}
                      onClick={() => handleApplyStructurePreset('PURE_ESSAY')}
                      className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                        structureType === 'PURE_ESSAY' ? 'eg-btn-gradient text-white shadow-xs' : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                      }`}
                    >
                      100% Tự luận (4 câu)
                    </button>
                  </div>
                </div>

                {/* Hàng tinh chỉnh số câu và điểm số */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                  <div className="bg-[var(--color-paper)] p-3 rounded-xl border border-[var(--color-rule)]">
                    <label htmlFor="mcq-count-input" className="text-[var(--color-ink-2)] block text-[11px] mb-1">Số câu Trắc nghiệm:</label>
                    <input
                      id="mcq-count-input"
                      type="number"
                      min="0"
                      max="200"
                      value={mcqCountInput}
                      onChange={e => {
                        const val = Math.max(0, parseInt(e.target.value) || 0);
                        setMcqCountInput(val);
                        generateQuestionsList(val, essayCountInput, newTotalScore);
                      }}
                      className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-lg p-1.5 text-center text-base sm:text-xs text-cyan-800 dark:text-cyan-300 font-mono font-bold"
                    />
                  </div>

                  <div className="bg-[var(--color-paper)] p-3 rounded-xl border border-[var(--color-rule)]">
                    <label htmlFor="essay-count-input" className="text-[var(--color-ink-2)] block text-[11px] mb-1">Số câu Tự luận:</label>
                    <input
                      id="essay-count-input"
                      type="number"
                      min="0"
                      max="50"
                      value={essayCountInput}
                      onChange={e => {
                        const val = Math.max(0, parseInt(e.target.value) || 0);
                        setEssayCountInput(val);
                        generateQuestionsList(mcqCountInput, val, newTotalScore);
                      }}
                      className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-lg p-1.5 text-center text-base sm:text-xs text-amber-800 dark:text-amber-300 font-mono font-bold"
                    />
                  </div>

                  <div className="bg-[var(--color-paper)] p-3 rounded-xl border border-[var(--color-rule)]">
                    <span className="text-[var(--color-ink-2)] block text-[11px] mb-1">Tổng số câu hỏi:</span>
                    <div className="p-1.5 text-center font-bold font-mono text-[var(--color-ink)] text-sm">
                      {configuredQuestions.length} câu
                    </div>
                  </div>

                  <div className="bg-[var(--color-paper)] p-3 rounded-xl border border-[var(--color-rule)]">
                    <span className="text-[var(--color-ink-2)] block text-[11px] mb-1">Tổng điểm đề thi:</span>
                    <div className="flex items-center justify-center space-x-1 p-1.5">
                      <span className={`font-mono font-bold text-sm ${
                        Math.abs(currentTotalScore - newTotalScore) < 0.05 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
                      }`}>
                        {currentTotalScore} / {newTotalScore} đ
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* KHỐI 4: MA TRẬN ĐÁP ÁN & CẤU HÌNH ĐA ĐÁP ÁN THÔNG MINH */}
              <div className="p-4 bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-2xl space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-[var(--color-ink)] flex items-center space-x-2">
                      <CheckSquare className="w-4 h-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                      <span>Ma Trận Đáp Án & Điểm Số Từng Câu</span>
                    </h4>
                    <p className="text-[11px] text-[var(--color-ink-2)]">
                      Hỗ trợ: <b>1 đáp án đúng</b>, <b>Nhiều đáp án đúng</b> hoặc <b>Tự luận</b>
                    </p>
                  </div>

                  {/* Filter câu hỏi */}
                  <div className="flex items-center space-x-1 text-[11px]">
                    <button
                      type="button"
                      aria-pressed={filterQuestionType === 'ALL'}
                      onClick={() => setFilterQuestionType('ALL')}
                      className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                        filterQuestionType === 'ALL' ? 'eg-btn-gradient text-white font-bold' : 'bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink-2)]'
                      }`}
                    >
                      Tất cả ({configuredQuestions.length})
                    </button>
                    <button
                      type="button"
                      aria-pressed={filterQuestionType === 'MCQ'}
                      onClick={() => setFilterQuestionType('MCQ')}
                      className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                        filterQuestionType === 'MCQ' ? 'eg-btn-gradient text-white font-bold' : 'bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink-2)]'
                      }`}
                    >
                      Trắc nghiệm ({configuredQuestions.filter(q => q.type === 'MULTIPLE_CHOICE').length})
                    </button>
                    <button
                      type="button"
                      aria-pressed={filterQuestionType === 'ESSAY'}
                      onClick={() => setFilterQuestionType('ESSAY')}
                      className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                        filterQuestionType === 'ESSAY' ? 'eg-btn-gradient text-white font-bold shadow-xs' : 'bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink-2)]'
                      }`}
                    >
                      Tự luận ({configuredQuestions.filter(q => q.type === 'ESSAY').length})
                    </button>
                  </div>

                  {/* Nút mở nhanh công cụ cắt sơ đồ từ file đề */}
                  <button
                    type="button"
                    onClick={() => {
                      if (!fileUrl) {
                        toast.error('Vui lòng tải lên tệp đề thi (PDF / Ảnh) trước khi dùng công cụ cắt ảnh!');
                        return;
                      }
                      setShowCropModal(true);
                    }}
                    className="w-full sm:w-auto px-3 py-1.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-800 dark:text-cyan-300 font-bold flex items-center justify-center space-x-1.5 transition text-xs shadow-xs cursor-pointer"
                    title="Mở công cụ cắt sơ đồ mạch logic, hình vẽ từ file đề thi"
                  >
                    <Scissors className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Cắt ảnh sơ đồ từ file đề thi</span>
                  </button>
                </div>

                {/* Nhập chuỗi đáp án siêu tốc */}
                <div className="bg-[var(--color-paper)] p-3 rounded-xl border border-[var(--color-rule)] space-y-2">
                  <div className="flex items-center space-x-2">
                    <input
                      type="text"
                      aria-label="Nhập chuỗi đáp án nhanh"
                      placeholder="Cú pháp nhanh VD: 1A 2B 3C 4:A,C 5:TL 6:TL..."
                      value={rawQuickKeyInput}
                      onChange={e => setRawQuickKeyInput(e.target.value)}
                      className="flex-1 bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl px-3 py-2 text-base sm:text-xs text-[var(--color-ink)] uppercase font-mono placeholder-[var(--color-ink-2)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                    />
                    <button
                      type="button"
                      onClick={handleApplyQuickAnswerString}
                      className="px-4 py-2 eg-btn-gradient text-white font-bold rounded-xl transition text-xs shrink-0 shadow-md cursor-pointer"
                    >
                      Áp dụng chuỗi
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--color-ink-2)]">
                    <span><b>Quy ước cú pháp:</b></span>
                    <span>• <code>1A 2B</code>: Câu 1 chọn A, Câu 2 chọn B (1 đáp án)</span>
                    <span>• <code>4:A,C</code>: Câu 4 đúng cả A và C (Nhiều đáp án đúng)</span>
                    <span>• <code>5:TL</code>: Câu 5 là câu Tự luận</span>
                  </div>
                </div>

                {/* Lưới câu hỏi chi tiết */}
                <div className="max-h-64 overflow-y-auto custom-scrollbar grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-2.5 pt-1 pr-1">
                  {filteredConfigQuestions.map((q) => {
                    const originalIdx = configuredQuestions.findIndex(item => item.stt === q.stt);
                    const isEssay = q.type === 'ESSAY';
                    const isMulti = q.selectionMode === 'MULTIPLE';

                    return (
                      <div
                        key={q.stt}
                        className={`p-3 rounded-2xl border transition-all ${
                          isEssay
                            ? 'bg-amber-500/10 border-amber-500/30'
                            : isMulti
                            ? 'bg-indigo-500/10 border-indigo-500/30'
                            : 'bg-[var(--color-paper)] border-[var(--color-rule)]'
                        }`}
                      >
                        {/* Header câu */}
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center space-x-1.5">
                            <span className="font-mono text-xs font-bold text-[var(--color-ink)]">Câu {q.stt}</span>
                            <button
                              type="button"
                              aria-pressed={isEssay}
                              onClick={() => handleToggleQuestionType(originalIdx)}
                              className={`px-1.5 py-0.5 rounded text-[11px] font-bold transition cursor-pointer ${
                                isEssay
                                  ? 'bg-amber-400 text-slate-950'
                                  : 'bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-cyan-800 dark:text-cyan-300'
                              }`}
                              title="Bấm để chuyển đổi giữa Trắc nghiệm và Tự luận"
                            >
                              {isEssay ? 'Tự luận' : 'Trắc nghiệm'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingQuestionStt(editingQuestionStt === q.stt ? null : q.stt)}
                              className={`p-1 rounded transition cursor-pointer ${
                                editingQuestionStt === q.stt
                                  ? 'bg-cyan-600 text-white'
                                  : 'bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                              }`}
                              title="Soạn/sửa nội dung câu hỏi và các phương án"
                              aria-label={`Sửa nội dung câu ${q.stt}`}
                            >
                              <Edit3 className="w-3 h-3" />
                            </button>
                          </div>

                          <div className="flex items-center space-x-1">
                            <input
                              type="number"
                              aria-label={`Điểm câu ${q.stt}`}
                              step="0.05"
                              value={q.score}
                              onChange={e => handleQuestionScoreChange(originalIdx, parseFloat(e.target.value) || 0)}
                              className="w-12 bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded px-1 py-0.5 text-center text-[11px] font-mono font-bold text-[var(--color-ink)]"
                              title="Điểm số câu này"
                            />
                            <span className="text-[11px] text-[var(--color-ink-2)]">đ</span>
                          </div>
                        </div>

                        {/* Sửa trực tiếp nội dung câu hỏi & đáp án khi bấm nút Sửa (hoặc ở Tab Soạn Từng Câu) */}
                        {editingQuestionStt === q.stt ? (
                          <div className="mb-2 p-2 rounded-xl bg-[var(--color-paper-2)] border border-cyan-500/40 space-y-1.5">
                            <textarea
                              rows={2}
                              value={q.prompt || q.content || ''}
                              placeholder={`Nhập đề bài câu ${q.stt}...`}
                              onChange={e => {
                                const val = e.target.value;
                                setConfiguredQuestions(prev => {
                                  const next = [...prev];
                                  next[originalIdx] = { ...next[originalIdx], prompt: val, content: val };
                                  return next;
                                });
                              }}
                              className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-lg p-1.5 text-[11px] text-[var(--color-ink)]"
                            />
                            {!isEssay && (
                              <div className="space-y-1">
                                {['A', 'B', 'C', 'D'].map((lt, oI) => (
                                  <input
                                    key={lt}
                                    type="text"
                                    value={q.options?.[oI] || ''}
                                    placeholder={`Nội dung đáp án ${lt}...`}
                                    onChange={e => {
                                      const val = e.target.value;
                                      setConfiguredQuestions(prev => {
                                        const next = [...prev];
                                        const opts = [...(next[originalIdx].options || ['A', 'B', 'C', 'D'])];
                                        opts[oI] = val;
                                        next[originalIdx] = { ...next[originalIdx], options: opts };
                                        return next;
                                      });
                                    }}
                                    className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded px-2 py-1 text-[11px] text-[var(--color-ink)]"
                                  />
                                ))}
                              </div>
                            )}
                          </div>
                        ) : (
                          (q.prompt || q.content) && (
                            <p className="text-[10.5px] text-[var(--color-ink-2)] font-medium line-clamp-2 leading-tight pb-1.5 border-b border-[var(--color-rule)] mb-1.5" title={q.prompt || q.content}>
                              {q.prompt || q.content}
                            </p>
                          )
                        )}

                        {/* Body câu */}
                        {isEssay ? (
                          <div className="text-[11px] text-[var(--color-ink-2)] space-y-2">
                            <div>
                              <span className="text-[11px] text-[var(--color-ink-2)] block mb-1">Phương thức nộp bài:</span>
                              <div className="grid grid-cols-3 gap-1 text-[11px] font-bold">
                                <button
                                  type="button"
                                  aria-pressed={q.submissionMethod === 'FILE_UPLOAD' || !q.submissionMethod}
                                  onClick={() => handleChangeSubmissionMethod(originalIdx, 'FILE_UPLOAD')}
                                  className={`py-1 rounded px-1 transition text-center truncate cursor-pointer ${
                                    (q.submissionMethod === 'FILE_UPLOAD' || !q.submissionMethod)
                                      ? 'eg-btn-gradient text-white shadow-xs font-bold'
                                      : 'bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                                  }`}
                                  title="Chụp ảnh bài làm giấy / Tải tệp vẽ sơ đồ mạch logic, đồ thị, bài toán"
                                >
                                  Chụp giấy
                                </button>
                                <button
                                  type="button"
                                  aria-pressed={q.submissionMethod === 'TEXT_EDITOR'}
                                  onClick={() => handleChangeSubmissionMethod(originalIdx, 'TEXT_EDITOR')}
                                  className={`py-1 rounded px-1 transition text-center truncate cursor-pointer ${
                                    q.submissionMethod === 'TEXT_EDITOR'
                                      ? 'eg-btn-gradient text-white shadow-xs font-bold'
                                      : 'bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                                  }`}
                                  title="Soạn thảo văn bản / công thức trực tiếp trên máy"
                                >
                                  Gõ Text
                                </button>
                                <button
                                  type="button"
                                  aria-pressed={q.submissionMethod === 'HYBRID_TEXT_FILE'}
                                  onClick={() => handleChangeSubmissionMethod(originalIdx, 'HYBRID_TEXT_FILE')}
                                  className={`py-1 rounded px-1 transition text-center truncate cursor-pointer ${
                                    q.submissionMethod === 'HYBRID_TEXT_FILE'
                                      ? 'eg-btn-gradient text-white shadow-xs font-bold'
                                      : 'bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                                  }`}
                                  title="Kết hợp: Vừa gõ text vừa đính kèm ảnh bài giải"
                                >
                                  Kết hợp
                                </button>
                              </div>
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-[var(--color-ink-2)] pt-0.5">
                              <span>Tối thiểu: {q.minWords || 50} từ</span>
                              <span className="text-[var(--color-accent)] font-bold">
                                {(q.submissionMethod === 'FILE_UPLOAD' || !q.submissionMethod) ? 'QR Scan Safe' : 'Giám sát gõ'}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {/* Toggle chế độ chọn 1 đáp án hay Nhiều đáp án */}
                            <div className="flex items-center justify-between text-[11px] text-[var(--color-ink-2)] pb-1">
                              <span>Chế độ:</span>
                              <div className="flex items-center space-x-1">
                                <button
                                  type="button"
                                  aria-pressed={q.selectionMode === 'SINGLE'}
                                  onClick={() => handleChangeSelectionMode(originalIdx, 'SINGLE')}
                                  className={`px-1.5 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                                    q.selectionMode === 'SINGLE' ? 'eg-btn-gradient text-white' : 'bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink-2)]'
                                  }`}
                                >
                                  1 Đáp án
                                </button>
                                <button
                                  type="button"
                                  aria-pressed={q.selectionMode === 'MULTIPLE'}
                                  onClick={() => handleChangeSelectionMode(originalIdx, 'MULTIPLE')}
                                  className={`px-1.5 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                                    q.selectionMode === 'MULTIPLE' ? 'eg-btn-gradient text-white' : 'bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink-2)]'
                                  }`}
                                  title="Câu có nhiều đáp án đúng cùng lúc"
                                >
                                  Nhiều Đ.Án
                                </button>
                              </div>
                            </div>

                            {/* 4 nút A, B, C, D */}
                            <div className="grid grid-cols-4 gap-1.5">
                              {['A', 'B', 'C', 'D'].map((letter, optIdx) => {
                                const isSelected = q.correctAnswers?.includes(optIdx);
                                return (
                                  <button
                                    key={letter}
                                    type="button"
                                    aria-pressed={isSelected}
                                    onClick={() => handleToggleOptionAnswer(originalIdx, optIdx)}
                                    className={`h-7 rounded-lg text-xs font-bold transition flex items-center justify-center cursor-pointer ${
                                      isSelected
                                        ? 'bg-gradient-to-tr from-cyan-600 to-indigo-600 text-white shadow-sm ring-1 ring-cyan-400'
                                        : 'bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                                    }`}
                                  >
                                    {letter}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Hình ảnh / Sơ đồ đính kèm câu hỏi */}
                        {q.image ? (
                          <div className="mt-2 pt-2 border-t border-[var(--color-rule)] flex items-center justify-between gap-2">
                            <div className="flex items-center space-x-1.5 min-w-0">
                              <img
                                src={q.image}
                                alt={`Sơ đồ C${q.stt}`}
                                className="w-8 h-8 rounded border border-[var(--color-rule)] object-cover shrink-0"
                              />
                              <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold truncate">
                                Sơ đồ đính kèm
                              </span>
                            </div>
                            <div className="flex items-center space-x-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setCropTargetQIndex(originalIdx);
                                  setShowCropModal(true);
                                }}
                                className="px-1.5 py-0.5 rounded bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-cyan-800 dark:text-cyan-300 text-[11px] font-medium transition cursor-pointer"
                                title="Cắt lại hoặc thay đổi ảnh"
                              >
                                Cắt lại
                              </button>
                              <button
                                type="button"
                                aria-label={`Xóa ảnh câu ${q.stt}`}
                                onClick={() => handleQuestionImageChange(originalIdx, '')}
                                className="px-1.5 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 text-[11px] transition cursor-pointer"
                                title="Xóa ảnh"
                              >
                                <X className="w-3 h-3" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="mt-2 pt-2 border-t border-[var(--color-rule)] flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setCropTargetQIndex(originalIdx);
                                setShowCropModal(true);
                              }}
                              className="flex-1 flex items-center justify-center space-x-1 px-2 py-1 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 text-cyan-800 dark:text-cyan-300 text-[9.5px] font-bold transition shadow-xs cursor-pointer"
                              title="Mở công cụ cắt sơ đồ mạch, hình vẽ trực tiếp từ tệp đề thi PDF"
                            >
                              <Scissors className="w-3 h-3" aria-hidden="true" />
                              <span>Cắt ảnh từ file đề</span>
                            </button>
                            <label
                              aria-label={`Tải ảnh sơ đồ câu ${q.stt}`}
                              className="cursor-pointer px-1.5 py-1 rounded-lg bg-[var(--color-paper-2)] hover:opacity-90 text-[var(--color-ink-2)] hover:text-[var(--color-ink)] text-[9.5px] flex items-center space-x-1 border border-[var(--color-rule)] transition"
                              title="Tải ảnh sơ đồ từ máy tính"
                            >
                              <Upload className="w-3 h-3" aria-hidden="true" />
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) {
                                    const reader = new FileReader();
                                    reader.onload = () => {
                                      if (typeof reader.result === 'string') {
                                        handleQuestionImageChange(originalIdx, reader.result);
                                      }
                                    };
                                    reader.readAsDataURL(f);
                                  }
                                }}
                              />
                            </label>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

            {/* Footer Modal */}
            <div className="pt-3 border-t border-[var(--color-rule)] flex items-center justify-between shrink-0">
              <div className="text-[11px] text-[var(--color-ink-2)]">
                <span>Cấu trúc: </span>
                <b className="text-[var(--color-ink)]">
                  {configuredQuestions.filter(q => q.type === 'MULTIPLE_CHOICE').length} Trắc nghiệm
                  {configuredQuestions.filter(q => q.type === 'ESSAY').length > 0 &&
                    ` + ${configuredQuestions.filter(q => q.type === 'ESSAY').length} Tự luận`}
                </b>
                <span className="ml-2">• Tổng: </span>
                <b className="text-cyan-700 dark:text-cyan-400">{currentTotalScore} / {newTotalScore} điểm</b>
              </div>

              <div className="flex items-center space-x-3">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-5 py-2.5 bg-[var(--color-paper-2)] border border-[var(--color-rule)] hover:opacity-90 text-[var(--color-ink)] text-xs font-medium rounded-xl transition cursor-pointer"
                >
                  Hủy bỏ
                </button>
                <button
                  type="submit"
                  className="px-6 py-2.5 eg-btn-gradient text-white font-bold text-xs rounded-xl shadow-md transition active:scale-95 cursor-pointer"
                >
                  Lưu & Xuất Bản Đề Thi
                </button>
              </div>
            </div>
          </form>
        </div>
      ))}

      {/* ── MODAL CẮT ẢNH TỪ TÀI LIỆU ĐỀ THI (SNIPPING & CROP TOOL) ── */}
      {showCropModal && (
        <div className="fixed inset-0 z-[80] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-2 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="crop-modal-title"
            className="bg-[var(--color-paper)] border border-[var(--color-azure)]/30 rounded-2xl w-[98vw] max-w-6xl max-h-[94vh] flex flex-col p-4 sm:p-5 shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[var(--color-rule)] shrink-0">
              <div className="flex items-center space-x-3">
                <div className="w-9 h-9 rounded-xl eg-btn-gradient flex items-center justify-center text-white font-bold shadow-md">
                  <Scissors className="w-5 h-5 text-white" aria-hidden="true" />
                </div>
                <div>
                  <h3 id="crop-modal-title" className="text-sm sm:text-base font-bold text-[var(--color-ink)] flex items-center gap-2">
                    <span>Công Cụ Cắt & Trích Xuất Sơ Đồ Từ Đề Thi</span>
                    <span className="text-[11px] bg-cyan-500/15 text-cyan-800 dark:text-cyan-300 px-2 py-0.5 rounded-full border border-cyan-500/30">
                      Exam Snipping Tool
                    </span>
                  </h3>
                  <p className="text-xs text-[var(--color-ink-2)]">
                    Kéo chuột trên tài liệu để khoanh vùng sơ đồ mạch, hình vẽ • Hoặc nhấn <kbd className="px-1.5 py-0.5 bg-[var(--color-paper-2)] rounded border border-[var(--color-rule)] font-mono text-[11px] text-cyan-800 dark:text-cyan-300">Ctrl + V</kbd> để dán ảnh chụp màn hình
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Đóng công cụ cắt ảnh"
                onClick={() => setShowCropModal(false)}
                className="w-8 h-8 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] flex items-center justify-center transition cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {/* Control Bar */}
            <div className="py-2.5 px-3 bg-[var(--color-paper-2)] rounded-2xl border border-[var(--color-rule)] flex flex-wrap items-center justify-between gap-3 mt-3 shrink-0">
              <div className="flex items-center space-x-2 text-xs">
                <label htmlFor="crop-target-question-select" className="text-[var(--color-ink-2)] font-medium">Gắn vào câu hỏi:</label>
                <select
                  id="crop-target-question-select"
                  value={cropTargetQIndex}
                  onChange={(e) => setCropTargetQIndex(Number(e.target.value))}
                  className="bg-[var(--color-paper)] border border-cyan-500/40 text-cyan-800 dark:text-cyan-300 font-bold rounded-xl px-3 py-1.5 text-base sm:text-xs focus:ring-0 focus:outline-none"
                >
                  {configuredQuestions.map((q, idx) => (
                    <option key={q.stt || idx} value={idx}>
                      Câu {q.stt || idx + 1} ({q.type === 'ESSAY' ? 'Tự luận' : 'Trắc nghiệm'}) {q.image ? '• Đã có ảnh' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Phân trang tài liệu nếu là PDF nhiều trang */}
              {cropTotalPages > 1 && (
                <div className="flex items-center space-x-2 bg-[var(--color-paper)] px-3 py-1 rounded-xl border border-[var(--color-rule)] text-xs">
                  <button
                    type="button"
                    aria-label="Trang trước"
                    disabled={cropPageNum <= 1 || pdfRendering}
                    onClick={() => setCropPageNum(p => Math.max(1, p - 1))}
                    className="p-1 rounded hover:bg-[var(--color-paper-2)] text-[var(--color-ink)] disabled:opacity-40 cursor-pointer"
                    title="Trang trước"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <span className="font-mono text-cyan-800 dark:text-cyan-300 font-semibold">
                    Trang {cropPageNum} / {cropTotalPages}
                  </span>
                  <button
                    type="button"
                    aria-label="Trang sau"
                    disabled={cropPageNum >= cropTotalPages || pdfRendering}
                    onClick={() => setCropPageNum(p => Math.min(cropTotalPages, p + 1))}
                    className="p-1 rounded hover:bg-[var(--color-paper-2)] text-[var(--color-ink)] disabled:opacity-40 cursor-pointer"
                    title="Trang sau"
                  >
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              )}

              {/* Tải ảnh trực tiếp từ máy */}
              <div className="flex items-center space-x-2">
                <label className="cursor-pointer px-3 py-1.5 rounded-xl bg-[var(--color-paper)] hover:opacity-90 text-[var(--color-ink)] text-xs font-medium flex items-center space-x-1.5 transition border border-[var(--color-rule)]">
                  <UploadCloud className="w-3.5 h-3.5 text-cyan-700 dark:text-cyan-400" aria-hidden="true" />
                  <span>Tải ảnh tệp từ máy</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        const reader = new FileReader();
                        reader.onload = () => {
                          if (typeof reader.result === 'string') {
                            setCroppedPreviewUrl(reader.result);
                            toast.success('Đã tải ảnh lên! Nhấn "Gắn vào câu hỏi" để xác nhận.');
                          }
                        };
                        reader.readAsDataURL(f);
                      }
                    }}
                  />
                </label>
              </div>
            </div>

            {/* Main Area: 2 Columns */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 mt-3 flex-1 overflow-hidden min-h-0">
              {/* Left Column: Canvas Document Display with Drag Crop Area */}
              <div className="lg:col-span-8 bg-[var(--color-paper-2)] rounded-2xl border border-[var(--color-rule)] p-3 flex flex-col items-center justify-center overflow-auto custom-scrollbar relative min-h-[350px]">
                {pdfRendering && (
                  <div className="absolute inset-0 z-10 bg-slate-950/80 backdrop-blur-sm flex flex-col items-center justify-center space-y-2">
                    <Loader2 className="w-8 h-8 text-cyan-400 animate-spin" aria-hidden="true" />
                    <span className="text-xs text-slate-200">Đang hiển thị trang {cropPageNum} tài liệu...</span>
                  </div>
                )}

                <div className="relative inline-block border border-[var(--color-rule)] rounded-xl overflow-hidden select-none bg-white shadow-xl">
                  <canvas
                    ref={cropCanvasRef}
                    onMouseDown={handleCanvasMouseDown}
                    onMouseMove={handleCanvasMouseMove}
                    onMouseUp={handleCanvasMouseUp}
                    className="max-w-full cursor-crosshair block"
                    style={{ maxHeight: '58vh' }}
                  />
                  {cropSelection && cropCanvasRef.current && (
                    <div
                      className="absolute border-2 border-cyan-400 bg-cyan-400/25 pointer-events-none rounded shadow-sm"
                      style={{
                        left: `${(cropSelection.x / cropCanvasRef.current.width) * 100}%`,
                        top: `${(cropSelection.y / cropCanvasRef.current.height) * 100}%`,
                        width: `${(cropSelection.w / cropCanvasRef.current.width) * 100}%`,
                        height: `${(cropSelection.h / cropCanvasRef.current.height) * 100}%`
                      }}
                    />
                  )}
                </div>

                <div className="mt-2 text-center text-[11px] text-[var(--color-ink-2)] flex items-center justify-center space-x-2">
                  <span className="w-2 h-2 rounded-full bg-cyan-600 dark:bg-cyan-400" aria-hidden="true"></span>
                  <span>Kéo rê chuột giữ để khoanh vùng hình vẽ cần cắt • Thả chuột để hoàn tất trích xuất</span>
                </div>
              </div>

              {/* Right Column: Cropped Image Preview & Confirmation */}
              <div className="lg:col-span-4 bg-[var(--color-paper-2)] rounded-2xl border border-[var(--color-rule)] p-4 flex flex-col justify-between overflow-y-auto custom-scrollbar">
                <div className="space-y-3">
                  <div className="flex items-center justify-between border-b border-[var(--color-rule)] pb-2">
                    <span className="text-xs font-bold text-[var(--color-ink)] uppercase tracking-wider flex items-center space-x-1.5">
                      <Crop className="w-4 h-4 text-cyan-700 dark:text-cyan-400" aria-hidden="true" />
                      <span>Vùng ảnh đã chọn</span>
                    </span>
                    {croppedPreviewUrl && (
                      <span className="text-[11px] text-emerald-800 dark:text-emerald-400 bg-emerald-500/15 px-2 py-0.5 rounded border border-emerald-500/30 font-semibold">
                        Đã sẵn sàng
                      </span>
                    )}
                  </div>

                  {croppedPreviewUrl ? (
                    <div className="space-y-3">
                      <div className="p-2 bg-[var(--color-paper)] rounded-xl border border-cyan-500/40 flex items-center justify-center min-h-[160px]">
                        <img
                          src={croppedPreviewUrl}
                          alt="Ảnh cắt preview"
                          className="max-h-52 max-w-full object-contain rounded shadow"
                        />
                      </div>
                      <p className="text-[11px] text-[var(--color-ink-2)]">
                        Ảnh này sẽ được hiển thị ngay bên dưới đề bài của <b className="text-[var(--color-ink)]">Câu {configuredQuestions[cropTargetQIndex]?.stt || (cropTargetQIndex + 1)}</b> khi thí sinh làm bài.
                      </p>
                    </div>
                  ) : (
                    <div className="p-6 rounded-xl border border-dashed border-[var(--color-rule)] bg-[var(--color-paper)] text-center space-y-2 text-[var(--color-ink-2)] text-xs">
                      <Scissors className="w-8 h-8 mx-auto text-[var(--color-ink-2)]" aria-hidden="true" />
                      <p>Chưa có vùng ảnh nào được chọn.</p>
                      <p className="text-[11px] text-[var(--color-ink-2)]">
                        Dùng chuột quét vùng hình vẽ ở khung bên trái hoặc nhấn phím <b className="text-[var(--color-ink)]">Ctrl + V</b> để dán ảnh chụp màn hình.
                      </p>
                    </div>
                  )}

                  {/* Hướng dẫn phím tắt tiện lợi */}
                  <div className="p-3 bg-[var(--color-paper)] rounded-xl border border-[var(--color-rule)] text-[11px] text-[var(--color-ink-2)] space-y-1.5">
                    <span className="font-bold text-[var(--color-ink)] flex items-center space-x-1">
                      <ClipboardPaste className="w-3.5 h-3.5 text-cyan-700 dark:text-cyan-400" aria-hidden="true" />
                      <span>Mẹo chụp màn hình nhanh trên Windows:</span>
                    </span>
                    <ol className="list-decimal pl-4 space-y-1 text-[11px] text-[var(--color-ink-2)]">
                      <li>Nhấn phím <kbd className="px-1 bg-[var(--color-paper-2)] rounded border border-[var(--color-rule)] text-cyan-800 dark:text-cyan-300">Win</kbd> + <kbd className="px-1 bg-[var(--color-paper-2)] rounded border border-[var(--color-rule)] text-cyan-800 dark:text-cyan-300">Shift</kbd> + <kbd className="px-1 bg-[var(--color-paper-2)] rounded border border-[var(--color-rule)] text-cyan-800 dark:text-cyan-300">S</kbd> để quét bất kỳ phần nào trên màn hình.</li>
                      <li>Nhấp vào đây và nhấn <kbd className="px-1 bg-[var(--color-paper-2)] rounded border border-[var(--color-rule)] text-cyan-800 dark:text-cyan-300">Ctrl</kbd> + <kbd className="px-1 bg-[var(--color-paper-2)] rounded border border-[var(--color-rule)] text-cyan-800 dark:text-cyan-300">V</kbd> để dán ngay.</li>
                    </ol>
                  </div>
                </div>

                {/* Footer Buttons */}
                <div className="pt-3 border-t border-[var(--color-rule)] flex items-center space-x-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCropSelection(null);
                      setCroppedPreviewUrl(null);
                    }}
                    className="px-3 py-2 bg-[var(--color-paper)] border border-[var(--color-rule)] hover:opacity-90 text-[var(--color-ink)] rounded-xl text-xs font-medium transition cursor-pointer"
                  >
                    Xóa chọn
                  </button>
                  <button
                    type="button"
                    disabled={!croppedPreviewUrl}
                    onClick={handleApplyCropToQuestion}
                    className="flex-1 px-4 py-2 eg-btn-gradient disabled:opacity-40 text-white font-bold rounded-xl text-xs shadow-md transition active:scale-95 flex items-center justify-center space-x-1.5 cursor-pointer"
                  >
                    <Check className="w-4 h-4" aria-hidden="true" />
                    <span>Gắn Vào Câu {configuredQuestions[cropTargetQIndex]?.stt || (cropTargetQIndex + 1)}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── HỘP THOẠI XÁC NHẬN XÓA ĐỀ THI ── */}
      <ConfirmDialog
        isOpen={!!paperToDelete}
        onClose={() => !isDeletingPaper && setPaperToDelete(null)}
        onConfirm={handleConfirmDeletePaper}
        title="Xác nhận xóa đề thi"
        description={
          paperToDelete
            ? `Bạn có chắc chắn muốn xóa đề thi "${paperToDelete.title}" (${paperToDelete.code}) khỏi ngân hàng đề thi không? Thao tác này không thể hoàn tác.`
            : ''
        }
        confirmLabel="Xóa vĩnh viễn"
        cancelLabel="Giữ lại"
        variant="danger"
        loading={isDeletingPaper}
      />
    </div>
  );
}
