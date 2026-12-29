const fs = require('fs');
const path = require('path');
const mammoth = require('mammoth');

/**
 * Chuyển đổi số La Mã (I..XXXIX) sang số nguyên; trả về null nếu không hợp lệ
 */
function romanToInt(str) {
  if (!str || typeof str !== 'string') return null;
  const s = str.trim().toUpperCase();
  if (!/^[IVXLCDM]+$/.test(s)) return null;
  const map = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const cur = map[s[i]];
    const next = map[s[i + 1]] || 0;
    if (cur < next) total -= cur;
    else total += cur;
  }
  return total > 0 && total <= 200 ? total : null;
}

/**
 * Phân tích HTML sinh ra từ Word (.docx) để phát hiện đáp án được tô đậm (<strong>/<b>)
 * hoặc gạch chân (<u>) khi tệp gốc không dùng ký hiệu * hay bảng đáp án.
 */
function extractFormattedAnswersFromHtml(htmlText) {
  const formattedMap = new Map(); // questionOrder (1-based) -> number[]
  if (!htmlText || typeof htmlText !== 'string') return formattedMap;

  // Tách thô theo thẻ đoạn văn / ô bảng để xác định vị trí từng câu hỏi
  const blockRegex = /<(?:p|li|td|div|h[1-6])[^>]*>([\s\S]*?)<\/(?:p|li|td|div|h[1-6])>/gi;
  const blocks = [];
  let bm;
  while ((bm = blockRegex.exec(htmlText)) !== null) {
    const inner = bm[1].trim();
    if (inner) blocks.push(inner);
  }
  if (blocks.length === 0) return formattedMap;

  const stripTags = (s) =>
    s
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/\s+/g, ' ')
      .trim();

  let currentQNum = null;
  let currentCandidates = []; // { code, hasEmphasis }
  let currentTotalOpts = 0;

  const flushQuestion = () => {
    if (currentQNum !== null && currentTotalOpts >= 2) {
      const emphasized = [];
      for (const c of currentCandidates) {
        if (c.hasEmphasis && !emphasized.includes(c.code)) {
          emphasized.push(c.code);
        }
      }
      // Chỉ ghi nhận nếu không phải tất cả các phương án đều được tô đậm (tránh bôi đậm toàn bộ nhãn A.B.C.D.)
      if (emphasized.length >= 1 && emphasized.length < currentTotalOpts) {
        formattedMap.set(currentQNum, emphasized.sort((a, b) => a - b));
      }
    }
    currentCandidates = [];
    currentTotalOpts = 0;
  };

  for (const htmlBlock of blocks) {
    const plain = stripTags(htmlBlock);
    if (!plain) continue;

    // Kiểm tra xem block này có bắt đầu câu hỏi mới không
    const qMatch = plain.match(
      /^(?:(?:Câu(?:\s+hỏi)?|Question|Q\.?|Bài(?:\s+tập)?)\s*(\d+|[IVXLCDM]+)(?=\s|$|[:.\-\(\)])|\((\d+)\)\s+|\[(\d+)\]\s+|(\d+)\s*[.\/)]\s+)/i
    );
    if (qMatch) {
      const rawNum = qMatch[1] || qMatch[2] || qMatch[3] || qMatch[4];
      const qNum = /^\d+$/.test(rawNum) ? parseInt(rawNum, 10) : romanToInt(rawNum);
      if (qNum) {
        flushQuestion();
        currentQNum = qNum;
      }
    }

    if (currentQNum === null) continue;

    // Kiểm tra các phương án có thẻ <strong>, <b>, <u> hoặc style="text-decoration: underline"
    const emphasisRegex =
      /<(strong|b|u)(?:\s[^>]*)?>([\s\S]*?)<\/\1>|<span[^>]*text-decoration:\s*underline[^>]*>([\s\S]*?)<\/span>/gi;
    const emphasizedSegments = [];
    let em;
    while ((em = emphasisRegex.exec(htmlBlock)) !== null) {
      emphasizedSegments.push(stripTags(em[2] || em[3] || ''));
    }

    const optMatches = [...plain.matchAll(/(?:^|\t|\s{2,}|\s)([A-Fa-f])\s*[.:)]\s+/g)];
    if (optMatches.length > 0) {
      for (const om of optMatches) {
        const ch = om[1].toUpperCase();
        const code = ch.charCodeAt(0) - 65;
        if (code >= 0 && code <= 5) {
          currentTotalOpts++;
          const isEmphasized = emphasizedSegments.some((seg) => {
            const trimmed = seg.trim();
            return new RegExp(`^[*]?${ch}[*]?\\s*[.:)]`, 'i').test(trimmed) || new RegExp(`^${ch}$`, 'i').test(trimmed);
          });
          currentCandidates.push({ code, hasEmphasis: isEmphasized });
        }
      }
    }
  }
  flushQuestion();

  return formattedMap;
}

/**
 * Trích xuất hình ảnh nhúng (<img src="data:image/...">) từ HTML của tệp Word (.docx)
 * theo đúng số thứ tự câu hỏi và lưu vào uploads/question-media/
 */
