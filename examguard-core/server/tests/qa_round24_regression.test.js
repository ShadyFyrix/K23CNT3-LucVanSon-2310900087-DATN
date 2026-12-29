const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const REPO_ROOT = path.resolve(ROOT, '..');
const readCore = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const readRepo = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

test('LOW-01 (Round 24): examguard-ai/app/config.py loads .env with override=False so shell/container env takes precedence', () => {
  const src = readRepo('examguard-ai/app/config.py');
  assert.doesNotMatch(src, /load_dotenv\([^)]*override=True/);
  assert.match(src, /load_dotenv\(dotenv_path=root_env_file,\s*override=False\)/);
  assert.match(src, /load_dotenv\(dotenv_path=local_env_file,\s*override=False\)/);
});

test('LOW-02 (Round 24): department & academicBatch controllers return HTTP 409 on MongoDB duplicate key (11000)', () => {
  const deptSrc = readCore('server/controllers/department.controller.js');
  assert.match(deptSrc, /error\.code === 11000[\s\S]*?res\.status\(409\)/);
  assert.match(deptSrc, /DUPLICATE_DEPARTMENT/);

  const batchSrc = readCore('server/controllers/academicBatch.controller.js');
  assert.match(batchSrc, /error\.code === 11000[\s\S]*?res\.status\(409\)/);
  assert.match(batchSrc, /DUPLICATE_BATCH/);
});

test('LOW-03 (Round 24): uploadSubmissionFile returns HTTP 422 when file inspection fails', () => {
  const subCtrl = readCore('server/controllers/examSubmission.controller.js');
  assert.match(
    subCtrl,
    /if\s*\(\s*!inspection\.ok\s*\)\s*\{\s*return\s+res\.status\(422\)\.json\(\{[\s\S]*?code:\s*inspection\.code/
  );
});
