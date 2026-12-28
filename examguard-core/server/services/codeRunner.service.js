const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

/**
 * =========================================================================
 * CODE RUNNER SERVICE
 * Thực thi kiểm thử (Testcase Sandbox) an toàn, cô lập tiến trình con +
 * xóa sạch biến môi trường bí mật, giới hạn thời gian (2000ms) & bộ nhớ (64MB)
 * cho các bài lập trình Python, JavaScript và C/C++ (khi có g++/gcc).
 * =========================================================================
 */

const EXECUTION_TIMEOUT_MS = 2000;
const MAX_CODE_BYTES = 64 * 1024;
const MAX_TEST_CASES = 20;
const NODE_MAJOR_VERSION = Number(String(process.versions?.node || '0').split('.')[0]) || 0;
const NODE_PERMISSION_FLAG =
  NODE_MAJOR_VERSION >= 22
    ? '--permission'
    : NODE_MAJOR_VERSION >= 20
    ? '--experimental-permission'
    : null;

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function addPathVariants(set, p) {
  if (!p) return;
  const raw = String(p);
  set.add(raw);
  set.add(raw.replace(/\\/g, '/'));
  set.add(raw.replace(/\//g, '\\'));
  try {
    if (fs.existsSync(raw)) {
      const real = fs.realpathSync(raw);
      set.add(real);
      set.add(real.replace(/\\/g, '/'));
      set.add(real.replace(/\//g, '\\'));
    }
  } catch {}
}

function sanitizeSandboxStderr(stderr, { tmpDir = '', filePath = '', replacement = '<solution>' } = {}) {
  if (!stderr) return '';
  let out = String(stderr);
  const flags = process.platform === 'win32' ? 'gi' : 'g';

  const fileVariants = new Set();
  addPathVariants(fileVariants, filePath);
  for (const variant of [...fileVariants].sort((a, b) => b.length - a.length)) {
    if (variant) {
      out = out.replace(new RegExp(escapeRegExp(variant), flags), replacement);
    }
  }

  const dirVariants = new Set();
  addPathVariants(dirVariants, tmpDir);
  addPathVariants(dirVariants, os.tmpdir());
  for (const variant of [...dirVariants].sort((a, b) => b.length - a.length)) {
    if (variant) {
      const trimmed = variant.replace(/[\\/]+$/, '');
      if (trimmed) {
        out = out.replace(new RegExp(escapeRegExp(trimmed), flags), '<sandbox>');
      }
    }
  }

  // Fallback: mask any remaining sandbox temp folder references (e.g. Windows 8.3 short paths)
  out = out.replace(
    /(?:[A-Za-z]:)?[^\r\n"':()]*[\\/]+eg-(?:py|js|cpp)-[A-Za-z0-9_-]+(?:[\\/]+(?:run_\d+\.(?:py|js)|main\.(?:cpp|c|exe|out)))?/gi,
    (match) => (/run_\d+\.|main\./i.test(match) ? replacement : '<sandbox>')
  );

  return out;
}

function buildSandboxEnv() {
  const env = {
    PATH: process.env.PATH || '',
    TEMP: process.env.TEMP || os.tmpdir(),
    TMP: process.env.TMP || os.tmpdir(),
    PYTHONIOENCODING: 'utf-8',
    NODE_NO_WARNINGS: '1'
  };
  if (process.env.SYSTEMROOT) env.SYSTEMROOT = process.env.SYSTEMROOT;
  if (process.env.COMSPEC) env.COMSPEC = process.env.COMSPEC;
  return env;
}

function checkBinaryAvailable(bin) {
  try {
    const res = spawnSync(bin, ['--version'], {
      timeout: 1500,
      windowsHide: true,
      encoding: 'utf-8'
    });
    return res.status === 0;
  } catch {
    return false;
  }
}

function parseInputValues(rawInput = '') {
  const s = String(rawInput || '').trim();
  if (!s) return [];
  // Hỗ trợ dạng "n = 5" hoặc "a = 3, b = 4" hoặc "5" hoặc "3, 4"
  const parts = s.split(/[\n,;]+/).map((p) => p.trim()).filter(Boolean);
  return parts.map((part) => {
    const eqIdx = part.indexOf('=');
    const valStr = eqIdx >= 0 ? part.slice(eqIdx + 1).trim() : part;
    if (/^-?\d+(\.\d+)?$/.test(valStr)) return Number(valStr);
    if (valStr === 'true') return true;
    if (valStr === 'false') return false;
    if ((valStr.startsWith('"') && valStr.endsWith('"')) || (valStr.startsWith("'") && valStr.endsWith("'"))) {
      return valStr.slice(1, -1);
    }
    try {
      return JSON.parse(valStr);
    } catch {
      return valStr;
    }
  });
}

function runProcessWithTimeout(command, args, stdinText = '', timeoutMs = EXECUTION_TIMEOUT_MS, cwd = os.tmpdir()) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      windowsHide: true,
      cwd,
      env: buildSandboxEnv()
    });
    let stdout = '';
    let stderr = '';
    let finished = false;
    let timedOut = false;

    const timer = setTimeout(() => {
      if (!finished) {
        timedOut = true;
        try {
          child.kill('SIGKILL');
        } catch {}
      }
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      if (stdout.length < 32768) stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 32768) stderr += chunk.toString();
    });

    child.on('error', (err) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      const safeErr = sanitizeSandboxStderr(err.message, { tmpDir: cwd });
      resolve({ code: -1, stdout, stderr: safeErr, timedOut });
    });

    child.on('close', (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });

    if (stdinText) {
      try {
        child.stdin.write(String(stdinText));
      } catch {}
    }
    try {
      child.stdin.end();
    } catch {}
  });
}

