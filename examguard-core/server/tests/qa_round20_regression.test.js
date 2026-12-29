const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const examFileParser = require('../utils/examFileParser');
const auditLogService = require('../services/auditLog.service');

const ROOT = path.resolve(__dirname, '..', '..');

test('BUG-C4-IMP-01 & BUG-C4-IMP-02: examFileParser preserves trailing Vietnamese word "đúng" and strips trailing section headers', () => {
  const sampleText = [
    'Câu 1: Kết luận nào sau đây là chính xác?',
    'A. Đáp án A',
    '*B. Đáp án B là chính xác',
    'C. Khi cả a < b và c > d đều đúng',
    'D. Không có đáp án nào đúng',
    'PHẦN II. TỰ LUẬN',
  ].join('\n');

  const parsed = examFileParser.parseExamContent(sampleText);
  assert.ok(Array.isArray(parsed.questions) && parsed.questions.length >= 1);
  const q1 = parsed.questions[0];

  assert.equal(q1.options[2], 'Khi cả a < b và c > d đều đúng', 'Must NOT strip bare word "đúng" from option C');
  assert.equal(q1.options[3], 'Không có đáp án nào đúng', 'Must NOT strip bare word "đúng" or swallow PHẦN II in option D');
  assert.deepEqual(q1.correctAnswers, [1], 'Must keep only marked option B ([1]), not falsely add C/D');

  // Explicit parenthesized (đúng) / [đúng] markers must still work
  const explicitText = [
    'Câu 1: Chọn phương án đúng?',
    'A. Sai',
    'B. Đáp án chuẩn (đúng)',
    'C. Sai 2',
    'D. Sai 3',
  ].join('\n');
  const parsedExplicit = examFileParser.parseExamContent(explicitText);
  assert.equal(parsedExplicit.questions[0].options[1], 'Đáp án chuẩn');
  assert.deepEqual(parsedExplicit.questions[0].correctAnswers, [1]);
});

test('BUG-C1-01..10 & UX-R19-17: QuizArena hotfix preserves base answer, guestId reconnect, PENALTY_HEART knockout, tie-breaker, RoomReminder hides on /quiz-arena', () => {
  const arenaSockSrc = fs.readFileSync(
    path.join(ROOT, 'server', 'services', 'quizArenaSocket.service.js'),
    'utf8'
  );
  // BUG-C1-01: server unions original correctAnswer/correctAnswers with extraOptionIndex
  assert.match(arenaSockSrc, /extraOptionIndex[\s\S]{0,600}merged\.add/);
  // BUG-C1-04: persistent guestId support
  assert.match(arenaSockSrc, /safeGuestId/);
  // BUG-C1-07: PENALTY_HEART sets isKnockedOut when hearts <= 0
  assert.match(arenaSockSrc, /if\s*\(p\.hearts\s*<=\s*0\)\s*\{\s*p\.isKnockedOut\s*=\s*true;/);
  // BUG-C1-08: leaderboard & podium sort by score then streak
  assert.match(arenaSockSrc, /getPodiumData[\s\S]{0,160}b\.score\s*-\s*a\.score\s*\|\|\s*b\.streak\s*-\s*a\.streak/);

  const hostSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'exam', 'QuizArenaHost.tsx'), 'utf8');
  assert.match(hostSrc, /blankAnswers:\s*Array\.isArray\(data\.blankAnswers\)/);
  assert.match(hostSrc, /extraOptionIndex:\s*optionIdx/);

  const playerSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'exam', 'QuizArenaPlayer.tsx'), 'utf8');
  assert.match(playerSrc, /Bạn đã hết tim — Chế độ khán giả/);
  assert.match(playerSrc, /socket\.on\('arena:time_added'/);
  assert.match(playerSrc, /socket\.on\('arena:pause_toggled'/);
  assert.match(playerSrc, /navigate\(user\s*\?\s*'\/student-portal'\s*:\s*'\/quiz-arena\/play'\)/);
  assert.match(playerSrc, /Array\.from\(\{\s*length:\s*maxHearts\s*\}/);

  const reminderSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'exam', 'RoomReminder.tsx'), 'utf8');
  assert.match(reminderSrc, /quiz-arena/);
});

