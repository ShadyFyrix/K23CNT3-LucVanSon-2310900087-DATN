/**
 * Exam Report Excel Generator (3 synchronized sheets linked by Mã ca thi + embedded QR code)
 *
 * Sheets:
 *   1. Lich_Thi          — 1 row per selected session + report metadata + embedded QR code
 *   2. Nhat_Ky_Ca_Thi    — 1 row per chronological event (lifecycle + alerts + signing)
 *   3. Theo_Doi_Thi_Sinh — 1 row per candidate attempt (preserving leading zeros in MSSV/SBD)
 */
const ExcelJS = require('exceljs');
const QRCode = require('qrcode');
const { MISSING_DATA_LABEL, formatVnDateTime } = require('./examTimeline.service');

const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
const HEADER_FONT = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
const BODY_FONT = { name: 'Calibri', size: 10.5, color: { argb: 'FF0F172A' } };
const THIN_BORDER = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

function styleTableHeader(row) {
  row.height = 24;
  row.eachCell((cell) => {
    cell.fill = HEADER_FILL;
    cell.font = HEADER_FONT;
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = THIN_BORDER;
  });
}

function styleDataRow(row, textKeys = []) {
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = BODY_FONT;
    cell.alignment = { vertical: 'middle', wrapText: true };
    cell.border = THIN_BORDER;
  });
  for (const key of textKeys) {
    const cell = row.getCell(key);
    if (cell) {
      cell.numFmt = '@';
      if (cell.value !== null && cell.value !== undefined) {
        cell.value = String(cell.value);
      }
    }
  }
}

/**
 * Generate a 3-sheet .xlsx buffer ready for OOXML multi-level signing.
 * QR code is embedded BEFORE the 1st signature so all 3 signatures remain valid.
 */
