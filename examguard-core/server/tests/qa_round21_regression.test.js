const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('BUG-R21-01: ReportSigningModal declares busyActionRef before early return (!isOpen)', () => {
  const src = read('src/components/exam/ReportSigningModal.tsx');
  const refIdx = src.indexOf('const busyActionRef = React.useRef(false);');
  const earlyReturnIdx = src.indexOf('if (!isOpen) return null;');
  assert.ok(refIdx > -1, 'busyActionRef must exist in ReportSigningModal.tsx');
  assert.ok(earlyReturnIdx > -1, 'early return (!isOpen) must exist');
  assert.ok(
    refIdx < earlyReturnIdx,
    'busyActionRef useRef hook MUST be called unconditionally before `if (!isOpen) return null;`'
  );
});

test('BUG-R21-02A & 02B: ExamSubmission schema has isAutoSubmitted/finalFlushed and saveProgress restricts grace flush + re-grades', () => {
  const modelSrc = read('server/models/examSubmission.model.js');
  assert.match(modelSrc, /isAutoSubmitted\s*:\s*\{\s*type:\s*Boolean,\s*default:\s*false\s*\}/);
  assert.match(modelSrc, /finalFlushed\s*:\s*\{\s*type:\s*Boolean,\s*default:\s*false\s*\}/);

  const sessionCtrl = read('server/controllers/examSession.controller.js');
  assert.match(sessionCtrl, /isAutoSubmitted\s*=\s*true|isAutoSubmitted:\s*true/);

  const subCtrl = read('server/controllers/examSubmission.controller.js');
  assert.match(subCtrl, /isAutoSubmitted\s*===\s*true/);
  assert.match(subCtrl, /!existingSubForFlush\.finalFlushed/);
  assert.match(subCtrl, /finalFlushed:\s*true/);
  assert.match(subCtrl, /ScoringStrategyFactory\.getStrategy/);
  assert.doesNotMatch(subCtrl, /require\(['"]\.\.\/services\/scoringStrategies['"]\)/);
  assert.match(subCtrl, /autoGradeScore:\s*calculatedScore/);
});

test('BUG-R21-03: CreateSessionModal and TakeExam guard submit handlers with synchronous useRef locks', () => {
  const createSrc = read('src/pages/exam/CreateSessionModal.tsx');
  assert.match(createSrc, /submitLockRef\s*=\s*(?:React\.)?useRef(?:<boolean>)?\(false\)/);
  assert.match(createSrc, /if\s*\(\s*submitLockRef\.current\s*\)\s*return;/);
  assert.match(createSrc, /submitLockRef\.current\s*=\s*true;/);
  assert.match(createSrc, /submitLockRef\.current\s*=\s*false;/);

  const takeSrc = read('src/pages/exam/TakeExam.tsx');
  assert.match(takeSrc, /finalSubmitLockRef\s*=\s*(?:React\.)?useRef(?:<boolean>)?\(false\)/);
  assert.match(takeSrc, /if\s*\([^)]*finalSubmitLockRef\.current[^)]*\)\s*return;/);
  assert.match(takeSrc, /finalSubmitLockRef\.current\s*=\s*true;/);
  assert.match(takeSrc, /finalSubmitLockRef\.current\s*=\s*false;/);
});

test('BUG-R21-04: FloatingProctorCamera collapses to top-right pill below 1400px to avoid covering question buttons at 1280x720 and 1366x768', () => {
  const src = read('src/pages/exam/components/FloatingProctorCamera.tsx');
  assert.match(src, /return\s+vw\s*<\s*640\s*\|\|\s*vw\s*<\s*1400;/);
  assert.match(src, /if\s*\(\s*vw\s*<\s*1400\s*\)\s*\{[\s\S]*?y:\s*68/);
  assert.match(src, /const\s+nowMobile\s*=\s*vw\s*<\s*1400;/);
});

test('BUG-R21-05: grading.service applyDiscipline restores examStudent.status when lifting SUSPENSION_0', () => {
  const src = read('server/services/grading.service.js');
  assert.match(
    src,
    /if\s*\(\s*disciplinePenalty\s*===\s*'SUSPENSION_0'\s*\)\s*\{\s*examStudent\.status\s*=\s*'SUSPENDED';\s*\}\s*else\s+if\s*\(\s*examStudent\.status\s*===\s*'SUSPENDED'\s*\)\s*\{[\s\S]*?examStudent\.status\s*=\s*'SUBMITTED';/
  );
  assert.match(src, /status:\s*examStudent\.status,/);
});

test('BUG-R21-06: ExamResult renders option text with whitespace-pre-line break-words instead of truncate', () => {
  const src = read('src/pages/exam/ExamResult.tsx');
  assert.doesNotMatch(src, /<span className="flex-1 truncate">\{opt\}<\/span>/);
  const matches = src.match(/<span className="flex-1 whitespace-pre-line break-words">\{opt\}<\/span>/g) || [];
  assert.equal(matches.length, 2, 'Both option lists in ExamResult.tsx must wrap long options');
});

test('BUG-R21-07: ExamPapers formats sub-1MB Word file sizes in KB instead of 0.01 MB', () => {
  const src = read('src/pages/exam/ExamPapers.tsx');
  assert.match(src, /fileSize\s*<\s*1024\s*\*\s*1024/);
  assert.match(src, /Math\.max\(1,\s*Math\.round\(fileSize\s*\/\s*1024\)\)\}\s*KB/);
});

test('BUG-R21-08: studentExport uses Cán bộ phụ trách instead of Sale/CSKH', () => {
  const src = read('src/utils/studentExport.ts');
  assert.doesNotMatch(src, /Sale\/CSKH/);
  assert.match(src, /'Cán bộ phụ trách'/);
});

test('BUG-R21-09: EduTechExamBuilder top toolbar wraps cleanly with tighter pills so Chạy thử and Lưu đề thi never overlap at 1280x720', () => {
  const src = read('src/pages/exam/components/EduTechExamBuilder.tsx');
  assert.match(src, /<header className="[^"]*flex flex-wrap items-center justify-between/);
  assert.match(src, /<div className="flex-1 min-w-0 flex flex-wrap items-center gap-1/);
});

test('BUG-R21-10: GradingReview header wraps cleanly below 2xl and table sets min-w-[1220px] with bordered sticky action column', () => {
  const src = read('src/pages/exam/GradingReview.tsx');
  assert.match(src, /<header className="flex flex-col 2xl:flex-row 2xl:items-end justify-between/);
  assert.match(src, /<table className="w-full min-w-\[1220px\] text-left text-xs">/);
  assert.match(src, /sticky right-0 z-20 bg-\[var\(--color-paper-2\)\] border-l border-\[var\(--color-rule\)\]/);
});

test('BUG-R21-11: Layout sidebar nav includes pb-10 bottom clearance so last menu item stays visible above footer at 720px', () => {
  const src = read('src/components/Layout.tsx');
  assert.match(src, /aria-label="Điều hướng chính"\s+className="flex-1 px-2\.5 pt-3 pb-10/);
});
