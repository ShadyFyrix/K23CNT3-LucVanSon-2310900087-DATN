const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const JSZip = require('jszip');

const {
  WHOLE_EXAM_FILE_KEY,
  MAX_WHOLE_EXAM_FILES,
  normalizeWholeExamFiles,
  isAllowedExtension,
  validateMagicBytes,
  inspectUploadedSubmissionFile,
  computeFileSha256,
  validateFilenameRule,
  buildBlindFileName,
  maskSubmissionAnswerForRole,
  checkDiskCapacity,
  resolveSafeSubmissionPath,
  buildSebConfigXml,
} = require('../utils/submissionFile.helper');
const { EssayScoringStrategy } = require('../strategies/scoring.strategy');

test('isAllowedExtension enforces safe whitelist, blocks executables/web scripts, and supports per-session narrowing', () => {
  for (const ok of ['.zip', '.rar', '.7z', '.pdf', '.docx', '.xlsx', '.sql', '.vpp', '.py', '.cpp', '.png']) {
    assert.equal(isAllowedExtension(ok), true, `Should allow ${ok}`);
  }
  for (const bad of ['.exe', '.bat', '.cmd', '.sh', '.ps1', '.js', '.php', '.html', '.svg', '.dll', '.jar']) {
    assert.equal(isAllowedExtension(bad), false, `Should block ${bad}`);
  }
  // Narrowing per session: only .sql & .zip allowed
  assert.equal(isAllowedExtension('.sql', ['.sql', '.zip']), true);
  assert.equal(isAllowedExtension('.docx', ['.sql', '.zip']), false);
  // Even if someone puts .exe in custom list, global blocklist still rejects it
  assert.equal(isAllowedExtension('.exe', ['.exe', '.zip']), false);
});

test('validateMagicBytes blocks renamed .exe (MZ) / ELF binaries and fake PDF/ZIP signatures', () => {
  const exeBuf = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
  assert.equal(validateMagicBytes('.pdf', exeBuf).valid, false);
  assert.equal(validateMagicBytes('.pdf', exeBuf).code, 'EXECUTABLE_SIGNATURE_BLOCKED');
  assert.equal(validateMagicBytes('.zip', exeBuf).valid, false);

  const fakePdf = Buffer.from('not a pdf file');
  assert.equal(validateMagicBytes('.pdf', fakePdf).code, 'INVALID_FILE_SIGNATURE');

  const realPdf = Buffer.from('%PDF-1.7\n1 0 obj\n');
  assert.equal(validateMagicBytes('.pdf', realPdf).valid, true);
});

