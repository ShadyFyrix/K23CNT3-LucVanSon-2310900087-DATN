/**
 * =========================================================================
 * DOCUMENT RAG & KNOWLEDGE CACHE SERVICE (MongoDB + File Fallback)
 * - Lưu tri thức tài liệu theo SHA-256 để chỉ phân tích tài liệu 1 LẦN DUY NHẤT
 * - Nhúng vector bằng gemini-embedding-001
 * - Truy xuất Cosine Similarity + Keyword Overlap khi có focusTopic,
 *   hoặc Stratified Page Sampling khi tạo quiz bao quát cả tài liệu
 * =========================================================================
 */

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const DocumentKnowledge = require('../models/documentKnowledge.model');

const EMBEDDING_MODEL = 'gemini-embedding-001';
const LOCAL_CACHE_DIR = path.join(__dirname, '..', '..', 'uploads', 'rag-cache');

function isMongoReady() {
  return mongoose.connection && mongoose.connection.readyState === 1;
}

function ensureLocalCacheDir() {
  if (!fs.existsSync(LOCAL_CACHE_DIR)) {
    fs.mkdirSync(LOCAL_CACHE_DIR, { recursive: true });
  }
}

function getLocalCachePath(fileHash) {
  const safeHash = String(fileHash || '').replace(/[^a-f0-9]/gi, '');
  return path.join(LOCAL_CACHE_DIR, `${safeHash}.json`);
}

async function findKnowledgeByHash(fileHash) {
  if (!fileHash) return null;
  if (isMongoReady()) {
    const doc = await DocumentKnowledge.findOne({ fileHash }).lean();
    if (doc) return doc;
  }

  const localPath = getLocalCachePath(fileHash);
  if (fs.existsSync(localPath)) {
    try {
      return JSON.parse(fs.readFileSync(localPath, 'utf-8'));
    } catch (_) {
      return null;
    }
  }
  return null;
}

async function findKnowledgeById(id) {
  if (!id) return null;
  const idStr = String(id).trim();

  if (isMongoReady() && mongoose.Types.ObjectId.isValid(idStr)) {
    const doc = await DocumentKnowledge.findById(idStr).lean();
    if (doc) return doc;
  }

  // Hỗ trợ tra cứu bằng fileHash hoặc id trên cache cục bộ
  const byHash = await findKnowledgeByHash(idStr);
  if (byHash) return byHash;

  if (fs.existsSync(LOCAL_CACHE_DIR)) {
    const files = fs.readdirSync(LOCAL_CACHE_DIR).filter((f) => f.endsWith('.json'));
    for (const f of files) {
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(LOCAL_CACHE_DIR, f), 'utf-8'));
        if (String(parsed?._id) === idStr || String(parsed?.fileHash) === idStr) {
          return parsed;
        }
      } catch (_) {}
    }
  }
  return null;
}

