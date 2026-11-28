import type { LintIssue, LintResult } from '../types/app';

// 執行前靜態安全與 MicroPython 相容性檢查器（Pre-Run Linter）

const FORBIDDEN_MODULES = [
  'numpy',
  'pandas',
  'pygame',
  'tkinter',
  'requests',
  'urllib',
  'subprocess',
  'pathlib',
  'dataclasses',
  'typing',
  'PIL',
  'cv2',
  'matplotlib',
  'scipy',
  'threading',
  'multiprocessing',
];

const DANGEROUS_PATTERNS: Array<{ regex: RegExp; message: string }> = [
  { regex: /\bos\.system\s*\(/, message: '禁止呼叫 os.system()' },
  { regex: /\beval\s*\(/, message: '安全限制：禁止使用 eval()' },
  { regex: /\bexec\s*\(/, message: '安全限制：禁止使用 exec()' },
  { regex: /\b__import__\s*\(/, message: '禁止使用動態 __import__()' },
  { regex: /\binput\s*\(/, message: '掌上裝置沒有鍵盤終端機，請改用三顆實體按鍵互動' },
  { regex: /bytearray\s*\(\s*(\d+)\s*\)/, message: '請檢查是否配置過大記憶體緩衝區（ESP32-C3 無 PSRAM）' },
];

export function lintPassportCode(code: string): LintResult {
  const issues: LintIssue[] = [];
  const lines = code.replace(/\r\n/g, '\n').split('\n');

  if (!code.trim()) {
    return {
      ok: false,
      issues: [{ line: 1, severity: 'error', message: '程式碼不能是空的' }],
    };
  }

  const hasPassportImport = /\bimport\s+passport\b|\bfrom\s+passport\s+import\b/.test(code);
  if (!hasPassportImport) {
    issues.push({
      line: 1,
      severity: 'error',
      message: '必須引入 import passport 才能控制螢幕與按鍵',
    });
  }

  const hasPassportStart = /\bpassport\.start\s*\(/.test(code);
  if (!hasPassportStart) {
    issues.push({
      line: lines.length,
      severity: 'warning',
      message: '建議使用 passport.start(on_frame, on_button, fps=20) 啟動主迴圈',
    });
  }

  // 檢查禁止模組、危險函數、過大記憶體配置、range 浮點數常值與基本括號平衡
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNum = idx + 1;
    const rawLine = lines[idx];
    const stripped = rawLine.trim();
    if (!stripped || stripped.startsWith('#')) continue;

    // 檢查 import 語句
    const importMatch = stripped.match(/^(?:import|from)\s+([A-Za-z0-9_]+)/);
    if (importMatch) {
      const mod = importMatch[1];
      if (FORBIDDEN_MODULES.includes(mod)) {
        issues.push({
          line: lineNum,
          severity: 'error',
          message: `ESP32-C3 MicroPython 不支援桌面套件 "${mod}"`,
        });
      }
    }

    for (const rule of DANGEROUS_PATTERNS) {
      const m = stripped.match(rule.regex);
      if (m) {
        // 針對 bytearray 僅在超過 32KB 時報錯
        if (m[1] && Number(m[1]) <= 32768) {
          continue;
        }
        issues.push({
          line: lineNum,
          severity: 'error',
          message: rule.message,
        });
      }
    }

    // 偵測 range(...) 內直接傳入浮點數常值（MicroPython 必報 TypeError）
    const rangeMatch = stripped.match(/\brange\s*\(([^)]*)\)/);
    if (rangeMatch && /(?:^|,)\s*-?\d+\.\d+\s*(?:,|$)/.test(rangeMatch[1])) {
      issues.push({
        line: lineNum,
        severity: 'error',
        message: 'MicroPython 的 range() 不接受浮點數，請先用 int() 轉為整數',
      });
    }

    // 簡易括號配對追蹤（略過字串字面值內括號）
    let inSingle = false;
    let inDouble = false;
    for (let c = 0; c < rawLine.length; c++) {
      const ch = rawLine[c];
      const prev = c > 0 ? rawLine[c - 1] : '';
      if (ch === '#' && !inSingle && !inDouble) break;
      if (ch === "'" && !inDouble && prev !== '\\') inSingle = !inSingle;
      else if (ch === '"' && !inSingle && prev !== '\\') inDouble = !inDouble;
      else if (!inSingle && !inDouble) {
        if (ch === '(') parenDepth++;
        else if (ch === ')') parenDepth--;
        else if (ch === '[') bracketDepth++;
        else if (ch === ']') bracketDepth--;
        else if (ch === '{') braceDepth++;
        else if (ch === '}') braceDepth--;
      }
    }
  }

  if (parenDepth !== 0 || bracketDepth !== 0 || braceDepth !== 0) {
    issues.push({
      line: lines.length,
      severity: 'error',
      message: '程式碼中存在未配對的括號 ( ) [ ] 或 { }',
    });
  }

  // 檢查函式內常見的 UnboundLocalError（先讀取頂層全域變數，卻在後方賦值未宣告 global）
  const moduleGlobals = new Set<string>();
  for (const rawLine of lines) {
    if (!rawLine.startsWith(' ') && !rawLine.startsWith('\t')) {
      const m = rawLine.trim().match(/^([A-Za-z_][A-Za-z0-9_]*(?:\s*,\s*[A-Za-z_][A-Za-z0-9_]*)*)\s*=/);
      if (m) {
        m[1].split(',').forEach((v) => {
          const clean = v.trim();
          if (clean) moduleGlobals.add(clean);
        });
      }
    }
  }

  let curFn: { name: string; params: Set<string>; globals: Set<string>; firstRead: Map<string, number>; assigns: Map<string, number> } | null = null;
  const flushFnCheck = () => {
    if (!curFn) return;
    for (const [varName, assignLine] of curFn.assigns.entries()) {
      if (!moduleGlobals.has(varName) || curFn.params.has(varName) || curFn.globals.has(varName)) continue;
      const readLine = curFn.firstRead.get(varName);
      if (readLine !== undefined && readLine <= assignLine) {
        issues.push({
          line: assignLine,
          severity: 'error',
          message: `函式 ${curFn.name}() 內修改全域變數 "${varName}" 前未加入 global ${varName}，執行時會觸發 UnboundLocalError`,
        });
      }
    }
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNum = idx + 1;
    const rawLine = lines[idx];
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (!rawLine.startsWith(' ') && !rawLine.startsWith('\t')) {
      flushFnCheck();
      curFn = null;
      const defMatch = trimmed.match(/^def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/);
      if (defMatch) {
        const params = new Set(
          defMatch[2]
            .split(',')
            .map((p) => p.trim().split('=')[0].trim().replace(/^\*+/, ''))
            .filter(Boolean)
        );
        curFn = { name: defMatch[1], params, globals: new Set(), firstRead: new Map(), assigns: new Map() };
      }
      continue;
    }

    if (curFn) {
      const gMatch = trimmed.match(/^global\s+(.+)$/);
      if (gMatch) {
        gMatch[1].split(',').forEach((v) => curFn?.globals.add(v.trim()));
        continue;
      }
      const noStr = trimmed.replace(/'[^']*'|"[^"]*"/g, '');
      const augMatch = noStr.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*[+\-*/%]=/);
      if (augMatch) {
        const vn = augMatch[1];
        if (!curFn.firstRead.has(vn)) curFn.firstRead.set(vn, lineNum);
        if (!curFn.assigns.has(vn)) curFn.assigns.set(vn, lineNum);
        continue;
      }
      // 支援單一與解包賦值（例如 x, y = 1, 2）
      const assignMatch = noStr.match(/^([A-Za-z_][A-Za-z0-9_]*(?:\s*,\s*[A-Za-z_][A-Za-z0-9_]*)*)\s*=(?!=)\s*(.*)$/);
      if (assignMatch) {
        const rhs = assignMatch[2];
        for (const id of rhs.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
          if (!curFn.firstRead.has(id[1])) curFn.firstRead.set(id[1], lineNum);
        }
        assignMatch[1].split(',').forEach((lhsVar) => {
          const clean = lhsVar.trim();
          if (clean && !curFn?.assigns.has(clean)) {
            curFn?.assigns.set(clean, lineNum);
          }
        });
      } else {
        for (const id of noStr.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
          if (!curFn.firstRead.has(id[1])) curFn.firstRead.set(id[1], lineNum);
        }
      }
    }
  }
  flushFnCheck();

  const hasError = issues.some((i) => i.severity === 'error');
  return {
    ok: !hasError,
    issues,
  };
}
