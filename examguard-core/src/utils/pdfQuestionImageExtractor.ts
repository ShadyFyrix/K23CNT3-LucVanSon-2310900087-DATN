/**
 * =========================================================================
 * AUTOMATIC PDF QUESTION DIAGRAM / IMAGE EXTRACTOR (0 LLM Tokens)
 * Dùng pdf.js (window.pdfjsLib) kết xuất trang PDF sang canvas 2x,
 * định vị tọa độ Y từng "Câu X" và mốc "HẾT", sau đó quét pixel tìm
 * vùng hình vẽ / sơ đồ mạch / biểu đồ (hỗ trợ cả ảnh nhúng lẫn vector!)
 * rồi tự động cắt gọn & tải lên /api/exam/upload-question-media.
 * =========================================================================
 */

import { apiClient } from '../api/apiClient';

interface TextLine {
  yTop: number;
  yBottom: number;
  text: string;
}

interface Anchor {
  kind: 'QUESTION' | 'END';
  stt?: number;
  yTop: number;
  yBottom: number;
  text: string;
}

const QUESTION_START_REGEX =
  /^\s*(?:(?:Câu(?:\s+hỏi)?|Question|Q\.?|Bài(?:\s+tập)?)\s*(\d+)(?=\s|$|[:.\-\(\)])|(\d+)\s*[.)]\s+\S)/i;

const END_MARKER_REGEX =
  /(?:^[_\-—–=\s]*HẾT[_\-—–=\s]*$|Đề\s*thi\s*KHÔNG\s*ĐƯỢC\s*sử\s*dụng|Trưởng\s*Khoa\s*ký\s*duyệt)/i;

function groupItemsToLines(items: any[], viewportHeight: number, scale: number): TextLine[] {
  const rawEntries: Array<{ y: number; h: number; x: number; str: string }> = [];

  for (const item of items || []) {
    const str = String(item?.str || '').trim();
    if (!str) continue;
    const tx = item.transform || [1, 0, 0, 1, 0, 0];
    const x = Number(tx[4]) * scale;
    const baselineY = viewportHeight - Number(tx[5]) * scale;
    const h = Math.max(10 * scale, Math.abs(Number(item.height || tx[3] || 12)) * scale);
    rawEntries.push({ y: baselineY, h, x, str });
  }

  rawEntries.sort((a, b) => (Math.abs(a.y - b.y) <= 8 ? a.x - b.x : a.y - b.y));

  const lines: TextLine[] = [];
  for (const entry of rawEntries) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(entry.y - last.yBottom) <= 8 * scale * 0.65) {
      last.text = `${last.text} ${entry.str}`.trim();
      last.yTop = Math.min(last.yTop, entry.y - entry.h);
      last.yBottom = Math.max(last.yBottom, entry.y + 4);
    } else {
      lines.push({
        yTop: Math.max(0, entry.y - entry.h),
        yBottom: entry.y + 4,
        text: entry.str
      });
    }
  }

  return lines;
}

/**
 * Kiểm tra một dòng text có phải nhãn ký hiệu ngắn nằm bên trong hình vẽ/sơ đồ không
 * (VD: "x", "y", "z", "A", "B", "0", "1", "R1") để KHÔNG cắt mất nhãn khỏi hình.
 */