async function upsertKnowledge(fileHash, updatePayload) {
  if (!fileHash) return null;

  let savedDoc = null;
  if (isMongoReady()) {
    savedDoc = await DocumentKnowledge.findOneAndUpdate(
      { fileHash },
      { $set: { ...updatePayload, fileHash } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    ).lean();
  }

  try {
    ensureLocalCacheDir();
    const localPath = getLocalCachePath(fileHash);
    const existingLocal = fs.existsSync(localPath)
      ? JSON.parse(fs.readFileSync(localPath, 'utf-8'))
      : {};
    const merged = savedDoc || {
      _id: existingLocal._id || fileHash,
      ...existingLocal,
      ...updatePayload,
      fileHash,
      updatedAt: new Date().toISOString()
    };
    fs.writeFileSync(localPath, JSON.stringify(merged), 'utf-8');
    if (!savedDoc) savedDoc = merged;
  } catch (cacheErr) {
    console.warn('⚠️ Không thể ghi local RAG cache:', cacheErr.message);
  }

  return savedDoc;
}

async function listRecentKnowledge({ courseId = null, limit = 20 } = {}) {
  const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
  if (isMongoReady()) {
    const query = {};
    if (courseId && mongoose.Types.ObjectId.isValid(String(courseId))) {
      query.$or = [{ course: courseId }, { course: null }];
    }
    const docs = await DocumentKnowledge.find(query)
      .select('fileHash fileName fileSize mimeType course totalPages indexedPages skippedPages suggestedTitle suggestedSubject documentSummary chunks.chunkIndex tokenStats updatedAt createdAt')
      .sort({ updatedAt: -1 })
      .limit(safeLimit)
      .lean();

    return docs.map((d) => ({
      _id: String(d._id),
      fileHash: d.fileHash,
      fileName: d.fileName,
      fileSize: d.fileSize || 0,
      mimeType: d.mimeType || 'application/pdf',
      totalPages: d.totalPages || 1,
      indexedPagesCount: Array.isArray(d.indexedPages) ? d.indexedPages.length : 0,
      skippedPagesCount: Array.isArray(d.skippedPages) ? d.skippedPages.length : 0,
      chunksCount: Array.isArray(d.chunks) ? d.chunks.length : 0,
      suggestedTitle: d.suggestedTitle || d.fileName,
      suggestedSubject: d.suggestedSubject || '',
      documentSummary: d.documentSummary || '',
      tokenStats: d.tokenStats || {},
      updatedAt: d.updatedAt
    }));
  }

  if (!fs.existsSync(LOCAL_CACHE_DIR)) return [];
  const files = fs.readdirSync(LOCAL_CACHE_DIR).filter((f) => f.endsWith('.json'));
  const items = [];
  for (const f of files) {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(LOCAL_CACHE_DIR, f), 'utf-8'));
      items.push({
        _id: String(d._id || d.fileHash),
        fileHash: d.fileHash,
        fileName: d.fileName,
        fileSize: d.fileSize || 0,
        mimeType: d.mimeType || 'application/pdf',
        totalPages: d.totalPages || 1,
        indexedPagesCount: Array.isArray(d.indexedPages) ? d.indexedPages.length : 0,
        skippedPagesCount: Array.isArray(d.skippedPages) ? d.skippedPages.length : 0,
        chunksCount: Array.isArray(d.chunks) ? d.chunks.length : 0,
        suggestedTitle: d.suggestedTitle || d.fileName,
        suggestedSubject: d.suggestedSubject || '',
        documentSummary: d.documentSummary || '',
        tokenStats: d.tokenStats || {},
        updatedAt: d.updatedAt
      });
    } catch (_) {}
  }
  return items
    .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))
    .slice(0, safeLimit);
}

/**
 * Tạo vector embedding theo batch (tối đa 32 đoạn/batch) bằng gemini-embedding-001
 */
async function embedTexts(ai, texts) {
  if (!ai || !Array.isArray(texts) || texts.length === 0) return [];
  const cleanTexts = texts.map((t) => String(t || '').trim().slice(0, 6000) || ' ');
  const vectors = new Array(cleanTexts.length).fill([]);
  const BATCH_SIZE = 32;

  try {
    for (let i = 0; i < cleanTexts.length; i += BATCH_SIZE) {
      const batch = cleanTexts.slice(i, i + BATCH_SIZE);
      const res = await ai.models.embedContent({
        model: EMBEDDING_MODEL,
        contents: batch
      });
      const embeddings = Array.isArray(res?.embeddings) ? res.embeddings : [];
      for (let j = 0; j < batch.length; j++) {
        const vals = embeddings[j]?.values;
        vectors[i + j] = Array.isArray(vals) ? vals : [];
      }
    }
  } catch (err) {
    console.warn('⚠️ embedTexts warning (fallback lexical/stratified):', err.message);
  }

  return vectors;
}

