const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { MultipleChoiceScoringStrategy } = require('../strategies/scoring.strategy');
const ExamPaper = require('../models/examPaper.model');
const examPaperController = require('../controllers/examPaper.controller');

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    sentFile: null,
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    sendFile(targetPath) {
      this.sentFile = targetPath;
      return this;
    }
  };
}

test('PARTIAL_NEGATIVE: chấm trừ lùi chuẩn khảo thí max(0, đúng - sai) / tổng đúng * điểm câu', () => {
  const strategy = new MultipleChoiceScoringStrategy();
  const question = {
    type: 'MULTIPLE_CHOICE',
    score: 1.5,
    options: ['A', 'B', 'C', 'D'],
    selectionMode: 'MULTIPLE',
    scoringMode: 'PARTIAL_NEGATIVE',
    correctAnswers: [0, 1, 2] // 3 đáp án đúng: A, B, C
  };

  // 1. Chọn đúng và đủ cả 3 đáp án -> 1.5đ
  const exact = strategy.evaluate(question, [0, 1, 2]);
  assert.equal(exact.isCorrect, true);
  assert.equal(exact.scoreEarned, 1.5);
  assert.equal(exact.status, 'CORRECT');

  // 2. Chọn 3 đúng + 1 sai (tích cả 4 ô) -> max(0, 3 - 1) / 3 * 1.5 = 1.0đ
  const allFour = strategy.evaluate(question, [0, 1, 2, 3]);
  assert.equal(allFour.isCorrect, false);
  assert.equal(allFour.scoreEarned, 1.0);

  // 3. Chọn 2 đúng + 1 sai -> max(0, 2 - 1) / 3 * 1.5 = 0.5đ (không bị mất trắng như PARTIAL_CREDIT)
  const twoRightOneWrong = strategy.evaluate(question, [0, 2, 3]);
  assert.equal(twoRightOneWrong.isCorrect, false);
  assert.equal(twoRightOneWrong.scoreEarned, 0.5);

  // 4. Chọn 1 đúng + 1 sai -> max(0, 1 - 1) / 3 * 1.5 = 0đ (chặn tích mò 2/2 ở câu có 2 ý đúng)
  const oneRightOneWrong = strategy.evaluate(question, [1, 3]);
  assert.equal(oneRightOneWrong.scoreEarned, 0);

  // 5. Chọn 0 đúng + 1 sai -> sàn 0đ (không âm điểm)
  const zeroFloor = strategy.evaluate(question, [3]);
  assert.equal(zeroFloor.scoreEarned, 0);

  // 6. Tương thích ngược: PARTIAL_CREDIT vẫn giữ nguyên hành vi cũ (chọn dính 1 ý sai = 0đ)
  const strictQuestion = { ...question, scoringMode: 'PARTIAL_CREDIT' };
  assert.equal(strategy.evaluate(strictQuestion, [0, 2, 3]).scoreEarned, 0);
  assert.equal(strategy.evaluate(strictQuestion, [0, 2]).scoreEarned, 1.0);
});

test('QuestionSchema chấp nhận scoringMode PARTIAL_NEGATIVE và mảng attachments nguyên liệu', () => {
  const doc = new ExamPaper({
    code: 'DE-UPGRADE-TEST-01',
    title: 'Đề kiểm thử nâng cấp thực hành & trắc nghiệm',
    subject: '507f1f77bcf86cd799439011',
    createdBy: '507f1f77bcf86cd799439012',
    durationMinutes: 45,
    questions: [
      {
        stt: 1,
        type: 'MULTIPLE_CHOICE',
        content: 'Câu nhiều lựa chọn trừ lùi',
        score: 0.5,
        options: ['A', 'B', 'C', 'D'],
        correctAnswers: [0, 2],
        selectionMode: 'MULTIPLE',
        scoringMode: 'PARTIAL_NEGATIVE'
      },
      {
        stt: 2,
        type: 'ESSAY',
        content: 'Thiết kế slide thuyết trình với logo trường',
        score: 5.0,
        submissionMethod: 'FILE_UPLOAD',
        attachments: [
          {
            fileName: 'Logo trường ĐH Nguyễn Trãi (layout tròn)-22.png',
            fileUrl: '/api/exam/question-attachment/qatt_sample_logo.png',
            fileSize: 45120,
            mimeType: 'image/png'
          }
        ]
      }
    ]
  });

  const err = doc.validateSync();
  assert.equal(err, undefined);
  assert.equal(doc.questions[0].scoringMode, 'PARTIAL_NEGATIVE');
  assert.equal(doc.questions[1].attachments.length, 1);
  assert.equal(doc.questions[1].attachments[0].fileName, 'Logo trường ĐH Nguyễn Trãi (layout tròn)-22.png');
});