function isShortDiagramLabel(lineText: string): boolean {
  const compact = lineText.replace(/\s+/g, '');
  if (compact.length <= 3) return true;
  if (/^[a-zA-Z0-9_'"+\-*/=(),\s]{1,5}$/.test(lineText) && !/^[a-f]\)/i.test(lineText)) {
    return true;
  }
  return false;
}

function findInkBoundingBox(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  bandTop: number,
  bandBottom: number
): { minX: number; minY: number; maxX: number; maxY: number; inkPixels: number } | null {
  const yStart = Math.max(0, Math.floor(bandTop));
  const yEnd = Math.min(ctx.canvas.height - 1, Math.floor(bandBottom));
  const bandH = yEnd - yStart;
  if (bandH < 45) return null;

  const marginX = Math.floor(canvasWidth * 0.03);
  const scanW = canvasWidth - marginX * 2;
  if (scanW < 60) return null;

  const imgData = ctx.getImageData(marginX, yStart, scanW, bandH).data;

  let minX = scanW;
  let maxX = 0;
  let minY = bandH;
  let maxY = 0;
  let inkPixels = 0;

  for (let y = 0; y < bandH; y++) {
    const rowOffset = y * scanW * 4;
    for (let x = 0; x < scanW; x++) {
      const idx = rowOffset + x * 4;
      const a = imgData[idx + 3];
      if (a < 20) continue;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      if (r < 242 || g < 242 || b < 242) {
        inkPixels++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const inkW = maxX - minX;
  const inkH = maxY - minY;
  if (inkPixels < 250 || inkW < 60 || inkH < 45) {
    return null;
  }

  return {
    minX: marginX + minX,
    minY: yStart + minY,
    maxX: marginX + maxX,
    maxY: yStart + maxY,
    inkPixels
  };
}

async function uploadCroppedCanvas(
  sourceCanvas: HTMLCanvasElement,
  box: { minX: number; minY: number; maxX: number; maxY: number },
  stt: number
): Promise<string | null> {
  const padX = 18;
  const padY = 14;
  const sx = Math.max(0, box.minX - padX);
  const sy = Math.max(0, box.minY - padY);
  const sw = Math.min(sourceCanvas.width - sx, box.maxX - box.minX + padX * 2);
  const sh = Math.min(sourceCanvas.height - sy, box.maxY - box.minY + padY * 2);

  if (sw < 40 || sh < 40) return null;

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = sw;
  cropCanvas.height = sh;
  const cctx = cropCanvas.getContext('2d');
  if (!cctx) return null;

  cctx.fillStyle = '#ffffff';
  cctx.fillRect(0, 0, sw, sh);
  cctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

  const blob: Blob | null = await new Promise((resolve) =>
    cropCanvas.toBlob((b) => resolve(b), 'image/png')
  );
  if (!blob) return null;

  const formData = new FormData();
  formData.append('file', blob, `question_${stt}_diagram.png`);

  const res = await apiClient.post('/exam/upload-question-media', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  });
  return res.data?.data?.url || null;
}

/**
 * Tự động quét file PDF đề thi để trích xuất hình vẽ / sơ đồ minh họa gắn vào từng câu hỏi
 * @returns Map<stt, imageUrl>
 */
export async function extractQuestionImagesFromPdf(
  pdfFile: File,
  parsedQuestions: Array<{ stt: number; prompt?: string; content?: string; imageUrl?: string; image?: string }>,
  options: { stopAtFirstHet?: boolean; maxPages?: number } = {}
): Promise<Map<number, string>> {
  const imageMap = new Map<number, string>();
  const pdfjsLib = (window as any).pdfjsLib;
  if (!pdfjsLib || !pdfFile || !parsedQuestions?.length) {
    return imageMap;
  }

  const { stopAtFirstHet = true, maxPages = 12 } = options;

  try {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

    const arrayBuffer = await pdfFile.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer, isEvalSupported: false }).promise;
    const totalPages = Math.min(pdf.numPages || 1, maxPages);
    const knownStts = new Set(parsedQuestions.map((q) => Number(q.stt)));
    const scale = 2.0;

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) continue;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;

      const textContent = await page.getTextContent();
      const lines = groupItemsToLines(textContent.items, viewport.height, scale);

      const anchors: Anchor[] = [];
      let hitEndOnThisPage = false;

      for (const line of lines) {
        if (END_MARKER_REGEX.test(line.text)) {
          anchors.push({
            kind: 'END',
            yTop: line.yTop,
            yBottom: line.yBottom,
            text: line.text
          });
          if (/HẾT/i.test(line.text)) {
            hitEndOnThisPage = true;
          }
          continue;
        }

        const qm = line.text.match(QUESTION_START_REGEX);
        if (qm) {
          const stt = parseInt(qm[1] || qm[2], 10);
          if (knownStts.has(stt)) {
            anchors.push({
              kind: 'QUESTION',
              stt,
              yTop: line.yTop,
              yBottom: line.yBottom,
              text: line.text
            });
          }
        }
      }

      for (let i = 0; i < anchors.length; i++) {
        const cur = anchors[i];
        if (cur.kind !== 'QUESTION' || !cur.stt || imageMap.has(cur.stt)) continue;

        const nextAnchor = anchors[i + 1];
        const regionBottom = nextAnchor ? nextAnchor.yTop - 10 : viewport.height - 80;

        // Tìm dòng chữ văn xuôi cuối cùng của câu hỏi (bỏ qua nhãn ngắn 1-3 ký tự như x, y, z trên sơ đồ)
        let lastProseBottom = cur.yBottom + 4;
        for (const line of lines) {
          if (line.yTop < cur.yTop - 2 || line.yBottom > regionBottom) continue;
          if (isShortDiagramLabel(line.text)) continue;
          // Nếu dòng này cách dòng văn bản trước đó > 75px -> nhiều khả năng là text chú thích dưới hình, dừng tại đây
          if (line.yTop - lastProseBottom > 75) break;
          lastProseBottom = Math.max(lastProseBottom, line.yBottom + 4);
        }

        const bandTop = lastProseBottom + 4;
        const bandBottom = regionBottom;
        if (bandBottom - bandTop < 55) continue;

        const box = findInkBoundingBox(ctx, canvas.width, bandTop, bandBottom);
        if (!box) continue;

        try {
          const uploadedUrl = await uploadCroppedCanvas(canvas, box, cur.stt);
          if (uploadedUrl) {
            imageMap.set(cur.stt, uploadedUrl);
          }
        } catch (upErr) {
          console.warn(`Không thể tải ảnh minh họa tự động cho Câu ${cur.stt}:`, upErr);
        }
      }

      if (stopAtFirstHet && hitEndOnThisPage) {
        break;
      }
    }
  } catch (err) {
    console.warn('Lỗi tự động trích xuất hình vẽ từ PDF:', err);
  }

  return imageMap;
}
