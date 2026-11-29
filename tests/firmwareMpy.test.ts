// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_TEMPLATES } from '../src/data/templates';
import { FIRMWARE_MPY } from '../src/firmware-mpy/generated';
import { getFirmwareMpy, getVfsSourceFiles, STALE_DEVICE_FILES } from '../src/services/binPackager';
import { compileBitmapsForApp } from '../src/services/bitmapCompiler';
import { FAKE_ES8311_PY, FAKE_MACHINE_PY, loadNodeMicroPython } from './helpers/micropythonNode';

// 預先編譯的底座模組（.mpy）：
// 1) 與 firmware-base 的 .py 原始碼同步（改了 .py 卻忘了重跑 scripts/build-firmware-mpy.py 會在這裡失敗；CI 不需要 mpy-cross）
// 2) 標頭是 mpy v6 且不含 native code（與 CPU 架構無關，底座 MicroPython 1.30.0-preview／mpy 6.3 可載入）
// 3) 在 MicroPython WASM 中，從「打包出的 VFS 內容」實際 import .mpy 版 passport，跑 6 個內建範本各數十幀

const ROOT = resolve(__dirname, '..');

describe('底座 .mpy 產物', () => {
  it('與 .py 原始碼同步（LF 換行後的 SHA-256 一致）', () => {
    expect(FIRMWARE_MPY.map((e) => e.module).sort()).toEqual(['captive_portal', 'passport']);
    for (const e of FIRMWARE_MPY) {
      const src = readFileSync(resolve(ROOT, e.source), 'utf-8').replace(/\r\n/g, '\n');
      const sha = createHash('sha256').update(src, 'utf-8').digest('hex');
      expect(sha, `${e.source} 已修改，請執行 python scripts/build-firmware-mpy.py 重新產生 .mpy`).toBe(e.sourceSha256);
    }
  });

  it('標頭為 mpy v6、無 native 架構旗標、small int 位元數不超過 ESP32 的 31', () => {
    const mpy = getFirmwareMpy();
    for (const mod of ['passport', 'captive_portal']) {
      const b = mpy[mod];
      expect(String.fromCharCode(b[0])).toBe('M');
      expect(b[1]).toBe(6);
      expect(b[2] >> 2).toBe(0);
      expect(b[3]).toBeLessThanOrEqual(31);
    }
  });

  it('VFS 只放 .mpy 與二進位字型／貼圖，不放會被優先載入的舊 .py', () => {
    const names = getVfsSourceFiles('import passport\n').map((f) => f.name);
    expect(names).toContain('passport.mpy');
    expect(names).toContain('captive_portal.mpy');
    expect(names).toContain('font.bin');
    expect(names).toContain('assets.bin');
    expect(names).toContain('passport_sdk.py'); // 相容別名（極小）
    for (const stale of STALE_DEVICE_FILES) expect(names).not.toContain(stale);
  });
});

const FAKE_ST7789_PY = `
BLITS = [0]
TEXTS = []
class ST7789:
    # 與底座凍結驅動相同：SDK 會借用它的 5x7 ASCII 字形
    _FONT = {" ": (0, 0, 0, 0, 0), "-": (4, 4, 4, 4, 4), "A": (0x3E, 9, 9, 9, 0x3E), "0": (0x1E, 0x21, 0x25, 0x21, 0x1E)}
    def __init__(self, *a, **k):
        pass
    def fill(self, c):
        pass
    def blit(self, buf, x=0, y=0, w=None, h=None):
        BLITS[0] += 1
    def text(self, m, x, y, c=0xFFFF, scale=2, background=None):
        TEXTS.append(str(m))
`;

async function loadDeviceVfs(files: Array<{ name: string; content: string | Uint8Array }>) {
  const { mp, out } = await loadNodeMicroPython();
  mp.FS.writeFile('/machine.py', FAKE_MACHINE_PY);
  mp.FS.writeFile('/es8311.py', FAKE_ES8311_PY);
  mp.FS.writeFile('/st7789.py', FAKE_ST7789_PY);
  for (const f of files) {
    if (f.name === 'boot.py' || f.name === 'main.py') continue;
    mp.FS.writeFile(`/${f.name}`, f.content);
  }
  return { mp, out };
}

