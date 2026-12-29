/**
 * =========================================================================
 * AI QUIZ GENERATOR & SCANNED EXAM EXTRACTOR SERVICE
 * Tối ưu Token đa tầng (5-Layer Token Optimizer):
 *   1. SHA-256 + MongoDB Vector RAG Cache: chỉ đọc file multimodal 1 LẦN DUY NHẤT
 *   2. Phân loại trang PDF cục bộ (pdf-parse + pdf-lib): bỏ trang rác/bìa,
 *      lấy thẳng trang text (0 token), đóng gói mini-PDF cho trang ảnh
 *   3. Hạ độ phân giải multimodal (MEDIA_RESOLUTION_LOW = 64 tok/trang cho slide,
 *      MEDIA_RESOLUTION_MEDIUM cho đề scan) + tắt thinkingBudget (0)
 *   4. Vector RAG Retrieval (gemini-embedding-001) + Stratified Sampling
 *   5. Compact JSON Schema rút gọn key (~30% output tokens) + đo usageMetadata thật
 * =========================================================================
 */

const fs = require('fs');
const path = require('path');
const mammoth = require('mammoth');
const {
  GoogleGenAI,
  Type,
  createPartFromUri,
  createPartFromBase64,
  createUserContent,
  PartMediaResolutionLevel,
  MediaResolution
} = require('@google/genai');

const pdfOptimizer = require('./pdfOptimizer.service');
const documentRag = require('./documentRag.service');

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash'];
const DEPRECATED_MODEL_REGEX = /^gemini-(?:1\.5|2\.0|2\.5)(?:-|$)/i;
const MAX_TEXT_CHARS = 120000;
const MAX_IMAGE_PAGES_PER_BATCH = 35;
const FILE_POLL_INTERVAL_MS = 1500;
const FILE_POLL_TIMEOUT_MS = 60000;

const MIME_MAP = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
};

function createServiceError(message, statusCode = 500, code = 'AI_QUIZ_GENERATION_FAILED') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toAsciiSafeName(name) {
  return String(name || 'document')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^\x20-\x7E]/g, '_')
    .slice(0, 120);
}

function resolveModelCandidates() {
  const rawEnvModel = (process.env.GEMINI_MODEL || '').trim();
  const preferred =
    rawEnvModel && !DEPRECATED_MODEL_REGEX.test(rawEnvModel)
      ? rawEnvModel
      : DEFAULT_MODEL;
  return [...new Set([preferred, ...FALLBACK_MODELS])];
}

function clampNumber(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function stripOptionPrefix(text) {
  return String(text || '')
    .replace(/^\s*(?:[*•\-]\s*)?(?:[A-Fa-f])\s*[.:)]\s+/, '')
    .trim();
}

function stripJsonCodeFences(rawText) {
  let cleaned = String(rawText || '').trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }
  return cleaned;
}

function extractUsageTokens(response) {
  const u = response?.usageMetadata || {};
  const promptTokens = Number(u.promptTokenCount) || 0;
  const outputTokens = Number(u.candidatesTokenCount) || 0;
  const totalTokens = Number(u.totalTokenCount) || promptTokens + outputTokens;
  return { promptTokens, outputTokens, totalTokens };
}

function mapGeminiError(err) {
  if (err && err.statusCode) return err;

  const status = err?.status || err?.statusCode || err?.response?.status;
  const msg = String(err?.message || 'Lỗi không xác định khi gọi Gemini AI');

  if (status === 401 || status === 403 || /API[_ ]?KEY|permission|unauthorized/i.test(msg)) {
    return createServiceError(
      'Tính năng tạo câu hỏi tự động hiện tạm thời không khả dụng. Vui lòng thử lại sau.',
      503,
      'AI_SERVICE_UNAVAILABLE'
    );
  }
  if (status === 429 || /quota|rate limit|resource_exhausted/i.test(msg)) {
    return createServiceError(
      'Hệ thống đang bận do có nhiều yêu cầu cùng lúc. Vui lòng thử lại sau ít phút.',
      429,
      'AI_BUSY'
    );
  }
  if (status === 404 || status === 503 || /not found|unavailable|overloaded/i.test(msg)) {
    return createServiceError(
      'Tính năng tạo câu hỏi tự động đang bận. Vui lòng thử lại sau giây lát.',
      503,
      'AI_BUSY'
    );
  }
  return createServiceError('Chưa thể xử lý tài liệu này lúc này. Vui lòng thử lại sau.', 500, 'AI_QUIZ_GENERATION_FAILED');
}

function isRetryableModelError(err) {
  const status = err?.status || err?.statusCode || err?.response?.status;
  const msg = String(err?.message || '');
  return (
    status === 404 ||
    status === 429 ||
    status === 503 ||
    /not found|unavailable|overloaded|high demand|quota|rate limit|resource_exhausted/i.test(msg)
  );
}

/**
 * Gọi Gemini generateContent với fallback model + tự hạ thinkingConfig / mediaResolution nếu model không hỗ trợ
 */
async function callGenerateContentWithFallback(ai, modelCandidates, buildRequestFn) {
  let lastError = null;

  for (let round = 0; round < 2; round++) {
    if (round > 0) {
      await sleep(2500);
    }

    for (const candidateModel of modelCandidates) {
      const isLiteModel = /flash-lite/i.test(candidateModel);
      const attemptModes = isLiteModel
        ? [
            { disableThinking: false, useResolution: true },
            { disableThinking: false, useResolution: false }
          ]
        : [
            { disableThinking: true, useResolution: true },
            { disableThinking: false, useResolution: true },
            { disableThinking: false, useResolution: false }
          ];

      for (let mIdx = 0; mIdx < attemptModes.length; mIdx++) {
        const mode = attemptModes[mIdx];
        try {
          const reqParams = buildRequestFn(candidateModel, mode);
          const response = await ai.models.generateContent(reqParams);
          return { response, modelUsed: candidateModel };
        } catch (err) {
          lastError = err;
          const status = err?.status || err?.statusCode || err?.response?.status;
          const msg = String(err?.message || '');
          const isConfigUnsupported = status === 400 || /INVALID_ARGUMENT/i.test(msg);

          if (isConfigUnsupported && mIdx < attemptModes.length - 1) {
            continue;
          }
          if (isRetryableModelError(err)) {
            console.warn(`⚠️ Model ${candidateModel} tạm bận/hạn mức (${status || msg.slice(0, 80)}), chuyển model dự phòng...`);
            break;
          }
          throw mapGeminiError(err);
        }
      }
    }
  }

  throw mapGeminiError(lastError);
}

