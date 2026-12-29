import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  Plus,
  Trash2,
  BookOpen,
  Clock,
  Layers,
  FileText,
  Save,
  Headphones,
  Code2,
  Shapes,
  Play,
  Pause,
  SplitSquareVertical,
  RefreshCw,
  GraduationCap,
  FolderUp,
  Timer,
  Check,
  Sliders,
  Edit3,
  Sun,
  Moon,
  Image as ImageIcon,
  Video,
  Terminal,
  Volume2,
  Radio,
  PenTool,
  Upload,
  ArrowRight,
  Wand2,
  GripVertical,
  ListPlus,
  Zap,
  Flame,
  Gamepad2,
  Trophy,
  VolumeX,
  AlertTriangle,
  ShieldCheck,
  Sparkles,
  Loader2,
  Paperclip,
  Download
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { apiClient } from '../../../api/apiClient';
import { useQuizSound } from '../hooks/useQuizSound';
import { useTheme } from '../../../context/ThemeContext';
import { Modal } from '../../../components/Modal';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { GeometryDiagramCanvas, computeGeometryMetrics } from './GeometryDiagramCanvas';
import { extractQuestionImagesFromPdf } from '../../../utils/pdfQuestionImageExtractor';

export type QuestionBlockType = 
  | 'MULTIPLE_CHOICE' 
  | 'FILL_IN_BLANK'
  | 'IMAGE_MCQ' 
  | 'AUDIO_LISTENING' 
  | 'GEOMETRY_CANVAS' 
  | 'CODE_DEBUG' 
  | 'CODING_PROBLEM' 
  | 'ESSAY';

export interface TestCaseItem {
  input: string;
  expectedOutput: string;
  isHidden?: boolean;
  passed?: boolean;
}

export interface QuestionAttachmentItem {
  fileName: string;
  fileUrl: string;
  fileSize?: number;
  mimeType?: string;
}

export interface BuilderQuestion {
  stt: number;
  type: QuestionBlockType;
  score: number;
  prompt: string;
  explanation?: string;
  difficulty?: 'EASY' | 'MEDIUM' | 'HARD';
  chapter?: string;
  tags?: string[];
  timeLimitSeconds?: number; // Thời gian đếm ngược từng câu trong Quiz Arena (giây)
  options: string[];
  selectionMode: 'SINGLE' | 'MULTIPLE' | 'ALTERNATIVE';
  scoringMode?: 'ALL_OR_NOTHING' | 'PARTIAL_CREDIT' | 'PARTIAL_NEGATIVE';
  correctAnswers: number[];

  // 1. Điền vào chỗ trống (Fill in the blank)
  blankTemplate?: string;
  blankAnswers?: string[];

  // 2. Đề có ảnh minh họa (Image MCQ)
  imageUrl?: string;
  imageCaption?: string;

  // 3. Audio / Video
  audioUrl?: string;
  audioName?: string;
  playLimit?: number;

  // 4. Hình học Canvas tìm x (Geometry)
  geometryType?: 'TRIANGLE' | 'CIRCLE' | 'POLYGON' | 'COORDINATE';
  targetUnknown?: string;
  expectedAnswer?: string;
  proofGuidelines?: string;
  bhLength?: number;
  chLength?: number;
  radius?: number;
  chordDist?: number;
  widthA?: number;
  widthB?: number;
  heightH?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;

  // 5. Sửa lỗi code (Code Debug)
  codeLanguage?: string;
  buggyCode?: string;
  fixedCode?: string;

  // 6. Viết mã code theo yêu cầu (Coding Problem)
  starterCode?: string;
  testCases?: TestCaseItem[];

  // 7. Tự luận / Thực hành (Essay)
  minWords?: number;
  submissionMethod?: 'TEXT_EDITOR' | 'FILE_UPLOAD' | 'HYBRID_TEXT_FILE';
  gradingGuide?: string;
  attachments?: QuestionAttachmentItem[];
}

export interface BlockCatalogItem {
  type: QuestionBlockType;
  name: string;
  shortcut: string;
  badge: string;
  color: string;
  bgColor: string;
  borderColor: string;
  icon: React.ComponentType<{ className?: string }>;
  description: string;
  defaultScore: number;
  createQuestion: (stt: number, customScore?: number, useTemplate?: boolean) => BuilderQuestion;
}

/**
 * Open/Closed Principle: Danh mục các khối câu hỏi đa năng
 * Dễ dàng mở rộng loại câu hỏi mới mà không can thiệp sâu vào luồng xử lý cốt lõi.
 */
export const BLOCK_CATALOG: Record<QuestionBlockType, BlockCatalogItem> = {
  MULTIPLE_CHOICE: {
    type: 'MULTIPLE_CHOICE',
    name: 'Trắc nghiệm A-B-C-D',
    shortcut: 'M',
    badge: 'Một hoặc nhiều đáp án',
    color: 'text-emerald-400',
    bgColor: 'bg-emerald-500/10',
    borderColor: 'border-emerald-500/30',
    icon: Radio,
    description: 'Dạng chuẩn trắc nghiệm 4 phương án, hỗ trợ xáo trộn và chấm điểm tự động tức thì.',
    defaultScore: 1.0,
    createQuestion: (stt, customScore = 1.0, useTemplate = false) => ({
      stt,
      type: 'MULTIPLE_CHOICE',
      score: customScore,
      timeLimitSeconds: 20,
      prompt: useTemplate ? `Câu hỏi số ${stt}: Chọn phương án trả lời chính xác nhất:` : '',
      options: useTemplate ? ['Phương án A', 'Phương án B', 'Phương án C', 'Phương án D'] : ['', '', '', ''],
      selectionMode: 'SINGLE',
      correctAnswers: [0],
      explanation: useTemplate ? 'Căn cứ vào tài liệu học phần và các định lý đã học.' : ''
    })
  },
  FILL_IN_BLANK: {
    type: 'FILL_IN_BLANK',
    name: 'Điền vào chỗ trống',
    shortcut: 'F',
    badge: 'Điền từ khuyết',
    color: 'text-amber-400',
    bgColor: 'bg-amber-500/10',
    borderColor: 'border-amber-500/30',
    icon: PenTool,
    description: 'Đoạn văn bản có chứa ký hiệu khuyết [blank_1], hệ thống tự động so khớp từ khóa.',
    defaultScore: 1.0,
    createQuestion: (stt, customScore = 1.0, useTemplate = false) => ({
      stt,
      type: 'FILL_IN_BLANK',
      score: customScore,
      prompt: useTemplate ? `Câu hỏi số ${stt}: Điền từ khóa thích hợp vào vị trí còn thiếu:` : '',
      blankTemplate: useTemplate ? 'Trong cấu trúc dữ liệu mảng, các phần tử được lưu trữ tại các ô nhớ [blank_1] nhau.' : '',
      blankAnswers: useTemplate ? ['liên tiếp', 'kế tiếp', 'liền kề'] : [],
      options: [],
      selectionMode: 'SINGLE',
      correctAnswers: [],
      explanation: useTemplate ? 'Mảng lưu trữ các phần tử cùng kiểu tại các ô nhớ liên tiếp trong bộ nhớ RAM.' : ''
    })
  },
  IMAGE_MCQ: {
    type: 'IMAGE_MCQ',
    name: 'Đề có ảnh minh họa',
    shortcut: 'I',
    badge: 'Sơ đồ & Đồ thị',
    color: 'text-blue-400',
    bgColor: 'bg-blue-500/10',
    borderColor: 'border-blue-500/30',
    icon: ImageIcon,
    description: 'Chèn sơ đồ mạch, biểu đồ, cấu trúc giải phẫu kèm câu hỏi trắc nghiệm trực quan.',
    defaultScore: 1.5,
    createQuestion: (stt, customScore = 1.5, useTemplate = false) => ({
      stt,
      type: 'IMAGE_MCQ',
      score: customScore,
      prompt: useTemplate ? `Câu hỏi số ${stt}: Quan sát hình ảnh minh họa / sơ đồ mạch và chọn kết luận đúng:` : '',
      imageUrl: useTemplate ? 'https://images.unsplash.com/photo-1518770660439-4636190af475?w=500&auto=format&fit=crop&q=60' : '',
      imageCaption: useTemplate ? 'Sơ đồ cổng logic và mạch vi xử lý tích hợp' : '',
      options: useTemplate ? ['Đầu ra Q = 1 khi A=1 và B=1', 'Đầu ra Q = 0 trong mọi trường hợp', 'Đầu ra Q luôn bằng A', 'Trạng thái mạch không xác định'] : ['', '', '', ''],
      selectionMode: 'SINGLE',
      correctAnswers: [0],
      explanation: useTemplate ? 'Phân tích bảng chân trị của mạch logic tương ứng.' : ''
    })
  },
  AUDIO_LISTENING: {
    type: 'AUDIO_LISTENING',
    name: 'Nghe hiểu âm thanh',
    shortcut: 'A',
    badge: 'Nghe hiểu ngoại ngữ',
    color: 'text-pink-400',
    bgColor: 'bg-pink-500/10',
    borderColor: 'border-pink-500/30',
    icon: Headphones,
    description: 'Tải tệp ghi âm bài giảng và giới hạn số lần nghe.',
    defaultScore: 1.5,
    createQuestion: (stt, customScore = 1.5, useTemplate = false) => ({
      stt,
      type: 'AUDIO_LISTENING',
      score: customScore,
      prompt: useTemplate ? `Câu hỏi số ${stt}: Nghe đoạn ghi âm bên dưới và chọn phát biểu chính xác:` : '',
      audioName: useTemplate ? `listening_clip_${stt}.mp3` : '',
      playLimit: 2,
      options: useTemplate ? ['Phương án nghe được A', 'Phương án nghe được B', 'Phương án nghe được C', 'Phương án nghe được D'] : ['', '', '', ''],
      selectionMode: 'SINGLE',
      correctAnswers: [0],
      explanation: useTemplate ? 'Căn cứ vào phát âm và thông tin trong đoạn hội thoại bài nghe.' : ''
    })
  },
  GEOMETRY_CANVAS: {
    type: 'GEOMETRY_CANVAS',
    name: 'Hình học tìm x',
    shortcut: 'G',
    badge: 'Toán hình 2D',
    color: 'text-indigo-400',
    bgColor: 'bg-indigo-500/10',
    borderColor: 'border-indigo-500/30',
    icon: Shapes,
    description: 'Sơ đồ hình học động tự động tính toán hệ thức lượng tam giác vuông (AH² = BH·CH) và góc α.',
    defaultScore: 2.0,
    createQuestion: (stt, customScore = 2.0, useTemplate = false) => ({
      stt,
      type: 'GEOMETRY_CANVAS',
      score: customScore,
      prompt: useTemplate ? `Câu hỏi số ${stt}: Cho tam giác ABC vuông tại A có đường cao AH vuông góc BC. Biết BH = 4 cm và CH = 9 cm. Hãy tính x = AH và góc ABC.` : '',
      geometryType: 'TRIANGLE',
      targetUnknown: useTemplate ? 'x = AH, góc ABC' : 'x = AH',
      expectedAnswer: useTemplate ? 'AH = 6.0 cm; α ≈ 56.3°' : '',
      bhLength: useTemplate ? 4 : 4,
      chLength: useTemplate ? 9 : 9,
      options: useTemplate ? ['AH = 5.5 cm; α = 45°', 'AH = 6.0 cm; α ≈ 56.3°', 'AH = 6.5 cm; α = 60°', 'AH = 7.0 cm; α = 50°'] : ['', '', '', ''],
      selectionMode: 'SINGLE',
      correctAnswers: useTemplate ? [1] : [0],
      proofGuidelines: useTemplate ? 'Áp dụng hệ thức lượng trong tam giác vuông: AH² = BH · CH = 4 · 9 = 36 ⇒ AH = 6 cm. tan(B) = AH / BH = 6 / 4 = 1.5 ⇒ B ≈ 56.3°.' : '',
      explanation: useTemplate ? 'Tính toán theo hệ thức lượng tam giác vuông.' : ''
    })
  },
  CODE_DEBUG: {
    type: 'CODE_DEBUG',
    name: 'Sửa lỗi mã nguồn',
    shortcut: 'D',
    badge: 'Trình sửa mã',
    color: 'text-cyan-400',
    bgColor: 'bg-cyan-500/10',
    borderColor: 'border-cyan-500/30',
    icon: Code2,
    description: 'Cung cấp đoạn mã nguồn có lỗi để thí sinh phát hiện và chọn hướng khắc phục tối ưu.',
    defaultScore: 1.5,
    createQuestion: (stt, customScore = 1.5, useTemplate = false) => ({
      stt,
      type: 'CODE_DEBUG',
      score: customScore,
      prompt: useTemplate ? `Câu hỏi số ${stt}: Phát hiện và khắc phục lỗi sai trong đoạn mã nguồn C++ sau:` : '',
      codeLanguage: 'cpp',
      buggyCode: useTemplate ? 'int* p = new int[5]; // allocate array\ndelete[] p;         // release memory' : '',
      options: useTemplate ? [
        'Cấp phát mảng động 5 phần tử và thu hồi giải phóng bộ nhớ heap an toàn.',
        'Gây tràn bộ nhớ (Memory Leak) do giải phóng sai cú pháp.',
        'Lỗi biên dịch do thiếu thư viện.'
      ] : ['', '', ''],
      selectionMode: 'SINGLE',
      correctAnswers: [0],
      explanation: useTemplate ? 'Toán tử new[] cấp phát và delete[] giải phóng vùng nhớ heap an toàn.' : ''
    })
  },
  CODING_PROBLEM: {
    type: 'CODING_PROBLEM',
    name: 'Viết mã lập trình',
    shortcut: 'C',
    badge: 'Thuật toán & Kiểm thử',
    color: 'text-purple-400',
    bgColor: 'bg-purple-500/10',
    borderColor: 'border-purple-500/30',
    icon: Terminal,
    description: 'Soạn khung mã mẫu và cấu hình bộ kiểm thử đầu vào/đầu ra để chấm tự động.',
    defaultScore: 2.0,
    createQuestion: (stt, customScore = 2.0, useTemplate = false) => ({
      stt,
      type: 'CODING_PROBLEM',
      score: customScore,
      prompt: useTemplate ? `Câu hỏi số ${stt}: Viết hàm Python tính giai thừa n! của số nguyên dương n (1 <= n <= 12).` : '',
      codeLanguage: 'python',
      starterCode: useTemplate ? 'def calculate_factorial(n):\n    res = 1\n    for i in range(2, n + 1):\n        res *= i\n    return res' : '',
      testCases: useTemplate ? [
        { input: 'n = 5', expectedOutput: '120', isHidden: false },
        { input: 'n = 1', expectedOutput: '1', isHidden: false },
        { input: 'n = 7', expectedOutput: '5040', isHidden: true }
      ] : [{ input: 'n = 5', expectedOutput: '120', isHidden: false }],
      options: [],
      selectionMode: 'SINGLE',
      correctAnswers: [],
      explanation: useTemplate ? 'Sử dụng vòng lặp hoặc đệ quy để tính tích từ 1 đến n.' : ''
    })
  },
  ESSAY: {
    type: 'ESSAY',
    name: 'Tự luận văn bản',
    shortcut: 'T',
    badge: 'Tự luận & Đính kèm',
    color: 'text-rose-400',
    bgColor: 'bg-rose-500/10',
    borderColor: 'border-rose-500/30',
    icon: FileText,
    description: 'Câu hỏi phân tích, trình bày văn bản dài, có cấu hình số từ tối thiểu và barem chấm điểm.',
    defaultScore: 2.0,
    createQuestion: (stt, customScore = 2.0, useTemplate = false) => ({
      stt,
      type: 'ESSAY',
      score: customScore,
      prompt: useTemplate ? `Câu hỏi số ${stt}: Trình bày và phân tích chi tiết nội dung sau:` : '',
      minWords: useTemplate ? 50 : 0,
      options: [],
      selectionMode: 'SINGLE',
      correctAnswers: [],
      explanation: useTemplate ? 'Sinh viên cần trình bày rõ luận điểm, dẫn chứng và lập luận chặt chẽ.' : ''
    })
  }
};

/**
 * Danh sách các gói đề Quiz mẫu chọn lọc phục vụ Đấu trường Quiz Arena
 */