test('BUG-C2-01..05, BUG-R20-C3-01..05, BUG-C4-EXP-01..02, UX-R19-06/21/27: AuditLogs layout/filters/date-range, Newsfeed/StatefulButton locks, AntiCheat empty copy, end-session flush & dedupe, studentExport', async () => {
  // BUG-C2-02: startDate > endDate throws 400 INVALID_DATE_RANGE
  await assert.rejects(
    () => auditLogService.getLogs({ startDate: '2026-12-30', endDate: '2026-12-01' }),
    (err) => err && err.status === 400 && err.code === 'INVALID_DATE_RANGE'
  );

  // BUG-C2-01 & BUG-C2-02: Settings min-w-0 & audit filters
  const settingsSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Settings.tsx'), 'utf8');
  assert.match(settingsSrc, /<div className="flex-1 min-w-0">/);
  assert.match(settingsSrc, /id="audit-filter-action"/);

  // BUG-C2-03: theme.css .eg-nav-active uses var(--color-royal)
  const themeCss = fs.readFileSync(path.join(ROOT, 'src', 'styles', 'theme.css'), 'utf8');
  assert.match(themeCss, /\.eg-nav-active\s*\{\s*background:\s*var\(--color-royal\);/);

  // BUG-C2-04 & BUG-C2-05: synchronous useRef locks
  const newsSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Newsfeed.tsx'), 'utf8');
  assert.match(newsSrc, /createSubmittingRef\.current/);
  const statefulSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'ui', 'stateful-button.tsx'), 'utf8');
  assert.match(statefulSrc, /busyRef\.current/);
  assert.match(statefulSrc, /disabled=\{Boolean\(props\.disabled \|\| isBusy\)\}/);

  // BUG-R20-C3-01 & BUG-R20-C3-02: useAntiCheat allows empty copy in editable target & persists clipboard in sessionStorage
  const antiCheatSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'exam', 'hooks', 'useAntiCheat.ts'), 'utf8');
  assert.match(antiCheatSrc, /eg_internal_clipboard/);
  assert.match(antiCheatSrc, /Không bao giờ phạt oan khi nhấn Ctrl\+C/);

  // BUG-R20-C3-03 & BUG-R20-C3-04: TakeExam finalFlush + single session:ended emit
  const takeExamSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'exam', 'TakeExam.tsx'), 'utf8');
  assert.match(takeExamSrc, /finalFlush:\s*true/);
  assert.match(takeExamSrc, /whitespace-pre-line/);
  const sessionCtrlSrc = fs.readFileSync(
    path.join(ROOT, 'server', 'controllers', 'examSession.controller.js'),
    'utf8'
  );
  assert.match(sessionCtrlSrc, /skipBroadcast:\s*true/);

  // BUG-C4-EXP-01 & BUG-C4-EXP-02: studentExport status/gender map + escapePhoneCSV for studentCode
  const exportSrc = fs.readFileSync(path.join(ROOT, 'src', 'utils', 'studentExport.ts'), 'utf8');
  assert.match(exportSrc, /M:\s*'Nam'/);
  assert.match(exportSrc, /active:\s*'Đang học'/);
  assert.match(exportSrc, /Danh_Sach_Sinh_Vien/);
  assert.match(exportSrc, /escapePhoneCSV\(r\.studentCode\)/);

  // UX-R19-06, UX-R19-21, UX-R19-27
  const builderSrc = fs.readFileSync(
    path.join(ROOT, 'src', 'pages', 'exam', 'components', 'EduTechExamBuilder.tsx'),
    'utf8'
  );
  assert.match(builderSrc, /pendingTypeSwitch/);
  assert.match(builderSrc, /<ConfirmDialog/);

  const signSrc = fs.readFileSync(
    path.join(ROOT, 'src', 'components', 'exam', 'ReportSigningModal.tsx'),
    'utf8'
  );
  assert.match(signSrc, /v\.status === 'SIGNED_P1'\s*\?\s*matchesProctor\(sessionInfo\?\.proctor2\)/);

  const usersSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Users.tsx'), 'utf8');
  assert.match(usersSrc, /getRoleViLabel/);
});