async function uploadBufferToGeminiAndWait(ai, buffer, mimeType, displayName) {
  const fileBlob = new Blob([buffer], { type: mimeType });
  const uploaded = await ai.files.upload({
    file: fileBlob,
    config: {
      mimeType,
      displayName: toAsciiSafeName(displayName)
    }
  });

  let fileInfo = uploaded;
  const pollStartedAt = Date.now();
  while (fileInfo?.state === 'PROCESSING') {
    if (Date.now() - pollStartedAt > FILE_POLL_TIMEOUT_MS) {
      throw createServiceError(
        'Quá thời gian xử lý tệp tài liệu trên Gemini Files API. Vui lòng thử thu hẹp phạm vi trang.',
        504,
        'GEMINI_FILE_PROCESSING_TIMEOUT'
      );
    }
    await sleep(FILE_POLL_INTERVAL_MS);
    fileInfo = await ai.files.get({ name: uploaded.name });
  }

  if (fileInfo?.state === 'FAILED') {
    throw createServiceError(
      'Gemini không thể đọc nội dung tệp PDF này (trạng thái FAILED).',
      422,
      'GEMINI_FILE_PROCESSING_FAILED'
    );
  }

  return fileInfo;
}

// =========================================================================
// COMPACT SCHEMAS (Tối ưu tối đa Output Tokens)
// =========================================================================

function buildCompactIndexSchema() {
  return {
    type: Type.OBJECT,
    properties: {
      t: { type: Type.STRING, description: 'Tiêu đề ngắn tài liệu bằng tiếng Việt' },
      s: { type: Type.STRING, description: 'Tên môn học hoặc chủ đề chính' },
      sum: { type: Type.STRING, description: 'Tóm tắt 1-2 câu ngắn gọn' },
      c: {
        type: Type.ARRAY,
        description: 'Các cụm kiến thức cô đọng nhóm theo 2-4 slide liên tiếp',
        items: {
          type: Type.OBJECT,
          properties: {
            ps: { type: Type.INTEGER, description: 'Trang đầu của cụm (1-based trong file gửi)' },
            pe: { type: Type.INTEGER, description: 'Trang cuối của cụm (1-based trong file gửi)' },
            tp: { type: Type.STRING, description: 'Tên chủ đề/mục của cụm trang này' },
            tx: {
              type: Type.STRING,
              description: 'Kiến thức cốt lõi, định nghĩa, công thức, quy tắc, ví dụ cô đọng (tối đa ~120 từ)'
            }
          },
          required: ['ps', 'pe', 'tp', 'tx']
        }
      }
    },
    required: ['t', 's', 'sum', 'c']
  };
}

function buildCompactQuizSchema() {
  return {
    type: Type.OBJECT,
    properties: {
      qs: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            ty: { type: Type.STRING, enum: ['MC', 'FIB', 'ES'], description: 'MC=Trắc nghiệm, FIB=Điền khuyết, ES=Tự luận' },
            q: { type: Type.STRING, description: 'Nội dung câu hỏi tiếng Việt' },
            o: { type: Type.ARRAY, items: { type: Type.STRING }, description: '4 phương án KHÔNG kèm A.B.C.D.' },
            a: { type: Type.ARRAY, items: { type: Type.INTEGER }, description: 'Chỉ số 0-based đáp án đúng' },
            e: { type: Type.STRING, description: 'Giải thích ngắn gọn dựa trên tài liệu' },
            p: { type: Type.STRING, description: 'Trang tham chiếu (VD: Trang 8)' },
            bt: { type: Type.STRING, description: 'Câu điền khuyết có [blank_1] (chỉ khi ty=FIB)' },
            ba: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Từ khóa đúng cho [blank_1] (chỉ khi ty=FIB)' },
            gg: { type: Type.STRING, description: 'Hướng dẫn chấm (chỉ khi ty=ES)' }
          },
          required: ['ty', 'q', 'o', 'a', 'e']
        }
      }
    },
    required: ['qs']
  };
}

function buildCompactExamExtractSchema() {
  return {
    type: Type.OBJECT,
    properties: {
      code: { type: Type.STRING, description: 'Mã đề nếu có' },
      subj: { type: Type.STRING, description: 'Tên môn học nếu có' },
      title: { type: Type.STRING, description: 'Tiêu đề đề thi' },
      dur: { type: Type.INTEGER, description: 'Thời gian làm bài (phút), 0 nếu không ghi' },
      qs: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            ty: { type: Type.STRING, enum: ['MC', 'ES'], description: 'MC=Trắc nghiệm, ES=Tự luận' },
            q: { type: Type.STRING, description: 'Nội dung câu hỏi nguyên văn' },
            o: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Các phương án A..D không gồm nhãn A. B.' },
            a: { type: Type.ARRAY, items: { type: Type.INTEGER }, description: 'Chỉ số 0-based đáp án đúng nếu đề có đánh dấu/bảng đáp án, ngược lại [0]' },
            e: { type: Type.STRING, description: 'Lời giải/hướng dẫn chấm nếu có trong đề' }
          },
          required: ['ty', 'q', 'o', 'a']
        }
      }
    },
    required: ['title', 'qs']
  };
}

// =========================================================================
// STAGE 1: INDEXING TÀI LIỆU VÀO KHO TRI THỨC MONGODB RAG
// =========================================================================