test('inspectUploadedSubmissionFile rejects 0-byte files, whitespace-only code, corrupt/empty ZIPs, build junk, and seals valid ZIP with SHA-256', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-sub-test-'));
  try {
    // 1. 0-byte file
    const zeroPath = path.join(tmpDir, 'empty.sql');
    fs.writeFileSync(zeroPath, '');
    const rZero = await inspectUploadedSubmissionFile(zeroPath, '.sql');
    assert.equal(rZero.ok, false);
    assert.equal(rZero.code, 'EMPTY_FILE');

    // 2. Whitespace-only .sql
    const blankSql = path.join(tmpDir, 'blank.sql');
    fs.writeFileSync(blankSql, '   \r\n\t  \n');
    const rBlank = await inspectUploadedSubmissionFile(blankSql, '.sql');
    assert.equal(rBlank.ok, false);
    assert.equal(rBlank.code, 'EMPTY_TEXT_CONTENT');

    // 3. Corrupt .zip (PK header but garbage body)
    const badZip = path.join(tmpDir, 'corrupt.zip');
    fs.writeFileSync(badZip, Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('corrupt-bytes')]));
    const rBadZip = await inspectUploadedSubmissionFile(badZip, '.zip');
    assert.equal(rBadZip.ok, false);
    assert.equal(rBadZip.code, 'CORRUPT_ARCHIVE');

    // 4. Empty .zip (only empty directory + __MACOSX junk)
    const zEmpty = new JSZip();
    zEmpty.folder('BaiThi');
    zEmpty.file('__MACOSX/.DS_Store', 'junk');
    const emptyZipPath = path.join(tmpDir, 'empty_only_dirs.zip');
    fs.writeFileSync(emptyZipPath, await zEmpty.generateAsync({ type: 'nodebuffer' }));
    const rEmptyZip = await inspectUploadedSubmissionFile(emptyZipPath, '.zip');
    assert.equal(rEmptyZip.ok, false);
    assert.equal(rEmptyZip.code, 'EMPTY_ARCHIVE');

    // 5. ZIP with node_modules -> warns by default, blocks when rejectBuildJunkInZip=true
    const zJunk = new JSZip();
    zJunk.file('src/index.ts', 'console.log("ok");');
    zJunk.file('node_modules/pkg/index.js', 'module.exports = 1;');
    const junkZipPath = path.join(tmpDir, 'with_nm.zip');
    fs.writeFileSync(junkZipPath, await zJunk.generateAsync({ type: 'nodebuffer' }));

    const rWarn = await inspectUploadedSubmissionFile(junkZipPath, '.zip', { rejectBuildJunkInZip: false });
    assert.equal(rWarn.ok, true);
    assert.equal(rWarn.warnings.length > 0, true);
    assert.equal(rWarn.archiveSummary.junkDirsDetected.includes('node_modules/'), true);

    const rBlock = await inspectUploadedSubmissionFile(junkZipPath, '.zip', { rejectBuildJunkInZip: true });
    assert.equal(rBlock.ok, false);
    assert.equal(rBlock.code, 'ZIP_CONTAINS_BUILD_JUNK');

    // 6. Clean valid ZIP + SHA-256 stream seal matches crypto directly
    const zGood = new JSZip();
    zGood.file('schema.sql', 'CREATE TABLE sv (id INT PRIMARY KEY);');
    zGood.file('report.txt', 'Giai thich thiet ke CSDL');
    const goodZipBuf = await zGood.generateAsync({ type: 'nodebuffer' });
    const goodZipPath = path.join(tmpDir, '2310900087_BaiThi.zip');
    fs.writeFileSync(goodZipPath, goodZipBuf);

    const rGood = await inspectUploadedSubmissionFile(goodZipPath, '.zip');
    assert.equal(rGood.ok, true);
    assert.equal(rGood.archiveSummary.fileCount, 2);
    assert.equal(rGood.warnings.length, 0);

    const streamSha = await computeFileSha256(goodZipPath);
    const directSha = crypto.createHash('sha256').update(goodZipBuf).digest('hex');
    assert.equal(streamSha, directSha);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('validateFilenameRule checks MSSV prefix, MSSV_UNDERSCORE, and CUSTOM_REGEX', () => {
  assert.equal(
    validateFilenameRule({ originalName: '2310900087_LucVanSon.zip', studentCode: '2310900087', filenameRule: 'STARTS_WITH_MSSV' }).matched,
    true
  );
  assert.equal(
    validateFilenameRule({ originalName: '2310909999_BanKhac.zip', studentCode: '2310900087', filenameRule: 'STARTS_WITH_MSSV' }).matched,
    false
  );
  assert.equal(
    validateFilenameRule({ originalName: '2310900087_Bai Thi Co Dau.zip', studentCode: '2310900087', filenameRule: 'MSSV_UNDERSCORE' }).matched,
    false
  );
  assert.equal(
    validateFilenameRule({ originalName: '2310900087_LucVanSon_Cau1.sql', studentCode: '2310900087', filenameRule: 'CUSTOM_REGEX', customFilenameRegex: '^{MSSV}_.+_Cau1$' }).matched,
    true
  );
});