test('uploadQuestionAttachment & downloadQuestionAttachment: chặn mã thực thi PE/MZ, chống path traversal và trả header an toàn', async () => {
  const attachmentsDir = path.resolve(__dirname, '..', '..', 'uploads', 'question-attachments');
  fs.mkdirSync(attachmentsDir, { recursive: true });

  // 1. Chặn tệp .exe giả mạo đuôi .png (bắt đầu bằng Magic Bytes 'MZ' = 0x4D 0x5A)
  const fakePngPath = path.join(attachmentsDir, `qatt_test_fake_${Date.now()}.png`);
  fs.writeFileSync(fakePngPath, Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]));
  const resFake = createMockRes();
  await examPaperController.uploadQuestionAttachment(
    {
      file: {
        path: fakePngPath,
        filename: path.basename(fakePngPath),
        originalname: 'logo_fake.png',
        size: 6,
        mimetype: 'image/png'
      }
    },
    resFake
  );
  assert.equal(resFake.statusCode, 400);
  assert.equal(resFake.body?.code, 'EXECUTABLE_DISGUISED');
  assert.equal(fs.existsSync(fakePngPath), false, 'Tệp giả mạo PE/MZ phải bị xóa ngay khỏi đĩa');

  // 2. Cho phép tệp PNG nguyên liệu hợp lệ và tải xuống an toàn với nosniff + attachment
  const validPngName = `qatt_test_valid_${Date.now()}.png`;
  const validPngPath = path.join(attachmentsDir, validPngName);
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  fs.writeFileSync(validPngPath, pngBytes);

  try {
    const resUpload = createMockRes();
    await examPaperController.uploadQuestionAttachment(
      {
        file: {
          path: validPngPath,
          filename: validPngName,
          originalname: 'Logo trường ĐH Nguyễn Trãi.png',
          size: pngBytes.length,
          mimetype: 'image/png'
        }
      },
      resUpload
    );
    assert.equal(resUpload.statusCode, 200);
    assert.equal(resUpload.body?.success, true);
    assert.match(resUpload.body?.data?.fileUrl, /^\/api\/exam\/question-attachment\//);

    // 3. Chặn path traversal khi tải xuống
    const resTraversal = createMockRes();
    await examPaperController.downloadQuestionAttachment(
      { params: { filename: '../server.js' }, query: {} },
      resTraversal
    );
    assert.equal(resTraversal.statusCode, 400);

    // 4. Tải xuống tệp hợp lệ với tên gốc tiếng Việt và header chống XSS
    const resDownload = createMockRes();
    await examPaperController.downloadQuestionAttachment(
      {
        params: { filename: validPngName },
        query: { name: 'Logo trường ĐH Nguyễn Trãi.png' }
      },
      resDownload
    );
    assert.equal(resDownload.statusCode, 200);
    assert.equal(resDownload.sentFile, validPngPath);
    assert.equal(resDownload.headers['x-content-type-options'], 'nosniff');
    assert.match(resDownload.headers['content-disposition'], /attachment;/);
  } finally {
    if (fs.existsSync(validPngPath)) {
      fs.unlinkSync(validPngPath);
    }
  }
});