async function buildThreeSheetReportXlsx({
  dataset,
  reportMeta = {},
  qrUrl = '',
}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ExamGuard AI';
  wb.lastModifiedBy = 'ExamGuard AI';
  wb.created = new Date();
  wb.modified = new Date();

  const {
    reportCode = 'DRAFT',
    reportKind = 'SESSION_MINUTES',
    title = 'BIÊN BẢN CA THI',
    versionNumber = 1,
    parentReportCode = '',
    amendmentNote = '',
    revisionReason = '',
    generatedAtVn = formatVnDateTime(new Date()),
    signers = null,
  } = reportMeta;

  // =========================================================================
  // SHEET 1: Lich_Thi
  // =========================================================================
  const wsSchedule = wb.addWorksheet('Lich_Thi', {
    views: [{ state: 'frozen', ySplit: 7 }],
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: '7:7',
    },
  });

  wsSchedule.mergeCells('A1:K1');
  wsSchedule.getCell('A1').value = title.toUpperCase();
  wsSchedule.getCell('A1').font = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FF0F172A' } };
  wsSchedule.getCell('A1').alignment = { vertical: 'middle', horizontal: 'left' };
  wsSchedule.getRow(1).height = 28;

  const kindLabel =
    reportKind === 'AMENDMENT'
      ? `Biên bản đính chính (liên kết bản gốc: ${parentReportCode || MISSING_DATA_LABEL})`
      : reportKind === 'CONSOLIDATED'
      ? 'Báo cáo tổng hợp nhiều ca (chỉ gồm ca đã ký đủ 3 cấp)'
      : `Biên bản từng ca · Phiên bản v${versionNumber}`;

  wsSchedule.mergeCells('A2:I2');
  wsSchedule.getCell('A2').value = `Mã biên bản: ${reportCode} | Loại: ${kindLabel}`;
  wsSchedule.getCell('A2').font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF1E3A5F' } };

  wsSchedule.mergeCells('A3:I3');
  wsSchedule.getCell('A3').value = `Thời điểm chốt dữ liệu (Giờ VN): ${generatedAtVn} | Số ca thi: ${(dataset.scheduleRows || []).length}`;
  wsSchedule.getCell('A3').font = { name: 'Calibri', size: 10, color: { argb: 'FF475569' } };

  if (amendmentNote || revisionReason) {
    wsSchedule.mergeCells('A4:I4');
    wsSchedule.getCell('A4').value = amendmentNote
      ? `Nội dung đính chính: ${amendmentNote}`
      : `Lý do tạo phiên bản mới: ${revisionReason}`;
    wsSchedule.getCell('A4').font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF9A3412' } };
  }

  wsSchedule.mergeCells('A5:I5');
  wsSchedule.getCell('A5').value = qrUrl
    ? `Tra cứu & đối chiếu tệp chính thức (kích hoạt sau khi ký duyệt đủ): ${qrUrl}`
    : 'Bản xem trước chưa phát hành (không có giá trị pháp lý)';
  wsSchedule.getCell('A5').font = { name: 'Calibri', size: 9.5, color: { argb: 'FF334155' } };

  // Embed QR code in top-right (columns J-K, rows 1-5)
  if (qrUrl) {
    const qrDataUrl = await QRCode.toDataURL(qrUrl, { width: 160, margin: 1 });
    const qrImgId = wb.addImage({
      base64: qrDataUrl.split(',')[1],
      extension: 'png',
    });
    wsSchedule.addImage(qrImgId, {
      tl: { col: 9.2, row: 0.2 },
      ext: { width: 108, height: 108 },
    });
  }

  wsSchedule.getRow(6).height = 10;

  const scheduleColumns = [
    { header: 'Mã ca thi', key: 'sessionCode', width: 22 },
    { header: 'Tên ca thi', key: 'sessionTitle', width: 30 },
    { header: 'Môn thi', key: 'subjectName', width: 26 },
    { header: 'Hình thức', key: 'examType', width: 14 },
    { header: 'Phòng thi', key: 'roomCode', width: 14 },
    { header: 'Khung giờ (VN)', key: 'timeRangeVn', width: 26 },
    { header: 'Giám thị 1', key: 'proctor1Name', width: 22 },
    { header: 'Giám thị 2', key: 'proctor2Name', width: 22 },
    { header: 'Tổng TS', key: 'totalStudents', width: 10 },
    { header: 'Đã nộp', key: 'submittedCount', width: 10 },
    { header: 'Đình chỉ / Vắng', key: 'issueSummary', width: 15 },
  ];

  const headerRow1 = wsSchedule.getRow(7);
  scheduleColumns.forEach((col, i) => {
    wsSchedule.getColumn(i + 1).width = col.width;
    headerRow1.getCell(i + 1).value = col.header;
  });
  styleTableHeader(headerRow1);

  (dataset.scheduleRows || []).forEach((item, idx) => {
    const row = wsSchedule.getRow(8 + idx);
    row.values = [
      String(item.sessionCode || MISSING_DATA_LABEL),
      item.sessionTitle || MISSING_DATA_LABEL,
      item.subjectName || MISSING_DATA_LABEL,
      item.examType || MISSING_DATA_LABEL,
      item.roomCode || MISSING_DATA_LABEL,
      item.timeRangeVn || MISSING_DATA_LABEL,
      item.proctor1Name || MISSING_DATA_LABEL,
      item.proctor2Name || MISSING_DATA_LABEL,
      Number(item.totalStudents || 0),
      Number(item.submittedCount || 0),
      `${Number(item.suspendedCount || 0)} / ${Number(item.absentCount || 0)}`,
    ];
    styleDataRow(row, [1]);
  });

  // =========================================================================
  // VISUAL DIGITAL SIGNATURE BLOCK AT BOTTOM OF SHEET 1 (Lich_Thi)
  // Frozen before Level 1 signing so all 3 OOXML XMLDSig signatures remain valid.
  // =========================================================================
  const scheduleRowCount = (dataset.scheduleRows || []).length;
  const sigStartRow = 8 + Math.max(1, scheduleRowCount) + 2;
  const firstSchedule = (dataset.scheduleRows || [])[0] || {};
  const isPreviewOnly = !qrUrl;

  const p1Name =
    signers?.proctor1Name || firstSchedule.proctor1Name || MISSING_DATA_LABEL;
  const p1Email = signers?.proctor1Email ? ` (${signers.proctor1Email})` : '';
  const p2Name =
    signers?.proctor2Name || firstSchedule.proctor2Name || MISSING_DATA_LABEL;
  const p2Email = signers?.proctor2Email ? ` (${signers.proctor2Email})` : '';
  const officeLabel =
    signers?.examOfficeName || 'Phòng Khảo thí & Đảm bảo chất lượng';

  const applyRangeBorder = (ws, startR, endR, startC, endC, borderStyle = THIN_BORDER) => {
    for (let r = startR; r <= endR; r++) {
      for (let c = startC; c <= endC; c++) {
        ws.getCell(r, c).border = borderStyle;
      }
    }
  };

  const STAMP_BORDER = {
    top: { style: 'medium', color: { argb: isPreviewOnly ? 'FF94A3B8' : 'FF059669' } },
    left: { style: 'medium', color: { argb: isPreviewOnly ? 'FF94A3B8' : 'FF059669' } },
    bottom: { style: 'medium', color: { argb: isPreviewOnly ? 'FF94A3B8' : 'FF059669' } },
    right: { style: 'medium', color: { argb: isPreviewOnly ? 'FF94A3B8' : 'FF059669' } },
  };

  // Banner title row
  wsSchedule.mergeCells(sigStartRow, 1, sigStartRow, 11);
  const sigBannerCell = wsSchedule.getCell(sigStartRow, 1);
  sigBannerCell.value =
    reportKind === 'CONSOLIDATED'
      ? 'XÁC NHẬN & KHUNG KÝ SỐ PHÊ DUYỆT BÁO CÁO TỔNG HỢP (OOXML XMLDSig · X.509 RSA-2048)'
      : 'XÁC NHẬN & KHUNG KÝ SỐ ĐIỆN TỬ 3 CẤP (OOXML XMLDSig · X.509 RSA-2048)';
  sigBannerCell.fill = HEADER_FILL;
  sigBannerCell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  sigBannerCell.alignment = { vertical: 'middle', horizontal: 'center' };
  wsSchedule.getRow(sigStartRow).height = 24;
  applyRangeBorder(wsSchedule, sigStartRow, sigStartRow, 1, 11, THIN_BORDER);

  // Verification guidance row
  wsSchedule.mergeCells(sigStartRow + 1, 1, sigStartRow + 1, 11);
  const sigGuideCell = wsSchedule.getCell(sigStartRow + 1, 1);
  sigGuideCell.value = isPreviewOnly
    ? 'Bản xem trước chưa chốt ký số. Chữ ký số chính thức chỉ được nhúng sau khi chốt phiên bản biên bản và ký duyệt đầy đủ.'
    : 'Chữ ký số mật mã học X.509 được nhúng trực tiếp vào tệp (.xlsx → _xmlsignatures/sig*.xml). Mở bằng Microsoft Excel (File → Info → View Signatures) hoặc quét mã QR phía trên để xác thực tính toàn vẹn và thời điểm ký.';
  sigGuideCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  sigGuideCell.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF334155' } };
  sigGuideCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  wsSchedule.getRow(sigStartRow + 1).height = 28;
  applyRangeBorder(wsSchedule, sigStartRow + 1, sigStartRow + 1, 1, 11, THIN_BORDER);

  const stampBg = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: isPreviewOnly ? 'FFF8FAFC' : 'FFF0FDF4' },
  };
  const roleHeaderBg = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFE2E8F0' },
  };
  const stampFontColor = isPreviewOnly ? 'FF64748B' : 'FF047857';

  if (reportKind === 'CONSOLIDATED') {
    const blocks = [
      {
        c1: 1,
        c2: 6,
        header: 'NGUỒN DỮ LIỆU TỔNG HỢP',
        body: isPreviewOnly
          ? '[ BẢN XEM TRƯỚC BÁO CÁO TỔNG HỢP ]'
          : `Báo cáo tổng hợp ${scheduleRowCount} ca thi đã hoàn tất ký số 3 cấp (PUBLISHED).\nMọi chỉnh sửa dù chỉ 1 ô dữ liệu sẽ làm mất hiệu lực chữ ký số.`,
        signerLine: `Mã báo cáo: ${reportCode}`,
        certLine: `Thời điểm chốt (VN): ${generatedAtVn}`,
      },
      {
        c1: 7,
        c2: 11,
        header: 'PHÊ DUYỆT · PHÒNG KHẢO THÍ & ĐBCL',
        body: isPreviewOnly
          ? '[ CHƯA KÝ SỐ ]'
          : '✓ ĐƯỢC KÝ SỐ ĐIỆN TỬ (X.509 RSA-2048)\nChứng thư số nhúng tại: _xmlsignatures/sig1.xml\nPhát hành chính thức & kích hoạt tra cứu QR',
        signerLine: `Đơn vị duyệt: ${officeLabel}`,
        certLine: 'Kiểm tra chữ ký: Excel → File → Info → View Signatures',
      },
    ];

    wsSchedule.getRow(sigStartRow + 2).height = 22;
    for (let r = sigStartRow + 3; r <= sigStartRow + 6; r++) {
      wsSchedule.getRow(r).height = 19;
    }
    wsSchedule.getRow(sigStartRow + 7).height = 22;
    wsSchedule.getRow(sigStartRow + 8).height = 19;

    for (const b of blocks) {
      wsSchedule.mergeCells(sigStartRow + 2, b.c1, sigStartRow + 2, b.c2);
      const hCell = wsSchedule.getCell(sigStartRow + 2, b.c1);
      hCell.value = b.header;
      hCell.fill = roleHeaderBg;
      hCell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
      hCell.alignment = { vertical: 'middle', horizontal: 'center' };
      applyRangeBorder(wsSchedule, sigStartRow + 2, sigStartRow + 2, b.c1, b.c2, THIN_BORDER);

      wsSchedule.mergeCells(sigStartRow + 3, b.c1, sigStartRow + 6, b.c2);
      const bodyCell = wsSchedule.getCell(sigStartRow + 3, b.c1);
      bodyCell.value = b.body;
      bodyCell.fill = stampBg;
      bodyCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: stampFontColor } };
      bodyCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      applyRangeBorder(wsSchedule, sigStartRow + 3, sigStartRow + 6, b.c1, b.c2, STAMP_BORDER);

      wsSchedule.mergeCells(sigStartRow + 7, b.c1, sigStartRow + 7, b.c2);
      const nameCell = wsSchedule.getCell(sigStartRow + 7, b.c1);
      nameCell.value = b.signerLine;
      nameCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      nameCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      applyRangeBorder(wsSchedule, sigStartRow + 7, sigStartRow + 7, b.c1, b.c2, THIN_BORDER);

      wsSchedule.mergeCells(sigStartRow + 8, b.c1, sigStartRow + 8, b.c2);
      const certCell = wsSchedule.getCell(sigStartRow + 8, b.c1);
      certCell.value = b.certLine;
      certCell.font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF475569' } };
      certCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      applyRangeBorder(wsSchedule, sigStartRow + 8, sigStartRow + 8, b.c1, b.c2, THIN_BORDER);
    }
  } else {
    const blocks = [
      {
        c1: 1,
        c2: 3,
        header: 'CẤP 1 · GIÁM THỊ 1 (CHÍNH)',
        body: isPreviewOnly
          ? '[ BẢN XEM TRƯỚC · CHƯA KÝ SỐ ]'
          : '✓ KHUNG KÝ SỐ ĐIỆN TỬ · CẤP 1\nKý nhúng XMLDSig: _xmlsignatures/sig1.xml\nXác nhận diễn biến & danh sách thí sinh ca thi',
        signerLine: `Họ và tên: ${p1Name}${p1Email}`,
        certLine: 'Chứng thư số Cấp 1: _xmlsignatures/sig1.xml',
      },
      {
        c1: 4,
        c2: 7,
        header: 'CẤP 2 · GIÁM THỊ 2 (PHỤ)',
        body: isPreviewOnly
          ? '[ BẢN XEM TRƯỚC · CHƯA KÝ SỐ ]'
          : '✓ KHUNG KÝ SỐ ĐIỆN TỬ · CẤP 2\nKý nhúng XMLDSig: _xmlsignatures/sig2.xml\nĐồng xác nhận biên bản coi thi hợp lệ',
        signerLine: `Họ và tên: ${p2Name}${p2Email}`,
        certLine: 'Chứng thư số Cấp 2: _xmlsignatures/sig2.xml',
      },
      {
        c1: 8,
        c2: 11,
        header: 'CẤP 3 · PHÒNG KHẢO THÍ & ĐBCL',
        body: isPreviewOnly
          ? '[ BẢN XEM TRƯỚC · CHƯA KÝ SỐ ]'
          : '✓ KHUNG KÝ SỐ PHÊ DUYỆT · CẤP 3\nKý nhúng XMLDSig: _xmlsignatures/sig3.xml\nPhát hành chính thức & kích hoạt mã QR đối chiếu',
        signerLine: `Đơn vị duyệt: ${officeLabel}`,
        certLine: 'Chứng thư số Cấp 3: _xmlsignatures/sig3.xml',
      },
    ];

    wsSchedule.getRow(sigStartRow + 2).height = 22;
    for (let r = sigStartRow + 3; r <= sigStartRow + 6; r++) {
      wsSchedule.getRow(r).height = 19;
    }
    wsSchedule.getRow(sigStartRow + 7).height = 24;
    wsSchedule.getRow(sigStartRow + 8).height = 19;

    for (const b of blocks) {
      wsSchedule.mergeCells(sigStartRow + 2, b.c1, sigStartRow + 2, b.c2);
      const hCell = wsSchedule.getCell(sigStartRow + 2, b.c1);
      hCell.value = b.header;
      hCell.fill = roleHeaderBg;
      hCell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
      hCell.alignment = { vertical: 'middle', horizontal: 'center' };
      applyRangeBorder(wsSchedule, sigStartRow + 2, sigStartRow + 2, b.c1, b.c2, THIN_BORDER);

      wsSchedule.mergeCells(sigStartRow + 3, b.c1, sigStartRow + 6, b.c2);
      const bodyCell = wsSchedule.getCell(sigStartRow + 3, b.c1);
      bodyCell.value = b.body;
      bodyCell.fill = stampBg;
      bodyCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: stampFontColor } };
      bodyCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      applyRangeBorder(wsSchedule, sigStartRow + 3, sigStartRow + 6, b.c1, b.c2, STAMP_BORDER);

      wsSchedule.mergeCells(sigStartRow + 7, b.c1, sigStartRow + 7, b.c2);
      const nameCell = wsSchedule.getCell(sigStartRow + 7, b.c1);
      nameCell.value = b.signerLine;
      nameCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      nameCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      applyRangeBorder(wsSchedule, sigStartRow + 7, sigStartRow + 7, b.c1, b.c2, THIN_BORDER);

      wsSchedule.mergeCells(sigStartRow + 8, b.c1, sigStartRow + 8, b.c2);
      const certCell = wsSchedule.getCell(sigStartRow + 8, b.c1);
      certCell.value = b.certLine;
      certCell.font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF475569' } };
      certCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      applyRangeBorder(wsSchedule, sigStartRow + 8, sigStartRow + 8, b.c1, b.c2, THIN_BORDER);
    }
  }

  // =========================================================================
  // SHEET 2: Nhat_Ky_Ca_Thi
  // =========================================================================
  const wsEvents = wb.addWorksheet('Nhat_Ky_Ca_Thi', {
    views: [{ state: 'frozen', ySplit: 1 }],
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: '1:1',
    },
  });

  wsEvents.columns = [
    { header: 'STT', key: 'rowNo', width: 8 },
    { header: 'Mã ca thi', key: 'sessionCode', width: 22 },
    { header: 'Thời điểm (Giờ VN)', key: 'occurredAtVn', width: 22 },
    { header: 'Nhóm sự kiện', key: 'category', width: 15 },
    { header: 'Loại sự kiện', key: 'eventType', width: 24 },
    { header: 'Mức độ', key: 'severity', width: 12 },
    { header: 'MSSV', key: 'studentCode', width: 15 },
    { header: 'SBD', key: 'candidateCode', width: 16 },
    { header: 'Thí sinh', key: 'studentName', width: 24 },
    { header: 'Người/Nguồn ghi nhận', key: 'actorName', width: 22 },
    { header: 'Chi tiết sự kiện', key: 'summary', width: 46 },
  ];
  styleTableHeader(wsEvents.getRow(1));

  (dataset.eventRows || []).forEach((ev, idx) => {
    const row = wsEvents.addRow({
      rowNo: idx + 1,
      sessionCode: String(ev.sessionCode || MISSING_DATA_LABEL),
      occurredAtVn: ev.occurredAtVn || MISSING_DATA_LABEL,
      category: ev.category || 'LIFECYCLE',
      eventType: ev.eventType || MISSING_DATA_LABEL,
      severity: ev.severity || 'INFO',
      studentCode: ev.studentCode ? String(ev.studentCode) : '',
      candidateCode: ev.candidateCode ? String(ev.candidateCode) : '',
      studentName: ev.studentName || '',
      actorName: ev.actorName || 'Hệ thống',
      summary: ev.summary || ev.eventType || MISSING_DATA_LABEL,
    });
    styleDataRow(row, ['sessionCode', 'studentCode', 'candidateCode']);
  });

  // =========================================================================
  // SHEET 3: Theo_Doi_Thi_Sinh
  // =========================================================================
  const wsStudents = wb.addWorksheet('Theo_Doi_Thi_Sinh', {
    views: [{ state: 'frozen', ySplit: 1 }],
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: '1:1',
    },
  });

  wsStudents.columns = [
    { header: 'STT', key: 'stt', width: 8 },
    { header: 'Mã ca thi', key: 'sessionCode', width: 22 },
    { header: 'SBD', key: 'candidateCode', width: 18 },
    { header: 'MSSV', key: 'studentCode', width: 16 },
    { header: 'Họ và tên', key: 'studentName', width: 26 },
    { header: 'Vị trí', key: 'seatLabel', width: 12 },
    { header: 'Xác thực Check-in', key: 'checkinStatus', width: 22 },
    { header: 'Giờ Check-in (VN)', key: 'checkinAtVn', width: 21 },
    { header: 'Giờ vào thi (VN)', key: 'startedAtVn', width: 21 },
    { header: 'Số cảnh báo', key: 'alertCount', width: 13 },
    { header: 'Điểm uy tín', key: 'trustScore', width: 13 },
    { header: 'Giờ nộp bài (VN)', key: 'submittedAtVn', width: 21 },
    { header: 'Trạng thái', key: 'statusLabel', width: 18 },
  ];
  styleTableHeader(wsStudents.getRow(1));

  (dataset.studentTrackingRows || []).forEach((st, idx) => {
    const row = wsStudents.addRow({
      stt: idx + 1,
      sessionCode: String(st.sessionCode || MISSING_DATA_LABEL),
      candidateCode: String(st.candidateCode || MISSING_DATA_LABEL),
      studentCode: String(st.studentCode || MISSING_DATA_LABEL),
      studentName: st.studentName || MISSING_DATA_LABEL,
      seatLabel: st.seatLabel || MISSING_DATA_LABEL,
      checkinStatus: st.checkinStatus || MISSING_DATA_LABEL,
      checkinAtVn: st.checkinAtVn || MISSING_DATA_LABEL,
      startedAtVn: st.startedAtVn || MISSING_DATA_LABEL,
      alertCount: Number(st.alertCount || 0),
      trustScore: Number(st.trustScore ?? 100),
      submittedAtVn: st.submittedAtVn || MISSING_DATA_LABEL,
      statusLabel: st.statusLabel || MISSING_DATA_LABEL,
    });
    // Force text format '@' so leading zeros in studentCode/candidateCode are never stripped
    styleDataRow(row, ['sessionCode', 'candidateCode', 'studentCode']);
  });

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  return buffer;
}

module.exports = {
  buildThreeSheetReportXlsx,
};
