const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('BUG-R21-02B & BUG-R22-02: examService exports getShufflePerm/remapShuffledOptionChoice and examSubmission.controller imports & uses them in both finalFlush and fallback result grading', () => {
  const examService = require('../services/exam.service');
  assert.equal(typeof examService.getShufflePerm, 'function');
  assert.equal(typeof examService.remapShuffledOptionChoice, 'function');

  // Behavioral check: shuffled choice index 0 with perm [2, 0, 1, 3] maps back to original index 2
  const perm = examService.getShufflePerm({ q1: [2, 0, 1, 3] }, 'q1');
  assert.deepEqual(perm, [2, 0, 1, 3]);
  assert.equal(examService.remapShuffledOptionChoice(0, perm), 2);
  assert.deepEqual(examService.remapShuffledOptionChoice([0, 2], perm), [2, 1]);

  const subCtrl = read('server/controllers/examSubmission.controller.js');
  assert.match(subCtrl, /const\s*\{\s*getShufflePerm,\s*remapShuffledOptionChoice\s*\}\s*=\s*examService;/);
  // Both finalFlush (line ~1273) and fallback result grading (line ~1680) call remapShuffledOptionChoice
  const remapCalls = subCtrl.match(/remapShuffledOptionChoice\(/g) || [];
  assert.ok(remapCalls.length >= 2, `Expected >= 2 remapShuffledOptionChoice calls, got ${remapCalls.length}`);
});

test('BUG-R21-05 (edge case): grading.service applyDiscipline does not mark unsubmitted suspended student as COMPLETED', () => {
  const src = read('server/services/grading.service.js');
  assert.match(src, /ExamSubmission\.exists\(\{\s*examStudent:\s*examStudent\._id\s*\}\)/);
  assert.match(src, /examStudent\.status\s*=\s*'ABSENT';/);
  assert.doesNotMatch(src, /examStudent\.status\s*=\s*examStudent\.submittedAt\s*\?\s*'SUBMITTED'\s*:\s*'COMPLETED'/);
});

test('BUG-R22-01: ExamResult handles cancelled question (ALL_CORRECT) in Vietnamese without highlighting student pick red', () => {
  const src = read('src/pages/exam/ExamResult.tsx');
  assert.match(src, /const\s+isCancelledQuestion\s*=\s*[\s\S]*?ALL_CORRECT/);
  assert.match(src, /Tất cả phương án đều được tính đúng \(Câu hỏi đã hủy\)/);
  assert.match(src, /if\s*\(\s*isCancelledQuestion\s*\)\s*\{/);
});

test('BUG-R22-03: ExamResult displays 404 not-found state instead of fake sealed receipt or cross-session fallback', () => {
  const src = read('src/pages/exam/ExamResult.tsx');
  assert.match(src, /const\s*\[studentNotFoundError,\s*setStudentNotFoundError\]\s*=\s*useState<string \| null>\(null\);/);
  assert.match(src, /Không tìm thấy kết quả bài thi/);
  assert.match(src, /if\s*\(\s*urlStudentId\s*&&\s*!matchedUrlSt\s*\)\s*\{\s*fetchStudentResult\(urlStudentId\);/);
});

test('BUG-R21-04 (SPLIT_FILE): TakeExam OMR header reserves top clearance below 2xl for collapsed Cam AI pill', () => {
  const src = read('src/pages/exam/TakeExam.tsx');
  assert.match(src, /px-4 pt-14 2xl:pt-3 pb-3 bg-\[var\(--color-paper-2\)\]/);
});

test('BUG-R22-04: App.tsx registers /exam-lobby/:sessionStudentId route instead of silent redirect to /', () => {
  const src = read('src/App.tsx');
  assert.match(src, /<Route path="\/exam-lobby\/:sessionStudentId" element=\{<ProtectedRoute><TakeExam \/><\/ProtectedRoute>\} \/>/);
});
