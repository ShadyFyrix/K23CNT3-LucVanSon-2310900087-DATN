const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const JSZip = require('jszip');

/**
 * =========================================================================
 * SUBMISSION FILE SECURITY & INTEGRITY HELPER
 * Quản lý tệp bài làm thực hành (External App):
 * - Whitelist định dạng an toàn & chặn tuyệt đối tệp thực thi / web script
 * - Kiểm tra Magic Bytes, tệp 0 byte, văn bản rỗng, .zip rỗng, Zip Bomb, rác build (node_modules...)
 * - Disk Guard (fs.promises.statfs) chống tràn ổ cứng server (HTTP 507)
 * - Niêm phong toàn vẹn bằng SHA-256 theo luồng Stream (không ngốn RAM)
 * - Ẩn tên tệp gốc theo mã phách (RULE-SEC-02) & kiểm tra quy tắc tên tệp
 * - Xuất tệp cấu hình Safe Exam Browser (.seb XML) từ danh sách App / Web cho phép
 * =========================================================================
 */

const DEFAULT_SUBMISSION_DIR = path.join(__dirname, '..', '..', 'uploads', 'student-submissions');
const SUBMISSION_UPLOAD_DIR = process.env.SUBMISSION_UPLOAD_DIR
  ? path.resolve(process.env.SUBMISSION_UPLOAD_DIR)
  : DEFAULT_SUBMISSION_DIR;

const SYSTEM_MAX_FILE_MB = Math.max(1, Math.min(200, Number(process.env.MAX_SUBMISSION_FILE_MB || 50)));
const SYSTEM_MAX_FILE_BYTES = SYSTEM_MAX_FILE_MB * 1024 * 1024;
const MIN_FREE_DISK_MB = Math.max(128, Number(process.env.MIN_FREE_DISK_MB || 1024));

const ALLOWED_SUBMISSION_EXTENSIONS = new Set([
  '.zip', '.rar', '.7z',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.sql', '.vpp',
  '.py', '.cpp', '.c', '.h', '.java', '.cs', '.txt', '.csv', '.json',
  '.png', '.jpg', '.jpeg', '.webp',
]);

const BLOCKED_SUBMISSION_EXTENSIONS = new Set([
  '.exe', '.msi', '.bat', '.cmd', '.sh', '.ps1', '.vbs', '.com', '.scr',
  '.js', '.mjs', '.cjs', '.php', '.phtml', '.asp', '.aspx', '.jsp',
  '.html', '.htm', '.xhtml', '.svg', '.dll', '.so', '.dylib', '.jar',
]);

const TEXT_CONTENT_EXTENSIONS = new Set([
  '.txt', '.sql', '.py', '.cpp', '.c', '.h', '.java', '.cs', '.csv', '.json',
]);

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

const ZIP_OFFICE_EXTENSIONS = new Set(['.zip', '.docx', '.xlsx', '.pptx']);

const ZIP_IGNORED_PATTERNS = [
  /^__macosx\//i,
  /(^|\/)\.ds_store$/i,
  /(^|\/)thumbs\.db$/i,
  /(^|\/)desktop\.ini$/i,
];

