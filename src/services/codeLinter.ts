import type { LintIssue, LintResult } from '../types/app';
import passportSdkSource from '../../firmware-base/passport_sdk.py?raw';

// 執行前靜態安全與 MicroPython 相容性檢查器（Pre-Run Linter）
//
// 設計重點（每一次誤報都會讓管線多花一次 LLM 呼叫，每一次漏報都會讓孩子在實機上看到錯誤）：
// 1. 先用一個小型 Python 詞法掃描器把程式拆成「程式碼視圖」（字串換成 ""、註解移除）與「字串內容」，
//    關鍵字規則只看程式碼視圖，因此註解與字串（含三引號多行字串）中的 eval / import 不會誤報。
// 2. 以「邏輯行」（括號內換行、反斜線續行合併）與縮排堆疊追蹤 def / class / 區塊，函式、巢狀函式與 class 方法都會檢查。
// 3. passport.* 與 d.* 的 API 名稱從 firmware-base/passport_sdk.py 自動萃取（不手寫清單，SDK 改版自動跟上）。
// 4. 模組支援清單依實測：@micropython/micropython-webassembly-pyscript 1.29（模擬器）與 ESP32-C3 標準韌體（實機）
//    兩邊「都有」的模組才放行；模擬器有但實機沒有的（datetime、copy、itertools、functools、abc、string…）一律攔下，
//    否則會出現「模擬器能跑、燒進掌機才 ImportError」。

// ---------------------------------------------------------------------------
// 模組支援清單
// ---------------------------------------------------------------------------

/** 模擬器與 ESP32-C3 實機都可用的模組（含 u 前綴別名） */
const ALLOWED_MODULES = new Set([
  'passport',
  'passport_sdk',
  'random',
  'urandom',
  'math',
  'cmath',
  'time',
  'utime',
  'json',
  'ujson',
  'gc',
  'micropython',
  'struct',
  'ustruct',
  'array',
  'uarray',
  'collections',
  'ucollections',
  'heapq',
  'uheapq',
  're',
  'ure',
  'sys',
  'usys',
  'io',
  'uio',
  'binascii',
  'ubinascii',
  'hashlib',
  'uhashlib',
  'errno',
  'uerrno',
  'os',
  'uos',
  'framebuf',
  'builtins',
  'font_cache',
]);

/** 常見但 MicroPython 掌機沒有的模組 → 給 LLM 的替代建議 */
const MODULE_HINTS: Record<string, string> = {
  numpy: '請改用 list 與 math',
  pandas: '請改用 list／dict',
  pygame: '請改用 passport.display 繪圖與 passport.start 事件迴圈',
  tkinter: '請改用 passport.display',
  requests: '遊戲不可連網',
  urequests: '遊戲不可連網',
  urllib: '遊戲不可連網',
  subprocess: '掌機不能執行外部程式',
  pathlib: '請改用 passport.storage 存資料',
  dataclasses: '請改用一般 class 或 dict',
  typing: '請刪除型別註記的 import（MicroPython 沒有 typing）',
  enum: '請改用整數或字串常數（例如 STATE_TITLE = 0）',
  datetime: '請改用 time.ticks_ms() 計時',
  copy: '請改用 list(x)、dict(x) 或 x[:] 複製',
  itertools: '請改用 for 迴圈',
  functools: '請改用一般函式',
  statistics: '請自己用 sum(x) / len(x) 計算',
  abc: '請改用一般 class',
  string: '請直接寫字串常數（例如 "ABCDEFGHIJKLMNOPQRSTUVWXYZ"）',
  fractions: '請改用整數或浮點數',
  decimal: '請改用整數或浮點數',
  queue: '請改用 list 的 append / pop(0)',
  bisect: '請改用 for 迴圈搜尋',
  textwrap: '請自己切字串',
  contextlib: '請改用 try / finally',
  PIL: '請改用 d.asset / d.bitmap 貼圖',
  cv2: '掌機沒有影像處理套件',
  matplotlib: '請改用 passport.display 繪圖',
  scipy: '請改用 math',
  multiprocessing: '請改用 passport.start 事件迴圈',
  __future__: '請刪除這行（MicroPython 不支援 __future__）',
};

/** 與 passport.start 事件迴圈衝突的並行模組 */
const CONCURRENCY_MODULES = new Set(['asyncio', 'uasyncio', 'threading', '_thread']);
/** 直接控制硬體或網路的模組（遊戲必須透過 passport SDK，避免變磚與連網） */
const HARDWARE_NETWORK_MODULES = new Set([
  'machine',
  'network',
  'socket',
  'usocket',
  'ssl',
  'ussl',
  'bluetooth',
  'ubluetooth',
  'esp',
  'esp32',
  'webrepl',
  'mip',
  'ntptime',
  'select',
  'uselect',
  'vfs',
  'js',
  'jsffi',
]);

/** 不可被遊戲程式寫入、改名或刪除的系統檔 */
const PROTECTED_FILES = new Set([
  'boot.py',
  'passport.py',
  'passport_sdk.py',
  'captive_portal.py',
  'platform_media.py',
  'font_cache.py',
  'main.py',
  'crash_state.json',
]);