async function extractPdfBatchWithVision(ai, modelCandidates, filePath, batchPages, originalName, schema) {
  const slicedBuffer = await pdfOptimizer.buildSlicedPdfBuffer(filePath, batchPages);
  let uploadedFile = null;

  try {
    uploadedFile = await uploadBufferToGeminiAndWait(
      ai,
      slicedBuffer,
      'application/pdf',
      `${originalName}_p${batchPages[0]}-${batchPages[batchPages.length - 1]}`
    );

    const prompt = [
      `Tệp PDF này gồm ${batchPages.length} trang slide/tài liệu.`,
      'Hãy đọc chữ viết, sơ đồ, bảng biểu trên từng trang và tóm tắt lại thành các cụm kiến thức cô đọng theo nhóm 2-4 trang liên tiếp.',
      'QUY TẮC TIẾT KIỆM & CHÍNH XÁC:',
      '- Ghi đúng các thuật ngữ, khái niệm, mô hình, công thức, quy tắc, số liệu thực tế có trong trang.',
      '- ps và pe là số thứ tự trang (1-based) trong chính tệp nhỏ này (từ 1 đến ' + batchPages.length + ').',
      '- Viết súc tích dạng gạch đầu dòng ngắn trong tx, không lan man.'
    ].join('\n');

    const { response, modelUsed } = await callGenerateContentWithFallback(ai, modelCandidates, (model, mode) => {
      const part = mode.useResolution
        ? createPartFromUri(
            uploadedFile.uri,
            'application/pdf',
            PartMediaResolutionLevel?.MEDIA_RESOLUTION_LOW || 'MEDIA_RESOLUTION_LOW'
          )
        : createPartFromUri(uploadedFile.uri, 'application/pdf');

      const config = {
        responseMimeType: 'application/json',
        responseSchema: schema,
        temperature: 0.2
      };
      if (mode.useResolution) {
        config.mediaResolution = MediaResolution?.MEDIA_RESOLUTION_LOW || 'MEDIA_RESOLUTION_LOW';
      }
      if (mode.disableThinking) {
        config.thinkingConfig = { thinkingBudget: 0 };
      }

      return {
        model,
        contents: createUserContent([part, prompt]),
        config
      };
    });

    const parsed = JSON.parse(stripJsonCodeFences(response.text));
    const usage = extractUsageTokens(response);

    // Ánh xạ ngược số trang 1..batchPages.length -> số trang thật trong PDF gốc
    const mappedChunks = (Array.isArray(parsed?.c) ? parsed.c : [])
      .map((item) => {
        const localStart = Math.max(1, Math.min(batchPages.length, Number(item.ps) || 1));
        const localEnd = Math.max(localStart, Math.min(batchPages.length, Number(item.pe) || localStart));
        const realStart = batchPages[localStart - 1];
        const realEnd = batchPages[localEnd - 1];
        const text = String(item.tx || '').trim();
        if (!text) return null;
        return {
          pageStart: Math.min(realStart, realEnd),
          pageEnd: Math.max(realStart, realEnd),
          topic: String(item.tp || '').trim(),
          text
        };
      })
      .filter(Boolean);

    return {
      suggestedTitle: String(parsed?.t || '').trim(),
      suggestedSubject: String(parsed?.s || '').trim(),
      documentSummary: String(parsed?.sum || '').trim(),
      chunks: mappedChunks,
      usage,
      modelUsed
    };
  } finally {
    if (uploadedFile?.name) {
      await ai.files.delete({ name: uploadedFile.name }).catch(() => {});
    }
  }
}

