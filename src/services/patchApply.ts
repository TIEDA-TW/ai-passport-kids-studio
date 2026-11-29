// SEARCH/REPLACE 補丁解析與套用：修 Bug／小修改時讓 LLM 只回傳要改的片段，
// 省下輸出 token（DeepSeek 一般模型輸出上限 8192，整份程式加 SVG 容易被截斷），也降低「順手改壞別處」的機率。
//
// 格式（與常見程式助理相同）：
// <<<<<<< SEARCH
// 原本的程式碼（必須一字不差地出現在目前程式中，且只出現一次）
// =======
// 新的程式碼
// >>>>>>> REPLACE
//
// 套用策略（由嚴到寬，任何一層找到「唯一」位置就採用，找到多處視為失敗以免改錯地方）：
// 1. 完全相同的子字串；2. 逐行比對但忽略行尾空白；3. 逐行比對忽略縮排（並把新程式碼依實際縮排差平移）。
// 另外容忍 LLM 把提示詞中的行號前綴（"    012 | "、">>> 012 | "）與錯行標記一起抄進來。

export interface SearchReplaceBlock {
  search: string;
  replace: string;
}

export interface PatchApplyResult {
  ok: boolean;
  code: string;
  applied: number;
  /** 失敗原因（ok=false 時） */
  error?: string;
  failedIndex?: number;
}

const SEARCH_RE = /^\s*<{5,9}\s*SEARCH\s*$/i;
const DIVIDER_RE = /^\s*={5,9}\s*$/;
const REPLACE_RE = /^\s*>{5,9}\s*REPLACE\s*$/i;

export function parseSearchReplaceBlocks(text: string): SearchReplaceBlock[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: SearchReplaceBlock[] = [];
  let mode: 'none' | 'search' | 'replace' = 'none';
  let search: string[] = [];
  let replace: string[] = [];
  for (const line of lines) {
    if (mode === 'none') {
      if (SEARCH_RE.test(line)) {
        mode = 'search';
        search = [];
        replace = [];
      }
      continue;
    }
    if (mode === 'search') {
      if (DIVIDER_RE.test(line)) mode = 'replace';
      else if (SEARCH_RE.test(line)) search = [];
      else search.push(line);
      continue;
    }
    if (REPLACE_RE.test(line)) {
      blocks.push({ search: search.join('\n'), replace: replace.join('\n') });
      mode = 'none';
    } else {
      replace.push(line);
    }
  }
  return blocks;
}

const LINE_NO_PREFIX_RE = /^(?:>>>|   ) ?\s?\d{1,4} \| ?/;
const ERROR_MARK_RE = /\s{2}# <-- 錯誤發生行！$/;

/** 若每一行都帶有提示詞的行號前綴，就去掉前綴與錯行標記 */
function stripLineNumberPrefixes(text: string): string {
  const lines = text.split('\n');
  const nonEmpty = lines.filter((l) => l.trim());
  if (nonEmpty.length === 0 || !nonEmpty.every((l) => LINE_NO_PREFIX_RE.test(l))) return text;
  return lines.map((l) => l.replace(LINE_NO_PREFIX_RE, '').replace(ERROR_MARK_RE, '')).join('\n');
}

function trimBlankEdges(lines: string[]): string[] {
  let s = 0;
  let e = lines.length;
  while (s < e && !lines[s].trim()) s++;
  while (e > s && !lines[e - 1].trim()) e--;
  return lines.slice(s, e);
}

function indentOf(line: string): string {
  return line.slice(0, line.length - line.trimStart().length);
}

function findUnique(haystack: string, needle: string): number | 'multi' | -1 {
  const first = haystack.indexOf(needle);
  if (first < 0) return -1;
  if (haystack.indexOf(needle, first + 1) >= 0) return 'multi';
  return first;
}