/** 兩邊都不存在、LLM 卻常寫的內建方法（實測 MicroPython 1.29 皆為 AttributeError） */
const MISSING_ATTR_CALLS: Array<{ regex: RegExp; message: string }> = [
  { regex: /\brandom\.(shuffle|sample|choices)\s*\(/, message: 'MicroPython 的 random 沒有 $1()，請自己用 random.randint 寫（例如 Fisher-Yates 洗牌）' },
  { regex: /\bmath\.(hypot|comb|prod|gcd|lcm|isqrt|perm|dist)\s*\(/, message: 'MicroPython 的 math 沒有 $1()，請改用基本運算（例如 math.sqrt(dx * dx + dy * dy)）' },
  { regex: /\btime\.(monotonic|perf_counter|process_time)\s*\(/, message: 'MicroPython 沒有 time.$1()，請改用 time.ticks_ms() 與 time.ticks_diff()' },
  { regex: /\.(zfill|ljust|rjust|swapcase|casefold|format_map|bit_length|expandtabs)\s*\(/, message: 'MicroPython 的字串／整數沒有 .$1()，請改用 "{:>3}".format(x) 或自己補字元' },
  { regex: /\bcollections\.Counter\b|\bfrom\s+collections\s+import\s+[^\n]*\bCounter\b/, message: 'MicroPython 的 collections 沒有 Counter，請改用 dict 計數' },
];

const PY_KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif',
  'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or',
  'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
]);

// ---------------------------------------------------------------------------
// 詞法掃描：程式碼視圖／字串內容／邏輯行
// ---------------------------------------------------------------------------

export interface ScannedLine {
  lineNo: number;
  raw: string;
  /** 字串換成 ""、註解移除後的程式碼 */
  code: string;
  /** 從這一行開始的字串字面值內容 */
  strings: string[];
  indent: number;
  /** 行首仍在括號內、反斜線續行或多行字串內（不是新敘述的開頭） */
  continuation: boolean;
}

export interface LogicalStatement {
  line: number;
  endLine: number;
  indent: number;
  code: string;
  strings: string[];
}

export interface ScanResult {
  lines: ScannedLine[];
  statements: LogicalStatement[];
  balance: { paren: number; bracket: number; brace: number };
  unterminatedString: number | null;
}

function measureIndent(raw: string): number {
  let n = 0;
  for (const ch of raw) {
    if (ch === ' ') n++;
    else if (ch === '\t') n += 4;
    else break;
  }
  return n;
}

export function scanPython(source: string): ScanResult {
  const src = source.replace(/\r\n?/g, '\n');
  const rawLines = src.split('\n');
  const lines: ScannedLine[] = [];
  let code = '';
  let strings: string[] = [];
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let inStr: { q: string; triple: boolean; buf: string; lineIdx: number } | null = null;
  let unterminatedString: number | null = null;
  let lineIdx = 0;
  let lineStartContinuation = false;

  const pushLine = () => {
    const raw = rawLines[lineIdx] ?? '';
    lines.push({
      lineNo: lineIdx + 1,
      raw,
      code,
      strings,
      indent: measureIndent(raw),
      continuation: lineStartContinuation,
    });
    const depthOpen = paren + bracket + brace > 0;
    const backslash = /\\\s*$/.test(code);
    lineStartContinuation = depthOpen || backslash || inStr !== null;
    code = '';
    strings = [];
    lineIdx++;
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (ch === '\\') {
        inStr.buf += src[i + 1] ?? '';
        if (src[i + 1] === '\n') {
          pushLine();
        }
        i++;
        continue;
      }
      if (ch === '\n') {
        if (!inStr.triple) {
          // 單引號字串不能跨行：視為未結束字串
          if (unterminatedString === null) unterminatedString = inStr.lineIdx + 1;
          strings.push(inStr.buf);
          inStr = null;
          pushLine();
          continue;
        }
        inStr.buf += '\n';
        pushLine();
        continue;
      }
      const closing = inStr.triple ? inStr.q.repeat(3) : inStr.q;
      if (src.startsWith(closing, i)) {
        // 多行字串的內容歸屬於起始行
        if (inStr.lineIdx === lineIdx) strings.push(inStr.buf);
        else lines[inStr.lineIdx]?.strings.push(inStr.buf);
        i += closing.length - 1;
        inStr = null;
        continue;
      }
      inStr.buf += ch;
      continue;
    }
    if (ch === '\n') {
      pushLine();
      continue;
    }
    if (ch === '#') {
      while (i + 1 < src.length && src[i + 1] !== '\n') i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const triple = src.startsWith(ch.repeat(3), i);
      inStr = { q: ch, triple, buf: '', lineIdx };
      code += '""';
      if (triple) i += 2;
      continue;
    }
    if (ch === '(') paren++;
    else if (ch === ')') paren--;
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket--;
    else if (ch === '{') brace++;
    else if (ch === '}') brace--;
    code += ch;
  }
  if (inStr) {
    if (unterminatedString === null) unterminatedString = inStr.lineIdx + 1;
    strings.push(inStr.buf);
    inStr = null;
  }
  pushLine();
  // 最後一次 pushLine 可能多推一行空白，與原始行數對齊
  while (lines.length > rawLines.length) lines.pop();

  const statements: LogicalStatement[] = [];
  let cur: LogicalStatement | null = null;
  for (const ln of lines) {
    const piece = ln.code.replace(/\\\s*$/, '').trim();
    if (ln.continuation && cur) {
      if (piece) cur.code += ` ${piece}`;
      cur.strings.push(...ln.strings);
      cur.endLine = ln.lineNo;
      continue;
    }
    if (!piece) {
      if (cur && ln.strings.length > 0) cur.strings.push(...ln.strings);
      continue;
    }
    cur = { line: ln.lineNo, endLine: ln.lineNo, indent: ln.indent, code: piece, strings: [...ln.strings] };
    statements.push(cur);
  }

  return { lines, statements, balance: { paren, bracket, brace }, unterminatedString };
}

// ---------------------------------------------------------------------------
// 小工具：頂層切分（忽略括號內）
// ---------------------------------------------------------------------------

function splitTopLevel(text: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    else if (depth === 0 && text.startsWith(sep, i)) {
      parts.push(text.slice(start, i));
      start = i + sep.length;
      i += sep.length - 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** 找出頂層的單一 '='（排除 ==、<=、>=、!=、:=、+= 等） */
function findTopLevelAssignIdx(text: string): number[] {
  const idx: number[] = [];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    else if (depth === 0 && ch === '=') {
      const prev = text[i - 1] ?? '';
      const next = text[i + 1] ?? '';
      if (next === '=') {
        i++;
        continue;
      }
      if ('=<>!:+-*/%&|^@'.includes(prev)) continue;
      idx.push(i);
    }
  }
  return idx;
}

function findTopLevelColon(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    else if (depth === 0 && ch === ':' && text[i + 1] !== '=') return i;
  }
  return -1;
}

/** 取出 name( 後面平衡括號內的參數字串；找不到回傳 null */
function extractCallArgs(text: string, openIdx: number): string | null {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') {
      depth--;
      if (depth === 0) return text.slice(openIdx + 1, i);
    }
  }
  return null;
}