function detectFirstJsFunctionName(code) {
  const m1 = code.match(/function\s+([A-Za-z_$][\w$]*)\s*\(/);
  if (m1) return m1[1];
  const m2 = code.match(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/);
  if (m2) return m2[1];
  return null;
}

function detectFirstPyFunctionName(code) {
  const m = code.match(/^\s*def\s+([A-Za-z_]\w*)\s*\(/m);
  return m ? m[1] : null;
}

async function runJsTestCases(code, testCases) {
  const results = [];
  const fnName = detectFirstJsFunctionName(code);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-js-'));

  try {
    for (let idx = 0; idx < testCases.length; idx++) {
      const tc = testCases[idx];
      const rawInput = String(tc.input ?? '');
      const expected = String(tc.expectedOutput ?? '').trim();
      const scriptPath = path.join(tmpDir, `run_${idx}.js`);
      const parsedArgsJson = JSON.stringify(parseInputValues(rawInput));

      const harness = `
(() => {
  const Module = require('module');
  if (typeof Module.registerHooks === 'function') {
    Module.registerHooks({
      resolve(specifier) {
        const err = new Error('PermissionError: Dynamic import "' + String(specifier || '') + '" bị chặn trong Sandbox!');
        err.code = 'ERR_SANDBOX_BLOCKED';
        throw err;
      },
      load(url) {
        const err = new Error('PermissionError: ESM load "' + String(url || '') + '" bị chặn trong Sandbox!');
        err.code = 'ERR_SANDBOX_BLOCKED';
        throw err;
      }
    });
  }
  Module._load = function (request) {
    const clean = String(request || '').replace(/^node:/, '');
    const err = new Error('PermissionError: Module "' + clean + '" bị chặn trong môi trường Sandbox khảo thí!');
    err.code = 'ERR_SANDBOX_BLOCKED';
    throw err;
  };
  try {
    if (require && require.cache) {
      for (const k of Object.keys(require.cache)) { delete require.cache[k]; }
      Object.defineProperty(require, 'cache', {
        value: Object.freeze(Object.create(null)),
        configurable: false,
        writable: false
      });
    }
  } catch {}
  try {
    Object.defineProperty(Error, 'prepareStackTrace', {
      value: undefined,
      configurable: false,
      writable: false
    });
  } catch {}
  for (const g of ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest', 'BroadcastChannel', 'Worker']) {
    try { delete globalThis[g]; } catch {}
  }
  for (const fn of [
    'getBuiltinModule', 'binding', '_linkedBinding', 'dlopen', 'kill', '_kill',
    'chdir', 'reallyExit', 'loadEnvFile', '_debugProcess', '_debugEnd', '_rawDebug',
    'openStdin', 'umask', 'initgroups', 'setuid', 'setgid', 'seteuid', 'setegid', 'setgroups'
  ]) {
    try {
      Object.defineProperty(process, fn, {
        value: () => {
          const err = new Error('PermissionError: process.' + fn + ' bị chặn trong Sandbox!');
          err.code = 'ERR_SANDBOX_BLOCKED';
          throw err;
        },
        configurable: false,
        writable: false
      });
    } catch {}
  }
  const scrubbedProps = {
    env: Object.freeze(Object.create(null)),
    mainModule: undefined,
    execPath: '',
    execArgv: Object.freeze([]),
    argv: Object.freeze(['node', '<solution.js>']),
    moduleLoadList: Object.freeze([]),
    report: undefined,
    cwd: () => '/'
  };
  for (const [prop, val] of Object.entries(scrubbedProps)) {
    try {
      Object.defineProperty(process, prop, {
        value: val,
        configurable: false,
        writable: false
      });
    } catch {}
  }
})();
const __egLines = ${JSON.stringify(rawInput.split(/\r?\n/))};
let __egCursor = 0;
globalThis.readline = () => (__egCursor < __egLines.length ? __egLines[__egCursor++] : '');
globalThis.input = globalThis.readline;
const __egOrigLog = console.log.bind(console);
let __egHasOutput = false;
console.log = (...args) => {
  __egHasOutput = true;
  __egOrigLog(...args.map((a) => (typeof a === 'object' && a !== null ? JSON.stringify(a) : String(a))));
};
${code}
;
if (!__egHasOutput && ${JSON.stringify(fnName || '')}) {
  try {
    const __egFn = typeof ${fnName || '__eg_no_fn'} === 'function' ? ${fnName || '__eg_no_fn'} : null;
    if (__egFn) {
      const __egArgs = JSON.parse(${JSON.stringify(parsedArgsJson)});
      const __egRet = __egFn(...__egArgs);
      if (__egRet !== undefined) {
        console.log(__egRet);
      }
    }
  } catch (e) {
    console.error(e && e.message ? e.message : String(e));
    process.exit(1);
  }
}
`;
      fs.writeFileSync(scriptPath, harness, 'utf-8');
      const realScriptPath = fs.existsSync(scriptPath) ? fs.realpathSync(scriptPath) : scriptPath;
      const nodeArgs = NODE_PERMISSION_FLAG
        ? [NODE_PERMISSION_FLAG, `--allow-fs-read=${realScriptPath}`, '--max-old-space-size=64', realScriptPath]
        : ['--max-old-space-size=64', realScriptPath];
      const runRes = await runProcessWithTimeout(
        process.execPath,
        nodeArgs,
        rawInput,
        EXECUTION_TIMEOUT_MS,
        tmpDir
      );

      const rawActual = (runRes.stdout || '').trim();
      const actual = rawActual
        ? sanitizeSandboxStderr(rawActual, {
            tmpDir,
            filePath: scriptPath,
            replacement: '<solution.js>'
          }).trim()
        : '';
      let error = null;
      if (runRes.timedOut) {
        error = 'Quá thời gian thực thi (Time Limit Exceeded > 2s)';
      } else if (runRes.code !== 0) {
        const cleanStderr = sanitizeSandboxStderr(runRes.stderr, {
          tmpDir,
          filePath: scriptPath,
          replacement: '<solution.js>'
        });
        error = (cleanStderr || `Lỗi thực thi JavaScript (mã thoát ${runRes.code})`).trim();
      }

      const passed = !error && actual === expected;
      results.push({
        input: rawInput,
        expected,
        actual: error ? `Lỗi: ${error}` : actual,
        passed,
        error,
        isHidden: Boolean(tc.isHidden)
      });
    }
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }

  return results;
}

async function runPythonTestCases(code, testCases) {
  const pyCmd = checkBinaryAvailable('python')
    ? 'python'
    : checkBinaryAvailable('python3')
    ? 'python3'
    : null;

  if (!pyCmd) {
    return {
      compilerUnavailable: true,
      message: 'Máy chủ chưa tìm thấy Python runtime trong PATH.',
      results: []
    };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-py-'));
  const results = [];
  const fnName = detectFirstPyFunctionName(code);
  const usesPrint = /\bprint\s*\(/.test(code);
  const usesInput = /\binput\s*\(|\bsys\.stdin\b/.test(code);

  try {
    for (let idx = 0; idx < testCases.length; idx++) {
      const tc = testCases[idx];
      const rawInput = String(tc.input ?? '');
      const expected = String(tc.expectedOutput ?? '').trim();
      const scriptPath = path.join(tmpDir, `run_${idx}.py`);

      let fullScript = code;
      let stdinToSend = rawInput;

      if (!usesPrint && !usesInput && fnName) {
        const argsJson = JSON.stringify(parseInputValues(rawInput));
        fullScript += `\n\nimport json as _eg_json\n_eg_args = _eg_json.loads(${JSON.stringify(argsJson)})\n_eg_res = ${fnName}(*_eg_args)\nif _eg_res is not None:\n    print(_eg_res)\n`;
        stdinToSend = '';
      }

      const pySandboxBootstrap = [
        'def _eg_boot():',
        '    import sys as _eg_sys, os as _eg_os',
        '    _eg_abs = _eg_os.path.abspath',
        '    _eg_nc = _eg_os.path.normcase',
        '    _eg_sep = _eg_os.sep',
        '    _eg_std = tuple(_eg_nc(_eg_abs(p)) + _eg_sep for p in {_eg_sys.prefix, _eg_sys.base_prefix, _eg_sys.exec_prefix, _eg_sys.base_exec_prefix} if p)',
        '    for _m in ("winreg", "_winapi", "msvcrt", "_posixsubprocess", "subprocess", "socket", "_socket", "ssl", "_ssl", "ctypes", "_ctypes", "urllib", "http", "shutil", "webbrowser", "sqlite3", "_sqlite3", "mmap", "multiprocessing", "_multiprocessing", "_overlapped", "_imp"):',
        '        _eg_sys.modules.pop(_m, None)',
        '    def _eg_in_std(p):',
        '        if not isinstance(p, str): return False',
        '        ap = _eg_nc(_eg_abs(p))',
        '        if not ap.startswith(_eg_std): return False',
        '        norm_sl = ap.replace("\\\\", "/").rstrip("/")',
        '        if norm_sl.endswith("/site-packages") or "/site-packages/" in norm_sl or norm_sl.endswith("/dist-packages") or "/dist-packages/" in norm_sl:',
        '            return False',
        '        return True',
        '    _eg_blocked_mods = frozenset({',
        '        "_winapi", "winreg", "msvcrt", "_posixsubprocess", "subprocess", "_imp",',
        '        "socket", "_socket", "ssl", "_ssl", "ctypes", "_ctypes",',
        '        "urllib", "http", "ftplib", "poplib", "imaplib", "smtplib",',
        '        "telnetlib", "xmlrpc", "webbrowser", "sqlite3", "_sqlite3",',
        '        "mmap", "shutil", "multiprocessing", "_multiprocessing",',
        '        "pty", "fcntl", "resource", "syslog", "dbm", "_overlapped", "pdb", "antigravity"',
        '    })',
        '    _eg_blocked_prefixes = (',
        '        "_winapi.", "_posixsubprocess.", "msvcrt.", "_overlapped.", "multiprocessing.",',
        '        "subprocess.", "os.system", "os.spawn", "os.exec", "os.posix_spawn",',
        '        "os.fork", "os.kill", "os.startfile", "os.remove", "os.unlink",',
        '        "os.rmdir", "os.rename", "os.replace", "os.mkdir", "os.chmod", "os.chown",',
        '        "os.link", "os.symlink", "os.truncate", "os.utime",',
        '        "os.chdir", "os.putenv", "os.unsetenv", "shutil.", "socket.", "_socket.", "ssl.",',
        '        "urllib.", "http.", "ftplib.", "poplib.", "imaplib.", "smtplib.", "xmlrpc.",',
        '        "telnetlib.", "ctypes.", "winreg.", "mmap.", "webbrowser.", "sqlite3.",',
        '        "gc.get_objects", "gc.get_referrers", "gc.get_referents",',
        '        "sys._current_frames", "builtins.breakpoint", "pdb."',
        '    )',
        '    def _eg_guard(ev, args):',
        '        if ev == "import":',
        '            mod = str(args[0] or "") if args else ""',
        '            top = mod.split(".", 1)[0]',
        '            if mod in _eg_blocked_mods or top in _eg_blocked_mods:',
        '                raise PermissionError("Sandbox blocked import: " + mod)',
        '        elif ev == "open":',
        '            p = args[0] if len(args) > 0 else None',
        '            mode = args[1] if len(args) > 1 else ""',
        '            if (mode and any(c in str(mode) for c in "wa+x")) or not _eg_in_std(p):',
        '                raise PermissionError("Sandbox blocked file access")',
        '        elif ev in ("os.listdir", "os.scandir"):',
        '            if not args or not _eg_in_std(args[0]):',
        '                raise PermissionError("Sandbox blocked directory listing")',
        '        elif ev.startswith(_eg_blocked_prefixes):',
        '            raise PermissionError("Sandbox blocked: " + ev)',
        '    _eg_sys.addaudithook(_eg_guard)',
        '_eg_boot()',
        'del _eg_boot',
        `exec(compile(${JSON.stringify(fullScript)}, "<solution.py>", "exec"), {"__name__": "__main__", "__builtins__": __builtins__})`,
      ].join('\n');

      fs.writeFileSync(scriptPath, pySandboxBootstrap, 'utf-8');
      const runRes = await runProcessWithTimeout(pyCmd, ['-I', '-B', scriptPath], stdinToSend, EXECUTION_TIMEOUT_MS, tmpDir);

      const rawActual = (runRes.stdout || '').trim();
      const actual = rawActual
        ? sanitizeSandboxStderr(rawActual, {
            tmpDir,
            filePath: scriptPath,
            replacement: '<solution.py>'
          }).trim()
        : '';
      let error = null;
      if (runRes.timedOut) {
        error = 'Quá thời gian thực thi (Time Limit Exceeded > 2s)';
      } else if (runRes.code !== 0) {
        const cleanStderr = sanitizeSandboxStderr(runRes.stderr, {
          tmpDir,
          filePath: scriptPath,
          replacement: '<solution.py>'
        });
        error = (cleanStderr || `Mã thoát ${runRes.code}`).trim();
      }

      const passed = !error && actual === expected;
      results.push({
        input: rawInput,
        expected,
        actual: error ? `Lỗi: ${error}` : actual,
        passed,
        error,
        isHidden: Boolean(tc.isHidden)
      });
    }
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }

  return { compilerUnavailable: false, results };
}

const BLOCKED_CPP_INCLUDE_PREFIXES = new Set([
  'etc', 'proc', 'dev', 'var', 'root', 'home', 'tmp', 'usr', 'opt', 'mnt', 'boot', 'windows', 'users'
]);

function validateSafeCppOrCSource(code = '') {
  // 1. Quy đổi trigraph (??= -> #, ??/ -> \, ...) TRƯỚC khi nối dòng backslash-newline,
  //    sau đó loại bỏ chú thích /* ... */ và // ..., chuẩn hóa digraph %: -> #
  //    (chống lách qua #??/\ninclude, ??=??/\ninclude, /*c*/ #include, %:include)
  const normalized = String(code || '')
    .replace(/\?\?=/g, '#')
    .replace(/\?\?\//g, '\\')
    .replace(/\\\r?\n/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, '')
    .replace(/%:/g, '#');

  if (/^\s*#\s*(?:embed|import|include_next)\b/m.test(normalized)) {
    return {
      safe: false,
      reason: 'PermissionError: Chỉ thị tiền xử lý #embed / #import / #include_next bị chặn trong môi trường Sandbox khảo thí!'
    };
  }

  const includeLineRe = /^\s*#\s*include\b([^\n]*)/gm;
  let m;
  while ((m = includeLineRe.exec(normalized)) !== null) {
    const arg = String(m[1] || '').trim();
    const angleMatch = arg.match(/^<([^>]+)>$/);
    if (!angleMatch) {
      return {
        safe: false,
        reason: `PermissionError: Chỉ thị #include "${arg}" (tệp cục bộ hoặc macro) bị chặn trong môi trường Sandbox khảo thí!`
      };
    }
    const hdr = String(angleMatch[1] || '').trim();
    if (
      !hdr ||
      hdr.startsWith('/') ||
      hdr.startsWith('\\') ||
      hdr.includes('..') ||
      hdr.includes('\\') ||
      hdr.includes(':') ||
      !/^[A-Za-z0-9_+.]+(?:\/[A-Za-z0-9_+.]+)?$/.test(hdr)
    ) {
      return {
        safe: false,
        reason: `PermissionError: Đường dẫn header không an toàn <#include <${hdr}>> bị chặn trong Sandbox!`
      };
    }
    const firstSeg = hdr.split('/')[0].toLowerCase();
    if (BLOCKED_CPP_INCLUDE_PREFIXES.has(firstSeg)) {
      return {
        safe: false,
        reason: `PermissionError: Thư viện/đường dẫn hệ thống <#include <${hdr}>> bị chặn trong Sandbox!`
      };
    }
  }
  return { safe: true };
}

async function runCppOrCTestCases(code, lang, testCases) {
  const safety = validateSafeCppOrCSource(code);
  if (!safety.safe) {
    return {
      compilerUnavailable: false,
      results: testCases.map((tc) => ({
        input: String(tc.input ?? ''),
        expected: String(tc.expectedOutput ?? '').trim(),
        actual: `Lỗi biên dịch: ${safety.reason}`,
        passed: false,
        error: safety.reason,
        isHidden: Boolean(tc.isHidden)
      }))
    };
  }

  const compiler = lang === 'c' ? 'gcc' : 'g++';
  if (!checkBinaryAvailable(compiler)) {
    return {
      compilerUnavailable: true,
      message: `Máy chủ hiện chưa cài đặt trình biên dịch ${compiler} cho ngôn ngữ ${lang.toUpperCase()}. Bạn có thể dùng Python / JavaScript để chạy kiểm thử tự động tức thì, hoặc giữ ${lang.toUpperCase()} để chấm rà soát bán tự động.`,
      results: []
    };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-cpp-'));
  const ext = lang === 'c' ? '.c' : '.cpp';
  const srcPath = path.join(tmpDir, `main${ext}`);
  const exePath = path.join(tmpDir, process.platform === 'win32' ? 'main.exe' : 'main.out');
  const results = [];

  const replacement = lang === 'c' ? '<solution.c>' : '<solution.cpp>';

  try {
    fs.writeFileSync(srcPath, code, 'utf-8');
    const compileArgs = lang === 'c'
      ? [srcPath, '-O2', '-fno-diagnostics-show-caret', '-o', exePath]
      : [srcPath, '-std=c++17', '-O2', '-fno-diagnostics-show-caret', '-o', exePath];
    const compRes = await runProcessWithTimeout(compiler, compileArgs, '', 5000, tmpDir);

    if (compRes.code !== 0) {
      const cleanCompileStderr = sanitizeSandboxStderr(compRes.stderr, {
        tmpDir,
        filePath: srcPath,
        replacement
      });
      const compileErr = (cleanCompileStderr || 'Lỗi biên dịch').trim();
      for (const tc of testCases) {
        results.push({
          input: String(tc.input ?? ''),
          expected: String(tc.expectedOutput ?? '').trim(),
          actual: `Lỗi biên dịch: ${compileErr}`,
          passed: false,
          error: compileErr,
          isHidden: Boolean(tc.isHidden)
        });
      }
      return { compilerUnavailable: false, results };
    }

    for (const tc of testCases) {
      const rawInput = String(tc.input ?? '');
      const expected = String(tc.expectedOutput ?? '').trim();
      // Nếu input dạng "n = 5" và chương trình đọc stdin, rút trích số/giá trị sạch để truyền stdin
      const stdinVal = /^\s*[A-Za-z_]\w*\s*=/.test(rawInput)
        ? parseInputValues(rawInput).join('\n')
        : rawInput;

      const runRes = await runProcessWithTimeout(exePath, [], stdinVal, EXECUTION_TIMEOUT_MS, tmpDir);
      const rawActual = (runRes.stdout || '').trim();
      const actual = rawActual
        ? sanitizeSandboxStderr(rawActual, {
            tmpDir,
            filePath: exePath,
            replacement
          }).trim()
        : '';
      let error = null;
      if (runRes.timedOut) {
        error = 'Quá thời gian thực thi (> 2s)';
      } else if (runRes.code !== 0) {
        const cleanRunStderr = sanitizeSandboxStderr(runRes.stderr, {
          tmpDir,
          filePath: exePath,
          replacement
        });
        error = (cleanRunStderr || `Runtime Error (${runRes.code})`).trim();
      }
      results.push({
        input: rawInput,
        expected,
        actual: error ? `Lỗi: ${error}` : actual,
        passed: !error && actual === expected,
        error,
        isHidden: Boolean(tc.isHidden)
      });
    }
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }

  return { compilerUnavailable: false, results };
}

async function runCodeTests({ code = '', language = 'python', testCases = [] }) {
  if (!code || !String(code).trim()) {
    return {
      success: false,
      message: 'Chưa có mã nguồn để chạy kiểm thử!',
      results: [],
      passedCount: 0,
      totalCount: Array.isArray(testCases) ? testCases.length : 0,
      allPassed: false
    };
  }

  if (Buffer.byteLength(String(code), 'utf8') > MAX_CODE_BYTES) {
    return {
      success: false,
      message: 'Mã nguồn vượt quá giới hạn kích thước tối đa (64KB)!',
      results: [],
      passedCount: 0,
      totalCount: 0,
      allPassed: false
    };
  }

  if (!Array.isArray(testCases) || testCases.length === 0) {
    return {
      success: false,
      message: 'Chưa cấu hình bộ kiểm thử (testCases) nào!',
      results: [],
      passedCount: 0,
      totalCount: 0,
      allPassed: false
    };
  }

  if (testCases.length > MAX_TEST_CASES) {
    return {
      success: false,
      message: `Số lượng bộ kiểm thử vượt quá giới hạn tối đa (${MAX_TEST_CASES})!`,
      results: [],
      passedCount: 0,
      totalCount: testCases.length,
      allPassed: false
    };
  }

  const lang = String(language || 'python').trim().toLowerCase();
  let results = [];
  let compilerUnavailable = false;
  let extraMessage = '';

  if (lang === 'javascript' || lang === 'js' || lang === 'node') {
    results = await runJsTestCases(code, testCases);
  } else if (lang === 'python' || lang === 'py') {
    const pyOut = await runPythonTestCases(code, testCases);
    compilerUnavailable = Boolean(pyOut.compilerUnavailable);
    extraMessage = pyOut.message || '';
    results = pyOut.results || [];
  } else if (lang === 'cpp' || lang === 'c++' || lang === 'c') {
    const cppOut = await runCppOrCTestCases(code, lang === 'c' ? 'c' : 'cpp', testCases);
    compilerUnavailable = Boolean(cppOut.compilerUnavailable);
    extraMessage = cppOut.message || '';
    results = cppOut.results || [];
  } else {
    compilerUnavailable = true;
    extraMessage = `Ngôn ngữ "${language}" chưa hỗ trợ chạy tự động trên máy chủ; bài làm sẽ được lưu để giảng viên rà soát.`;
  }

  const passedCount = results.filter((r) => r.passed).length;
  const totalCount = testCases.length;
  const allPassed = !compilerUnavailable && totalCount > 0 && passedCount === totalCount;

  return {
    success: true,
    compilerUnavailable,
    language: lang,
    message: extraMessage || `Đã vượt qua ${passedCount}/${totalCount} bộ kiểm thử.`,
    results,
    passedCount,
    totalCount,
    allPassed
  };
}

module.exports = {
  runCodeTests,
  checkBinaryAvailable,
  sanitizeSandboxStderr,
  validateSafeCppOrCSource
};
