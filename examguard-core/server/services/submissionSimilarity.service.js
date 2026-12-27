const fsp = require('fs/promises');
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const ExamSession = require('../models/examSession.model');
const ExamPaper = require('../models/examPaper.model');
const ExamStudent = require('../models/examStudent.model');
const ExamSubmission = require('../models/examSubmission.model');
const crypto = require('crypto');
const { resolveSafeSubmissionPath, WHOLE_EXAM_FILE_KEY, normalizeWholeExamFiles } = require('../utils/submissionFile.helper');

/**
 * =========================================================================
 * LỚP 5 — SO SÁNH ĐỘ GIỐNG BÀI NỘP (kiểu MOSS, thuật toán Winnowing)
 *
 * - Trích văn bản từ: văn bản/mã nguồn, .zip (chỉ các tệp văn bản bên trong), .docx/.xlsx/.pptx
 * - Chuẩn hóa: bỏ chú thích, bỏ khoảng trắng; chế độ "cấu trúc" gom mọi tên biến/số/chuỗi
 *   về token chung để bắt kiểu chép rồi ĐỔI TÊN BIẾN
 * - Vân tay Winnowing (k=5 token, cửa sổ 4) → độ chứa (containment) giữa 2 bài
 * - RULE-SEC-02: trước khi công bố điểm chỉ hiển thị Mã phách, không lộ danh tính
 *
 * Giới hạn trung thực: không đọc được .pdf/.rar/.7z/ảnh; tệp quá ngắn bị bỏ qua;
 * đây là công cụ HỖ TRỢ rà soát, kết luận vi phạm vẫn thuộc về Giảng viên/Hội đồng.
 * =========================================================================
 */

const TEXT_EXTS = new Set(['.txt', '.sql', '.py', '.cpp', '.c', '.h', '.java', '.cs', '.csv', '.json', '.md']);
const OFFICE_EXTS = new Set(['.docx', '.xlsx', '.pptx']);
const C_LIKE = new Set(['.c', '.cpp', '.h', '.java', '.cs']);
const MAX_FILE_TEXT_CHARS = 400 * 1024;
const MAX_ZIP_ENTRIES_SCAN = 2000;
const MAX_DOCS_PER_QUESTION = 400;
const K_GRAM = 5;
const WINDOW = 4;

const KEYWORDS = new Set([
  // SQL
  'select', 'from', 'where', 'insert', 'into', 'values', 'update', 'delete', 'create', 'table', 'alter', 'drop',
  'primary', 'key', 'foreign', 'references', 'not', 'null', 'unique', 'default', 'index', 'join', 'inner', 'left',
  'right', 'outer', 'on', 'group', 'by', 'order', 'having', 'limit', 'as', 'and', 'or', 'in', 'like', 'between',
  'varchar', 'int', 'integer', 'float', 'double', 'date', 'datetime', 'text', 'boolean', 'trigger', 'procedure',
  'begin', 'end', 'declare', 'set', 'view', 'constraint', 'check', 'auto_increment', 'engine',
  // C / C++ / Java / C# / Python
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue', 'return', 'void', 'char', 'long',
  'short', 'unsigned', 'struct', 'class', 'public', 'private', 'protected', 'static', 'const', 'new', 'this',
  'include', 'define', 'using', 'namespace', 'def', 'import', 'from', 'try', 'catch', 'finally', 'throw',
  'print', 'printf', 'scanf', 'cout', 'cin', 'main', 'true', 'false', 'none', 'elif', 'lambda', 'pass', 'with',
]);