function identifiersIn(expr: string): string[] {
  // 去掉屬性名稱（.xxx）與呼叫中的關鍵字參數名稱（f(color=1)）
  const cleaned = expr.replace(/\.\s*[A-Za-z_][A-Za-z0-9_]*/g, ' ').replace(/([(,]\s*)[A-Za-z_][A-Za-z0-9_]*\s*=(?!=)/g, '$1');
  const out: string[] = [];
  for (const m of cleaned.matchAll(/\b[A-Za-z_][A-Za-z0-9_]*\b/g)) {
    if (!PY_KEYWORDS.has(m[0])) out.push(m[0]);
  }
  return out;
}

/** 從賦值目標取出「被重新綁定的裸名稱」（x、x, y、(a, b)；不含 x.y、x[0]） */
function targetNames(target: string): { names: string[]; reads: string[] } {
  const names: string[] = [];
  const reads: string[] = [];
  const t = target.trim().replace(/^\(|\)$/g, '').replace(/^\[|\]$/g, '');
  for (const part of splitTopLevel(t, ',')) {
    const p = part.trim().replace(/^\*/, '').replace(/^\(|\)$/g, '');
    if (!p) continue;
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(p)) names.push(p);
    else if (p.includes(',')) {
      const nested = targetNames(p);
      names.push(...nested.names);
      reads.push(...nested.reads);
    } else reads.push(...identifiersIn(p));
  }
  return { names, reads };
}

// ---------------------------------------------------------------------------
// passport SDK 公開 API 自動萃取
// ---------------------------------------------------------------------------

export interface PassportApi {
  /** passport.<name> 可用的模組層級名稱 */
  moduleNames: Set<string>;
  /** 類別名稱 → 公開成員（方法、類別屬性、self.xxx 實例屬性） */
  classMembers: Map<string, Set<string>>;
  /** 模組層級實例 → 類別（display → Display） */
  instanceClass: Map<string, string>;
}

export function extractPassportApi(source: string): PassportApi {
  const moduleNames = new Set<string>();
  const classMembers = new Map<string, Set<string>>();
  const instanceClass = new Map<string, string>();
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  let curClass: string | null = null;
  for (const raw of lines) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const indent = measureIndent(raw);
    if (indent === 0) {
      curClass = null;
      const cls = raw.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (cls) {
        curClass = cls[1];
        if (!classMembers.has(curClass)) classMembers.set(curClass, new Set());
        if (!curClass.startsWith('_')) moduleNames.add(curClass);
        continue;
      }
      const fn = raw.match(/^def\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (fn) {
        if (!fn[1].startsWith('_')) moduleNames.add(fn[1]);
        continue;
      }
      const inst = raw.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([A-Z][A-Za-z0-9_]*)\(\s*\)/);
      if (inst) {
        instanceClass.set(inst[1], inst[2]);
        if (!inst[1].startsWith('_')) moduleNames.add(inst[1]);
        continue;
      }
      const asg = raw.match(/^([A-Za-z_][A-Za-z0-9_]*(?:\s*=\s*[A-Za-z_][A-Za-z0-9_]*)*)\s*=/);
      if (asg) {
        for (const n of asg[1].split('=')) {
          const name = n.trim();
          if (name && !name.startsWith('_')) moduleNames.add(name);
        }
      }
      continue;
    }
    if (curClass) {
      const members = classMembers.get(curClass)!;
      if (indent === 4) {
        const m = raw.match(/^\s+def\s+([A-Za-z_][A-Za-z0-9_]*)/) || raw.match(/^\s+([A-Za-z_][A-Za-z0-9_]*)\s*=/);
        if (m && !m[1].startsWith('_')) members.add(m[1]);
      }
      for (const m of raw.matchAll(/\bself\.([A-Za-z][A-Za-z0-9_]*)\s*=(?!=)/g)) members.add(m[1]);
    }
  }
  return { moduleNames, classMembers, instanceClass };
}

let cachedApi: PassportApi | null = null;
export function getPassportApi(): PassportApi {
  if (!cachedApi) cachedApi = extractPassportApi(passportSdkSource);
  return cachedApi;
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

function suggestName(name: string, pool: Iterable<string>): string | undefined {
  let best: string | undefined;
  let bestD = Infinity;
  let bestRaw = Infinity;
  const lower = name.toLowerCase();
  for (const cand of pool) {
    const c = cand.toLowerCase();
    const raw = editDistance(lower, c);
    // 互相包含（draw_text ↔ text）視為距離 2，但同分時以真正的編輯距離較小者優先（text_centre → text_center）
    const d = c.includes(lower) || lower.includes(c) ? Math.min(raw, 2) : raw;
    if (d < bestD || (d === bestD && raw < bestRaw)) {
      bestD = d;
      bestRaw = raw;
      best = cand;
    }
  }
  return bestD <= Math.max(2, Math.floor(name.length / 3)) ? best : undefined;
}

// ---------------------------------------------------------------------------
// 主檢查
// ---------------------------------------------------------------------------

interface FnScope {
  kind: 'def';
  name: string;
  line: number;
  indent: number;
  params: Set<string>;
  globals: Set<string>;
  firstRead: Map<string, number>;
  assigns: Map<string, number>;
}
interface BlockScope {
  kind: 'class' | 'block';
  header: string;
  line: number;
  indent: number;
}
type Scope = FnScope | BlockScope;

const COMPOUND_RE = /^(if|elif|else|for|while|with|try|except|finally|async\s+for|async\s+with)\b/;

function parseParams(paramText: string): Set<string> {
  const out = new Set<string>();
  for (const p of splitTopLevel(paramText, ',')) {
    const name = p.trim().split(/[=:]/)[0].trim().replace(/^\*+/, '');
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) out.add(name);
  }
  return out;
}

