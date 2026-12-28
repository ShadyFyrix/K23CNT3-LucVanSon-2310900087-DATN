'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mongoose = require('mongoose');

const codeRunnerService = require('../services/codeRunner.service');
const { validateUploadedFileMagicSync } = require('../utils/submissionFile.helper');
const examService = require('../services/exam.service');
const socketService = require('../services/socket.service');
const faceController = require('../controllers/face.controller');
const faceAiService = require('../services/faceAi.service');
const ExamStudent = require('../models/examStudent.model');
const ExamSession = require('../models/examSession.model');
const ExamPaper = require('../models/examPaper.model');
const ExamSubmission = require('../models/examSubmission.model');

const CORE_ROOT = path.resolve(__dirname, '..', '..');

function makeRes() {
  const out = { statusCode: 200, body: null };
  out.status = (code) => {
    out.statusCode = code;
    return out;
  };
  out.json = (payload) => {
    out.body = payload;
    return out;
  };
  return out;
}

// =========================================================================
// 1. BUG-R16-06 & BUG-R16-07: ExamResult GEOMETRY_CANVAS numeric answer &
//    ExamService.submitExam merges partial incoming answers with saved answers
// =========================================================================
test('BUG-R16-06 & BUG-R16-07: ExamResult only maps charCode when hasOptions and submitExam merges partial answers', async () => {
  const resultSrc = fs.readFileSync(path.join(CORE_ROOT, 'src/pages/exam/ExamResult.tsx'), 'utf8');
  assert.match(resultSrc, /hasOptions && !Number\.isNaN\(Number\(q\.correctAnswer\)\)/);

  const origEsFindById = ExamStudent.findById;
  const origEsFindOneAndUpdate = ExamStudent.findOneAndUpdate;
  const origSessFindById = ExamSession.findById;
  const origPaperFindById = ExamPaper.findById;
  const origSubFindOne = ExamSubmission.findOne;
  const origBroadcast = socketService.emitRoomBroadcast;
  const origUpdate = socketService.emitStudentUpdate;

  const esId = new mongoose.Types.ObjectId();
  const sessId = new mongoose.Types.ObjectId();
  const q1Id = new mongoose.Types.ObjectId();
  const q2Id = new mongoose.Types.ObjectId();
  let savedSub = null;

  try {
    const mockSession = {
      _id: sessId,
      status: 'IN_PROGRESS',
      gradingStatus: 'NOT_GRADED',
      startTime: new Date(Date.now() - 10 * 60000),
      endTime: new Date(Date.now() + 50 * 60000),
      durationMinutes: 60,
      examPaper: new mongoose.Types.ObjectId(),
      proctorConfig: {},
    };
    const mockEs = {
      _id: esId,
      student: new mongoose.Types.ObjectId(),
      candidateCode: 'SBD-R16-07',
      status: 'IN_EXAM',
      trustScore: 100,
      extraTimeMinutes: 0,
      disciplinePenalty: 'NONE',
      session: mockSession,
      async save() { return this; },
    };
    ExamStudent.findById = () => ({ populate: async () => mockEs });
    ExamStudent.findOneAndUpdate = async () => mockEs;
    ExamSession.findById = async () => mockSession;
    ExamPaper.findById = async () => ({
      questions: [
        { _id: q1Id, stt: 1, type: 'MULTIPLE_CHOICE', options: ['A', 'B'], correctAnswer: 0, correctAnswers: [0], selectionMode: 'SINGLE', scoringMode: 'ALL_OR_NOTHING', score: 5 },
        { _id: q2Id, stt: 2, type: 'MULTIPLE_CHOICE', options: ['A', 'B'], correctAnswer: 1, correctAnswers: [1], selectionMode: 'SINGLE', scoringMode: 'ALL_OR_NOTHING', score: 5 },
      ],
    });
    ExamSubmission.findOne = async () => ({
      answers: { [String(q1Id)]: 0 },
      async save() { savedSub = this; return this; },
    });
    socketService.emitRoomBroadcast = () => {};
    socketService.emitStudentUpdate = () => {};

    // Partial submit with only q2 must preserve previously saved q1 -> 10/10
    const out = await examService.submitExam(String(esId), { [String(q2Id)]: 1 });
    assert.equal(out.success, true);
    assert.equal(savedSub.answers[String(q1Id)], 0);
    assert.equal(savedSub.answers[String(q2Id)], 1);
    assert.equal(savedSub.autoGradeTotal, 10);
  } finally {
    ExamStudent.findById = origEsFindById;
    ExamStudent.findOneAndUpdate = origEsFindOneAndUpdate;
    ExamSession.findById = origSessFindById;
    ExamPaper.findById = origPaperFindById;
    ExamSubmission.findOne = origSubFindOne;
    socketService.emitRoomBroadcast = origBroadcast;
    socketService.emitStudentUpdate = origUpdate;
  }
});

