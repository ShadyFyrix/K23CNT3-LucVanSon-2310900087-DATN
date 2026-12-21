/**
 * Step 1 Spike: Verify 3-level OOXML Digital Signatures inside a 3-sheet Excel (.xlsx) with embedded QR.
 *
 * Outputs 4 files into examguard-core/uploads/spike-step1/ so they can also be inspected directly in Microsoft Excel:
 *   - step1_signed_1.xlsx (after Proctor 1)
 *   - step1_signed_2.xlsx (after Proctor 2)
 *   - step1_signed_3.xlsx (after Exam Office — all 3 signatures intact)
 *   - step1_tampered_copy.xlsx (1 cell modified after 3 signatures — all 3 signatures invalid)
 */
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const QRCode = require('qrcode');
const JSZip = require('jszip');
const { signXlsxBuffer, verifyOoxmlSignatures } = require('../services/ooxmlSignature.service');

async function buildSampleThreeSheetXlsx() {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ExamGuard AI';
  wb.created = new Date();

  const qrDataUrl = await QRCode.toDataURL('https://examguard.local/verify-report/DEMO-QR-STEP1', {
    width: 180,
    margin: 1,
  });
  const qrBase64 = qrDataUrl.split(',')[1];
  const qrImgId = wb.addImage({ base64: qrBase64, extension: 'png' });

  // Sheet 1: Lịch thi
  const s1 = wb.addWorksheet('Lich_Thi');
  s1.columns = [
    { header: 'Mã ca thi', key: 'sessionCode', width: 22 },
    { header: 'Môn thi', key: 'subject', width: 28 },
    { header: 'Phòng thi', key: 'room', width: 16 },
    { header: 'Thời gian', key: 'timeRange', width: 28 },
    { header: 'Giám thị 1', key: 'proctor1', width: 24 },
    { header: 'Giám thị 2', key: 'proctor2', width: 24 },
  ];
  s1.addRow({
    sessionCode: 'CA-20261221-01',
    subject: 'Kỹ thuật lập trình',
    room: 'LAB-P302',
    timeRange: '21/12/2026 08:00 - 09:00',
    proctor1: 'Nguyễn Văn A',
    proctor2: 'Trần Thị B',
  });
  s1.addImage(qrImgId, { tl: { col: 0, row: 3 }, ext: { width: 140, height: 140 } });

  // Sheet 2: Nhật ký ca thi
  const s2 = wb.addWorksheet('Nhat_Ky_Ca_Thi');
  s2.columns = [
    { header: 'STT', key: 'seq', width: 8 },
    { header: 'Mã ca thi', key: 'sessionCode', width: 22 },
    { header: 'Thời điểm (VN)', key: 'timeVn', width: 22 },
    { header: 'Loại sự kiện', key: 'eventType', width: 22 },
    { header: 'Chi tiết', key: 'detail', width: 42 },
  ];
  s2.addRow({ seq: 1, sessionCode: 'CA-20261221-01', timeVn: '21/12/2026 07:45:00', eventType: 'SESSION_OPENED', detail: 'Mở ca thi đủ 2 giám thị' });
  s2.addRow({ seq: 2, sessionCode: 'CA-20261221-01', timeVn: '21/12/2026 08:00:05', eventType: 'PAPER_DELIVERED', detail: 'Phát đề cho thí sinh 001234' });
  s2.addRow({ seq: 3, sessionCode: 'CA-20261221-01', timeVn: '21/12/2026 08:55:10', eventType: 'EXAM_SUBMITTED', detail: 'Thí sinh 001234 nộp bài' });

  // Sheet 3: Theo dõi thí sinh
  const s3 = wb.addWorksheet('Theo_Doi_Thi_Sinh');
  s3.columns = [
    { header: 'Mã ca thi', key: 'sessionCode', width: 22 },
    { header: 'MSSV', key: 'studentCode', width: 16 },
    { header: 'Họ tên', key: 'fullName', width: 26 },
    { header: 'Giờ vào thi', key: 'startedAt', width: 22 },
    { header: 'Cảnh báo', key: 'alerts', width: 12 },
    { header: 'Giờ nộp bài', key: 'submittedAt', width: 22 },
  ];
  const r3 = s3.addRow({
    sessionCode: 'CA-20261221-01',
    studentCode: '001234',
    fullName: 'Lê Minh C',
    startedAt: '21/12/2026 08:00:05',
    alerts: 0,
    submittedAt: '21/12/2026 08:55:10',
  });
  r3.getCell('studentCode').numFmt = '@';

  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function runSpike() {
  const outDir = path.join(__dirname, '..', '..', 'uploads', 'spike-step1');
  fs.mkdirSync(outDir, { recursive: true });

  const baseBuf = await buildSampleThreeSheetXlsx();

  const s1 = await signXlsxBuffer(baseBuf, {
    signerIdentity: { signerKey: 'proctor1_demo', commonName: 'Nguyen Van A', email: 'gt1@examguard.edu.vn', orgUnit: 'Giam thi 1' },
    signerRoleLabel: 'Giam thi 1',
    comment: 'Giam thi 1 ky xac nhan bien ban ca thi CA-20261221-01',
  });
  fs.writeFileSync(path.join(outDir, 'step1_signed_1.xlsx'), s1.signedBuffer);

  const s2 = await signXlsxBuffer(s1.signedBuffer, {
    signerIdentity: { signerKey: 'proctor2_demo', commonName: 'Tran Thi B', email: 'gt2@examguard.edu.vn', orgUnit: 'Giam thi 2' },
    signerRoleLabel: 'Giam thi 2',
    comment: 'Giam thi 2 ky xac nhan bien ban ca thi CA-20261221-01',
  });
  fs.writeFileSync(path.join(outDir, 'step1_signed_2.xlsx'), s2.signedBuffer);

  const s3 = await signXlsxBuffer(s2.signedBuffer, {
    signerIdentity: { signerKey: 'exam_office_demo', commonName: 'Phong Khao Thi', email: 'khaothi@examguard.edu.vn', orgUnit: 'Phong Khao Thi' },
    signerRoleLabel: 'Phong Khao Thi',
    comment: 'Phong Khao Thi duyet va phat hanh bien ban CA-20261221-01',
  });
  fs.writeFileSync(path.join(outDir, 'step1_signed_3.xlsx'), s3.signedBuffer);

  const verify3 = await verifyOoxmlSignatures(s3.signedBuffer);
  console.log('=== VERIFY 3-SIGNED XLSX ===');
  console.log(JSON.stringify(verify3, null, 2));

  // Tamper 1 cell value on a copy (ExcelJS stores string values in xl/sharedStrings.xml)
  const tamperedZip = await JSZip.loadAsync(s3.signedBuffer);
  const targetPart = tamperedZip.file('xl/sharedStrings.xml') ? 'xl/sharedStrings.xml' : 'xl/worksheets/sheet1.xml';
  const origXml = await tamperedZip.file(targetPart).async('string');
  const mutatedXml = origXml.replace('LAB-P302', 'LAB-P999');
  if (mutatedXml === origXml) {
    throw new Error(`Expected LAB-P302 in ${targetPart} to simulate 1-cell tampering`);
  }
  tamperedZip.file(targetPart, mutatedXml);
  const tamperedBuf = await tamperedZip.generateAsync({ type: 'nodebuffer' });
  fs.writeFileSync(path.join(outDir, 'step1_tampered_copy.xlsx'), tamperedBuf);

  const verifyTampered = await verifyOoxmlSignatures(tamperedBuf);
  console.log('=== VERIFY TAMPERED COPY ===');
  console.log(JSON.stringify(verifyTampered, null, 2));

  if (!verify3.allValid || verify3.signatureCount !== 3) {
    throw new Error('Step 1 Spike FAILED: 3-level signature verification did not pass!');
  }
  if (verifyTampered.allValid || verifyTampered.signatures.some((s) => s.integrityValid)) {
    throw new Error('Step 1 Spike FAILED: tampered copy was not detected across all 3 signatures!');
  }
  console.log(`✅ Step 1 Spike PASSED! Sample files saved to: ${outDir}`);
}

if (require.main === module) {
  runSpike().catch((err) => {
    console.error('❌ Spike failed:', err);
    process.exit(1);
  });
}

module.exports = { buildSampleThreeSheetXlsx, runSpike };