async function ensureDocumentIndexed({
  ai,
  modelCandidates,
  filePath = null,
  originalName = '',
  knowledgeId = null,
  pageRange = '',
  courseId = null,
  userId = null
}) {
  // Trường hợp 1: Giảng viên chọn trực tiếp từ Kho tài liệu đã lập chỉ mục RAG
  if (knowledgeId && !filePath) {
    const existing = await documentRag.findKnowledgeById(knowledgeId);
    if (!existing || !Array.isArray(existing.chunks) || existing.chunks.length === 0) {
      throw createServiceError(
        'Không tìm thấy tài liệu trong kho RAG hoặc tài liệu chưa có dữ liệu chỉ mục.',
        404,
        'KNOWLEDGE_NOT_FOUND'
      );
    }

    const requestedPages = pdfOptimizer.parsePageRange(pageRange, existing.totalPages || 1);
    await documentRag.upsertKnowledge(existing.fileHash, {
      'tokenStats.ragHitsCount': (existing.tokenStats?.ragHitsCount || 0) + 1
    });

    return {
      knowledgeDoc: existing,
      requestedPages,
      cacheHit: true,
      indexInputTokens: 0,
      indexOutputTokens: 0,
      visionPagesSent: 0,
      textPagesLocal: 0,
      skippedPagesCount: Array.isArray(existing.skippedPages) ? existing.skippedPages.length : 0,
      modelUsed: null
    };
  }

  if (!filePath || !fs.existsSync(filePath)) {
    throw createServiceError('Không tìm thấy tệp tài liệu tải lên trên máy chủ.', 400, 'FILE_NOT_FOUND');
  }

  const ext = path.extname(originalName || filePath).toLowerCase();
  const stat = await fs.promises.stat(filePath);
  if (!stat.size || stat.size <= 0) {
    throw createServiceError('Tệp tài liệu rỗng (0 byte), không có nội dung để xử lý!', 400, 'EMPTY_DOCUMENT_FILE');
  }
  const fileHash = await pdfOptimizer.computeFileSha256(filePath);
  const existingDoc = await documentRag.findKnowledgeByHash(fileHash);

  // Xử lý PDF (kết hợp phân trang cục bộ + cache tăng dần theo trang)
  if (ext === '.pdf') {
    const analysis = await pdfOptimizer.analyzePdfPagesLocally(filePath);
    const totalPages = analysis.totalPages || 1;
    const requestedPages = pdfOptimizer.parsePageRange(pageRange, totalPages);

    const existingIndexed = new Set(existingDoc?.indexedPages || []);
    const existingSkipped = new Set(existingDoc?.skippedPages || []);
    const existingChunks = Array.isArray(existingDoc?.chunks) ? [...existingDoc.chunks] : [];

    const missingPages = requestedPages.filter(
      (p) => !existingIndexed.has(p) && !existingSkipped.has(p)
    );

    if (missingPages.length === 0 && existingChunks.length > 0) {
      await documentRag.upsertKnowledge(fileHash, {
        'tokenStats.ragHitsCount': (existingDoc.tokenStats?.ragHitsCount || 0) + 1
      });
      return {
        knowledgeDoc: existingDoc,
        requestedPages,
        cacheHit: true,
        indexInputTokens: 0,
        indexOutputTokens: 0,
        visionPagesSent: 0,
        textPagesLocal: 0,
        skippedPagesCount: existingSkipped.size,
        modelUsed: null
      };
    }

    const pageMap = new Map(analysis.pages.map((p) => [p.pageNum, p]));
    const newSkippedPages = [];
    const newTextPages = [];
    const newImagePages = [];

    for (const pNum of missingPages) {
      const info = pageMap.get(pNum);
      if (!info || info.kind === 'SKIP') {
        newSkippedPages.push(pNum);
      } else if (info.kind === 'TEXT') {
        newTextPages.push(info);
      } else {
        newImagePages.push(pNum);
      }
    }

    const newlyExtractedChunks = [];
    let indexInputTokens = 0;
    let indexOutputTokens = 0;
    let indexModelUsed = null;
    let suggestedTitle = existingDoc?.suggestedTitle || '';
    let suggestedSubject = existingDoc?.suggestedSubject || '';
    let documentSummary = existingDoc?.documentSummary || '';

    // 1) Các trang TEXT: trích xuất cục bộ 0 token
    if (newTextPages.length > 0) {
      let groupStart = newTextPages[0].pageNum;
      let groupEnd = newTextPages[0].pageNum;
      let buf = `[Trang ${groupStart}]\n${newTextPages[0].cleanText}`;

      for (let i = 1; i < newTextPages.length; i++) {
        const tp = newTextPages[i];
        if (buf.length + tp.cleanText.length > 1800) {
          newlyExtractedChunks.push({
            pageStart: groupStart,
            pageEnd: groupEnd,
            topic: '',
            text: buf
          });
          groupStart = tp.pageNum;
          groupEnd = tp.pageNum;
          buf = `[Trang ${tp.pageNum}]\n${tp.cleanText}`;
        } else {
          groupEnd = tp.pageNum;
          buf += `\n\n[Trang ${tp.pageNum}]\n${tp.cleanText}`;
        }
      }
      if (buf.trim()) {
        newlyExtractedChunks.push({ pageStart: groupStart, pageEnd: groupEnd, topic: '', text: buf });
      }
    }

    // 2) Các trang IMAGE: cắt mini-PDF chỉ chứa trang ảnh & đọc với MEDIA_RESOLUTION_LOW
    if (newImagePages.length > 0) {
      const compactIndexSchema = buildCompactIndexSchema();
      for (let i = 0; i < newImagePages.length; i += MAX_IMAGE_PAGES_PER_BATCH) {
        const batch = newImagePages.slice(i, i + MAX_IMAGE_PAGES_PER_BATCH);
        const batchRes = await extractPdfBatchWithVision(
          ai,
          modelCandidates,
          filePath,
          batch,
          originalName || path.basename(filePath),
          compactIndexSchema
        );
        indexInputTokens += batchRes.usage.promptTokens;
        indexOutputTokens += batchRes.usage.outputTokens;
        indexModelUsed = batchRes.modelUsed;

        if (!suggestedTitle && batchRes.suggestedTitle) suggestedTitle = batchRes.suggestedTitle;
        if (!suggestedSubject && batchRes.suggestedSubject) suggestedSubject = batchRes.suggestedSubject;
        if (!documentSummary && batchRes.documentSummary) documentSummary = batchRes.documentSummary;
        newlyExtractedChunks.push(...batchRes.chunks);
      }
    }

    // Nhúng vector cho các chunk mới bằng gemini-embedding-001
    if (newlyExtractedChunks.length > 0) {
      const vectors = await documentRag.embedTexts(
        ai,
        newlyExtractedChunks.map((c) => `${c.topic ? c.topic + ': ' : ''}${c.text}`)
      );
      for (let i = 0; i < newlyExtractedChunks.length; i++) {
        newlyExtractedChunks[i].embedding = Array.isArray(vectors[i]) ? vectors[i] : [];
      }
    }

    const mergedChunks = [...existingChunks, ...newlyExtractedChunks]
      .sort((a, b) => (a.pageStart || 0) - (b.pageStart || 0))
      .map((c, idx) => ({ ...c, chunkIndex: idx }));

    const mergedIndexedSet = new Set([
      ...existingIndexed,
      ...newTextPages.map((p) => p.pageNum),
      ...newImagePages
    ]);
    const mergedSkippedSet = new Set([...existingSkipped, ...newSkippedPages]);

    const savedDoc = await documentRag.upsertKnowledge(fileHash, {
      fileName: originalName || path.basename(filePath),
      fileSize: stat.size,
      mimeType: 'application/pdf',
      ...(courseId ? { course: courseId } : {}),
      ...(userId ? { createdBy: userId } : {}),
      totalPages,
      indexedPages: Array.from(mergedIndexedSet).sort((a, b) => a - b),
      skippedPages: Array.from(mergedSkippedSet).sort((a, b) => a - b),
      suggestedTitle: suggestedTitle || `Quiz: ${path.basename(originalName || filePath, ext)}`,
      suggestedSubject,
      documentSummary,
      chunks: mergedChunks,
      tokenStats: {
        totalIndexInputTokens: (existingDoc?.tokenStats?.totalIndexInputTokens || 0) + indexInputTokens,
        totalIndexOutputTokens: (existingDoc?.tokenStats?.totalIndexOutputTokens || 0) + indexOutputTokens,
        ragHitsCount: existingDoc?.tokenStats?.ragHitsCount || 0
      }
    });

    return {
      knowledgeDoc: savedDoc,
      requestedPages,
      cacheHit: false,
      indexInputTokens,
      indexOutputTokens,
      visionPagesSent: newImagePages.length,
      textPagesLocal: newTextPages.length,
      skippedPagesCount: mergedSkippedSet.size,
      modelUsed: indexModelUsed
    };
  }

  // Trường hợp Ảnh lẻ (.png/.jpg/.jpeg/.webp)
  if (MIME_MAP[ext]) {
    if (existingDoc && Array.isArray(existingDoc.chunks) && existingDoc.chunks.length > 0) {
      await documentRag.upsertKnowledge(fileHash, {
        'tokenStats.ragHitsCount': (existingDoc.tokenStats?.ragHitsCount || 0) + 1
      });
      return {
        knowledgeDoc: existingDoc,
        requestedPages: [1],
        cacheHit: true,
        indexInputTokens: 0,
        indexOutputTokens: 0,
        visionPagesSent: 0,
        textPagesLocal: 0,
        skippedPagesCount: 0,
        modelUsed: null
      };
    }

    const optImg = await pdfOptimizer.optimizeImageBuffer(filePath, {
      maxSide: 1400,
      grayscale: true,
      quality: 75
    });
    const compactIndexSchema = buildCompactIndexSchema();
    const { response, modelUsed } = await callGenerateContentWithFallback(ai, modelCandidates, (model, mode) => {
      const part = mode.useResolution
        ? createPartFromBase64(
            optImg.buffer.toString('base64'),
            optImg.mimeType,
            PartMediaResolutionLevel?.MEDIA_RESOLUTION_LOW || 'MEDIA_RESOLUTION_LOW'
          )
        : createPartFromBase64(optImg.buffer.toString('base64'), optImg.mimeType);
      const config = {
        responseMimeType: 'application/json',
        responseSchema: compactIndexSchema,
        temperature: 0.2
      };
      if (mode.disableThinking) config.thinkingConfig = { thinkingBudget: 0 };
      return {
        model,
        contents: createUserContent([
          part,
          'Đọc nội dung trong ảnh tài liệu này và tóm tắt kiến thức cốt lõi bằng tiếng Việt (ps=1, pe=1).'
        ]),
        config
      };
    });

    const parsed = JSON.parse(stripJsonCodeFences(response.text));
    const usage = extractUsageTokens(response);
    const rawChunks = (Array.isArray(parsed?.c) ? parsed.c : []).map((item, idx) => ({
      chunkIndex: idx,
      pageStart: 1,
      pageEnd: 1,
      topic: String(item.tp || '').trim(),
      text: String(item.tx || '').trim(),
      embedding: []
    })).filter((c) => c.text);

    if (rawChunks.length > 0) {
      const vectors = await documentRag.embedTexts(ai, rawChunks.map((c) => c.text));
      rawChunks.forEach((c, i) => { c.embedding = vectors[i] || []; });
    }

    const savedDoc = await documentRag.upsertKnowledge(fileHash, {
      fileName: originalName || path.basename(filePath),
      fileSize: stat.size,
      mimeType: optImg.mimeType,
      ...(courseId ? { course: courseId } : {}),
      ...(userId ? { createdBy: userId } : {}),
      totalPages: 1,
      indexedPages: [1],
      skippedPages: [],
      suggestedTitle: String(parsed?.t || '').trim() || `Quiz: ${path.basename(originalName || filePath, ext)}`,
      suggestedSubject: String(parsed?.s || '').trim(),
      documentSummary: String(parsed?.sum || '').trim(),
      chunks: rawChunks,
      tokenStats: {
        totalIndexInputTokens: usage.promptTokens,
        totalIndexOutputTokens: usage.outputTokens,
        ragHitsCount: 0
      }
    });

    return {
      knowledgeDoc: savedDoc,
      requestedPages: [1],
      cacheHit: false,
      indexInputTokens: usage.promptTokens,
      indexOutputTokens: usage.outputTokens,
      visionPagesSent: 1,
      textPagesLocal: 0,
      skippedPagesCount: 0,
      modelUsed
    };
  }

  // Trường hợp DOCX / TXT / MD (0 LLM tokens để index!)
  if (ext === '.docx' || ext === '.doc' || ext === '.txt' || ext === '.md') {
    if (existingDoc && Array.isArray(existingDoc.chunks) && existingDoc.chunks.length > 0) {
      await documentRag.upsertKnowledge(fileHash, {
        'tokenStats.ragHitsCount': (existingDoc.tokenStats?.ragHitsCount || 0) + 1
      });
      return {
        knowledgeDoc: existingDoc,
        requestedPages: [1],
        cacheHit: true,
        indexInputTokens: 0,
        indexOutputTokens: 0,
        visionPagesSent: 0,
        textPagesLocal: 1,
        skippedPagesCount: 0,
        modelUsed: null
      };
    }

    let extractedText = '';
    if (ext === '.docx' || ext === '.doc') {
      try {
        const res = await mammoth.extractRawText({ path: filePath });
        extractedText = String(res.value || '').trim();
      } catch (err) {
        throw createServiceError(
          'Tệp Word (.docx) bị hỏng hoặc không đúng định dạng tài liệu hợp lệ!',
          422,
          'INVALID_DOCX_FILE'
        );
      }
    } else {
      extractedText = fs.readFileSync(filePath, 'utf-8').trim();
    }

    if (extractedText.length < 30) {
      throw createServiceError(
        'Tài liệu quá ngắn hoặc không chứa đủ văn bản để sinh câu hỏi (tối thiểu 30 ký tự).',
        422,
        'DOCUMENT_TOO_SHORT'
      );
    }

    const chunks = documentRag.chunkPlainText(extractedText.slice(0, MAX_TEXT_CHARS), {
      maxChars: 1800,
      basePageStart: 1,
      basePageEnd: 1
    });
    const vectors = await documentRag.embedTexts(ai, chunks.map((c) => c.text));
    chunks.forEach((c, i) => { c.embedding = vectors[i] || []; });

    const savedDoc = await documentRag.upsertKnowledge(fileHash, {
      fileName: originalName || path.basename(filePath),
      fileSize: stat.size,
      mimeType: ext === '.docx' || ext === '.doc' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'text/plain',
      ...(courseId ? { course: courseId } : {}),
      ...(userId ? { createdBy: userId } : {}),
      totalPages: 1,
      indexedPages: [1],
      skippedPages: [],
      suggestedTitle: `Quiz: ${path.basename(originalName || filePath, ext)}`,
      suggestedSubject: '',
      documentSummary: extractedText.slice(0, 200),
      chunks,
      tokenStats: { totalIndexInputTokens: 0, totalIndexOutputTokens: 0, ragHitsCount: 0 }
    });

    return {
      knowledgeDoc: savedDoc,
      requestedPages: [1],
      cacheHit: false,
      indexInputTokens: 0,
      indexOutputTokens: 0,
      visionPagesSent: 0,
      textPagesLocal: 1,
      skippedPagesCount: 0,
      modelUsed: null
    };
  }

  throw createServiceError(
    `Định dạng tệp "${ext || 'không xác định'}" chưa được hỗ trợ.`,
    400,
    'UNSUPPORTED_DOCUMENT_TYPE'
  );
}

