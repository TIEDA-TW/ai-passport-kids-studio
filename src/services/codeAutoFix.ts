import type { LintIssue, LintResult } from '../types/app';
import { lintPassportCode, scanPython } from './codeLinter';

// 本地確定性自動修復器：linter 已能精確定位的問題直接在瀏覽器改好，省下一次 LLM 呼叫。
//
// 只做「原本一定會出錯、修改後語意就是作者唯一可能意圖」的轉換：
// 1. missing-global：函式先讀取頂層變數又在後面賦值（必定 UnboundLocalError）→ 在函式開頭補 global。
//    （只賦值、從不讀取的 shadow-global 只是警告，可能是刻意的區域變數，不自動改。）
// 2. int-arg-float：range()／randint()／randrange() 的參數是必定得到浮點數的運算式（含 / 或浮點常值），
//    或是整數值的浮點常值（10.0）→ 用 int(...) 包起來。原本必定 TypeError，因此不會破壞可運作的程式。
//    非整數的浮點常值（range(0, 10, 0.5)）不修：int(0.5) = 0 會變成另一種錯誤，交給 LLM 重寫邏輯。
// 3. missing-import：使用 random./math./time./json./gc. 卻沒 import → 在檔頭補 import（原本必定 NameError）。
// 4. missing-display-alias：使用 d.xxx 卻從未定義 d → 在 import passport 後補 d = passport.display。
// 5. missing-import-passport：使用 passport.xxx 卻沒 import passport → 檔頭補 import passport。
// 每次修改後重新 lint；包含字串的行、跨多行的敘述一律不動（避免改到字串內容）。

export interface AutoFixResult {
  code: string;
  changed: boolean;
  /** 套用了哪些修復（給家長／開發者看的說明） */
  applied: string[];
  lint: LintResult;
}

const FIXABLE_RULES = new Set([
  'missing-global',
  'int-arg-float',
  'missing-import',
  'missing-display-alias',
  'missing-import-passport',
]);

export function isLocallyFixable(issue: LintIssue): boolean {
  return issue.severity === 'error' && Boolean(issue.rule && FIXABLE_RULES.has(issue.rule));
}

function leadingImportInsertIndex(lines: string[]): number {
  // 插在檔頭連續的 import／註解／空行之後（不插進函式或字串裡）
  let idx = 0;
  let lastImport = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t || t.startsWith('#')) continue;
    if (/^(import|from)\s/.test(lines[i])) {
      lastImport = i;
      continue;
    }
    break;
  }
  idx = lastImport + 1;
  return idx;
}

function fixMissingGlobals(code: string, issues: LintIssue[]): { code: string; notes: string[] } {
  const byDef = new Map<number, Set<string>>();
  for (const i of issues) {
    if (i.rule !== 'missing-global' || !i.data) continue;
    const defLine = Number(i.data.defLine);
    const name = String(i.data.name);
    if (!byDef.has(defLine)) byDef.set(defLine, new Set());
    byDef.get(defLine)!.add(name);
  }
  if (byDef.size === 0) return { code, notes: [] };
  const scan = scanPython(code);
  const lines = code.replace(/\r\n?/g, '\n').split('\n');
  const inserts: Array<{ at: number; text: string; note: string }> = [];
  for (const [defLine, names] of byDef) {
    const defStmt = scan.statements.find((s) => s.line === defLine);
    if (!defStmt || !/^(?:async\s+)?def\s/.test(defStmt.code)) continue;
    // 同一行就寫函式主體（def f(): x += 1）不處理
    if (/\)\s*(?:->[^:]*)?:\s*\S/.test(defStmt.code)) continue;
    const body = scan.statements.find((s) => s.line > defStmt.endLine);
    if (!body || body.indent <= defStmt.indent) continue;
    const indentStr = lines[body.line - 1].slice(0, lines[body.line - 1].length - lines[body.line - 1].trimStart().length);
    const sorted = [...names].sort();
    inserts.push({ at: body.line - 1, text: `${indentStr}global ${sorted.join(', ')}`, note: `補上 global ${sorted.join(', ')}` });
  }
  inserts.sort((a, b) => b.at - a.at);
  for (const ins of inserts) lines.splice(ins.at, 0, ins.text);
  return { code: lines.join('\n'), notes: inserts.map((i) => i.note).reverse() };
}

