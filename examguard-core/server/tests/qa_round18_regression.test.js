const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { validateUploadedFileMagicSync } = require('../utils/submissionFile.helper');
const examReportController = require('../controllers/examReport.controller');
const quizArenaController = require('../controllers/quizArena.controller');

const ROOT = path.resolve(__dirname, '..', '..');

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

test('BUG-R18-B-01: 11MB padded <svg> payload (>10MB) is blocked by validateUploadedFileMagicSync', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-r18-11mb-'));
  try {
    const bigTxt = path.join(tmpDir, 'padded_11mb.txt');
    const pad = Buffer.alloc(11 * 1024 * 1024, 0x41); // 11MB 'A'
    const tail = Buffer.from('\n<svg onload="alert(1)"></svg>', 'utf8');
    fs.writeFileSync(bigTxt, Buffer.concat([pad, tail]));

    const res = validateUploadedFileMagicSync(bigTxt, 'padded_11mb.txt');
    assert.equal(res.valid, false);
    assert.equal(res.code, 'INVALID_FILE_SIGNATURE');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('BUG-R18-B-02: 4 sibling endpoints return 400 (not 500) for invalid ObjectId "not-an-id"', async () => {
  // 1. POST /api/reports/versions/not-an-id/sign
  const res1 = createMockRes();
  await examReportController.signSessionReportVersion(
    { params: { versionId: 'not-an-id' }, body: {} },
    res1
  );
  assert.equal(res1.statusCode, 400);
  assert.equal(res1.body?.code, 'INVALID_VERSION_ID');

  // 2. POST /api/reports/versions/not-an-id/amendments
  const res2 = createMockRes();
  await examReportController.createAmendmentReport(
    { params: { versionId: 'not-an-id' }, body: { amendmentNote: 'Ly do dinh chinh' } },
    res2
  );
  assert.equal(res2.statusCode, 400);
  assert.equal(res2.body?.code, 'INVALID_VERSION_ID');

  // 3. POST /api/reports/consolidated/not-an-id/sign
  const res3 = createMockRes();
  await examReportController.signConsolidatedReport(
    { params: { id: 'not-an-id' }, body: {} },
    res3
  );
  assert.equal(res3.statusCode, 400);
  assert.equal(res3.body?.code, 'INVALID_REPORT_ID');

  // 4. GET /api/quiz-arena/state/not-an-id
  const res4 = createMockRes();
  await quizArenaController.getArenaState(
    { params: { sessionId: 'not-an-id' }, user: null },
    res4
  );
  assert.equal(res4.statusCode, 400);
  assert.equal(res4.body?.code, 'INVALID_SESSION_ID');
});

test('BUG-R18-B-03, BUG-R18-C-01, and UX-GAP-R18-C-01: corrupt .docx 422 guard, malformed JSON 400 handler, and LiveProctor extraTimeMinutes badge', () => {
  // BUG-R18-B-03: mammoth.extractRawText wrapped in try/catch -> 422 INVALID_DOCX_FILE
  const aiGenSrc = fs.readFileSync(
    path.join(ROOT, 'server', 'services', 'aiQuizGenerator.service.js'),
    'utf8'
  );
  assert.match(
    aiGenSrc,
    /try\s*\{\s*const res = await mammoth\.extractRawText\(\{\s*path:\s*filePath\s*\}\);[\s\S]{0,260}422,\s*'INVALID_DOCX_FILE'/,
    'BUG-R18-B-03: mammoth.extractRawText must be wrapped to throw 422 INVALID_DOCX_FILE'
  );

  // BUG-R18-C-01: server.js global error handler returns 400 INVALID_JSON on entity.parse.failed / SyntaxError
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server', 'server.js'), 'utf8');
  assert.match(
    serverSrc,
    /entity\.parse\.failed[\s\S]{0,220}res\.status\(400\)\.json\(\{[\s\S]{0,120}INVALID_JSON/,
    'BUG-R18-C-01: server.js must return HTTP 400 INVALID_JSON on malformed JSON payloads'
  );

  // UX-GAP-R18-C-01: LiveProctor.tsx renders extraTimeMinutes badge in seat cards and detail modal
  const liveProctorSrc = fs.readFileSync(
    path.join(ROOT, 'src', 'pages', 'exam', 'LiveProctor.tsx'),
    'utf8'
  );
  assert.match(
    liveProctorSrc,
    /data-testid="seat-extra-time-badge"[\s\S]{0,350}\+\{st\.extraTimeMinutes\}p/,
    'UX-GAP-R18-C-01: LiveProctor seat card must display +extraTimeMinutes badge'
  );
  assert.match(
    liveProctorSrc,
    /data-testid="modal-extra-time-badge"[\s\S]{0,350}bù giờ/,
    'UX-GAP-R18-C-01: LiveProctor detail modal must display +extraTimeMinutes badge'
  );
});
