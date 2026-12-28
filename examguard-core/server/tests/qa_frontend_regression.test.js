const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC_ROOT = path.resolve(__dirname, '..', '..', 'src');
const MODELS_ROOT = path.resolve(__dirname, '..', 'models');

function readSrc(relPath) {
  return fs.readFileSync(path.join(SRC_ROOT, relPath), 'utf8');
}

// ============================================================================
// BUG-05: QuizArenaHost emits role: 'host' and guards pin updates
// ============================================================================
test('BUG-05: QuizArenaHost emits arena:join with role "host" and guards setPin', () => {
  const src = readSrc('pages/exam/QuizArenaHost.tsx');
  assert.match(src, /socket\.emit\(\s*['"]arena:join['"]\s*,\s*\{[^}]*role:\s*['"]host['"]/s);
  assert.equal(/role:\s*['"]teacher['"]/.test(src), false, 'Host must not emit role: "teacher"');
  assert.match(src, /if\s*\(\s*data\.pin\s*\)\s*setPin\s*\(\s*data\.pin\s*\)/);
});

// ============================================================================
// BUG-06: Campuses.tsx omits empty manager before POST /campuses
// ============================================================================
test('BUG-06: Campuses.tsx strips empty manager in handleSaveCampus', () => {
  const src = readSrc('pages/Campuses.tsx');
  assert.match(src, /String\s*\(\s*data\.manager\s*\|\|\s*['"]['"]\s*\)\.trim\(\)\s*===\s*['"]['"]/);
  assert.match(src, /delete\s+data\.manager/);
});

// ============================================================================
// BUG-07: Users, UserForm, Permissions do not hardcode closed BLUEPRINT_ROLES
// ============================================================================
test('BUG-07: Users.tsx, UserForm.tsx, and Permissions.tsx expose all /api/roles including inspector', () => {
  const usersSrc = readSrc('pages/Users.tsx');
  const userFormSrc = readSrc('components/forms/UserForm.tsx');
  const permSrc = readSrc('pages/Permissions.tsx');

  for (const [name, src] of [
    ['Users.tsx', usersSrc],
    ['UserForm.tsx', userFormSrc],
    ['Permissions.tsx', permSrc],
  ]) {
    assert.equal(
      /\bBLUEPRINT_ROLES\b/.test(src),
      false,
      `${name} must not filter roles through a closed BLUEPRINT_ROLES list`
    );
  }

  assert.match(usersSrc, /['"]inspector['"]/, 'Users.tsx should style/label the inspector role');
});

// ============================================================================
// BUG-08 & BUG-09: Layout & Dashboard role gating for academic & inspector
// ============================================================================
test('BUG-08 & BUG-09: Layout.tsx and Dashboard.tsx gate admin routes and provide dedicated inspector navigation', () => {
  const layoutSrc = readSrc('components/Layout.tsx');
  const dashSrc = readSrc('pages/Dashboard.tsx');

  // BUG-08: /permissions and /settings gated to admin/superadmin in Layout & Dashboard
  assert.match(layoutSrc, /isAdmin|hasRole\(['"]admin['"]\)\s*\|\|\s*hasRole\(['"]superadmin['"]\)/);
  assert.match(dashSrc, /isAdmin|hasRole\(['"]admin['"]\)\s*\|\|\s*hasRole\(['"]superadmin['"]\)/);
  assert.equal(
    /const\s+defaultNavGroups[\s\S]*?path:\s*['"]\/permissions['"][\s\S]*?return\s+defaultNavGroups\s*;/.test(layoutSrc) &&
      !/filter|isAdmin|superadmin/.test(layoutSrc.slice(layoutSrc.indexOf('roleNavGroups'))),
    false,
    'Layout.tsx must filter admin-only links out of defaultNavGroups for non-admin roles'
  );

  // BUG-09: Layout handles inspector role in nav groups & display name
  assert.match(layoutSrc, /isInspector|hasRole\(['"]inspector['"]\)/);
  assert.match(layoutSrc, /case\s+['"]inspector['"]/);
  assert.match(layoutSrc, /Thanh tra Khảo thí/);
  assert.match(layoutSrc, /\/exam-timeline/);

  // BUG-09: Dashboard handles inspector role and routes to /exam-timeline
  assert.match(dashSrc, /isInspector|hasRole\(['"]inspector['"]\)/);
  assert.match(dashSrc, /\/exam-timeline/);
});

// ============================================================================
// BUG-10: TakeExam mobile topbar wrapping & FloatingProctorCamera clearance
// ============================================================================
test('BUG-10: TakeExam.tsx topbar wraps safely on mobile and FloatingProctorCamera clears footer controls', () => {
  const takeExamSrc = readSrc('pages/exam/TakeExam.tsx');
  const camSrc = readSrc('pages/exam/components/FloatingProctorCamera.tsx');

  assert.match(takeExamSrc, /flex-wrap/);
  assert.match(takeExamSrc, /min-h-\[3\.5rem\]|min-h-14/);
  assert.match(takeExamSrc, /pb-24|pb-28|pb-20/);

  assert.match(camSrc, /vw\s*<\s*(?:640|768)/);
  assert.equal(/y:\s*Math\.max\(72,\s*vh\s*-\s*230\)/.test(camSrc), false, 'Initial camera y must clear bottom footer');
});

// ============================================================================
// BUG-12: FaceKyc handleSelfKyc passes string department instead of Role object
// ============================================================================
test('BUG-12: FaceKyc.tsx extracts string roleLabel in handleSelfKyc', () => {
  const src = readSrc('pages/FaceKyc.tsx');
  assert.match(src, /typeof\s+u\.role\s*===\s*['"]string['"]/);
  assert.match(src, /u\.role\?\.displayName\s*\|\|\s*u\.role\?\.name/);
  assert.match(src, /department:\s*roleLabel/);
});

// ============================================================================
// BUG-13: Dashboard VIOLATION_LABELS covers all ExamViolation enum keys & YAxis width >= 160
// ============================================================================
test('BUG-13: Dashboard.tsx VIOLATION_LABELS covers all ExamViolationSchema enum types and sets YAxis width >= 160', () => {
  const violationModelSrc = fs.readFileSync(path.join(MODELS_ROOT, 'examViolation.model.js'), 'utf8');
  const enumBlockMatch = violationModelSrc.match(/type:\s*\{\s*type:\s*String,\s*enum:\s*\[([\s\S]*?)\]/);
  assert.ok(enumBlockMatch, 'Could not parse ExamViolationSchema type enum');
  const enumKeys = [...enumBlockMatch[1].matchAll(/'([A-Z0-9_]+)'/g)].map((m) => m[1]);
  assert.ok(enumKeys.length > 20, 'Expected full ExamViolation enum list');

  const dashSrc = readSrc('pages/Dashboard.tsx');
  const labelsBlockMatch = dashSrc.match(/const\s+VIOLATION_LABELS[^=]*=\s*\{([\s\S]*?)\};/);
  assert.ok(labelsBlockMatch, 'Could not locate VIOLATION_LABELS in Dashboard.tsx');
  const labelBlock = labelsBlockMatch[1];

  const missingKeys = enumKeys.filter((k) => !new RegExp(`\\b${k}\\s*:`).test(labelBlock));
  assert.deepEqual(missingKeys, [], `Dashboard.tsx VIOLATION_LABELS missing keys: ${missingKeys.join(', ')}`);

  const yAxisMatch = dashSrc.match(/<YAxis[^>]*\bwidth=\{(\d+)\}/);
  assert.ok(yAxisMatch, 'Expected numeric width prop on Recharts <YAxis>');
  assert.ok(Number(yAxisMatch[1]) >= 160, `Expected YAxis width >= 160, got ${yAxisMatch[1]}`);
});

// ============================================================================
// BUG-14: EduTechExamBuilder GEOMETRY_CANVAS template sets correctAnswers: [1]
// ============================================================================
test('BUG-14: EduTechExamBuilder.tsx GEOMETRY_CANVAS template selects index 1 (AH = 6.0 cm)', () => {
  const src = readSrc('pages/exam/components/EduTechExamBuilder.tsx');
  const geoIdx = src.indexOf('GEOMETRY_CANVAS:');
  assert.ok(geoIdx >= 0, 'GEOMETRY_CANVAS definition must exist');
  const slice = src.slice(geoIdx, geoIdx + 1200);
  assert.match(slice, /correctAnswers:\s*(?:useTemplate\s*\?\s*\[1\]\s*:\s*\[0\]|\[1\])/);
});

// ============================================================================
// BUG-15: LiveProctor violation log wraps long event names & maps newer enums
// ============================================================================
test('BUG-15: LiveProctor.tsx wraps violation titles and maps lockdown/surveillance enums', () => {
  const src = readSrc('pages/exam/LiveProctor.tsx');
  assert.match(src, /flex-wrap/);
  assert.match(src, /break-words|overflow-wrap:anywhere/);
  for (const key of [
    'REMOTE_CONTROL_APP_DETECTED',
    'UNAUTHORIZED_APP',
    'SCREEN_SHARE_STOPPED',
    'SCREEN_SHARE_NOT_FULL',
    'CAMERA_TELEMETRY_LOST',
    'VIRTUAL_CAMERA_DETECTED',
    'TWIN_VERIFICATION_REQUIRED',
  ]) {
    assert.match(src, new RegExp(`\\b${key}\\s*:`), `LiveProctor.tsx missing label for ${key}`);
  }
});

// ============================================================================
// BUG-16: AuthContext skips /api/auth/refresh on /verify-report for Guests
// ============================================================================
test('BUG-16: AuthContext.tsx and useAuthStore.ts skip guest refresh on /verify-report without session hint', () => {
  const authCtxSrc = readSrc('context/AuthContext.tsx');
  const storeSrc = readSrc('store/useAuthStore.ts');

  assert.match(authCtxSrc, /\/verify-report/);
  assert.match(authCtxSrc, /localStorage\.getItem|sessionStorage\.getItem|hasLocalSessionHint|hasSessionHint|examguard_has_session/);
  assert.match(storeSrc, /localStorage\.(?:setItem|removeItem)/);
  assert.match(storeSrc, /examguard_has_session/);
});