// =========================================================================
// STAGE 2: SINH QUIZ TỪ CHUNK RAG CÔ ĐỌNG (COMPACT SCHEMA)
// =========================================================================

function buildRagQuizPrompt({
  questionCount,
  difficulty,
  questionMode,
  focusTopic,
  existingPrompts,
  contextText
}) {
  const diffMap = {
    EASY: 'DỄ (nhận biết, định nghĩa cơ bản).',
    MEDIUM: 'TRUNG BÌNH (thông hiểu, áp dụng).',
    HARD: 'KHÓ (vận dụng, phân tích tình huống, so sánh).',
    MIXED: 'HỖN HỢP (~30% Dễ, ~50% Trung bình, ~20% Khó).'
  };

  const modeNote =
    questionMode === 'MIXED_QUIZ'
      ? `Tạo ${questionCount} câu: ~70% ty="MC" (4 phương án), ~15% ty="FIB" (bt chứa [blank_1], ba là đáp án), ~15% ty="ES" (kèm gg).`
      : `Tạo đúng ${questionCount} câu ty="MC" (4 phương án rõ ràng không ghi A/B/C/D ở đầu, a=[index 0..3]).`;

  const avoidText =
    Array.isArray(existingPrompts) && existingPrompts.length > 0
      ? `\nTRÁNH TRÙNG LẶP các câu đã có:\n- ${existingPrompts.slice(0, 20).map((s) => String(s).slice(0, 100)).join('\n- ')}`
      : '';

  const focusText = focusTopic && focusTopic.trim()
    ? `\nTrọng tâm ưu tiên: "${focusTopic.trim()}".`
    : '';

  return [
    'Bạn là giảng viên đại học thiết kế quiz tiếng Việt.',
    'Chỉ dùng dữ kiện từ NGỮ LIỆU ĐÃ TRÍCH XUẤT bên dưới (không bịa thêm kiến thức ngoài).',
    `Độ khó: ${diffMap[difficulty] || diffMap.MIXED}`,
    `Cơ cấu: ${modeNote}${focusText}${avoidText}`,
    'Giải thích (e) ngắn gọn 1 câu và ghi số trang (p) theo nguồn.',
    '',
    '=== NGỮ LIỆU ĐÃ TRÍCH XUẤT ===',
    contextText
  ].join('\n');
}