function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length === 0 || vecA.length !== vecB.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    const a = vecA[i];
    const b = vecB[i];
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function normalizeSearchTokens(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function computeKeywordOverlap(queryTokens, targetText) {
  if (queryTokens.length === 0) return 0;
  const targetNorm = String(targetText || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  let hits = 0;
  for (const tok of queryTokens) {
    if (targetNorm.includes(tok)) hits++;
  }
  return hits / queryTokens.length;
}

/**
 * Truy xuất các chunk tối ưu nhất cho prompt sinh Quiz:
 * - Lọc theo phạm vi trang (pageNumsFilter) nếu có
 * - Nếu có focusTopic: Cosine Similarity (0.8) + Keyword Overlap (0.2)
 * - Nếu không có focusTopic: Stratified Even Sampling phủ đều toàn bài
 */
async function selectRelevantChunks(
  chunks,
  { focusTopic = '', pageNumsFilter = null, targetChunkCount = 8, ai = null } = {}
) {
  const all = Array.isArray(chunks) ? chunks : [];
  if (all.length === 0) return [];

  let pool = all;
  if (Array.isArray(pageNumsFilter) && pageNumsFilter.length > 0) {
    const pageSet = new Set(pageNumsFilter);
    const filtered = all.filter((c) => {
      const start = Number(c.pageStart) || 1;
      const end = Number(c.pageEnd) || start;
      for (let p = start; p <= end; p++) {
        if (pageSet.has(p)) return true;
      }
      return false;
    });
    if (filtered.length > 0) pool = filtered;
  }

  const k = Math.max(1, Math.min(pool.length, Number(targetChunkCount) || 8));
  if (pool.length <= k) {
    return [...pool].sort((a, b) => (a.pageStart || 0) - (b.pageStart || 0));
  }

  const topicTrimmed = String(focusTopic || '').trim();
  if (topicTrimmed) {
    const queryTokens = normalizeSearchTokens(topicTrimmed);
    let queryVec = [];
    const hasVectors = pool.some((c) => Array.isArray(c.embedding) && c.embedding.length > 0);
    if (hasVectors && ai) {
      const [vec] = await embedTexts(ai, [topicTrimmed]);
      if (Array.isArray(vec) && vec.length > 0) queryVec = vec;
    }

    const scored = pool.map((chunk) => {
      const semScore = queryVec.length > 0 ? cosineSimilarity(queryVec, chunk.embedding) : 0;
      const lexScore = computeKeywordOverlap(queryTokens, `${chunk.topic || ''} ${chunk.text || ''}`);
      const totalScore = queryVec.length > 0 ? 0.8 * semScore + 0.2 * lexScore : lexScore;
      return { chunk, totalScore };
    });

    scored.sort((a, b) => b.totalScore - a.totalScore);
    return scored
      .slice(0, k)
      .map((s) => s.chunk)
      .sort((a, b) => (a.pageStart || 0) - (b.pageStart || 0));
  }

  // Stratified Even Sampling phủ đều toàn tài liệu
  const picked = [];
  const usedIdx = new Set();
  for (let i = 0; i < k; i++) {
    const idx = Math.min(pool.length - 1, Math.floor((i * pool.length) / k));
    if (!usedIdx.has(idx)) {
      usedIdx.add(idx);
      picked.push(pool[idx]);
    }
  }
  return picked.sort((a, b) => (a.pageStart || 0) - (b.pageStart || 0));
}

/**
 * Chia văn bản thuần (DOCX/TXT hoặc các trang TEXT của PDF) thành các chunk ~1500-1800 ký tự
 */
function chunkPlainText(rawText, { maxChars = 1800, basePageStart = 1, basePageEnd = 1 } = {}) {
  const text = String(rawText || '').trim();
  if (!text) return [];

  const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const chunks = [];
  let buf = '';

  for (const para of paragraphs) {
    if (buf.length + para.length + 2 > maxChars && buf.length > 0) {
      chunks.push({
        chunkIndex: chunks.length,
        pageStart: basePageStart,
        pageEnd: basePageEnd,
        topic: '',
        text: buf.trim(),
        embedding: []
      });
      buf = para;
    } else {
      buf = buf ? `${buf}\n\n${para}` : para;
    }
  }

  if (buf.trim()) {
    chunks.push({
      chunkIndex: chunks.length,
      pageStart: basePageStart,
      pageEnd: basePageEnd,
      topic: '',
      text: buf.trim(),
      embedding: []
    });
  }

  return chunks;
}

module.exports = {
  EMBEDDING_MODEL,
  findKnowledgeByHash,
  findKnowledgeById,
  upsertKnowledge,
  listRecentKnowledge,
  embedTexts,
  cosineSimilarity,
  selectRelevantChunks,
  chunkPlainText
};
