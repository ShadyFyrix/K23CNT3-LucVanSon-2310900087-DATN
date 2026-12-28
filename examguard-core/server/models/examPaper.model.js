const mongoose = require('mongoose');

const QuestionSchema = new mongoose.Schema({
  stt: { type: Number, required: true },
  type: { 
    type: String, 
    enum: [
      'MULTIPLE_CHOICE', 
      'ESSAY', 
      'CODING_PROBLEM',
      'FILL_IN_BLANK',
      'IMAGE_MCQ',
      'AUDIO_LISTENING',
      'GEOMETRY_CANVAS',
      'CODE_DEBUG'
    ], 
    default: 'MULTIPLE_CHOICE' 
  },
  content: { type: String, required: true },
  image: { type: String, default: null },
  imageCaption: { type: String, default: '' },
  score: { type: Number, required: true, default: 0.5 },
  
  // Dành riêng cho MULTIPLE_CHOICE
  options: [{ type: String }], // Danh sách phương án ["A...", "B...", "C...", "D..."]
  correctAnswer: { 
    type: mongoose.Schema.Types.Mixed, 
    default: null // Số index (0, 1, 2, 3) hoặc mảng [0, 2] nếu chọn nhiều đáp án
  },
  correctAnswers: [{ type: Number }], // Danh sách index các đáp án đúng (VD: [0, 2] nghĩa là cả A và C đúng)
  selectionMode: {
    type: String,
    enum: ['SINGLE', 'MULTIPLE', 'ALTERNATIVE'],
    default: 'SINGLE' // SINGLE: chọn 1 đáp án; MULTIPLE: chọn đủ các đáp án đúng; ALTERNATIVE: chọn 1 trong các đáp án đúng đều được điểm
  },
  scoringMode: {
    type: String,
    enum: ['ALL_OR_NOTHING', 'PARTIAL_CREDIT', 'PARTIAL_NEGATIVE'],
    default: 'ALL_OR_NOTHING'
  },
  explanation: { 
    type: String, 
    default: '' // Lời giải thích chi tiết vì sao đáp án đúng (công bố cho SV sau duyệt)
  },
  difficulty: {
    type: String,
    enum: ['EASY', 'MEDIUM', 'HARD'],
    default: 'MEDIUM'
  },
  chapter: {
    type: String,
    trim: true,
    default: ''
  },
  tags: [{ type: String, trim: true }],
  timeLimitSeconds: { 
    type: Number, 
    default: 20 // Thời gian giới hạn đếm ngược mỗi câu khi thi Quiz Arena (giây)
  },

  // Dành riêng cho FILL_IN_BLANK
  blankTemplate: { type: String, default: '' },
  blankAnswers: [{ type: String }],

  // Dành riêng cho AUDIO_LISTENING
  audioUrl: { type: String, default: null },
  audioName: { type: String, default: null },
  playLimit: { type: Number, default: 2 },

  // Dành riêng cho GEOMETRY_CANVAS
  geometryData: { type: mongoose.Schema.Types.Mixed, default: null },

  // Dành riêng cho CODE_DEBUG
  buggyCode: { type: String, default: '' },
  fixedCode: { type: String, default: '' },

  // Dành riêng cho ESSAY
  submissionMethod: {
    type: String,
    enum: ['AUTO', 'MCQ_SELECT', 'TEXT_EDITOR', 'FILE_UPLOAD', 'HYBRID_TEXT_FILE'],
    default: 'AUTO' // Tùy biến phương thức nộp bài: Chọn đáp án, Gõ text, Nộp ảnh bài làm giấy/file, hoặc Kết hợp
  },
  allowAttachment: { type: Boolean, default: true },
  attachments: [{
    fileName: { type: String, required: true },
    fileUrl: { type: String, required: true },
    fileSize: { type: Number, default: 0 },
    mimeType: { type: String, default: '' }
  }],
  gradingGuide: { type: String, default: '' },
  suggestedKeywords: [{ type: String }],
  minWords: { type: Number, default: 0 },

  // Dành riêng cho CODING_PROBLEM & CODE_DEBUG
  languages: [{ type: String }], // ['c', 'cpp', 'python', 'java']
  codeLanguage: { type: String, default: 'cpp' },
  starterCode: { type: String, default: '' },
  testCases: [{
    input: { type: String, default: '' },
    expectedOutput: { type: String, default: '' },
    isHidden: { type: Boolean, default: false },
    timeoutMs: { type: Number, default: 1000 }
  }],
  templateCode: { type: Map, of: String } // { "c": "...", "python": "..." }
}, { _id: true });