function normalizeCompactQuizQuestions(rawQs, { secondsPerQuestion, scorePerQuestion, questionMode }) {
  if (!Array.isArray(rawQs) || rawQs.length === 0) return [];
  const normalized = [];

  for (const raw of rawQs) {
    if (!raw) continue;
    let qType = 'MULTIPLE_CHOICE';
    if (questionMode !== 'PURE_MCQ') {
      if (raw.ty === 'FIB') qType = 'FILL_IN_BLANK';
      else if (raw.ty === 'ES') qType = 'ESSAY';
    }

    const prompt = String(raw.q || '').trim();
    if (!prompt) continue;

    const sourcePage = String(raw.p || '').trim();
    let explanation = String(raw.e || '').trim();
    if (sourcePage && !explanation.toLowerCase().includes(sourcePage.toLowerCase())) {
      explanation = explanation ? `${explanation} (Nguồn: ${sourcePage})` : `Căn cứ tài liệu (${sourcePage}).`;
    }

    const stt = normalized.length + 1;

    if (qType === 'FILL_IN_BLANK') {
      let blankTemplate = String(raw.bt || prompt).trim();
      if (!blankTemplate.includes('[blank_1]')) blankTemplate = `${blankTemplate} [blank_1]`;
      const blankAnswers = Array.isArray(raw.ba)
        ? raw.ba.map((x) => String(x || '').trim()).filter(Boolean)
        : [];
      if (blankAnswers.length > 0) {
        normalized.push({
          stt,
          type: 'FILL_IN_BLANK',
          score: scorePerQuestion,
          timeLimitSeconds: secondsPerQuestion,
          prompt,
          content: prompt,
          options: [],
          selectionMode: 'SINGLE',
          correctAnswers: [],
          blankTemplate,
          blankAnswers,
          explanation
        });
        continue;
      }
      qType = 'ESSAY';
    }

    if (qType === 'ESSAY') {
      normalized.push({
        stt,
        type: 'ESSAY',
        score: scorePerQuestion,
        timeLimitSeconds: secondsPerQuestion,
        prompt,
        content: prompt,
        options: [],
        selectionMode: 'SINGLE',
        correctAnswers: [],
        minWords: 50,
        submissionMethod: 'TEXT_EDITOR',
        gradingGuide: String(raw.gg || explanation || '').trim(),
        explanation
      });
      continue;
    }

    const cleanedOptions = (Array.isArray(raw.o) ? raw.o : [])
      .map(stripOptionPrefix)
      .filter(Boolean)
      .slice(0, 6);
    if (cleanedOptions.length < 2) continue;

    let validCorrect = (Array.isArray(raw.a) ? raw.a : [])
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 0 && n < cleanedOptions.length);
    validCorrect = [...new Set(validCorrect)].sort((a, b) => a - b);
    if (validCorrect.length === 0) validCorrect = [0];

    normalized.push({
      stt,
      type: 'MULTIPLE_CHOICE',
      score: scorePerQuestion,
      timeLimitSeconds: secondsPerQuestion,
      prompt,
      content: prompt,
      options: cleanedOptions,
      selectionMode: validCorrect.length > 1 ? 'MULTIPLE' : 'SINGLE',
      correctAnswers: validCorrect,
      explanation
    });
  }

  return normalized;
}

/**
 * Hàm chính: Sinh Quiz tối ưu token từ tệp tài liệu hoặc knowledgeId đã có trong RAG
 */
