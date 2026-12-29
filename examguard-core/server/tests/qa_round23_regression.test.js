const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const express = require('express');
const jwt = require('jsonwebtoken');

const jwtConfig = require('../configs/jwt');
const envValidator = require('../configs/envValidator');
const {
  extractVerifiedRateLimitUid,
  createApiBaselineLimiter,
  createAuthLimiters,
} = require('../utils/rateLimitKey.helper');

const CORE_ROOT = path.resolve(__dirname, '../..');
const WORKSPACE_ROOT = path.resolve(CORE_ROOT, '..');
const readWorkspace = (rel) => fs.readFileSync(path.join(WORKSPACE_ROOT, rel), 'utf8');

async function postJson(baseUrl, pathname, body, headers = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

test('BUG-R23-C1-01/02: 30 distinct students sharing 1 NAT IP pass login + 330 authenticated API burst in production mode while per-account brute force & forged Bearer tokens are still blocked', async () => {
  const app = express();
  app.use(express.json());

  const apiBaselineLimiter = createApiBaselineLimiter({ isTest: false });
  const { authIpBurstLimiter, authStrictLimiter } = createAuthLimiters({ isTest: false });

  app.use('/api', apiBaselineLimiter);
  app.post('/api/auth/login', authIpBurstLimiter, authStrictLimiter, (req, res) => {
    const email = String(req.body?.email || '');
    const token = jwt.sign({ id: `uid_${email}`, email }, jwtConfig.secret, {
      algorithm: 'HS256',
      expiresIn: '1h',
    });
    res.json({ success: true, token });
  });
  app.post('/api/exam/save-progress', (req, res) => {
    res.json({ success: true, uid: extractVerifiedRateLimitUid(req) });
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. 30 distinct students logging in simultaneously behind 1 NAT IP (127.0.0.1)
    const loginResults = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        postJson(baseUrl, '/api/auth/login', { email: `sv${i + 1}@sinhvien.edu.vn`, password: 'x' })
      )
    );
    const login200 = loginResults.filter((r) => r.status === 200).length;
    assert.equal(login200, 30, `Expected all 30 distinct students to login 200 OK, got ${login200}`);

    // 2. All 30 students run concurrently, each sending 11 authenticated API requests (= 330 reqs -> 360 total in 60s window)
    const tokens = loginResults.map((r) => r.json.token);
    const perStudentResults = await Promise.all(
      tokens.map(async (token) => {
        const list = [];
        for (let k = 0; k < 11; k++) {
          list.push(
            await postJson(baseUrl, '/api/exam/save-progress', { q: k }, { Authorization: `Bearer ${token}` })
          );
        }
        return list;
      })
    );
    const apiResults = perStudentResults.flat();
    const api200 = apiResults.filter((r) => r.status === 200).length;
    const api429 = apiResults.filter((r) => r.status === 429).length;
    assert.equal(api200, 330, `Expected 330/330 authenticated NAT requests to pass, got ${api200} (429=${api429})`);
    assert.equal(api429, 0);

    // 3. Brute-force protection on a SINGLE account still blocks at attempt #21
    let lastStatus = 0;
    let lastCode = '';
    for (let attempt = 1; attempt <= 21; attempt++) {
      const r = await postJson(baseUrl, '/api/auth/login', { email: 'victim@examguard.edu.vn', password: 'wrong' });
      lastStatus = r.status;
      lastCode = r.json?.code || '';
      if (attempt <= 20) assert.equal(r.status, 200, `Attempt ${attempt} should not be rate-limited yet`);
    }
    assert.equal(lastStatus, 429);
    assert.equal(lastCode, 'TOO_MANY_AUTH_ATTEMPTS');

    // 4. Forged Bearer token MUST return null (falls back to IP bucket, cannot spoof arbitrary user buckets)
    const forgedReq = { headers: { authorization: 'Bearer invalid.forged.token' } };
    assert.equal(extractVerifiedRateLimitUid(forgedReq), null);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('BUG-R23-C1-03: authenticateStaticUpload (server.js) and optionalAuth (post.route.js) use decoded.iatMs for sub-second TokenBlacklist parity', () => {
  const serverSrc = readWorkspace('examguard-core/server/server.js');
  const postRouteSrc = readWorkspace('examguard-core/server/routes/post.route.js');

  assert.match(
    serverSrc,
    /const iat = decoded\.iatMs\s*\?\s*new Date\(decoded\.iatMs\)\s*:\s*\(decoded\.iat \? new Date\(decoded\.iat \* 1000\) : new Date\(0\)\);/
  );
  assert.match(
    postRouteSrc,
    /const iat = decoded\.iatMs\s*\?\s*new Date\(decoded\.iatMs\)\s*:\s*\(decoded\.iat \? new Date\(decoded\.iat \* 1000\) : new Date\(0\)\);/
  );
});

test('SEC-R23-C2-01: envValidator rejects REPLACE_WITH_* and dev example placeholders in NODE_ENV=production', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevTestKey = process.env.QA_R23_SECRET_PROBE;
  try {
    process.env.NODE_ENV = 'production';
    const badValues = [
      'REPLACE_WITH_RANDOM_64_HEX_JWT_SECRET',
      'REPLACE_WITH_RANDOM_64_HEX_REFRESH_SECRET',
      'REPLACE_WITH_RANDOM_64_HEX_INTERNAL_SECRET',
      'REPLACE_WITH_ANY_CUSTOM_TEMPLATE_VALUE',
      'examguard_dev_jwt_secret_change_in_production_32chars',
      'examguard_dev_refresh_secret_change_in_production_32chars',
    ];
    for (const bad of badValues) {
      process.env.QA_R23_SECRET_PROBE = bad;
      assert.throws(
        () => envValidator.getSecret('QA_R23_SECRET_PROBE', ''),
        /SECURITY ERROR/,
        `Expected production getSecret to reject placeholder: ${bad}`
      );
    }

    process.env.QA_R23_SECRET_PROBE = '9f8e7d6c5b4a3210fedcba9876543210abcd';
    assert.equal(
      envValidator.getSecret('QA_R23_SECRET_PROBE', ''),
      '9f8e7d6c5b4a3210fedcba9876543210abcd'
    );
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevTestKey === undefined) delete process.env.QA_R23_SECRET_PROBE;
    else process.env.QA_R23_SECRET_PROBE = prevTestKey;
  }
});

test('COMPAT-R23-C2-01, BUG-R23-C2-02 & OPS-R23-C1-01: local CCTV env templates, demo:reset completeness, and hardened run/stop bat scripts', () => {
  const demoSrc = readWorkspace('examguard-core/scripts/demo_hoidong.mjs');
  assert.match(demoSrc, /webhookCooldowns:\s*\{\}/);
  assert.match(demoSrc, /lastProctorFrameAt:\s*null/);
  assert.match(demoSrc, /lastTelemetryLostAlertAt:\s*null/);
  assert.match(demoSrc, /consecutiveNoFaceCount:\s*0/);
  assert.match(demoSrc, /resetSessionStudentsAndFiles\(sebSession,\s*SEB_CODE,\s*now\)/);

  const runBat = readWorkspace('run_system.bat');
  assert.match(runBat, /SERVE_STATIC=true/);
  assert.match(runBat, /http:\/\/127\.0\.0\.1:3011\/api\/hello/);
  assert.match(runBat, /NEED_WEB_BUILD/);

  const stopBat = readWorkspace('stop_system.bat');
  assert.match(stopBat, /Get-CimInstance Win32_Process -Filter \('ProcessId = ' \+ \$pidInt\)/);
  assert.match(stopBat, /Face AI Microservice\|ExamGuard Flask Service\|ExamGuard Core Web/);

  const flaskEnvEx = readWorkspace('examguard-flask/.env.example');
  const deployEnvEx = readWorkspace('.env.deploy.example');
  const camReadme = readWorkspace('tools/camera-sim/README_CAMERA_DEMO.md');
  assert.match(flaskEnvEx, /^ALLOW_LOCAL_CCTV_SOURCES=true/m);
  assert.match(deployEnvEx, /^ALLOW_LOCAL_CCTV_SOURCES=false/m);
  assert.match(camReadme, /ALLOW_LOCAL_CCTV_SOURCES=true/);
});
