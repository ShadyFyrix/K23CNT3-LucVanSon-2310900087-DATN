const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');

test('UX-R19-01..04 & UX-R19-18 & UX-R19-25: ThemeContext darkAzure split, dark select CSS, Toaster top-center, RoomReminder left, FloatingProctorCamera non-occluding defaults', () => {
  const themeSrc = fs.readFileSync(path.join(ROOT, 'src', 'context', 'ThemeContext.tsx'), 'utf8');
  assert.match(themeSrc, /azure:\s*'#b42a48'/);
  assert.match(themeSrc, /darkAzure:\s*'#fda4af'/);
  assert.match(themeSrc, /isDark\s*\?\s*selected\.darkAzure\s*:\s*selected\.azure/);

  const cssSrc = fs.readFileSync(path.join(ROOT, 'src', 'index.css'), 'utf8');
  assert.match(cssSrc, /\.dark select option/);

  const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'App.tsx'), 'utf8');
  assert.match(appSrc, /position="top-center"/);

  const reminderSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'exam', 'RoomReminder.tsx'), 'utf8');
  assert.match(reminderSrc, /bottom-4 left-4/);

  const pipSrc = fs.readFileSync(
    path.join(ROOT, 'src', 'pages', 'exam', 'components', 'FloatingProctorCamera.tsx'),
    'utf8'
  );
  assert.match(pipSrc, /if\s*\(vw\s*<\s*1024\)/);
  assert.match(pipSrc, /y:\s*68/);
});

test('UX-R19-05..10 & UX-R19-15..20 & UX-R19-30..31: TakeExam coding Tab, Lobby CTA, ExamResult student/override, ExamBuilder validation/type-switch, Dual-View grid, QuizArena FILL_IN_BLANK & maxStreak', () => {
  const takeExamSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'exam', 'TakeExam.tsx'), 'utf8');
  assert.match(takeExamSrc, /if\s*\(e\.key\s*===\s*'Tab'\)/);
  assert.match(takeExamSrc, /Khôi phục code mẫu/);
  assert.match(takeExamSrc, /max-h-48 overflow-y-auto/);

  const lobbySrc = fs.readFileSync(
    path.join(ROOT, 'src', 'pages', 'exam', 'components', 'ExamWaitingLobby.tsx'),
    'utf8'
  );
  assert.doesNotMatch(lobbySrc, /Vào Quét Mặt &amp; Thi/);

  const resultSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'exam', 'ExamResult.tsx'), 'utf8');
  assert.match(resultSrc, /overrideScoreError/);
  assert.match(resultSrc, /onSubmit=\{e => \{/);
  assert.match(resultSrc, /MULTIPLE_CHOICE:\s*'Trắc nghiệm'/);

  const builderSrc = fs.readFileSync(
    path.join(ROOT, 'src', 'pages', 'exam', 'components', 'EduTechExamBuilder.tsx'),
    'utf8'
  );
  assert.match(builderSrc, /firstInvalidIdx/);
  assert.match(builderSrc, /isNextOptionBased/);
  assert.match(builderSrc, /sticky bottom-0/);

  const papersSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'exam', 'ExamPapers.tsx'), 'utf8');
  assert.match(papersSrc, /grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3/);

  const arenaSockSrc = fs.readFileSync(
    path.join(ROOT, 'server', 'services', 'quizArenaSocket.service.js'),
    'utf8'
  );
  assert.match(arenaSockSrc, /function getArenaBlankSlotCount\(q\)/);
  assert.match(arenaSockSrc, /if\s*\(slotCount\s*===\s*1\)/);
  assert.match(arenaSockSrc, /socket\.on\('arena:host_reveal'/);

  const arenaHostSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'exam', 'QuizArenaHost.tsx'), 'utf8');
  assert.match(arenaHostSrc, /MỞ ĐÁP ÁN/);
  assert.match(arenaHostSrc, /\{podium\?\.top3 && \(/);

  const arenaPlayerSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'exam', 'QuizArenaPlayer.tsx'), 'utf8');
  assert.match(arenaPlayerSrc, /const \[maxStreak, setMaxStreak\] = useState\(0\)/);
  assert.match(arenaPlayerSrc, /\{maxStreak\} câu/);
});

test('UX-R19-11..14, UX-R19-21..29, UX-R19-32..35: Grading sticky col, LiveProctor IN_EXAM guard, VerifyReport dropzone, Signing eligibility, 3D legend/labels, mobile cards, passwords, AuditLogs', () => {
  const gradingSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'exam', 'GradingReview.tsx'), 'utf8');
  assert.match(gradingSrc, /sticky right-0/);
  assert.match(gradingSrc, /whitespace-nowrap[^>]*>\s*ẨN DANH/);

  const proctorSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'exam', 'LiveProctor.tsx'), 'utf8');
  assert.match(proctorSrc, /const alreadyEntered =/);
  assert.match(proctorSrc, /Đối chiếu KYC 1-1/);
  assert.match(proctorSrc, /Chống quá tải: Bật/);

  const verifySrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'VerifyReportPage.tsx'), 'utf8');
  assert.match(verifySrc, /onDragOver=/);
  assert.match(verifySrc, /onDrop=/);

  const signModalSrc = fs.readFileSync(
    path.join(ROOT, 'src', 'components', 'exam', 'ReportSigningModal.tsx'),
    'utf8'
  );
  assert.match(signModalSrc, /canCurrentUserSignNext/);

  const room3dSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'ExamRoom3D.tsx'), 'utf8');
  assert.match(room3dSrc, /mountRef\.current\?\.clientWidth/);
  assert.match(room3dSrc, /Nhãn bàn: Bật/);

  const userFormSrc = fs.readFileSync(path.join(ROOT, 'src', 'components', 'forms', 'UserForm.tsx'), 'utf8');
  assert.match(userFormSrc, /showPassword/);

  const portalSrc = fs.readFileSync(
    path.join(ROOT, 'src', 'pages', 'student', 'StudentPortalPage.tsx'),
    'utf8'
  );
  assert.match(portalSrc, /showPwdFields/);

  const settingsSrc = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'Settings.tsx'), 'utf8');
  assert.match(settingsSrc, /audit_logs/);
  assert.match(settingsSrc, /\/audit-logs\?/);
});