async function generateQuizFromDocument({
  filePath = null,
  originalName = '',
  knowledgeId = null,
  pageRange = '',
  questionCount = 10,
  difficulty = 'MIXED',
  questionMode = 'PURE_MCQ',
  focusTopic = '',
  existingPrompts = [],
  secondsPerQuestion = 20,
  scorePerQuestion = 1.0,
  courseId = null,
  userId = null
}) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'your_gemini_api_key_here') {
    throw createServiceError(
      'Tính năng tạo câu hỏi tự động hiện chưa được kích hoạt. Vui lòng liên hệ quản trị viên.',
      503,
      'AI_SERVICE_UNAVAILABLE'
    );
  }

  const safeQuestionCount = Math.round(clampNumber(questionCount, 1, 50, 10));
  const safeSeconds = Math.round(clampNumber(secondsPerQuestion, 5, 180, 20));
  const safeScore = clampNumber(scorePerQuestion, 0.1, 20, 1.0);
  const safeDifficulty = ['EASY', 'MEDIUM', 'HARD', 'MIXED'].includes(String(difficulty).toUpperCase())
    ? String(difficulty).toUpperCase()
    : 'MIXED';
  const safeMode = String(questionMode).toUpperCase() === 'MIXED_QUIZ' ? 'MIXED_QUIZ' : 'PURE_MCQ';

  const ai = new GoogleGenAI({ apiKey });
  const modelCandidates = resolveModelCandidates();

  // Stage 1: Lập chỉ mục tăng dần (hoặc lấy cache 0 token từ RAG)
  const indexRes = await ensureDocumentIndexed({
    ai,
    modelCandidates,
    filePath,
    originalName,
    knowledgeId,
    pageRange,
    courseId,
    userId
  });

  const { knowledgeDoc, requestedPages } = indexRes;
  const targetChunkCount = Math.min(12, Math.max(5, Math.ceil(safeQuestionCount * 0.7)));
  const selectedChunks = await documentRag.selectRelevantChunks(knowledgeDoc.chunks, {
    focusTopic,
    pageNumsFilter: requestedPages,
    targetChunkCount,
    ai
  });

  if (selectedChunks.length === 0) {
    throw createServiceError(
      'Không có nội dung tri thức hợp lệ trong phạm vi trang đã chọn.',
      422,
      'EMPTY_DOCUMENT_KNOWLEDGE'
    );
  }

  const contextText = selectedChunks
    .map((c) => {
      const pageTag = c.pageStart === c.pageEnd ? `Trang ${c.pageStart}` : `Trang ${c.pageStart}-${c.pageEnd}`;
      const topicTag = c.topic ? ` | ${c.topic}` : '';
      return `[${pageTag}${topicTag}]\n${c.text}`;
    })
    .join('\n\n---\n\n');

  // Stage 2: Sinh câu hỏi bằng RAG context cô đọng + Compact Schema
  const prompt = buildRagQuizPrompt({
    questionCount: safeQuestionCount,
    difficulty: safeDifficulty,
    questionMode: safeMode,
    focusTopic,
    existingPrompts,
    contextText
  });

  const compactQuizSchema = buildCompactQuizSchema();
  const { response: quizResp, modelUsed: quizModelUsed } = await callGenerateContentWithFallback(
    ai,
    modelCandidates,
    (model, mode) => {
      const config = {
        responseMimeType: 'application/json',
        responseSchema: compactQuizSchema,
        temperature: 0.4
      };
      if (mode.disableThinking) {
        config.thinkingConfig = { thinkingBudget: 0 };
      }
      return {
        model,
        contents: prompt,
        config
      };
    }
  );

  let parsedQuiz = null;
  try {
    parsedQuiz = JSON.parse(stripJsonCodeFences(quizResp.text));
  } catch (_) {
    throw createServiceError(
      'Gemini trả về dữ liệu không đúng định dạng JSON hợp lệ. Vui lòng thử lại.',
      502,
      'INVALID_AI_JSON_OUTPUT'
    );
  }

  const normalizedQuestions = normalizeCompactQuizQuestions(parsedQuiz?.qs, {
    secondsPerQuestion: safeSeconds,
    scorePerQuestion: safeScore,
    questionMode: safeMode
  });

  if (normalizedQuestions.length === 0) {
    throw createServiceError(
      'AI không sinh được câu hỏi hợp lệ nào từ ngữ liệu đã chọn.',
      502,
      'EMPTY_AI_QUESTIONS'
    );
  }

  const quizUsage = extractUsageTokens(quizResp);
  const totalTokensUsed =
    indexRes.indexInputTokens +
    indexRes.indexOutputTokens +
    quizUsage.promptTokens +
    quizUsage.outputTokens;

  // Baseline ước lượng nếu gửi full PDF không tối ưu (~527 tok/trang đo thực tế) + output
  const totalPdfPages = Number(knowledgeDoc.totalPages) || 1;
  const estimatedBaselineTokens = Math.max(
    totalTokensUsed,
    totalPdfPages * 527 + quizUsage.outputTokens + 800
  );
  const estimatedSavedPercent =
    estimatedBaselineTokens > 0
      ? Math.max(0, Math.min(99, Math.round(((estimatedBaselineTokens - totalTokensUsed) / estimatedBaselineTokens) * 100)))
      : 0;

  return {
    knowledgeId: String(knowledgeDoc._id || knowledgeDoc.fileHash),
    fileHash: knowledgeDoc.fileHash,
    suggestedTitle: knowledgeDoc.suggestedTitle || `Quiz: ${knowledgeDoc.fileName}`,
    suggestedSubject: knowledgeDoc.suggestedSubject || '',
    documentSummary: knowledgeDoc.documentSummary || '',
    modelUsed: quizModelUsed || indexRes.modelUsed || DEFAULT_MODEL,
    generatedCount: normalizedQuestions.length,
    questions: normalizedQuestions,
    tokenUsage: {
      cacheHit: indexRes.cacheHit,
      indexInputTokens: indexRes.indexInputTokens,
      indexOutputTokens: indexRes.indexOutputTokens,
      quizInputTokens: quizUsage.promptTokens,
      quizOutputTokens: quizUsage.outputTokens,
      totalTokens: totalTokensUsed,
      totalPdfPages,
      visionPagesSent: indexRes.visionPagesSent,
      textPagesLocal: indexRes.textPagesLocal,
      skippedPagesCount: indexRes.skippedPagesCount,
      chunksUsed: selectedChunks.length,
      totalChunksStored: knowledgeDoc.chunks.length,
      estimatedBaselineTokens,
      estimatedSavedPercent
    }
  };
}

// =========================================================================
// BÓC TÁCH ĐỀ THI SCAN / PDF TOÀN ẢNH (CÓ CACHE SHA-256)
// =========================================================================

