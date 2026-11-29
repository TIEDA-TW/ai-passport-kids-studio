// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { BUILTIN_TEMPLATES } from '../src/data/templates';
import { getVfsSourceFiles } from '../src/services/binPackager';
import { generateFontBin } from '../src/services/deviceDataPack';
import {
  compileMultiSizeFontSubset,
  extractNonAsciiChars,
  generateFontCachePy,
  stripPythonDocstrings,
} from '../src/services/fontCompiler';
import { FAKE_ES8311_PY, FAKE_MACHINE_PY, loadNodeMicroPython } from './helpers/micropythonNode';

// 掌機記憶體預算（代理量測，不是實機證明）：
// ESP32-C3 無 PSRAM。底座 MicroPython v1.30.0-preview 的 GC 初始堆積 64 KB，並以 MICROPY_GC_SPLIT_HEAP_AUTO
// 向 ESP-IDF 借更多記憶體（ports/esp32/mpconfigport.h），實際可用量需實機回報（boot.py 會印 ===PASSPORT_MEM===）。
// WASM 版堆積會自動擴充、無法直接模擬上限，因此量測 gc.disable() 後 import 期間 gc.mem_alloc() 的增量
// （不回收 → 包含解析／編譯的暫時配置，是峰值的上界）。WASM 也是 32 位元，物件大小與 ESP32-C3 接近，但
// 解析器的配置策略、qstr 池與 split heap 的碎片化仍與實機不同，數字只能拿來比較與防止退化。

/** total：期間的配置總量（峰值上界）；kept：之後另一次 runPython 做 gc.collect() 後仍保留的量 */
async function measure(code: string, files: Record<string, string | Uint8Array>): Promise<{ total: number; kept: number }> {
  const { mp, out } = await loadNodeMicroPython();
  mp.FS.writeFile('/machine.py', FAKE_MACHINE_PY);
  mp.FS.writeFile('/es8311.py', FAKE_ES8311_PY);
  for (const [n, c] of Object.entries(files)) mp.FS.writeFile(`/${n}`, c);
  mp.runPython('import time, json, machine, es8311, gc\ngc.collect()');
  const before = out.length;
  mp.runPython(`import gc\ngc.collect()\n_a = gc.mem_alloc()\ngc.disable()\n${code}\n_b = gc.mem_alloc()\ngc.enable()`);
  mp.runPython('gc.collect()\ngc.collect()\nprint("MEM", _b - _a, gc.mem_alloc() - _a)');
  const line = out.slice(before).find((l) => l.startsWith('MEM ')) || '';
  const [, total, kept] = line.split(' ').map(Number);
  return { total, kept };
}
const allocDuring = async (code: string, files: Record<string, string | Uint8Array>) => (await measure(code, files)).total;

const tpl = BUILTIN_TEMPLATES[0].code;
const mpyFiles = Object.fromEntries(getVfsSourceFiles(tpl).map((f) => [f.name, f.content]));
const pyFiles = Object.fromEntries(getVfsSourceFiles(tpl, undefined, undefined, { sourceModules: true }).map((f) => [f.name, f.content]));

describe('掌機記憶體預算（MicroPython WASM 代理量測）', () => {
  it('passport：以 .mpy 載入比以 .py 原始碼載入配置更少，且在上限內', async () => {
    const pyM = await measure('import passport', { 'passport.py': pyFiles['passport.py'] });
    const mpyM = await measure('import passport', { 'passport.mpy': mpyFiles['passport.mpy'] });
    const py = pyM.total;
    const mpy = mpyM.total;
    console.info(`[mem] import passport: .py total<=${py} kept=${pyM.kept}; .mpy total<=${mpy} kept=${mpyM.kept}`);
    expect(mpy).toBeLessThan(py);
    expect(mpy).toBeLessThan(72 * 1024);
  }, 30000);

  it('字型：/font.bin 只讀索引，比整份 import font_cache.py 省下大部分配置', async () => {
    const glyphs = compileMultiSizeFontSubset(tpl);
    const fontPy = generateFontCachePy(glyphs);
    // 舊做法：整份 import font_cache.py，並由 SDK 複製進三個 dict（字形字串一直留在 RAM）
    const legacy = await measure('import font_cache\ng12 = dict(font_cache.GLYPHS_12) if hasattr(font_cache, "GLYPHS_12") else {}\ng16 = dict(font_cache.GLYPHS)\ng24 = dict(font_cache.GLYPHS_24) if hasattr(font_cache, "GLYPHS_24") else {}', {
      'font_cache.py': fontPy,
    });
    // 新做法：只讀索引，字形用到時才讀（SDK 會把用過的字形快取成 bytes，這裡也讀 20 個並保留）
    // 公平比較：用同一份字形產生 font.bin
    const files = { 'passport.mpy': mpyFiles['passport.mpy'], 'font.bin': generateFontBin(glyphs) };
    const base = await measure('import passport', files);
    const bin = await measure(
      'import passport\n_keep = [passport._FONT_BIN.glyph(_c, 16) for _c in list(passport._FONT_BIN._index())[:20]]',
      files
    );
    const binKept = bin.kept - base.kept;
    console.info(
      `[mem] font (${Object.keys(glyphs.g16).length} chars): font_cache.py total<=${legacy.total} kept=${legacy.kept}; font.bin index+20 glyphs total<=${bin.total - base.total} kept=${binKept}`
    );
    expect(binKept).toBeLessThan(legacy.kept / 2);
  }, 30000);

  it('開機到作品第一幀前（passport.mpy＋字型索引＋Display 條帶緩衝）在上限內', async () => {
    const total = await allocDuring('import passport\npassport.display._get_glyph_bytes("貓", 16)', {
      'passport.mpy': mpyFiles['passport.mpy'],
      'font.bin': mpyFiles['font.bin'],
      'assets.bin': mpyFiles['assets.bin'],
    });
    console.info(`[mem] import passport + font index (.mpy) <= ${total} B`);
    // 修正前（passport.py＋含 docstring 字的 font_cache.py）實測約 207 KB
    expect(total).toBeLessThan(96 * 1024);
  }, 30000);

  it('字型子集不收底座程式 docstring 的中文，但保留一般字串（例如熱點頁 HTML、螢幕訊息）', () => {
    const q3 = '"""';
    const s3 = "'''";
    const code = [
      'def f():',
      `    ${q3}說明文字${q3}`,
      '    show("開始")',
      `HTML = ${q3}<p>網頁</p>${q3}`,
      'class A:',
      `    ${s3}類別${s3}`,
      '',
    ].join('\n');
    const chars = extractNonAsciiChars(stripPythonDocstrings(code)).join('');
    expect(chars).toContain('開始');
    expect(chars).toContain('網頁');
    expect(chars).not.toContain('說');
    expect(chars).not.toContain('類');
  });
});
