#!/usr/bin/env node
/**
 * ExamGuard AI — Static Security Regression Guardrail
 *
 * Quét nhanh mã nguồn (Backend, Frontend, Docker) trước khi commit / deploy
 * nhằm ngăn chặn tái phát các lỗ hổng bảo mật phổ biến.
 *
 * Cách dùng:
 *   node deploy/security-guard.mjs
 *   node deploy/security-guard.mjs --strict
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const STRICT_MODE = process.argv.includes('--strict');

const BACKEND_DIRS = ['examguard-core/server'];
const FRONTEND_DIRS = ['examguard-core/src'];
const DOCKER_FILES = [
  'docker-compose.yml',
  'examguard-core/Dockerfile',
  'examguard-ai/Dockerfile',
  'examguard-flask/Dockerfile',
];

const IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '__pycache__',
  'docs_datn',
  'graphify-out',
]);

function walkFiles(dir, extensions, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, extensions, out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (extensions.includes(ext) || extensions.includes(entry.name)) {
        out.push(full);
      }
    }
  }
  return out;
}

function rel(p) {
  return path.relative(ROOT, p).replace(/\\/g, '/');
}

function scanRegex(files, rule) {
  const hits = [];
  for (const file of files) {
    const r = rel(file);
    if (rule.excludePath && rule.excludePath.test(r)) continue;
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (!rule.scanComments && (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('#'))) {
        return;
      }
      if (rule.pattern.test(line) && !(rule.allowLine && rule.allowLine.test(line))) {
        hits.push({
          ruleId: rule.id,
          severity: rule.severity,
          file: r,
          line: idx + 1,
          message: rule.message,
          snippet: trimmed.slice(0, 140),
        });
      }
    });
  }
  return hits;
}

const backendFiles = BACKEND_DIRS.flatMap((d) => walkFiles(path.join(ROOT, d), ['.ts', '.js']));
const frontendFiles = FRONTEND_DIRS.flatMap((d) => walkFiles(path.join(ROOT, d), ['.ts', '.tsx', '.js', '.jsx']));
const dockerFiles = DOCKER_FILES.map((f) => path.join(ROOT, f)).filter((f) => fs.existsSync(f));

const findings = [];

// 1. BACKEND RULES
const backendRules = [
  {
    id: 'SEC-BE-01',
    severity: 'ERROR',
    pattern: /===\s*['"](password123|admin123|123456|1234)['"]/,
    message: 'Cấm mật khẩu mặc định hoặc so sánh mật khẩu plaintext.',
    excludePath: /seed|mock|test/i,
  },
  {
    id: 'SEC-BE-02',
    severity: 'ERROR',
    pattern: /req\.body\.(userRole|role)\s*\|\|\s*['"](SUPER_ADMIN|ADMIN|MANAGER)['"]|req\.user\?\.role\s*\|\|\s*['"](SUPER_ADMIN|ADMIN|MANAGER)['"]/,
    message: 'Cấm fallback vai trò quản trị khi thiếu req.user.',
  },
  {
    id: 'SEC-BE-03',
    severity: 'ERROR',
    pattern: /req\.headers\[['"]x-forwarded-for['"]\]/i,
    message: 'Cấm tự parse raw x-forwarded-for (dễ spoof IP); hãy cấu hình trust proxy và dùng req.ip.',
    excludePath: /logger/i,
  },
  {
    id: 'SEC-BE-04',
    severity: 'ERROR',
    pattern: /Object\.assign\s*\([^,]+,\s*req\.body\b/,
    message: 'Cấm Object.assign trực tiếp từ req.body (Mass Assignment); hãy lọc allowlist.',
  },
  {
    id: 'SEC-BE-05',
    severity: 'ERROR',
    pattern: /\bdebugOtp\b/,
    message: 'Cấm trả debugOtp trong API response.',
  },
];

// 2. DOCKER & INFRA RULES
const dockerRules = [
  {
    id: 'SEC-DK-01',
    severity: 'ERROR',
    pattern: /npm install -g npm@latest|--include=dev/,
    message: 'Cấm cài npm@latest hoặc --include=dev trong Dockerfile production.',
  },
  {
    id: 'SEC-DK-02',
    severity: 'ERROR',
    pattern: /--replSet.*--auth(?!.*--keyFile)/,
    message: 'MongoDB bật --replSet + --auth bắt buộc đi kèm --keyFile.',
  },
];

// 3. FRONTEND RULES
const feSeverity = STRICT_MODE ? 'ERROR' : 'WARN';
const frontendRules = [
  {
    id: 'SEC-FE-01',
    severity: feSeverity,
    pattern: /\.innerHTML\s*=|dangerouslySetInnerHTML/,
    message: 'Tránh .innerHTML / dangerouslySetInnerHTML với dữ liệu động; hãy dùng textContent hoặc DOMPurify.',
  },
];

for (const rule of backendRules) findings.push(...scanRegex(backendFiles, rule));
for (const rule of dockerRules) findings.push(...scanRegex(dockerFiles, rule));
for (const rule of frontendRules) findings.push(...scanRegex(frontendFiles, rule));

const errors = findings.filter((f) => f.severity === 'ERROR');
const warns = findings.filter((f) => f.severity === 'WARN');

console.log(`\nExamGuard Security Guardrail Scan (${STRICT_MODE ? 'STRICT' : 'STANDARD'} mode)`);
console.log(`Scanned: ${backendFiles.length} backend, ${frontendFiles.length} frontend, ${dockerFiles.length} docker files\n`);

for (const e of errors) {
  console.log(`[ERROR][${e.ruleId}] ${e.file}:${e.line} — ${e.message}\n  > ${e.snippet}`);
}
for (const w of warns) {
  console.log(`[WARN][${w.ruleId}] ${w.file}:${w.line} — ${w.message}\n  > ${w.snippet}`);
}

if (errors.length === 0) {
  console.log(`\nPASS: 0 blocking violations (${warns.length} warnings).\n`);
  process.exit(0);
} else {
  console.log(`\nFAILED: Fix ${errors.length} blocking security violation(s).\n`);
  process.exit(1);
}