function wrapIntArgs(code: string, issues: LintIssue[]): { code: string; notes: string[] } {
  const targets = issues.filter((i) => i.rule === 'int-arg-float' && i.data);
  if (targets.length === 0) return { code, notes: [] };
  const scan = scanPython(code);
  const lines = code.replace(/\r\n?/g, '\n').split('\n');
  const notes: string[] = [];
  const byLine = new Map<number, LintIssue[]>();
  for (const t of targets) {
    if (!byLine.has(t.line)) byLine.set(t.line, []);
    byLine.get(t.line)!.push(t);
  }
  for (const [lineNo, list] of byLine) {
    const stmt = scan.statements.find((s) => s.line === lineNo);
    const scanned = scan.lines[lineNo - 1];
    // 只處理「單行、沒有字串」的敘述：此時程式碼視圖與原始行（扣掉註解）逐字相同
    if (!stmt || stmt.endLine !== lineNo || !scanned || scanned.strings.length > 0) continue;
    const raw = lines[lineNo - 1];
    const codePart = scanned.code;
    if (raw.slice(0, codePart.length) !== codePart) continue;
    let rewritten = codePart;
    for (const issue of list) {
      const fn = String(issue.data!.fn);
      const argIdx = Number(issue.data!.argIdx);
      const re = new RegExp(`(^|[^\\w.])(${fn.replace('.', '\\.')})\\s*\\(`, 'g');
      let m: RegExpExecArray | null;
      let done = false;
      while (!done && (m = re.exec(rewritten))) {
        const open = m.index + m[0].length - 1;
        let depth = 0;
        let close = -1;
        for (let i = open; i < rewritten.length; i++) {
          if ('([{'.includes(rewritten[i])) depth++;
          else if (')]}'.includes(rewritten[i])) {
            depth--;
            if (depth === 0) {
              close = i;
              break;
            }
          }
        }
        if (close < 0) break;
        const inner = rewritten.slice(open + 1, close);
        // 頂層逗號切參數並保留原本的空白
        const parts: string[] = [];
        let d = 0;
        let start = 0;
        for (let i = 0; i < inner.length; i++) {
          if ('([{'.includes(inner[i])) d++;
          else if (')]}'.includes(inner[i])) d--;
          else if (inner[i] === ',' && d === 0) {
            parts.push(inner.slice(start, i));
            start = i + 1;
          }
        }
        parts.push(inner.slice(start));
        const target = parts[argIdx];
        if (target === undefined || target.trim() !== String(issue.data!.arg) || /^\s*int\s*\(/.test(target)) continue;
        const lead = target.match(/^\s*/)?.[0] ?? '';
        const trail = target.match(/\s*$/)?.[0] ?? '';
        parts[argIdx] = `${lead}int(${target.trim()})${trail}`;
        rewritten = `${rewritten.slice(0, open + 1)}${parts.join(',')}${rewritten.slice(close)}`;
        notes.push(`第 ${lineNo} 行 ${fn}() 參數改成 int(${target.trim()})`);
        done = true;
      }
    }
    lines[lineNo - 1] = rewritten + raw.slice(codePart.length);
  }
  return { code: lines.join('\n'), notes };
}

function fixMissingImports(code: string, issues: LintIssue[]): { code: string; notes: string[] } {
  const lines = code.replace(/\r\n?/g, '\n').split('\n');
  const notes: string[] = [];
  const hasPassportIssue = issues.some((i) => i.rule === 'missing-import-passport');
  if (hasPassportIssue && /(^|[^\w.])passport\.[A-Za-z_]/m.test(code)) {
    lines.splice(0, 0, 'import passport');
    notes.push('補上 import passport');
  }
  const mods = [...new Set(issues.filter((i) => i.rule === 'missing-import' && i.data).map((i) => String(i.data!.module)))];
  if (mods.length > 0) {
    const at = leadingImportInsertIndex(lines);
    lines.splice(at, 0, ...mods.map((m) => `import ${m}`));
    notes.push(...mods.map((m) => `補上 import ${m}`));
  }
  if (issues.some((i) => i.rule === 'missing-display-alias')) {
    const idx = lines.findIndex((l) => /^import\s+passport\s*(#.*)?$/.test(l));
    if (idx >= 0) {
      lines.splice(leadingImportInsertIndex(lines), 0, 'd = passport.display');
      notes.push('補上 d = passport.display');
    }
  }
  return { code: lines.join('\n'), notes };
}

export function autoFixPassportCode(code: string, maxPasses = 6): AutoFixResult {
  let cur = code;
  const applied: string[] = [];
  let lint = lintPassportCode(cur);
  for (let pass = 0; pass < maxPasses && !lint.ok; pass++) {
    const fixable = lint.issues.filter(isLocallyFixable);
    if (fixable.length === 0) break;
    let next = cur;
    const notes: string[] = [];
    // 先補 import（會改變行號），再重新 lint 處理行號相依的修復
    const imp = fixMissingImports(next, fixable);
    if (imp.code !== next) {
      next = imp.code;
      notes.push(...imp.notes);
    } else {
      const g = fixMissingGlobals(next, fixable);
      next = g.code;
      notes.push(...g.notes);
      if (next === cur) {
        const w = wrapIntArgs(next, fixable);
        next = w.code;
        notes.push(...w.notes);
      }
    }
    if (next === cur) break;
    cur = next;
    applied.push(...notes);
    lint = lintPassportCode(cur);
  }
  return { code: cur, changed: cur !== code, applied, lint };
}
