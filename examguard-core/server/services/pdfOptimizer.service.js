/**
 * =========================================================================
 * PDF & IMAGE TOKEN OPTIMIZER SERVICE
 * Phân tích cục bộ từng trang PDF (0 Token LLM):
 *   - Tính SHA-256 để nhận diện file trùng lặp (Cache Hit / RAG Hit)
 *   - Cắt chọn phạm vi trang (pageRange) bằng pdf-lib
 *   - Phân loại từng trang: SKIP (bìa/giấy phép/trắng), TEXT (trích xuất cục bộ),
 *     hoặc IMAGE (gom thành mini-PDF siêu gọn trước khi gửi Gemini Vision)
 *   - Tối ưu ảnh đơn lẻ (resize + grayscale WebP) bằng sharp
 * =========================================================================
 */

const fs = require('fs');
const crypto = require('crypto');
const { PDFDocument, PDFName, PDFDict } = require('pdf-lib');
const pdfParseModule = require('pdf-parse');
const sharp = require('sharp');

function createOptimizerError(message, statusCode = 400, code = 'PDF_OPTIMIZER_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

/**
 * Tính mã băm SHA-256 của file theo stream (tiết kiệm RAM)
 */
function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

/**
 * Phân tích chuỗi phạm vi trang (VD: "2-20, 25, 30-35") -> mảng số trang 1-based tăng dần
 */
function parsePageRange(pageRangeStr, totalPages) {
  const maxPages = Math.max(1, Number(totalPages) || 1);
  if (!pageRangeStr || !String(pageRangeStr).trim()) {
    return Array.from({ length: maxPages }, (_, idx) => idx + 1);
  }

  const raw = String(pageRangeStr).trim();
  const parts = raw.split(/[,;]+/).map((p) => p.trim()).filter(Boolean);
  const pageSet = new Set();

  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      let start = parseInt(rangeMatch[1], 10);
      let end = parseInt(rangeMatch[2], 10);
      if (start > end) [start, end] = [end, start];
      start = Math.max(1, start);
      end = Math.min(maxPages, end);
      for (let p = start; p <= end; p++) {
        pageSet.add(p);
      }
      continue;
    }

    if (/^\d+$/.test(part)) {
      const single = parseInt(part, 10);
      if (single >= 1 && single <= maxPages) {
        pageSet.add(single);
      }
    }
  }

  const sorted = Array.from(pageSet).sort((a, b) => a - b);
  if (sorted.length === 0) {
    throw createOptimizerError(
      `Phạm vi trang "${raw}" không hợp lệ (tài liệu có ${maxPages} trang). Ví dụ hợp lệ: "2-25" hoặc "1-10, 15".`,
      400,
      'INVALID_PAGE_RANGE'
    );
  }
  return sorted;
}

function cleanPageText(rawText) {
  return String(rawText || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^\d+$/.test(line))
    .join('\n')
    .trim();
}

function isBoilerplatePageText(cleanText) {
  if (!cleanText) return false;
  if (cleanText.length >= 380) return false;

  if (/Creative\s+Commons\s+Attribution/i.test(cleanText)) {
    const withoutLicense = cleanText
      .replace(/Tài\s*liệu\s*này[\s\S]*$/i, '')
      .replace(/Creative\s+Commons[\s\S]*/i, '')
      .trim();
    if (withoutLicense.length < 25) return true;
  }

  if (/^(?:cảm\s*ơn.*lắng\s*nghe|thank\s*you(?:\s+for\s+listening)?|q\s*&\s*a|hết)\W*$/i.test(cleanText)) {
    return true;
  }

  return false;
}

/**
 * Quét cục bộ toàn bộ các trang PDF để phân loại SKIP / TEXT / IMAGE (0 Token LLM)
 */
