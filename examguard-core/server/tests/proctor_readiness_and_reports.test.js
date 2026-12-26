const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');

const { evaluateProctorReadiness } = require('../utils/examSessionSchedule.helper');
const { isExamOfficeUser, isUserAssignedToSession } = require('../middlewares/examAuth.middleware');
const { formatVnDateTime, MISSING_DATA_LABEL } = require('../services/examTimeline.service');
const { buildThreeSheetReportXlsx } = require('../services/examReportExcel.service');
const { signXlsxBuffer, verifyOoxmlSignatures } = require('../services/ooxmlSignature.service');
const { getSigningProvider } = require('../services/signingProvider.service');

test('evaluateProctorReadiness blocks missing or duplicate proctors on formal exams and exempts ONLINE_QUIZ', () => {
  // Missing both
  const r0 = evaluateProctorReadiness({ examType: 'LAB_PC', proctor1: null, proctor2: null });
  assert.equal(r0.isReady, false);
  assert.deepEqual(r0.missingRoles, ['proctor1', 'proctor2']);

  // Missing proctor 2
  const r1 = evaluateProctorReadiness({ examType: 'ONLINE_EXAM', proctor1: 'u1', proctor2: null });
  assert.equal(r1.isReady, false);
  assert.equal(r1.code, 'MISSING_PROCTORS');
  assert.deepEqual(r1.missingRoles, ['proctor2']);

  // Duplicate proctor1 === proctor2
  const rDup = evaluateProctorReadiness({ examType: 'BYOD_LAPTOP', proctor1: 'u1', proctor2: 'u1' });
  assert.equal(rDup.isReady, false);
  assert.equal(rDup.code, 'DUPLICATE_PROCTORS');

  // Valid 2 distinct proctors
  const rOk = evaluateProctorReadiness({ examType: 'LAB_PC', proctor1: 'u1', proctor2: 'u2' });
  assert.equal(rOk.isReady, true);
  assert.deepEqual(rOk.missingRoles, []);

  // ONLINE_QUIZ exempt
  const rQuiz = evaluateProctorReadiness({ examType: 'ONLINE_QUIZ', proctor1: null, proctor2: null });
  assert.equal(rQuiz.isReady, true);
  assert.equal(rQuiz.requiresTwoProctors, false);
});

test('RBAC: Exam Office sees all sessions; proctors only see assigned sessions; students blocked', async () => {
  const session = { proctor1: 'u_gt1', proctor2: 'u_gt2', inspector: 'u_tt1' };

  assert.equal(isExamOfficeUser({ role: 'admin' }), true);
  assert.equal(isExamOfficeUser({ role: 'academic' }), true);
  assert.equal(isExamOfficeUser({ role: 'teacher' }), false);

  assert.equal(await isUserAssignedToSession({ _id: 'u_admin', role: 'admin' }, session), true);
  assert.equal(await isUserAssignedToSession({ _id: 'u_gt1', role: 'teacher' }, session), true);
  assert.equal(await isUserAssignedToSession({ _id: 'u_gt2', role: 'proctor' }, session), true);
  assert.equal(await isUserAssignedToSession({ _id: 'u_other', role: 'teacher' }, session), false);
  assert.equal(await isUserAssignedToSession({ _id: 'u_sv', role: 'student' }, session), false);
});

test('formatVnDateTime handles missing legacy timestamps explicitly', () => {
  assert.equal(formatVnDateTime(null), MISSING_DATA_LABEL);
  assert.equal(formatVnDateTime(undefined), MISSING_DATA_LABEL);
  assert.equal(formatVnDateTime('not-a-date'), MISSING_DATA_LABEL);
  const formatted = formatVnDateTime('2026-12-21T01:00:00.000Z');
  assert.match(formatted, /^21\/12\/2026 08:00:00$/);
});