function sleepMs(fn: string, argText: string): number | null {
  const arg = argText.trim();
  if (!/^\d+(\.\d+)?$/.test(arg)) return null;
  const v = Number(arg);
  return /sleep_ms$/.test(fn) ? v : /sleep_us$/.test(fn) ? v / 1000 : v * 1000;
}

const FLOAT_LITERAL_RE = /^-?(\d+\.\d*|\.\d+)(e-?\d+)?$/i;

/** range()／randint() 參數是否必定為浮點數（字面浮點數、含頂層 / 或含頂層浮點數常值的運算式） */
function classifyIntArg(arg: string): 'ok' | 'float-literal-int' | 'float-literal' | 'float-expr' {
  const a = arg.trim();
  if (!a) return 'ok';
  if (FLOAT_LITERAL_RE.test(a)) {
    return Number(a) === Math.trunc(Number(a)) ? 'float-literal-int' : 'float-literal';
  }
  // 只看頂層（不在其他呼叫括號內）的運算：int(n / 2) 內的除法不算
  let depth = 0;
  let top = '';
  for (const ch of a) {
    if (ch === '(' || ch === '[' || ch === '{') {
      if (depth === 0) top += '(';
      depth++;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth--;
      if (depth === 0) top += ')';
    } else if (depth === 0) top += ch;
  }
  if (top.replace(/\/\//g, '').includes('/')) return 'float-expr';
  if (/(^|[^\w.])(\d+\.\d*|\.\d+)(?![\w.])/.test(top)) return 'float-expr';
  return 'ok';
}

export function lintPassportCode(code: string): LintResult {
  const issues: LintIssue[] = [];
  if (!code.trim()) {
    return { ok: false, issues: [{ line: 1, severity: 'error', message: '程式碼不能是空的', rule: 'empty' }] };
  }
  const scan = scanPython(code);
  const totalLines = scan.lines.length;
  const stmts = scan.statements;
  const fullCodeView = stmts.map((s) => s.code).join('\n');

  // ---- passport 匯入與啟動 ----
  const passportAliases = new Set<string>();
  let starImport = false;
  for (const s of stmts) {
    const im = s.code.match(/^import\s+(.+)$/);
    if (im) {
      for (const part of splitTopLevel(im[1], ',')) {
        const m = part.trim().match(/^(passport|passport_sdk)(?:\s+as\s+([A-Za-z_][A-Za-z0-9_]*))?$/);
        if (m) passportAliases.add(m[2] || m[1]);
      }
    }
    if (/^from\s+passport(_sdk)?\s+import\s+\*/.test(s.code)) starImport = true;
  }
  const hasPassportImport = passportAliases.size > 0 || stmts.some((s) => /^from\s+passport(_sdk)?\s+import\b/.test(s.code));
  if (!hasPassportImport) {
    issues.push({ line: 1, severity: 'error', message: '必須引入 import passport 才能控制螢幕與按鍵', rule: 'missing-import-passport' });
  }
  if (!/\bpassport\.start\s*\(|(^|\n)\s*start\s*\(/.test(fullCodeView) && ![...passportAliases].some((a) => new RegExp(`\\b${a}\\.start\\s*\\(`).test(fullCodeView))) {
    issues.push({
      line: totalLines,
      severity: 'warning',
      message: '建議使用 passport.start(on_frame, on_button, fps=20) 啟動主迴圈',
      rule: 'missing-start',
    });
  }

  // ---- 未匯入就使用的常用模組（random.randint 但沒 import random → NameError） ----
  const importedNames = new Set<string>();
  const assignedAnywhere = new Set<string>();
  for (const s of stmts) {
    const im = s.code.match(/^import\s+(.+)$/);
    if (im) {
      for (const part of splitTopLevel(im[1], ',')) {
        const m = part.trim().match(/^([\w.]+)(?:\s+as\s+(\w+))?$/);
        if (m) importedNames.add(m[2] || m[1].split('.')[0]);
      }
    }
    const fm = s.code.match(/^from\s+[\w.]+\s+import\s+(.+)$/);
    if (fm) {
      for (const part of splitTopLevel(fm[1].replace(/[()]/g, ''), ',')) {
        const m = part.trim().match(/^(\w+)(?:\s+as\s+(\w+))?$/);
        if (m) importedNames.add(m[2] || m[1]);
      }
    }
    for (const idx of findTopLevelAssignIdx(s.code)) {
      for (const n of targetNames(s.code.slice(0, idx).split('=').pop() || '').names) assignedAnywhere.add(n);
    }
    const forM = s.code.match(/^for\s+(.+?)\s+in\s/);
    if (forM) for (const n of targetNames(forM[1]).names) assignedAnywhere.add(n);
    const defM = s.code.match(/^def\s+\w+\s*\((.*)\)/);
    if (defM) for (const p of parseParams(defM[1])) assignedAnywhere.add(p);
  }
  for (const mod of ['random', 'math', 'time', 'json', 'gc']) {
    if (importedNames.has(mod) || assignedAnywhere.has(mod)) continue;
    const re = new RegExp(`(^|[^\\w.])${mod}\\.[A-Za-z_]`);
    const hit = stmts.find((s) => re.test(s.code));
    if (hit) {
      issues.push({
        line: hit.line,
        severity: 'error',
        message: `使用了 ${mod}.xxx 卻沒有 import ${mod}，執行時會出現 NameError`,
        rule: 'missing-import',
        data: { module: mod },
      });
    }
  }
  // d.xxx 但從未定義 d（LLM 最常見的漏寫）
  if (!importedNames.has('d') && !assignedAnywhere.has('d') && !starImport) {
    const hit = stmts.find((s) => /(^|[^\w.])d\.[A-Za-z_]/.test(s.code));
    if (hit && hasPassportImport) {
      issues.push({
        line: hit.line,
        severity: 'error',
        message: '使用了 d.xxx 卻沒有定義 d，請在 import passport 後加上 d = passport.display',
        rule: 'missing-display-alias',
      });
    }
  }

  // ---- 區塊堆疊走訪：import／危險呼叫／迴圈／sleep／global／API 名稱 ----
  const moduleGlobals = new Set<string>();
  const fnScopes: FnScope[] = [];
  const stack: Scope[] = [];
  const whileHeaders: Array<{ line: number; indent: number; bodyHasExit: boolean; inFunction: boolean }> = [];
  const aliasCandidates = new Map<string, { obj: string; line: number }>();
  const aliasBroken = new Set<string>();

  const currentFn = (): FnScope | null => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const s = stack[i];
      if (s.kind === 'def') return s;
    }
    return null;
  };
  const insideClassBodyOnly = (): boolean => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const s = stack[i];
      if (s.kind === 'def') return false;
      if (s.kind === 'class') return true;
    }
    return false;
  };
  const insideTry = (): boolean => stack.some((s) => s.kind === 'block' && /^try\b/.test(s.header));

  const recordRead = (fn: FnScope | null, names: string[], line: number) => {
    if (!fn) return;
    for (const n of names) if (!fn.firstRead.has(n)) fn.firstRead.set(n, line);
  };
  const recordAssign = (fn: FnScope | null, names: string[], line: number) => {
    if (fn) {
      for (const n of names) if (!fn.assigns.has(n)) fn.assigns.set(n, line);
    } else if (!insideClassBodyOnly()) {
      for (const n of names) moduleGlobals.add(n);
    }
  };

  const checkImport = (s: LogicalStatement, stmt: string) => {
    const mods: string[] = [];
    const im = stmt.match(/^import\s+(.+)$/);
    if (im) {
      for (const part of splitTopLevel(im[1], ',')) {
        const m = part.trim().match(/^([\w.]+)/);
        if (m) mods.push(m[1]);
      }
    }
    const fm = stmt.match(/^from\s+(\.*[\w.]*)\s+import\s+(.+)$/);
    if (fm) {
      mods.push(fm[1]);
      if (/^passport(_sdk)?$/.test(fm[1])) {
        const api = getPassportApi();
        for (const part of splitTopLevel(fm[2].replace(/[()]/g, ''), ',')) {
          const name = part.trim().split(/\s+as\s+/)[0].trim();
          if (!name || name === '*') continue;
          if (!api.moduleNames.has(name)) {
            const sug = suggestName(name, api.moduleNames);
            issues.push({
              line: s.line,
              severity: 'error',
              message: `passport 模組沒有 "${name}"${sug ? `，你是不是要用 ${sug}？` : ''}`,
              rule: 'unknown-api',
            });
          }
        }
        const am = fm[2].match(/\bdisplay\s+as\s+([A-Za-z_]\w*)/);
        if (am) aliasCandidates.set(am[1], { obj: 'display', line: s.line });
      }
    }
    for (const full of mods) {
      if (full.startsWith('.')) {
        issues.push({ line: s.line, severity: 'error', message: '掌機上只有單一 main.py，不能使用相對匯入', rule: 'bad-import' });
        continue;
      }
      const mod = full.split('.')[0];
      if (ALLOWED_MODULES.has(mod)) continue;
      const soft = insideTry();
      let message: string;
      if (CONCURRENCY_MODULES.has(mod)) {
        message = `不要使用 "${mod}"：掌機遊戲必須交給 passport.start(on_frame, on_button, fps=20) 事件迴圈`;
      } else if (HARDWARE_NETWORK_MODULES.has(mod)) {
        message = `遊戲程式不可直接使用 "${mod}" 控制硬體、網路或瀏覽器，請只透過 passport SDK`;
      } else {
        message = `ESP32-C3 MicroPython 不支援桌面套件 "${mod}"${MODULE_HINTS[mod] ? `：${MODULE_HINTS[mod]}` : ''}`;
      }
      // 包在 try/except 裡的可選匯入不會讓程式崩潰（只降為提醒，避免多花一次 API 修它）
      issues.push({
        line: s.line,
        severity: soft && !HARDWARE_NETWORK_MODULES.has(mod) && !CONCURRENCY_MODULES.has(mod) ? 'warning' : 'error',
        message,
        rule: 'bad-import',
        data: { module: mod },
      });
    }
  };

  const checkCalls = (s: LogicalStatement, stmt: string) => {
    const DANGEROUS: Array<{ regex: RegExp; message: string }> = [
      { regex: /\bos\.system\s*\(/, message: '禁止呼叫 os.system()' },
      { regex: /(^|[^\w.])eval\s*\(/, message: '安全限制：禁止使用 eval()' },
      { regex: /(^|[^\w.])exec\s*\(/, message: '安全限制：禁止使用 exec()' },
      { regex: /(^|[^\w.])compile\s*\(/, message: '安全限制：禁止使用 compile()' },
      { regex: /(^|[^\w.])__import__\s*\(/, message: '禁止使用動態 __import__()' },
      { regex: /(^|[^\w.])input\s*\(/, message: '掌上裝置沒有鍵盤終端機，請改用三顆實體按鍵互動' },
      { regex: /\bmachine\.(reset|soft_reset|deepsleep|lightsleep|bootloader)\s*\(|(^|[^\w.])(soft_reset|deepsleep|lightsleep|bootloader)\s*\(/, message: '禁止重新開機或讓掌機睡眠（machine.reset 等），遊戲結束請回到標題畫面' },
    ];
    for (const rule of DANGEROUS) {
      if (rule.regex.test(stmt)) issues.push({ line: s.line, severity: 'error', message: rule.message, rule: 'dangerous' });
    }
    if (/(^|[^\w.])sys\.exit\s*\(|(^|[^\w.])exit\s*\(|(^|[^\w.])quit\s*\(/.test(stmt)) {
      issues.push({ line: s.line, severity: 'warning', message: '掌機遊戲不需要結束程式（sys.exit），請改為回到標題畫面', rule: 'exit' });
    }
    for (const m of stmt.matchAll(/\b(?:bytearray|bytes)\s*\(\s*([\d\s*]+)\s*\)/g)) {
      const product = m[1]
        .split('*')
        .map((x) => Number(x.trim()))
        .reduce((a, b) => a * b, 1);
      if (Number.isFinite(product) && product > 32768) {
        issues.push({ line: s.line, severity: 'error', message: '請檢查是否配置過大記憶體緩衝區（ESP32-C3 無 PSRAM）', rule: 'big-alloc' });
      }
    }
    for (const m of stmt.matchAll(/\[\s*[^\]]{1,20}\]\s*\*\s*\(?\s*([\d\s*]+)\)?/g)) {
      const product = m[1].split('*').map((x) => Number(x.trim())).reduce((a, b) => a * b, 1);
      if (Number.isFinite(product) && product >= 20000) {
        issues.push({ line: s.line, severity: 'error', message: `建立了約 ${product} 個元素的 list，ESP32-C3 無 PSRAM 會 MemoryError，請縮小或改用 bytearray`, rule: 'big-alloc' });
      }
    }
    // collections.deque：模擬器（MicroPython 1.29 WASM）實測 deque() 與 deque(x) 都會 TypeError，必須給 maxlen
    for (const m of stmt.matchAll(/(^|[^\w.])((?:u?collections\.)?deque)\s*\(/g)) {
      const open = (m.index ?? 0) + m[0].length - 1;
      const args = extractCallArgs(stmt, open);
      if (args === null) continue;
      const positional = splitTopLevel(args, ',').filter((a) => a.trim() && !/^\s*[A-Za-z_]\w*\s*=(?!=)/.test(a));
      if (positional.length < 2) {
        issues.push({
          line: s.line,
          severity: 'error',
          message: 'MicroPython 的 deque 必須寫成 deque(初始內容, 最大長度)，例如 deque((), 20)，不能只寫 deque() 或 deque([1, 2])',
          rule: 'deque-args',
        });
      }
    }
    for (const rule of MISSING_ATTR_CALLS) {
      const m = stmt.match(rule.regex);
      if (m) issues.push({ line: s.line, severity: 'error', message: rule.message.replace('$1', m[1] || ''), rule: 'missing-attr' });
    }
    // range()／randint() 不接受浮點數
    for (const m of stmt.matchAll(/(^|[^\w.])(range|random\.randint|random\.randrange|randint|randrange)\s*\(/g)) {
      const open = (m.index ?? 0) + m[0].length - 1;
      const args = extractCallArgs(stmt, open);
      if (args === null) continue;
      const fnName = m[2];
      splitTopLevel(args, ',').forEach((arg, argIdx) => {
        const kind = classifyIntArg(arg);
        if (kind === 'ok') return;
        issues.push({
          line: s.line,
          severity: 'error',
          message:
            fnName === 'range'
              ? 'MicroPython 的 range() 不接受浮點數，請先用 int() 轉為整數'
              : `MicroPython 的 ${fnName}() 不接受浮點數，請先用 int() 轉為整數`,
          rule: kind === 'float-literal' ? 'int-arg-float-literal' : 'int-arg-float',
          data: { fn: fnName, arg: arg.trim(), argIdx },
        });
      });
    }
    // 過長 sleep：實機會卡住按鍵與畫面，模擬器超過 3 秒會被看門狗判定為卡住
    for (const m of stmt.matchAll(/\b((?:u?time|passport\.system|system)\.sleep(?:_ms|_us)?)\s*\(/g)) {
      const open = (m.index ?? 0) + m[0].length - 1;
      const args = extractCallArgs(stmt, open);
      if (args === null) continue;
      const ms = sleepMs(m[1], args);
      if (ms === null) continue;
      if (ms >= 3000) {
        issues.push({ line: s.line, severity: 'error', message: `${m[1]}(${args.trim()}) 會讓掌機卡住 ${Math.round(ms / 1000)} 秒（模擬器會判定為當機），請改用 time.ticks_ms() 計時`, rule: 'long-sleep' });
      } else if (ms > 100) {
        issues.push({ line: s.line, severity: 'warning', message: `${m[1]}(${args.trim()}) 超過 100ms 會讓畫面與按鍵卡頓，建議改用 time.ticks_ms() 計時`, rule: 'long-sleep' });
      }
    }
  };

  for (const s of stmts) {
    // 依縮排彈出已結束的區塊
    while (stack.length > 0 && stack[stack.length - 1].indent >= s.indent) {
      const popped = stack.pop()!;
      if (popped.kind === 'def') fnScopes.push(popped);
    }
    for (const w of whileHeaders) {
      // 迴圈區塊結束時不再更新
      if (s.indent <= w.indent) w.indent = Number.POSITIVE_INFINITY * -1;
    }

    // 拆成單一敘述：分號與「if x: y」這類同行主體
    const simple: string[] = [];
    const pushSimple = (text: string) => {
      for (const part of splitTopLevel(text, ';')) {
        const t = part.trim();
        if (t) simple.push(t);
      }
    };
    const head = s.code;
    let headerHandled = false;

    const defM = head.match(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\((.*)\)\s*(?:->[^:]*)?:\s*(.*)$/);
    const classM = head.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (defM) {
      const parent = currentFn();
      recordAssign(parent, [defM[1]], s.line);
      const fn: FnScope = {
        kind: 'def',
        name: defM[1],
        line: s.line,
        indent: s.indent,
        params: parseParams(defM[2]),
        globals: new Set(),
        firstRead: new Map(),
        assigns: new Map(),
      };
      // 預設參數值在外層求值
      for (const p of splitTopLevel(defM[2], ',')) {
        const eq = p.indexOf('=');
        if (eq >= 0) recordRead(parent, identifiersIn(p.slice(eq + 1)), s.line);
      }
      stack.push(fn);
      if (defM[3].trim()) pushSimple(defM[3]);
      headerHandled = true;
    } else if (classM) {
      recordAssign(currentFn(), [classM[1]], s.line);
      stack.push({ kind: 'class', header: head, line: s.line, indent: s.indent });
      headerHandled = true;
    } else if (COMPOUND_RE.test(head)) {
      const colon = findTopLevelColon(head);
      const header = colon >= 0 ? head.slice(0, colon) : head;
      const body = colon >= 0 ? head.slice(colon + 1) : '';
      stack.push({ kind: 'block', header, line: s.line, indent: s.indent });
      checkCalls(s, header);
      const fn = currentFn();
      const forM = header.match(/^(?:async\s+)?for\s+(.+?)\s+in\s+(.+)$/);
      if (forM) {
        recordRead(fn, identifiersIn(forM[2]), s.line);
        const t = targetNames(forM[1]);
        recordRead(fn, t.reads, s.line);
        recordAssign(fn, t.names, s.line);
      } else if (/^(?:async\s+)?with\b/.test(header)) {
        for (const item of splitTopLevel(header.replace(/^(?:async\s+)?with\s+/, ''), ',')) {
          const [expr, asName] = item.split(/\s+as\s+/);
          recordRead(fn, identifiersIn(expr), s.line);
          if (asName) recordAssign(fn, targetNames(asName).names, s.line);
        }
      } else if (/^except\b/.test(header)) {
        const [expr, asName] = header.replace(/^except\s*/, '').split(/\s+as\s+/);
        recordRead(fn, identifiersIn(expr || ''), s.line);
        if (asName) recordAssign(fn, [asName.trim()], s.line);
      } else {
        recordRead(fn, identifiersIn(header.replace(/^(if|elif|while)\b/, '')), s.line);
      }
      const whileM = header.match(/^while\s+(.+)$/);
      if (whileM) {
        const cond = whileM[1].trim();
        if (/^(True|1|\(\s*True\s*\)|not\s+False)$/.test(cond)) {
          const exitInline = /(^|[\s;])(break|return|raise)\b/.test(body);
          whileHeaders.push({ line: s.line, indent: s.indent, bodyHasExit: exitInline, inFunction: currentFn() !== null });
        }
      }
      if (body.trim()) pushSimple(body);
      headerHandled = true;
    }
    if (!headerHandled) pushSimple(head);

    // 迴圈主體中的 break／return／raise
    for (const w of whileHeaders) {
      if (w.indent >= 0 && s.indent > w.indent && s.line > w.line && /(^|[\s;:])(break|return|raise)\b/.test(head)) {
        w.bodyHasExit = true;
      }
    }

    const fn = currentFn();
    for (const stmt of simple) {
      if (/^(import|from)\s/.test(stmt)) {
        checkImport(s, stmt);
        // 函式內 import 綁定區域名稱
        const im = stmt.match(/^import\s+(.+)$/);
        if (im) {
          for (const part of splitTopLevel(im[1], ',')) {
            const m = part.trim().match(/^([\w.]+)(?:\s+as\s+(\w+))?$/);
            if (m) recordAssign(fn, [m[2] || m[1].split('.')[0]], s.line);
          }
        }
        continue;
      }
      checkCalls(s, stmt);
      const g = stmt.match(/^(global|nonlocal)\s+(.+)$/);
      if (g) {
        if (fn) for (const v of g[2].split(',')) fn.globals.add(v.trim());
        continue;
      }
      if (/^(pass|break|continue)$/.test(stmt)) continue;
      const del = stmt.match(/^del\s+(.+)$/);
      if (del) {
        recordRead(fn, identifiersIn(del[1]), s.line);
        continue;
      }
      const aug = stmt.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(\+|-|\*\*|\*|\/\/|\/|%|&|\||\^|>>|<<|@)=(?!=)\s*(.*)$/);
      if (aug) {
        recordRead(fn, [aug[1], ...identifiersIn(aug[3])], s.line);
        recordAssign(fn, [aug[1]], s.line);
        continue;
      }
      const augAttr = stmt.match(/^(.+?)\s*(\+|-|\*\*|\*|\/\/|\/|%|&|\||\^|>>|<<)=(?!=)\s*(.*)$/);
      if (augAttr && !/^[A-Za-z_]\w*$/.test(augAttr[1].trim())) {
        recordRead(fn, [...identifiersIn(augAttr[1]), ...identifiersIn(augAttr[3])], s.line);
        continue;
      }
      const eqs = findTopLevelAssignIdx(stmt);
      if (eqs.length > 0 && !/^(return|yield|assert|raise|lambda)\b/.test(stmt)) {
        const rhs = stmt.slice(eqs[eqs.length - 1] + 1);
        recordRead(fn, identifiersIn(rhs), s.line);
        let prev = 0;
        for (const idx of eqs) {
          const target = stmt.slice(prev, idx);
          prev = idx + 1;
          // 型別註記 x: int = 0
          const t = targetNames(target.replace(/:\s*[^=]+$/, ''));
          recordRead(fn, t.reads, s.line);
          recordAssign(fn, t.names, s.line);
          // 記錄 d = passport.display 這類別名
          const alias = target.trim();
          if (/^[A-Za-z_]\w*$/.test(alias)) {
            const am = rhs.trim().match(/^([A-Za-z_]\w*)\.([A-Za-z_]\w*)$/);
            if (am && passportAliases.has(am[1])) {
              const prevAlias = aliasCandidates.get(alias);
              if (prevAlias && prevAlias.obj !== am[2]) aliasBroken.add(alias);
              aliasCandidates.set(alias, { obj: am[2], line: s.line });
            } else {
              aliasBroken.add(alias);
            }
          }
        }
        continue;
      }
      recordRead(fn, identifiersIn(stmt), s.line);
    }
  }
  while (stack.length > 0) {
    const popped = stack.pop()!;
    if (popped.kind === 'def') fnScopes.push(popped);
  }

  // 無出口的 while True
  for (const w of whileHeaders) {
    if (!w.bodyHasExit) {
      issues.push({
        line: w.line,
        severity: 'error',
        message: w.inFunction
          ? '函式裡的 while True: 沒有 break／return，會讓掌機永遠卡住；請改用 passport.start 每一幀更新'
          : '頂層的 while True: 無窮迴圈會讓掌機與模擬器卡住，請改用 passport.start(on_frame, on_button, fps=20)',
        rule: 'infinite-loop',
      });
    }
  }

  // 系統檔保護：寫入／刪除／改名 /boot.py、/passport.py、/captive_portal.py 等
  const hasFileOp = /(^|[^\w.])open\s*\(|\b(?:u?os)\.(remove|rename|unlink|rmdir|mkdir)\s*\(|(^|[^\w.])(remove|rename|unlink)\s*\(/.test(fullCodeView);
  if (hasFileOp) {
    for (const s of stmts) {
      for (const lit of s.strings) {
        const norm = lit.trim().replace(/^\.?\/+/, '').toLowerCase();
        if (PROTECTED_FILES.has(norm)) {
          issues.push({
            line: s.line,
            severity: 'error',
            message: `禁止讀寫、刪除或改名系統檔 "${lit.trim()}"（會讓掌機無法開機）；存資料請用 passport.storage.set / get`,
            rule: 'protected-file',
          });
        }
      }
    }
  }

  // passport.* 與 d.* 的 API 名稱檢查（從 passport_sdk.py 自動萃取）
  const api = getPassportApi();
  const reported = new Set<string>();
  const reportUnknown = (line: number, shown: string, name: string, pool: Set<string>) => {
    const key = `${line}:${shown}`;
    if (reported.has(key)) return;
    reported.add(key);
    const sug = suggestName(name, pool);
    issues.push({
      line,
      severity: 'error',
      message: `passport SDK 沒有 ${shown}${sug ? `，你是不是要用 ${shown.replace(new RegExp(`${name}$`), sug)}？` : '，請對照 SDK 清單改用存在的函式'}`,
      rule: 'unknown-api',
      data: { name, suggestion: sug ?? '' },
    });
  };
  for (const s of stmts) {
    for (const alias of passportAliases) {
      const re = new RegExp(`(^|[^\\w.])${alias}\\.([A-Za-z_]\\w*)(?:\\.([A-Za-z_]\\w*))?`, 'g');
      for (const m of s.code.matchAll(re)) {
        const name = m[2];
        if (name.startsWith('_')) continue;
        if (!api.moduleNames.has(name)) {
          reportUnknown(s.line, `${alias}.${name}`, name, api.moduleNames);
          continue;
        }
        const cls = api.instanceClass.get(name);
        if (cls && m[3] && !m[3].startsWith('_')) {
          const members = api.classMembers.get(cls) ?? new Set<string>();
          if (!members.has(m[3])) reportUnknown(s.line, `${alias}.${name}.${m[3]}`, m[3], members);
        }
      }
    }
    for (const [alias, info] of aliasCandidates) {
      if (aliasBroken.has(alias) || passportAliases.has(alias)) continue;
      const cls = api.instanceClass.get(info.obj);
      if (!cls) continue;
      const members = api.classMembers.get(cls) ?? new Set<string>();
      const re = new RegExp(`(^|[^\\w.])${alias}\\.([A-Za-z_]\\w*)`, 'g');
      for (const m of s.code.matchAll(re)) {
        if (m[2].startsWith('_')) continue;
        if (!members.has(m[2])) reportUnknown(s.line, `${alias}.${m[2]}`, m[2], members);
      }
    }
  }

  // 未配對括號與未結束字串
  if (scan.balance.paren !== 0 || scan.balance.bracket !== 0 || scan.balance.brace !== 0) {
    issues.push({ line: totalLines, severity: 'error', message: '程式碼中存在未配對的括號 ( ) [ ] 或 { }', rule: 'brackets' });
  }
  if (scan.unterminatedString !== null) {
    issues.push({ line: scan.unterminatedString, severity: 'error', message: '這一行的字串引號沒有成對（少了結尾的 " 或 \'）', rule: 'unterminated-string' });
  }

  // 函式內修改頂層變數卻沒宣告 global（UnboundLocalError）
  for (const fn of fnScopes.sort((a, b) => a.line - b.line)) {
    for (const [varName, assignLine] of fn.assigns.entries()) {
      if (!moduleGlobals.has(varName) || fn.params.has(varName) || fn.globals.has(varName)) continue;
      const readLine = fn.firstRead.get(varName);
      if (readLine !== undefined && readLine <= assignLine) {
        issues.push({
          line: assignLine,
          severity: 'error',
          message: `函式 ${fn.name}() 內修改全域變數 "${varName}" 前未加入 global ${varName}，執行時會觸發 UnboundLocalError`,
          rule: 'missing-global',
          data: { name: varName, fn: fn.name, defLine: fn.line },
        });
      } else if (readLine === undefined) {
        issues.push({
          line: assignLine,
          severity: 'warning',
          message: `函式 ${fn.name}() 給 "${varName}" 設定新值，但沒有 global ${varName}，外面的 ${varName} 不會改變（若是要改遊戲狀態請加 global）`,
          rule: 'shadow-global',
          data: { name: varName, fn: fn.name, defLine: fn.line },
        });
      }
    }
  }

  issues.sort((a, b) => a.line - b.line);
  return { ok: !issues.some((i) => i.severity === 'error'), issues };
}

/** 給 LLM 修復提示用：把錯誤整理成「第 N 行：訊息」 */
export function formatLintIssues(issues: LintIssue[], severity: 'error' | 'all' = 'error'): string[] {
  return issues.filter((i) => severity === 'all' || i.severity === 'error').map((i) => `第 ${i.line} 行：${i.message}`);
}