test('RULE-SEC-02 maskSubmissionAnswerForRole hides student PII filename during blind grading and reveals after publish', () => {
  const raw = {
    text: 'Đã nộp project',
    storageName: '2026-12/CA01/sub_123_abc.zip',
    fileUrl: '/api/exam/submission-files/es1/q1',
    fileName: '2310900087_LucVanSon_BaiThi.zip',
    fileExt: '.zip',
    fileSize: 204800,
    sha256: 'deadbeef',
    filenameRuleMatched: true,
  };

  // Blind grading (grader before publish)
  const masked = maskSubmissionAnswerForRole(raw, {
    isIdentityRevealed: false,
    blindCode: 'PHACH_9A2F81',
    questionStt: 1,
    isOwnerStudent: false,
  });
  assert.equal(masked.fileName, 'PHACH_9A2F81_Cau1.zip');
  assert.equal(masked.isFilenameMasked, true);
  assert.equal(masked.filenameRuleMatched, true);
  assert.equal(JSON.stringify(masked).includes('LucVanSon'), false);
  assert.equal(JSON.stringify(masked).includes('2310900087'), false);

  // After publish -> original filename revealed
  const revealed = maskSubmissionAnswerForRole(raw, {
    isIdentityRevealed: true,
    blindCode: 'PHACH_9A2F81',
    questionStt: 1,
    isOwnerStudent: false,
  });
  assert.equal(revealed.fileName, '2310900087_LucVanSon_BaiThi.zip');
  assert.equal(revealed.isFilenameMasked, false);

  // Blind filename avoids double prefix
  assert.equal(buildBlindFileName({ blindCode: 'ABC123', questionStt: 2, ext: '.sql' }), 'PHACH_ABC123_Cau2.sql');
  assert.equal(
    buildBlindFileName({ blindCode: 'PHACH_9A2F81', questionStt: 0, ext: '.zip', isWholeExam: true }),
    'PHACH_9A2F81_BaiLamChung.zip'
  );

  // WHOLE_EXAM blind masking + proctorConfig smart default
  assert.equal(WHOLE_EXAM_FILE_KEY, '__WHOLE_EXAM__');
  const wholeRaw = {
    storageName: '2026-12/CA01/sub_whole.zip',
    fileUrl: '/api/exam/submission-files/es1/__WHOLE_EXAM__',
    fileName: '2310900087_LucVanSon_CaBai.zip',
    fileExt: '.zip',
    sha256: 'cafebabe',
  };
  const wholeMasked = maskSubmissionAnswerForRole(wholeRaw, {
    isIdentityRevealed: false,
    blindCode: 'PHACH_9A2F81',
    questionStt: 0,
    isOwnerStudent: false,
    isWholeExam: true,
  });
  assert.equal(wholeMasked.fileName, 'PHACH_9A2F81_BaiLamChung.zip');
  assert.equal(wholeMasked.isFilenameMasked, true);
  assert.equal(JSON.stringify(wholeMasked).includes('LucVanSon'), false);

  // Multi-file WHOLE_EXAM (kiểu Google Classroom: đính kèm nhiều tệp rời tối đa 5 tệp)
  assert.equal(MAX_WHOLE_EXAM_FILES, 5);
  assert.equal(
    buildBlindFileName({ blindCode: 'PHACH_9A2F81', questionStt: 0, ext: '.sql', isWholeExam: true, fileIndex: 1 }),
    'PHACH_9A2F81_Tep1.sql'
  );
  const multiRaw = {
    isWholeExam: true,
    files: [
      { fileId: 'f_1', storageName: '2026-12/CA01/a.sql', fileUrl: '/api/exam/submission-files/es1/__WHOLE_EXAM__?fileId=f_1', fileName: '2310900087_LucVanSon_Cau1.sql', fileExt: '.sql', sha256: 'aaa' },
      { fileId: 'f_2', storageName: '2026-12/CA01/b.docx', fileUrl: '/api/exam/submission-files/es1/__WHOLE_EXAM__?fileId=f_2', fileName: '2310900087_LucVanSon_BaoCao.docx', fileExt: '.docx', sha256: 'bbb' },
    ],
  };
  assert.equal(normalizeWholeExamFiles(multiRaw).length, 2);
  const multiMasked = maskSubmissionAnswerForRole(multiRaw, {
    isIdentityRevealed: false,
    blindCode: 'PHACH_9A2F81',
    questionStt: 0,
    isOwnerStudent: false,
    isWholeExam: true,
  });
  assert.equal(multiMasked.files.length, 2);
  assert.equal(multiMasked.files[0].fileName, 'PHACH_9A2F81_Tep1.sql');
  assert.equal(multiMasked.files[1].fileName, 'PHACH_9A2F81_Tep2.docx');
  assert.equal(JSON.stringify(multiMasked).includes('LucVanSon'), false);
  assert.equal(JSON.stringify(multiMasked).includes('2310900087'), false);

  const { mergeSessionWithGlobalConfig, DEFAULT_PROCTOR_SETTINGS } = require('../utils/proctorConfig.helper');
  const mergedExternal = mergeSessionWithGlobalConfig(
    DEFAULT_PROCTOR_SETTINGS,
    { proctorConfig: { externalAppMode: true } }
  );
  assert.equal(mergedExternal.submissionPolicy.uploadScope, 'WHOLE_EXAM');
  const mergedExplicitPerQ = mergeSessionWithGlobalConfig(
    DEFAULT_PROCTOR_SETTINGS,
    { proctorConfig: { externalAppMode: true, submissionPolicy: { uploadScope: 'PER_QUESTION' } } }
  );
  assert.equal(mergedExplicitPerQ.submissionPolicy.uploadScope, 'PER_QUESTION');
  const mergedNormal = mergeSessionWithGlobalConfig(
    DEFAULT_PROCTOR_SETTINGS,
    { proctorConfig: { externalAppMode: false } }
  );
  assert.equal(mergedNormal.submissionPolicy.uploadScope, 'PER_QUESTION');
});

test('Path traversal prevention, Disk Guard, SEB XML generator, and EssayScoringStrategy with binary file', async () => {
  assert.equal(resolveSafeSubmissionPath('../../etc/passwd'), null);
  assert.equal(resolveSafeSubmissionPath('/abs/path.zip'), null);
  assert.ok(resolveSafeSubmissionPath('2026-12/CA01/sub_1.zip'));

  const disk = await checkDiskCapacity(1024);
  assert.equal(typeof disk.ok, 'boolean');

  // Impossible reserve should trigger Disk Guard (ok=false -> HTTP 507)
  const lowDisk = await checkDiskCapacity(1024, { minFreeDiskMB: 999999999 });
  if (lowDisk.supported) {
    assert.equal(lowDisk.ok, false);
  }

  const sebXml = buildSebConfigXml({
    examUrl: 'http://localhost:3011/exam/take',
    sessionCode: 'TH-CNTT-01',
    allowedExternalApps: ['VS Code', 'Visual Paradigm'],
    allowedWebDomains: ['docs.python.org'],
  });
  assert.equal(sebXml.includes('Code.exe'), true);
  assert.equal(sebXml.includes('Visual Paradigm.exe'), true);
  assert.equal(sebXml.includes('*://docs.python.org/*'), true);
  assert.equal(sebXml.includes('<key>allowVirtualMachine</key>'), true);

  const strat = new EssayScoringStrategy();
  const evalRes = strat.evaluate({ score: 5 }, { storageName: '2026-12/CA01/sub_1.zip', sha256: 'abc' });
  assert.equal(evalRes.status, 'PENDING');
});