test('3-sheet Excel export preserves leading zeros, >50 events, QR image, and 3-level OOXML signatures', async () => {
  const tmpCertDir = fs.mkdtempSync(path.join(os.tmpdir(), 'examguard-report-test-'));
  try {
    const events = [];
    for (let i = 1; i <= 55; i++) {
      events.push({
        rowNo: i,
        sessionCode: 'CA-20261221-A',
        occurredAtVn: `21/12/2026 08:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`,
        category: i === 1 ? 'LIFECYCLE' : 'ALERT',
        eventType: i === 1 ? 'SESSION_OPENED' : 'TAB_SWITCH',
        severity: i === 1 ? 'INFO' : 'MEDIUM',
        studentCode: '001234',
        candidateCode: '00099',
        studentName: 'Nguyen Van SV',
        actorName: 'Hệ thống',
        summary: `Sự kiện kiểm thử số ${i}`,
      });
    }

    const dataset = {
      scheduleRows: [
        {
          sessionCode: 'CA-20261221-A',
          sessionTitle: 'Thi KTLT Ca 1',
          subjectName: 'Kỹ thuật lập trình',
          examType: 'LAB_PC',
          roomCode: 'LAB01',
          timeRangeVn: '21/12/2026 08:00 - 09:00',
          proctor1Name: 'Giám thị 1',
          proctor2Name: 'Giám thị 2',
          totalStudents: 1,
          submittedCount: 1,
          suspendedCount: 0,
          absentCount: 0,
        },
      ],
      eventRows: events,
      studentTrackingRows: [
        {
          sessionCode: 'CA-20261221-A',
          candidateCode: '00099',
          studentCode: '001234',
          studentName: 'Nguyen Van SV',
          seatLabel: 'D1-C1',
          checkinStatus: 'Đã xác thực (95%)',
          checkinAtVn: MISSING_DATA_LABEL,
          startedAtVn: '21/12/2026 08:00:05',
          alertCount: 2,
          trustScore: 80,
          submittedAtVn: '21/12/2026 08:55:00',
          statusLabel: 'Đã nộp bài',
        },
      ],
    };

    const baseBuf = await buildThreeSheetReportXlsx({
      dataset,
      reportMeta: {
        reportCode: 'BB-CA-20261221-A-V1',
        reportKind: 'SESSION_MINUTES',
        title: 'BIÊN BẢN CA THI CA-20261221-A',
        versionNumber: 1,
      },
      qrUrl: 'https://examguard.local/verify-report/abcdef1234567890',
    });

    // Read back with ExcelJS to verify 3 sheets, leading zero, >50 rows, QR media
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(baseBuf);
    assert.deepEqual(
      wb.worksheets.map((w) => w.name),
      ['Lich_Thi', 'Nhat_Ky_Ca_Thi', 'Theo_Doi_Thi_Sinh']
    );
    assert.equal(wb.getWorksheet('Nhat_Ky_Ca_Thi').rowCount, 56); // 1 header + 55 events
    const svRow = wb.getWorksheet('Theo_Doi_Thi_Sinh').getRow(2);
    assert.equal(svRow.getCell(4).value, '001234'); // leading zero preserved
    assert.equal(svRow.getCell(8).value, MISSING_DATA_LABEL); // missing legacy timestamp preserved

    // Verify visual 3-level signature block exists on Sheet 1 (Lich_Thi)
    const wsLichThi = wb.getWorksheet('Lich_Thi');
    const lichThiTexts = [];
    wsLichThi.eachRow((r) => {
      r.eachCell((c) => {
        if (typeof c.value === 'string') lichThiTexts.push(c.value);
      });
    });
    const joinedLichThi = lichThiTexts.join('\n');
    assert.equal(joinedLichThi.includes('KHUNG KÝ SỐ ĐIỆN TỬ 3 CẤP'), true);
    assert.equal(joinedLichThi.includes('CẤP 1 · GIÁM THỊ 1'), true);
    assert.equal(joinedLichThi.includes('CẤP 2 · GIÁM THỊ 2'), true);
    assert.equal(joinedLichThi.includes('CẤP 3 · PHÒNG KHẢO THÍ'), true);
    assert.equal(joinedLichThi.includes('_xmlsignatures/sig1.xml'), true);
    assert.equal(joinedLichThi.includes('_xmlsignatures/sig3.xml'), true);

    // Verify QR image exists inside ZIP
    const baseZip = await JSZip.loadAsync(baseBuf);
    const hasQrMedia = Object.keys(baseZip.files).some((k) => k.startsWith('xl/media/image'));
    assert.equal(hasQrMedia, true);

    // 3-level sequential signing
    const s1 = await signXlsxBuffer(baseBuf, {
      signerIdentity: { signerKey: 'gt1', commonName: 'GT 1', email: 'gt1@t.vn', orgUnit: 'GT1' },
      signerRoleLabel: 'Giám thị 1',
      providerOptions: { certStoreDir: tmpCertDir },
    });
    const s2 = await signXlsxBuffer(s1.signedBuffer, {
      signerIdentity: { signerKey: 'gt2', commonName: 'GT 2', email: 'gt2@t.vn', orgUnit: 'GT2' },
      signerRoleLabel: 'Giám thị 2',
      providerOptions: { certStoreDir: tmpCertDir },
    });
    const s3 = await signXlsxBuffer(s2.signedBuffer, {
      signerIdentity: { signerKey: 'eo', commonName: 'Phong Khao Thi', email: 'pkt@t.vn', orgUnit: 'PKT' },
      signerRoleLabel: 'Phòng khảo thí',
      providerOptions: { certStoreDir: tmpCertDir },
    });

    const verified = await verifyOoxmlSignatures(s3.signedBuffer);
    assert.equal(verified.signatureCount, 3);
    assert.equal(verified.allValid, true);

    // Phase 2 provider stubs throw clear 501 error until configured
    await assert.rejects(
      () => getSigningProvider('REMOTE_SIGNING').signXmlDigest(Buffer.from('x'), {}),
      (err) => err.code === 'SIGNING_PROVIDER_NOT_CONFIGURED' && err.status === 501
    );
  } finally {
    fs.rmSync(tmpCertDir, { recursive: true, force: true });
  }
});