async function analyzePdfPagesLocally(filePath) {
  const buffer = await fs.promises.readFile(filePath);
  if (!buffer || buffer.length === 0) {
    throw createOptimizerError('Tệp PDF rỗng (0 byte), không thể phân tích!', 400, 'EMPTY_PDF_FILE');
  }
  const uint8 = new Uint8Array(buffer);

  let parsedPages = [];
  let totalPages = 0;

  let parser = null;
  try {
    if (pdfParseModule.PDFParse) {
      parser = new pdfParseModule.PDFParse({ data: uint8 });
      const textResult = await parser.getText();
      parsedPages = Array.isArray(textResult?.pages) ? textResult.pages : [];
      totalPages = Number(textResult?.total) || parsedPages.length || 0;
    } else if (typeof pdfParseModule === 'function') {
      const res = await pdfParseModule(uint8);
      totalPages = Number(res?.numpages) || 1;
      parsedPages = [{ num: 1, text: res?.text || '' }];
    }
  } catch (err) {
    console.warn('⚠️ pdf-parse local scan warning:', err.message);
  } finally {
    if (parser && typeof parser.destroy === 'function') {
      await parser.destroy().catch(() => {});
    }
  }

  let pdfDoc;
  let libPages;
  try {
    pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    libPages = pdfDoc.getPages();
  } catch (err) {
    throw createOptimizerError(
      'Tệp PDF bị hỏng hoặc không đúng định dạng PDF hợp lệ!',
      422,
      'INVALID_PDF_FILE'
    );
  }
  if (!totalPages || libPages.length > totalPages) {
    totalPages = libPages.length;
  }

  const pageTextMap = new Map();
  for (const p of parsedPages) {
    if (p && Number.isInteger(p.num)) {
      pageTextMap.set(p.num, p.text || '');
    }
  }

  const pages = [];
  for (let i = 0; i < totalPages; i++) {
    const pageNum = i + 1;
    const rawText = pageTextMap.get(pageNum) || '';
    const cleanText = cleanPageText(rawText);

    let hasXObject = false;
    try {
      const pageNode = libPages[i]?.node;
      const resources = pageNode?.Resources?.();
      if (resources) {
        const xObj = resources.lookupMaybe(PDFName.of('XObject'), PDFDict);
        if (xObj && xObj.keys().length > 0) {
          hasXObject = true;
        }
      }
    } catch (_) {
      hasXObject = true;
    }

    let kind = 'IMAGE';
    if ((!hasXObject && cleanText.length < 25) || isBoilerplatePageText(cleanText)) {
      kind = 'SKIP';
    } else if (cleanText.length >= 120) {
      kind = 'TEXT';
    } else {
      kind = 'IMAGE';
    }

    pages.push({
      pageNum,
      kind,
      cleanText,
      hasXObject
    });
  }

  return {
    totalPages,
    pages
  };
}

/**
 * Dùng pdf-lib cắt một danh sách các trang 1-based thành Buffer PDF mới gọn nhẹ
 */
async function buildSlicedPdfBuffer(filePath, oneBasedPageNumbers) {
  const buffer = await fs.promises.readFile(filePath);
  if (!buffer || buffer.length === 0) {
    throw createOptimizerError('Tệp PDF rỗng (0 byte), không thể cắt trang!', 400, 'EMPTY_PDF_FILE');
  }
  let srcDoc;
  let total;
  try {
    srcDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    total = srcDoc.getPageCount();
  } catch (err) {
    throw createOptimizerError(
      'Tệp PDF bị hỏng hoặc không đúng định dạng PDF hợp lệ!',
      422,
      'INVALID_PDF_FILE'
    );
  }

  const validIndices = (oneBasedPageNumbers || [])
    .map((n) => Number(n) - 1)
    .filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < total);

  if (validIndices.length === 0) {
    throw createOptimizerError('Không có trang PDF hợp lệ để đóng gói!', 400, 'EMPTY_SLICE');
  }

  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(srcDoc, validIndices);
  for (const page of copied) {
    outDoc.addPage(page);
  }

  const savedBytes = await outDoc.save();
  return Buffer.from(savedBytes);
}

/**
 * Tối ưu ảnh lẻ (resize + grayscale WebP) bằng sharp để giảm dung lượng & tốc độ đọc
 */
async function optimizeImageBuffer(filePath, { maxSide = 1400, grayscale = true, quality = 72 } = {}) {
  const stat = await fs.promises.stat(filePath);
  if (!stat.size || stat.size <= 0) {
    throw createOptimizerError('Tệp hình ảnh rỗng (0 byte), không thể xử lý!', 400, 'EMPTY_IMAGE_FILE');
  }
  try {
    let pipeline = sharp(filePath)
      .rotate()
      .resize({
        width: maxSide,
        height: maxSide,
        fit: 'inside',
        withoutEnlargement: true
      });

    if (grayscale) {
      pipeline = pipeline.grayscale();
    }

    const buffer = await pipeline.webp({ quality }).toBuffer();
    return {
      buffer,
      mimeType: 'image/webp'
    };
  } catch (err) {
    throw createOptimizerError(
      'Tệp hình ảnh bị hỏng hoặc không đúng định dạng ảnh hợp lệ!',
      422,
      'INVALID_IMAGE_FILE'
    );
  }
}

module.exports = {
  computeFileSha256,
  parsePageRange,
  analyzePdfPagesLocally,
  buildSlicedPdfBuffer,
  optimizeImageBuffer
};
