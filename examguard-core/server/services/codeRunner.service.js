const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawn, spawnSync } = require('child_process');

/**
 * =========================================================================
 * CODE RUNNER SERVICE
 * Thực thi kiểm thử (Testcase Sandbox) an toàn, giới hạn thời gian (2000ms)
 * cho các bài lập trình Python, JavaScript và C/C++ (khi có g++/gcc).
 * =========================================================================
 */

const EXECUTION_TIMEOUT_MS = 2000;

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

function runProcessWithTimeout(command, args, stdinText = '', timeoutMs = EXECUTION_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { windowsHide: true });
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
      resolve({ code: -1, stdout, stderr: err.message, timedOut });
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

  for (const tc of testCases) {
    const rawInput = String(tc.input ?? '');
    const expected = String(tc.expectedOutput ?? '').trim();
    const logs = [];
    let error = null;

    try {
      const stdinLines = rawInput.split(/\r?\n/);
      let lineCursor = 0;

      const sandbox = {
        console: {
          log: (...args) =>
            logs.push(
              args
                .map((a) => (typeof a === 'object' && a !== null ? JSON.stringify(a) : String(a)))
                .join(' ')
            )
        },
        readline: () => (lineCursor < stdinLines.length ? stdinLines[lineCursor++] : ''),
        input: () => (lineCursor < stdinLines.length ? stdinLines[lineCursor++] : ''),
        Math,
        JSON,
        Number,
        String,
        Boolean,
        Array,
        Object,
        Map,
        Set,
        parseInt,
        parseFloat,
        isNaN,
        isFinite
      };

      const ctx = vm.createContext(sandbox);
      vm.runInContext(code, ctx, { timeout: 1500 });

      // Nếu code chỉ định nghĩa hàm mà chưa console.log -> tự gọi hàm với tham số trong input
      if (logs.length === 0 && fnName && typeof ctx[fnName] === 'function') {
        const args = parseInputValues(rawInput);
        const ret = ctx[fnName](...args);
        if (ret !== undefined) {
          logs.push(typeof ret === 'object' && ret !== null ? JSON.stringify(ret) : String(ret));
        }
      }
    } catch (err) {
      error = err.message || 'Lỗi thực thi JavaScript';
    }

    const actual = logs.join('\n').trim();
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

      fs.writeFileSync(scriptPath, fullScript, 'utf-8');
      const runRes = await runProcessWithTimeout(pyCmd, ['-I', '-B', scriptPath], stdinToSend);

      const actual = (runRes.stdout || '').trim();
      let error = null;
      if (runRes.timedOut) {
        error = 'Quá thời gian thực thi (Time Limit Exceeded > 2s)';
      } else if (runRes.code !== 0) {
        error = (runRes.stderr || `Mã thoát ${runRes.code}`).trim();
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

async function runCppOrCTestCases(code, lang, testCases) {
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

  try {
    fs.writeFileSync(srcPath, code, 'utf-8');
    const compileArgs = lang === 'c' ? [srcPath, '-O2', '-o', exePath] : [srcPath, '-std=c++17', '-O2', '-o', exePath];
    const compRes = await runProcessWithTimeout(compiler, compileArgs, '', 5000);

    if (compRes.code !== 0) {
      const compileErr = (compRes.stderr || 'Lỗi biên dịch').trim();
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

      const runRes = await runProcessWithTimeout(exePath, [], stdinVal);
      const actual = (runRes.stdout || '').trim();
      let error = null;
      if (runRes.timedOut) {
        error = 'Quá thời gian thực thi (> 2s)';
      } else if (runRes.code !== 0) {
        error = (runRes.stderr || `Runtime Error (${runRes.code})`).trim();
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
      totalCount: testCases.length,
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
  checkBinaryAvailable
};
