/**
 * Parser for candidate student lists uploaded via Excel (.xlsx/.xls), CSV (.csv), or TXT (.txt).
 */

const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { parseSeatKey } = require('./examSessionSchedule.helper');

function normalizeHeader(raw) {
  return String(raw || '')
    .replace(/^\uFEFF/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const HEADER_FIELD_MAP = new Map([
  ['mssv', 'studentCode'],
  ['masv', 'studentCode'],
  ['ma sv', 'studentCode'],
  ['ma sinh vien', 'studentCode'],
  ['ma so sinh vien', 'studentCode'],
  ['ma hoc vien', 'studentCode'],
  ['studentcode', 'studentCode'],
  ['student code', 'studentCode'],
  ['student id', 'studentCode'],
  ['studentid', 'studentCode'],

  ['email', 'email'],
  ['mail', 'email'],
  ['e mail', 'email'],
  ['dia chi email', 'email'],

  ['ho ten', 'fullName'],
  ['ho va ten', 'fullName'],
  ['fullname', 'fullName'],
  ['full name', 'fullName'],
  ['ten', 'fullName'],
  ['name', 'fullName'],
  ['sinh vien', 'fullName'],
  ['thi sinh', 'fullName'],

  ['sbd', 'candidateCode'],
  ['so bao danh', 'candidateCode'],
  ['candidatecode', 'candidateCode'],
  ['candidate code', 'candidateCode'],

  ['hang', 'seatRow'],
  ['day', 'seatRow'],
  ['row', 'seatRow'],
  ['seatrow', 'seatRow'],
  ['seat row', 'seatRow'],

  ['cot', 'seatCol'],
  ['col', 'seatCol'],
  ['seatcol', 'seatCol'],
  ['seat col', 'seatCol'],

  ['ban', 'seat'],
  ['ghe', 'seat'],
  ['vi tri', 'seat'],
  ['vi tri ban', 'seat'],
  ['vi tri ghe', 'seat'],
  ['cho ngoi', 'seat'],
  ['seat', 'seat'],
]);

function mapColumnRole(headerCell) {
  const norm = normalizeHeader(headerCell);
  if (!norm) return null;
  if (HEADER_FIELD_MAP.has(norm)) return HEADER_FIELD_MAP.get(norm);
  // Prefix / substring fallbacks
  if (norm.includes('mssv') || norm.includes('ma sv') || norm.includes('ma sinh vien') || norm === 'code') return 'studentCode';
  if (norm.includes('email')) return 'email';
  if (norm.includes('so bao danh') || norm === 'sbd') return 'candidateCode';
  if (norm.includes('ho ten') || norm.includes('ho va ten')) return 'fullName';
  if (norm.includes('vi tri') || norm.includes('cho ngoi')) return 'seat';
  return null;
}

function isLikelyHeaderRow(cells) {
  let recognized = 0;
  for (const c of cells) {
    if (mapColumnRole(c)) recognized++;
  }
  return recognized >= 1;
}

function parseRowsToEntries(rawRows) {
  const rows = (rawRows || [])
    .map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '').trim()) : []))
    .filter((r) => r.some((cell) => cell.length > 0));

  if (rows.length === 0) {
    return {
      isValid: false,
      errorCode: 'EMPTY_OR_INVALID_STUDENT_FILE',
      errorMessage: 'Tệp tải lên trống hoặc không có dữ liệu sinh viên.',
      entries: [],
      duplicatesInFile: [],
      totalDataRows: 0,
    };
  }

  let startIndex = 0;
  const colIndexMap = {};
  if (isLikelyHeaderRow(rows[0])) {
    rows[0].forEach((cell, idx) => {
      const role = mapColumnRole(cell);
      if (role && colIndexMap[role] === undefined) {
        colIndexMap[role] = idx;
      }
    });
    startIndex = 1;
  }

  const hasExplicitStudentOrEmailCol =
    colIndexMap.studentCode !== undefined || colIndexMap.email !== undefined;

  // Nếu hàng đầu được nhận diện là tiêu đề nhưng thiếu hoàn toàn cột MSSV và Email
  if (startIndex === 1 && !hasExplicitStudentOrEmailCol) {
    return {
      isValid: false,
      errorCode: 'MISSING_STUDENT_IDENTIFIER_COLUMNS',
      errorMessage:
        'Tệp danh sách thiếu cột định danh bắt buộc (MSSV hoặc Email). Vui lòng kiểm tra tiêu đề cột hoặc tải tệp mẫu.',
      entries: [],
      duplicatesInFile: [],
      totalDataRows: Math.max(0, rows.length - 1),
    };
  }

  // Nếu tệp có từ 2 cột trở lên nhưng hàng đầu không phải tiêu đề nhận diện được
  // VÀ toàn bộ các ô không chứa chữ số hoặc ký tự '@' (VD: Foo,Bar) -> từ chối lược đồ lạ
  if (startIndex === 0) {
    const firstNonEmpty = rows[0].filter(Boolean);
    if (
      firstNonEmpty.length >= 2 &&
      firstNonEmpty.every((cell) => !/\d/.test(cell) && !cell.includes('@'))
    ) {
      return {
        isValid: false,
        errorCode: 'MISSING_STUDENT_IDENTIFIER_COLUMNS',
        errorMessage:
          'Tệp danh sách không đúng định dạng cột bắt buộc (cần cột MSSV hoặc Email). Vui lòng kiểm tra tiêu đề cột hoặc tải tệp mẫu.',
        entries: [],
        duplicatesInFile: [],
        totalDataRows: Math.max(0, rows.length - 1),
      };
    }
  }

  const entries = [];
  const duplicatesInFile = [];
  const seenKeys = new Set();

  for (let i = startIndex; i < rows.length; i++) {
    const r = rows[i];
    const rowNumber = i + 1; // 1-indexed matching spreadsheet row

    let studentCode = '';
    let email = '';
    let fullName = '';
    let candidateCode = '';
    let seatRow = null;
    let seatCol = null;

    if (hasExplicitStudentOrEmailCol) {
      studentCode = colIndexMap.studentCode !== undefined ? String(r[colIndexMap.studentCode] || '').trim() : '';
      email = colIndexMap.email !== undefined ? String(r[colIndexMap.email] || '').trim().toLowerCase() : '';
      fullName = colIndexMap.fullName !== undefined ? String(r[colIndexMap.fullName] || '').trim() : '';
      candidateCode = colIndexMap.candidateCode !== undefined ? String(r[colIndexMap.candidateCode] || '').trim().toUpperCase() : '';

      if (colIndexMap.seatRow !== undefined && r[colIndexMap.seatRow]) {
        const parsedR = Number(r[colIndexMap.seatRow]);
        if (Number.isInteger(parsedR) && parsedR > 0) seatRow = parsedR;
      }
      if (colIndexMap.seatCol !== undefined && r[colIndexMap.seatCol]) {
        const parsedC = Number(r[colIndexMap.seatCol]);
        if (Number.isInteger(parsedC) && parsedC > 0) seatCol = parsedC;
      }
      if ((!seatRow || !seatCol) && colIndexMap.seat !== undefined && r[colIndexMap.seat]) {
        const key = parseSeatKey(r[colIndexMap.seat]);
        if (key) {
          const [sr, sc] = key.split('-').map(Number);
          seatRow = sr;
          seatCol = sc;
        }
      }
    } else {
      // Headerless fallback: detect email vs studentCode in first non-empty tokens
      const nonEmpty = r.filter(Boolean);
      for (const token of nonEmpty) {
        if (!email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(token)) {
          email = token.toLowerCase();
        } else if (!studentCode && /^[a-zA-Z0-9._-]{3,32}$/.test(token)) {
          studentCode = token;
        } else if (!fullName && token.length >= 2) {
          fullName = token;
        }
      }
    }

    if (!studentCode && !email) continue;

    const dedupKey = studentCode ? `code:${studentCode.toUpperCase()}` : `email:${email}`;
    if (seenKeys.has(dedupKey)) {
      duplicatesInFile.push({
        rowNumber,
        studentCode,
        email,
        fullName,
      });
      continue;
    }
    seenKeys.add(dedupKey);

    entries.push({
      rowNumber,
      studentCode,
      email,
      fullName,
      candidateCode,
      seatRow,
      seatCol,
    });
  }

  if (entries.length === 0) {
    return {
      isValid: false,
      errorCode: 'EMPTY_OR_INVALID_STUDENT_FILE',
      errorMessage: 'Không tìm thấy dòng dữ liệu nào có MSSV hoặc Email hợp lệ trong tệp. Vui lòng kiểm tra tên cột (MSSV, Email, Họ tên, SBD, Vị trí bàn) hoặc tải tệp mẫu.',
      entries: [],
      duplicatesInFile,
      totalDataRows: Math.max(0, rows.length - startIndex),
    };
  }

  return {
    isValid: true,
    errorCode: null,
    errorMessage: null,
    entries,
    duplicatesInFile,
    totalDataRows: entries.length + duplicatesInFile.length,
  };
}