function extractEmbeddedImagesFromHtml(htmlText) {
  const imageMap = new Map();
  if (!htmlText || typeof htmlText !== 'string' || !htmlText.includes('<img')) return imageMap;

  const mediaDir = path.join(__dirname, '..', '..', 'uploads', 'question-media');
  try {
    if (!fs.existsSync(mediaDir)) fs.mkdirSync(mediaDir, { recursive: true });
  } catch (_) {
    return imageMap;
  }

  const blockRegex = /<(?:p|li|td|div|h[1-6])[^>]*>([\s\S]*?)<\/(?:p|li|td|div|h[1-6])>/gi;
  const stripTags = (s) =>
    s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();

  let currentQNum = null;
  let bm;
  while ((bm = blockRegex.exec(htmlText)) !== null) {
    const inner = bm[1];
    const plain = stripTags(inner);
    const qMatch = plain.match(
      /^(?:(?:Câu(?:\s+hỏi)?|Question|Q\.?|Bài(?:\s+tập)?)\s*(\d+|[IVXLCDM]+)(?=\s|$|[:.\-\(\)])|\((\d+)\)\s+|\[(\d+)\]\s+|(\d+)\s*[.\/)]\s+)/i
    );
    if (qMatch) {
      const rawNum = qMatch[1] || qMatch[2] || qMatch[3] || qMatch[4];
      const qNum = /^\d+$/.test(rawNum) ? parseInt(rawNum, 10) : romanToInt(rawNum);
      if (qNum) currentQNum = qNum;
    }

    if (currentQNum !== null && !imageMap.has(currentQNum)) {
      const imgMatch = inner.match(/<img[^>]+src=["']data:image\/(png|jpeg|jpg|webp|gif);base64,([^"']+)["']/i);
      if (imgMatch) {
        try {
          const ext = imgMatch[1].toLowerCase() === 'jpeg' ? 'jpg' : imgMatch[1].toLowerCase();
          const buf = Buffer.from(imgMatch[2], 'base64');
          if (buf.length >= 200) {
            const fname = `docx_q${currentQNum}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.${ext}`;
            fs.writeFileSync(path.join(mediaDir, fname), buf);
            imageMap.set(currentQNum, `/uploads/question-media/${fname}`);
          }
        } catch (_) {}
      }
    }
  }

  return imageMap;
}

/**
 * Tách và làm sạch lời giải / đáp án được viết xen kẽ bên trong từng câu hỏi
 */
function extractEmbeddedAnswerAndExplanation(qRaw) {
  const inlineAnswerRegex =
    /(?:^|\n)\s*\[?\s*(?:Đáp\s*án(?:\s*đúng)?|Đ\/A|Trả\s*lời|Lời\s*giải|Giải\s*thích|Hướng\s*dẫn(?:\s*chấm|\s*giải)?|Answer|Explanation|Solution)\s*[:=\-]\s*([\s\S]*)$/im;

  const match = qRaw.match(inlineAnswerRegex);
  if (!match) {
    return {
      cleanQRaw: qRaw,
      inlineAnswers: [],
      explanation: '',
      hasEmbedded: false
    };
  }

  const cleanQRaw = qRaw.substring(0, match.index).trim();
  let tail = match[0].trim();
  // Loại bỏ ngoặc vuông bao quanh kiểu [Giải thích: ...]
  if (tail.startsWith('[') && tail.endsWith(']')) {
    tail = tail.slice(1, -1).trim();
  }

  const inlineAnswers = [];
  let explanationParts = [];

  // Tách dòng đáp án & các dòng giải thích bên dưới nếu có nhiều mục
  const lines = tail.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const ansHeader = line.match(
      /^\[?\s*(?:Đáp\s*án(?:\s*đúng)?|Đ\/A|Answer)\s*[:=\-]\s*(.+?)\]?$/i
    );
    if (ansHeader) {
      const val = ansHeader[1].trim();
      // Kiểm tra dạng chữ cái đáp án: "A", "A, C", "B. Vì...", "C (đúng)"
      const letterMatch = val.match(/^([A-Fa-f](?:\s*[,;\/&\s]\s*[A-Fa-f])*)(?:\s*[.:)\-]\s*(.*))?$/);
      if (letterMatch) {
        const letters = letterMatch[1].replace(/[^A-Fa-f]/gi, '').toUpperCase();
        for (const ch of letters) {
          const code = ch.charCodeAt(0) - 65;
          if (code >= 0 && code <= 5 && !inlineAnswers.includes(code)) {
            inlineAnswers.push(code);
          }
        }
        if (letterMatch[2] && letterMatch[2].trim()) {
          explanationParts.push(letterMatch[2].trim());
        }
        continue;
      }
      explanationParts.push(val);
      continue;
    }

    const expHeader = line.match(
      /^\[?\s*(?:Trả\s*lời|Lời\s*giải|Giải\s*thích|Hướng\s*dẫn(?:\s*chấm|\s*giải)?|Explanation|Solution)\s*[:=\-]\s*(.+?)\]?$/i
    );
    if (expHeader) {
      explanationParts.push(expHeader[1].trim());
    } else if (!/^(?:PHẦN|PART|CHƯƠNG)\s+[IVX\d]+(?:\s*[.:—\-]|$)/i.test(line)) {
      explanationParts.push(line.replace(/\]$/, '').trim());
    }
  }

  return {
    cleanQRaw,
    inlineAnswers: inlineAnswers.sort((a, b) => a - b),
    explanation: explanationParts.join('\n').trim(),
    hasEmbedded: true
  };
}