// =========================================================================
// 2. BUG-R16-03, BUG-R16-04 & BUG-R16-05: C++ trigraph ??/\n, magic-bytes
//    5KB padding / .xls / .ppt / .mp3, and detect-pose 0-byte / 400 forwarding
// =========================================================================
test('BUG-R16-03..05: blocks ??/\\n trigraph, blocks 5KB padded SVG on .mp3/.txt and fake .xls/.ppt, and returns 400 on 0-byte/corrupt detect-pose', async () => {
  // BUG-R16-03: trigraph backslash-newline bypasses blocked
  assert.equal(codeRunnerService.validateSafeCppOrCSource('#??/\ninclude "secret.h"\nint main(){return 0;}').safe, false);
  assert.equal(codeRunnerService.validateSafeCppOrCSource('??=??/\ninclude "secret.h"\nint main(){return 0;}').safe, false);

  // BUG-R16-04: 5KB padded SVG on .mp3/.txt & plain text disguised as .xls/.ppt blocked
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-magic-r16-'));
  try {
    const padded5k = `<?xml version="1.0"?>\n<!-- ${'X'.repeat(5200)} -->\n<svg onload="alert(1)"></svg>`;
    const mp3Pad = path.join(tmpDir, 'pad.mp3');
    fs.writeFileSync(mp3Pad, padded5k, 'utf8');
    assert.equal(validateUploadedFileMagicSync(mp3Pad, 'pad.mp3').valid, false);

    const txtPad = path.join(tmpDir, 'pad.txt');
    fs.writeFileSync(txtPad, padded5k, 'utf8');
    assert.equal(validateUploadedFileMagicSync(txtPad, 'pad.txt').valid, false);

    const fakeXls = path.join(tmpDir, 'fake.xls');
    fs.writeFileSync(fakeXls, 'plain text pretending to be excel', 'utf8');
    assert.equal(validateUploadedFileMagicSync(fakeXls, 'fake.xls').valid, false);

    const fakePpt = path.join(tmpDir, 'fake.ppt');
    fs.writeFileSync(fakePpt, 'plain text pretending to be powerpoint', 'utf8');
    assert.equal(validateUploadedFileMagicSync(fakePpt, 'fake.ppt').valid, false);

    // Valid raw MPEG frame MP3 & ID3 MP3 pass
    const validId3 = path.join(tmpDir, 'ok_id3.mp3');
    fs.writeFileSync(validId3, Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00]));
    assert.equal(validateUploadedFileMagicSync(validId3, 'ok_id3.mp3').valid, true);

    const validMpeg = path.join(tmpDir, 'ok_raw.mp3');
    fs.writeFileSync(validMpeg, Buffer.from([0xff, 0xfb, 0x90, 0x64, 0x00, 0x00]));
    assert.equal(validateUploadedFileMagicSync(validMpeg, 'ok_raw.mp3').valid, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // BUG-R16-05: 0-byte image returns 400 EMPTY_IMAGE; upstream 400 error forwards 400 (not 500)
  const emptyRes = makeRes();
  await faceController.detectPose({ file: { buffer: Buffer.alloc(0) }, body: {} }, emptyRes);
  assert.equal(emptyRes.statusCode, 400);
  assert.equal(emptyRes.body.code, 'EMPTY_IMAGE');

  const origDetectPose = faceAiService.detectPose;
  try {
    faceAiService.detectPose = async () => {
      const err = new Error('Face AI detect-pose failed: 400 {"detail":"Không thể đọc định dạng ảnh."}');
      err.status = 400;
      throw err;
    };
    const corruptRes = makeRes();
    await faceController.detectPose({ file: { buffer: Buffer.from('not-an-image') }, body: {} }, corruptRes);
    assert.equal(corruptRes.statusCode, 400);
  } finally {
    faceAiService.detectPose = origDetectPose;
  }
});

// =========================================================================
// 3. BUG-R16-01, BUG-R16-02, BUG-R16-08, BUG-R16-09 & UX-GAP-R16-01
// =========================================================================
test('BUG-R16-01, 02, 08, 09 & UX-GAP-R16-01: thanh_tra parity, Timeline mobile select & inspector open-session hidden, 50_50 active-only, AuthContext skips refresh on /quiz-arena/play', () => {
  const appSrc = fs.readFileSync(path.join(CORE_ROOT, 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /path="\/exam-timeline"[\s\S]{0,160}'thanh_tra'/);

  const layoutSrc = fs.readFileSync(path.join(CORE_ROOT, 'src/components/Layout.tsx'), 'utf8');
  assert.match(layoutSrc, /hasRole\('inspector'\) \|\| hasRole\('thanh_tra'\)/);

  const timelineSrc = fs.readFileSync(path.join(CORE_ROOT, 'src/pages/exam/ExamTimelinePage.tsx'), 'utf8');
  assert.match(timelineSrc, /id="timeline-session-select"[\s\S]{0,650}w-full max-w-full min-w-0/);
  assert.match(timelineSrc, /hasRole\('thanh_tra'\)[\s\S]{0,450}handleManualOpenSession/);

  const arenaSrc = fs.readFileSync(path.join(CORE_ROOT, 'server/services/quizArenaSocket.service.js'), 'utf8');
  assert.match(arenaSrc, /arena\.status !== 'QUESTION_ACTIVE'/);
  assert.match(arenaSrc, /q\.correctAnswers\.map\(Number\)/);

  const authCtxSrc = fs.readFileSync(path.join(CORE_ROOT, 'src/context/AuthContext.tsx'), 'utf8');
  assert.match(authCtxSrc, /pathname\.startsWith\('\/quiz-arena\/play'\)/);
});