/** 逐行比對，回傳唯一符合的起始行（-1 找不到、'multi' 多處） */
function findLines(fileLines: string[], searchLines: string[], norm: (s: string) => string): number | 'multi' | -1 {
  const target = searchLines.map(norm);
  let found = -1;
  for (let i = 0; i + target.length <= fileLines.length; i++) {
    let ok = true;
    for (let j = 0; j < target.length; j++) {
      if (norm(fileLines[i + j]) !== target[j]) {
        ok = false;
        break;
      }
    }
    if (ok) {
      if (found >= 0) return 'multi';
      found = i;
    }
  }
  return found;
}

function applyOne(code: string, block: SearchReplaceBlock): { ok: true; code: string } | { ok: false; error: string } {
  const search = stripLineNumberPrefixes(block.search);
  const replace = stripLineNumberPrefixes(block.replace);
  const searchLines = trimBlankEdges(search.split('\n'));
  if (searchLines.length === 0) return { ok: false, error: 'SEARCH 區塊是空的' };

  // 1) 完全相同
  const exactNeedle = searchLines.join('\n');
  const exact = findUnique(code, exactNeedle);
  if (exact === 'multi') return { ok: false, error: 'SEARCH 片段在程式中出現不只一次，請多帶幾行上下文' };
  if (typeof exact === 'number' && exact >= 0) {
    const replLines = trimBlankEdges(replace.split('\n'));
    return { ok: true, code: code.slice(0, exact) + replLines.join('\n') + code.slice(exact + exactNeedle.length) };
  }

  const fileLines = code.split('\n');
  // 2) 忽略行尾空白
  let start = findLines(fileLines, searchLines, (s) => s.trimEnd());
  let reindent = false;
  if (start === -1) {
    // 3) 忽略縮排
    start = findLines(fileLines, searchLines, (s) => s.trim());
    reindent = true;
  }
  if (start === 'multi') return { ok: false, error: 'SEARCH 片段在程式中出現不只一次，請多帶幾行上下文' };
  if (start === -1) return { ok: false, error: '找不到 SEARCH 片段（必須一字不差地從目前程式複製）' };

  let replLines = trimBlankEdges(replace.split('\n'));
  if (reindent) {
    const firstSearch = searchLines.find((l) => l.trim()) ?? '';
    const firstFile = fileLines.slice(start, start + searchLines.length).find((l) => l.trim()) ?? '';
    const from = indentOf(firstSearch);
    const to = indentOf(firstFile);
    if (from !== to) {
      replLines = replLines.map((l) => {
        if (!l.trim()) return l;
        if (l.startsWith(from)) return to + l.slice(from.length);
        // 比基準更淺的行：盡量保持相對縮排
        const delta = to.length - from.length;
        return delta > 0 ? ' '.repeat(delta) + l : l.slice(Math.min(-delta, indentOf(l).length));
      });
    }
  }
  const next = [...fileLines.slice(0, start), ...replLines, ...fileLines.slice(start + searchLines.length)];
  return { ok: true, code: next.join('\n') };
}

/** 依序套用所有區塊；任何一塊失敗就整體失敗並回傳原程式（不留半套用狀態） */
export function applySearchReplaceBlocks(code: string, blocks: SearchReplaceBlock[]): PatchApplyResult {
  const original = code.replace(/\r\n?/g, '\n');
  if (blocks.length === 0) return { ok: false, code: original, applied: 0, error: '回應中沒有 SEARCH/REPLACE 區塊' };
  let cur = original;
  for (let i = 0; i < blocks.length; i++) {
    const r = applyOne(cur, blocks[i]);
    if (!r.ok) return { ok: false, code: original, applied: i, error: r.error, failedIndex: i };
    cur = r.code;
  }
  return { ok: true, code: cur, applied: blocks.length };
}

export function applyPatchText(code: string, responseText: string): PatchApplyResult {
  return applySearchReplaceBlocks(code, parseSearchReplaceBlocks(responseText));
}