const ZIP_BUILD_JUNK_PATTERNS = [
  { name: 'node_modules/', regex: /(^|\/)node_modules\//i },
  { name: '.git/', regex: /(^|\/)\.git\//i },
  { name: 'venv/.venv/', regex: /(^|\/)\.?venv\//i },
  { name: '__pycache__/', regex: /(^|\/)__pycache__\//i },
  { name: 'bin/obj/', regex: /(^|\/)(bin|obj)\//i },
  { name: 'target/', regex: /(^|\/)target\//i },
];

const MAX_ZIP_ENTRIES = 5000;
const MAX_ZIP_UNCOMPRESSED_BYTES = 300 * 1024 * 1024; // 300 MB Zip Bomb guard
const MAX_CONCURRENT_FILE_INSPECTIONS = 8;

let activeInspections = 0;
const inspectionQueue = [];

function acquireInspectionSlot() {
  if (activeInspections < MAX_CONCURRENT_FILE_INSPECTIONS) {
    activeInspections += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    inspectionQueue.push(resolve);
  });
}

function releaseInspectionSlot() {
  activeInspections = Math.max(0, activeInspections - 1);
  if (inspectionQueue.length > 0 && activeInspections < MAX_CONCURRENT_FILE_INSPECTIONS) {
    activeInspections += 1;
    const next = inspectionQueue.shift();
    next();
  }
}

async function withInspectionConcurrencyGuard(fn) {
  await acquireInspectionSlot();
  try {
    return await fn();
  } finally {
    releaseInspectionSlot();
  }
}

function ensureSubmissionDir(subDirPath = SUBMISSION_UPLOAD_DIR) {
  if (!fs.existsSync(subDirPath)) {
    fs.mkdirSync(subDirPath, { recursive: true });
  }
  return subDirPath;
}

function sanitizePathSegment(value, fallback = 'GENERAL') {
  const cleaned = String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 40);
  return cleaned || fallback;
}

function getSessionSubmissionSubdir(sessionCode, dateObj = new Date()) {
  const year = dateObj.getFullYear();
  const month = String(dateObj.getMonth() + 1).padStart(2, '0');
  const monthSeg = `${year}-${month}`;
  const sessionSeg = sanitizePathSegment(sessionCode, 'SESSION');
  const relDir = `${monthSeg}/${sessionSeg}`;
  const absDir = path.join(SUBMISSION_UPLOAD_DIR, monthSeg, sessionSeg);
  ensureSubmissionDir(absDir);
  return { relDir, absDir };
}

function resolveSafeSubmissionPath(storageRelPath) {
  if (!storageRelPath || typeof storageRelPath !== 'string') return null;
  if (/^[/\\]|^[a-zA-Z]:/.test(storageRelPath) || storageRelPath.includes('..')) {
    return null;
  }
  const normalized = storageRelPath.replace(/\\/g, '/');
  if (!normalized || path.isAbsolute(normalized)) {
    return null;
  }
  const baseResolved = path.resolve(SUBMISSION_UPLOAD_DIR);
  const fullPath = path.resolve(baseResolved, normalized);
  if (fullPath !== baseResolved && !fullPath.startsWith(baseResolved + path.sep)) {
    return null;
  }
  return fullPath;
}

function safeUnlinkFile(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (err) {
    console.warn('[SubmissionFile] Không thể xóa tệp tạm:', err.message);
  }
}

function isAllowedExtension(ext, customAllowedList = null) {
  const cleanExt = String(ext || '').trim().toLowerCase();
  if (!cleanExt || !cleanExt.startsWith('.')) return false;
  if (BLOCKED_SUBMISSION_EXTENSIONS.has(cleanExt)) return false;
  if (!ALLOWED_SUBMISSION_EXTENSIONS.has(cleanExt)) return false;
  if (Array.isArray(customAllowedList) && customAllowedList.length > 0) {
    const normSet = new Set(
      customAllowedList
        .map((x) => {
          const s = String(x || '').trim().toLowerCase();
          return s ? (s.startsWith('.') ? s : `.${s}`) : '';
        })
        .filter(Boolean)
    );
    if (normSet.size > 0 && !normSet.has(cleanExt)) {
      return false;
    }
  }
  return true;
}

async function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

async function readHeadBytes(filePath, length = 16) {
  const fh = await fsp.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

function validateMagicBytes(ext, headBuf) {
  const e = String(ext || '').toLowerCase();
  if (!headBuf || headBuf.length === 0) {
    return { valid: false, code: 'EMPTY_FILE', message: 'Tệp rỗng (0 byte), không có dữ liệu bên trong!' };
  }
  // Chặn tệp thực thi PE (Windows .exe/.dll = 'MZ') hoặc ELF Linux ('\x7fELF') bị đổi đuôi giả mạo
  if (headBuf.length >= 2 && headBuf[0] === 0x4d && headBuf[1] === 0x5a) {
    return {
      valid: false,
      code: 'EXECUTABLE_SIGNATURE_BLOCKED',
      message: 'Phát hiện chữ ký tệp thực thi (.exe/.dll) bị đổi đuôi — hệ thống từ chối để bảo đảm an toàn!',
    };
  }
  if (headBuf.length >= 4 && headBuf[0] === 0x7f && headBuf[1] === 0x45 && headBuf[2] === 0x4c && headBuf[3] === 0x46) {
    return {
      valid: false,
      code: 'EXECUTABLE_SIGNATURE_BLOCKED',
      message: 'Phát hiện chữ ký tệp nhị phân thực thi ELF bị đổi đuôi — hệ thống từ chối!',
    };
  }

  if (e === '.pdf') {
    if (headBuf.subarray(0, 5).toString('ascii') !== '%PDF-') {
      return { valid: false, code: 'INVALID_FILE_SIGNATURE', message: 'Tệp .pdf không đúng cấu trúc PDF hợp lệ!' };
    }
  } else if (ZIP_OFFICE_EXTENSIONS.has(e)) {
    const isPkZip = headBuf.length >= 4 && headBuf[0] === 0x50 && headBuf[1] === 0x4b && (
      (headBuf[2] === 0x03 && headBuf[3] === 0x04) ||
      (headBuf[2] === 0x05 && headBuf[3] === 0x06) ||
      (headBuf[2] === 0x07 && headBuf[3] === 0x08)
    );
    if (!isPkZip) {
      return { valid: false, code: 'INVALID_FILE_SIGNATURE', message: `Tệp ${e} không đúng chữ ký định dạng nén ZIP/OOXML!` };
    }
  } else if (e === '.png') {
    const isPng = headBuf.length >= 8 &&
      headBuf[0] === 0x89 && headBuf[1] === 0x50 && headBuf[2] === 0x4e && headBuf[3] === 0x47;
    if (!isPng) {
      return { valid: false, code: 'INVALID_FILE_SIGNATURE', message: 'Tệp .png không đúng chữ ký hình ảnh PNG!' };
    }
  } else if (e === '.jpg' || e === '.jpeg') {
    const isJpg = headBuf.length >= 3 && headBuf[0] === 0xff && headBuf[1] === 0xd8 && headBuf[2] === 0xff;
    if (!isJpg) {
      return { valid: false, code: 'INVALID_FILE_SIGNATURE', message: 'Tệp .jpg/.jpeg không đúng chữ ký hình ảnh JPEG!' };
    }
  } else if (e === '.webp') {
    const isWebp = headBuf.length >= 12 &&
      headBuf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      headBuf.subarray(8, 12).toString('ascii') === 'WEBP';
    if (!isWebp) {
      return { valid: false, code: 'INVALID_FILE_SIGNATURE', message: 'Tệp .webp không đúng chữ ký hình ảnh WEBP!' };
    }
  } else if (e === '.gif') {
    const sig = headBuf.subarray(0, 6).toString('ascii');
    if (sig !== 'GIF87a' && sig !== 'GIF89a') {
      return { valid: false, code: 'INVALID_FILE_SIGNATURE', message: 'Tệp .gif không đúng chữ ký hình ảnh GIF!' };
    }
  } else if (e === '.bmp') {
    if (headBuf.length < 2 || headBuf[0] !== 0x42 || headBuf[1] !== 0x4d) {
      return { valid: false, code: 'INVALID_FILE_SIGNATURE', message: 'Tệp .bmp không đúng chữ ký hình ảnh BMP!' };
    }
  } else if (e === '.rar') {
    const isRar = headBuf.length >= 6 && headBuf.subarray(0, 4).toString('ascii') === 'Rar!';
    if (!isRar) {
      return { valid: false, code: 'INVALID_FILE_SIGNATURE', message: 'Tệp .rar không đúng chữ ký nén RAR!' };
    }
  } else if (e === '.7z') {
    const is7z = headBuf.length >= 6 &&
      headBuf[0] === 0x37 && headBuf[1] === 0x7a && headBuf[2] === 0xbc && headBuf[3] === 0xaf && headBuf[4] === 0x27 && headBuf[5] === 0x1c;
    if (!is7z) {
      return { valid: false, code: 'INVALID_FILE_SIGNATURE', message: 'Tệp .7z không đúng chữ ký nén 7-Zip!' };
    }
  }

  return { valid: true };
}

/**
 * Kiểm tra đồng bộ chữ ký Magic Bytes cho các tệp tải lên của giảng viên / thông báo / đề thi / media.
 * Chặn tuyệt đối PE/ELF giả mạo và kiểm định đúng chữ ký đầu tệp cho ảnh (.png/.jpg/.webp/.gif/.bmp), PDF, ZIP/OOXML.
 */
function validateUploadedFileMagicSync(filePath, originalName = '') {
  if (!filePath || !fs.existsSync(filePath)) {
    return { valid: true };
  }
  const ext = path.extname(String(originalName || filePath)).toLowerCase();
  const fd = fs.openSync(filePath, 'r');
  try {
    // Đọc tối đa 16KB đầu để chống vượt rào bằng comment padding >4KB (VD: <?xml ...><!-- 5KB --><svg>)
    const headBuf = Buffer.alloc(16384);
    const bytesRead = fs.readSync(fd, headBuf, 0, 16384, 0);
    const slice = headBuf.subarray(0, bytesRead);
    const magicCheck = validateMagicBytes(ext, slice);
    if (!magicCheck.valid) return magicCheck;

    // Kiểm tra chữ ký nhị phân chuẩn cho các định dạng Office cổ điển (.doc/.xls/.ppt) & audio (.mp3/.wav)
    if (['.doc', '.xls', '.ppt'].includes(ext)) {
      const isOle2 = slice.length >= 8 &&
        slice[0] === 0xd0 && slice[1] === 0xcf && slice[2] === 0x11 && slice[3] === 0xe0;
      const isRtf = ext === '.doc' && slice.subarray(0, 5).toString('ascii') === '{\\rtf';
      const isPkZip = slice.length >= 4 && slice[0] === 0x50 && slice[1] === 0x4b;
      if (!isOle2 && !isRtf && !isPkZip) {
        return {
          valid: false,
          code: 'INVALID_FILE_SIGNATURE',
          message: `Tệp ${ext} không đúng chữ ký định dạng Microsoft Office hợp lệ!`
        };
      }
    } else if (ext === '.mp3') {
      const isId3 = slice.length >= 3 && slice.subarray(0, 3).toString('ascii') === 'ID3';
      const isMpegFrame = slice.length >= 2 && slice[0] === 0xff && (slice[1] & 0xe0) === 0xe0;
      if (!isId3 && !isMpegFrame) {
        return {
          valid: false,
          code: 'INVALID_FILE_SIGNATURE',
          message: 'Tệp .mp3 không đúng chữ ký âm thanh MP3 hợp lệ!'
        };
      }
    } else if (ext === '.wav') {
      const isWav = slice.length >= 12 &&
        slice.subarray(0, 4).toString('ascii') === 'RIFF' &&
        slice.subarray(8, 12).toString('ascii') === 'WAVE';
      if (!isWav) {
        return {
          valid: false,
          code: 'INVALID_FILE_SIGNATURE',
          message: 'Tệp .wav không đúng chữ ký âm thanh WAV hợp lệ!'
        };
      }
    }

    // Chặn nội dung HTML/SVG/XML độc hại đội lốt tệp nhị phân/media/tài liệu/văn bản (quét toàn bộ tệp theo từng khối 64KB có gối đầu để chống vượt rào bằng padding >16KB)
    if (
      [
        '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp',
        '.mp3', '.wav', '.ogg', '.m4a',
        '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.zip', '.txt'
      ].includes(ext)
    ) {
      const htmlSvgPattern = /(?:<svg\b|<!doctype\s+html|<html\b|<script\b|on(?:load|error|click)\s*=)/i;
      const chunkSize = 65536;
      const overlap = 128;
      const maxScanBytes = 64 * 1024 * 1024; // Phủ toàn bộ trần Multer (50MB) chống vượt rào payload >10MB
      const scanBuf = Buffer.alloc(chunkSize);
      let pos = 0;
      let prevTail = '';
      while (pos < maxScanBytes) {
        const n = fs.readSync(fd, scanBuf, 0, chunkSize, pos);
        if (n <= 0) break;
        const textChunk = prevTail + scanBuf.subarray(0, n).toString('latin1');
        if (htmlSvgPattern.test(textChunk)) {
          return {
            valid: false,
            code: 'INVALID_FILE_SIGNATURE',
            message: `Phát hiện nội dung HTML/SVG giả mạo tệp ${ext} — hệ thống từ chối!`
          };
        }
        prevTail = textChunk.length > overlap ? textChunk.slice(-overlap) : textChunk;
        pos += n;
        if (n < chunkSize) break;
      }
    }
    return { valid: true };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Kiểm tra toàn diện nội dung tệp tải lên:
 * 1. Tệp 0 byte
 * 2. Magic Bytes (chặn .exe đổi đuôi, tệp giả định dạng, OLE2 Office, audio, và HTML/SVG đội lốt toàn tệp)
 * 3. Tệp mã nguồn/văn bản rỗng toàn khoảng trắng
 * 4. Tệp .zip: kiểm tra cấu trúc hỏng, rỗng (chỉ chứa thư mục hoặc rác __MACOSX),
 *    Zip Bomb (> 300MB giải nén hoặc > 5000 file), và phát hiện thư mục rác build (node_modules...)
 */
async function inspectUploadedSubmissionFile(filePath, ext, { rejectBuildJunkInZip = false } = {}) {
  const stat = await fsp.stat(filePath);
  if (!stat.size || stat.size <= 0) {
    return {
      ok: false,
      code: 'EMPTY_FILE',
      message: 'Tệp rỗng (0 byte), không có dữ liệu bài làm bên trong!',
    };
  }

  const normalizedExt = String(ext || '').toLowerCase();
  const sigCheck = validateUploadedFileMagicSync(filePath, `submission${normalizedExt}`);
  if (!sigCheck.valid) {
    return { ok: false, code: sigCheck.code, message: sigCheck.message };
  }

  const lowerExt = normalizedExt;

  if (TEXT_CONTENT_EXTENSIONS.has(lowerExt)) {
    const sampleSize = Math.min(stat.size, 65536);
    const fh = await fsp.open(filePath, 'r');
    let textSample = '';
    try {
      const buf = Buffer.alloc(sampleSize);
      const { bytesRead } = await fh.read(buf, 0, sampleSize, 0);
      textSample = buf.subarray(0, bytesRead).toString('utf8');
    } finally {
      await fh.close();
    }
    if (!textSample.replace(/^\uFEFF/, '').trim()) {
      return {
        ok: false,
        code: 'EMPTY_TEXT_CONTENT',
        message: 'Tệp mã nguồn / văn bản không chứa nội dung (toàn khoảng trắng hoặc rỗng)!',
      };
    }
  }

  let archiveSummary = null;
  const warnings = [];

  if (lowerExt === '.zip') {
    let zip;
    try {
      const rawBuf = await fsp.readFile(filePath);
      zip = await JSZip.loadAsync(rawBuf);
    } catch {
      return {
        ok: false,
        code: 'CORRUPT_ARCHIVE',
        message: 'Tệp .zip bị hỏng hoặc không đúng cấu trúc nén hợp lệ!',
      };
    }

    let validFileCount = 0;
    let totalEntries = 0;
    let totalUncompressedBytes = 0;
    const sampleFiles = [];
    const junkFoundSet = new Set();

    for (const [entryName, entry] of Object.entries(zip.files)) {
      totalEntries += 1;
      if (totalEntries > MAX_ZIP_ENTRIES) {
        return {
          ok: false,
          code: 'ARCHIVE_LIMIT_EXCEEDED',
          message: `Tệp .zip chứa quá nhiều mục (> ${MAX_ZIP_ENTRIES} tệp). Vui lòng loại bỏ thư mục thư viện (như node_modules, venv, .git) trước khi nén!`,
        };
      }

      const normEntry = String(entryName || '').replace(/\\/g, '/');
      if (
        normEntry.startsWith('/') ||
        /^[A-Za-z]:\//.test(normEntry) ||
        normEntry.includes('\0') ||
        normEntry.split('/').some((seg) => seg === '..')
      ) {
        return {
          ok: false,
          code: 'ZIP_PATH_TRAVERSAL',
          message: 'Tệp .zip chứa đường dẫn vượt cấp (../) hoặc đường dẫn tuyệt đối không an toàn!',
        };
      }
      if (typeof entry.unixPermissions === 'number' && (entry.unixPermissions & 0o170000) === 0o120000) {
        return {
          ok: false,
          code: 'ZIP_SYMLINK_BLOCKED',
          message: 'Tệp .zip chứa liên kết tượng trưng (symlink) không được phép nộp!',
        };
      }

      for (const jp of ZIP_BUILD_JUNK_PATTERNS) {
        if (jp.regex.test(normEntry)) {
          junkFoundSet.add(jp.name);
        }
      }

      if (entry.dir) continue;
      if (ZIP_IGNORED_PATTERNS.some((p) => p.test(normEntry))) continue;

      const uncompressed = Number(entry._data?.uncompressedSize || 0);
      totalUncompressedBytes += uncompressed;
      if (totalUncompressedBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
        return {
          ok: false,
          code: 'ARCHIVE_LIMIT_EXCEEDED',
          message: 'Tổng dung lượng sau giải nén của tệp .zip vượt quá giới hạn an toàn (300 MB). Vui lòng loại bỏ thư mục build/thư viện nặng!',
        };
      }

      validFileCount += 1;
      if (sampleFiles.length < 5) {
        sampleFiles.push(normEntry);
      }
    }

    if (validFileCount === 0) {
      return {
        ok: false,
        code: 'EMPTY_ARCHIVE',
        message: 'Tệp nén .zip đang rỗng (không có tệp bài làm hợp lệ nào bên trong)!',
      };
    }

    // Kiểm tra trường hợp mọi file bên trong đều 0 byte (nếu metadata nén có trường uncompressedSize)
    const hasUncompressedMeta = Object.values(zip.files).some(
      (entry) => !entry.dir && entry._data && typeof entry._data.uncompressedSize === 'number'
    );
    if (hasUncompressedMeta && totalUncompressedBytes <= 0) {
      return {
        ok: false,
        code: 'EMPTY_ARCHIVE',
        message: 'Tất cả tệp bên trong tệp nén .zip đều rỗng (0 byte)!',
      };
    }

    const junkDirs = Array.from(junkFoundSet);
    if (junkDirs.length > 0) {
      if (rejectBuildJunkInZip) {
        return {
          ok: false,
          code: 'ZIP_CONTAINS_BUILD_JUNK',
          message: `Tệp .zip chứa thư mục thư viện/build không cần thiết (${junkDirs.join(', ')}). Vui lòng xóa trước khi nén nộp bài!`,
        };
      }
      warnings.push(
        `Lưu ý: Tệp .zip có chứa thư mục nặng (${junkDirs.join(', ')}). Khuyến nghị xóa trước khi nén để tải nhanh hơn.`
      );
    }

    archiveSummary = {
      fileCount: validFileCount,
      totalUncompressedBytes,
      sampleFiles,
      junkDirsDetected: junkDirs,
    };
  }

  return {
    ok: true,
    size: stat.size,
    archiveSummary,
    warnings,
  };
}

/**
 * Kiểm tra quy tắc đặt tên tệp (nếu đề/ca thi có quy định).
 * Hỗ trợ:
 * - NONE: Không ràng buộc
 * - STARTS_WITH_MSSV: Bắt buộc bắt đầu bằng đúng MSSV của thí sinh đang thi (chặn nộp nhầm file của bạn khác)
 * - MSSV_UNDERSCORE: <MSSV>_<noi_dung>.<ext> (không dấu, không khoảng trắng)
 * - CUSTOM_REGEX: Biểu thức chính quy do giảng viên nhập (hỗ trợ placeholder {MSSV})
 */
/**
 * Kiểm định biểu thức chính quy tùy chỉnh (CUSTOM_REGEX) chống ReDoS (Catastrophic Backtracking).
 * Chặn các mẫu star-height > 1 (VD: ^([a-zA-Z0-9]+)+!$, (a*)*, ([a-z]+){2,}),
 * backreference (\1), lookaround có lặp, và nhánh alternation lặp chồng lấn.
 */
function validateSafeCustomRegex(rawPattern) {
  const pattern = String(rawPattern || '').trim();
  if (!pattern) return { safe: true };
  if (pattern.length > 120) {
    return {
      safe: false,
      code: 'UNSAFE_CUSTOM_REGEX',
      reason: 'Biểu thức chính quy quá dài (tối đa 120 ký tự).',
    };
  }

  try {
    // Kiểm tra cú pháp RegExp trước (thay placeholder {MSSV} bằng mẫu chữ số hợp lệ)
    const testSyntax = pattern.replace(/\{MSSV\}/gi, 'SV001');
    // eslint-disable-next-line no-new
    new RegExp(testSyntax);
  } catch {
    return {
      safe: false,
      code: 'UNSAFE_CUSTOM_REGEX',
      reason: 'Biểu thức chính quy sai cú pháp.',
    };
  }

  const normalized = pattern.replace(/\{MSSV\}/gi, 'SV001');

  // Chặn backreference (\1..\9, \k<...>) và lookaround chứa bộ lặp
  if (/\\(?:[1-9]|k<[^>]+>)/.test(normalized)) {
    return {
      safe: false,
      code: 'UNSAFE_CUSTOM_REGEX',
      reason: 'Không cho phép dùng backreference trong quy tắc tên tệp.',
    };
  }
  if (/\(\?(?:=|!|<=|<!)[^)]*[+*{]/.test(normalized)) {
    return {
      safe: false,
      code: 'UNSAFE_CUSTOM_REGEX',
      reason: 'Không cho phép bộ lặp bên trong lookahead/lookbehind.',
    };
  }

  // Kiểm tra star-height > 1 (nhóm có lặp lồng trong nhóm lặp) và alternation lặp nguy hiểm
  const stack = [{ hasInnerQuantifier: false, hasAlternation: false, branchStartIdx: 0, branches: [] }];
  let inCharClass = false;

  const parseQuantifierAt = (str, idx) => {
    const ch = str[idx];
    if (ch === '+' || ch === '*') {
      const next = str[idx + 1] === '?' ? idx + 2 : idx + 1;
      return { isRepeating: true, endIdx: next };
    }
    if (ch === '?') {
      const next = str[idx + 1] === '?' ? idx + 2 : idx + 1;
      return { isRepeating: false, endIdx: next };
    }
    if (ch === '{') {
      const m = str.slice(idx).match(/^\{(\d+)(?:,(\d*))?\}\??/);
      if (m) {
        const min = Number(m[1]);
        const max = m[2] === undefined ? min : m[2] === '' ? Infinity : Number(m[2]);
        return { isRepeating: max > 1, endIdx: idx + m[0].length };
      }
    }
    return null;
  };

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (inCharClass) {
      if (ch === ']') inCharClass = false;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      continue;
    }
    if (ch === '(') {
      stack.push({ hasInnerQuantifier: false, hasAlternation: false, branchStartIdx: i + 1, branches: [] });
      continue;
    }
    if (ch === '|') {
      const top = stack[stack.length - 1];
      top.hasAlternation = true;
      top.branches.push(normalized.slice(top.branchStartIdx, i));
      top.branchStartIdx = i + 1;
      continue;
    }
    if (ch === ')') {
      if (stack.length <= 1) continue;
      const group = stack.pop();
      group.branches.push(normalized.slice(group.branchStartIdx, i));
      const quant = parseQuantifierAt(normalized, i + 1);
      if (quant && quant.isRepeating) {
        if (group.hasInnerQuantifier) {
          return {
            safe: false,
            code: 'UNSAFE_CUSTOM_REGEX',
            reason: 'Biểu thức chính quy chứa bộ lặp lồng nhau (nguy cơ treo máy chủ ReDoS)!',
          };
        }
        if (group.hasAlternation) {
          const hasRiskyBranch =
            group.branches.some((b) => /[+*?{]|\\[wdsWDS]|\./.test(b)) ||
            group.branches.some((a, ai) =>
              group.branches.some((b, bi) => ai !== bi && a && b && (b.startsWith(a) || a.startsWith(b)))
            );
          if (hasRiskyBranch) {
            return {
              safe: false,
              code: 'UNSAFE_CUSTOM_REGEX',
              reason: 'Biểu thức chính quy chứa nhánh lặp chồng lấn (nguy cơ ReDoS)!',
            };
          }
        }
        stack[stack.length - 1].hasInnerQuantifier = true;
        i = quant.endIdx - 1;
      } else if (group.hasInnerQuantifier) {
        stack[stack.length - 1].hasInnerQuantifier = true;
      }
      continue;
    }

    const quant = parseQuantifierAt(normalized, i);
    if (quant && quant.isRepeating) {
      stack[stack.length - 1].hasInnerQuantifier = true;
      i = quant.endIdx - 1;
    }
  }

  // Chặn 2 wildcard lặp liền nhau không có dấu phân cách (VD: .*.*, .+.+)
  if (/(?:\.\*|\.\+){2,}/.test(normalized)) {
    return {
      safe: false,
      code: 'UNSAFE_CUSTOM_REGEX',
      reason: 'Biểu thức chính quy chứa wildcard lặp liền kề (nguy cơ ReDoS)!',
    };
  }

  return { safe: true };
}

function validateFilenameRule({ originalName, studentCode = '', filenameRule = 'NONE', customFilenameRegex = '' }) {
  const rule = String(filenameRule || 'NONE').trim().toUpperCase();
  const rawOriginalName = String(originalName || '');
  const baseName = path.basename(rawOriginalName, path.extname(rawOriginalName));
  const cleanMssv = String(studentCode || '').trim();

  if (!rule || rule === 'NONE') {
    return { matched: true, rule: 'NONE', expectedHint: '' };
  }

  if (rule === 'STARTS_WITH_MSSV') {
    if (!cleanMssv) {
      return { matched: true, rule, expectedHint: 'Bắt đầu bằng MSSV của bạn' };
    }
    const matched = baseName.toLowerCase().startsWith(cleanMssv.toLowerCase());
    return {
      matched,
      rule,
      expectedHint: `Tên tệp phải bắt đầu bằng MSSV "${cleanMssv}" (VD: ${cleanMssv}_BaiThi.zip)`,
    };
  }

  if (rule === 'MSSV_UNDERSCORE') {
    const escapedMssv = cleanMssv.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = cleanMssv
      ? new RegExp(`^${escapedMssv}_[A-Za-z0-9_-]{2,}$`, 'i')
      : /^[A-Za-z0-9]+_[A-Za-z0-9_-]{2,}$/;
    const matched = pattern.test(baseName);
    return {
      matched,
      rule,
      expectedHint: `Định dạng quy định: ${cleanMssv || 'MSSV'}_HoTenKhongDau_BaiThi (không dấu, không khoảng trắng)`,
    };
  }

  if (rule === 'CUSTOM_REGEX' && customFilenameRegex) {
    const safety = validateSafeCustomRegex(customFilenameRegex);
    if (!safety.safe) {
      return {
        matched: false,
        unsafeRegex: true,
        rule,
        expectedHint: `Quy tắc tên tệp tùy chỉnh không an toàn (ReDoS): ${safety.reason}`,
      };
    }
    if (baseName.length > 160 || rawOriginalName.length > 200) {
      return {
        matched: false,
        rule,
        expectedHint: 'Tên tệp quá dài (tối đa 160 ký tự) để đối chiếu mẫu quy định.',
      };
    }
    try {
      const escapedMssv = cleanMssv.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const compiledStr = String(customFilenameRegex).replace(/\{MSSV\}/gi, escapedMssv);
      const regex = new RegExp(compiledStr);
      const matched = regex.test(baseName) || regex.test(rawOriginalName);
      return {
        matched,
        rule,
        expectedHint: `Tên tệp phải khớp mẫu quy định: ${customFilenameRegex}`,
      };
    } catch {
      return { matched: false, unsafeRegex: true, rule, expectedHint: 'Biểu thức quy tắc tên tệp không hợp lệ.' };
    }
  }

  return { matched: true, rule, expectedHint: '' };
}

const WHOLE_EXAM_FILE_KEY = '__WHOLE_EXAM__';
const MAX_WHOLE_EXAM_FILES = 5;

/**
 * Chuẩn hóa bản ghi tệp chung (__WHOLE_EXAM__) về danh sách tệp thống nhất
 * (tương thích ngược cả bản ghi cũ 1 tệp lẫn bản ghi mới nhiều tệp rời kiểu Google Classroom).
 */
function normalizeWholeExamFiles(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
  if (Array.isArray(entry.files)) {
    return entry.files.filter(
      (f) => f && typeof f === 'object' && (f.storageName || f.fileUrl || f.fileName)
    );
  }
  if (entry.storageName || entry.fileUrl || entry.fileName) {
    return [
      {
        fileId: entry.fileId || 'f_legacy_1',
        storageName: entry.storageName,
        fileUrl: entry.fileUrl,
        fileName: entry.fileName,
        blindFileName: entry.blindFileName,
        fileExt: entry.fileExt || path.extname(String(entry.fileName || '')).toLowerCase(),
        fileSize: entry.fileSize,
        mimeType: entry.mimeType,
        sha256: entry.sha256,
        filenameRuleMatched: entry.filenameRuleMatched,
        filenameRuleHint: entry.filenameRuleHint,
        archiveSummary: entry.archiveSummary || null,
        uploadedAt: entry.uploadedAt || entry.scannedAt,
        scannedAt: entry.scannedAt || entry.uploadedAt,
      },
    ];
  }
  return [];
}

/**
 * Tạo tên tệp ẩn danh theo Mã phách (RULE-SEC-02).
 * VD: blindCode = "PHACH_9A2F81", questionStt = 1, ext = ".zip" -> "PHACH_9A2F81_Cau1.zip"
 * Hoặc nếu isWholeExam = true -> "PHACH_9A2F81_BaiLamChung.zip" (hoặc "_Tep1.sql" khi nộp nhiều tệp)
 */
function buildBlindFileName({ blindCode = 'PHACH', questionStt = 1, ext = '', isWholeExam = false, fileIndex = 0 }) {
  const cleanBlind = sanitizePathSegment(blindCode, 'PHACH');
  const prefix = cleanBlind.toUpperCase().startsWith('PHACH') ? cleanBlind : `PHACH_${cleanBlind}`;
  const cleanExt = String(ext || '').trim().toLowerCase();
  if (isWholeExam) {
    if (Number(fileIndex) > 0) {
      return `${prefix}_Tep${Number(fileIndex)}${cleanExt}`;
    }
    return `${prefix}_BaiLamChung${cleanExt}`;
  }
  return `${prefix}_Cau${Number(questionStt) || 1}${cleanExt}`;
}

/**
 * Che danh tính tên tệp khi Giảng viên đang chấm rọc phách (RULE-SEC-02).
 * Chỉ để lộ fileName gốc cho chính thí sinh sở hữu hoặc sau khi ca thi APPROVED/PUBLISHED.
 */
function maskSubmissionAnswerForRole(answerVal, { isIdentityRevealed = false, blindCode = 'PHACH', questionStt = 1, isOwnerStudent = false, isWholeExam = false } = {}) {
  if (!answerVal || typeof answerVal !== 'object' || Array.isArray(answerVal)) {
    return answerVal;
  }

  // Trường hợp nộp nhiều tệp chung (WHOLE_EXAM files[])
  if (isWholeExam || Array.isArray(answerVal.files)) {
    const rawFiles = normalizeWholeExamFiles(answerVal);
    if (rawFiles.length === 0) return answerVal;
    const maskedFiles = rawFiles.map((f, idx) => {
      const fExt = f.fileExt || path.extname(String(f.fileName || '')) || '';
      const fBlind =
        f.blindFileName ||
        buildBlindFileName({
          blindCode,
          questionStt: 0,
          ext: fExt,
          isWholeExam: true,
          fileIndex: rawFiles.length > 1 ? idx + 1 : 0,
        });
      if (isOwnerStudent || isIdentityRevealed) {
        return { ...f, blindFileName: fBlind, isFilenameMasked: false };
      }
      return {
        ...f,
        fileName: fBlind,
        blindFileName: fBlind,
        originalFileName: undefined,
        isFilenameMasked: true,
      };
    });
    const first = maskedFiles[0];
    return {
      ...answerVal,
      isWholeExam: true,
      files: maskedFiles,
      fileUrl: first.fileUrl,
      fileName: first.fileName,
      blindFileName: first.blindFileName,
      fileExt: first.fileExt,
      fileSize: first.fileSize,
      sha256: first.sha256,
      archiveSummary: first.archiveSummary || null,
      filenameRuleMatched: maskedFiles.every((f) => f.filenameRuleMatched !== false),
      originalFileName: undefined,
      isFilenameMasked: !(isOwnerStudent || isIdentityRevealed),
    };
  }

  const hasFile = Boolean(answerVal.storageName || answerVal.fileUrl || answerVal.fileName);
  if (!hasFile) return answerVal;

  const ext = answerVal.fileExt || path.extname(String(answerVal.fileName || '')) || '';
  const blindFileName = answerVal.blindFileName || buildBlindFileName({ blindCode, questionStt, ext, isWholeExam });

  if (isOwnerStudent || isIdentityRevealed) {
    return {
      ...answerVal,
      blindFileName,
      isFilenameMasked: false,
    };
  }

  // Đang chấm rọc phách: ẩn hoàn toàn fileName gốc của thí sinh (tránh lộ MSSV/Họ tên)
  return {
    ...answerVal,
    fileName: blindFileName,
    blindFileName,
    originalFileName: undefined,
    isFilenameMasked: true,
  };
}

/**
 * Pre-Upload Disk Guard: kiểm tra dung lượng trống thực tế của ổ đĩa chứa thư mục bài nộp
 * bằng fs.promises.statfs (Node 18+/24) để chặn sớm HTTP 507 trước khi ghi tràn đĩa.
 */
async function checkDiskCapacity(incomingBytes = 0, { minFreeDiskMB = MIN_FREE_DISK_MB } = {}) {
  ensureSubmissionDir();
  try {
    if (typeof fsp.statfs !== 'function') {
      return { ok: true, supported: false };
    }
    const stats = await fsp.statfs(SUBMISSION_UPLOAD_DIR);
    const blockSize = Number(stats.bsize || 4096);
    const totalBytes = Number(stats.blocks || 0) * blockSize;
    const freeBytes = Number(stats.bavail ?? stats.bfree ?? 0) * blockSize;
    const minReserveBytes = Math.max(64, Number(minFreeDiskMB || MIN_FREE_DISK_MB)) * 1024 * 1024;
    const projectedFreeBytes = freeBytes - Math.max(0, Number(incomingBytes) || 0);
    const ok = projectedFreeBytes >= minReserveBytes;

    return {
      ok,
      supported: true,
      totalBytes,
      freeBytes,
      freeMB: Math.round(freeBytes / (1024 * 1024)),
      totalMB: Math.round(totalBytes / (1024 * 1024)),
      minFreeDiskMB: Math.round(minReserveBytes / (1024 * 1024)),
      usagePercent: totalBytes > 0 ? Math.round(((totalBytes - freeBytes) / totalBytes) * 1000) / 10 : 0,
    };
  } catch (err) {
    console.warn('[DiskGuard] Không thể đọc statfs:', err.message);
    return { ok: true, supported: false, error: err.message };
  }
}

async function computeDirectoryStats(dirPath) {
  let fileCount = 0;
  let totalBytes = 0;
  if (!fs.existsSync(dirPath)) return { fileCount, totalBytes };

  const walk = async (cur) => {
    const entries = await fsp.readdir(cur, { withFileTypes: true });
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        await walk(full);
      } else if (ent.isFile()) {
        const st = await fsp.stat(full);
        fileCount += 1;
        totalBytes += st.size;
      }
    }
  };
  await walk(dirPath);
  return { fileCount, totalBytes };
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Ánh xạ tên phần mềm thực hành phổ biến sang executable chuẩn Windows cho Safe Exam Browser (.seb)
 */
const COMMON_APP_EXECUTABLES = {
  'vs code': { executable: 'Code.exe', title: 'Visual Studio Code' },
  'visual studio code': { executable: 'Code.exe', title: 'Visual Studio Code' },
  'visual studio': { executable: 'devenv.exe', title: 'Microsoft Visual Studio' },
  'visual paradigm': { executable: 'Visual Paradigm.exe', title: 'Visual Paradigm' },
  'microsoft word': { executable: 'WINWORD.EXE', title: 'Microsoft Word' },
  'word': { executable: 'WINWORD.EXE', title: 'Microsoft Word' },
  'microsoft excel': { executable: 'EXCEL.EXE', title: 'Microsoft Excel' },
  'excel': { executable: 'EXCEL.EXE', title: 'Microsoft Excel' },
  'mysql workbench': { executable: 'MySQLWorkbench.exe', title: 'MySQL Workbench' },
  'ssms': { executable: 'Ssms.exe', title: 'SQL Server Management Studio' },
  'postman': { executable: 'Postman.exe', title: 'Postman' },
  'pycharm': { executable: 'pycharm64.exe', title: 'PyCharm' },
  'intellij': { executable: 'idea64.exe', title: 'IntelliJ IDEA' },
  'dev-c++': { executable: 'devcpp.exe', title: 'Dev-C++' },
  'code::blocks': { executable: 'codeblocks.exe', title: 'Code::Blocks' },
  // Ứng dụng chat / AI / điều khiển từ xa / quay màn hình / trình duyệt thường bị cấm
  'zalo': { executable: 'Zalo.exe', title: 'Zalo' },
  'discord': { executable: 'Discord.exe', title: 'Discord' },
  'telegram': { executable: 'Telegram.exe', title: 'Telegram' },
  'messenger': { executable: 'Messenger.exe', title: 'Messenger' },
  'microsoft teams': { executable: 'ms-teams.exe', title: 'Microsoft Teams' },
  'teams': { executable: 'ms-teams.exe', title: 'Microsoft Teams' },
  'skype': { executable: 'Skype.exe', title: 'Skype' },
  'chatgpt': { executable: 'ChatGPT.exe', title: 'ChatGPT Desktop' },
  'anydesk': { executable: 'AnyDesk.exe', title: 'AnyDesk' },
  'teamviewer': { executable: 'TeamViewer.exe', title: 'TeamViewer' },
  'ultraviewer': { executable: 'UltraViewer_Desktop.exe', title: 'UltraViewer' },
  'rustdesk': { executable: 'rustdesk.exe', title: 'RustDesk' },
  'obs': { executable: 'obs64.exe', title: 'OBS Studio' },
  'obs studio': { executable: 'obs64.exe', title: 'OBS Studio' },
  'chrome': { executable: 'chrome.exe', title: 'Google Chrome' },
  'google chrome': { executable: 'chrome.exe', title: 'Google Chrome' },
  'edge': { executable: 'msedge.exe', title: 'Microsoft Edge' },
  'microsoft edge': { executable: 'msedge.exe', title: 'Microsoft Edge' },
  'firefox': { executable: 'firefox.exe', title: 'Mozilla Firefox' },
  'coc coc': { executable: 'browser.exe', title: 'Cốc Cốc' },
  'cốc cốc': { executable: 'browser.exe', title: 'Cốc Cốc' },
  'snipping tool': { executable: 'SnippingTool.exe', title: 'Snipping Tool' },
};

/**
 * Sinh tệp cấu hình Safe Exam Browser (.seb / plist XML) từ chính cấu hình
 * allowedExternalApps, prohibitedExternalApps và allowedWebDomains của ca thi.
 */
function buildSebConfigXml({
  examUrl,
  sessionCode,
  allowedExternalApps = [],
  prohibitedExternalApps = [],
  allowedWebDomains = [],
}) {
  const safeApps = Array.isArray(allowedExternalApps) ? allowedExternalApps.filter(Boolean) : [];
  const safeProhibited = Array.isArray(prohibitedExternalApps) ? prohibitedExternalApps.filter(Boolean) : [];
  const safeDomains = Array.isArray(allowedWebDomains) ? allowedWebDomains.filter(Boolean) : [];

  const permittedProcessesXml = safeApps
    .map((rawApp) => {
      const label = String(rawApp).trim();
      const mapped = COMMON_APP_EXECUTABLES[label.toLowerCase()];
      const exe = mapped ? mapped.executable : (label.toLowerCase().endsWith('.exe') ? label : `${label}.exe`);
      const title = mapped ? mapped.title : label;
      return `      <dict>
        <key>active</key><true/>
        <key>allowUserToChooseApp</key><false/>
        <key>autostart</key><false/>
        <key>executable</key><string>${escapeXml(exe)}</string>
        <key>iconInTaskbar</key><true/>
        <key>os</key><integer>1</integer>
        <key>strongKill</key><false/>
        <key>title</key><string>${escapeXml(title)}</string>
      </dict>`;
    })
    .join('\n');

  const prohibitedProcessesXml = safeProhibited
    .map((rawApp) => {
      const label = String(rawApp).trim();
      const mapped = COMMON_APP_EXECUTABLES[label.toLowerCase()];
      const exe = mapped ? mapped.executable : (label.toLowerCase().endsWith('.exe') ? label : `${label}.exe`);
      const title = mapped ? mapped.title : label;
      return `      <dict>
        <key>active</key><true/>
        <key>currentUser</key><true/>
        <key>executable</key><string>${escapeXml(exe)}</string>
        <key>os</key><integer>1</integer>
        <key>strongKill</key><true/>
        <key>title</key><string>${escapeXml(title)}</string>
        <key>windowHandlingProcess</key><string></string>
      </dict>`;
    })
    .join('\n');

  const urlFilterRulesXml = [
    // Luôn cho phép origin của hệ thống thi ExamGuard
    `      <dict>
        <key>action</key><integer>1</integer>
        <key>active</key><true/>
        <key>expression</key><string>${escapeXml(examUrl)}*</string>
        <key>regex</key><false/>
      </dict>`,
    ...safeDomains.map((dom) => {
      const cleanDom = String(dom).trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
      return `      <dict>
        <key>action</key><integer>1</integer>
        <key>active</key><true/>
        <key>expression</key><string>*://${escapeXml(cleanDom)}/*</string>
        <key>regex</key><false/>
      </dict>`;
    }),
  ].join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>startURL</key>
    <string>${escapeXml(examUrl)}</string>
    <key>sebConfigPurpose</key>
    <integer>0</integer>
    <key>examSessionClearCookiesOnEnd</key>
    <true/>
    <key>allowQuit</key>
    <false/>
    <key>enableRightMouse</key>
    <false/>
    <key>allowVirtualMachine</key>
    <false/>
    <key>browserWindowAllowReload</key>
    <true/>
    <key>allowUpload</key>
    <true/>
    <key>allowDownUploads</key>
    <true/>
    <key>URLFilterEnable</key>
    <true/>
    <key>URLFilterEnableContentFilter</key>
    <false/>
    <key>URLFilterRules</key>
    <array>
${urlFilterRulesXml}
    </array>
    <key>showTaskBar</key>
    <true/>
    <key>allowSwitchToApplications</key>
    <${safeApps.length > 0 ? 'true' : 'false'}/>
    <key>permittedProcesses</key>
    <array>
${permittedProcessesXml}
    </array>
    <key>prohibitedProcesses</key>
    <array>
${prohibitedProcessesXml}
    </array>
    <key>examGuardSessionCode</key>
    <string>${escapeXml(sessionCode || 'EXAM')}</string>
  </dict>
</plist>
`;
}

module.exports = {
  SUBMISSION_UPLOAD_DIR,
  WHOLE_EXAM_FILE_KEY,
  MAX_WHOLE_EXAM_FILES,
  normalizeWholeExamFiles,
  SYSTEM_MAX_FILE_MB,
  SYSTEM_MAX_FILE_BYTES,
  MIN_FREE_DISK_MB,
  ALLOWED_SUBMISSION_EXTENSIONS,
  BLOCKED_SUBMISSION_EXTENSIONS,
  IMAGE_EXTENSIONS,
  ensureSubmissionDir,
  getSessionSubmissionSubdir,
  resolveSafeSubmissionPath,
  safeUnlinkFile,
  isAllowedExtension,
  computeFileSha256,
  validateMagicBytes,
  validateUploadedFileMagicSync,
  inspectUploadedSubmissionFile,
  validateSafeCustomRegex,
  validateFilenameRule,
  buildBlindFileName,
  maskSubmissionAnswerForRole,
  checkDiskCapacity,
  computeDirectoryStats,
  withInspectionConcurrencyGuard,
  buildSebConfigXml,
  COMMON_APP_EXECUTABLES,
};