// ----------------------------------------------------------------- extraction
function stripTags(xml) {
  return String(xml || '')
    .replace(/<\/(w:p|a:p|row|si)>/g, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function stripCommentsByExt(text, ext) {
  let t = String(text || '');
  if (ext === '.sql') {
    t = t.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
  } else if (ext === '.py') {
    t = t.replace(/(^|\s)#[^\n]*/g, ' ');
  } else if (C_LIKE.has(ext)) {
    t = t.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
  }
  return t;
}

async function extractOfficeText(zip, ext) {
  const parts = [];
  if (ext === '.docx') {
    const f = zip.file('word/document.xml');
    if (f) parts.push(stripTags(await f.async('string')));
  } else if (ext === '.xlsx') {
    const ss = zip.file('xl/sharedStrings.xml');
    if (ss) parts.push(stripTags(await ss.async('string')));
    const sheetNames = Object.keys(zip.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).slice(0, 30);
    for (const n of sheetNames) {
      const xml = await zip.file(n).async('string');
      const formulas = (xml.match(/<f[^>]*>[\s\S]*?<\/f>/g) || []).map(stripTags);
      if (formulas.length) parts.push(formulas.join('\n'));
    }
  } else if (ext === '.pptx') {
    const slideNames = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).slice(0, 200);
    for (const n of slideNames) parts.push(stripTags(await zip.file(n).async('string')));
  }
  return parts.join('\n');
}

/**
 * Trích văn bản so sánh từ buffer tệp.
 * @returns {Promise<{text: string, supported: boolean, reason?: string}>}
 */
async function extractComparableText(buffer, ext) {
  const e = String(ext || '').toLowerCase();
  if (TEXT_EXTS.has(e)) {
    const raw = buffer.toString('utf8').slice(0, MAX_FILE_TEXT_CHARS);
    return { text: stripCommentsByExt(raw, e), supported: true };
  }
  if (OFFICE_EXTS.has(e)) {
    try {
      const zip = await JSZip.loadAsync(buffer);
      const text = (await extractOfficeText(zip, e)).slice(0, MAX_FILE_TEXT_CHARS);
      return { text, supported: true };
    } catch {
      return { text: '', supported: false, reason: 'OFFICE_UNREADABLE' };
    }
  }
  if (e === '.zip') {
    try {
      const zip = await JSZip.loadAsync(buffer);
      const names = Object.keys(zip.files)
        .filter((n) => !zip.files[n].dir)
        .filter((n) => !/(^|\/)(__macosx|node_modules|\.git|venv|\.venv|__pycache__|bin|obj)\//i.test(n))
        .sort()
        .slice(0, MAX_ZIP_ENTRIES_SCAN);
      let total = '';
      for (const n of names) {
        const fe = path.extname(n).toLowerCase();
        if (!TEXT_EXTS.has(fe) && !OFFICE_EXTS.has(fe)) continue;
        const sub = await extractComparableText(await zip.file(n).async('nodebuffer'), fe);
        if (sub.text) total += `\n${sub.text}`;
        if (total.length >= MAX_FILE_TEXT_CHARS) break;
      }
      return { text: total.slice(0, MAX_FILE_TEXT_CHARS), supported: true };
    } catch {
      return { text: '', supported: false, reason: 'ZIP_UNREADABLE' };
    }
  }
  return { text: '', supported: false, reason: 'UNSUPPORTED_TYPE' };
}

// ----------------------------------------------------------------- fingerprint
const TOKEN_RE = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|[A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?|\S/g;

function tokenize(text) {
  return String(text || '').match(TOKEN_RE) || [];
}

function normalizeTokens(tokens, mode) {
  if (mode === 'raw') return tokens.map((t) => t.toLowerCase());
  return tokens.map((t) => {
    const c = t[0];
    if (c === '"' || c === "'") return 'STR';
    if (/\d/.test(c)) return 'NUM';
    if (/[A-Za-z_]/.test(c)) {
      const low = t.toLowerCase();
      return KEYWORDS.has(low) ? low : 'ID';
    }
    return t;
  });
}

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function winnow(tokens, k = K_GRAM, w = WINDOW) {
  const fp = new Set();
  if (tokens.length < k) return fp;
  const hashes = [];
  for (let i = 0; i <= tokens.length - k; i++) {
    hashes.push(fnv1a(tokens.slice(i, i + k).join('\u0001')));
  }
  if (hashes.length <= w) {
    fp.add(Math.min(...hashes));
    return fp;
  }
  for (let i = 0; i <= hashes.length - w; i++) {
    let minIdx = i;
    for (let j = i + 1; j < i + w; j++) {
      if (hashes[j] <= hashes[minIdx]) minIdx = j;
    }
    fp.add(hashes[minIdx]);
  }
  return fp;
}

function buildFingerprints(text) {
  const tokens = tokenize(text);
  return {
    struct: winnow(normalizeTokens(tokens, 'struct')),
    raw: winnow(normalizeTokens(tokens, 'raw')),
    tokenCount: tokens.length,
  };
}

function removeTemplate(fp, templateFp) {
  if (!templateFp) return fp;
  for (const h of templateFp.struct) fp.struct.delete(h);
  for (const h of templateFp.raw) fp.raw.delete(h);
  return fp;
}

function setSimilarity(A, B) {
  if (A.size === 0 || B.size === 0) return { containment: 0, jaccard: 0, shared: 0 };
  const [small, large] = A.size <= B.size ? [A, B] : [B, A];
  let shared = 0;
  for (const h of small) if (large.has(h)) shared++;
  const union = A.size + B.size - shared;
  return { containment: shared / small.size, jaccard: union ? shared / union : 0, shared };
}

function compareFingerprints(a, b) {
  const s = setSimilarity(a.struct, b.struct);
  const r = setSimilarity(a.raw, b.raw);
  return {
    structural: s.containment,
    raw: r.containment,
    jaccard: s.jaccard,
    score: Math.max(s.containment, r.containment),
    shared: s.shared,
  };
}

/** Tiện ích kiểm thử: so sánh 2 đoạn văn bản thuần. */
function computeTextSimilarity(textA, textB) {
  return compareFingerprints(buildFingerprints(textA), buildFingerprints(textB));
}

// ------------------------------------------------------------------ analysis
async function readDocForAnswer(answer, ansKey) {
  // Trả { kind, text, sha256, fileName, ext } hoặc { skipped: reason }
  if (typeof answer === 'string') {
    return { kind: 'TEXT', text: answer, sha256: null, fileName: null, ext: '' };
  }
  if (!answer || typeof answer !== 'object') return { skipped: 'EMPTY' };

  const textual = [answer.text, answer.code].filter((x) => typeof x === 'string' && x.trim()).join('\n');

  // Hỗ trợ bài nộp nhiều tệp rời kiểu Google Classroom (WHOLE_EXAM files[])
  if (Array.isArray(answer.files) && answer.files.length > 0) {
    const fileItems = normalizeWholeExamFiles(answer);
    if (fileItems.length === 1) {
      return readDocForAnswer({ ...fileItems[0], text: textual }, ansKey);
    }
    const textParts = [];
    const hashes = [];
    const origNames = [];
    const blindNames = [];
    let lastSkipReason = null;

    for (const item of fileItems) {
      if (!item.storageName) continue;
      const abs = resolveSafeSubmissionPath(item.storageName);
      if (!abs || !fs.existsSync(abs)) {
        lastSkipReason = 'FILE_MISSING';
        continue;
      }
      const ext = String(item.fileExt || path.extname(item.fileName || '')).toLowerCase();
      const buf = await fsp.readFile(abs);
      const ex = await extractComparableText(buf, ext);
      if (item.sha256) hashes.push(item.sha256);
      if (item.fileName) origNames.push(item.fileName);
      if (item.blindFileName) blindNames.push(item.blindFileName);
      if (ex.supported && ex.text.trim()) {
        textParts.push(ex.text);
      } else if (!ex.supported) {
        lastSkipReason = ex.reason || 'UNSUPPORTED_TYPE';
      }
    }

    if (textParts.length === 0) {
      if (textual) return { kind: 'TEXT', text: textual, sha256: null, fileName: null, ext: '' };
      return { skipped: lastSkipReason || 'EMPTY' };
    }
    const combinedSha =
      hashes.length === fileItems.length && hashes.length > 0
        ? crypto.createHash('sha256').update(hashes.slice().sort().join(':')).digest('hex')
        : null;
    return {
      kind: 'FILE',
      text: `${textParts.join('\n')}\n${textual}`,
      sha256: combinedSha,
      fileName: origNames.join(', ') || null,
      blindFileName: blindNames.join(', ') || null,
      ext: '.multi',
    };
  }

  if (answer.storageName) {
    const abs = resolveSafeSubmissionPath(answer.storageName);
    if (!abs || !fs.existsSync(abs)) return { skipped: 'FILE_MISSING' };
    const ext = String(answer.fileExt || path.extname(answer.fileName || '')).toLowerCase();
    const buf = await fsp.readFile(abs);
    const ex = await extractComparableText(buf, ext);
    if (!ex.supported) return { skipped: ex.reason || 'UNSUPPORTED_TYPE', sha256: answer.sha256 || null, fileName: answer.fileName, ext };
    return {
      kind: 'FILE',
      text: `${ex.text}\n${textual}`,
      sha256: answer.sha256 || null,
      fileName: answer.fileName || null,
      blindFileName: answer.blindFileName || null,
      ext,
    };
  }
  if (textual) return { kind: 'TEXT', text: textual, sha256: null, fileName: null, ext: '' };
  return { skipped: 'EMPTY' };
}

async function analyzeSessionSimilarity(sessionId, { threshold = 0.6, minFingerprints = 20, maxPairs = 200 } = {}) {
  const session = await ExamSession.findById(sessionId).lean();
  if (!session) {
    const err = new Error('Không tìm thấy ca thi!');
    err.status = 404;
    throw err;
  }
  const paper = await ExamPaper.findById(session.examPaper).lean();
  const questions = new Map();
  (paper?.questions || []).forEach((q, idx) => questions.set(String(q._id), { stt: q.stt || idx + 1, q }));
  // Hỗ trợ so sánh độ giống khi ca thi nộp 1 tệp chung cho toàn bộ bài thi (WHOLE_EXAM)
  questions.set(WHOLE_EXAM_FILE_KEY, { stt: 0, q: {}, isWholeExam: true });

  const identityRevealed = ['APPROVED', 'PUBLISHED'].includes(session.gradingStatus);
  const students = await ExamStudent.find({ session: session._id })
    .populate('student', 'fullName name studentCode')
    .lean();
  const studentMap = new Map(students.map((s) => [String(s._id), s]));
  const subs = await ExamSubmission.find({ session: session._id }).lean();

  const docsByQ = new Map();
  const skipped = {};
  const addSkip = (r) => { skipped[r] = (skipped[r] || 0) + 1; };

  for (const sub of subs) {
    const es = studentMap.get(String(sub.examStudent));
    if (!es) continue;
    const answers = sub.answers instanceof Map ? Object.fromEntries(sub.answers) : (sub.answers || {});
    for (const [qKey, ans] of Object.entries(answers)) {
      const qInfo = questions.get(String(qKey));
      if (!qInfo) continue;
      const doc = await readDocForAnswer(ans, qKey);
      if (doc.skipped) {
        if (doc.skipped !== 'EMPTY') addSkip(doc.skipped);
        continue;
      }
      const fp = buildFingerprints(doc.text);
      const tpl = qInfo.q.starterCode || (qInfo.q.templateCode && Object.values(qInfo.q.templateCode)[0]) || '';
      if (tpl && String(tpl).trim()) removeTemplate(fp, buildFingerprints(String(tpl)));
      if (fp.struct.size < minFingerprints && fp.raw.size < minFingerprints) {
        addSkip('TOO_SHORT');
        continue;
      }
      if (!docsByQ.has(String(qKey))) docsByQ.set(String(qKey), []);
      docsByQ.get(String(qKey)).push({ es, doc, fp });
    }
  }

  const describe = (d) => {
    const es = d.es;
    const stu = es.student || {};
    return {
      examStudentId: String(es._id),
      blindCode: es.blindCode,
      candidateCode: identityRevealed ? es.candidateCode : null,
      studentCode: identityRevealed ? stu.studentCode || null : null,
      studentName: identityRevealed ? stu.fullName || stu.name || null : null,
      kind: d.doc.kind,
      fileName: d.doc.kind === 'FILE' ? (identityRevealed ? d.doc.fileName : d.doc.blindFileName || null) : null,
    };
  };

  const pairs = [];
  const identicalGroups = [];
  let pairsCompared = 0;
  let truncated = false;

  for (const [qKey, docsRaw] of docsByQ) {
    const qInfo = questions.get(qKey);
    let docs = docsRaw;
    if (docs.length > MAX_DOCS_PER_QUESTION) {
      docs = docs.slice(0, MAX_DOCS_PER_QUESTION);
      truncated = true;
    }

    // Nhóm tệp trùng 100% theo SHA-256
    const byHash = new Map();
    for (const d of docs) {
      if (!d.doc.sha256) continue;
      if (!byHash.has(d.doc.sha256)) byHash.set(d.doc.sha256, []);
      byHash.get(d.doc.sha256).push(d);
    }
    for (const [sha, members] of byHash) {
      if (members.length > 1) {
        identicalGroups.push({ questionStt: qInfo.stt, sha256: sha, members: members.map(describe) });
      }
    }

    for (let i = 0; i < docs.length; i++) {
      for (let j = i + 1; j < docs.length; j++) {
        pairsCompared++;
        const a = docs[i];
        const b = docs[j];
        const sameFile = a.doc.sha256 && a.doc.sha256 === b.doc.sha256;
        const cmp = compareFingerprints(a.fp, b.fp);
        const score = sameFile ? 1 : cmp.score;
        if (score >= threshold) {
          pairs.push({
            questionStt: qInfo.stt,
            similarity: Math.round(score * 1000) / 1000,
            structural: Math.round(cmp.structural * 1000) / 1000,
            raw: Math.round(cmp.raw * 1000) / 1000,
            identicalFile: Boolean(sameFile),
            sharedFingerprints: cmp.shared,
            a: describe(a),
            b: describe(b),
          });
        }
      }
    }
  }

  pairs.sort((x, y) => y.similarity - x.similarity);

  return {
    sessionId: String(session._id),
    sessionCode: session.code,
    gradingStatus: session.gradingStatus,
    identityRevealed,
    threshold,
    stats: {
      questionsAnalyzed: docsByQ.size,
      documents: Array.from(docsByQ.values()).reduce((n, arr) => n + arr.length, 0),
      pairsCompared,
      skipped,
      truncated,
    },
    pairs: pairs.slice(0, maxPairs),
    totalPairsAboveThreshold: pairs.length,
    identicalGroups,
  };
}

module.exports = {
  extractComparableText,
  buildFingerprints,
  compareFingerprints,
  computeTextSimilarity,
  analyzeSessionSimilarity,
  tokenize,
  normalizeTokens,
};