export const PRESET_QUIZ_PACKS = [
  {
    id: 'pack_web_js',
    title: 'Đấu Trường Quiz: Lập Trình Web & JavaScript ES6',
    code: 'QUIZ-JS-101',
    description: 'Bộ 10 câu hỏi trắc nghiệm phản xạ nhanh về JS, DOM, React & Async/Await.',
    category: 'Công nghệ thông tin',
    badge: '10 Câu · 20s/câu',
    color: 'from-amber-500 to-orange-600',
    questions: [
      {
        stt: 1,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 20,
        prompt: 'Trong JavaScript, kiểu dữ liệu trả về của biểu thức "typeof NaN" là gì?',
        options: ['number', 'NaN', 'undefined', 'object'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [0],
        explanation: 'Mặc dù NaN đại diện cho "Not-a-Number", theo chuẩn ECMAScript thì typeof NaN vẫn trả về "number".'
      },
      {
        stt: 2,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 20,
        prompt: 'Từ khóa nào trong ES6 dùng để khai báo biến có phạm vi khối (block-scope) và không thể gán lại giá trị?',
        options: ['var', 'let', 'const', 'static'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [2],
        explanation: 'const tạo một hằng số có phạm vi khối (block-scoped) và không cho phép tái gán (re-assignment).'
      },
      {
        stt: 3,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 20,
        prompt: 'Trong React, Hook nào được dùng để thực thi side-effects như fetch API hoặc đăng ký sự kiện?',
        options: ['useState', 'useEffect', 'useMemo', 'useRef'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [1],
        explanation: 'useEffect được thiết kế để quản lý vòng đời và xử lý các side-effects trong Function Component.'
      },
      {
        stt: 4,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 20,
        prompt: 'Trong CSS Flexbox, thuộc tính nào dùng để căn chỉnh các phần tử con dọc theo trục chính (Main Axis)?',
        options: ['align-items', 'justify-content', 'align-content', 'flex-direction'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [1],
        explanation: 'justify-content căn chỉnh các phần tử theo Main Axis (ngang nếu row, dọc nếu column).'
      },
      {
        stt: 5,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 20,
        prompt: 'Phương thức Promise nào giải quyết ngay khi BẤT KỲ promise nào trong danh sách hoàn thành (fulfill)?',
        options: ['Promise.all', 'Promise.race', 'Promise.any', 'Promise.allSettled'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [2],
        explanation: 'Promise.any trả về giá trị của promise đầu tiên hoàn thành thành công (fulfilled).'
      },
      {
        stt: 6,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 20,
        prompt: 'Toán tử Spread (...) trong JavaScript được dùng cho mục đích nào sau đây?',
        options: ['So sánh giá trị tuyệt đối', 'Trải phẳng hoặc sao chép nông Array/Object', 'Ép kiểu chuỗi sang số', 'Đóng gói module'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [1],
        explanation: 'Spread operator (...) cho phép mở rộng các phần tử của array hoặc thuộc tính của object thành các đối số/phần tử riêng lẻ.'
      },
      {
        stt: 7,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 20,
        prompt: 'Giao thức nào cung cấp kênh giao tiếp hai chiều thời gian thực (Full-Duplex) liên tục qua 1 kết nối TCP?',
        options: ['HTTP 1.1', 'REST API', 'WebSocket', 'GraphQL'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [2],
        explanation: 'WebSocket thiết lập kết nối 2 chiều liên tục giữa client và server với độ trễ tối thiểu.'
      },
      {
        stt: 8,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 20,
        prompt: 'Mã trạng thái HTTP nào biểu thị "Unauthorized" (Yêu cầu xác thực tài khoản)?',
        options: ['400', '401', '403', '404'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [1],
        explanation: '401 Unauthorized yêu cầu người dùng phải xác thực danh tính (chưa đăng nhập hoặc token không hợp lệ).'
      },
      {
        stt: 9,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 20,
        prompt: 'Trong JavaScript, cơ chế nào cho phép hàm truy cập vào các biến từ phạm vi bên ngoài (Lexical Scope) ngay cả khi hàm ngoài đã thực thi xong?',
        options: ['Prototype', 'Closure', 'Hoisting', 'Currying'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [1],
        explanation: 'Closure là sự kết hợp giữa một hàm và môi trường từ vựng (lexical environment) nơi hàm đó được khai báo.'
      },
      {
        stt: 10,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 20,
        prompt: 'Virtual DOM trong React giúp tối ưu hiệu năng render nhờ thuật toán so sánh nào?',
        options: ['Dijkstra', 'Diffing Algorithm', 'Binary Search', 'A* Search'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [1],
        explanation: 'React sử dụng Diffing Algorithm với độ phức tạp O(n) để phát hiện phần tử thay đổi trên Virtual DOM và cập nhật tối thiểu vào Real DOM.'
      }
    ]
  },
  {
    id: 'pack_dsa',
    title: 'Đấu Trường Quiz: Cấu Trúc Dữ Liệu & Giải Thuật',
    code: 'QUIZ-DSA-201',
    description: 'Bộ câu hỏi thuật toán chọn lọc: Big-O, Stack/Queue, Cây nhị phân và Tìm kiếm.',
    category: 'Khoa học máy tính',
    badge: '5 Câu · 30s/câu',
    color: 'from-blue-600 to-indigo-600',
    questions: [
      {
        stt: 1,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 30,
        prompt: 'Độ phức tạp thời gian trung bình của thuật toán QuickSort là bao nhiêu?',
        options: ['O(n)', 'O(n log n)', 'O(n²)', 'O(log n)'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [1],
        explanation: 'QuickSort có độ phức tạp trung bình là O(n log n) dựa trên cơ chế chia để trị (Divide and Conquer).'
      },
      {
        stt: 2,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 30,
        prompt: 'Cấu trúc dữ liệu nào hoạt động theo nguyên tắc LIFO (Last In First Out)?',
        options: ['Queue', 'Stack', 'Array', 'Linked List'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [1],
        explanation: 'Stack (Ngăn xếp) hoạt động theo cơ chế LIFO - phần tử vào sau cùng sẽ được lấy ra đầu tiên.'
      },
      {
        stt: 3,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 30,
        prompt: 'Thuật toán tìm kiếm nhị phân (Binary Search) yêu cầu điều kiện tiên quyết nào của mảng?',
        options: ['Mảng chứa toàn số dương', 'Mảng đã được sắp xếp', 'Mảng không có phần tử trùng', 'Kích thước mảng là lũy thừa của 2'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [1],
        explanation: 'Binary Search bắt buộc dữ liệu phải được sắp xếp trước để có thể loại bỏ một nửa không gian tìm kiếm sau mỗi bước.'
      },
      {
        stt: 4,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 30,
        prompt: 'Trong Cây tìm kiếm nhị phân (BST), với mỗi node X, các node thuộc cây con bên trái luôn có giá trị như thế nào?',
        options: ['Lớn hơn X', 'Nhỏ hơn X', 'Bằng X', 'Ngẫu nhiên'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [1],
        explanation: 'Đặc trưng của BST: Cây con bên trái chứa các khóa nhỏ hơn nút gốc, cây con bên phải chứa các khóa lớn hơn.'
      },
      {
        stt: 5,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 30,
        prompt: 'Cấu trúc dữ liệu nào thường được dùng để cài đặt thuật toán duyệt đồ thị theo chiều rộng (BFS)?',
        options: ['Stack', 'Queue (Hàng đợi)', 'Bảng băm (Hash Table)', 'Đống nhị phân (Heap)'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [1],
        explanation: 'BFS sử dụng Hàng đợi (Queue) theo nguyên lý FIFO để thăm các đỉnh cùng mức trước khi sang mức kế tiếp.'
      }
    ]
  },
  {
    id: 'pack_ai_examguard',
    title: 'Đấu Trường Quiz: Trí Tuệ Nhân Tạo & Sinh Trắc Học ExamGuard',
    code: 'QUIZ-AI-301',
    description: 'Bộ câu hỏi về ArcFace, MiniFASNet Anti-Spoofing, YOLOv8 và Zero-Trust Security.',
    category: 'AI & An ninh mạng',
    badge: '5 Câu · 15s/câu',
    color: 'from-emerald-500 to-teal-600',
    questions: [
      {
        stt: 1,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 15,
        prompt: 'Mô hình ArcFace trong hệ thống ExamGuard AI trích xuất vector đặc trưng khuôn mặt có bao nhiêu chiều?',
        options: ['128 chiều', '256 chiều', '512 chiều', '1024 chiều'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [2],
        explanation: 'ArcFace chuẩn trích xuất vector nhúng đặc trưng khuôn mặt chuẩn hóa 512 chiều (512-D float32 vector).'
      },
      {
        stt: 2,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 15,
        prompt: 'Độ đo toán học nào được hệ thống sử dụng để so khớp độ tương đồng giữa 2 vector khuôn mặt?',
        options: ['Khoảng cách Manhattan', 'Cosine Similarity', 'Hamming Distance', 'Jaccard Index'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [1],
        explanation: 'Cosine Similarity so sánh góc giữa hai vector trên hình cầu đơn vị, đạt tối ưu cho bài toán nhận dạng khuôn mặt.'
      },
      {
        stt: 3,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 15,
        prompt: 'Mục tiêu chính của thuật toán Liveness Anti-Spoofing (MiniFASNet) là gì?',
        options: ['Nhận diện cảm xúc khuôn mặt', 'Chống gian lận bằng ảnh in, video phát lại hoặc mặt nạ giả', 'Đo tuổi tác thí sinh', 'Tự động chỉnh sáng webcam'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [1],
        explanation: 'MiniFASNet phân tích cấu trúc vật lý và phản xạ ánh sáng để phân biệt người thật đang ngồi trước máy với màn hình hoặc ảnh giả mạo.'
      },
      {
        stt: 4,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 15,
        prompt: 'Cơ chế STAFF_EXEMPTION trong ExamGuard AI hoạt động như thế nào khi phát hiện có 2 người trong khung hình?',
        options: ['Lập tức đình chỉ thi thí sinh', 'So khớp khuôn mặt người thứ 2 với danh sách Giám thị (Staff Whitelist) để không phạt nhầm', 'Tắt webcam của thí sinh', 'Trừ ngay 50 điểm uy tín'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [1],
        explanation: 'STAFF_EXEMPTION bảo vệ thí sinh khi giám thị đến bàn kiểm tra; AI nhận diện khuôn mặt giám thị và ghi nhận 0 điểm phạt.'
      },
      {
        stt: 5,
        type: 'MULTIPLE_CHOICE' as QuestionBlockType,
        score: 1.0,
        timeLimitSeconds: 15,
        prompt: 'Quy tắc Zero-Trust RULE-SEC-01 quy định điều gì đối với Giảng viên soạn đề thi?',
        options: ['Được tự do coi thi môn của mình', 'Bị hệ thống tự động loại khỏi danh sách cán bộ coi thi môn đó', 'Bắt buộc phải chấm bài thi trắc nghiệm', 'Được phép xem trước bài thi của sinh viên'],
        selectionMode: 'SINGLE' as const,
        correctAnswers: [1],
        explanation: 'RULE-SEC-01 cách ly hoàn toàn giữa khâu soạn đề và coi thi nhằm đảm bảo tính khách quan và bảo mật đề thi tối đa.'
      }
    ]
  }
];

export const FAST_QUIZ_TEXT_SAMPLE = `1. Trong JavaScript, kiểu dữ liệu trả về của biểu thức "typeof NaN" là gì?
A. number *
B. NaN
C. undefined
D. object
[20s] [Giải thích: Theo chuẩn ECMAScript, NaN được coi là giá trị số đặc biệt nên typeof NaN trả về "number".]

2. Hook nào trong React dùng để thực thi các tác vụ bất đồng bộ (side-effects) như gọi API?
A. useState
B. useEffect *
C. useMemo
D. useRef
[15s] [Giải thích: useEffect được thiết kế để xử lý vòng đời component và side-effects.]

3. Trong CSS Flexbox, thuộc tính nào căn giữa các phần tử con theo trục chính (Main Axis)?
A. align-items
B. justify-content *
C. flex-direction
D. align-content
[20s] [Giải thích: justify-content căn chỉnh vị trí các item theo trục chính.]

4. Giao thức mạng nào cung cấp kênh truyền hai chiều thời gian thực (Full-Duplex) liên tục?
A. HTTP 1.1
B. REST API
C. WebSocket *
D. GraphQL
[15s] [Giải thích: WebSocket duy trì kết nối hai chiều liên tục giữa client và server.]`;

interface EduTechExamBuilderProps {
  onClose: () => void;
  onSave: (paperData: {
    id?: string;
    title: string;
    code: string;
    duration: number;
    totalScore: number;
    courseId: string;
    coverUrl?: string;
    isQuizArena?: boolean;
    quizSettings?: { defaultTimePerQuestion: number; speedBonus: boolean };
    containsEmbeddedAnswers?: boolean;
    hideOriginalFileFromCandidate?: boolean;
    questions: BuilderQuestion[];
  }) => Promise<void>;
  courses: Array<{ _id: string; name: string; courseCode: string }>;
  initialId?: string;
  initialTitle?: string;
  initialCode?: string;
  initialDuration?: number;
  initialCourseId?: string;
  initialQuestions?: BuilderQuestion[];
  initialIsQuizArena?: boolean;
  initialContainsEmbeddedAnswers?: boolean;
  initialHideOriginalFile?: boolean;
  autoOpenQuizModal?: boolean;
  onOpenDualView?: () => void;
  onTriggerSnippingTool?: () => void;
}

export const EduTechExamBuilder: React.FC<EduTechExamBuilderProps> = ({
  onClose,
  onSave,
  courses: initialCourses = [],
  initialId,
  initialTitle = 'Đề Kiểm Tra Học Phần Mới',
  initialCode,
  initialDuration = 60,
  initialCourseId = '',
  initialQuestions = [],
  initialIsQuizArena = false,
  initialContainsEmbeddedAnswers = false,
  initialHideOriginalFile = false,
  autoOpenQuizModal = false,
  onOpenDualView,
  onTriggerSnippingTool
}) => {
  // Theme Studio (đồng bộ ThemeContext toàn hệ thống)
  const { isDark, toggleTheme } = useTheme();

  // Basic Info State
  const [title, setTitle] = useState(initialTitle);
  const [code, setCode] = useState(() => initialCode || `DE-${Date.now().toString().slice(-5)}`);
  const [duration, setDuration] = useState(initialDuration);
  const [coursesList, setCoursesList] = useState(initialCourses);
  const [courseId, setCourseId] = useState(initialCourseId || (initialCourses[0]?._id || ''));
  const [isSaving, setIsSaving] = useState(false);

  // Import validation & Topic mismatch states
  const [fileUploadError, setFileUploadError] = useState<string | null>(null);
  const [topicWarning, setTopicWarning] = useState<{
    isMismatch: boolean;
    detectedTopic?: string | null;
    selectedCourseName?: string | null;
    suggestedCourse?: { _id: string; name: string; courseCode: string } | null;
    reason?: string;
  } | null>(null);
  const [topicWarningConfirmed, setTopicWarningConfirmed] = useState<boolean>(false);
  const [containsEmbeddedAnswers, setContainsEmbeddedAnswers] = useState<boolean>(initialContainsEmbeddedAnswers);
  const [hideOriginalFile, setHideOriginalFile] = useState<boolean>(initialHideOriginalFile);

  // Canvas View Mode: 'SPLIT' (Đề gốc & Studio) | 'CANVAS_ONLY' (Chỉ Studio) | 'PAPER_ONLY' (Chỉ Đề gốc)
  const [canvasViewMode, setCanvasViewMode] = useState<'SPLIT' | 'CANVAS_ONLY' | 'PAPER_ONLY'>('SPLIT');
  const [zoomLevel, setZoomLevel] = useState<number>(100);

  // Right Docked Panel Active Tab: 'LAYERS' | 'PROPERTIES' | 'EXAM_INFO' | 'INSERT_TAB'
  const [activeRightTab, setActiveRightTab] = useState<'LAYERS' | 'PROPERTIES' | 'EXAM_INFO' | 'INSERT_TAB'>('LAYERS');

  // Selected Question ID (Layer Focus)
  const [selectedQuestionStt, setSelectedQuestionStt] = useState<number>(1);
  const [pendingTypeSwitch, setPendingTypeSwitch] = useState<QuestionBlockType | null>(null);

  // Video Guide Modal
  const [videoGuideModal, setVideoGuideModal] = useState<{ open: boolean; title: string; desc: string } | null>(null);

  // Audio simulator state
  const [isPlayingAudio, setIsPlayingAudio] = useState<boolean>(false);
  const [audioPlaysCount, setAudioPlaysCount] = useState<number>(0);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);

  // AI OCR Reconstruction Loading
  const [isAiReconstructing, setIsAiReconstructing] = useState<boolean>(false);
  const examFileInputRef = useRef<HTMLInputElement | null>(null);
  const imageUploadInputRef = useRef<HTMLInputElement | null>(null);
  const audioUploadInputRef = useRef<HTMLInputElement | null>(null);

  // Student Preview Modal State
  const [showStudentPreview, setShowStudentPreview] = useState<boolean>(false);
  const [previewDevice, setPreviewDevice] = useState<'DESKTOP' | 'MOBILE'>('DESKTOP');
  const [previewActiveStt, setPreviewActiveStt] = useState<number>(1);
  const [previewAnswers, setPreviewAnswers] = useState<Record<number, any>>({});

  // =========================================================================
  // ── MỚI: QUẢN LÝ CHẾ ĐỘ ĐẤU TRƯỜNG QUIZ ARENA GAMIFICATION ───────────────
  // =========================================================================
  const [isQuizArenaMode, setIsQuizArenaMode] = useState<boolean>(initialIsQuizArena || false);
  const [showQuizGeneratorModal, setShowQuizGeneratorModal] = useState<boolean>(autoOpenQuizModal || false);
  const [quizModalTab, setQuizModalTab] = useState<'AI_DOCUMENT' | 'PACKS' | 'PASTE_TEXT' | 'BLANK_BATCH'>('AI_DOCUMENT');
  const [rawQuizText, setRawQuizText] = useState<string>('');
  const [blankQuizCount, setBlankQuizCount] = useState<number>(10);
  const [blankQuizTime, setBlankQuizTime] = useState<number>(20);
  const [blankQuizScore, setBlankQuizScore] = useState<number>(1.0);

  // AI Tạo Quiz từ Tài liệu & RAG Cache (PDF/Slide/DOCX/TXT/Ảnh)
  const [aiDocFile, setAiDocFile] = useState<File | null>(null);
  const [aiSourceMode, setAiSourceMode] = useState<'UPLOAD' | 'KNOWLEDGE'>('UPLOAD');
  const [savedKnowledgeDocs, setSavedKnowledgeDocs] = useState<Array<{
    _id: string;
    fileHash: string;
    fileName: string;
    totalPages: number;
    indexedPagesCount: number;
    skippedPagesCount: number;
    chunksCount: number;
    suggestedTitle: string;
    suggestedSubject: string;
    documentSummary: string;
    updatedAt?: string;
  }>>([]);
  const [selectedKnowledgeId, setSelectedKnowledgeId] = useState<string>('');
  const [loadingKnowledgeDocs, setLoadingKnowledgeDocs] = useState<boolean>(false);
  const [aiPageRange, setAiPageRange] = useState<string>('');
  const [aiQuestionCount, setAiQuestionCount] = useState<number>(10);
  const [aiDifficulty, setAiDifficulty] = useState<'EASY' | 'MEDIUM' | 'HARD' | 'MIXED'>('MIXED');
  const [aiQuestionMode, setAiQuestionMode] = useState<'PURE_MCQ' | 'MIXED_QUIZ'>('PURE_MCQ');
  const [aiTimePerQuestion, setAiTimePerQuestion] = useState<number>(20);
  const [aiScorePerQuestion, setAiScorePerQuestion] = useState<number>(1.0);
  const [aiFocusTopic, setAiFocusTopic] = useState<string>('');
  const [aiImportStrategy, setAiImportStrategy] = useState<'REPLACE' | 'APPEND'>('REPLACE');
  const [isGeneratingAiQuiz, setIsGeneratingAiQuiz] = useState<boolean>(false);
  const [aiGenError, setAiGenError] = useState<string | null>(null);
  const [lastFailedUploadFile, setLastFailedUploadFile] = useState<File | null>(null);
  const [lastTokenStats, setLastTokenStats] = useState<{
    cacheHit: boolean;
    totalTokens: number;
    totalPdfPages: number;
    visionPagesSent: number;
    textPagesLocal: number;
    skippedPagesCount: number;
    chunksUsed: number;
    totalChunksStored: number;
    estimatedSavedPercent: number;
    modelUsed?: string;
  } | null>(null);
  const [lastScanPaperInfo, setLastScanPaperInfo] = useState<{ fileUrl: string; fileName: string } | null>(null);
  const [isExtractingScanAi, setIsExtractingScanAi] = useState<boolean>(false);
  const aiDocInputRef = useRef<HTMLInputElement | null>(null);

  const fetchKnowledgeDocuments = async () => {
    setLoadingKnowledgeDocs(true);
    try {
      const res = await apiClient.get('/exam/knowledge-documents', {
        params: courseId ? { courseId } : undefined
      });
      const list = Array.isArray(res.data?.data) ? res.data.data : [];
      setSavedKnowledgeDocs(list);
      if (list.length > 0 && !selectedKnowledgeId) {
        setSelectedKnowledgeId(list[0]._id);
      }
    } catch (_) {
      // Không chặn UI nếu kho RAG tạm trống
    } finally {
      setLoadingKnowledgeDocs(false);
    }
  };

  useEffect(() => {
    if (showQuizGeneratorModal && quizModalTab === 'AI_DOCUMENT') {
      fetchKnowledgeDocuments();
    }
  }, [showQuizGeneratorModal, quizModalTab]);

  // Trình Mô Phỏng Đấu Trường Live Quiz Simulator Preview States
  const [showQuizArenaPreview, setShowQuizArenaPreview] = useState<boolean>(false);
  const [previewQuizIndex, setPreviewQuizIndex] = useState<number>(0);
  const [previewQuizSelectedOpt, setPreviewQuizSelectedOpt] = useState<number | null>(null);
  const [previewBlankInput, setPreviewBlankInput] = useState<string>('');
  const [previewBlankCorrect, setPreviewBlankCorrect] = useState<boolean | null>(null);
  const [previewQuizRevealed, setPreviewQuizRevealed] = useState<boolean>(false);
  const [previewQuizTimer, setPreviewQuizTimer] = useState<number>(20);
  const [previewQuizScore, setPreviewQuizScore] = useState<number>(0);
  const [previewQuizStreak, setPreviewQuizStreak] = useState<number>(0);
  const [previewSoundMuted, setPreviewSoundMuted] = useState<boolean>(false);

  const { playQuizSound } = useQuizSound(!previewSoundMuted);

  // =========================================================================
  // ── MỚI: QUẢN LÝ TAB "THÊM VÀO ĐỀ" & CƠ CHẾ KÉO THẢ (DRAG & DROP) ────────
  // =========================================================================
  // =========================================================================
  // ── MỚI: QUẢN LÝ TAB "THÊM VÀO ĐỀ" & CƠ CHẾ KÉO THẢ (DRAG & DROP) ────────
  // =========================================================================
  const [isInsertDrawerOpen, setIsInsertDrawerOpen] = useState<boolean>(false);
  const [activeToolToInsert, setActiveToolToInsert] = useState<QuestionBlockType>('MULTIPLE_CHOICE');
  const [insertPosition, setInsertPosition] = useState<'END' | 'AFTER_CURRENT' | 'START'>('END');
  const [insertScore, setInsertScore] = useState<number>(1.0);
  const [insertUseTemplate, setInsertUseTemplate] = useState<boolean>(false);
  const [insertBatchCount, setInsertBatchCount] = useState<number>(1);

  // Drag and Drop States
  const [isCanvasDragOver, setIsCanvasDragOver] = useState<boolean>(false);
  const [draggedBlockType, setDraggedBlockType] = useState<QuestionBlockType | null>(null);
  const [draggedLayerIdx, setDraggedLayerIdx] = useState<number | null>(null);
  const [dropIndicatorLayerIdx, setDropIndicatorLayerIdx] = useState<number | null>(null);

  // Code runner test results state
  const [codeTestResults, setCodeTestResults] = useState<
    Record<
      number,
      {
        running: boolean;
        compilerUnavailable?: boolean;
        message?: string;
        results?: Array<{ input: string; expected: string; actual: string; passed: boolean; isHidden?: boolean }>;
      }
    >
  >({});

  // 1. Khởi tạo danh sách câu hỏi: Mặc định tạo 1 câu hỏi Trắc nghiệm khung trống chuẩn
  // (hoặc nạp initialQuestions nếu đang sửa đề có sẵn). Không tự động sinh 7 câu demo gây bất ngờ cho giảng viên!
  const [questions, setQuestions] = useState<BuilderQuestion[]>(() => {
    if (initialQuestions && initialQuestions.length > 0) {
      return initialQuestions.map((q, idx) => ({ ...q, stt: idx + 1 }));
    }
    return [
      BLOCK_CATALOG.MULTIPLE_CHOICE.createQuestion(1, 1.0, false)
    ];
  });

  // Tải danh sách môn học thật nếu prop courses trống
  useEffect(() => {
    if (!coursesList || coursesList.length === 0) {
      apiClient.get('/courses')
        .then(res => {
          const list = Array.isArray(res.data?.data) ? res.data.data : Array.isArray(res.data) ? res.data : [];
          if (list.length > 0) {
            setCoursesList(list);
            if (!courseId) setCourseId(list[0]._id);
          }
        })
        .catch(err => console.warn('Không thể tải danh sách môn học:', err));
    }
  }, []);

  const totalCalculatedScore = questions.reduce((sum, q) => sum + (Number(q.score) || 0), 0);
  const currentSelectedIdx = Math.max(0, questions.findIndex(q => q.stt === selectedQuestionStt));
  const currentSelectedQuestion = questions[currentSelectedIdx] || questions[0];

  // Helper lấy tên loại khối
  const getBlockName = (type: QuestionBlockType) => BLOCK_CATALOG[type]?.name || type;

  // =========================================================================
  // ── CORE ACTION: CHÈN KHỐI MỚI VÀO ĐỀ THI TẠI VỊ TRÍ CHỈ ĐỊNH ───────────
  // =========================================================================
  const handleInsertQuestion = (
    type: QuestionBlockType = activeToolToInsert,
    pos: 'END' | 'AFTER_CURRENT' | 'START' = insertPosition,
    scoreVal: number = insertScore,
    useTemplate: boolean = insertUseTemplate,
    count: number = insertBatchCount
  ) => {
    const catalogItem = BLOCK_CATALOG[type];
    let insertIdx = questions.length;

    if (pos === 'START') {
      insertIdx = 0;
    } else if (pos === 'AFTER_CURRENT') {
      insertIdx = Math.min(currentSelectedIdx + 1, questions.length);
    }

    const newQuestions: BuilderQuestion[] = [];
    for (let i = 0; i < count; i++) {
      newQuestions.push(catalogItem.createQuestion(insertIdx + i + 1, scoreVal, useTemplate));
    }

    const updated = [...questions];
    updated.splice(insertIdx, 0, ...newQuestions);

    // Đánh số lại thứ tự STT
    const reindexed = updated.map((q, idx) => ({ ...q, stt: idx + 1 }));
    setQuestions(reindexed);
    setSelectedQuestionStt(insertIdx + 1);
    setActiveRightTab('PROPERTIES');
    setIsInsertDrawerOpen(false);

    toast.success(
      count > 1
        ? `Đã thêm ${count} khối ${catalogItem.name} (${useTemplate ? 'Mẫu gợi ý' : 'Khung trống'})`
        : `Đã thêm Khối #${insertIdx + 1}: ${catalogItem.name} (${useTemplate ? 'Mẫu gợi ý' : 'Khung trống'})`
    );
  };

  // Nạp dữ liệu mẫu tham khảo cho câu hỏi hiện tại
  const handleFillSampleForCurrent = () => {
    if (!currentSelectedQuestion) return;
    const sample = BLOCK_CATALOG[currentSelectedQuestion.type].createQuestion(
      currentSelectedQuestion.stt,
      currentSelectedQuestion.score,
      true
    );
    setQuestions(prev => {
      const next = [...prev];
      next[currentSelectedIdx] = sample;
      return next;
    });
    toast.success(`Đã nạp nội dung mẫu tham khảo cho Khối #${currentSelectedQuestion.stt}!`);
  };

  // Xóa trắng toàn bộ nội dung của câu hỏi hiện tại (đưa về khung trống)
  const handleClearCurrentContent = () => {
    if (!currentSelectedQuestion) return;
    const blank = BLOCK_CATALOG[currentSelectedQuestion.type].createQuestion(
      currentSelectedQuestion.stt,
      currentSelectedQuestion.score,
      false
    );
    setQuestions(prev => {
      const next = [...prev];
      next[currentSelectedIdx] = blank;
      return next;
    });
    toast.success(`Đã làm trống nội dung Khối #${currentSelectedQuestion.stt}!`);
  };

  // Bắt đầu đề thi mới sạch 100% (Xóa tất cả về 1 câu hỏi trống)
  const handleClearAllToBlank = () => {
    setQuestions([BLOCK_CATALOG.MULTIPLE_CHOICE.createQuestion(1, 1.0, false)]);
    setSelectedQuestionStt(1);
    toast.success('Đã tạo đề thi mới dạng khung trống!');
  };

  // Nạp bộ đề mẫu minh họa 7 câu chuẩn các dạng
  const handleLoadDemoPaper = () => {
    setQuestions([
      BLOCK_CATALOG.MULTIPLE_CHOICE.createQuestion(1, 1.0, true),
      BLOCK_CATALOG.MULTIPLE_CHOICE.createQuestion(2, 1.0, true),
      BLOCK_CATALOG.GEOMETRY_CANVAS.createQuestion(3, 2.0, true),
      BLOCK_CATALOG.CODE_DEBUG.createQuestion(4, 1.5, true),
      BLOCK_CATALOG.FILL_IN_BLANK.createQuestion(5, 1.5, true),
      BLOCK_CATALOG.AUDIO_LISTENING.createQuestion(6, 1.5, true),
      BLOCK_CATALOG.CODING_PROBLEM.createQuestion(7, 2.0, true)
    ]);
    setSelectedQuestionStt(1);
    toast.success('Đã nạp bộ đề mẫu minh họa 7 câu chuẩn!');
  };

  // ── HANDLERS CHO CHẾ ĐỘ TẠO ĐỀ QUIZ ARENA ──
  const handleLoadPresetQuizPack = (pack: typeof PRESET_QUIZ_PACKS[0]) => {
    setTitle(pack.title);
    setCode(pack.code);
    setQuestions(pack.questions.map((q, idx) => ({ ...q, stt: idx + 1 })));
    setIsQuizArenaMode(true);
    setSelectedQuestionStt(1);
    setShowQuizGeneratorModal(false);
    toast.success(`Đã nạp gói "${pack.title}" (${pack.questions.length} câu)!`);
  };

  const handleGenerateBlankQuiz = (count: number, timeSec: number = 20, scoreVal: number = 1.0) => {
    const newQs: BuilderQuestion[] = [];
    for (let i = 1; i <= count; i++) {
      newQs.push({
        stt: i,
        type: 'MULTIPLE_CHOICE',
        score: scoreVal,
        timeLimitSeconds: timeSec,
        prompt: `Câu hỏi số ${i}: Nhập nội dung câu hỏi trắc nghiệm Quiz tại đây...`,
        options: [
          `Phương án A (Đỏ ▲)`,
          `Phương án B (Xanh ◆)`,
          `Phương án C (Vàng ●)`,
          `Phương án D (Lá ■)`
        ],
        selectionMode: 'SINGLE',
        correctAnswers: [0],
        explanation: `Lời giải thích chi tiết cho câu hỏi số ${i}.`
      });
    }
    setQuestions(newQs);
    setIsQuizArenaMode(true);
    setSelectedQuestionStt(1);
    setShowQuizGeneratorModal(false);
    toast.success(`Đã tạo ${count} câu hỏi khung trống (${timeSec}s/câu)!`);
  };

  const handleParseQuizFromText = (raw: string) => {
    if (!raw || !raw.trim()) {
      toast.error('Vui lòng dán nội dung văn bản câu hỏi!');
      return;
    }

    try {
      const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const parsedQuestions: BuilderQuestion[] = [];
      let currentQ: {
        prompt: string;
        options: string[];
        correctAnswers: number[];
        timeLimitSeconds: number;
        explanation: string;
      } | null = null;

      const finishQuestion = () => {
        if (currentQ && currentQ.prompt && currentQ.options.length >= 2) {
          parsedQuestions.push({
            stt: parsedQuestions.length + 1,
            type: 'MULTIPLE_CHOICE',
            score: 1.0,
            prompt: currentQ.prompt,
            options: currentQ.options,
            selectionMode: currentQ.correctAnswers.length > 1 ? 'MULTIPLE' : 'SINGLE',
            correctAnswers: currentQ.correctAnswers.length > 0 ? currentQ.correctAnswers : [0],
            timeLimitSeconds: currentQ.timeLimitSeconds || 20,
            explanation: currentQ.explanation || ''
          });
        }
      };

      for (const line of lines) {
        // Bắt đầu câu hỏi mới: "Câu 1:", "1.", "1/", "1:"
        const qMatch = line.match(/^(?:Câu\s*\d+[:.]?|\d+[\.:\/\)])\s*(.+)/i);
        if (qMatch) {
          finishQuestion();
          let pText = qMatch[1].trim();
          let qTime = 20;

          // Kiểm tra tag thời gian: [15s], [20s], [thời gian: 30s]
          const timeMatch = pText.match(/\[(?:thời\s*gian\s*:\s*)?(\d+)\s*s?\]/i);
          if (timeMatch) {
            qTime = parseInt(timeMatch[1], 10) || 20;
            pText = pText.replace(timeMatch[0], '').trim();
          }

          currentQ = {
            prompt: pText,
            options: [],
            correctAnswers: [],
            timeLimitSeconds: qTime,
            explanation: ''
          };
          continue;
        }

        // Phương án: "A.", "B.", "A)", "A -",...
        const optMatch = line.match(/^([A-Fa-f])[\.:\-\)]\s*(.+)/);
        if (optMatch && currentQ) {
          const optLetter = optMatch[1].toUpperCase();
          let optText = optMatch[2].trim();
          const optIdx = optLetter.charCodeAt(0) - 65;

          // Dấu sao * hoặc [đúng] ở cuối
          let isCorrect = false;
          if (optText.endsWith('*')) {
            isCorrect = true;
            optText = optText.slice(0, -1).trim();
          } else if (/\(?đúng\)?/i.test(optText) || /\[đúng\]/i.test(optText)) {
            isCorrect = true;
            optText = optText.replace(/\(?đúng\)?/gi, '').replace(/\[đúng\]/gi, '').trim();
          }

          currentQ.options.push(optText);
          if (isCorrect) {
            currentQ.correctAnswers.push(optIdx);
          }
          continue;
        }

        // Tag giải thích: [Giải thích: ...] hoặc Giải thích: ...
        const expMatch = line.match(/^(?:\[?\s*Giải\s*thích\s*:\s*(.+)\]?)/i);
        if (expMatch && currentQ) {
          let expText = expMatch[1].replace(/\]$/, '').trim();
          currentQ.explanation = expText;
          continue;
        }

        // Dòng đáp án riêng: "Đáp án: B" hoặc "[Đáp án: A, C]"
        const ansMatch = line.match(/^(?:\[?\s*Đáp\s*án\s*:\s*([A-Fa-f,\s]+)\]?)/i);
        if (ansMatch && currentQ) {
          const letters = ansMatch[1].toUpperCase().split(/[,\s]+/).filter(Boolean);
          currentQ.correctAnswers = letters.map(l => l.charCodeAt(0) - 65);
          continue;
        }

        // Text nối tiếp của prompt
        if (currentQ && currentQ.options.length === 0) {
          currentQ.prompt += ' ' + line;
        }
      }

      finishQuestion();

      if (parsedQuestions.length === 0) {
        toast.error('Không nhận diện được câu hỏi nào! Vui lòng kiểm tra lại định dạng (ví dụ: Câu 1: ... A. ... B. ...*)');
        return;
      }

      setQuestions(parsedQuestions);
      setIsQuizArenaMode(true);
      setSelectedQuestionStt(1);
      setShowQuizGeneratorModal(false);
      toast.success(`Đã nạp ${parsedQuestions.length} câu hỏi!`);
    } catch (err: any) {
      toast.error('Nội dung văn bản chưa đúng định dạng câu hỏi. Vui lòng kiểm tra lại.');
    }
  };

  // Sinh bộ câu hỏi Quiz từ tài liệu bài giảng hoặc kho RAG bằng Gemini AI
  const handleGenerateQuizWithAi = async () => {
    const isUsingKnowledge = aiSourceMode === 'KNOWLEDGE';
    if (!isUsingKnowledge && !aiDocFile) {
      toast.error('Vui lòng chọn tệp tài liệu (PDF, Word, TXT hoặc Ảnh)!');
      return;
    }
    if (isUsingKnowledge && !selectedKnowledgeId) {
      toast.error('Vui lòng chọn một tài liệu đã nạp từ Kho RAG!');
      return;
    }

    const selectedKnowledgeDoc = savedKnowledgeDocs.find((d) => d._id === selectedKnowledgeId);
    const displayDocName = isUsingKnowledge
      ? selectedKnowledgeDoc?.fileName || 'Kho tài liệu RAG'
      : aiDocFile?.name || 'tài liệu';

    setIsGeneratingAiQuiz(true);
    setAiGenError(null);
    const toastId = toast.loading(
      isUsingKnowledge
        ? `Đang truy xuất RAG từ "${displayDocName}" và tạo ${aiQuestionCount} câu hỏi...`
        : `AI đang tối ưu & đọc "${displayDocName}" để tạo ${aiQuestionCount} câu hỏi...`
    );

    try {
      const existingPrompts =
        aiImportStrategy === 'APPEND'
          ? questions.map((q) => q.prompt?.trim()).filter(Boolean)
          : [];

      let res: any;
      if (isUsingKnowledge) {
        res = await apiClient.post(
          '/exam/generate-quiz-from-document',
          {
            knowledgeId: selectedKnowledgeId,
            pageRange: aiPageRange.trim(),
            questionCount: aiQuestionCount,
            difficulty: aiDifficulty,
            questionMode: aiQuestionMode,
            secondsPerQuestion: aiTimePerQuestion,
            scorePerQuestion: aiScorePerQuestion,
            focusTopic: aiFocusTopic.trim(),
            existingPrompts,
            courseId: courseId || undefined
          },
          { timeout: 180000 }
        );
      } else {
        const formData = new FormData();
        formData.append('file', aiDocFile!);
        formData.append('questionCount', String(aiQuestionCount));
        formData.append('difficulty', aiDifficulty);
        formData.append('questionMode', aiQuestionMode);
        formData.append('secondsPerQuestion', String(aiTimePerQuestion));
        formData.append('scorePerQuestion', String(aiScorePerQuestion));
        if (aiPageRange.trim()) formData.append('pageRange', aiPageRange.trim());
        if (aiFocusTopic.trim()) formData.append('focusTopic', aiFocusTopic.trim());
        if (existingPrompts.length > 0) {
          formData.append('existingPrompts', JSON.stringify(existingPrompts));
        }
        if (courseId) formData.append('courseId', courseId);

        res = await apiClient.post('/exam/generate-quiz-from-document', formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
          timeout: 180000
        });
      }

      const d = res.data?.data;
      if (!res.data?.success || !Array.isArray(d?.questions) || d.questions.length === 0) {
        throw new Error(res.data?.message || 'AI không tạo được câu hỏi hợp lệ từ tài liệu này.');
      }

      const mappedQuestions: BuilderQuestion[] = d.questions.map((gq: any, idx: number) => ({
        stt: idx + 1,
        type: (gq.type || 'MULTIPLE_CHOICE') as QuestionBlockType,
        score: Number(gq.score) || aiScorePerQuestion,
        timeLimitSeconds: Number(gq.timeLimitSeconds) || aiTimePerQuestion,
        prompt: gq.prompt || gq.content || `Câu hỏi ${idx + 1}`,
        options: Array.isArray(gq.options) ? gq.options : [],
        selectionMode: gq.selectionMode === 'MULTIPLE' ? 'MULTIPLE' : 'SINGLE',
        correctAnswers: Array.isArray(gq.correctAnswers) ? gq.correctAnswers : [],
        explanation: gq.explanation || '',
        difficulty: (['EASY', 'MEDIUM', 'HARD'].includes(String(gq.difficulty || '').toUpperCase())
          ? String(gq.difficulty).toUpperCase()
          : aiDifficulty !== 'MIXED'
          ? aiDifficulty
          : 'MEDIUM') as 'EASY' | 'MEDIUM' | 'HARD',
        chapter: typeof gq.chapter === 'string' ? gq.chapter : (aiFocusTopic.trim() || ''),
        tags: Array.isArray(gq.tags) ? gq.tags : [],
        blankTemplate: gq.blankTemplate || '',
        blankAnswers: Array.isArray(gq.blankAnswers) ? gq.blankAnswers : [],
        gradingGuide: gq.gradingGuide || '',
        minWords: gq.type === 'ESSAY' ? Number(gq.minWords) || 50 : 0,
        submissionMethod: gq.type === 'ESSAY' ? 'TEXT_EDITOR' : undefined
      }));

      if (aiImportStrategy === 'APPEND') {
        setQuestions(prev => {
          const isSingleBlankDefault =
            prev.length === 1 &&
            !prev[0].prompt?.trim() &&
            (prev[0].options || []).every((o) => !String(o || '').trim());
          const base = isSingleBlankDefault ? [] : prev;
          return [...base, ...mappedQuestions].map((q, idx) => ({ ...q, stt: idx + 1 }));
        });
      } else {
        setQuestions(mappedQuestions);
      }

      if (aiQuestionMode === 'PURE_MCQ') {
        setIsQuizArenaMode(true);
      }

      if (
        d.suggestedTitle &&
        (!title.trim() || title.trim() === 'Đề Kiểm Tra Học Phần Mới')
      ) {
        setTitle(d.suggestedTitle);
      }

      if (d.tokenUsage) {
        setLastTokenStats({
          ...d.tokenUsage,
          modelUsed: d.modelUsed
        });
      }

      setFileUploadError(null);
      setLastFailedUploadFile(null);
      setLastScanPaperInfo(null);
      setSelectedQuestionStt(1);
      setShowQuizGeneratorModal(false);
      fetchKnowledgeDocuments();

      const savedMsg = d.tokenUsage?.cacheHit
        ? `RAG Cache Hit — Tiết kiệm ~${d.tokenUsage.estimatedSavedPercent}% token (${d.tokenUsage.totalTokens} tokens)`
        : `Tiết kiệm ~${d.tokenUsage?.estimatedSavedPercent || 0}% token (${d.tokenUsage?.totalTokens || 0} tokens)`;

      toast.success(
        `Đã tạo ${mappedQuestions.length} câu hỏi (${d.modelUsed || 'Gemini AI'}) • ${savedMsg}`,
        { id: toastId, duration: 6000 }
      );
    } catch (err: any) {
      const errMsg =
        err.response?.data?.message ||
        err.message ||
        'Không thể tạo câu hỏi bằng AI từ tài liệu này.';
      setAiGenError(errMsg);
      toast.error(errMsg, { id: toastId, duration: 6000 });
    } finally {
      setIsGeneratingAiQuiz(false);
    }
  };

  // Bóc tách đề thi PDF scan / ảnh bằng AI (có cache SHA-256)
  const handleExtractScanPaperWithAi = async () => {
    if (!lastScanPaperInfo?.fileUrl) return;
    setIsExtractingScanAi(true);
    const toastId = toast.loading(`AI đang OCR & bóc tách câu hỏi từ đề Scan "${lastScanPaperInfo.fileName}"...`);

    try {
      const res = await apiClient.post(
        '/exam/extract-scan-paper',
        {
          fileUrl: lastScanPaperInfo.fileUrl,
          fileName: lastScanPaperInfo.fileName
        },
        { timeout: 180000 }
      );

      const d = res.data?.data;
      const parsed = d?.parsed;
      if (!res.data?.success || !Array.isArray(parsed?.questions) || parsed.questions.length === 0) {
        throw new Error(res.data?.message || 'Không nhận diện được câu hỏi nào từ đề thi scan này.');
      }

      const newBuilderList: BuilderQuestion[] = parsed.questions.map((pq: any, i: number) => ({
        stt: i + 1,
        type: pq.type === 'ESSAY' ? 'ESSAY' : 'MULTIPLE_CHOICE',
        score: pq.score || (pq.type === 'ESSAY' ? 1.5 : 0.5),
        prompt: pq.content || pq.prompt || `Câu hỏi ${i + 1}`,
        options: pq.type === 'ESSAY' ? [] : (pq.options && pq.options.length > 0 ? pq.options : ['A', 'B', 'C', 'D']),
        correctAnswers: pq.correctAnswers && pq.correctAnswers.length > 0 ? pq.correctAnswers : [0],
        selectionMode: pq.selectionMode || 'SINGLE',
        explanation: pq.explanation || '',
        gradingGuide: pq.gradingGuide || '',
        minWords: pq.minWords || (pq.type === 'ESSAY' ? 50 : 0)
      }));

      if (parsed.metadata?.title && (!title.trim() || title.trim() === 'Đề Kiểm Tra Học Phần Mới')) {
        setTitle(parsed.metadata.title);
      }
      if (parsed.metadata?.code) {
        setCode(String(parsed.metadata.code).trim());
      }
      if (parsed.metadata?.duration && parsed.metadata.duration > 0) {
        setDuration(parsed.metadata.duration);
      }

      setQuestions(newBuilderList);
      setSelectedQuestionStt(1);
      setLastScanPaperInfo(null);
      toast.success(
        d.tokenUsage?.cacheHit
          ? `Đã khôi phục ${newBuilderList.length} câu từ Cache đề Scan (0 token)!`
          : `Đã bóc tách ${newBuilderList.length} câu từ đề Scan (${d.tokenUsage?.totalTokens || 0} tokens)!`,
        { id: toastId, duration: 5000 }
      );
    } catch (err: any) {
      toast.error(err.response?.data?.message || err.message || 'Lỗi khi bóc tách đề scan bằng AI', {
        id: toastId,
        duration: 6000
      });
    } finally {
      setIsExtractingScanAi(false);
    }
  };

  // Mở trình mô phỏng Quiz Arena Live Simulator
  const handleOpenQuizSimulator = (startIdx: number = 0) => {
    const targetIdx = Math.min(Math.max(0, startIdx), questions.length - 1);
    const targetQ = questions[targetIdx] || questions[0];
    setPreviewQuizIndex(targetIdx);
    setPreviewQuizSelectedOpt(null);
    setPreviewBlankInput('');
    setPreviewBlankCorrect(null);
    setPreviewQuizRevealed(false);
    setPreviewQuizTimer(targetQ?.timeLimitSeconds || 20);
    setPreviewQuizScore(0);
    setPreviewQuizStreak(0);
    setShowQuizArenaPreview(true);
  };

  const handleNextQuizSimulatorQuestion = () => {
    if (previewQuizIndex < questions.length - 1) {
      const nextIdx = previewQuizIndex + 1;
      const nextQ = questions[nextIdx];
      setPreviewQuizIndex(nextIdx);
      setPreviewQuizSelectedOpt(null);
      setPreviewBlankInput('');
      setPreviewBlankCorrect(null);
      setPreviewQuizRevealed(false);
      setPreviewQuizTimer(nextQ?.timeLimitSeconds || 20);
    } else {
      playQuizSound('fanfare');
      toast.success('Đã hoàn thành bộ câu hỏi đấu trường!');
    }
  };

  const handleSubmitQuizSimulatorBlank = () => {
    if (previewQuizRevealed) return;
    const currentQ = questions[previewQuizIndex];
    if (!currentQ) return;
    const typed = previewBlankInput.trim().toLowerCase();
    const accepted = (currentQ.blankAnswers || [])
      .map((a) => String(a || '').trim().toLowerCase())
      .filter(Boolean);
    const isCorrect = Boolean(typed) && accepted.includes(typed);
    const totalTime = currentQ.timeLimitSeconds || 20;

    setPreviewBlankCorrect(isCorrect);
    setPreviewQuizRevealed(true);

    if (isCorrect) {
      const basePoints = 500;
      const speedBonus = Math.round(500 * (previewQuizTimer / totalTime));
      const newStreak = previewQuizStreak + 1;
      setPreviewQuizStreak(newStreak);
      const points = basePoints + speedBonus + (newStreak * 50);
      setPreviewQuizScore(prev => prev + points);
      if (newStreak >= 3) {
        playQuizSound('streak');
      } else {
        playQuizSound('correct');
      }
    } else {
      setPreviewQuizStreak(0);
      playQuizSound('wrong');
    }
  };

  const handleSelectQuizSimulatorAnswer = (optIdx: number) => {
    if (previewQuizRevealed) return;
    const currentQ = questions[previewQuizIndex];
    if (!currentQ) return;

    setPreviewQuizSelectedOpt(optIdx);
    setPreviewQuizRevealed(true);

    const isCorrect = currentQ.correctAnswers?.includes(optIdx);
    const totalTime = currentQ.timeLimitSeconds || 20;

    if (isCorrect) {
      const basePoints = 500;
      const speedBonus = Math.round(500 * (previewQuizTimer / totalTime));
      const newStreak = previewQuizStreak + 1;
      setPreviewQuizStreak(newStreak);
      const points = basePoints + speedBonus + (newStreak * 50);
      setPreviewQuizScore(prev => prev + points);

      if (newStreak >= 3) {
        playQuizSound('streak');
      } else {
        playQuizSound('correct');
      }
    } else {
      setPreviewQuizStreak(0);
      playQuizSound('wrong');
    }
  };

  // Countdown timer cho Live Quiz Simulator
  useEffect(() => {
    let timerId: any = null;
    if (showQuizArenaPreview && !previewQuizRevealed && previewQuizTimer > 0) {
      timerId = setInterval(() => {
        setPreviewQuizTimer((prev) => {
          if (prev <= 1) {
            clearInterval(timerId);
            setPreviewQuizRevealed(true);
            playQuizSound('wrong');
            return 0;
          }
          if (prev <= 6 && !previewSoundMuted) {
            playQuizSound('tick');
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => {
      if (timerId) clearInterval(timerId);
    };
  }, [showQuizArenaPreview, previewQuizRevealed, previewQuizTimer, previewSoundMuted]);

  // Thêm phương án trắc nghiệm (Tối đa 6 phương án A-F)
  const handleAddOption = (questionIdx: number) => {
    setQuestions(prev => {
      const next = [...prev];
      const q = next[questionIdx];
      if (q && q.options && q.options.length < 6) {
        next[questionIdx] = {
          ...q,
          options: [...q.options, '']
        };
        toast.success(`Đã thêm Phương án ${String.fromCharCode(65 + q.options.length)}`);
      } else {
        toast.error('Tối đa 6 phương án (A-F)!');
      }
      return next;
    });
  };

  // Xóa phương án trắc nghiệm (Tối thiểu 2 phương án)
  const handleRemoveOption = (questionIdx: number, optIdx: number) => {
    setQuestions(prev => {
      const next = [...prev];
      const q = next[questionIdx];
      if (q && q.options && q.options.length > 2) {
        const newOpts = q.options.filter((_, i) => i !== optIdx);
        const newAnswers = (q.correctAnswers || [])
          .filter(ans => ans !== optIdx)
          .map(ans => (ans > optIdx ? ans - 1 : ans));
        next[questionIdx] = {
          ...q,
          options: newOpts,
          correctAnswers: newAnswers.length > 0 ? newAnswers : [0]
        };
        toast.success('Đã xóa phương án');
      } else {
        toast.error('Câu trắc nghiệm cần tối thiểu 2 phương án!');
      }
      return next;
    });
  };

  // Click vào thanh công cụ bên trái:
  const handleSelectToolFromPalette = (type: QuestionBlockType) => {
    setActiveToolToInsert(type);
    setInsertScore(BLOCK_CATALOG[type].defaultScore);
    setIsInsertDrawerOpen(true);
  };

  // Kéo & Thả (Drag and Drop): Reorder câu hỏi trong bảng Layers
  const handleDropReorderLayer = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    const nextList = [...questions];
    const [movedItem] = nextList.splice(fromIdx, 1);
    nextList.splice(toIdx, 0, movedItem);

    const reindexed = nextList.map((q, idx) => ({ ...q, stt: idx + 1 }));
    setQuestions(reindexed);
    setSelectedQuestionStt(toIdx + 1);
    toast.success(`Đã di chuyển Khối #${fromIdx + 1} sang vị trí #${toIdx + 1}`);
  };

  // Nhân bản câu hỏi
  const handleDuplicateQuestion = (index: number) => {
    const source = questions[index];
    const nextStt = questions.length + 1;
    const cloned: BuilderQuestion = {
      ...source,
      stt: nextStt,
      prompt: `${source.prompt} (Bản sao)`
    };
    setQuestions(prev => [...prev, cloned]);
    setSelectedQuestionStt(nextStt);
    toast.success(`Đã nhân bản Khối #${source.stt} thành Khối #${nextStt}`);
  };

  // Xóa câu hỏi
  const handleDeleteQuestion = (idx: number) => {
    if (questions.length <= 1) {
      toast.error('Đề thi phải có ít nhất 1 câu hỏi!');
      return;
    }
    const nextList = questions.filter((_, i) => i !== idx).map((q, i) => ({ ...q, stt: i + 1 }));
    setQuestions(nextList);
    setSelectedQuestionStt(Math.min(selectedQuestionStt, nextList.length));
    toast.success('Đã xóa khối câu hỏi');
  };

  // Toggle đáp án trắc nghiệm (Hỗ trợ cả SINGLE lẫn MULTIPLE theo Blueprint Section 18.2)
  const handleToggleAnswer = (questionIdx: number, optIdx: number) => {
    setQuestions(prev => {
      const next = [...prev];
      const q = next[questionIdx];
      if (!q) return next;
      if (q.selectionMode === 'MULTIPLE') {
        const currentAnswers = q.correctAnswers || [];
        const exists = currentAnswers.includes(optIdx);
        const updated = exists
          ? currentAnswers.filter(a => a !== optIdx)
          : [...currentAnswers, optIdx].sort((a, b) => a - b);
        next[questionIdx] = {
          ...q,
          correctAnswers: updated.length > 0 ? updated : [optIdx]
        };
      } else {
        next[questionIdx] = {
          ...q,
          correctAnswers: [optIdx]
        };
      }
      return next;
    });
  };

  // =========================================================================
  // ── NGHIỆP VỤ API THẬT: TẢI FILE ĐỀ THI & TÁCH ĐÁP ÁN / KIỂM TRA CHỦ ĐỀ ──
  // =========================================================================
  const handleUploadExamDocument = async (file: File) => {
    setIsAiReconstructing(true);
    setFileUploadError(null);
    setLastFailedUploadFile(null);
    setLastScanPaperInfo(null);
    const toastId = toast.loading(`Đang đọc cấu trúc và bóc tách câu hỏi từ "${file.name}"...`);

    try {
      const formData = new FormData();
      formData.append('file', file);
      if (courseId) formData.append('courseId', courseId);

      const res = await apiClient.post('/exam/upload-paper-file', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      const d = res.data?.data;
      if (res.data?.success && d) {
        const parsed = d.parsed;
        if (d.containsEmbeddedAnswers) {
          setContainsEmbeddedAnswers(true);
          setHideOriginalFile(true);
        } else {
          setContainsEmbeddedAnswers(false);
          setHideOriginalFile(false);
        }

        if (d.topicCheck?.isMismatch) {
          setTopicWarning(d.topicCheck);
          setTopicWarningConfirmed(false);
        } else {
          setTopicWarning(null);
          setTopicWarningConfirmed(false);
        }

        if (parsed?.metadata) {
          if (parsed.metadata.code) {
            const c = String(parsed.metadata.code).trim();
            setCode(c.length <= 3 ? `DE-${c}` : c);
          }
          if (parsed.metadata.duration && parsed.metadata.duration > 0) {
            setDuration(parsed.metadata.duration);
          }
          if (parsed.metadata.title) {
            setTitle(parsed.metadata.title);
          }
        }

        if (parsed?.questions?.length > 0) {
          let newBuilderList: BuilderQuestion[] = parsed.questions.map((pq: any, i: number) => ({
            stt: pq.stt || i + 1,
            type: pq.type === 'ESSAY' ? 'ESSAY' : 'MULTIPLE_CHOICE',
            score: pq.score || (pq.type === 'ESSAY' ? 1.5 : 0.5),
            prompt: pq.content || pq.prompt || `Câu hỏi ${i + 1}`,
            imageUrl: pq.image || pq.imageUrl || undefined,
            options: pq.type === 'ESSAY' ? [] : (pq.options && pq.options.length > 0 ? pq.options : ['A', 'B', 'C', 'D']),
            correctAnswers: pq.correctAnswers && pq.correctAnswers.length > 0 ? pq.correctAnswers : [0],
            selectionMode: pq.selectionMode || 'SINGLE',
            explanation: pq.explanation || '',
            gradingGuide: pq.gradingGuide || '',
            minWords: pq.minWords || (pq.type === 'ESSAY' ? 50 : 0)
          }));

          // Tự động cắt & gắn hình vẽ / sơ đồ mạch từ trang PDF (hỗ trợ cả ảnh nhúng lẫn vector)
          let extractedDiagramCount = newBuilderList.filter((q) => Boolean(q.imageUrl)).length;
          if (file.name.toLowerCase().endsWith('.pdf')) {
            const pdfImgMap = await extractQuestionImagesFromPdf(file, newBuilderList, {
              stopAtFirstHet: true
            });
            if (pdfImgMap.size > 0) {
              newBuilderList = newBuilderList.map((q) => {
                const foundUrl = pdfImgMap.get(q.stt);
                return foundUrl && !q.imageUrl ? { ...q, imageUrl: foundUrl } : q;
              });
              extractedDiagramCount = newBuilderList.filter((q) => Boolean(q.imageUrl)).length;
            }
          }

          setQuestions(newBuilderList.map((q, idx) => ({ ...q, stt: idx + 1 })));
          setSelectedQuestionStt(1);
          const diagramSuffix =
            extractedDiagramCount > 0 ? ` (tự động trích xuất ${extractedDiagramCount} hình vẽ/sơ đồ)` : '';
          toast.success(
            d.containsEmbeddedAnswers
              ? `Đã bóc tách ${newBuilderList.length} câu hỏi${diagramSuffix}, tách sạch lời giải & tự động khóa file gốc!`
              : `Đã bóc tách thành công ${newBuilderList.length} câu hỏi từ tệp${diagramSuffix}!`,
            { id: toastId, duration: 5000 }
          );
        } else if (parsed?.isScanOrImage) {
          if (d.fileUrl) {
            setLastScanPaperInfo({ fileUrl: d.fileUrl, fileName: file.name });
          }
          toast.success(`Đã nạp tệp ảnh/PDF scan "${file.name}". Bạn có thể bấm nút AI để bóc tách câu hỏi tự động!`, { id: toastId, duration: 5000 });
        } else {
          toast.success(`Đã nạp tệp đề "${file.name}" thành công!`, { id: toastId });
        }
      }
    } catch (err: any) {
      console.error('Lỗi phân tích file đề thi:', err);
      const errCode = err.response?.data?.code;
      const errMsg = err.response?.data?.message || err.message || 'Lỗi khi trích xuất file đề thi';
      setFileUploadError(errMsg);
      if (err.response?.status === 422 || errCode === 'NOT_EXAM' || errCode === 'LECTURE_OR_DOC') {
        setLastFailedUploadFile(file);
      }
      toast.error(errMsg, { id: toastId, duration: 6000 });
    } finally {
      setIsAiReconstructing(false);
    }
  };

  // Nghiệp vụ tải ảnh minh họa lên Server (fallback Base64 nếu cần)
  const handleImageUploadLocal = async (file: File) => {
    const toastId = toast.loading('Đang tải ảnh lên máy chủ...');
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiClient.post('/exam/upload-question-media', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      const uploadedUrl = res.data?.data?.url;
      if (uploadedUrl) {
        setQuestions(prev => {
          const next = [...prev];
          next[currentSelectedIdx] = { ...next[currentSelectedIdx], imageUrl: uploadedUrl };
          return next;
        });
        toast.success('Đã tải ảnh minh họa lên máy chủ thành công!', { id: toastId });
        return;
      }
    } catch (_) {}

    const reader = new FileReader();
    reader.onload = (e) => {
      const dataUrl = e.target?.result as string;
      setQuestions(prev => {
        const next = [...prev];
        next[currentSelectedIdx] = { ...next[currentSelectedIdx], imageUrl: dataUrl };
        return next;
      });
      toast.success('Đã nạp ảnh minh họa thành công!', { id: toastId });
    };
    reader.readAsDataURL(file);
  };

  // Nghiệp vụ tải tệp nguyên liệu / tài liệu đề bài riêng cho từng câu hỏi (VD: logo.png, data.xlsx, starter.sql, template.pptx)
  const [isUploadingAttachment, setIsUploadingAttachment] = useState(false);
  const handleQuestionAttachmentUpload = async (file: File) => {
    if (file.size === 0) {
      toast.error('Tệp rỗng (0 byte), vui lòng chọn tệp hợp lệ!');
      return;
    }
    if (file.size > 50 * 1024 * 1024) {
      toast.error('Tệp nguyên liệu vượt quá giới hạn 50 MB!');
      return;
    }
    const toastId = toast.loading(`Đang tải tệp nguyên liệu "${file.name}"...`);
    setIsUploadingAttachment(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiClient.post('/exam/upload-question-attachment', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      const d = res.data?.data;
      if (d?.fileUrl) {
        setQuestions(prev => {
          const next = [...prev];
          const curAtts = Array.isArray(next[currentSelectedIdx].attachments)
            ? [...next[currentSelectedIdx].attachments!]
            : [];
          next[currentSelectedIdx] = {
            ...next[currentSelectedIdx],
            attachments: [
              ...curAtts,
              {
                fileName: d.fileName || file.name,
                fileUrl: d.fileUrl,
                fileSize: d.fileSize || file.size,
                mimeType: d.mimeType || file.type
              }
            ]
          };
          return next;
        });
        toast.success(`Đã đính kèm tài liệu "${d.fileName || file.name}" cho câu ${currentSelectedIdx + 1}!`, { id: toastId });
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Không thể tải tệp nguyên liệu lúc này.', { id: toastId });
    } finally {
      setIsUploadingAttachment(false);
    }
  };

  const handleRemoveQuestionAttachment = (attIdx: number) => {
    setQuestions(prev => {
      const next = [...prev];
      const curAtts = Array.isArray(next[currentSelectedIdx].attachments)
        ? next[currentSelectedIdx].attachments!.filter((_, idx) => idx !== attIdx)
        : [];
      next[currentSelectedIdx] = {
        ...next[currentSelectedIdx],
        attachments: curAtts
      };
      return next;
    });
  };

  // Nghiệp vụ tải file âm thanh lên Server bền vững (không mất khi F5)
  const handleAudioUploadLocal = async (file: File) => {
    const toastId = toast.loading(`Đang tải tệp âm thanh "${file.name}" lên máy chủ...`);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiClient.post('/exam/upload-question-media', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      const uploadedUrl = res.data?.data?.url;
      if (uploadedUrl) {
        setQuestions(prev => {
          const next = [...prev];
          next[currentSelectedIdx] = {
            ...next[currentSelectedIdx],
            audioUrl: uploadedUrl,
            audioName: file.name
          };
          return next;
        });
        setAudioPlaysCount(0);
        toast.success(`Đã tải tệp âm thanh "${file.name}" lên máy chủ!`, { id: toastId });
        return;
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Chưa thể tải tệp âm thanh lên lúc này. Vui lòng thử lại.', { id: toastId });
    }
  };

  // Chạy thử nghiệm Test Cases thật qua API Server (Python / JS / C++)
  const handleRunCodeTestCases = async (qIdx: number) => {
    const q = questions[qIdx];
    if (!q || !q.testCases || q.testCases.length === 0) {
      toast.error('Chưa có bộ kiểm thử nào được cấu hình!');
      return;
    }
    if (!q.starterCode?.trim()) {
      toast.error('Vui lòng nhập mã nguồn mẫu trước khi chạy kiểm thử!');
      return;
    }

    setCodeTestResults(prev => ({
      ...prev,
      [q.stt]: { running: true }
    }));

    try {
      const res = await apiClient.post('/exam/run-code-tests', {
        code: q.starterCode,
        language: q.codeLanguage || 'python',
        testCases: q.testCases
      });

      const d = res.data || {};
      setCodeTestResults(prev => ({
        ...prev,
        [q.stt]: {
          running: false,
          compilerUnavailable: Boolean(d.compilerUnavailable),
          message: d.message,
          results: d.results || []
        }
      }));

      if (d.compilerUnavailable) {
        toast(d.message || 'Môi trường chấm mã cho ngôn ngữ này hiện chưa sẵn sàng.', { icon: '⚠️', duration: 5000 });
      } else if (d.allPassed) {
        toast.success(`Vượt qua ${d.passedCount}/${d.totalCount} testcases!`);
      } else {
        toast.error(`Chỉ vượt qua ${d.passedCount || 0}/${d.totalCount || q.testCases.length} testcases.`);
      }
    } catch (err: any) {
      const errMsg = err.response?.data?.message || 'Lỗi khi chạy kiểm thử mã nguồn';
      setCodeTestResults(prev => ({
        ...prev,
        [q.stt]: { running: false, message: errMsg, results: [] }
      }));
      toast.error(errMsg);
    }
  };

  const saveLockRef = useRef(false);
  // Lưu đề thi vào CSDL thật qua API
  const handleSaveAll = async () => {
    if (saveLockRef.current) return;
    if (!title.trim()) {
      toast.error('Vui lòng nhập tiêu đề đề thi!');
      return;
    }
    if (!code.trim()) {
      toast.error('Vui lòng nhập mã đề thi (trong tab "Đề thi" ở cột phải)!');
      setActiveRightTab('EXAM_INFO');
      return;
    }
    if (topicWarning?.isMismatch && !topicWarningConfirmed) {
      toast.error('Đề thi đang có dấu hiệu lạc chủ đề! Vui lòng chuyển sang đúng học phần hoặc tích xác nhận cảnh báo trước khi lưu.');
      return;
    }
    const firstInvalidIdx = questions.findIndex(
      (q) => !String(q.prompt || '').trim()
    );
    if (firstInvalidIdx !== -1) {
      const badQ = questions[firstInvalidIdx];
      setSelectedQuestionStt(badQ?.stt ?? firstInvalidIdx + 1);
      setActiveRightTab('LAYERS');
      toast.error(`Câu ${badQ?.stt ?? firstInvalidIdx + 1} đang bị trống nội dung! Vui lòng nhập đề bài trước khi lưu.`);
      requestAnimationFrame(() => {
        const promptEl = document.getElementById('builder-q-prompt') || document.querySelector('textarea');
        if (promptEl instanceof HTMLElement) {
          promptEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          promptEl.focus();
        }
      });
      return;
    }
    saveLockRef.current = true;
    setIsSaving(true);
    try {
      await onSave({
        id: initialId,
        title: isQuizArenaMode && !title.toLowerCase().includes('quiz') ? `[Quiz] ${title}` : title,
        code,
        duration,
        totalScore: totalCalculatedScore || 10.0,
        courseId,
        isQuizArena: isQuizArenaMode,
        containsEmbeddedAnswers,
        hideOriginalFileFromCandidate: hideOriginalFile,
        quizSettings: {
          defaultTimePerQuestion: 20,
          speedBonus: true
        },
        questions: questions.map(q => ({
          ...q,
          timeLimitSeconds: q.timeLimitSeconds || 20
        }))
      });
      toast.success(isQuizArenaMode ? 'Đã lưu đề đấu trường thành công!' : 'Đã lưu đề thi thành công!');
      onClose();
    } catch (err: any) {
      toast.error(err.response?.data?.message || err.message || 'Lỗi khi lưu đề thi');
    } finally {
      saveLockRef.current = false;
      setIsSaving(false);
    }
  };

  const studioContainerRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // Chuyển focus ban đầu vào overlay studio và trả focus về nút mở khi đóng
  useEffect(() => {
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const rafId = window.requestAnimationFrame(() => {
      const container = studioContainerRef.current;
      if (!container) return;
      const firstFocusable = container.querySelector<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]):not(.hidden), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (firstFocusable && firstFocusable.offsetParent !== null) {
        firstFocusable.focus();
      } else {
        container.focus();
      }
    });
    return () => {
      window.cancelAnimationFrame(rafId);
      try {
        previousFocusRef.current?.focus?.();
      } catch {}
    };
  }, []);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (videoGuideModal?.open) {
          setVideoGuideModal(null);
        } else if (showStudentPreview) {
          setShowStudentPreview(false);
        } else if (showQuizGeneratorModal) {
          setShowQuizGeneratorModal(false);
        } else if (showQuizArenaPreview) {
          setShowQuizArenaPreview(false);
        } else if (isInsertDrawerOpen) {
          setIsInsertDrawerOpen(false);
        } else {
          onClose();
        }
        return;
      }

      if (e.key === 'Tab') {
        const container = studioContainerRef.current;
        if (!container) return;
        const activeEl = document.activeElement as HTMLElement | null;
        // Nhường bẫy focus nếu người dùng đang ở trong một <Modal> portal riêng nằm ngoài studioContainerRef
        if (activeEl && !container.contains(activeEl) && activeEl.closest('[role="dialog"]')) {
          return;
        }
        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]):not(.hidden), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!activeEl || !container.contains(activeEl)) {
          e.preventDefault();
          first.focus();
        } else if (!e.shiftKey && activeEl === last) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && activeEl === first) {
          e.preventDefault();
          last.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [videoGuideModal, showStudentPreview, showQuizGeneratorModal, showQuizArenaPreview, isInsertDrawerOpen, onClose]);

  const studioShell = (
    <div
      ref={studioContainerRef}
      role="dialog"
      aria-modal="true"
      aria-label="Trình soạn đề thi ExamGuard"
      tabIndex={-1}
      className="fixed inset-0 z-[60] w-screen h-screen overflow-hidden flex flex-col font-sans bg-[var(--color-paper-2)] text-[var(--color-ink)] focus:outline-none"
    >
      {/* Ẩn input file OCR */}
      <input
        type="file"
        ref={examFileInputRef}
        accept=".pdf,.docx,.doc,.txt,.png,.jpg,.jpeg,.webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleUploadExamDocument(f);
          e.target.value = '';
        }}
      />
      {/* Ẩn input ảnh */}
      <input
        type="file"
        ref={imageUploadInputRef}
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleImageUploadLocal(f);
          e.target.value = '';
        }}
      />
      {/* Ẩn input audio */}
      <input
        type="file"
        ref={audioUploadInputRef}
        accept="audio/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleAudioUploadLocal(f);
          e.target.value = '';
        }}
      />

      {/* ========================================================================= */}
      {/* 1. TOP MENU BAR (THANH TRÌNH ĐƠN STUDIO - CAPSULE BENTO GLASS)            */}
      {/* ========================================================================= */}
      <header className="min-h-11 px-3 py-1.5 border-b border-[var(--color-rule)] bg-[var(--color-paper)] text-[var(--color-ink)] flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 text-xs shrink-0 z-40 transition-colors">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <div className="flex items-center gap-2 font-bold shrink-0 whitespace-nowrap">
            <div className="w-6 h-6 rounded-lg eg-btn-gradient flex items-center justify-center text-[11px] text-white font-black shadow-sm shrink-0">
              Eg
            </div>
            <span className="tracking-tight text-[var(--color-ink)] font-black whitespace-nowrap">Trình soạn đề</span>
          </div>

          <div className="flex-1 min-w-0 flex flex-wrap items-center gap-1 py-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => examFileInputRef.current?.click()}
              className="eg-glass-pill px-2.5 py-1 text-[var(--color-ink)] hover:opacity-90 transition flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
              title="Tải tệp Word (.docx) hoặc PDF để trích xuất câu hỏi"
            >
              <FolderUp className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)] shrink-0" aria-hidden="true" />
              <span>Nhập tệp đề</span>
            </button>
            <button
              type="button"
              onClick={() => setIsInsertDrawerOpen(true)}
              className="eg-glass-pill px-2.5 py-1 text-[var(--color-ink)] hover:opacity-90 transition flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <ListPlus className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)] shrink-0" aria-hidden="true" />
              <span>Thêm khối</span>
            </button>
            <button
              type="button"
              onClick={handleClearAllToBlank}
              className="px-2.5 py-1 rounded-full text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:bg-[var(--color-paper-2)] transition flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
              title="Xóa các câu mẫu và soạn đề trắng"
            >
              <RefreshCw className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>Tạo đề trống</span>
            </button>
            <button
              type="button"
              onClick={handleLoadDemoPaper}
              className="px-2.5 py-1 rounded-full text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:bg-[var(--color-paper-2)] transition flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
              title="Nạp bộ đề mẫu minh họa"
            >
              <FileText className="w-3 h-3 text-blue-700 dark:text-[var(--color-azure)] shrink-0" aria-hidden="true" />
              <span>Nạp đề mẫu</span>
            </button>
            <button
              type="button"
              onClick={() => setShowStudentPreview(true)}
              className="px-2.5 py-1 rounded-full text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:bg-[var(--color-paper-2)] transition flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <GraduationCap className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)] shrink-0" aria-hidden="true" />
              <span>Xem như thí sinh</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setQuizModalTab('AI_DOCUMENT');
                setAiGenError(null);
                setShowQuizGeneratorModal(true);
              }}
              className="px-2.5 py-1 rounded-full eg-glass-pill font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs text-purple-700 dark:text-purple-300 border border-purple-500/30 shrink-0 whitespace-nowrap"
              title="Dùng Gemini AI đọc slide PDF/DOCX và tạo câu hỏi Quiz tự động"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>AI tạo Quiz</span>
            </button>
            <button
              type="button"
              onClick={() => setShowQuizGeneratorModal(true)}
              className="px-2.5 py-1 rounded-full eg-glass-pill-subtle font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs text-blue-700 dark:text-[var(--color-azure)] shrink-0 whitespace-nowrap"
              title="Tạo nhanh đề đấu trường trắc nghiệm"
            >
              <Zap className="w-3.5 h-3.5 fill-current shrink-0" aria-hidden="true" />
              <span>Tạo nhanh</span>
            </button>
            <button
              type="button"
              aria-pressed={isQuizArenaMode}
              onClick={() => {
                const nextMode = !isQuizArenaMode;
                setIsQuizArenaMode(nextMode);
                toast(nextMode ? 'Đã bật chế độ đấu trường' : 'Đã chuyển sang đề thi thường');
              }}
              className={`px-2.5 py-1 rounded-full border transition flex items-center gap-1.5 cursor-pointer font-bold shrink-0 whitespace-nowrap ${
                isQuizArenaMode
                  ? 'eg-glass-pill shadow-xs'
                  : 'border-[var(--color-rule)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
              }`}
            >
              <Gamepad2 className="w-3.5 h-3.5 text-blue-700 dark:text-[var(--color-azure)] shrink-0" aria-hidden="true" />
              <span>Đấu trường: {isQuizArenaMode ? 'Bật' : 'Tắt'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleOpenQuizSimulator(0)}
              className="px-2.5 py-1 rounded-full eg-glass-pill font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs shrink-0 whitespace-nowrap"
              title="Chạy thử chế độ đấu trường"
            >
              <Play className="w-3 h-3 fill-current text-blue-700 dark:text-[var(--color-azure)] shrink-0" aria-hidden="true" />
              <span>Chạy thử</span>
            </button>
          </div>
        </div>

        {/* Nút lưu & thoát */}
        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
          <button
            type="button"
            onClick={handleSaveAll}
            disabled={isSaving}
            className="h-7 px-3.5 rounded-full eg-btn-gradient text-white font-extrabold text-[11px] flex items-center gap-1.5 shadow-md transition cursor-pointer whitespace-nowrap shrink-0"
          >
            <Save className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>{isSaving ? 'Đang lưu...' : 'Lưu đề thi'}</span>
          </button>
          <button
            type="button"
            aria-label="Đóng trình soạn đề"
            onClick={onClose}
            className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--color-ink-2)] hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer shrink-0"
            title="Đóng trình soạn đề"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* ========================================================================= */}
      {/* 2. SECONDARY CONTROLS BAR (CANVAS MODES & ZOOM - 36px)                     */}
      {/* ========================================================================= */}
      <div className="min-h-9 px-3 py-1 border-b border-[var(--color-rule)] bg-[var(--color-paper-2)] flex items-center justify-between gap-2 text-xs shrink-0 z-30 overflow-x-auto sidebar-scrollbar">
        <div className="flex items-center gap-2 min-w-0 shrink-0 sm:shrink flex-1">
          <input
            type="text"
            aria-label="Tiêu đề đề thi"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="bg-transparent font-bold text-sm text-[var(--color-ink)] px-2 py-0.5 rounded border border-transparent hover:border-[var(--color-rule)] focus:border-[var(--color-azure)] focus:outline-none min-w-[140px] max-w-[240px] sm:max-w-md truncate"
            title="Bấm để sửa tiêu đề đề thi"
          />

          <span className="text-[var(--color-ink-2)] text-[11px] shrink-0">|</span>

          {/* Chọn môn học */}
          <select
            aria-label="Chọn học phần"
            value={courseId}
            onChange={(e) => {
              const nextCourseId = e.target.value;
              setCourseId(nextCourseId);
              if (topicWarning?.suggestedCourse?._id && String(topicWarning.suggestedCourse._id) === String(nextCourseId)) {
                setTopicWarning(null);
                setTopicWarningConfirmed(false);
              }
            }}
            className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded px-2 py-0.5 text-[11px] text-blue-700 dark:text-[var(--color-azure)] font-medium focus:outline-none cursor-pointer max-w-[180px] sm:max-w-[260px] truncate"
          >
            {coursesList.map((c) => (
              <option key={c._id} value={c._id}>
                {c.courseCode || c.name} — {c.name}
              </option>
            ))}
          </select>
        </div>

        {/* View Switchers */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center rounded-lg bg-[var(--color-paper)] p-0.5 border border-[var(--color-rule)]">
            <button
              type="button"
              aria-pressed={canvasViewMode === 'SPLIT'}
              onClick={() => setCanvasViewMode('SPLIT')}
              className={`px-2 py-0.5 rounded text-[11px] font-medium transition cursor-pointer whitespace-nowrap ${
                canvasViewMode === 'SPLIT' ? 'bg-[var(--color-electric)]/15 text-blue-700 dark:text-[var(--color-azure)] font-bold' : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
              }`}
              title="Chia đôi màn hình: đề gốc bên trái, soạn thảo bên phải"
            >
              Chia đôi màn hình
            </button>
            <button
              type="button"
              aria-pressed={canvasViewMode === 'CANVAS_ONLY'}
              onClick={() => setCanvasViewMode('CANVAS_ONLY')}
              className={`px-2 py-0.5 rounded text-[11px] font-medium transition cursor-pointer whitespace-nowrap ${
                canvasViewMode === 'CANVAS_ONLY' ? 'bg-[var(--color-electric)]/15 text-blue-700 dark:text-[var(--color-azure)] font-bold' : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
              }`}
              title="Chỉ hiển thị khu vực soạn thảo"
            >
              Chỉ soạn thảo
            </button>
            <button
              type="button"
              aria-pressed={canvasViewMode === 'PAPER_ONLY'}
              onClick={() => setCanvasViewMode('PAPER_ONLY')}
              className={`px-2 py-0.5 rounded text-[11px] font-medium transition cursor-pointer whitespace-nowrap ${
                canvasViewMode === 'PAPER_ONLY' ? 'bg-[var(--color-electric)]/15 text-blue-700 dark:text-[var(--color-azure)] font-bold' : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
              }`}
              title="Chỉ xem đề gốc"
            >
              Chỉ đề gốc
            </button>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
            className="p-1 rounded hover:bg-[var(--color-paper)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] transition cursor-pointer"
            title="Đổi giao diện sáng / tối"
          >
            {isDark ? <Sun className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" /> : <Moon className="w-3.5 h-3.5 text-indigo-700" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 2.5 BANNERS BÁO LỖI TỆP / CẢNH BÁO LẠC CHỦ ĐỀ / BẢO MẬT ĐÁP ÁN            */}
      {/* ========================================================================= */}
      {(fileUploadError || topicWarning?.isMismatch || containsEmbeddedAnswers || lastScanPaperInfo || lastTokenStats) && (
        <div className="px-3 py-2 border-b border-[var(--color-rule)] bg-[var(--color-paper)] space-y-2 shrink-0 z-30 text-xs">
          {lastTokenStats && (
            <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-900 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="font-bold">
                  {lastTokenStats.cacheHit ? 'RAG Cache Hit (0 token đọc lại PDF)' : 'Đã lập chỉ mục RAG'}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white font-mono text-[11px] font-bold">
                  -{lastTokenStats.estimatedSavedPercent}% token
                </span>
                <span className="text-[11px] opacity-90">
                  Tổng dùng: <strong className="font-mono">{lastTokenStats.totalTokens}</strong> tokens
                  {lastTokenStats.totalPdfPages > 1 && (
                    <> • {lastTokenStats.chunksUsed}/{lastTokenStats.totalChunksStored} cụm RAG • Bỏ qua {lastTokenStats.skippedPagesCount} trang rác/bìa</>
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLastTokenStats(null)}
                className="p-1 rounded hover:bg-emerald-500/20 cursor-pointer shrink-0"
                aria-label="Đóng thống kê token"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {lastScanPaperInfo && (
            <div className="p-2.5 rounded-xl bg-indigo-500/15 border border-indigo-500/40 text-indigo-900 dark:text-indigo-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-1 min-w-[240px]">
                <FileText className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span>
                  Tệp <strong>{lastScanPaperInfo.fileName}</strong> là ảnh/PDF scan không có lớp văn bản thuần.
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isExtractingScanAi}
                  onClick={handleExtractScanPaperWithAi}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-[11px] flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-60 transition"
                >
                  {isExtractingScanAi ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  <span>{isExtractingScanAi ? 'Đang OCR bằng AI...' : 'Bóc tách câu hỏi đề Scan bằng AI (Tiết kiệm Token)'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLastScanPaperInfo(null)}
                  className="p-1 rounded hover:bg-indigo-500/20 cursor-pointer shrink-0"
                  aria-label="Đóng thông báo đề scan"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {fileUploadError && (
            <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-800 dark:text-rose-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-1 min-w-[240px]">
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                <div>
                  <span className="font-bold">Tệp tải lên không hợp lệ: </span>
                  <span>{fileUploadError}</span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {lastFailedUploadFile && (
                  <button
                    type="button"
                    onClick={() => {
                      setAiDocFile(lastFailedUploadFile);
                      setAiGenError(null);
                      setQuizModalTab('AI_DOCUMENT');
                      setShowQuizGeneratorModal(true);
                    }}
                    className="px-3 py-1 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold text-[11px] flex items-center gap-1.5 shadow-sm cursor-pointer transition"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Tạo Quiz bằng AI từ tệp này</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setFileUploadError(null);
                    setLastFailedUploadFile(null);
                  }}
                  className="p-1 rounded hover:bg-rose-500/20 cursor-pointer shrink-0"
                  aria-label="Đóng thông báo lỗi"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {topicWarning?.isMismatch && (
            <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2 flex-1 min-w-[260px]">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold">
                    Cảnh báo Lạc chủ đề / Sai môn học: {topicWarning.reason}
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer text-[11px] font-semibold">
                    <input
                      type="checkbox"
                      checked={topicWarningConfirmed}
                      onChange={(e) => setTopicWarningConfirmed(e.target.checked)}
                      className="rounded accent-amber-600"
                    />
                    <span>Tôi xác nhận đề thi này đúng ý định và vẫn muốn lưu vào học phần hiện tại</span>
                  </label>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {topicWarning.suggestedCourse && (
                  <button
                    type="button"
                    onClick={() => {
                      setCourseId(topicWarning.suggestedCourse!._id);
                      setTopicWarning(null);
                      setTopicWarningConfirmed(false);
                      toast.success(`Đã chuyển sang học phần "${topicWarning.suggestedCourse!.name}"`);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold text-[11px] cursor-pointer"
                  >
                    Đổi sang môn "{topicWarning.suggestedCourse.name}"
                  </button>
                )}
              </div>
            </div>
          )}

          {containsEmbeddedAnswers && (
            <div className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-800 dark:text-emerald-300 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  <b>Bảo mật đề thi:</b> Hệ thống phát hiện file gốc chứa sẵn đáp án/lời giải — đã tự động tách lời giải sang mục giải thích ẩn và khóa xem file gốc đối với thí sinh.
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* 3. MAIN WORKSPACE: LEFT TOOLS + CENTER CANVAS + RIGHT PANELS              */}
      {/* ========================================================================= */}
      <div className="flex-1 flex flex-row min-h-0 overflow-hidden relative">

        {/* ----------------------------------------------------------------------- */}
        {/* 3.1 PHOTOSHOP LEFT TOOLBAR PALETTE (THANH CÔNG CỤ DỌC - 48px)            */}
        {/* ----------------------------------------------------------------------- */}
        <aside className="w-12 border-r border-[var(--color-rule)] bg-[var(--color-paper)] flex flex-col items-center py-2 gap-1.5 shrink-0 z-30 shadow-sm">
          {/* Top Quick Action: Mở Drawer Thêm Khối */}
          <button
            type="button"
            aria-label={isInsertDrawerOpen ? 'Đóng bảng thêm khối' : 'Mở bảng thêm khối câu hỏi'}
            aria-expanded={isInsertDrawerOpen}
            onClick={() => setIsInsertDrawerOpen(!isInsertDrawerOpen)}
            className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer group relative ${
              isInsertDrawerOpen ? 'eg-btn-gradient text-white font-bold shadow-md' : 'text-blue-700 dark:text-[var(--color-azure)] hover:bg-[var(--color-electric)]/15'
            }`}
            title="Mở bảng Thêm Khối Câu Hỏi"
          >
            <Plus className="w-5 h-5" aria-hidden="true" />
            <span className="absolute left-11 bg-slate-900 border border-slate-700 text-white text-[11px] px-2 py-1 rounded shadow-lg whitespace-nowrap opacity-0 pointer-events-none group-hover:opacity-100 transition z-50">
              {isInsertDrawerOpen ? 'Đóng Drawer Thêm Khối' : 'Bảng Thêm Khối Vào Đề'}
            </span>
          </button>

          <div className="w-6 h-px bg-[var(--color-rule)] my-1"></div>

          {/* 8 Công cụ tương ứng 8 loại câu hỏi */}
          {(Object.keys(BLOCK_CATALOG) as QuestionBlockType[]).map((type) => {
            const item = BLOCK_CATALOG[type];
            const IconComp = item.icon;
            const isSelected = isInsertDrawerOpen && activeToolToInsert === type;

            return (
              <button
                key={type}
                type="button"
                aria-label={`[${item.shortcut}] ${item.name}`}
                aria-pressed={isSelected}
                draggable={true}
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/plain', type);
                  e.dataTransfer.effectAllowed = 'copy';
                  setDraggedBlockType(type);
                }}
                onDragEnd={() => {
                  setDraggedBlockType(null);
                  setIsCanvasDragOver(false);
                }}
                onClick={() => handleSelectToolFromPalette(type)}
                className={`w-9 h-9 rounded-lg flex items-center justify-center transition-all cursor-pointer group relative ${
                  isSelected
                    ? `${item.bgColor} ${item.color} ring-1 ring-cyan-500 shadow-sm`
                    : 'text-[var(--color-ink-2)] hover:text-cyan-700 dark:hover:text-cyan-400 hover:bg-[var(--color-paper-2)]'
                }`}
                title={`[${item.shortcut}] ${item.name}`}
              >
                <IconComp className="w-4 h-4" aria-hidden="true" />
                <span className="absolute left-11 bg-slate-900 border border-slate-700 text-white text-[11px] px-2.5 py-1 rounded shadow-xl whitespace-nowrap opacity-0 pointer-events-none group-hover:opacity-100 transition z-50 flex items-center gap-1.5">
                  <span className="font-bold text-cyan-300">[{item.shortcut}]</span>
                  <span>{item.name}</span>
                  <span className="text-[11px] text-slate-300 font-mono">(Kéo thả vào đề)</span>
                </span>
              </button>
            );
          })}

          <div className="w-6 h-px bg-[var(--color-rule)] my-1"></div>

          {/* Magic Wand AI */}
          <button
            type="button"
            aria-label="AI Tái hiện đề thi từ file trường qua OCR"
            onClick={() => examFileInputRef.current?.click()}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-indigo-700 dark:text-indigo-400 hover:bg-indigo-500/15 transition-colors cursor-pointer group relative"
            title="[W] AI Tái hiện đề thi từ file trường qua OCR"
          >
            <Wand2 className="w-4 h-4" aria-hidden="true" />
            <span className="absolute left-11 bg-slate-900 border border-slate-700 text-white text-[11px] px-2 py-1 rounded shadow-lg whitespace-nowrap opacity-0 pointer-events-none group-hover:opacity-100 transition z-50">
              AI Tái Hiện Đề Trường (OCR) [W]
            </span>
          </button>

          {/* Chế độ Dual-View */}
          {onOpenDualView && (
            <button
              type="button"
              aria-label="Chế độ kép PDF và Snipping Tool"
              onClick={onOpenDualView}
              className="w-9 h-9 rounded-lg flex items-center justify-center text-[var(--color-ink-2)] hover:text-cyan-700 dark:hover:text-cyan-400 hover:bg-[var(--color-paper-2)] transition-colors cursor-pointer group relative"
              title="Chế Độ Kép PDF & Snipping Tool"
            >
              <SplitSquareVertical className="w-4 h-4" aria-hidden="true" />
              <span className="absolute left-11 bg-slate-900 border border-slate-700 text-white text-[11px] px-2 py-1 rounded shadow-lg whitespace-nowrap opacity-0 pointer-events-none group-hover:opacity-100 transition z-50">
                Chế Độ Kép PDF & Snipping
              </span>
            </button>
          )}
        </aside>

        {/* ----------------------------------------------------------------------- */}
        {/* 3.1.5 DRAWER: THÊM KHỐI VÀO ĐỀ THI (FLYOUT DRAWER - 340px)                */}
        {/* ----------------------------------------------------------------------- */}
        <AnimatePresence>
          {isInsertDrawerOpen && (
            <motion.div
              role="dialog"
              aria-label="Bảng thêm khối vào đề thi"
              initial={{ x: -350, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -350, opacity: 0 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="absolute left-12 top-0 bottom-0 w-[min(350px,calc(100vw-3rem))] bg-[var(--color-paper)] border-r border-[var(--color-rule)] shadow-2xl z-40 flex flex-col text-xs overflow-hidden"
            >
              {/* Header Drawer */}
              <div className="h-10 px-4 border-b border-[var(--color-rule)] bg-[var(--color-paper-2)] flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <ListPlus className="w-4 h-4 text-cyan-700 dark:text-cyan-400" aria-hidden="true" />
                  <span className="font-bold text-[var(--color-ink)] text-xs">Thêm Khối Vào Đề Thi</span>
                </div>
                <button
                  type="button"
                  aria-label="Đóng bảng thêm khối"
                  onClick={() => setIsInsertDrawerOpen(false)}
                  className="p-1 rounded hover:bg-[var(--color-paper)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              {/* Body Drawer */}
              <div className="flex-1 overflow-y-auto p-4 space-y-4 custom-scrollbar">
                {/* 1. Chọn chế độ nội dung (Khung Trống vs Mẫu Gợi Ý) */}
                <div className="space-y-1.5">
                  <span className="text-[11px] font-bold text-[var(--color-ink)] block">
                    1. Định dạng nội dung khối:
                  </span>
                  <div className="grid grid-cols-2 gap-1.5 bg-[var(--color-paper-2)] p-1 rounded-lg border border-[var(--color-rule)]">
                    <button
                      type="button"
                      aria-pressed={!insertUseTemplate}
                      onClick={() => setInsertUseTemplate(false)}
                      className={`py-1.5 px-2 rounded text-[11px] font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                        !insertUseTemplate
                          ? 'eg-btn-gradient text-white shadow-xs'
                          : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                      }`}
                    >
                      <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Khung Trống (Tự soạn)</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={insertUseTemplate}
                      onClick={() => setInsertUseTemplate(true)}
                      className={`py-1.5 px-2 rounded text-[11px] font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                        insertUseTemplate
                          ? 'eg-btn-gradient text-white shadow-xs'
                          : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Mẫu gợi ý</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-[var(--color-ink-2)] leading-tight">
                    {!insertUseTemplate
                      ? '• Khối mới sẽ có nội dung trắng tinh để bạn tự nhập đề bài & phương án.'
                      : '• Khối mới sẽ có sẵn đề bài & phương án mẫu thực tế để bạn tham khảo.'}
                  </p>
                </div>

                {/* 2. Chọn loại khối (Grid 4x2) */}
                <div className="space-y-1.5">
                  <span className="text-[11px] font-bold text-[var(--color-ink)] block">
                    2. Chọn loại khối câu hỏi (8 Dạng):
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(Object.keys(BLOCK_CATALOG) as QuestionBlockType[]).map((type) => {
                      const item = BLOCK_CATALOG[type];
                      const IconComp = item.icon;
                      const isSelected = activeToolToInsert === type;

                      return (
                        <button
                          key={type}
                          type="button"
                          aria-pressed={isSelected}
                          aria-label={item.name}
                          onClick={() => {
                            setActiveToolToInsert(type);
                            setInsertScore(item.defaultScore);
                          }}
                          className={`p-2 rounded-lg flex flex-col items-center justify-center gap-1 border transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-[var(--color-electric)]/15 border-[var(--color-azure)] text-blue-700 dark:text-[var(--color-azure)] font-bold ring-1 ring-[var(--color-azure)]/50'
                              : 'bg-[var(--color-paper-2)] border-[var(--color-rule)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                          }`}
                        >
                          <IconComp className="w-4 h-4" aria-hidden="true" />
                          <span className="text-[11px] truncate max-w-full font-mono">{item.shortcut}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Thẻ chi tiết loại khối đang chọn */}
                {(() => {
                  const currentItem = BLOCK_CATALOG[activeToolToInsert];
                  const IconComp = currentItem.icon;
                  return (
                    <div
                      draggable={true}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', activeToolToInsert);
                        e.dataTransfer.effectAllowed = 'copy';
                        setDraggedBlockType(activeToolToInsert);
                      }}
                      onDragEnd={() => {
                        setDraggedBlockType(null);
                        setIsCanvasDragOver(false);
                      }}
                      className="p-3.5 rounded-xl border border-[var(--color-azure)]/40 bg-[var(--color-electric)]/10 space-y-2 cursor-grab active:cursor-grabbing hover:shadow-md transition-all"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="p-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-blue-700 dark:text-[var(--color-azure)]">
                            <IconComp className="w-4 h-4" aria-hidden="true" />
                          </div>
                          <div>
                            <h4 className="font-bold text-[var(--color-ink)] text-xs">{currentItem.name}</h4>
                            <span className="text-[11px] text-[var(--color-ink-2)] font-mono">[{currentItem.badge}]</span>
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-[var(--color-electric)]/15 text-blue-700 dark:text-[var(--color-azure)] text-[11px] font-mono font-bold tabular-nums">
                          {insertScore} đ
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--color-ink-2)] leading-relaxed">
                        {currentItem.description}
                      </p>
                      <div className="flex items-center justify-between pt-1 border-t border-[var(--color-rule)] text-[11px] text-cyan-800 dark:text-cyan-300">
                        <span className="flex items-center gap-1">
                          <GripVertical className="w-3 h-3" aria-hidden="true" />
                          <span>Kéo thẻ vào vùng soạn</span>
                        </span>
                        <span>Phím tắt [{currentItem.shortcut}]</span>
                      </div>
                    </div>
                  );
                })()}

                {/* 3. Số lượng khối cần thêm */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-[var(--color-ink)]">3. Số lượng khối cần thêm:</span>
                    <span className="font-mono font-bold text-blue-700 dark:text-[var(--color-azure)] tabular-nums">{insertBatchCount} khối</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {[1, 3, 5, 10].map((num) => (
                      <button
                        key={num}
                        type="button"
                        aria-pressed={insertBatchCount === num}
                        onClick={() => setInsertBatchCount(num)}
                        className={`flex-1 py-1 rounded border font-mono tabular-nums text-[11px] transition cursor-pointer ${
                          insertBatchCount === num
                            ? 'bg-[var(--color-electric)]/15 border-[var(--color-azure)] text-blue-700 dark:text-[var(--color-azure)] font-bold'
                            : 'bg-[var(--color-paper-2)] border-[var(--color-rule)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                        }`}
                      >
                        +{num}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 4. Cấu hình điểm số khởi tạo */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-[var(--color-ink)]">4. Điểm số mỗi khối:</span>
                    <span className="font-mono font-bold text-blue-700 dark:text-[var(--color-azure)] tabular-nums">{insertScore} điểm</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {[0.5, 1.0, 1.5, 2.0].map((sc) => (
                      <button
                        key={sc}
                        type="button"
                        aria-pressed={insertScore === sc}
                        onClick={() => setInsertScore(sc)}
                        className={`flex-1 py-1 rounded border font-mono tabular-nums text-[11px] transition cursor-pointer ${
                          insertScore === sc
                            ? 'bg-[var(--color-electric)]/15 border-[var(--color-azure)] text-blue-700 dark:text-[var(--color-azure)] font-bold'
                            : 'bg-[var(--color-paper-2)] border-[var(--color-rule)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                        }`}
                      >
                        {sc}đ
                      </button>
                    ))}
                  </div>
                </div>

                {/* 5. Chọn vị trí chèn */}
                <div className="space-y-1.5">
                  <span className="text-[11px] font-bold text-[var(--color-ink)] block">5. Vị trí chèn vào đề:</span>
                  <div className="space-y-1 bg-[var(--color-paper-2)] p-2 rounded-lg border border-[var(--color-rule)]">
                    <label className="flex items-center gap-2 p-1.5 rounded hover:bg-[var(--color-paper)] cursor-pointer">
                      <input
                        type="radio"
                        name="insertPos"
                        checked={insertPosition === 'END'}
                        onChange={() => setInsertPosition('END')}
                        className="accent-cyan-600"
                      />
                      <span className="text-[var(--color-ink)] tabular-nums">Cuối đề thi (Vị trí #{questions.length + 1})</span>
                    </label>

                    <label className="flex items-center gap-2 p-1.5 rounded hover:bg-[var(--color-paper)] cursor-pointer">
                      <input
                        type="radio"
                        name="insertPos"
                        checked={insertPosition === 'AFTER_CURRENT'}
                        onChange={() => setInsertPosition('AFTER_CURRENT')}
                        className="accent-cyan-600"
                      />
                      <span className="text-[var(--color-ink)] tabular-nums">Sau câu đang chọn #{selectedQuestionStt} (Vị trí #{currentSelectedIdx + 2})</span>
                    </label>

                    <label className="flex items-center gap-2 p-1.5 rounded hover:bg-[var(--color-paper)] cursor-pointer">
                      <input
                        type="radio"
                        name="insertPos"
                        checked={insertPosition === 'START'}
                        onChange={() => setInsertPosition('START')}
                        className="accent-cyan-600"
                      />
                      <span className="text-[var(--color-ink)] tabular-nums">Đầu đề thi (Vị trí #1)</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Footer Drawer Action */}
              <div className="p-3 border-t border-[var(--color-rule)] bg-[var(--color-paper-2)] flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleInsertQuestion(activeToolToInsert, insertPosition, insertScore, insertUseTemplate, insertBatchCount)}
                  className="flex-1 py-2.5 rounded-lg eg-btn-gradient text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-md cursor-pointer transition active:scale-[0.99]"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span className="tabular-nums">
                    Xác Nhận Thêm {insertBatchCount > 1 ? `${insertBatchCount} Khối` : 'Vào Đề'} ({insertUseTemplate ? 'Mẫu' : 'Trống'})
                  </span>
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ----------------------------------------------------------------------- */}
        {/* 3.2 CENTER CANVAS STAGE (KHUNG LÀM VIỆC TRUNG TÂM)                       */}
        {/* ----------------------------------------------------------------------- */}
        <main
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            if (!isCanvasDragOver) setIsCanvasDragOver(true);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node)) return;
            setIsCanvasDragOver(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setIsCanvasDragOver(false);
            const dropType = (e.dataTransfer.getData('text/plain') || draggedBlockType) as QuestionBlockType;
            if (dropType && BLOCK_CATALOG[dropType]) {
              handleInsertQuestion(dropType, 'AFTER_CURRENT', BLOCK_CATALOG[dropType].defaultScore);
            }
          }}
          className="flex-1 flex flex-row min-w-0 min-h-0 overflow-hidden relative bg-[var(--color-paper-2)]"
        >
          {/* Overlay khi đang Kéo Thả vào Canvas */}
          {isCanvasDragOver && (
            <div className="absolute inset-2 z-50 rounded-2xl border-2 border-dashed border-cyan-500 bg-cyan-950/85 backdrop-blur-sm flex flex-col items-center justify-center pointer-events-none">
              <div className="w-14 h-14 rounded-2xl bg-cyan-500/20 border border-cyan-400 flex items-center justify-center text-cyan-300 shadow-xl mb-3">
                <ListPlus className="w-8 h-8" aria-hidden="true" />
              </div>
              <h3 className="text-base font-bold text-white">Thả vào đây để chèn khối mới vào đề</h3>
              <p className="text-xs text-cyan-200 mt-1">Khối sẽ được chèn ngay sau câu hỏi #{selectedQuestionStt}</p>
            </div>
          )}

          {/* LEFT SUB-CANVAS: TỆP ĐỀ GỐC CỦA TRƯỜNG (DOCX/PDF) */}
          {(canvasViewMode === 'SPLIT' || canvasViewMode === 'PAPER_ONLY') && (
            <div className={`${
              canvasViewMode === 'PAPER_ONLY' ? 'w-full' : 'w-[45%]'
            } border-r border-[var(--color-rule)] flex flex-col h-full overflow-hidden bg-[var(--color-paper-2)]`}>
              {/* Header Canvas Left */}
              <div className="min-h-8 py-1 px-3 border-b border-[var(--color-rule)] bg-[var(--color-paper)] flex flex-wrap items-center justify-between gap-1 text-[11px] text-[var(--color-ink-2)] shrink-0">
                <span className="flex items-center gap-1.5 font-semibold text-[var(--color-ink)]">
                  <FileText className="w-3.5 h-3.5 text-cyan-700 dark:text-cyan-400" aria-hidden="true" />
                  <span>Đề gốc (Word / PDF)</span>
                </span>

                <button
                  type="button"
                  onClick={() => examFileInputRef.current?.click()}
                  className="text-[11px] text-cyan-700 dark:text-cyan-400 hover:underline flex items-center gap-1 cursor-pointer font-semibold"
                >
                  <FolderUp className="w-3 h-3" aria-hidden="true" />
                  <span>{isAiReconstructing ? 'Đang phân tích...' : 'Nạp file đề trường'}</span>
                </button>
              </div>

              {/* Scrollable Paper Canvas */}
              <div className="flex-1 overflow-y-auto p-4 flex flex-col items-center custom-scrollbar">
                <div
                  style={{ transform: `scale(${zoomLevel / 100})`, transformOrigin: 'top center' }}
                  className="w-full max-w-lg bg-white rounded-lg shadow-xl p-6 text-slate-900 text-xs font-serif leading-relaxed select-text transition-transform"
                >
                  <div className="border-b border-slate-300 pb-2 mb-3 text-center font-sans">
                    <p className="text-[11px] text-slate-500 uppercase tracking-widest font-bold">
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
                    <h4 className="font-bold text-sm text-slate-900 uppercase mt-0.5">{title}</h4>
                    <p className="text-[11px] text-slate-600 font-mono">Mã HP: {code} · Thời gian: {duration} phút</p>
                  </div>

                  {/* Danh sách câu hỏi render động */}
                  {questions.map((q) => {
                    const isSelected = selectedQuestionStt === q.stt;
                    return (
                      <button
                        key={q.stt}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setSelectedQuestionStt(q.stt)}
                        className={`w-full text-left p-2.5 rounded border mb-3 cursor-pointer transition block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] ${
                          isSelected ? 'border-[var(--color-azure)] bg-[var(--color-electric)]/10 ring-1 ring-[var(--color-azure)]' : 'border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <span className="block font-sans font-semibold text-[11px] text-slate-900">
                          Câu {q.stt}: {q.prompt || <span className="text-slate-500 italic font-normal">[Chưa nhập nội dung đề bài — Nhấn để soạn thảo]</span>}
                        </span>

                        {q.options && q.options.length > 0 && (
                          <span className="text-slate-700 mt-1 grid grid-cols-2 gap-1 font-sans text-[11px]">
                            {q.options.map((opt, oIdx) => (
                              <span
                                key={oIdx}
                                className={`block px-1.5 py-0.5 rounded truncate ${
                                  q.correctAnswers.includes(oIdx) ? 'bg-[var(--color-electric)]/15 text-blue-700 font-bold' : ''
                                }`}
                              >
                                {String.fromCharCode(65 + oIdx)}. {opt || <span className="text-slate-500 italic">Phương án {String.fromCharCode(65 + oIdx)}...</span>}
                              </span>
                            ))}
                          </span>
                        )}

                        {q.type === 'GEOMETRY_CANVAS' && (
                          <span className="mt-1 p-1 bg-slate-50 rounded border border-slate-200 flex justify-center">
                            <span className="text-[11px] text-blue-700 font-mono">
                              [Sơ đồ tam giác vuông AH² = BH·CH: BH={q.bhLength || 4}cm, CH={q.chLength || 9}cm]
                            </span>
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* RIGHT SUB-CANVAS: STUDIO SOẠN THẢO TRỰC QUAN KHỐI ĐANG CHỌN (FOCUS STAGE) */}
          {(canvasViewMode === 'SPLIT' || canvasViewMode === 'CANVAS_ONLY') && (
            <div className="flex-1 flex flex-col h-full overflow-hidden bg-[var(--color-paper-2)]">
              {/* Header Canvas Right */}
              <div className="min-h-8 py-1 px-4 border-b border-[var(--color-rule)] bg-[var(--color-paper)] flex flex-wrap items-center justify-between gap-1 text-[11px] text-[var(--color-ink-2)] shrink-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-blue-700 dark:text-[var(--color-azure)] font-bold">Khối #{currentSelectedQuestion.stt}</span>
                  <span className="text-[var(--color-ink)] font-semibold">• {getBlockName(currentSelectedQuestion.type)}</span>
                  {currentSelectedQuestion.prompt ? (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30 text-[11px]">
                      Đã có nội dung
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded bg-[var(--color-electric)]/15 text-blue-700 dark:text-[var(--color-azure)] border border-[var(--color-azure)]/30 text-[11px]">
                      Khung trống
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 font-mono text-[11px]">
                  <span className="text-blue-700 dark:text-[var(--color-azure)] font-bold">{currentSelectedQuestion.score} đ</span>
                  <span className="text-[var(--color-rule)]">|</span>
                  <button
                    type="button"
                    onClick={handleFillSampleForCurrent}
                    className="text-blue-700 dark:text-[var(--color-azure)] hover:underline cursor-pointer flex items-center gap-0.5"
                    title="Nạp dữ liệu mẫu tham khảo cho câu này"
                  >
                    <FileText className="w-3 h-3" aria-hidden="true" />
                    <span>Nạp mẫu</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleClearCurrentContent}
                    className="text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:underline cursor-pointer"
                    title="Làm trống nội dung câu này"
                  >
                    [Làm trống]
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDuplicateQuestion(currentSelectedIdx)}
                    className="hover:text-blue-700 dark:hover:text-[var(--color-azure)] cursor-pointer"
                    title="Nhân bản khối này"
                  >
                    [Nhân bản]
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteQuestion(currentSelectedIdx)}
                    className="hover:text-rose-700 dark:hover:text-rose-400 cursor-pointer"
                    title="Xóa khối này"
                  >
                    [Xóa]
                  </button>
                </div>
              </div>

              {/* Central Editor Canvas for Selected Question */}
              <div className="flex-1 overflow-y-auto p-6 space-y-5 custom-scrollbar">

                {/* Prompt Card */}
                <div className="bg-[var(--color-paper)] p-4 rounded-xl border border-[var(--color-rule)] space-y-2 shadow-xs">
                  <div className="flex items-center justify-between text-xs font-bold text-[var(--color-ink)]">
                    <label htmlFor="builder-prompt-textarea" className="flex items-center gap-1.5">
                      <span>Nội dung câu hỏi / Yêu cầu đề bài:</span>
                      <span className="text-[11px] text-[var(--color-ink-2)] font-normal">(Hỗ trợ Markdown & Công thức)</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleFillSampleForCurrent}
                        className="text-[11px] text-cyan-700 dark:text-cyan-400 hover:underline font-mono flex items-center gap-1 cursor-pointer"
                      >
                        <FileText className="w-3 h-3" aria-hidden="true" />
                        <span>Gợi ý mẫu</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleClearCurrentContent}
                        className="text-[11px] text-[var(--color-ink-2)] hover:text-rose-700 dark:hover:text-rose-400 font-mono cursor-pointer"
                      >
                        Xóa trắng
                      </button>
                    </div>
                  </div>
                  <textarea
                    id="builder-prompt-textarea"
                    rows={3}
                    value={currentSelectedQuestion.prompt}
                    placeholder={`Nhập nội dung đề bài câu hỏi số #${currentSelectedQuestion.stt} tại đây (hoặc bấm "Gợi ý mẫu" ở trên)...`}
                    onChange={(e) => {
                      const val = e.target.value;
                      setQuestions(prev => {
                        const n = [...prev];
                        n[currentSelectedIdx].prompt = val;
                        return n;
                      });
                    }}
                    className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-lg p-2.5 text-base sm:text-xs text-[var(--color-ink)] leading-relaxed focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] focus:outline-none"
                  />
                </div>

                {/* Special Block: Geometry Canvas */}
                {currentSelectedQuestion.type === 'GEOMETRY_CANVAS' && (
                  <div className="bg-[var(--color-paper)] p-4 rounded-xl border border-indigo-500/40 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-indigo-800 dark:text-indigo-300">
                      <div className="flex items-center gap-1.5">
                        <Shapes className="w-4 h-4 text-indigo-700 dark:text-indigo-400" aria-hidden="true" />
                        <span>Sơ Đồ Hình Học Vector 2D Tương Tác</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          aria-label="Chọn dạng hình học"
                          value={currentSelectedQuestion.geometryType || 'TRIANGLE'}
                          onChange={(e) => {
                            const gType = e.target.value as 'TRIANGLE' | 'CIRCLE' | 'POLYGON' | 'COORDINATE';
                            setQuestions(prev => {
                              const n = [...prev];
                              n[currentSelectedIdx] = { ...n[currentSelectedIdx], geometryType: gType };
                              return n;
                            });
                          }}
                          className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded px-2 py-1 text-[11px] text-[var(--color-ink)] font-semibold cursor-pointer"
                        >
                          <option value="TRIANGLE">Tam giác vuông (đường cao AH)</option>
                          <option value="CIRCLE">Đường tròn & Dây cung</option>
                          <option value="POLYGON">Đa giác (Hình thang)</option>
                          <option value="COORDINATE">Hệ trục tọa độ Oxy</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            const metrics = computeGeometryMetrics(currentSelectedQuestion);
                            const v = metrics.numericValue;
                            const unit = metrics.unit ? ` ${metrics.unit}` : '';
                            const opts = [
                              `${(v * 0.85).toFixed(2)}${unit}`,
                              `${v.toFixed(2)}${unit}`,
                              `${(v * 1.15).toFixed(2)}${unit}`,
                              `${(v * 1.35).toFixed(2)}${unit}`
                            ];
                            setQuestions(prev => {
                              const n = [...prev];
                              n[currentSelectedIdx] = {
                                ...n[currentSelectedIdx],
                                expectedAnswer: `${v.toFixed(2)}${unit}`,
                                options: opts,
                                correctAnswers: [1]
                              };
                              return n;
                            });
                            toast.success('Đã tự tính đáp số và sinh 4 phương án A-B-C-D!');
                          }}
                          className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold cursor-pointer"
                        >
                          Tự sinh phương án
                        </button>
                      </div>
                    </div>

                    {/* Nhập thông số kích thước động */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] bg-[var(--color-paper-2)] p-2.5 rounded-lg border border-[var(--color-rule)]">
                      {(currentSelectedQuestion.geometryType || 'TRIANGLE') === 'TRIANGLE' && (
                        <>
                          <div>
                            <label className="text-[var(--color-ink-2)] block mb-0.5">BH (cm)</label>
                            <input
                              type="number"
                              min="1"
                              step="0.5"
                              value={currentSelectedQuestion.bhLength ?? 4}
                              onChange={(e) => {
                                const val = Math.max(1, Number(e.target.value) || 1);
                                setQuestions(prev => {
                                  const n = [...prev];
                                  n[currentSelectedIdx] = { ...n[currentSelectedIdx], bhLength: val };
                                  return n;
                                });
                              }}
                              className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded px-2 py-1 font-mono"
                            />
                          </div>
                          <div>
                            <label className="text-[var(--color-ink-2)] block mb-0.5">CH (cm)</label>
                            <input
                              type="number"
                              min="1"
                              step="0.5"
                              value={currentSelectedQuestion.chLength ?? 9}
                              onChange={(e) => {
                                const val = Math.max(1, Number(e.target.value) || 1);
                                setQuestions(prev => {
                                  const n = [...prev];
                                  n[currentSelectedIdx] = { ...n[currentSelectedIdx], chLength: val };
                                  return n;
                                });
                              }}
                              className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded px-2 py-1 font-mono"
                            />
                          </div>
                        </>
                      )}

                      {currentSelectedQuestion.geometryType === 'CIRCLE' && (
                        <>
                          <div>
                            <label className="text-[var(--color-ink-2)] block mb-0.5">Bán kính R (cm)</label>
                            <input
                              type="number"
                              min="2"
                              step="0.5"
                              value={currentSelectedQuestion.radius ?? 5}
                              onChange={(e) => {
                                const val = Math.max(2, Number(e.target.value) || 2);
                                setQuestions(prev => {
                                  const n = [...prev];
                                  n[currentSelectedIdx] = { ...n[currentSelectedIdx], radius: val };
                                  return n;
                                });
                              }}
                              className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded px-2 py-1 font-mono"
                            />
                          </div>
                          <div>
                            <label className="text-[var(--color-ink-2)] block mb-0.5">Khoảng cách d (cm)</label>
                            <input
                              type="number"
                              min="0.5"
                              step="0.5"
                              value={currentSelectedQuestion.chordDist ?? 3}
                              onChange={(e) => {
                                const val = Math.max(0.5, Number(e.target.value) || 0.5);
                                setQuestions(prev => {
                                  const n = [...prev];
                                  n[currentSelectedIdx] = { ...n[currentSelectedIdx], chordDist: val };
                                  return n;
                                });
                              }}
                              className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded px-2 py-1 font-mono"
                            />
                          </div>
                        </>
                      )}

                      {currentSelectedQuestion.geometryType === 'POLYGON' && (
                        <>
                          <div>
                            <label className="text-[var(--color-ink-2)] block mb-0.5">Đáy nhỏ a (cm)</label>
                            <input
                              type="number"
                              min="1"
                              value={currentSelectedQuestion.widthA ?? 6}
                              onChange={(e) => {
                                const val = Math.max(1, Number(e.target.value) || 1);
                                setQuestions(prev => {
                                  const n = [...prev];
                                  n[currentSelectedIdx] = { ...n[currentSelectedIdx], widthA: val };
                                  return n;
                                });
                              }}
                              className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded px-2 py-1 font-mono"
                            />
                          </div>
                          <div>
                            <label className="text-[var(--color-ink-2)] block mb-0.5">Đáy lớn b (cm)</label>
                            <input
                              type="number"
                              min="1"
                              value={currentSelectedQuestion.widthB ?? 10}
                              onChange={(e) => {
                                const val = Math.max(1, Number(e.target.value) || 1);
                                setQuestions(prev => {
                                  const n = [...prev];
                                  n[currentSelectedIdx] = { ...n[currentSelectedIdx], widthB: val };
                                  return n;
                                });
                              }}
                              className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded px-2 py-1 font-mono"
                            />
                          </div>
                          <div>
                            <label className="text-[var(--color-ink-2)] block mb-0.5">Chiều cao h (cm)</label>
                            <input
                              type="number"
                              min="1"
                              value={currentSelectedQuestion.heightH ?? 4}
                              onChange={(e) => {
                                const val = Math.max(1, Number(e.target.value) || 1);
                                setQuestions(prev => {
                                  const n = [...prev];
                                  n[currentSelectedIdx] = { ...n[currentSelectedIdx], heightH: val };
                                  return n;
                                });
                              }}
                              className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded px-2 py-1 font-mono"
                            />
                          </div>
                        </>
                      )}

                      {currentSelectedQuestion.geometryType === 'COORDINATE' && (
                        <>
                          <div>
                            <label className="text-[var(--color-ink-2)] block mb-0.5">x₁ (Điểm A)</label>
                            <input
                              type="number"
                              value={currentSelectedQuestion.x1 ?? 1}
                              onChange={(e) => {
                                const val = Number(e.target.value) || 0;
                                setQuestions(prev => {
                                  const n = [...prev];
                                  n[currentSelectedIdx] = { ...n[currentSelectedIdx], x1: val };
                                  return n;
                                });
                              }}
                              className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded px-2 py-1 font-mono"
                            />
                          </div>
                          <div>
                            <label className="text-[var(--color-ink-2)] block mb-0.5">y₁ (Điểm A)</label>
                            <input
                              type="number"
                              value={currentSelectedQuestion.y1 ?? 2}
                              onChange={(e) => {
                                const val = Number(e.target.value) || 0;
                                setQuestions(prev => {
                                  const n = [...prev];
                                  n[currentSelectedIdx] = { ...n[currentSelectedIdx], y1: val };
                                  return n;
                                });
                              }}
                              className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded px-2 py-1 font-mono"
                            />
                          </div>
                          <div>
                            <label className="text-[var(--color-ink-2)] block mb-0.5">x₂ (Điểm B)</label>
                            <input
                              type="number"
                              value={currentSelectedQuestion.x2 ?? 5}
                              onChange={(e) => {
                                const val = Number(e.target.value) || 0;
                                setQuestions(prev => {
                                  const n = [...prev];
                                  n[currentSelectedIdx] = { ...n[currentSelectedIdx], x2: val };
                                  return n;
                                });
                              }}
                              className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded px-2 py-1 font-mono"
                            />
                          </div>
                          <div>
                            <label className="text-[var(--color-ink-2)] block mb-0.5">y₂ (Điểm B)</label>
                            <input
                              type="number"
                              value={currentSelectedQuestion.y2 ?? 5}
                              onChange={(e) => {
                                const val = Number(e.target.value) || 0;
                                setQuestions(prev => {
                                  const n = [...prev];
                                  n[currentSelectedIdx] = { ...n[currentSelectedIdx], y2: val };
                                  return n;
                                });
                              }}
                              className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded px-2 py-1 font-mono"
                            />
                          </div>
                        </>
                      )}

                      <div>
                        <label className="text-[var(--color-ink-2)] block mb-0.5">Đại lượng cần tìm</label>
                        <input
                          type="text"
                          value={currentSelectedQuestion.targetUnknown || ''}
                          placeholder="VD: x = AH"
                          onChange={(e) => {
                            const val = e.target.value;
                            setQuestions(prev => {
                              const n = [...prev];
                              n[currentSelectedIdx] = { ...n[currentSelectedIdx], targetUnknown: val };
                              return n;
                            });
                          }}
                          className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded px-2 py-1"
                        />
                      </div>
                      <div>
                        <label className="text-[var(--color-ink-2)] block mb-0.5">Đáp số chuẩn (nếu tự điền)</label>
                        <input
                          type="text"
                          value={currentSelectedQuestion.expectedAnswer || ''}
                          placeholder={String(computeGeometryMetrics(currentSelectedQuestion).numericValue)}
                          onChange={(e) => {
                            const val = e.target.value;
                            setQuestions(prev => {
                              const n = [...prev];
                              n[currentSelectedIdx] = { ...n[currentSelectedIdx], expectedAnswer: val };
                              return n;
                            });
                          }}
                          className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded px-2 py-1 font-mono"
                        />
                      </div>
                    </div>

                    <GeometryDiagramCanvas
                      config={{
                        geometryType: currentSelectedQuestion.geometryType || 'TRIANGLE',
                        bhLength: currentSelectedQuestion.bhLength,
                        chLength: currentSelectedQuestion.chLength,
                        radius: currentSelectedQuestion.radius,
                        chordDist: currentSelectedQuestion.chordDist,
                        widthA: currentSelectedQuestion.widthA,
                        widthB: currentSelectedQuestion.widthB,
                        heightH: currentSelectedQuestion.heightH,
                        x1: currentSelectedQuestion.x1,
                        y1: currentSelectedQuestion.y1,
                        x2: currentSelectedQuestion.x2,
                        y2: currentSelectedQuestion.y2,
                        targetUnknown: currentSelectedQuestion.targetUnknown
                      }}
                      hideSolution={false}
                    />
                  </div>
                )}

                {/* Hình Ảnh / Sơ Đồ Minh Họa (hỗ trợ IMAGE_MCQ, ESSAY, MULTIPLE_CHOICE hoặc bất kỳ câu nào có hình) */}
                {(currentSelectedQuestion.type === 'IMAGE_MCQ' ||
                  currentSelectedQuestion.type === 'ESSAY' ||
                  currentSelectedQuestion.type === 'MULTIPLE_CHOICE' ||
                  Boolean(currentSelectedQuestion.imageUrl)) && (
                  <div className="bg-[var(--color-paper)] p-4 rounded-xl border border-blue-500/40 space-y-3">
                    <div className="flex items-center justify-between text-xs font-bold text-blue-800 dark:text-blue-300">
                      <div className="flex items-center gap-1.5">
                        <ImageIcon className="w-4 h-4 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                        <span>Hình Ảnh Sơ Đồ Minh Họa</span>
                      </div>
                      <div className="flex items-center gap-2">
                        {currentSelectedQuestion.imageUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              setQuestions(prev => {
                                const n = [...prev];
                                n[currentSelectedIdx] = { ...n[currentSelectedIdx], imageUrl: '' };
                                return n;
                              });
                            }}
                            className="px-2 py-1 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 text-[11px] font-semibold cursor-pointer"
                          >
                            Xóa ảnh
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => imageUploadInputRef.current?.click()}
                          className="px-2.5 py-1 eg-btn-gradient text-white rounded text-[11px] font-bold flex items-center gap-1 cursor-pointer shadow-xs"
                        >
                          <Upload className="w-3 h-3" aria-hidden="true" />
                          <span>Tải ảnh từ máy</span>
                        </button>
                      </div>
                    </div>

                    {currentSelectedQuestion.imageUrl && (
                      <div className="w-full h-48 bg-[var(--color-paper-2)] rounded-lg border border-[var(--color-rule)] overflow-hidden flex items-center justify-center p-2">
                        <img
                          src={currentSelectedQuestion.imageUrl}
                          alt="Sơ đồ minh họa"
                          className="max-h-full max-w-full object-contain rounded"
                        />
                      </div>
                    )}

                    <div>
                      <label htmlFor="builder-image-caption" className="text-[11px] text-[var(--color-ink-2)] font-semibold block mb-1">
                        Chú thích hình ảnh / Sơ đồ:
                      </label>
                      <input
                        id="builder-image-caption"
                        type="text"
                        value={currentSelectedQuestion.imageCaption || ''}
                        placeholder="Nhập chú thích dưới hình minh họa..."
                        onChange={(e) => {
                          const val = e.target.value;
                          setQuestions(prev => {
                            const n = [...prev];
                            n[currentSelectedIdx] = { ...n[currentSelectedIdx], imageCaption: val };
                            return n;
                          });
                        }}
                        className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-lg px-2.5 py-1.5 text-xs text-[var(--color-ink)]"
                      />
                    </div>
                  </div>
                )}

                {/* Special Block: Code Debug / IDE */}
                {currentSelectedQuestion.type === 'CODE_DEBUG' && (
                  <div className="bg-[var(--color-paper)] p-4 rounded-xl border border-cyan-500/30 space-y-3">
                    <div className="flex items-center justify-between text-xs font-bold text-cyan-800 dark:text-cyan-300">
                      <div className="flex items-center gap-1.5">
                        <Code2 className="w-4 h-4 text-cyan-700 dark:text-cyan-400" aria-hidden="true" />
                        <label htmlFor="builder-buggy-code">Mã nguồn có lỗi (Đề bài Debug)</label>
                      </div>
                      <select
                        aria-label="Chọn ngôn ngữ lập trình"
                        value={currentSelectedQuestion.codeLanguage || 'cpp'}
                        onChange={(e) => {
                          const val = e.target.value;
                          setQuestions(prev => {
                            const n = [...prev];
                            n[currentSelectedIdx] = { ...n[currentSelectedIdx], codeLanguage: val };
                            return n;
                          });
                        }}
                        className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded px-2 py-0.5 text-[11px] font-mono text-[var(--color-ink)]"
                      >
                        <option value="cpp">C++ 17</option>
                        <option value="c">C</option>
                        <option value="python">Python 3</option>
                        <option value="javascript">JavaScript</option>
                        <option value="java">Java</option>
                        <option value="sql">SQL</option>
                      </select>
                    </div>

                    <div className="bg-slate-900 dark:bg-slate-950 p-3 rounded-lg border border-slate-700 font-mono text-xs">
                      <textarea
                        id="builder-buggy-code"
                        rows={4}
                        placeholder="// Nhập đoạn mã nguồn có lỗi tại đây..."
                        value={currentSelectedQuestion.buggyCode || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setQuestions(prev => {
                            const n = [...prev];
                            n[currentSelectedIdx] = { ...n[currentSelectedIdx], buggyCode: val };
                            return n;
                          });
                        }}
                        className="w-full bg-transparent text-rose-300 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label htmlFor="builder-fixed-code" className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 block mb-1">
                        Mã nguồn đúng sau khi sửa (dùng đối chiếu khi chấm dạng sửa code tự do):
                      </label>
                      <div className="bg-slate-900 dark:bg-slate-950 p-3 rounded-lg border border-emerald-700/50 font-mono text-xs">
                        <textarea
                          id="builder-fixed-code"
                          rows={3}
                          placeholder="// Nhập đoạn mã đúng chuẩn (tùy chọn nếu chấm trắc nghiệm A-D)..."
                          value={currentSelectedQuestion.fixedCode || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setQuestions(prev => {
                              const n = [...prev];
                              n[currentSelectedIdx] = { ...n[currentSelectedIdx], fixedCode: val };
                              return n;
                            });
                          }}
                          className="w-full bg-transparent text-emerald-300 focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Special Block: Fill in the Blank */}
                {currentSelectedQuestion.type === 'FILL_IN_BLANK' && (() => {
                  const template = currentSelectedQuestion.blankTemplate || '';
                  const matches = template.match(/\[blank_\d+\]/gi) || [];
                  const slotCount = Math.max(1, matches.length);
                  const answersArr = currentSelectedQuestion.blankAnswers || [];

                  return (
                    <div className="bg-[var(--color-paper)] p-4 rounded-xl border border-amber-500/40 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label htmlFor="builder-fill-blank" className="flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300">
                          <PenTool className="w-4 h-4 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                          <span>Mẫu Câu Điền Chỗ Trống (Dùng [blank_1], [blank_2]...)</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const nextSlot = matches.length + 1;
                            const nextTpl = `${template}${template.endsWith(' ') || !template ? '' : ' '}[blank_${nextSlot}]`;
                            setQuestions(prev => {
                              const n = [...prev];
                              n[currentSelectedIdx] = { ...n[currentSelectedIdx], blankTemplate: nextTpl };
                              return n;
                            });
                          }}
                          className="px-2 py-1 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-800 dark:text-amber-300 text-[11px] font-bold cursor-pointer"
                        >
                          + Chèn [blank_{matches.length + 1}]
                        </button>
                      </div>
                      <textarea
                        id="builder-fill-blank"
                        rows={2}
                        placeholder="VD: Thuật toán QuickSort có độ phức tạp trung bình là [blank_1]."
                        value={template}
                        onChange={(e) => {
                          const val = e.target.value;
                          setQuestions(prev => {
                            const n = [...prev];
                            n[currentSelectedIdx] = { ...n[currentSelectedIdx], blankTemplate: val };
                            return n;
                          });
                        }}
                        className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-lg p-2.5 text-base sm:text-xs text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                      />

                      <div className="space-y-2 bg-[var(--color-paper-2)] p-3 rounded-lg border border-[var(--color-rule)]">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-bold text-[var(--color-ink)]">Đáp án chuẩn xác cho từng chỗ trống:</span>
                          <span className="text-[var(--color-ink-2)]">Ngăn cách từ đồng nghĩa bằng dấu <code>|</code></span>
                        </div>
                        {Array.from({ length: slotCount }).map((_, sIdx) => (
                          <div key={sIdx} className="flex items-center gap-2">
                            <span className="px-2 py-1 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 font-mono text-[11px] font-bold shrink-0">
                              [blank_{sIdx + 1}]
                            </span>
                            <input
                              type="text"
                              value={answersArr[sIdx] || ''}
                              placeholder="VD: liên tiếp | liền kề | kế tiếp"
                              onChange={(e) => {
                                const val = e.target.value;
                                setQuestions(prev => {
                                  const n = [...prev];
                                  const nextAns = [...(n[currentSelectedIdx].blankAnswers || [])];
                                  nextAns[sIdx] = val;
                                  n[currentSelectedIdx] = { ...n[currentSelectedIdx], blankAnswers: nextAns };
                                  return n;
                                });
                              }}
                              className="flex-1 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-lg px-2.5 py-1.5 text-xs font-mono text-[var(--color-ink)]"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                {/* Special Block: Audio / Video */}
                {currentSelectedQuestion.type === 'AUDIO_LISTENING' && (
                  <div className="bg-[var(--color-paper)] p-4 rounded-xl border border-pink-500/40 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-pink-800 dark:text-pink-300">
                      <div className="flex items-center gap-1.5">
                        <Volume2 className="w-4 h-4 text-pink-700 dark:text-pink-400" aria-hidden="true" />
                        <span>Trình phát âm thanh</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <label className="text-[11px] font-normal text-[var(--color-ink-2)] flex items-center gap-1">
                          <span>Giới hạn nghe:</span>
                          <input
                            type="number"
                            min="1"
                            max="10"
                            value={currentSelectedQuestion.playLimit || 2}
                            onChange={(e) => {
                              const val = Math.max(1, Number(e.target.value) || 2);
                              setQuestions(prev => {
                                const n = [...prev];
                                n[currentSelectedIdx] = { ...n[currentSelectedIdx], playLimit: val };
                                return n;
                              });
                            }}
                            className="w-12 bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded px-1.5 py-0.5 text-center font-mono font-bold text-[var(--color-ink)]"
                          />
                          <span>lần</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => audioUploadInputRef.current?.click()}
                          className="px-2.5 py-1 bg-pink-700 hover:bg-pink-600 text-white rounded text-[11px] font-bold cursor-pointer"
                        >
                          Tải tệp âm thanh
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 bg-[var(--color-paper-2)] p-3 rounded-lg border border-[var(--color-rule)]">
                      <button
                        type="button"
                        aria-label={isPlayingAudio ? 'Tạm dừng âm thanh' : 'Phát âm thanh'}
                        onClick={() => {
                          if (!currentSelectedQuestion.audioUrl) {
                            toast.error('Chưa tải tệp âm thanh nào cho câu hỏi này!');
                            return;
                          }
                          if (audioPlaysCount >= (currentSelectedQuestion.playLimit || 2)) {
                            toast.error('Đã đạt giới hạn số lần nghe thử!');
                            return;
                          }
                          if (!isPlayingAudio) {
                            setAudioPlaysCount(prev => prev + 1);
                            setIsPlayingAudio(true);
                            if (audioPlayerRef.current) audioPlayerRef.current.play();
                          } else {
                            setIsPlayingAudio(false);
                            if (audioPlayerRef.current) audioPlayerRef.current.pause();
                          }
                        }}
                        className="w-8 h-8 rounded-full bg-pink-600 hover:bg-pink-500 text-white flex items-center justify-center transition cursor-pointer shrink-0"
                      >
                        {isPlayingAudio ? <Pause className="w-4 h-4" aria-hidden="true" /> : <Play className="w-4 h-4 fill-current ml-0.5" aria-hidden="true" />}
                      </button>

                      {currentSelectedQuestion.audioUrl && (
                        <audio
                          ref={audioPlayerRef}
                          src={currentSelectedQuestion.audioUrl}
                          onEnded={() => setIsPlayingAudio(false)}
                          className="hidden"
                        />
                      )}

                      <div className="flex-1 flex items-center gap-0.5 h-6">
                        {Array.from({ length: 32 }).map((_, barIdx) => (
                          <div
                            key={barIdx}
                            style={{ height: `${Math.sin(barIdx) * 10 + 12}px` }}
                            className={`flex-1 rounded-full transition-all ${
                              isPlayingAudio ? 'bg-pink-500' : 'bg-slate-400 dark:bg-slate-700'
                            }`}
                          />
                        ))}
                      </div>
                      <span className="font-mono text-[11px] text-[var(--color-ink-2)] truncate max-w-[140px]">
                        {currentSelectedQuestion.audioName || 'Chưa tải tệp audio'}
                      </span>
                    </div>
                  </div>
                )}

                {/* Special Block: Coding Problem */}
                {currentSelectedQuestion.type === 'CODING_PROBLEM' && (() => {
                  const testRunState = codeTestResults[currentSelectedQuestion.stt];
                  return (
                    <div className="bg-[var(--color-paper)] p-4 rounded-xl border border-purple-500/40 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-purple-800 dark:text-purple-300">
                        <div className="flex items-center gap-1.5">
                          <Terminal className="w-4 h-4 text-purple-700 dark:text-purple-400" aria-hidden="true" />
                          <label htmlFor="builder-starter-code">Mã khởi đầu & bộ kiểm thử</label>
                        </div>
                        <div className="flex items-center gap-2">
                          <select
                            aria-label="Ngôn ngữ lập trình"
                            value={currentSelectedQuestion.codeLanguage || 'python'}
                            onChange={(e) => {
                              const lang = e.target.value;
                              setQuestions(prev => {
                                const n = [...prev];
                                n[currentSelectedIdx] = { ...n[currentSelectedIdx], codeLanguage: lang };
                                return n;
                              });
                            }}
                            className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded px-2 py-1 text-[11px] font-mono text-[var(--color-ink)]"
                          >
                            <option value="python">Python 3 (Chấm trực tiếp)</option>
                            <option value="javascript">JavaScript (Chấm trực tiếp)</option>
                            <option value="cpp">C++ 17</option>
                            <option value="c">C</option>
                            <option value="sql">SQL (SQL Sandbox)</option>
                          </select>
                          <button
                            type="button"
                            disabled={testRunState?.running}
                            onClick={() => handleRunCodeTestCases(currentSelectedIdx)}
                            className="px-2.5 py-1 eg-btn-gradient text-white rounded text-[11px] font-bold flex items-center gap-1 cursor-pointer shadow-xs disabled:opacity-60"
                          >
                            <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                            <span>{testRunState?.running ? 'Đang chạy...' : 'Chạy kiểm thử'}</span>
                          </button>
                        </div>
                      </div>

                      <div className="bg-slate-900 dark:bg-slate-950 p-3 rounded-lg border border-slate-700 font-mono text-xs text-purple-200">
                        <textarea
                          id="builder-starter-code"
                          rows={6}
                          placeholder="// Nhập mã khởi đầu hoặc lời giải mẫu để kiểm chứng testcase..."
                          value={currentSelectedQuestion.starterCode || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setQuestions(prev => {
                              const n = [...prev];
                              n[currentSelectedIdx] = { ...n[currentSelectedIdx], starterCode: val };
                              return n;
                            });
                          }}
                          className="w-full bg-transparent text-purple-200 focus:outline-none"
                        />
                      </div>

                      <div className="p-3 bg-[var(--color-paper-2)] rounded-lg border border-[var(--color-rule)] space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold text-[var(--color-ink)]">Bộ kiểm thử (Test Cases):</span>
                          <button
                            type="button"
                            onClick={() => {
                              setQuestions(prev => {
                                const n = [...prev];
                                const curTcs = [...(n[currentSelectedIdx].testCases || [])];
                                curTcs.push({ input: '', expectedOutput: '', isHidden: false });
                                n[currentSelectedIdx] = { ...n[currentSelectedIdx], testCases: curTcs };
                                return n;
                              });
                            }}
                            className="px-2 py-0.5 rounded bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-bold cursor-pointer"
                          >
                            + Thêm Testcase
                          </button>
                        </div>

                        {(currentSelectedQuestion.testCases || []).map((tc, tcIdx) => (
                          <div key={tcIdx} className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center bg-[var(--color-paper)] p-2 rounded border border-[var(--color-rule)] text-[11px] font-mono">
                            <input
                              type="text"
                              value={tc.input}
                              placeholder="Đầu vào (VD: n = 5)"
                              onChange={(e) => {
                                const val = e.target.value;
                                setQuestions(prev => {
                                  const n = [...prev];
                                  const list = [...(n[currentSelectedIdx].testCases || [])];
                                  list[tcIdx] = { ...list[tcIdx], input: val };
                                  n[currentSelectedIdx] = { ...n[currentSelectedIdx], testCases: list };
                                  return n;
                                });
                              }}
                              className="sm:col-span-5 bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded px-2 py-1 text-[var(--color-ink)]"
                            />
                            <input
                              type="text"
                              value={tc.expectedOutput}
                              placeholder="Đầu ra mong đợi (VD: 120)"
                              onChange={(e) => {
                                const val = e.target.value;
                                setQuestions(prev => {
                                  const n = [...prev];
                                  const list = [...(n[currentSelectedIdx].testCases || [])];
                                  list[tcIdx] = { ...list[tcIdx], expectedOutput: val };
                                  n[currentSelectedIdx] = { ...n[currentSelectedIdx], testCases: list };
                                  return n;
                                });
                              }}
                              className="sm:col-span-4 bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded px-2 py-1 text-emerald-700 dark:text-emerald-400 font-bold"
                            />
                            <label className="sm:col-span-2 flex items-center gap-1 cursor-pointer text-[var(--color-ink-2)]">
                              <input
                                type="checkbox"
                                checked={Boolean(tc.isHidden)}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setQuestions(prev => {
                                    const n = [...prev];
                                    const list = [...(n[currentSelectedIdx].testCases || [])];
                                    list[tcIdx] = { ...list[tcIdx], isHidden: checked };
                                    n[currentSelectedIdx] = { ...n[currentSelectedIdx], testCases: list };
                                    return n;
                                  });
                                }}
                              />
                              <span>Ẩn</span>
                            </label>
                            <button
                              type="button"
                              aria-label="Xóa testcase"
                              onClick={() => {
                                setQuestions(prev => {
                                  const n = [...prev];
                                  const list = (n[currentSelectedIdx].testCases || []).filter((_, i) => i !== tcIdx);
                                  n[currentSelectedIdx] = { ...n[currentSelectedIdx], testCases: list };
                                  return n;
                                });
                              }}
                              className="sm:col-span-1 p-1 text-rose-600 hover:bg-rose-500/10 rounded cursor-pointer flex justify-center"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}

                        {testRunState && !testRunState.running && (
                          <div className="pt-2 space-y-1">
                            {testRunState.compilerUnavailable && (
                              <div className="p-2 rounded bg-amber-500/15 border border-amber-500/40 text-amber-800 dark:text-amber-300 text-[11px]">
                                {testRunState.message}
                              </div>
                            )}
                            {testRunState.results && testRunState.results.map((r, rIdx) => (
                              <div
                                key={rIdx}
                                className={`p-2 rounded border text-[11px] font-mono flex items-center justify-between gap-2 ${
                                  r.passed
                                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                                    : 'bg-rose-500/10 border-rose-500/30 text-rose-800 dark:text-rose-300'
                                }`}
                              >
                                <span className="truncate">Test #{rIdx + 1} ({r.input}): Thực tế = "{r.actual}" | Kỳ vọng = "{r.expected}"</span>
                                <span className="font-bold shrink-0">{r.passed ? 'PASS' : 'FAIL'}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Special Block: Essay Config */}
                {currentSelectedQuestion.type === 'ESSAY' && (
                  <div className="bg-[var(--color-paper)] p-4 rounded-xl border border-rose-500/30 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-rose-800 dark:text-rose-300">
                      <span>Cấu hình câu hỏi Tự luận</span>
                      <div className="flex items-center gap-2 font-normal text-[11px]">
                        <label className="flex items-center gap-1 text-[var(--color-ink-2)]">
                          <span>Hình thức nộp:</span>
                          <select
                            value={currentSelectedQuestion.submissionMethod || 'TEXT_EDITOR'}
                            onChange={(e) => {
                              const method = e.target.value as 'TEXT_EDITOR' | 'FILE_UPLOAD' | 'HYBRID_TEXT_FILE';
                              setQuestions(prev => {
                                const n = [...prev];
                                n[currentSelectedIdx] = { ...n[currentSelectedIdx], submissionMethod: method };
                                return n;
                              });
                            }}
                            className="bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded px-2 py-1 text-[var(--color-ink)] font-semibold"
                          >
                            <option value="TEXT_EDITOR">Gõ trực tiếp</option>
                            <option value="FILE_UPLOAD">Chụp giấy / Tải tệp</option>
                            <option value="HYBRID_TEXT_FILE">Kết hợp gõ + ảnh</option>
                          </select>
                        </label>
                        <label className="flex items-center gap-1 text-[var(--color-ink-2)]">
                          <span>Tối thiểu:</span>
                          <input
                            type="number"
                            min="0"
                            step="10"
                            value={currentSelectedQuestion.minWords ?? 50}
                            onChange={(e) => {
                              const val = Math.max(0, Number(e.target.value) || 0);
                              setQuestions(prev => {
                                const n = [...prev];
                                n[currentSelectedIdx] = { ...n[currentSelectedIdx], minWords: val };
                                return n;
                              });
                            }}
                            className="w-16 bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded px-2 py-1 font-mono text-center text-[var(--color-ink)]"
                          />
                          <span>từ</span>
                        </label>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="builder-grading-guide" className="text-[11px] font-semibold text-[var(--color-ink-2)] block mb-1">
                        Đáp án / Barem hướng dẫn chấm (ẩn với thí sinh):
                      </label>
                      <textarea
                        id="builder-grading-guide"
                        rows={2}
                        placeholder="Nhập các ý chính hoặc barem chấm điểm tự luận..."
                        value={currentSelectedQuestion.gradingGuide || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setQuestions(prev => {
                            const n = [...prev];
                            n[currentSelectedIdx] = { ...n[currentSelectedIdx], gradingGuide: val };
                            return n;
                          });
                        }}
                        className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-lg p-2 text-xs text-[var(--color-ink)]"
                      />
                    </div>

                    {/* Tệp tài liệu / Nguyên liệu đề bài cho câu hỏi thực hành */}
                    <div className="pt-2 border-t border-[var(--color-rule)] space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-[var(--color-ink-2)] flex items-center gap-1.5">
                          <Paperclip className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                          <span>Tệp tài liệu / nguyên liệu phát kèm câu này (VD: logo.png, data.xlsx, starter.sql):</span>
                        </span>
                        <label className="px-2.5 py-1 rounded-lg bg-[var(--color-electric)]/12 hover:bg-[var(--color-electric)]/20 text-blue-700 dark:text-[var(--color-azure)] border border-[var(--color-azure)]/35 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition">
                          {isUploadingAttachment ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Upload className="w-3.5 h-3.5" />
                          )}
                          <span>Đính kèm tài liệu</span>
                          <input
                            type="file"
                            className="hidden"
                            disabled={isUploadingAttachment}
                            accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.md,.json,.xml,.sql,.vpp,.zip,.rar,.7z,.png,.jpg,.jpeg,.webp,.gif,.py,.cpp,.c,.h,.java,.cs"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handleQuestionAttachmentUpload(f);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>

                      {Array.isArray(currentSelectedQuestion.attachments) && currentSelectedQuestion.attachments.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {currentSelectedQuestion.attachments.map((att, attIdx) => (
                            <div
                              key={`${att.fileUrl}-${attIdx}`}
                              className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[11px]"
                            >
                              <Download className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                              <span className="font-medium text-[var(--color-ink)] truncate max-w-[220px]" title={att.fileName}>
                                {att.fileName}
                              </span>
                              {att.fileSize ? (
                                <span className="font-mono text-[10px] text-[var(--color-muted)]">
                                  ({att.fileSize >= 1024 * 1024
                                    ? `${(att.fileSize / (1024 * 1024)).toFixed(1)} MB`
                                    : `${Math.max(1, Math.round(att.fileSize / 1024))} KB`})
                                </span>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => handleRemoveQuestionAttachment(attIdx)}
                                title="Gỡ tệp tài liệu này"
                                aria-label={`Gỡ tệp ${att.fileName}`}
                                className="p-0.5 rounded hover:bg-rose-500/15 text-rose-600 dark:text-rose-400 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Question Bank Metadata: Difficulty, Chapter, Tags */}
                <div className="p-3.5 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="builder-q-difficulty" className="block text-[11px] font-bold text-[var(--color-ink-2)] mb-1">
                      Độ khó câu hỏi
                    </label>
                    <select
                      id="builder-q-difficulty"
                      value={currentSelectedQuestion.difficulty || 'MEDIUM'}
                      onChange={(e) => {
                        const val = e.target.value as 'EASY' | 'MEDIUM' | 'HARD';
                        setQuestions(prev => {
                          const next = [...prev];
                          next[currentSelectedIdx] = { ...next[currentSelectedIdx], difficulty: val };
                          return next;
                        });
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-xs font-semibold text-[var(--color-ink)]"
                    >
                      <option value="EASY">Dễ</option>
                      <option value="MEDIUM">Trung bình</option>
                      <option value="HARD">Khó</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="builder-q-chapter" className="block text-[11px] font-bold text-[var(--color-ink-2)] mb-1">
                      Chương / Chủ đề
                    </label>
                    <input
                      id="builder-q-chapter"
                      type="text"
                      value={currentSelectedQuestion.chapter || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setQuestions(prev => {
                          const next = [...prev];
                          next[currentSelectedIdx] = { ...next[currentSelectedIdx], chapter: val };
                          return next;
                        });
                      }}
                      placeholder="VD: Chương 3 - OOP"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-xs text-[var(--color-ink)]"
                    />
                  </div>
                  <div>
                    <label htmlFor="builder-q-tags" className="block text-[11px] font-bold text-[var(--color-ink-2)] mb-1">
                      Nhãn phân loại (cách nhau dấu phẩy)
                    </label>
                    <input
                      id="builder-q-tags"
                      type="text"
                      value={(currentSelectedQuestion.tags || []).join(', ')}
                      onChange={(e) => {
                        const tags = e.target.value.split(',').map((t) => t.trim()).filter(Boolean);
                        setQuestions(prev => {
                          const next = [...prev];
                          next[currentSelectedIdx] = { ...next[currentSelectedIdx], tags };
                          return next;
                        });
                      }}
                      placeholder="VD: oop, inheritance"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-xs text-[var(--color-ink)]"
                    />
                  </div>
                </div>

                {/* Quiz Arena Countdown Time Selector */}
                <div className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                  isQuizArenaMode
                    ? 'bg-blue-500/10 border-[var(--color-azure)]/40 shadow-sm'
                    : 'bg-[var(--color-paper)] border-[var(--color-rule)]'
                }`}>
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-[var(--color-electric)]/15 text-blue-700 dark:text-[var(--color-azure)] border border-[var(--color-azure)]/30 flex items-center justify-center font-bold">
                      <Clock className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-[var(--color-ink)] flex flex-wrap items-center gap-2">
                        <span>Thời lượng đếm ngược:</span>
                        <span className="px-2 py-0.5 rounded-md bg-[var(--color-electric)]/15 text-blue-700 dark:text-[var(--color-azure)] border border-[var(--color-azure)]/30 font-mono text-xs font-black shadow-xs">
                          {currentSelectedQuestion.timeLimitSeconds || 20} GIÂY
                        </span>
                        {isQuizArenaMode && (
                          <span className="px-2 py-0.5 rounded-full eg-glass-pill text-[11px] font-bold flex items-center gap-1">
                            <Flame className="w-3 h-3 text-blue-700 dark:text-[var(--color-azure)]" aria-hidden="true" />
                            Điểm thưởng tốc độ
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--color-ink-2)] mt-0.5">
                        Thí sinh trả lời càng nhanh sẽ nhận được điểm thưởng tốc độ càng cao
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {[10, 15, 20, 30, 45, 60, 90, 120].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        aria-pressed={(currentSelectedQuestion.timeLimitSeconds || 20) === sec}
                        onClick={() => {
                          setQuestions(prev => {
                            const next = [...prev];
                            next[currentSelectedIdx].timeLimitSeconds = sec;
                            return next;
                          });
                        }}
                        className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold transition cursor-pointer ${
                          (currentSelectedQuestion.timeLimitSeconds || 20) === sec
                            ? 'bg-[var(--color-royal)] text-white shadow-sm ring-2 ring-[var(--color-royal)]/40'
                            : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                </div>

                {/* Options List (For Multiple Choice, Geometry, Image MCQ, Audio) */}
                {(['MULTIPLE_CHOICE', 'IMAGE_MCQ', 'AUDIO_LISTENING', 'GEOMETRY_CANVAS'].includes(currentSelectedQuestion.type) || currentSelectedQuestion.options?.length > 0) && (
                  <div className="bg-[var(--color-paper)] p-4 rounded-xl border border-[var(--color-rule)] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-[var(--color-ink)]">
                      <div className="flex items-center gap-2">
                        <span>Phương án trả lời ({currentSelectedQuestion.options.length}):</span>
                        <span className="text-[11px] text-[var(--color-ink-2)] font-normal">
                          {currentSelectedQuestion.selectionMode === 'MULTIPLE' ? '(Tích chọn nhiều đáp án đúng)' : '(Bấm chữ cái để chọn đáp án đúng)'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {currentSelectedQuestion.selectionMode === 'MULTIPLE' && (
                          <select
                            aria-label="Quy tắc chấm điểm câu nhiều đáp án"
                            value={currentSelectedQuestion.scoringMode || 'PARTIAL_NEGATIVE'}
                            onChange={(e) => {
                              const mode = e.target.value as 'ALL_OR_NOTHING' | 'PARTIAL_CREDIT' | 'PARTIAL_NEGATIVE';
                              setQuestions(prev => {
                                const n = [...prev];
                                n[currentSelectedIdx] = { ...n[currentSelectedIdx], scoringMode: mode };
                                return n;
                              });
                            }}
                            className="px-2 py-0.5 rounded bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[11px] border border-amber-500/35 font-semibold cursor-pointer"
                            title="Chọn công thức tính điểm cho câu nhiều lựa chọn"
                          >
                            <option value="PARTIAL_NEGATIVE">Trừ lùi: max(0, đúng − sai) / tổng đúng</option>
                            <option value="PARTIAL_CREDIT">Từng phần nghiêm ngặt (dính sai = 0đ)</option>
                            <option value="ALL_OR_NOTHING">Đúng tuyệt đối (thiếu/sai = 0đ)</option>
                          </select>
                        )}
                        <button
                          type="button"
                          aria-pressed={currentSelectedQuestion.selectionMode === 'MULTIPLE'}
                          onClick={() => {
                            const nextMode = currentSelectedQuestion.selectionMode === 'MULTIPLE' ? 'SINGLE' : 'MULTIPLE';
                            setQuestions(prev => {
                              const n = [...prev];
                              n[currentSelectedIdx] = {
                                ...n[currentSelectedIdx],
                                selectionMode: nextMode,
                                scoringMode:
                                  nextMode === 'MULTIPLE'
                                    ? (n[currentSelectedIdx].scoringMode || 'PARTIAL_NEGATIVE')
                                    : 'ALL_OR_NOTHING'
                              };
                              return n;
                            });
                          }}
                          className="px-2 py-0.5 rounded bg-[var(--color-electric)]/15 hover:bg-[var(--color-electric)]/25 text-blue-700 dark:text-[var(--color-azure)] text-[11px] border border-[var(--color-azure)]/30 cursor-pointer"
                        >
                          {currentSelectedQuestion.selectionMode === 'MULTIPLE' ? 'Đa Đáp Án' : 'Đơn Đáp Án'}
                        </button>
                        {currentSelectedQuestion.options.length < 6 && (
                          <button
                            type="button"
                            onClick={() => handleAddOption(currentSelectedIdx)}
                            className="px-2 py-0.5 rounded bg-[var(--color-electric)]/15 hover:bg-[var(--color-electric)]/25 text-blue-700 dark:text-[var(--color-azure)] border border-[var(--color-azure)]/40 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" aria-hidden="true" />
                            <span>Thêm ({String.fromCharCode(65 + currentSelectedQuestion.options.length)})</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="space-y-2">
                      {currentSelectedQuestion.options.map((opt, oIdx) => {
                        const isCorrect = currentSelectedQuestion.correctAnswers.includes(oIdx);
                        const KAHOOT_THEMES = [
                          { bg: 'bg-rose-700', text: 'text-white', icon: '▲', label: 'A' },
                          { bg: 'bg-blue-700', text: 'text-white', icon: '◆', label: 'B' },
                          { bg: 'bg-amber-400', text: 'text-slate-950', icon: '●', label: 'C' },
                          { bg: 'bg-emerald-700', text: 'text-white', icon: '■', label: 'D' },
                          { bg: 'bg-purple-700', text: 'text-white', icon: '⬟', label: 'E' },
                          { bg: 'bg-cyan-700', text: 'text-white', icon: '★', label: 'F' }
                        ];
                        const kahoot = KAHOOT_THEMES[oIdx % KAHOOT_THEMES.length];

                        return (
                          <div
                            key={oIdx}
                            className={`p-2.5 rounded-xl border flex items-center justify-between transition ${
                              isCorrect
                                ? 'border-[var(--color-azure)] bg-[var(--color-electric)]/10 shadow-xs'
                                : 'border-[var(--color-rule)] bg-[var(--color-paper-2)]'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 flex-1 min-w-0">
                              <button
                                type="button"
                                aria-pressed={isCorrect}
                                aria-label={`Đặt phương án ${String.fromCharCode(65 + oIdx)} làm đáp án đúng`}
                                onClick={() => handleToggleAnswer(currentSelectedIdx, oIdx)}
                                className={`w-7 h-7 rounded-lg flex items-center justify-center font-mono text-xs font-bold shrink-0 transition cursor-pointer ${
                                  isCorrect
                                    ? 'eg-btn-gradient text-white shadow-sm ring-2 ring-[var(--color-azure)]/50'
                                    : isQuizArenaMode
                                    ? `${kahoot.bg} ${kahoot.text} shadow-xs hover:opacity-90`
                                    : 'border border-[var(--color-rule)] bg-[var(--color-paper)] text-[var(--color-ink-2)] hover:border-[var(--color-azure)] hover:text-[var(--color-ink)]'
                                }`}
                                title="Bấm để đặt làm đáp án đúng"
                              >
                                {isQuizArenaMode ? (
                                  <span className="flex items-center gap-0.5 text-[11px]">
                                    <span className="text-[11px]">{kahoot.icon}</span>
                                    <span>{kahoot.label}</span>
                                  </span>
                                ) : (
                                  String.fromCharCode(65 + oIdx)
                                )}
                              </button>
                              <textarea
                                rows={opt.includes('\n') ? Math.min(4, opt.split('\n').length) : 1}
                                aria-label={`Nội dung phương án ${String.fromCharCode(65 + oIdx)}`}
                                value={opt}
                                placeholder={`Nhập phương án ${String.fromCharCode(65 + oIdx)}...`}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setQuestions(prev => {
                                    const next = [...prev];
                                    next[currentSelectedIdx].options[oIdx] = val;
                                    return next;
                                  });
                                }}
                                className={`text-base sm:text-xs bg-transparent focus:outline-none flex-1 resize-y leading-relaxed ${
                                  isCorrect ? 'text-blue-700 dark:text-[var(--color-azure)] font-semibold' : 'text-[var(--color-ink)]'
                                }`}
                              />
                            </div>
                            <div className="flex items-center gap-1 shrink-0 ml-2">
                              {isCorrect && (
                                <span className="px-2 py-0.5 rounded-full eg-btn-gradient text-white font-mono text-[11px] font-bold flex items-center gap-0.5 shadow-xs">
                                  <Check className="w-2.5 h-2.5 stroke-[3]" aria-hidden="true" />
                                  <span>Đúng</span>
                                </span>
                              )}
                              {currentSelectedQuestion.options.length > 2 && (
                                <button
                                  type="button"
                                  aria-label={`Xóa phương án ${String.fromCharCode(65 + oIdx)}`}
                                  onClick={() => handleRemoveOption(currentSelectedIdx, oIdx)}
                                  className="p-1 rounded text-[var(--color-ink-2)] hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                                  title={`Xóa phương án ${String.fromCharCode(65 + oIdx)}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Explanation Card */}
                <div className="bg-[var(--color-paper)] p-4 rounded-xl border border-[var(--color-rule)] space-y-2">
                  <label htmlFor="builder-explanation-textarea" className="text-xs font-bold text-[var(--color-ink)] block">
                    Lời giải thích chi tiết & Căn cứ giáo trình:
                  </label>
                  <textarea
                    id="builder-explanation-textarea"
                    rows={2}
                    value={currentSelectedQuestion.explanation || ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setQuestions(prev => {
                        const n = [...prev];
                        n[currentSelectedIdx].explanation = val;
                        return n;
                      });
                    }}
                    placeholder="Giải thích vì sao phương án trên là chính xác để thí sinh đối chiếu sau khi công bố kết quả..."
                    className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-lg p-2.5 text-base sm:text-xs text-[var(--color-ink)] leading-relaxed focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] focus:outline-none"
                  />
                </div>

              </div>
            </div>
          )}

        </main>

        {/* ----------------------------------------------------------------------- */}
        {/* 3.3 PHOTOSHOP RIGHT DOCKED PANELS (LAYERS & INSPECTOR - 320px)           */}
        {/* ----------------------------------------------------------------------- */}
        <aside className="w-80 border-l border-[var(--color-rule)] bg-[var(--color-paper)] text-[var(--color-ink)] flex flex-col h-full shrink-0 z-30 shadow-xl">
          {/* Panel Header Tabs (Capsule Bento Glass Style) */}
          <div className="h-11 px-2 border-b border-[var(--color-rule)] bg-[var(--color-paper-2)] flex items-center justify-between text-xs shrink-0 overflow-x-auto sidebar-scrollbar">
            <div className="flex items-center gap-1 p-1 rounded-full bg-[var(--color-paper)] border border-[var(--color-rule)]">
              <button
                type="button"
                aria-pressed={activeRightTab === 'LAYERS'}
                onClick={() => setActiveRightTab('LAYERS')}
                className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold flex items-center gap-1 cursor-pointer transition-all whitespace-nowrap ${
                  activeRightTab === 'LAYERS' ? 'eg-glass-pill shadow-xs text-[var(--color-ink)]' : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                }`}
              >
                <Layers className="w-3 h-3" />
                <span>Layers ({questions.length})</span>
              </button>

              <button
                type="button"
                aria-pressed={activeRightTab === 'PROPERTIES'}
                onClick={() => setActiveRightTab('PROPERTIES')}
                className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold flex items-center gap-1 cursor-pointer transition-all whitespace-nowrap ${
                  activeRightTab === 'PROPERTIES' ? 'eg-glass-pill shadow-xs text-[var(--color-ink)]' : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                }`}
              >
                <Sliders className="w-3 h-3" />
                <span>Thuộc tính</span>
              </button>

              <button
                type="button"
                aria-pressed={activeRightTab === 'INSERT_TAB'}
                onClick={() => setActiveRightTab('INSERT_TAB')}
                className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold flex items-center gap-1 cursor-pointer transition-all whitespace-nowrap ${
                  activeRightTab === 'INSERT_TAB' ? 'eg-glass-pill shadow-xs text-[var(--color-ink)]' : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                }`}
                title="Bảng thêm khối trực tiếp"
              >
                <Plus className="w-3 h-3" />
                <span>Thêm</span>
              </button>

              <button
                type="button"
                aria-pressed={activeRightTab === 'EXAM_INFO'}
                onClick={() => setActiveRightTab('EXAM_INFO')}
                className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold flex items-center gap-1 cursor-pointer transition-all whitespace-nowrap ${
                  activeRightTab === 'EXAM_INFO' ? 'eg-glass-pill shadow-xs text-[var(--color-ink)]' : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                }`}
                title="Thông tin chung, mã đề & thời gian thi"
              >
                <FileText className="w-3 h-3" />
                <span>Đề thi</span>
              </button>
            </div>
          </div>

          {/* TAB 1: LAYERS (DANH SÁCH CÂU HỎI KÈM KÉO THẢ REORDER) */}
          {activeRightTab === 'LAYERS' && (
            <div className="flex-1 flex flex-col min-h-0 bg-[var(--color-paper)]">
              <div className="p-2 border-b border-[var(--color-rule)] flex items-center justify-between text-[11px] text-[var(--color-ink-2)] shrink-0">
                <span className="font-semibold">Kéo thả để đổi thứ tự câu:</span>
                <span className="text-[var(--color-azure)] font-mono font-bold">{questions.length} Khối</span>
              </div>

              <div className="flex-1 overflow-y-auto p-2 space-y-1.5 custom-scrollbar">
                {questions.map((q, qIndex) => {
                  const isSelected = selectedQuestionStt === q.stt;
                  const itemDef = BLOCK_CATALOG[q.type];
                  const IconComp = itemDef?.icon || Radio;

                  return (
                    <div
                      key={q.stt}
                      role="button"
                      tabIndex={0}
                      aria-pressed={isSelected}
                      draggable={true}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/json', JSON.stringify({ layerIdx: qIndex }));
                        setDraggedLayerIdx(qIndex);
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDropIndicatorLayerIdx(qIndex);
                      }}
                      onDragLeave={() => {
                        setDropIndicatorLayerIdx(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDropIndicatorLayerIdx(null);
                        // Trường hợp 1: Kéo một công cụ mới từ Toolbar / Drawer thả vào vị trí này
                        const droppedToolType = e.dataTransfer.getData('text/plain') as QuestionBlockType;
                        if (droppedToolType && BLOCK_CATALOG[droppedToolType]) {
                          handleInsertQuestion(droppedToolType, 'AFTER_CURRENT', BLOCK_CATALOG[droppedToolType].defaultScore);
                          return;
                        }
                        // Trường hợp 2: Kéo một câu hỏi cũ để đổi thứ tự (Reorder)
                        if (draggedLayerIdx !== null) {
                          handleDropReorderLayer(draggedLayerIdx, qIndex);
                          setDraggedLayerIdx(null);
                        }
                      }}
                      onClick={() => setSelectedQuestionStt(q.stt)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedQuestionStt(q.stt);
                        }
                      }}
                      className={`p-2 rounded-lg border text-xs flex items-center justify-between transition-all cursor-pointer group ${
                        isSelected
                          ? 'border-[var(--color-azure)] bg-sky-500/10 text-[var(--color-ink)] font-semibold shadow-sm'
                          : 'border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:border-sky-500/40 hover:text-[var(--color-ink)]'
                      } ${dropIndicatorLayerIdx === qIndex ? 'ring-2 ring-[var(--color-azure)] border-[var(--color-azure)]' : ''}`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {/* Drag Handle */}
                        <div
                          className="text-[var(--color-ink-2)] opacity-70 group-hover:opacity-100 cursor-grab active:cursor-grabbing p-0.5"
                          title="Nhấn giữ và kéo để đổi thứ tự câu"
                        >
                          <GripVertical className="w-3.5 h-3.5" />
                        </div>

                        <span className="w-5 text-[11px] font-mono text-[var(--color-ink-2)]">
                          {q.stt < 10 ? `0${q.stt}` : q.stt}
                        </span>

                        <div className={`p-1 rounded ${itemDef?.bgColor || 'bg-[var(--color-paper)]'} ${itemDef?.color || 'text-[var(--color-azure)]'}`}>
                          <IconComp className="w-3 h-3" />
                        </div>

                        <span className="truncate max-w-[130px]">
                          {q.prompt || <span className="text-[var(--color-ink-2)] opacity-75 italic font-normal">(Chưa nhập đề #{q.stt})</span>}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[11px] font-mono text-[var(--color-ink-2)]">{q.score}đ</span>
                        {isSelected && <div className="w-1.5 h-1.5 rounded-full bg-[var(--color-azure)]"></div>}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Bottom Quick Add */}
              <div className="p-2 border-t border-[var(--color-rule)] flex items-center gap-2 bg-[var(--color-paper-2)]">
                <button
                  type="button"
                  onClick={() => setIsInsertDrawerOpen(true)}
                  className="flex-1 py-1.5 bg-[var(--color-paper)] hover:bg-slate-200/70 dark:hover:bg-white/10 text-[var(--color-ink)] border border-[var(--color-rule)] rounded text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5 text-[var(--color-azure)]" />
                  <span>Thêm Khối Mới</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 2: PROPERTIES (THUỘC TÍNH CHI TIẾT) */}
          {activeRightTab === 'PROPERTIES' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs custom-scrollbar">
              <div className="space-y-1">
                <label htmlFor="prop-block-type" className="text-[var(--color-ink-2)] font-semibold block text-[11px]">
                  Loại khối câu hỏi:
                </label>
                <select
                  id="prop-block-type"
                  value={currentSelectedQuestion.type}
                  onChange={(e) => {
                    const t = e.target.value as QuestionBlockType;
                    const optionBasedTypes: QuestionBlockType[] = ['MULTIPLE_CHOICE', 'IMAGE_MCQ', 'AUDIO_LISTENING', 'GEOMETRY_CANVAS'];
                    const isCurOptionBased = optionBasedTypes.includes(currentSelectedQuestion.type);
                    const isNextOptionBased = optionBasedTypes.includes(t);
                    const hasCustomOptions =
                      isCurOptionBased &&
                      !isNextOptionBased &&
                      Array.isArray(currentSelectedQuestion.options) &&
                      currentSelectedQuestion.options.some((o) => String(o || '').trim() && !/^Phương án [A-Z]$/.test(String(o).trim()));

                    if (hasCustomOptions) {
                      setPendingTypeSwitch(t);
                      return;
                    }

                    setQuestions(prev => {
                      const next = [...prev];
                      const cur = next[currentSelectedIdx];
                      const normalized: BuilderQuestion = {
                        ...cur,
                        type: t,
                      };
                      if (isNextOptionBased) {
                        if (!Array.isArray(normalized.options) || normalized.options.length < 2) {
                          normalized.options = ['Phương án A', 'Phương án B', 'Phương án C', 'Phương án D'];
                        }
                        if (!Array.isArray(normalized.correctAnswers) || normalized.correctAnswers.length === 0) {
                          normalized.correctAnswers = [0];
                        }
                        normalized.selectionMode = normalized.selectionMode || 'SINGLE';
                      } else {
                        normalized.options = [];
                        normalized.correctAnswers = [];
                        if (t === 'FILL_IN_BLANK' && (!normalized.blankAnswers || normalized.blankAnswers.length === 0)) {
                          normalized.blankTemplate = normalized.blankTemplate || 'Điền đáp án đúng vào chỗ trống: [blank_1]';
                          normalized.blankAnswers = [''];
                        }
                      }
                      next[currentSelectedIdx] = normalized;
                      return next;
                    });
                  }}
                  className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-lg p-2 text-[var(--color-ink)] font-medium cursor-pointer"
                >
                  {(Object.keys(BLOCK_CATALOG) as QuestionBlockType[]).map((t) => (
                    <option key={t} value={t}>
                      {BLOCK_CATALOG[t].name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="prop-block-score" className="text-[var(--color-ink-2)] font-semibold block text-[11px]">
                  Trọng số điểm:
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="prop-block-score"
                    type="range"
                    min="0.25"
                    max="5.0"
                    step="0.25"
                    value={currentSelectedQuestion.score}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value) || 0;
                      setQuestions(prev => {
                        const next = [...prev];
                        next[currentSelectedIdx].score = val;
                        return next;
                      });
                    }}
                    className="flex-1 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
                  />
                  <span className="font-mono font-bold text-amber-700 dark:text-amber-400 w-12 text-right">{currentSelectedQuestion.score} đ</span>
                </div>
              </div>

              {/* Thông số đặc thù cho Geometry */}
              {currentSelectedQuestion.type === 'GEOMETRY_CANVAS' && (
                <div className="p-3 bg-[var(--color-paper-2)] rounded-lg border border-indigo-500/30 space-y-2">
                  <span className="font-bold text-indigo-700 dark:text-indigo-300 block text-[11px]">Tham số hình học tam giác vuông:</span>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="prop-geom-bh" className="text-[11px] text-[var(--color-ink-2)] block">
                        Độ dài BH (cm):
                      </label>
                      <input
                        id="prop-geom-bh"
                        type="number"
                        min="1"
                        max="20"
                        value={currentSelectedQuestion.bhLength || 4}
                        onChange={(e) => {
                          const val = Number(e.target.value) || 4;
                          setQuestions(prev => {
                            const n = [...prev];
                            n[currentSelectedIdx].bhLength = val;
                            return n;
                          });
                        }}
                        className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded p-1 text-[var(--color-ink)] font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="prop-geom-ch" className="text-[11px] text-[var(--color-ink-2)] block">
                        Độ dài CH (cm):
                      </label>
                      <input
                        id="prop-geom-ch"
                        type="number"
                        min="1"
                        max="20"
                        value={currentSelectedQuestion.chLength || 9}
                        onChange={(e) => {
                          const val = Number(e.target.value) || 9;
                          setQuestions(prev => {
                            const n = [...prev];
                            n[currentSelectedIdx].chLength = val;
                            return n;
                          });
                        }}
                        className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded p-1 text-[var(--color-ink)] font-mono"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="p-3 bg-[var(--color-paper-2)] rounded-lg border border-[var(--color-rule)] space-y-2">
                <span className="font-bold text-cyan-700 dark:text-cyan-400 block text-[11px]">Cấu hình chấm điểm AI:</span>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[var(--color-ink-2)]">Tự động chấm tức thì:</span>
                  <span className="text-emerald-700 dark:text-emerald-400 font-bold">BẬT</span>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[var(--color-ink-2)]">Xáo trộn phương án:</span>
                  <span className="text-[var(--color-ink)] font-semibold">Tự động khi phát đề</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setVideoGuideModal({
                  open: true,
                  title: `Hướng Dẫn Sử Dụng: ${getBlockName(currentSelectedQuestion.type)}`,
                  desc: `Hướng dẫn giảng viên tinh chỉnh barem điểm và góc nhìn thí sinh làm bài đối với dạng câu hỏi: ${getBlockName(currentSelectedQuestion.type)}.`
                })}
                className="w-full py-2 bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer border border-amber-500/30 transition-colors"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>Xem Hướng Dẫn Dạng Câu Hỏi</span>
              </button>
            </div>
          )}

          {/* TAB 3: INSERT TAB (THÊM KHỐI TRỰC TIẾP TỪ BẢNG PHẢI) */}
          {activeRightTab === 'INSERT_TAB' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-3.5 text-xs custom-scrollbar">
              <span className="text-[var(--color-ink-2)] font-bold block text-[11px]">Chọn khối muốn thêm vào đề:</span>
              <div className="space-y-2">
                {(Object.keys(BLOCK_CATALOG) as QuestionBlockType[]).map((t) => {
                  const it = BLOCK_CATALOG[t];
                  const IconC = it.icon;
                  return (
                    <div
                      key={t}
                      className="p-3 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] hover:border-sky-500/50 flex items-center justify-between transition-all"
                    >
                      <div className="flex items-center gap-2.5">
                        <div className={`p-1.5 rounded-lg ${it.bgColor} ${it.color}`}>
                          <IconC className="w-4 h-4" />
                        </div>
                        <div>
                          <span className="font-bold text-[var(--color-ink)] block">{it.name}</span>
                          <span className="text-[11px] text-[var(--color-ink-2)]">{it.defaultScore}đ · {it.badge}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleInsertQuestion(t, 'END', it.defaultScore, false, 1)}
                          className="px-2 py-1 bg-cyan-600 hover:bg-cyan-500 text-white font-bold rounded text-[11px] flex items-center gap-1 cursor-pointer"
                          title="Thêm khối trắng vào đề"
                        >
                          <Plus className="w-3 h-3" />
                          <span>+ Trống</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleInsertQuestion(t, 'END', it.defaultScore, true, 1)}
                          className="px-2 py-1 bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 border border-amber-500/40 font-bold rounded text-[11px] flex items-center gap-1 cursor-pointer"
                          title="Thêm khối có sẵn nội dung mẫu gợi ý"
                        >
                          <FileText className="w-3 h-3" />
                          <span>+ Mẫu</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 4: EXAM INFO (THÔNG TIN CHUNG ĐỀ THI) */}
          {activeRightTab === 'EXAM_INFO' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs custom-scrollbar">
              <div className="space-y-1">
                <label htmlFor="exam-info-title" className="text-[var(--color-ink-2)] font-semibold block text-[11px]">
                  Tiêu đề đề thi:
                </label>
                <input
                  id="exam-info-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded p-2 text-[var(--color-ink)] font-semibold"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="exam-info-code" className="text-[var(--color-ink-2)] font-semibold block text-[11px]">
                  Mã đề thi (duy nhất):
                </label>
                <input
                  id="exam-info-code"
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded p-2 text-[var(--color-ink)] font-mono uppercase font-bold"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="exam-info-course" className="text-[var(--color-ink-2)] font-semibold block text-[11px]">
                  Học phần / Môn học:
                </label>
                <select
                  id="exam-info-course"
                  value={courseId}
                  onChange={(e) => setCourseId(e.target.value)}
                  className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded p-2 text-[var(--color-ink)] font-medium"
                >
                  {coursesList.map((c) => (
                    <option key={c._id} value={c._id}>
                      {c.courseCode ? `[${c.courseCode}] ` : ''}{c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="exam-info-duration" className="text-[var(--color-ink-2)] font-semibold block text-[11px]">
                  Thời gian làm bài (phút):
                </label>
                <input
                  id="exam-info-duration"
                  type="number"
                  min="5"
                  max="300"
                  value={duration}
                  onChange={(e) => setDuration(parseInt(e.target.value) || 60)}
                  className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded p-2 text-[var(--color-ink)] font-mono"
                />
              </div>

              <label className="flex items-start gap-2 p-2.5 bg-[var(--color-paper-2)] rounded-lg border border-[var(--color-rule)] cursor-pointer text-[11px]">
                <input
                  type="checkbox"
                  checked={hideOriginalFile}
                  onChange={(e) => setHideOriginalFile(e.target.checked)}
                  className="mt-0.5 rounded accent-cyan-600"
                />
                <span className="text-[var(--color-ink)]">
                  <b>Khóa file gốc với thí sinh</b> (Khuyến nghị bật nếu tài liệu nguồn có sẵn lời giải/đáp án)
                </span>
              </label>

              <div className="p-3 bg-[var(--color-paper-2)] rounded-lg border border-[var(--color-rule)] space-y-2">
                <span className="font-bold text-[var(--color-ink)] block text-[11px]">Tiến độ hoàn thành đề thi:</span>
                <div className="h-2 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div className="h-full bg-emerald-500 w-full"></div>
                </div>
                <div className="flex justify-between text-[11px] text-[var(--color-ink-2)]">
                  <span>{questions.length}/{questions.length} Khối sẵn sàng</span>
                  <span className="text-emerald-700 dark:text-emerald-400 font-bold">Tổng điểm: {totalCalculatedScore} đ</span>
                </div>
              </div>
            </div>
          )}

        </aside>

      </div>

      {/* ========================================================================= */}
      {/* 4. PHOTOSHOP BOTTOM STATUS BAR (THANH TRẠNG THÁI - 26px)                  */}
      {/* ========================================================================= */}
      <footer className="h-7 px-3 border-t border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink-2)] flex items-center justify-between gap-4 text-[11px] font-mono tabular-nums shrink-0 z-40 overflow-x-auto sidebar-scrollbar whitespace-nowrap">
        <div className="flex items-center gap-3 shrink-0">
          <span className="text-[var(--color-ink)] font-semibold">Đề: {code}</span>
          <span>•</span>
          <span className="text-cyan-700 dark:text-cyan-400 font-semibold">{questions.length} câu hỏi</span>
          <span>•</span>
          <span>Tổng điểm: {totalCalculatedScore} đ</span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
            <span>Tự động lưu: Sẵn sàng</span>
          </span>
          <span>•</span>
          <span>Thu phóng: {zoomLevel}%</span>
        </div>
      </footer>

      {/* ========================================================================= */}
      {/* HƯỚNG DẪN DẠNG CÂU HỎI MODAL                                              */}
      {/* ========================================================================= */}
      <Modal
        isOpen={!!videoGuideModal?.open}
        onClose={() => setVideoGuideModal(null)}
        title={videoGuideModal?.title || 'Hướng dẫn dạng câu hỏi'}
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] space-y-2">
            <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400 font-bold text-xs">
              <BookOpen className="w-4 h-4 shrink-0" />
              <span>Hướng dẫn cấu hình & quy chuẩn</span>
            </div>
            <p className="text-xs text-[var(--color-ink-2)] leading-relaxed">
              {videoGuideModal?.desc}
            </p>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={() => setVideoGuideModal(null)}
              className="px-4 py-1.5 bg-[var(--color-paper-2)] hover:bg-slate-200 dark:hover:bg-white/10 text-[var(--color-ink)] border border-[var(--color-rule)] rounded-lg text-xs font-semibold cursor-pointer transition-colors"
            >
              Đóng hướng dẫn
            </button>
          </div>
        </div>
      </Modal>

      {/* ========================================================================= */}
      {/* STUDENT PREVIEW MODAL (GIAO DIỆN LÀM BÀI CỦA THÍ SINH - LIVE)             */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {showStudentPreview && (
          <div className="fixed inset-0 z-60 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6">
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="student-preview-title"
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="w-full max-w-5xl bg-[#E6FFFA] rounded-2xl shadow-2xl border border-slate-700 flex flex-col max-h-[92vh] overflow-hidden text-slate-900"
            >
              {/* Header Modal */}
              <div className="px-5 py-3 bg-white border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-teal-700 text-white flex items-center justify-center font-bold">
                    <GraduationCap className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        id="student-preview-title"
                        className="font-mono text-xs sm:text-sm font-bold text-[#134E4A]"
                      >
                        Đang xem trước với vai trò: Thí sinh
                      </span>
                      <span className="px-2 py-0.5 rounded bg-[#D5EDE8] text-[#134E4A] font-mono text-[11px] font-bold">
                        Mã HP: {code}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600">
                      Chế độ xem trước giao diện làm bài trực tuyến của thí sinh
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowStudentPreview(false)}
                    aria-label="Thoát chế độ xem trước"
                    className="h-8 px-3 rounded-lg bg-[#DAF3EE] hover:bg-rose-100 hover:text-rose-700 text-[#134E4A] font-mono text-xs font-bold flex items-center gap-1 transition cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                    <span>Thoát xem trước</span>
                  </button>
                </div>
              </div>

              {/* Sub Bar Thời gian */}
              <div className="px-6 py-2 bg-teal-700 text-white flex items-center justify-between text-xs font-medium shrink-0">
                <span>Kỳ thi: {title} · {questions.length} câu hỏi · {duration} phút</span>
                <div className="flex items-center gap-2 font-mono font-bold text-xs sm:text-sm">
                  <Timer className="w-4 h-4" />
                  <span>Thời lượng cấu hình: {duration} phút</span>
                </div>
              </div>

              {/* Body Workspace Thí sinh */}
              <div className="flex-1 overflow-y-auto p-4 sm:p-6 grid grid-cols-12 gap-5 custom-scrollbar">
                <div className="col-span-12 lg:col-span-8 flex flex-col gap-4">
                  <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-xs space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="px-2.5 py-1 rounded-lg bg-teal-700 text-white font-bold text-xs">
                        Câu {previewActiveStt} / {questions.length}
                      </span>
                      <span className="text-xs text-slate-600 font-semibold">[{getBlockName(questions[previewActiveStt - 1]?.type || 'MULTIPLE_CHOICE')}]</span>
                    </div>

                    <h3 className="text-sm font-bold text-slate-900 leading-relaxed whitespace-pre-line">
                      {questions[previewActiveStt - 1]?.prompt || '(Chưa nhập nội dung câu hỏi)'}
                    </h3>

                    {/* Xem trước các khối đặc thù (Ảnh, Audio, Hình học, Điền khuyết, Code, Tự luận) */}
                    {(() => {
                      const pq = questions[previewActiveStt - 1];
                      if (!pq) return null;
                      return (
                        <>
                          {pq.imageUrl && (
                            <div className="p-2 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
                              <img src={pq.imageUrl} alt="Minh họa" className="max-h-56 mx-auto object-contain rounded" />
                              {pq.imageCaption && <p className="text-[11px] text-center text-slate-500 italic">{pq.imageCaption}</p>}
                            </div>
                          )}
                          {pq.type === 'GEOMETRY_CANVAS' && (
                            <GeometryDiagramCanvas
                              config={{
                                geometryType: pq.geometryType || 'TRIANGLE',
                                bhLength: pq.bhLength,
                                chLength: pq.chLength,
                                radius: pq.radius,
                                chordDist: pq.chordDist,
                                widthA: pq.widthA,
                                widthB: pq.widthB,
                                heightH: pq.heightH,
                                x1: pq.x1,
                                y1: pq.y1,
                                x2: pq.x2,
                                y2: pq.y2,
                                targetUnknown: pq.targetUnknown
                              }}
                              hideSolution={true}
                            />
                          )}
                          {pq.type === 'AUDIO_LISTENING' && (
                            <div className="p-3 rounded-xl bg-pink-50 border border-pink-200 flex items-center justify-between text-xs">
                              <span className="font-bold text-pink-800">Audio: {pq.audioName || 'Chưa tải tệp'} (Giới hạn {pq.playLimit || 2} lượt nghe)</span>
                              {pq.audioUrl && <audio controls src={pq.audioUrl} className="h-8" />}
                            </div>
                          )}
                          {pq.type === 'CODE_DEBUG' && pq.buggyCode && (
                            <pre className="p-3 rounded-xl bg-slate-900 text-rose-300 font-mono text-xs overflow-x-auto">{pq.buggyCode}</pre>
                          )}
                          {pq.type === 'FILL_IN_BLANK' && (
                            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-2">
                              <p className="text-slate-800">{pq.blankTemplate || 'Điền từ khóa thích hợp:'}</p>
                              <input type="text" placeholder="Thí sinh nhập từ khóa tại đây..." className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-xs" />
                            </div>
                          )}
                          {pq.type === 'CODING_PROBLEM' && (
                            <pre className="p-3 rounded-xl bg-slate-900 text-purple-200 font-mono text-xs overflow-x-auto">{pq.starterCode || '// Khung soạn code thí sinh'}</pre>
                          )}
                          {pq.type === 'ESSAY' && (
                            <textarea rows={4} placeholder="Thí sinh trình bày bài tự luận tại đây..." className="w-full p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs" />
                          )}
                        </>
                      );
                    })()}

                    {/* Phương án trả lời */}
                    {questions[previewActiveStt - 1]?.options?.length > 0 && (
                      <div className="space-y-2 pt-2">
                        {questions[previewActiveStt - 1].options.map((opt, optIdx) => {
                          const isSelectedAns = previewAnswers[previewActiveStt] === optIdx;
                          return (
                            <button
                              key={optIdx}
                              type="button"
                              aria-pressed={isSelectedAns}
                              onClick={() => setPreviewAnswers(prev => ({ ...prev, [previewActiveStt]: optIdx }))}
                              className={`w-full p-3 rounded-xl border text-left text-xs font-medium flex items-center gap-3 transition-all cursor-pointer ${
                                isSelectedAns
                                  ? 'border-teal-700 bg-[#E6FFFA] text-[#134E4A] font-bold shadow-xs'
                                  : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700'
                              }`}
                            >
                              <span className={`w-6 h-6 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${
                                isSelectedAns ? 'bg-teal-700 text-white' : 'border border-slate-300 text-slate-600'
                              }`}>
                                {String.fromCharCode(65 + optIdx)}
                              </span>
                              <span>{opt}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      disabled={previewActiveStt <= 1}
                      onClick={() => setPreviewActiveStt(prev => Math.max(1, prev - 1))}
                      className="px-4 py-2 rounded-lg bg-white border border-slate-300 text-slate-700 font-bold text-xs hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                    >
                      ← Câu trước
                    </button>
                    <button
                      type="button"
                      disabled={previewActiveStt >= questions.length}
                      onClick={() => setPreviewActiveStt(prev => Math.min(questions.length, prev + 1))}
                      className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-600 text-white font-bold text-xs disabled:opacity-50 cursor-pointer transition-colors"
                    >
                      Câu tiếp theo →
                    </button>
                  </div>
                </div>

                {/* Right Panel Thí sinh: Bảng điều hướng câu hỏi */}
                <div className="col-span-12 lg:col-span-4 bg-white rounded-xl p-4 border border-slate-200 shadow-xs space-y-4">
                  <h4 className="font-bold text-xs text-slate-800 uppercase tracking-wide">Danh sách câu hỏi</h4>
                  <div className="grid grid-cols-5 gap-2">
                    {questions.map((q) => {
                      const isAnswered = previewAnswers[q.stt] !== undefined;
                      const isCurrent = previewActiveStt === q.stt;
                      return (
                        <button
                          key={q.stt}
                          type="button"
                          aria-current={isCurrent ? 'step' : undefined}
                          onClick={() => setPreviewActiveStt(q.stt)}
                          className={`h-9 rounded-lg font-mono text-xs font-bold transition flex items-center justify-center cursor-pointer ${
                            isCurrent
                              ? 'bg-teal-700 text-white ring-2 ring-teal-700/40 shadow-sm'
                              : isAnswered
                              ? 'bg-[#D5EDE8] text-[#134E4A]'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {q.stt}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* 8. MODAL: QUIZ GENERATOR & IMPORTER (TẠO ĐỀ QUIZ ARENA)                   */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {showQuizGeneratorModal && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="quiz-gen-title"
              initial={{ scale: 0.95, opacity: 0, y: 15 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 15 }}
              className="bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-2xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl text-[var(--color-ink)]"
            >
              {/* Header */}
              <div className="p-4 bg-[var(--color-paper-2)] border-b border-[var(--color-rule)] flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl eg-btn-gradient text-white flex items-center justify-center font-bold shadow-md">
                    <Zap className="w-5 h-5 fill-current" />
                  </div>
                  <div>
                    <h3 id="quiz-gen-title" className="text-base font-bold text-[var(--color-ink)] flex items-center gap-2 flex-wrap">
                      <span>Tạo đề đấu trường trắc nghiệm</span>
                    </h3>
                    <p className="text-xs text-[var(--color-ink-2)]">
                      Nạp bộ đề mẫu, dán văn bản tự động bóc tách hoặc tạo hàng loạt câu hỏi
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowQuizGeneratorModal(false)}
                  aria-label="Đóng trình tạo đề trắc nghiệm"
                  className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-slate-200/70 dark:hover:bg-white/10 text-[var(--color-ink-2)] hover:text-[var(--color-ink)] transition cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Tabs (Capsule Pills) */}
              <div className="flex flex-wrap items-center gap-2 p-3 border-b border-[var(--color-rule)] bg-[var(--color-paper-2)]">
                <button
                  type="button"
                  aria-pressed={quizModalTab === 'AI_DOCUMENT'}
                  onClick={() => setQuizModalTab('AI_DOCUMENT')}
                  className={`px-4 py-2 text-xs font-bold rounded-full transition-all cursor-pointer flex items-center gap-2 ${
                    quizModalTab === 'AI_DOCUMENT'
                      ? 'eg-glass-pill shadow-sm text-purple-700 dark:text-purple-300 border border-purple-500/30'
                      : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>AI từ Tài liệu</span>
                </button>

                <button
                  type="button"
                  aria-pressed={quizModalTab === 'PACKS'}
                  onClick={() => setQuizModalTab('PACKS')}
                  className={`px-4 py-2 text-xs font-bold rounded-full transition-all cursor-pointer flex items-center gap-2 ${
                    quizModalTab === 'PACKS'
                      ? 'eg-glass-pill shadow-sm text-[var(--color-ink)]'
                      : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Bộ đề mẫu</span>
                  <span className="px-2 py-0.5 rounded-full bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink-2)] text-[11px] font-mono">
                    {PRESET_QUIZ_PACKS.length}
                  </span>
                </button>

                <button
                  type="button"
                  aria-pressed={quizModalTab === 'PASTE_TEXT'}
                  onClick={() => setQuizModalTab('PASTE_TEXT')}
                  className={`px-4 py-2 text-xs font-bold rounded-full transition-all cursor-pointer flex items-center gap-2 ${
                    quizModalTab === 'PASTE_TEXT'
                      ? 'eg-glass-pill shadow-sm text-[var(--color-ink)]'
                      : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                  }`}
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>Dán văn bản</span>
                </button>

                <button
                  type="button"
                  aria-pressed={quizModalTab === 'BLANK_BATCH'}
                  onClick={() => setQuizModalTab('BLANK_BATCH')}
                  className={`px-4 py-2 text-xs font-bold rounded-full transition-all cursor-pointer flex items-center gap-2 ${
                    quizModalTab === 'BLANK_BATCH'
                      ? 'eg-glass-pill shadow-sm text-[var(--color-ink)]'
                      : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                  }`}
                >
                  <ListPlus className="w-3.5 h-3.5" />
                  <span>Tạo hàng loạt</span>
                </button>
              </div>

              {/* Tab Contents */}
              <div className="p-5 overflow-y-auto max-h-[60vh] custom-scrollbar">
                {/* TAB 0: AI DOCUMENT GENERATOR */}
                {quizModalTab === 'AI_DOCUMENT' && (
                  <div className="space-y-4">
                    <div className="flex items-start gap-2.5 bg-purple-500/10 p-3 rounded-xl border border-purple-500/25 text-xs">
                      <Sparkles className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0 mt-0.5" />
                      <div className="space-y-0.5 text-[var(--color-ink)]">
                        <div className="font-bold">Sinh câu hỏi Quiz tối ưu Token với Vector RAG + PDF Thông minh</div>
                        <p className="text-[var(--color-ink-2)] leading-relaxed">
                          Tự động lọc bỏ trang bìa/rác, đọc trang text 0 token, nén ảnh slide ở độ phân giải tiết kiệm và lưu vào kho RAG để các lần tạo đề sau chỉ tốn ~10% token.
                        </p>
                      </div>
                    </div>

                    {/* Chọn nguồn tài liệu: Tải tệp mới vs Kho RAG */}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isGeneratingAiQuiz}
                        onClick={() => {
                          setAiSourceMode('UPLOAD');
                          setAiGenError(null);
                        }}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                          aiSourceMode === 'UPLOAD'
                            ? 'bg-purple-700 text-white border-purple-700 shadow-sm'
                            : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] border-[var(--color-rule)] hover:text-[var(--color-ink)]'
                        }`}
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Tải tệp mới</span>
                      </button>
                      <button
                        type="button"
                        disabled={isGeneratingAiQuiz}
                        onClick={() => {
                          setAiSourceMode('KNOWLEDGE');
                          setAiGenError(null);
                          fetchKnowledgeDocuments();
                        }}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                          aiSourceMode === 'KNOWLEDGE'
                            ? 'bg-emerald-700 text-white border-emerald-700 shadow-sm'
                            : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] border-[var(--color-rule)] hover:text-[var(--color-ink)]'
                        }`}
                      >
                        <Layers className="w-3.5 h-3.5" />
                        <span>Kho tài liệu đã nạp RAG ({savedKnowledgeDocs.length}) — Tiết kiệm 90% Token</span>
                      </button>
                    </div>

                    {aiSourceMode === 'UPLOAD' ? (
                      <>
                        {/* Hidden file input & Dropzone */}
                        <input
                          ref={aiDocInputRef}
                          type="file"
                          accept=".pdf,.doc,.docx,.txt,.md,.png,.jpg,.jpeg,.webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              setAiDocFile(f);
                              setAiGenError(null);
                            }
                            e.target.value = '';
                          }}
                        />

                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => !isGeneratingAiQuiz && aiDocInputRef.current?.click()}
                          onKeyDown={(e) => {
                            if ((e.key === 'Enter' || e.key === ' ') && !isGeneratingAiQuiz) {
                              e.preventDefault();
                              aiDocInputRef.current?.click();
                            }
                          }}
                          onDragOver={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (isGeneratingAiQuiz) return;
                            const dropped = e.dataTransfer.files?.[0];
                            if (dropped) {
                              setAiDocFile(dropped);
                              setAiGenError(null);
                            }
                          }}
                          className={`p-4 rounded-xl border-2 border-dashed transition cursor-pointer flex items-center justify-between gap-3 ${
                            aiDocFile
                              ? 'border-purple-500/60 bg-purple-500/5'
                              : 'border-[var(--color-rule)] hover:border-purple-500/50 bg-[var(--color-paper-2)]'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-xl bg-purple-500/15 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
                              <Upload className="w-5 h-5" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[var(--color-ink)] truncate">
                                {aiDocFile ? aiDocFile.name : 'Nhấn hoặc kéo thả tệp tài liệu bài giảng vào đây'}
                              </div>
                              <div className="text-[11px] text-[var(--color-ink-2)]">
                                {aiDocFile
                                  ? `Dung lượng: ${(aiDocFile.size / (1024 * 1024)).toFixed(2)} MB — Tự động cache SHA-256 sau khi đọc`
                                  : 'Chấp nhận .pdf, .docx, .doc, .txt, .md, .png, .jpg, .webp (tối đa 50 MB)'}
                              </div>
                            </div>
                          </div>
                          {aiDocFile && !isGeneratingAiQuiz && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setAiDocFile(null);
                              }}
                              className="px-2.5 py-1 rounded-lg text-[11px] text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 font-semibold shrink-0 cursor-pointer"
                            >
                              Bỏ chọn
                            </button>
                          )}
                        </div>
                      </>
                    ) : (
                      <div className="bg-[var(--color-paper-2)] p-3 rounded-xl border border-[var(--color-rule)] space-y-2 max-h-44 overflow-y-auto custom-scrollbar">
                        {loadingKnowledgeDocs ? (
                          <div className="py-4 flex items-center justify-center gap-2 text-xs text-[var(--color-ink-2)]">
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Đang tải kho tài liệu RAG...</span>
                          </div>
                        ) : savedKnowledgeDocs.length === 0 ? (
                          <div className="py-3 text-center text-xs text-[var(--color-ink-2)]">
                            Chưa có tài liệu nào trong kho RAG. Hãy tải lên một tệp ở tab "Tải tệp mới" lần đầu để hệ thống tự động lập chỉ mục.
                          </div>
                        ) : (
                          savedKnowledgeDocs.map((doc) => {
                            const isSelected = selectedKnowledgeId === doc._id;
                            return (
                              <button
                                key={doc._id}
                                type="button"
                                disabled={isGeneratingAiQuiz}
                                onClick={() => setSelectedKnowledgeId(doc._id)}
                                className={`w-full text-left p-2.5 rounded-lg border transition cursor-pointer flex items-center justify-between gap-2 ${
                                  isSelected
                                    ? 'border-emerald-500 bg-emerald-500/10'
                                    : 'border-[var(--color-rule)] bg-[var(--color-paper)] hover:border-emerald-500/40'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-[var(--color-ink)] truncate">
                                    {doc.suggestedTitle || doc.fileName}
                                  </div>
                                  <div className="text-[11px] text-[var(--color-ink-2)] truncate">
                                    {doc.fileName} • {doc.indexedPagesCount}/{doc.totalPages} trang • {doc.chunksCount} cụm RAG
                                  </div>
                                </div>
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                                  isSelected
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)]'
                                }`}>
                                  {isSelected ? 'Đang chọn' : 'Chọn'}
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}

                    {/* Cấu hình sinh đề */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      <div className="bg-[var(--color-paper-2)] p-3 rounded-xl border border-[var(--color-rule)] space-y-2">
                        <span className="text-[11px] font-bold text-[var(--color-ink)] block">Số câu hỏi muốn tạo:</span>
                        <div className="flex flex-wrap gap-1.5">
                          {[5, 10, 15, 20, 30].map((num) => (
                            <button
                              key={num}
                              type="button"
                              disabled={isGeneratingAiQuiz}
                              onClick={() => setAiQuestionCount(num)}
                              className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold transition cursor-pointer ${
                                aiQuestionCount === num
                                  ? 'bg-purple-700 text-white shadow-sm'
                                  : 'bg-[var(--color-paper)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                              }`}
                            >
                              {num}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="bg-[var(--color-paper-2)] p-3 rounded-xl border border-[var(--color-rule)] space-y-2">
                        <span className="text-[11px] font-bold text-[var(--color-ink)] block">Độ khó câu hỏi:</span>
                        <div className="grid grid-cols-2 gap-1.5">
                          {[
                            { id: 'EASY', label: 'Dễ' },
                            { id: 'MEDIUM', label: 'Trung bình' },
                            { id: 'HARD', label: 'Khó' },
                            { id: 'MIXED', label: 'Hỗn hợp' }
                          ].map((dItem) => (
                            <button
                              key={dItem.id}
                              type="button"
                              disabled={isGeneratingAiQuiz}
                              onClick={() => setAiDifficulty(dItem.id as any)}
                              className={`py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                                aiDifficulty === dItem.id
                                  ? 'bg-purple-700 text-white shadow-sm'
                                  : 'bg-[var(--color-paper)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                              }`}
                            >
                              {dItem.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="bg-[var(--color-paper-2)] p-3 rounded-xl border border-[var(--color-rule)] space-y-2">
                        <span className="text-[11px] font-bold text-[var(--color-ink)] block">Dạng câu hỏi:</span>
                        <div className="grid grid-cols-1 gap-1.5">
                          <button
                            type="button"
                            disabled={isGeneratingAiQuiz}
                            onClick={() => setAiQuestionMode('PURE_MCQ')}
                            className={`py-1 px-2 rounded-lg text-[11px] font-bold transition cursor-pointer text-left ${
                              aiQuestionMode === 'PURE_MCQ'
                                ? 'bg-emerald-700 text-white shadow-sm'
                                : 'bg-[var(--color-paper)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                            }`}
                          >
                            Trắc nghiệm Quiz (A-B-C-D)
                          </button>
                          <button
                            type="button"
                            disabled={isGeneratingAiQuiz}
                            onClick={() => setAiQuestionMode('MIXED_QUIZ')}
                            className={`py-1 px-2 rounded-lg text-[11px] font-bold transition cursor-pointer text-left ${
                              aiQuestionMode === 'MIXED_QUIZ'
                                ? 'bg-emerald-700 text-white shadow-sm'
                                : 'bg-[var(--color-paper)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                            }`}
                          >
                            Hỗn hợp (MCQ + Điền khuyết + Tự luận)
                          </button>
                        </div>
                      </div>

                      <div className="bg-[var(--color-paper-2)] p-3 rounded-xl border border-[var(--color-rule)] space-y-2">
                        <span className="text-[11px] font-bold text-[var(--color-ink)] block">Thời gian mỗi câu (Quiz):</span>
                        <div className="flex flex-wrap gap-1.5">
                          {[15, 20, 30, 45, 60].map((sec) => (
                            <button
                              key={sec}
                              type="button"
                              disabled={isGeneratingAiQuiz}
                              onClick={() => setAiTimePerQuestion(sec)}
                              className={`px-2 py-1 rounded-lg text-[11px] font-mono font-bold transition cursor-pointer ${
                                aiTimePerQuestion === sec
                                  ? 'bg-[var(--color-electric)] text-white shadow-sm'
                                  : 'bg-[var(--color-paper)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                              }`}
                            >
                              {sec}s
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="bg-[var(--color-paper-2)] p-3 rounded-xl border border-[var(--color-rule)] space-y-2">
                        <span className="text-[11px] font-bold text-[var(--color-ink)] block">Cách nạp vào trình soạn:</span>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            disabled={isGeneratingAiQuiz}
                            onClick={() => setAiImportStrategy('REPLACE')}
                            className={`py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                              aiImportStrategy === 'REPLACE'
                                ? 'bg-blue-700 text-white shadow-sm'
                                : 'bg-[var(--color-paper)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                            }`}
                          >
                            Thay thế đề hiện tại
                          </button>
                          <button
                            type="button"
                            disabled={isGeneratingAiQuiz}
                            onClick={() => setAiImportStrategy('APPEND')}
                            className={`py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                              aiImportStrategy === 'APPEND'
                                ? 'bg-blue-700 text-white shadow-sm'
                                : 'bg-[var(--color-paper)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                            }`}
                          >
                            Nối tiếp cuối đề
                          </button>
                        </div>
                      </div>

                      <div className="bg-[var(--color-paper-2)] p-3 rounded-xl border border-[var(--color-rule)] space-y-2">
                        <label htmlFor="ai-page-range" className="text-[11px] font-bold text-[var(--color-ink)] block">
                          Phạm vi trang PDF (tiết kiệm token):
                        </label>
                        <input
                          id="ai-page-range"
                          type="text"
                          disabled={isGeneratingAiQuiz}
                          value={aiPageRange}
                          onChange={(e) => setAiPageRange(e.target.value)}
                          placeholder="VD: 2-25 (trống = cả bài)"
                          className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-lg px-2.5 py-1.5 text-xs text-[var(--color-ink)] focus:border-purple-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="bg-[var(--color-paper-2)] p-3 rounded-xl border border-[var(--color-rule)] space-y-1.5">
                      <label htmlFor="ai-focus-topic" className="text-[11px] font-bold text-[var(--color-ink)] block">
                        Chủ đề trọng tâm truy xuất RAG (tùy chọn):
                      </label>
                      <input
                        id="ai-focus-topic"
                        type="text"
                        disabled={isGeneratingAiQuiz}
                        value={aiFocusTopic}
                        onChange={(e) => setAiFocusTopic(e.target.value)}
                        placeholder="VD: Quy tắc sao lưu 3-2-1, mô hình DIKW, tiêu chí CARS..."
                        className="w-full bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-lg px-2.5 py-1.5 text-xs text-[var(--color-ink)] focus:border-purple-500 focus:outline-none"
                      />
                    </div>

                    {aiGenError && (
                      <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                        <span>{aiGenError}</span>
                      </div>
                    )}

                    <div className="sticky bottom-0 z-10 bg-[var(--color-paper-2)] flex flex-wrap items-center justify-between gap-3 pt-3 pb-1 border-t border-[var(--color-rule)]">
                      <span className="text-[11px] text-[var(--color-ink-2)]">
                        {aiSourceMode === 'KNOWLEDGE'
                          ? 'Chế độ RAG Hit: không upload lại file, chỉ tốn token cho cụm ngữ liệu liên quan.'
                          : 'Lần đầu đọc PDF slide ảnh mất ~15–30s để lập chỉ mục RAG; các lần sau chỉ mất vài giây.'}
                      </span>
                      <button
                        type="button"
                        disabled={(aiSourceMode === 'UPLOAD' ? !aiDocFile : !selectedKnowledgeId) || isGeneratingAiQuiz}
                        onClick={handleGenerateQuizWithAi}
                        className="px-5 py-2.5 rounded-xl eg-btn-gradient text-white font-extrabold text-xs flex items-center gap-2 shadow-md cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition"
                      >
                        {isGeneratingAiQuiz ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>{aiSourceMode === 'KNOWLEDGE' ? 'Đang truy xuất RAG...' : 'AI đang tối ưu & tạo đề...'}</span>
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-4 h-4" />
                            <span>Tạo {aiQuestionCount} câu Quiz bằng AI</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {/* TAB 1: PRESET PACKS */}
                {quizModalTab === 'PACKS' && (
                  <div className="space-y-4">
                    <p className="text-xs text-[var(--color-ink-2)]">
                      Chọn một bộ đề mẫu có sẵn thời gian đếm ngược và đáp án:
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {PRESET_QUIZ_PACKS.map((pack) => (
                        <div
                          key={pack.id}
                          className="bg-[var(--color-paper-2)] hover:bg-[var(--color-paper)] p-4 rounded-xl border border-[var(--color-rule)] hover:border-amber-500/50 transition flex flex-col justify-between group shadow-sm"
                        >
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="px-2 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/25 text-[11px] font-bold">
                                {pack.category}
                              </span>
                              <span className="text-[11px] font-mono text-[var(--color-ink-2)] flex items-center gap-1">
                                <Clock className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                                {pack.questions[0]?.timeLimitSeconds || 20}s/câu
                              </span>
                            </div>
                            <h4 className="text-sm font-bold text-[var(--color-ink)] group-hover:text-amber-700 dark:group-hover:text-amber-300 transition">
                              {pack.title}
                            </h4>
                            <p className="text-xs text-[var(--color-ink-2)] line-clamp-2 leading-relaxed">
                              {pack.description}
                            </p>
                          </div>

                          <div className="mt-4 pt-3 border-t border-[var(--color-rule)] flex items-center justify-between">
                            <span className="text-[11px] text-[var(--color-ink-2)] font-mono">
                              {pack.questions.length} câu trắc nghiệm
                            </span>
                            <button
                              type="button"
                              onClick={() => handleLoadPresetQuizPack(pack)}
                              className="px-3.5 py-1.5 rounded-full eg-btn-gradient text-white font-extrabold text-xs flex items-center gap-1.5 shadow-md transition cursor-pointer"
                            >
                              <Zap className="w-3 h-3 fill-current" />
                              <span>Nạp vào đề thi</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* TAB 2: TEXT PARSER */}
                {quizModalTab === 'PASTE_TEXT' && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-cyan-500/10 p-3 rounded-xl border border-cyan-600/25 text-xs">
                      <div className="flex items-center gap-2">
                        <Wand2 className="w-4 h-4 text-cyan-700 dark:text-cyan-400 shrink-0" />
                        <span className="text-[var(--color-ink)]">
                          Hỗ trợ định dạng: <code className="text-amber-700 dark:text-amber-300 font-semibold">Câu 1: [20s] Nội dung?</code> kèm <code className="text-emerald-700 dark:text-emerald-300 font-semibold">A. / B.* (dấu * hoặc [đúng])</code> và <code className="text-[var(--color-ink-2)] font-semibold">Giải thích: ...</code>
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setRawQuizText(FAST_QUIZ_TEXT_SAMPLE)}
                          className="px-2.5 py-1 rounded bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-800 dark:text-cyan-300 font-bold text-[11px] cursor-pointer transition-colors"
                        >
                          Dán Đoạn Mẫu
                        </button>
                        <button
                          type="button"
                          onClick={() => setRawQuizText('')}
                          className="px-2 py-1 rounded text-[var(--color-ink-2)] hover:text-rose-600 dark:hover:text-rose-400 text-[11px] cursor-pointer transition-colors"
                        >
                          Xóa Trắng
                        </button>
                      </div>
                    </div>

                    <textarea
                      id="quiz-raw-text-input"
                      aria-label="Nội dung văn bản câu hỏi trắc nghiệm"
                      rows={12}
                      value={rawQuizText}
                      onChange={(e) => setRawQuizText(e.target.value)}
                      placeholder={`Dán nội dung câu hỏi trắc nghiệm của bạn vào đây...\nVí dụ:\nCâu 1: Thủ đô của Việt Nam là gì? [15s]\nA. Đà Nẵng\nB. TP. Hồ Chí Minh\nC. Hà Nội*\nD. Hải Phòng\nGiải thích: Hà Nội là thủ đô của Việt Nam.`}
                      className="w-full bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl p-3 text-base sm:text-xs font-mono text-[var(--color-ink)] leading-relaxed focus:border-cyan-500 focus:outline-none custom-scrollbar"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                      <span className="text-xs text-[var(--color-ink-2)]">
                        Hệ thống sẽ tự nhận diện câu hỏi, các đáp án A/B/C/D, đáp án đúng và thời gian đếm ngược.
                      </span>
                      <button
                        type="button"
                        onClick={() => handleParseQuizFromText(rawQuizText)}
                        className="px-4 py-2 rounded-xl eg-btn-gradient text-white font-bold text-xs flex items-center gap-1.5 shadow-md cursor-pointer transition active:scale-[0.99]"
                      >
                        <Wand2 className="w-4 h-4" />
                        <span>Bóc tách & nạp vào đề</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* TAB 3: BLANK BATCH */}
                {quizModalTab === 'BLANK_BATCH' && (
                  <div className="space-y-6">
                    <p className="text-xs text-[var(--color-ink-2)]">
                      Khởi tạo nhanh một danh sách các câu hỏi trắc nghiệm A-B-C-D trống với cấu hình thời gian và điểm số tùy chỉnh:
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {/* Số lượng câu */}
                      <div className="bg-[var(--color-paper-2)] p-4 rounded-xl border border-[var(--color-rule)] space-y-2">
                        <span className="text-xs font-bold text-[var(--color-ink)] block">Số Lượng Câu Hỏi:</span>
                        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Số lượng câu hỏi">
                          {[5, 10, 15, 20, 25, 30].map((num) => (
                            <button
                              key={num}
                              type="button"
                              aria-pressed={blankQuizCount === num}
                              onClick={() => setBlankQuizCount(num)}
                              className={`py-1.5 rounded-lg text-xs font-mono font-bold transition cursor-pointer ${
                                blankQuizCount === num
                                  ? 'bg-purple-700 text-white shadow-sm'
                                  : 'bg-[var(--color-paper)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                              }`}
                            >
                              {num} câu
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Thời gian mỗi câu */}
                      <div className="bg-[var(--color-paper-2)] p-4 rounded-xl border border-[var(--color-rule)] space-y-2">
                        <span className="text-xs font-bold text-[var(--color-ink)] block">Thời Gian Mỗi Câu (Giây):</span>
                        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Thời gian mỗi câu">
                          {[10, 15, 20, 30, 45, 60].map((sec) => (
                            <button
                              key={sec}
                              type="button"
                              aria-pressed={blankQuizTime === sec}
                              onClick={() => setBlankQuizTime(sec)}
                              className={`py-1.5 rounded-lg text-xs font-mono font-bold transition cursor-pointer ${
                                blankQuizTime === sec
                                  ? 'bg-[var(--color-electric)] text-white shadow-sm font-bold'
                                  : 'bg-[var(--color-paper)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                              }`}
                            >
                              {sec}s
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Điểm mỗi câu */}
                      <div className="bg-[var(--color-paper-2)] p-4 rounded-xl border border-[var(--color-rule)] space-y-2">
                        <span className="text-xs font-bold text-[var(--color-ink)] block">Điểm Mỗi Câu:</span>
                        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Điểm mỗi câu">
                          {[1.0, 2.0, 5.0, 10.0].map((sc) => (
                            <button
                              key={sc}
                              type="button"
                              aria-pressed={blankQuizScore === sc}
                              onClick={() => setBlankQuizScore(sc)}
                              className={`py-1.5 rounded-lg text-xs font-mono font-bold transition cursor-pointer ${
                                blankQuizScore === sc
                                  ? 'bg-emerald-700 text-white shadow-sm'
                                  : 'bg-[var(--color-paper)] text-[var(--color-ink-2)] hover:text-[var(--color-ink)] border border-[var(--color-rule)]'
                              }`}
                            >
                              {sc} đ
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="p-4 bg-purple-500/10 border border-purple-500/25 rounded-xl flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs text-[var(--color-ink)]">
                        <span>Tổng điểm dự kiến: </span>
                        <strong className="text-emerald-700 dark:text-emerald-400 font-mono text-sm">
                          {(blankQuizCount * blankQuizScore).toFixed(1)} điểm
                        </strong>
                        <span className="text-[var(--color-ink-2)] ml-2">
                          (Ước tính thời lượng: {Math.ceil((blankQuizCount * blankQuizTime) / 60)} phút)
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleGenerateBlankQuiz(blankQuizCount, blankQuizTime, blankQuizScore)}
                        className="px-5 py-2 rounded-xl bg-purple-700 hover:bg-purple-600 text-white font-bold text-xs flex items-center gap-2 shadow-md cursor-pointer transition-colors"
                      >
                        <ListPlus className="w-4 h-4" />
                        <span>Khởi Tạo {blankQuizCount} Câu Trống</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* 9. MODAL: LIVE QUIZ ARENA SIMULATOR (THỬ NGHIỆM ĐẤU TRƯỜNG QUIZ)          */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {showQuizArenaPreview && questions.length > 0 && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="quiz-sim-title"
            className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-md flex flex-col justify-between p-4 sm:p-6 overflow-hidden"
          >
            {/* Top Bar Simulator */}
            <div className="flex items-center justify-between border-b border-slate-800 pb-3 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-[var(--color-accent)] text-white flex items-center justify-center font-bold shadow-sm">
                  <Gamepad2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="quiz-sim-title" className="text-sm font-bold text-white flex items-center gap-2">
                    <span>Chạy thử đấu trường</span>
                    <span className="px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 text-[11px] font-mono border border-blue-500/30">
                      Câu #{previewQuizIndex + 1}/{questions.length}
                    </span>
                  </h3>
                  <p className="text-[11px] text-slate-400">Xem trước giao diện thi của thí sinh theo thời gian thực</p>
                </div>
              </div>

              {/* Status Pills */}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setPreviewSoundMuted(!previewSoundMuted)}
                  aria-pressed={!previewSoundMuted}
                  aria-label={previewSoundMuted ? 'Bật âm thanh' : 'Tắt âm thanh'}
                  className={`p-2 rounded-lg border text-xs flex items-center gap-1.5 transition cursor-pointer ${
                    previewSoundMuted
                      ? 'border-slate-700 bg-slate-800 text-slate-400'
                      : 'border-cyan-500/40 bg-cyan-500/20 text-cyan-300'
                  }`}
                  title={previewSoundMuted ? 'Bật âm thanh' : 'Tắt âm thanh'}
                >
                  {previewSoundMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>

                <div className="px-3 py-1 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 font-mono text-xs font-bold flex items-center gap-1.5 shadow-xs">
                  <Flame className="w-4 h-4 text-amber-400" />
                  <span>Chuỗi đúng x{previewQuizStreak}</span>
                </div>

                <div className="px-3 py-1 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-mono text-xs font-bold flex items-center gap-1.5 shadow-xs">
                  <Trophy className="w-4 h-4 text-emerald-400" />
                  <span>{previewQuizScore.toLocaleString()} Điểm</span>
                </div>

                <button
                  type="button"
                  onClick={() => setShowQuizArenaPreview(false)}
                  aria-label="Thoát chạy thử"
                  className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-rose-500/20 hover:text-rose-400 text-slate-400 transition cursor-pointer"
                  title="Thoát chạy thử"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Central Area: Timer & Question */}
            {(() => {
              const currentQ = questions[previewQuizIndex] || questions[0];
              const totalTime = currentQ.timeLimitSeconds || 20;
              const timerPercent = Math.max(0, Math.min(100, (previewQuizTimer / totalTime) * 100));
              const isUrgent = previewQuizTimer <= 5;

              return (
                <div className="flex-1 flex flex-col items-center justify-center max-w-4xl w-full mx-auto my-3 space-y-4 overflow-y-auto custom-scrollbar">
                  {/* Countdown Timer Graphic */}
                  <div className="flex flex-col items-center gap-1">
                    <div className={`w-16 h-16 rounded-full border-4 flex items-center justify-center font-mono text-2xl font-black transition-all ${
                      isUrgent
                        ? 'border-rose-500 text-rose-400 shadow-lg scale-110'
                        : 'border-amber-400 text-amber-300 shadow-md'
                    }`}>
                      {previewQuizTimer}
                    </div>
                    <div className="w-64 h-2 bg-slate-800 rounded-full overflow-hidden border border-slate-700">
                      <div
                        style={{ width: `${timerPercent}%` }}
                        className={`h-full transition-all duration-300 ${
                          isUrgent ? 'bg-rose-500' : 'bg-gradient-to-r from-amber-400 to-orange-500'
                        }`}
                      />
                    </div>
                  </div>

                  {/* Question Card */}
                  <div className="w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl text-center space-y-2">
                    <div className="flex items-center justify-center gap-2 text-xs font-mono text-slate-400">
                      <span>CÂU SỐ {previewQuizIndex + 1}</span>
                      <span>•</span>
                      <span>{currentQ.score || 1.0} ĐIỂM</span>
                    </div>
                    <h2 className="text-lg sm:text-xl font-bold text-white leading-relaxed">
                      {currentQ.prompt || '(Chưa nhập nội dung đề bài)'}
                    </h2>
                  </div>

                  {/* FILL_IN_BLANK Interactive Input vs Kahoot 4-Option Grid */}
                  {currentQ.type === 'FILL_IN_BLANK' ? (
                    <div className="w-full bg-slate-900/90 border border-slate-700 rounded-2xl p-5 space-y-4 text-left">
                      {currentQ.blankTemplate && (
                        <p className="text-sm text-slate-200 leading-relaxed bg-slate-950/70 border border-slate-800 rounded-xl p-3.5">
                          {currentQ.blankTemplate.replace(/\[blank_\d+\]/gi, ' [ _______ ] ')}
                        </p>
                      )}
                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <input
                          type="text"
                          aria-label="Nhập đáp án điền vào chỗ trống"
                          disabled={previewQuizRevealed}
                          value={previewBlankInput}
                          onChange={(e) => setPreviewBlankInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !previewQuizRevealed) {
                              e.preventDefault();
                              handleSubmitQuizSimulatorBlank();
                            }
                          }}
                          placeholder="Nhập từ khóa điền vào chỗ trống..."
                          className="flex-1 px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm font-semibold placeholder:text-slate-500 focus:outline-none focus:border-amber-400 disabled:opacity-60"
                        />
                        <button
                          type="button"
                          disabled={previewQuizRevealed || !previewBlankInput.trim()}
                          onClick={handleSubmitQuizSimulatorBlank}
                          className="px-5 py-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs uppercase tracking-wide transition disabled:opacity-50 cursor-pointer shrink-0"
                        >
                          Kiểm tra đáp án
                        </button>
                      </div>
                      {previewQuizRevealed && (
                        <div
                          className={`p-3 rounded-xl border text-xs font-semibold ${
                            previewBlankCorrect
                              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                              : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                          }`}
                        >
                          <div>
                            {previewBlankCorrect
                              ? 'Chính xác! Đáp án khớp với từ khóa chuẩn.'
                              : 'Chưa khớp với từ khóa đáp án.'}
                          </div>
                          {(currentQ.blankAnswers || []).length > 0 && (
                            <div className="text-slate-200 font-normal mt-1">
                              Đáp án chấp nhận: <strong>{(currentQ.blankAnswers || []).join(', ')}</strong>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                  <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {(currentQ.options || []).map((opt, oIdx) => {
                      const KAHOOT_COLORS_ARENA = [
                        { bg: 'bg-rose-700', hover: 'hover:bg-rose-600', icon: '▲', label: 'A' },
                        { bg: 'bg-blue-700', hover: 'hover:bg-blue-600', icon: '◆', label: 'B' },
                        { bg: 'bg-amber-400', hover: 'hover:bg-amber-300', icon: '●', label: 'C', text: 'text-slate-950' },
                        { bg: 'bg-emerald-700', hover: 'hover:bg-emerald-600', icon: '■', label: 'D' },
                        { bg: 'bg-purple-700', hover: 'hover:bg-purple-600', icon: '⬟', label: 'E' },
                        { bg: 'bg-cyan-700', hover: 'hover:bg-cyan-600', icon: '★', label: 'F' }
                      ];
                      const theme = KAHOOT_COLORS_ARENA[oIdx % KAHOOT_COLORS_ARENA.length];
                      const isCorrect = currentQ.correctAnswers?.includes(oIdx);
                      const isSelected = previewQuizSelectedOpt === oIdx;

                      let btnStyle = `${theme.bg} ${theme.text || 'text-white'} ${theme.hover} shadow-lg cursor-pointer`;
                      if (previewQuizRevealed) {
                        if (isCorrect) {
                          btnStyle = 'bg-emerald-500 text-slate-950 ring-4 ring-emerald-300 shadow-xl scale-[1.02] font-black';
                        } else if (isSelected) {
                          btnStyle = 'bg-rose-900/60 text-rose-300 border-2 border-rose-500 opacity-80';
                        } else {
                          btnStyle = 'bg-slate-800/40 text-slate-400 border border-slate-700/50 opacity-60';
                        }
                      }

                      return (
                        <button
                          key={oIdx}
                          type="button"
                          disabled={previewQuizRevealed}
                          onClick={() => handleSelectQuizSimulatorAnswer(oIdx)}
                          className={`p-4 rounded-xl flex items-center justify-between text-left transition-all ${btnStyle}`}
                        >
                          <div className="flex items-center gap-3">
                            <span className="w-8 h-8 rounded-lg bg-black/20 flex items-center justify-center font-bold text-sm shrink-0">
                              {theme.icon}
                            </span>
                            <span className="font-semibold text-sm leading-snug">
                              {opt || `Phương án ${theme.label}`}
                            </span>
                          </div>
                          {previewQuizRevealed && isCorrect && (
                            <span className="w-7 h-7 rounded-full bg-emerald-950 text-emerald-300 flex items-center justify-center font-bold shrink-0">
                              <Check className="w-4 h-4" />
                            </span>
                          )}
                          {previewQuizRevealed && isSelected && !isCorrect && (
                            <span className="w-7 h-7 rounded-full bg-rose-950 text-rose-300 flex items-center justify-center font-bold shrink-0">
                              <X className="w-4 h-4" />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  )}

                  {/* Explanation card after reveal */}
                  {previewQuizRevealed && currentQ.explanation && (
                    <motion.div
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="w-full p-4 rounded-xl bg-indigo-950/40 border border-indigo-700/50 text-xs text-indigo-200 text-left space-y-1"
                    >
                      <span className="font-bold text-indigo-300 flex items-center gap-1.5">
                        <BookOpen className="w-3.5 h-3.5 text-indigo-400" />
                        Lời giải thích chi tiết:
                      </span>
                      <p className="leading-relaxed text-slate-300">{currentQ.explanation}</p>
                    </motion.div>
                  )}
                </div>
              );
            })()}

            {/* Bottom Bar Simulator */}
            <div className="flex items-center justify-between border-t border-slate-800 pt-3 shrink-0">
              <button
                type="button"
                onClick={() => handleOpenQuizSimulator(previewQuizIndex)}
                className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Làm lại câu này</span>
              </button>

              <div className="flex items-center gap-2">
                {previewQuizIndex < questions.length - 1 ? (
                  <button
                    type="button"
                    onClick={handleNextQuizSimulatorQuestion}
                    className="px-5 py-2 rounded-xl eg-btn-gradient text-white font-extrabold text-xs flex items-center gap-2 shadow-md cursor-pointer"
                  >
                    <span>Câu Tiếp Theo</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      playQuizSound('fanfare');
                      setShowQuizArenaPreview(false);
                      toast.success(`Tổng kết: Bạn đạt ${previewQuizScore.toLocaleString()} Điểm!`);
                    }}
                    className="px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white font-black text-xs flex items-center gap-2 shadow-md cursor-pointer transition-colors"
                  >
                    <Trophy className="w-4 h-4" />
                    <span>Hoàn Thành & Đóng</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </AnimatePresence>

      <ConfirmDialog
        isOpen={pendingTypeSwitch !== null}
        onClose={() => setPendingTypeSwitch(null)}
        onConfirm={() => {
          if (!pendingTypeSwitch) return;
          const t = pendingTypeSwitch;
          setQuestions(prev => {
            const next = [...prev];
            const cur = next[currentSelectedIdx];
            const normalized: BuilderQuestion = {
              ...cur,
              type: t,
              options: [],
              correctAnswers: [],
            };
            if (t === 'FILL_IN_BLANK' && (!normalized.blankAnswers || normalized.blankAnswers.length === 0)) {
              normalized.blankTemplate = normalized.blankTemplate || 'Điền đáp án đúng vào chỗ trống: [blank_1]';
              normalized.blankAnswers = [''];
            }
            next[currentSelectedIdx] = normalized;
            return next;
          });
          setPendingTypeSwitch(null);
        }}
        title="Xác nhận đổi loại câu hỏi?"
        description="Câu hỏi hiện tại đang có các phương án trắc nghiệm đã soạn. Chuyển sang loại câu hỏi không có lựa chọn sẽ xóa các phương án này. Bạn có chắc muốn tiếp tục?"
        confirmLabel="Đổi loại câu hỏi"
        variant="warning"
      />
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(studioShell, document.body) : studioShell;
};