/**
 * Tách các phương án A..F (hỗ trợ cả chữ thường a..f, 2 hoặc 4 phương án trên 1 dòng,
 * phương án nhiều dòng, và đánh dấu * / [x] / [đúng])
 */
function extractOptionsFromBlock(cleanQRaw) {
  // Pass 1: Khớp các mốc bắt đầu ở đầu dòng, sau Tab, hoặc sau >= 2 dấu cách
  const markerRegex =
    /(?:^|\n|\t|[ \u00A0]{2,})\s*(\[[xX✓✔]\]\s*)?([*]?[A-Fa-f][*]?)\s*([.:)])(?:\s+|(?=\S))/g;

  let markers = [];
  let m;
  while ((m = markerRegex.exec(cleanQRaw)) !== null) {
    const rawPrefix = m[0];
    const leadWsMatch = rawPrefix.match(/^[\s\n\t\u00A0]*/);
    const markerStart = m.index + (leadWsMatch ? leadWsMatch[0].length : 0);
    const hasCheckbox = Boolean(m[1]);
    const labelToken = m[2];
    const sep = m[3];
    const letterChar = labelToken.replace(/[*]/g, '').toUpperCase();
    const letterCode = letterChar.charCodeAt(0) - 65;

    if (letterCode >= 0 && letterCode <= 5) {
      markers.push({
        markerStart,
        textStart: m.index + rawPrefix.length,
        letter: letterChar,
        code: letterCode,
        sep,
        hasStarPrefix: labelToken.includes('*') || hasCheckbox
      });
    }
  }

  // Lọc chuỗi mốc hợp lý: ưu tiên bắt đầu từ A (code = 0) tăng dần để tránh bắt nhầm chữ cái giữa câu hỏi
  const filterSequentialMarkers = (list) => {
    const startIdx = list.findIndex((item) => item.code === 0);
    if (startIdx === -1) return [];
    const seq = [list[startIdx]];
    for (let i = startIdx + 1; i < list.length; i++) {
      const prev = seq[seq.length - 1];
      if (list[i].code === prev.code + 1 || (list[i].code > prev.code && list[i].code <= prev.code + 2)) {
        seq.push(list[i]);
      }
    }
    return seq;
  };

  let validMarkers = filterSequentialMarkers(markers);

  // Pass 2 (Fallback cho đề xếp ngang trên 1 dòng chỉ cách nhau 1 dấu cách: "A. 1 B. 2 C. 3 D. 4")
  if (validMarkers.length < 2) {
    const singleSpaceRegex = /(?:^|\s)(\[[xX✓✔]\]\s*)?([*]?[A-Fa-f][*]?)\s*([.:)])\s+/g;
    const inlineAll = [];
    while ((m = singleSpaceRegex.exec(cleanQRaw)) !== null) {
      const rawPrefix = m[0];
      const leadWsMatch = rawPrefix.match(/^\s*/);
      const markerStart = m.index + (leadWsMatch ? leadWsMatch[0].length : 0);
      const labelToken = m[2];
      const letterChar = labelToken.replace(/[*]/g, '').toUpperCase();
      const letterCode = letterChar.charCodeAt(0) - 65;
      if (letterCode >= 0 && letterCode <= 5) {
        inlineAll.push({
          markerStart,
          textStart: m.index + rawPrefix.length,
          letter: letterChar,
          code: letterCode,
          sep: m[3],
          hasStarPrefix: labelToken.includes('*') || Boolean(m[1])
        });
      }
    }
    const seqInline = filterSequentialMarkers(inlineAll);
    if (seqInline.length >= 2) {
      validMarkers = seqInline;
    }
  }

  if (validMarkers.length < 2) {
    return { stemText: cleanQRaw, options: [] };
  }

  const stemText = cleanQRaw.substring(0, validMarkers[0].markerStart).trim();
  const options = [];

  for (let i = 0; i < validMarkers.length; i++) {
    const cur = validMarkers[i];
    const next = validMarkers[i + 1];
    let optRaw = cleanQRaw.substring(cur.textStart, next ? next.markerStart : cleanQRaw.length).trim();

    // Loại bỏ tiêu đề phần kế tiếp (VD: "PHẦN II. TỰ LUẬN") nếu bị dính vào cuối phương án cuối
    optRaw = optRaw.replace(/\r?\n\s*(?:PHẦN|PART|CHƯƠNG)\s+[IVX\d]+(?:\s*[.:—\-][\s\S]*)?$/i, '').trim();

    let isMarked = cur.hasStarPrefix;
    // Kiểm tra dấu * hoặc đánh dấu tường minh (đúng) / [đúng] / (đáp án đúng) ở cuối phương án
    // (KHÔNG cắt từ "đúng" trần trong câu bình thường như "Không có đáp án nào đúng")
    if (/\s*\*$/.test(optRaw) || /^\*/.test(optRaw)) {
      isMarked = true;
      optRaw = optRaw.replace(/^\*+\s*/, '').replace(/\s*\*+$/, '').trim();
    }
    if (/\(\s*(?:đáp\s*án\s*)?đúng\s*\)\s*$/i.test(optRaw) || /\[\s*(?:đáp\s*án\s*)?đúng\s*\]\s*$/i.test(optRaw)) {
      isMarked = true;
      optRaw = optRaw
        .replace(/\(\s*(?:đáp\s*án\s*)?đúng\s*\)\s*$/gi, '')
        .replace(/\[\s*(?:đáp\s*án\s*)?đúng\s*\]\s*$/gi, '')
        .trim();
    }

    // Gỡ nhãn lặp nếu có và chuẩn hóa khoảng trắng đa dòng
    optRaw = optRaw.replace(/\s*\n\s*/g, '\n').trim();

    options.push({
      letter: cur.letter,
      code: cur.code,
      text: optRaw,
      isMarked
    });
  }

  return { stemText, options };
}