function parseStudentListFile(filePath, originalName = '') {
  if (!filePath || !fs.existsSync(filePath)) {
    return {
      isValid: false,
      errorCode: 'FILE_NOT_FOUND',
      errorMessage: 'Không tìm thấy tệp tải lên trên máy chủ.',
      entries: [],
      duplicatesInFile: [],
      totalDataRows: 0,
    };
  }

  const ext = path.extname(originalName || filePath).toLowerCase();
  if (!['.xlsx', '.xls', '.csv', '.txt'].includes(ext)) {
    return {
      isValid: false,
      errorCode: 'INVALID_FILE_TYPE',
      errorMessage: 'Định dạng tệp không hợp lệ! Chỉ hỗ trợ Excel (.xlsx, .xls), CSV (.csv) hoặc Văn bản (.txt).',
      entries: [],
      duplicatesInFile: [],
      totalDataRows: 0,
    };
  }

  try {
    if (ext === '.txt') {
      const content = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
      const lines = content.split(/\r?\n/).map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return [];
        if (trimmed.includes('\t')) return trimmed.split('\t').map((s) => s.trim());
        if (trimmed.includes(',')) return trimmed.split(',').map((s) => s.trim());
        if (trimmed.includes(';')) return trimmed.split(';').map((s) => s.trim());
        return [trimmed];
      });
      return parseRowsToEntries(lines);
    }

    const workbook = XLSX.readFile(filePath, { codepage: 65001 });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      return {
        isValid: false,
        errorCode: 'EMPTY_OR_INVALID_STUDENT_FILE',
        errorMessage: 'Tệp bảng tính không có trang tính (sheet) nào.',
        entries: [],
        duplicatesInFile: [],
        totalDataRows: 0,
      };
    }
    const sheet = workbook.Sheets[firstSheetName];
    const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', blankrows: false });
    return parseRowsToEntries(aoa);
  } catch (err) {
    return {
      isValid: false,
      errorCode: 'PARSE_STUDENT_FILE_FAILED',
      errorMessage: `Không thể đọc nội dung tệp danh sách sinh viên: ${err.message}`,
      entries: [],
      duplicatesInFile: [],
      totalDataRows: 0,
    };
  }
}

function buildStudentTemplateBuffer() {
  const rows = [
    ['MSSV', 'Email', 'Ho va ten', 'SBD', 'Vi tri ban'],
    ['2310900087', 'son.lv@example.edu.vn', 'Luc Van Son', 'SBD-001', 'H1-C1'],
    ['2310900088', 'an.nv@example.edu.vn', 'Nguyen Van An', '', ''],
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 16 }, { wch: 28 }, { wch: 24 }, { wch: 14 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, ws, 'DanhSachThiSinh');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

module.exports = {
  parseStudentListFile,
  buildStudentTemplateBuffer,
  parseRowsToEntries,
};