const ExamPaperSchema = new mongoose.Schema({
  code: { 
    type: String, 
    required: true, 
    unique: true, 
    uppercase: true, 
    trim: true // VD: 'DE-C-2026-01'
  },
  title: { 
    type: String, 
    required: true, 
    trim: true // VD: 'Kiểm tra Kỹ thuật Lập trình - HK1 2026-2027'
  },
  subject: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Course',
    required: true 
  },
  subjectName: { type: String, default: '' },
  createdBy: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'User',
    required: true 
  },
  durationMinutes: { 
    type: Number, 
    required: true, 
    default: 60 
  },
  totalScore: { 
    type: Number, 
    default: 10.0 
  },
  shuffleQuestions: { 
    type: Boolean, 
    default: true 
  },
  shuffleOptions: { 
    type: Boolean, 
    default: true 
  },
  // Cấu hình đề thi dạng File đính kèm (PDF / Word / Image)
  paperType: { 
    type: String, 
    enum: ['STRUCTURED_QUIZ', 'FILE_ATTACHED', 'STRUCTURED'], 
    default: 'STRUCTURED_QUIZ' 
  },
  structureType: {
    type: String,
    enum: ['PURE_MCQ', 'HYBRID', 'PURE_ESSAY'],
    default: 'PURE_MCQ'
  },
  mcqCount: { type: Number, default: 0 },
  essayCount: { type: Number, default: 0 },
  fileUrl: { type: String, default: null },
  fileName: { type: String, default: null },
  fileSize: { type: Number, default: 0 },
  totalQuestions: { type: Number, default: 0 },
  submissionMode: { 
    type: String, 
    enum: ['OMR_BUBBLE_SHEET', 'ESSAY_TEXT', 'FILE_UPLOAD', 'HYBRID', 'ONLINE_ONLY'], 
    default: 'OMR_BUBBLE_SHEET' 
  },
  answerKeyString: { type: String, default: '' }, // Ví dụ: "1:A, 2:B, 3:C, 4:D..."
  containsEmbeddedAnswers: { type: Boolean, default: false },
  hideOriginalFileFromCandidate: { type: Boolean, default: false },

  // Chuyên biệt cho Đấu trường Quiz & Gamification
  isQuizArena: { type: Boolean, default: false },
  quizSettings: {
    defaultTimePerQuestion: { type: Number, default: 20 },
    speedBonus: { type: Boolean, default: true }
  },

  questions: [QuestionSchema],
  status: { 
    type: String, 
    enum: ['DRAFT', 'APPROVED', 'ACTIVE'], 
    default: 'DRAFT' 
  },
  adjustedQuestions: [{ // Lưu lịch sử can thiệp sửa đáp án sau khi thi
    questionIndex: Number,
    action: { type: String, enum: ['ADD_VALID_ANSWER', 'REPLACE_ANSWER', 'CANCEL_QUESTION'] },
    acceptedAnswers: [mongoose.Schema.Types.Mixed],
    reason: String,
    adjustedAt: { type: Date, default: Date.now },
    adjustedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  }]
}, { timestamps: true });

module.exports = mongoose.model('ExamPaper', ExamPaperSchema);