/**
 * Tìm vị trí bắt đầu khối BẢNG ĐÁP ÁN cuối đề một cách an toàn
 * (không cắt nhầm dòng "Đáp án: A" xen kẽ dưới Câu 1).
 */
function findTrailingAnswerKeyBlock(rawText) {
  const headingRegex =
    /(?:^|\n)\s*(?:BẢNG\s+ĐÁP\s+ÁN|HƯỚNG\s+DẪN\s+CHẤM(?:\s+CHI\s+TIẾT)?|ANSWER\s+KEY|KEY\s+ĐÁP\s+ÁN|(?:PHẦN\s*)?ĐÁP\s+ÁN(?:\s+VÀ\s+THANG\s+ĐIỂM|\s+CHI\s+TIẾT|\s+ĐỀ\s+THI)?)\s*(?:[:.\-]\s*)?(?=\n|$)/gi;

  const candidates = [];
  let hm;
  while ((hm = headingRegex.exec(rawText)) !== null) {
    candidates.push({ index: hm.index, matchText: hm[0] });
  }

  for (let i = candidates.length - 1; i >= 0; i--) {
    const cand = candidates[i];
    if (cand.index < 30) continue;
    const afterSlice = rawText.substring(cand.index);
    // Nếu sau tiêu đề này vẫn còn các lựa chọn A. ... B. ... thì đây không phải bảng đáp án cuối đề
    const stillHasMcqOptions =
      /(?:^|\n)\s*A\s*[.:)]\s+\S+[\s\S]{1,400}(?:^|\n|\s{2,})B\s*[.:)]\s+\S+/m.test(afterSlice);
    if (!stillHasMcqOptions) {
      return { index: cand.index, blockText: afterSlice };
    }
  }

  return null;
}

/**
 * Trình phân tích đề thi thông minh đa form (Exam Document Parser)
 */
async function parseExamFile(filePath, originalName = '') {
  const ext = path.extname(originalName || filePath).toLowerCase();
  let rawText = '';
  let htmlText = '';

  // Kiểm tra tồn tại, kích thước 0-byte và chữ ký định dạng PDF trước khi phân tích
  if (!filePath || !fs.existsSync(filePath)) {
    return {
      canParseText: false,
      isValidExam: false,
      isScanOrImage: false,
      documentKind: 'FILE_NOT_FOUND',
      validationError: 'Không tìm thấy tệp đề thi tải lên trên máy chủ!'
    };
  }

  let stat = null;
  try {
    stat = fs.statSync(filePath);
  } catch (_) {}

  if (!stat || stat.size <= 0) {
    return {
      canParseText: false,
      isValidExam: false,
      isScanOrImage: false,
      documentKind: 'EMPTY_FILE',
      validationError: 'Tệp tải lên rỗng (0 byte). Vui lòng chọn tệp đề thi hợp lệ!'
    };
  }

  if (ext === '.pdf') {
    try {
      const fd = fs.openSync(filePath, 'r');
      const headerLen = Math.min(1024, stat.size);
      const headerBuf = Buffer.alloc(headerLen);
      fs.readSync(fd, headerBuf, 0, headerLen, 0);
      fs.closeSync(fd);
      if (headerBuf.indexOf('%PDF-') === -1) {
        return {
          canParseText: false,
          isValidExam: false,
          isScanOrImage: false,
          documentKind: 'INVALID_PDF_FILE',
          validationError: 'Tệp PDF bị hỏng hoặc không đúng định dạng chuẩn (%PDF-)!'
        };
      }
    } catch (_) {
      return {
        canParseText: false,
        isValidExam: false,
        isScanOrImage: false,
        documentKind: 'INVALID_PDF_FILE',
        validationError: 'Không thể đọc tiêu đề tệp PDF. Vui lòng kiểm tra lại tệp!'
      };
    }
  }

  try {
    if (ext === '.docx' || ext === '.doc') {
      try {
        const textResult = await mammoth.extractRawText({ path: filePath });
        rawText = textResult.value || '';
      } catch (err) {
        console.warn('Lỗi extractRawText docx:', err.message);
      }

      try {
        const htmlResult = await mammoth.convertToHtml({ path: filePath });
        htmlText = htmlResult.value || '';
      } catch (_) {}
    } else if (ext === '.txt' || ext === '.json') {
      rawText = fs.readFileSync(filePath, 'utf-8');
    } else if (ext === '.pdf') {
      try {
        const pdfParseModule = require('pdf-parse');
        const dataBuffer = fs.readFileSync(filePath);
        const uint8 = new Uint8Array(dataBuffer);

        if (pdfParseModule.PDFParse) {
          const parser = new pdfParseModule.PDFParse({ data: uint8 });
          const textResult = await parser.getText();
          rawText =
            textResult && textResult.text
              ? textResult.text
              : typeof textResult === 'string'
              ? textResult
              : '';
        } else if (typeof pdfParseModule === 'function') {
          const res = await pdfParseModule(uint8);
          rawText = res.text || '';
        } else if (pdfParseModule.default && typeof pdfParseModule.default === 'function') {
          const res = await pdfParseModule.default(uint8);
          rawText = res.text || '';
        }
      } catch (pdfErr) {
        console.warn('Lỗi đọc văn bản PDF (có thể là file scan dạng ảnh):', pdfErr.message);
      }
    }
  } catch (readErr) {
    console.warn('Lỗi đọc file đề thi:', readErr.message);
  }

  // Nếu không trích xuất được văn bản (ảnh scan PNG/JPG hoặc PDF scan)
  if (!rawText || rawText.trim().length < 20) {
    const isTextDoc = ['.txt', '.json', '.doc', '.docx'].includes(ext);
    if (isTextDoc) {
      return {
        canParseText: false,
        isValidExam: false,
        isScanOrImage: false,
        documentKind: 'EMPTY_DOCUMENT',
        validationError: 'Tệp văn bản trống hoặc không chứa đủ nội dung câu hỏi đề thi hợp lệ!'
      };
    }
    return {
      canParseText: false,
      isValidExam: true,
      isScanOrImage: true,
      documentKind: 'SCAN_OR_IMAGE',
      message: 'Tệp dạng ảnh scan hoặc PDF ảnh không chứa văn bản thuần. Hệ thống sẽ giữ nguyên tệp để thí sinh xem trực quan.'
    };
  }

  const parsed = parseExamContent(rawText, htmlText);
  return {
    canParseText: true,
    ...parsed
  };
}