describe('記憶體不足不可靜默（.mpy 版 passport）', () => {
  it('條帶緩衝配置失敗時降級成 16 列並印出 ===PASSPORT_BAND_OOM===；字型索引 MemoryError 印出 ===PASSPORT_FONT_OOM===，螢幕底部顯示 LOW MEM', async () => {
    const files = getVfsSourceFiles('import passport\npassport.display.text("貓咪", 10, 10)\n');
    const { mp, out } = await loadDeviceVfs(files);
    const before = out.length;
    mp.runPython(`
import json, passport, st7789
_real = bytearray
def _small_only(n=0, *a):
    if isinstance(n, int) and n >= 240 * 32 * 2:
        raise MemoryError("memory allocation failed")
    return _real(n, *a)
passport.bytearray = _small_only
d = passport.Display()
del passport.bytearray
def _oom_open(*a, **k):
    raise MemoryError("memory allocation failed")
passport.open = _oom_open
passport._FONT_BIN._idx = None
g = passport._FONT_BIN.glyph("貓", 16)
del passport.open
d.text("A", 0, 0)
d.show()
print("JSON:" + json.dumps({"bh": d._bh, "nb": d._nb, "glyph": g is None, "oom": sorted(passport._OOM_FLAGS), "texts": st7789.TEXTS}))
`);
    const lines = out.slice(before);
    const r = JSON.parse(lines.filter((l) => l.startsWith('JSON:')).pop()!.slice(5)) as {
      bh: number;
      nb: number;
      glyph: boolean;
      oom: string[];
      texts: string[];
    };
    expect(r.bh).toBe(16);
    expect(r.nb).toBe(20);
    expect(r.glyph).toBe(true);
    expect(r.oom).toEqual(['BAND', 'FONT']);
    expect(lines.some((l) => l.startsWith('===PASSPORT_BAND_OOM=== free'))).toBe(true);
    expect(lines.some((l) => l.startsWith('===PASSPORT_FONT_OOM=== free'))).toBe(true);
    expect(r.texts.some((t) => t.startsWith('LOW MEM: BAND FONT'))).toBe(true);
  }, 30000);
});

describe('在 MicroPython WASM 以 .mpy 載入 passport 並跑內建範本', () => {
  for (const tpl of BUILTIN_TEMPLATES) {
    it(`${tpl.id}：import passport.mpy、從 font.bin 讀字形、跑 40 幀不出錯`, async () => {
      const bitmaps = await compileBitmapsForApp(tpl.code);
      const files = getVfsSourceFiles(tpl.code, bitmaps);
      const { mp, out } = await loadDeviceVfs(files);
      mp.FS.writeFile('/main_tpl.py', tpl.code);
      const before = out.length;
      mp.runPython(`
import sys, gc, json
import passport, st7789
assert passport.__file__.endswith("passport.mpy"), passport.__file__
FRAMES = [0]
def _fake_start(on_frame=None, on_button=None, fps=20):
    for i in range(40):
        passport.buttons.sample()
        if on_button is not None and i in (5, 15, 25):
            on_button(passport.OK if hasattr(passport, "OK") else 3, "press")
        if on_frame is not None:
            on_frame(50)
        if passport.display._pending_flush:
            passport.display.show()
        FRAMES[0] += 1
passport.start = _fake_start
src = open("/main_tpl.py").read()
g = {"__name__": "__main__"}
exec(compile(src, "/main.py", "exec"), g)
chars = [c for c in src if ord(c) > 127]
got = None
for c in chars:
    if passport._FONT_BIN.has(c):
        got = passport.display._get_glyph_bytes(c, 16)[0]
        break
print("JSON:" + json.dumps({"frames": FRAMES[0], "blits": st7789.BLITS[0], "glyph": len(got) if got else 0, "nchars": len(chars), "oom": sorted(passport._OOM_FLAGS)}))
`);
      const line = out.slice(before).filter((l) => l.startsWith('JSON:')).pop();
      expect(line, out.slice(before).join('\n')).toBeTruthy();
      const r = JSON.parse(line!.slice(5)) as { frames: number; blits: number; glyph: number; nchars: number; oom: string[] };
      expect(r.frames).toBe(40);
      expect(r.blits).toBeGreaterThan(0);
      if (r.nchars > 0) expect(r.glyph).toBe(32); // 16px 字形 = 32 bytes，從 /font.bin 讀出
      expect(r.oom).toEqual([]);
    }, 60000);
  }
});