async function extractScannedExamPaper({
  filePath,
  originalName = '',
  pageRange = ''
}) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'your_gemini_api_key_here') {
    throw createServiceError(
      'Tính năng bóc tách đề tự động hiện chưa được kích hoạt. Vui lòng liên hệ quản trị viên.',
      503,
      'AI_SERVICE_UNAVAILABLE'
    );
  }
  if (!filePath || !fs.existsSync(filePath)) {
    throw createServiceError('Không tìm thấy tệp đề thi scan trên máy chủ.', 400, 'FILE_NOT_FOUND');
  }

  const scanStat = await fs.promises.stat(filePath);
  if (!scanStat.size || scanStat.size <= 0) {
    throw createServiceError('Tệp đề thi scan rỗng (0 byte), không thể bóc tách!', 400, 'EMPTY_SCAN_FILE');
  }

  const ext = path.extname(originalName || filePath).toLowerCase();
  const fileHash = await pdfOptimizer.computeFileSha256(filePath);
  const existingDoc = await documentRag.findKnowledgeByHash(fileHash);

  if (!pageRange && existingDoc?.cachedParsedExam?.questions?.length > 0) {
    return {
      parsed: existingDoc.cachedParsedExam,
      tokenUsage: {
        cacheHit: true,
        totalTokens: 0,
        estimatedSavedPercent: 100
      }
    };
  }

  const ai = new GoogleGenAI({ apiKey });
  const modelCandidates = resolveModelCandidates();
  const schema = buildCompactExamExtractSchema();
  const extractPrompt = [
    'Đây là ảnh/PDF scan của một ĐỀ THI có sẵn.',
    'Hãy OCR chính xác toàn bộ câu hỏi trong tài liệu, giữ nguyên nội dung câu hỏi và các phương án.',
    '- ty="MC" cho câu trắc nghiệm (o là mảng phương án KHÔNG kèm A./B./C./D., a=[index đáp án đúng] nếu đề có đánh dấu hoặc bảng đáp án, nếu không có đánh dấu thì để a=[0]).',
    '- ty="ES" cho câu tự luận (o=[], a=[]).',
    'Chỉ trích xuất câu hỏi có thật trong đề, không tự sáng tác thêm câu hỏi mới.'
  ].join('\n');

  let contentPart = null;
  let uploadedGeminiFile = null;
  let totalPages = 1;
  let visionPagesSent = 1;

  try {
    if (ext === '.pdf') {
      const analysis = await pdfOptimizer.analyzePdfPagesLocally(filePath);
      totalPages = analysis.totalPages || 1;
      const requestedPages = pdfOptimizer.parsePageRange(pageRange, totalPages);
      const nonEmptyPages = requestedPages.filter((p) => {
        const info = analysis.pages.find((x) => x.pageNum === p);
        return !info || info.kind !== 'SKIP';
      });
      const targetPages = nonEmptyPages.length > 0 ? nonEmptyPages : requestedPages;
      visionPagesSent = targetPages.length;

      const slicedBuffer = await pdfOptimizer.buildSlicedPdfBuffer(filePath, targetPages);
      uploadedGeminiFile = await uploadBufferToGeminiAndWait(
        ai,
        slicedBuffer,
        'application/pdf',
        `scan_exam_${originalName || path.basename(filePath)}`
      );
      contentPart = (useRes) =>
        useRes
          ? createPartFromUri(
              uploadedGeminiFile.uri,
              'application/pdf',
              PartMediaResolutionLevel?.MEDIA_RESOLUTION_MEDIUM || 'MEDIA_RESOLUTION_MEDIUM'
            )
          : createPartFromUri(uploadedGeminiFile.uri, 'application/pdf');
    } else if (MIME_MAP[ext]) {
      const optImg = await pdfOptimizer.optimizeImageBuffer(filePath, {
        maxSide: 1600,
        grayscale: true,
        quality: 80
      });
      contentPart = (useRes) =>
        useRes
          ? createPartFromBase64(
              optImg.buffer.toString('base64'),
              optImg.mimeType,
              PartMediaResolutionLevel?.MEDIA_RESOLUTION_MEDIUM || 'MEDIA_RESOLUTION_MEDIUM'
            )
          : createPartFromBase64(optImg.buffer.toString('base64'), optImg.mimeType);
    } else {
      throw createServiceError('Chỉ hỗ trợ bóc tách scan AI cho PDF hoặc Ảnh.', 400, 'UNSUPPORTED_SCAN_TYPE');
    }

    const { response, modelUsed } = await callGenerateContentWithFallback(ai, modelCandidates, (model, mode) => {
      const config = {
        responseMimeType: 'application/json',
        responseSchema: schema,
        temperature: 0.1
      };
      if (mode.useResolution && ext === '.pdf') {
        config.mediaResolution = MediaResolution?.MEDIA_RESOLUTION_MEDIUM || 'MEDIA_RESOLUTION_MEDIUM';
      }
      if (mode.disableThinking) {
        config.thinkingConfig = { thinkingBudget: 0 };
      }
      return {
        model,
        contents: createUserContent([contentPart(mode.useResolution), extractPrompt]),
        config
      };
    });

    const parsedJson = JSON.parse(stripJsonCodeFences(response.text));
    const usage = extractUsageTokens(response);

    const questions = (Array.isArray(parsedJson?.qs) ? parsedJson.qs : [])
      .map((item, idx) => {
        const isEssay = item.ty === 'ES' || !Array.isArray(item.o) || item.o.length < 2;
        const options = isEssay ? [] : item.o.map(stripOptionPrefix).filter(Boolean);
        const corr = isEssay
          ? []
          : (Array.isArray(item.a) ? item.a : [0])
              .map(Number)
              .filter((n) => Number.isInteger(n) && n >= 0 && n < options.length);
        return {
          stt: idx + 1,
          type: isEssay ? 'ESSAY' : 'MULTIPLE_CHOICE',
          content: String(item.q || '').trim() || `Câu ${idx + 1}`,
          prompt: String(item.q || '').trim() || `Câu ${idx + 1}`,
          options,
          correctAnswers: corr.length > 0 ? corr : isEssay ? [] : [0],
          selectionMode: corr.length > 1 ? 'MULTIPLE' : 'SINGLE',
          score: isEssay ? 1.5 : 0.5,
          minWords: isEssay ? 50 : 0,
          explanation: String(item.e || '').trim(),
          gradingGuide: isEssay ? String(item.e || '').trim() : ''
        };
      })
      .filter((q) => q.content);

    const parsedResult = {
      canParseText: true,
      isValidExam: questions.length > 0,
      isScanOrImage: false,
      documentKind: 'SCANNED_EXAM_AI',
      detectedQuestionsCount: questions.length,
      mcqCount: questions.filter((q) => q.type === 'MULTIPLE_CHOICE').length,
      essayCount: questions.filter((q) => q.type === 'ESSAY').length,
      hasAnswers: questions.some((q) => q.correctAnswers.length > 0),
      metadata: {
        code: String(parsedJson?.code || '').trim() || null,
        subject: String(parsedJson?.subj || '').trim() || null,
        duration: Number(parsedJson?.dur) > 0 ? Number(parsedJson.dur) : null,
        title: String(parsedJson?.title || '').trim() || null
      },
      questions
    };

    if (!pageRange && questions.length > 0) {
      await documentRag.upsertKnowledge(fileHash, {
        fileName: originalName || path.basename(filePath),
        mimeType: MIME_MAP[ext] || 'application/pdf',
        totalPages,
        cachedParsedExam: parsedResult
      });
    }

    return {
      parsed: parsedResult,
      tokenUsage: {
        cacheHit: false,
        modelUsed,
        totalTokens: usage.totalTokens,
        promptTokens: usage.promptTokens,
        outputTokens: usage.outputTokens,
        visionPagesSent,
        totalPdfPages: totalPages
      }
    };
  } finally {
    if (uploadedGeminiFile?.name) {
      await ai.files.delete({ name: uploadedGeminiFile.name }).catch(() => {});
    }
  }
}

module.exports = {
  generateQuizFromDocument,
  extractScannedExamPaper
};