function parseExamContent(rawText, htmlText = '') {
  const result = {
    isValidExam: true,
    isScanOrImage: false,
    documentKind: 'EXAM_DOCUMENT',
    validationError: null,
    detectedMultiplePaperCodes: false,
    containsEmbeddedAnswers: false,
    detectedQuestionsCount: 0,
    mcqCount: 0,
    essayCount: 0,
    hasAnswers: false,
    quickAnswerString: '',
    metadata: {},
    questions: []
  };

  if (!rawText || !rawText.trim()) {
    result.isValidExam = false;
    result.documentKind = 'EMPTY_DOCUMENT';
    result.validationError = 'Nội dung tài liệu trống!';
    return result;
  }

  // 1. Kiểm tra bảng đáp án ở cuối đề thi một cách an toàn
  const answerKeyMap = new Map();
  const answerGuideMap = new Map();
  const answerBlock = findTrailingAnswerKeyBlock(rawText);

  if (answerBlock) {
    const keyBlock = answerBlock.blockText;
    const pairRegex =
      /(?:^|\s|Câu\s*|\b)(\d+)\s*[:.\-\/|]?\s*([A-F](?:\s*,\s*[A-F])*|TL|TU_LUAN|ESSAY)(?=[^A-Za-z0-9]|$|Câu|\d)/gi;
    let match;
    while ((match = pairRegex.exec(keyBlock)) !== null) {
      const qNum = parseInt(match[1], 10);
      const val = match[2].toUpperCase();
      if (val === 'TL' || val === 'TU_LUAN' || val === 'ESSAY') {
        answerKeyMap.set(qNum, { answers: [], isEssay: true });
      } else {
        const letters = val.replace(/[^A-F]/gi, '').toUpperCase();
        const indices = [];
        for (const ch of letters) {
          const code = ch.charCodeAt(0) - 65;
          if (code >= 0 && code <= 5 && !indices.includes(code)) {
            indices.push(code);
          }
        }
        if (indices.length > 0) {
          answerKeyMap.set(qNum, { answers: indices.sort((a, b) => a - b), isEssay: false });
        }
      }
    }

    // Trích xuất hướng dẫn chấm chi tiết theo từng câu nếu có
    const guideRegex = /(?:^|\n)\s*(?:Câu|Bài)\s*(\d+)\s*[:.\-]\s*([^\n]+(?:\n(?!\s*(?:Câu|Bài)\s*\d+)[^\n]+)*)/gi;
    let gm;
    while ((gm = guideRegex.exec(keyBlock)) !== null) {
      const qNum = parseInt(gm[1], 10);
      const txt = gm[2].trim();
      if (txt && txt.length > 3 && !/^[A-F](?:\s*,\s*[A-F])*$/i.test(txt)) {
        answerGuideMap.set(qNum, txt);
      }
    }
  }

  // 1.1 Trích xuất siêu dữ liệu (Metadata) linh hoạt
  const codeMatch = rawText.match(/(?:Mã\s*đề(?:\s*thi)?|Paper\s*Code)\s*[:.\-]?\s*([A-Za-z0-9_-]+)/i);
  const rawSubject = rawText.match(
    /(?:Tên\s*học\s*phần|Học\s*phần|Môn\s*(?:học|thi)|Subject|Course)\s*[:.\-]?\s*([^\n\r]+)/i
  );
  let cleanSubject = rawSubject
    ? rawSubject[1]
        .replace(/^(?:Tên\s*học\s*phần|Học\s*phần|Môn\s*(?:học|thi)|Subject|Course)\s*[:.\-]?\s*/i, '')
        .split(/\s*[|;]\s*|\s+Mã\s*đề|\s+Thời\s*gian/i)[0]
        .trim()
    : null;
  if (cleanSubject && cleanSubject.length < 2) cleanSubject = null;

  const durationMatch = rawText.match(
    /(?:Thời\s*gian(?:\s*làm\s*bài)?|Time|Duration)\s*[:.\-]?\s*(?:\()?\s*(\d+)/i
  );
  const formMatch = rawText.match(/Hình\s*thức(?:\s*làm\s*bài|\s*thi)?\s*[:.\-]?\s*([^\n\r]+)/i);
  const titleMatch = rawText.match(/(?:ĐỀ\s+(?:THI|KIỂM\s+TRA|ÔN\s+TẬP)[^\n\r]*)/i);

  result.metadata = {
    code: codeMatch ? codeMatch[1].trim() : null,
    subject: cleanSubject,
    duration: durationMatch ? parseInt(durationMatch[1], 10) : null,
    form: formMatch ? formMatch[1].trim() : null,
    title: titleMatch ? titleMatch[0].trim() : null
  };

  // 2. Cắt bỏ khối đáp án cuối đề và phân tách mã đề đầu tiên nếu tệp có nhiều mã đề
  let questionBody = rawText;
  if (answerBlock && answerBlock.index > 30) {
    questionBody = rawText.substring(0, answerBlock.index);
  }

  const hetDelimiterMatch = questionBody.match(/(?:^|\n)\s*[_\-—–=]*\s*HẾT\s*[_\-—–=]*/i);
  if (hetDelimiterMatch && hetDelimiterMatch.index > 50) {
    const afterHet = questionBody.substring(hetDelimiterMatch.index + hetDelimiterMatch[0].length);
    if (/Mã\s*đề|Câu\s*1\b|Question\s*1\b|ĐỀ\s+THI/i.test(afterHet)) {
      result.detectedMultiplePaperCodes = true;
    }
    questionBody = questionBody.substring(0, hetDelimiterMatch.index);
  }

  // 3. Nhận diện vị trí bắt đầu của phần Tự luận (nếu có)
  let essayStartIndex = Infinity;
  const essaySectionRegex =
    /(?:^|\n)\s*(?:PHẦN\s+(?:II|2)\b|(?:PHẦN|B|II)[\.\:\-]\s*TỰ\s+LUẬN|CÂU\s+HỎI\s+TỰ\s+LUẬN)/i;
  const essaySectionMatch = questionBody.match(essaySectionRegex);
  if (essaySectionMatch) {
    essayStartIndex = essaySectionMatch.index;
  }

  // 4. Nhận diện đầu câu hỏi đa form theo từng dòng (kết hợp cả Câu/Bài lẫn 1./1)/(1)/[1])
  const lines = questionBody.split(/\r?\n/);
  const lineOffsets = [];
  let runningOffset = 0;
  for (const line of lines) {
    lineOffsets.push(runningOffset);
    runningOffset += line.length + 1;
  }

  const prefixMatches = [];
  const numMatches = [];

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const idx = lineOffsets[li];

    // 4a. Mẫu có tiền tố: Câu 1:, Câu hỏi 1:, Question 1:, Q1:, Bài 1 (3 điểm):, Câu I:
    const pm = line.match(
      /^\s*(?:(Câu(?:\s+hỏi)?|Question|Q\.?|Bài(?:\s+tập)?))\s*(\d+|[IVXLCDM]+)(?=\s|$|[:.\-\(\)])(?:\s*\(([^)]+)\))?\s*[:.\-\)]?\s*/i
    );
    if (pm) {
      const rawNum = pm[2];
      const qNum = /^\d+$/.test(rawNum) ? parseInt(rawNum, 10) : romanToInt(rawNum);
      if (qNum !== null) {
        prefixMatches.push({
          prefix: pm[1],
          isBai: /^bài/i.test(pm[1]),
          qNum,
          scoreStr: pm[3] ? pm[3].trim() : null,
          index: idx,
          lineIdx: li
        });
        continue;
      }
    }

    // 4b. Mẫu đánh số đầu dòng: "1. ", "1) ", "1/ ", "(1) ", "[1] "
    const nm = line.match(/^\s*(?:\((\d+)\)|\[(\d+)\]|(\d+)\s*[.\/\)])\s+(?=\S)/);
    if (nm) {
      const qNum = parseInt(nm[1] || nm[2] || nm[3], 10);
      // Bỏ qua các dòng tiêu đề metadata hoặc số trang kiểu "1." đứng trước năm/tháng/BMKT
      const afterNum = line.substring(nm[0].length).trim();
      if (qNum > 0 && qNum <= 300 && !/^(?:BMKT|TRƯỜNG|KHOA|HẾT)\b/i.test(afterNum)) {
        numMatches.push({
          prefix: 'Câu',
          isBai: false,
          qNum,
          scoreStr: null,
          index: idx,
          lineIdx: li
        });
      }
    }
  }

  // Hợp nhất thông minh cho cả đề đồng nhất lẫn đề hỗn hợp (VD: 1..30 + Bài 1, Bài 2)
  let matches = [];
  if (prefixMatches.length === 0) {
    matches = numMatches;
  } else {
    const firstPrefixIndex = prefixMatches[0].index;
    const numsBeforeFirstPrefix = numMatches.filter((n) => n.index < firstPrefixIndex);
    // Nếu có các câu đánh số "1. 2. ..." nằm trước "Bài 1:" (hoặc trước "PHẦN II") -> giữ cả hai!
    if (numsBeforeFirstPrefix.length >= 1) {
      matches = [...numsBeforeFirstPrefix, ...prefixMatches].sort((a, b) => a.index - b.index);
    } else {
      matches = prefixMatches;
    }
  }

  // Trích xuất đáp án được in đậm / gạch chân & hình ảnh nhúng trong file Word HTML
  const htmlFormattedMap = extractFormattedAnswersFromHtml(htmlText);
  const htmlImageMap = extractEmbeddedImagesFromHtml(htmlText);

  // 5. Trích xuất chi tiết từng câu hỏi
  let hasEmbeddedAnswersInBody = false;
  const questions = [];
  const isPureEssayForm = /tự\s*luận/i.test(result.metadata.form || '') && !/trắc\s*nghiệm/i.test(result.metadata.form || '');

  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const next = matches[i + 1];
    const qRaw = questionBody.substring(cur.index, next ? next.index : questionBody.length).trim();
    const isAfterEssayDivider = cur.index >= essayStartIndex;

    // Tách sạch phần Đáp án / Trả lời / Lời giải / Giải thích nằm bên trong câu
    const embedded = extractEmbeddedAnswerAndExplanation(qRaw);
    if (embedded.hasEmbedded) {
      hasEmbeddedAnswersInBody = true;
    }

    // Tách phần thân câu hỏi (bỏ dòng header đầu để tránh nhầm ký hiệu trong tiêu đề) và tìm phương án A..F
    const { stemText, options: rawOptionMatches } = extractOptionsFromBlock(embedded.cleanQRaw);

    // Chống nhận nhầm ý phụ tự luận ("a) (3 điểm) Lập bảng chân trị...") thành trắc nghiệm 2 đáp án
    const isEssaySubParts =
      rawOptionMatches.length === 2 &&
      (isAfterEssayDivider ||
        cur.isBai ||
        isPureEssayForm ||
        rawOptionMatches.some((o) => /^\(\s*\d+(?:[.,]\d+)?\s*điểm\s*\)/i.test(o.text)));

    const optionMatches = isEssaySubParts ? [] : rawOptionMatches;

    const fromAnswerMap = answerKeyMap.get(cur.qNum);
    const isExplicitEssay =
      Boolean(fromAnswerMap?.isEssay) ||
      isAfterEssayDivider ||
      (cur.isBai && optionMatches.length < 2) ||
      optionMatches.length < 2;

    let parsedScore = null;
    if (cur.scoreStr) {
      const sMatch = cur.scoreStr.match(/(\d+(?:[.,]\d+)?)/);
      if (sMatch) parsedScore = parseFloat(sMatch[1].replace(',', '.'));
    }

    let type = isExplicitEssay ? 'ESSAY' : 'MULTIPLE_CHOICE';
    let options = [];
    let correctAnswers = [];
    let selectionMode = 'SINGLE';

    if (type === 'MULTIPLE_CHOICE') {
      options = optionMatches.map((o) => o.text);

      if (fromAnswerMap && fromAnswerMap.answers.length > 0) {
        correctAnswers = fromAnswerMap.answers;
      } else if (embedded.inlineAnswers.length > 0) {
        correctAnswers = embedded.inlineAnswers;
      } else {
        const markedList = optionMatches.filter((o) => o.isMarked).map((o) => o.code);
        if (markedList.length > 0) {
          correctAnswers = markedList;
        } else if (htmlFormattedMap.has(cur.qNum)) {
          correctAnswers = htmlFormattedMap.get(cur.qNum);
        }
      }

      if (correctAnswers.length > 1) {
        selectionMode = 'MULTIPLE';
      }
    }

    // Làm sạch nội dung đề bài
    let content = optionMatches.length > 0 ? stemText : embedded.cleanQRaw;
    content = content
      .replace(/(?:^|\n)\s*[_\-—–=]*\s*HẾT\s*[_\-—–=]*[\s\S]*$/i, '')
      .replace(/\(?Đề\s*thi\s*KHÔNG\s*ĐƯỢC\s*sử\s*dụng\s*tài\s*liệu\)?/gi, '')
      .replace(/Trường\s*Khoa\s*ký\s*duyệt\s*[:.\-]?[\s\S]*$/gi, '')
      .replace(/--\s*\d+\s*of\s*\d+\s*--/gi, '')
      .replace(/BMKT\s*\d+[\s\S]*$/gi, '')
      .trim();

    const qText =
      content
        .replace(
          /^(?:(?:Câu(?:\s+hỏi)?|Question|Q\.?|Bài(?:\s+tập)?)\s*(?:\d+|[IVXLCDM]+)(?:\s*\([^)]+\))?\s*[:.\-\)]?\s*|(?:\(\d+\)|\[\d+\]|\d+\s*[.\/\)])\s+)/i,
          ''
        )
        .trim() || `${cur.prefix || 'Câu'} ${cur.qNum || i + 1}`;

    const finalScore = parsedScore !== null ? parsedScore : type === 'ESSAY' ? 1.5 : 0.25;
    const guideOrExp = embedded.explanation || answerGuideMap.get(cur.qNum) || '';

    questions.push({
      stt: cur.qNum || i + 1,
      type,
      content: qText,
      prompt: qText,
      image: htmlImageMap.get(cur.qNum || i + 1) || null,
      options,
      correctAnswers: [...correctAnswers].sort((a, b) => a - b),
      selectionMode,
      score: finalScore,
      minWords: type === 'ESSAY' ? 50 : 0,
      explanation: guideOrExp,
      gradingGuide: type === 'ESSAY' ? guideOrExp : ''
    });
  }

  // 6. Nếu đề chỉ có bảng đáp án (phiếu key)
  if (questions.length === 0 && answerKeyMap.size > 0) {
    answerKeyMap.forEach((val, qNum) => {
      const itemText = val.isEssay ? `Câu ${qNum} (Tự luận)` : `Câu ${qNum}`;
      questions.push({
        stt: qNum,
        type: val.isEssay ? 'ESSAY' : 'MULTIPLE_CHOICE',
        content: itemText,
        prompt: itemText,
        options: val.isEssay ? [] : ['A', 'B', 'C', 'D'],
        correctAnswers: val.answers,
        selectionMode: val.answers.length > 1 ? 'MULTIPLE' : 'SINGLE',
        score: val.isEssay ? 1.5 : 0.25,
        minWords: val.isEssay ? 50 : 0,
        explanation: answerGuideMap.get(qNum) || '',
        gradingGuide: val.isEssay ? answerGuideMap.get(qNum) || '' : ''
      });
    });
    questions.sort((a, b) => a.stt - b.stt);
  }

  result.questions = questions;
  result.detectedQuestionsCount = questions.length;
  result.mcqCount = questions.filter((q) => q.type === 'MULTIPLE_CHOICE').length;
  result.essayCount = questions.filter((q) => q.type === 'ESSAY').length;
  result.hasAnswers = questions.some((q) => q.correctAnswers.length > 0);
  result.containsEmbeddedAnswers = Boolean(
    answerBlock ||
      hasEmbeddedAnswersInBody ||
      result.hasAnswers ||
      questions.some((q) => Boolean(q.explanation || q.gradingGuide))
  );

  // 7. Kiểm định tài liệu có phải đề thi hợp lệ hay tài liệu thường / slide bài giảng
  const hasExamHeaderKeyword =
    /(?:ĐỀ\s+(?:THI|KIỂM\s+TRA|ÔN\s+TẬP)|MÃ\s*ĐỀ|THỜI\s*GIAN\s*LÀM\s*BÀI|BÀI\s+KIỂM\s+TRA|EXAM\s+PAPER|FINAL\s+TEST)/i.test(
      rawText.slice(0, 1500)
    );
  const hasLectureKeyword =
    /(?:Mục\s*tiêu\s*(?:buổi|bài)\s*học|Nội\s*dung\s*(?:buổi|bài)\s*(?:học|giảng)|Giáo\s*trình|Tài\s*liệu\s*tham\s*khảo|Slide\s+\d+)/i.test(
      rawText.slice(0, 2500)
    );

  if (questions.length === 0) {
    result.isValidExam = false;
    result.documentKind = 'NOT_EXAM';
    result.validationError =
      'Không nhận diện được câu hỏi đề thi nào trong tệp tải lên! Tệp có thể là tài liệu văn bản thông thường hoặc sai định dạng câu hỏi.';
  } else if (!hasExamHeaderKeyword && result.mcqCount === 0 && hasLectureKeyword) {
    result.isValidExam = false;
    result.documentKind = 'LECTURE_OR_DOC';
    result.validationError =
      'Tệp tải lên là slide bài giảng hoặc giáo trình (không phải đề thi chuẩn). Hệ thống đã từ chối nạp để tránh tạo câu hỏi rác.';
  } else if (
    !hasExamHeaderKeyword &&
    result.mcqCount === 0 &&
    questions.length >= 2 &&
    questions[0].stt >= 5 &&
    questions[1].stt === 1
  ) {
    // Dấu hiệu trang bìa "Bài 7" rồi các mục "1., 2." trong slide/chương sách
    result.isValidExam = false;
    result.documentKind = 'LECTURE_OR_DOC';
    result.validationError =
      'Tệp tải lên có cấu trúc giống tài liệu bài giảng/chương mục hơn là đề thi. Vui lòng chọn đúng tệp đề thi.';
  }

  // Sinh chuỗi cú pháp nhanh QuickAnswerString
  const tokens = [];
  questions.forEach((q) => {
    if (q.type === 'ESSAY') {
      tokens.push(`${q.stt}:TL`);
    } else if (q.correctAnswers.length > 1) {
      const letters = q.correctAnswers.map((idx) => String.fromCharCode(65 + idx)).join(',');
      tokens.push(`${q.stt}:${letters}`);
    } else if (q.correctAnswers.length === 1) {
      const letter = String.fromCharCode(65 + q.correctAnswers[0]);
      tokens.push(`${q.stt}${letter}`);
    }
  });
  result.quickAnswerString = tokens.join(' ');

  return result;
}

module.exports = {
  parseExamFile,
  parseExamContent,
  romanToInt
};
