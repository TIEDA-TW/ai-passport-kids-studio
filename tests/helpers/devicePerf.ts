// 掌機效能基準（模擬量測）：在 Node 的 MicroPython WASM 中執行「實機 SDK」（firmware-base/passport_sdk.py），
// 以假的 st7789／machine 驅動跑作品，逐幀統計：
//   us      ：on_frame（含使用者程式呼叫的 d.show()）耗時（WASM 微秒，只能看相對比例）
//   showUs  ：其中 show() 的耗時
//   spi     ：透過 lcd.blit 送出的位元組數（= 實機 SPI 傳輸量）
//   blits   ：blit 次數（每次 = 一次 SPI 交易＋ 3 個視窗命令）
//   opens   ：open() 次數（實機 FatFs 開檔讀取很慢）
//   alloc   ：該幀配置的堆積位元組（gc 停用時量測；實機 GC 次數 ≈ 累積配置量 / 可用堆積）
//   fb      ：（count 模式）framebuf 原生呼叫次數 ≈ Python 端繪圖迴圈的圈數
//   crc     ：（capture 模式）整個 240×320 螢幕內容的 CRC32，用來比對優化前後畫面一致
// WASM 的絕對時間不代表實機；請搭配 calibrateLoopUs() 換算成「簡單迴圈圈數」再估算實機（見 estimateDeviceMs）。
import { getVfsSourceFiles } from '../../src/services/binPackager';
import { compileBitmapsForApp } from '../../src/services/bitmapCompiler';
import { FAKE_ES8311_PY, FAKE_MACHINE_PY, loadNodeMicroPython } from './micropythonNode';

export interface FrameStat {
  us: number;
  showUs: number;
  spi: number;
  blits: number;
  opens: number;
  alloc: number;
  fb: number;
  crc: number;
}

export interface PerfRun {
  frames: FrameStat[];
  fps: number;
  out: string[];
  /** 第 5 幀之後各路徑的開檔次數 */
  openPaths: Record<string, number>;
  /** 跑完後 gc.collect() 仍佔用的堆積（含 SDK、作品、所有快取） */
  heap: number;
}

export const PERF_ST7789_PY = `
import binascii
STATS = [0, 0]
SCREEN = bytearray(240 * 320 * 2)
CAPTURE = [False]
class ST7789:
    _FONT = {" ": (0, 0, 0, 0, 0), "-": (8, 8, 8, 8, 8), ">": (0x41, 0x22, 0x14, 8, 0), ":": (0, 0x36, 0x36, 0, 0),
             "0": (0x3E, 0x51, 0x49, 0x45, 0x3E), "1": (0, 0x42, 0x7F, 0x40, 0), "2": (0x42, 0x61, 0x51, 0x49, 0x46),
             "3": (0x21, 0x41, 0x45, 0x4B, 0x31), "A": (0x7E, 0x11, 0x11, 0x11, 0x7E), "K": (0x7F, 8, 0x14, 0x22, 0x41),
             "O": (0x3E, 0x41, 0x41, 0x41, 0x3E), "S": (0x46, 0x49, 0x49, 0x49, 0x31), "U": (0x3F, 0x40, 0x40, 0x40, 0x3F),
             "P": (0x7F, 9, 9, 9, 6), "D": (0x7F, 0x41, 0x41, 0x22, 0x1C), "N": (0x7F, 4, 8, 0x10, 0x7F)}
    def __init__(self, *a, **k):
        pass
    def fill(self, c):
        pass
    def blit(self, buf, x=0, y=0, w=None, h=None):
        w = w or 240
        h = h or 320
        if len(buf) != w * h * 2:
            raise ValueError("RGB565 buffer size does not match dimensions")
        STATS[0] += len(buf)
        STATS[1] += 1
        if CAPTURE[0] and x == 0 and w == 240:
            SCREEN[y * 480:(y + h) * 480] = buf
    def text(self, m, x, y, c=0xFFFF, scale=2, background=None):
        pass
def crc():
    return binascii.crc32(SCREEN) & 0xFFFFFFFF
`;

// 假時間：ticks_ms 由測試推進（每幀 = 1000/fps ms），讓震動、計時器與按鍵長按完全可重現
export const FAKE_TIME_PY = `
import time as _rt
NOW = [100000]
def ticks_ms():
    return NOW[0]
def ticks_us():
    return _rt.ticks_us()
def ticks_add(a, b):
    return a + b
def ticks_diff(a, b):
    return a - b
def sleep_ms(ms):
    NOW[0] += int(ms)
def sleep(s):
    NOW[0] += int(s * 1000)
def time():
    return NOW[0] // 1000
`;

export interface PerfOptions {
  frames?: number;
  /** 'time'：量時間與配置；'count'：另外包一層計數 framebuf（會拖慢，不量時間） */
  mode?: 'time' | 'count';
  capture?: boolean;
  /** 第幾幀按下哪個鍵（press 事件） */
  presses?: Record<number, string>;
  sdkSource?: string;
}

const cache = new Map<string, Awaited<ReturnType<typeof compileBitmapsForApp>>>();

export async function runDevicePerf(code: string, opts: PerfOptions = {}): Promise<PerfRun> {
  const frames = opts.frames ?? 40;
  const mode = opts.mode ?? 'time';
  let bitmaps = cache.get(code);
  if (!bitmaps) {
    bitmaps = await compileBitmapsForApp(code);
    cache.set(code, bitmaps);
  }
  const files = getVfsSourceFiles(code, bitmaps, undefined, { sourceModules: true });
  const { mp, out } = await loadNodeMicroPython();
  mp.FS.writeFile('/machine.py', FAKE_MACHINE_PY);
  mp.FS.writeFile('/es8311.py', FAKE_ES8311_PY);
  mp.FS.writeFile('/st7789.py', PERF_ST7789_PY);
  mp.FS.writeFile('/fake_time.py', FAKE_TIME_PY);
  for (const f of files) {
    if (f.name === 'boot.py' || f.name === 'main.py') continue;
    if (f.name === 'passport.py' && opts.sdkSource) {
      mp.FS.writeFile('/passport.py', opts.sdkSource.replace(/\r\n/g, '\n'));
      continue;
    }
    mp.FS.writeFile(`/${f.name}`, f.content);
  }
  mp.FS.writeFile('/main_perf.py', code);
  const presses = JSON.stringify(opts.presses ?? { 3: 'OK', 23: 'OK', 43: 'OK' });
  const before = out.length;
  mp.runPython(`
import sys, gc, json, random
import time as _real_time
import fake_time
sys.modules["time"] = fake_time
import st7789, machine
import passport
random.seed(7)
st7789.CAPTURE[0] = ${opts.capture ? 'True' : 'False'}
OPENS = [0]
OPEN_PATHS = {}
_bopen = open
def _count_open(*a, **k):
    OPENS[0] += 1
    if len(ROWS) >= 5:
        OPEN_PATHS[str(a[0])] = OPEN_PATHS.get(str(a[0]), 0) + 1
    return _bopen(*a, **k)
passport.open = _count_open
FBC = [0]
class _CountFB:
    def __init__(self, fb):
        self._f = fb
    def fill(self, *a):
        FBC[0] += 1
        return self._f.fill(*a)
    def fill_rect(self, *a):
        FBC[0] += 1
        return self._f.fill_rect(*a)
    def hline(self, *a):
        FBC[0] += 1
        return self._f.hline(*a)
    def vline(self, *a):
        FBC[0] += 1
        return self._f.vline(*a)
    def pixel(self, *a):
        FBC[0] += 1
        return self._f.pixel(*a)
    def line(self, *a):
        FBC[0] += 1
        return self._f.line(*a)
    def rect(self, *a):
        FBC[0] += 1
        return self._f.rect(*a)
    def ellipse(self, *a):
        FBC[0] += 1
        return self._f.ellipse(*a)
    def blit(self, *a):
        FBC[0] += 1
        return self._f.blit(*a)
if "${mode}" == "count" and passport.display._fb is not None:
    passport.display._fb = _CountFB(passport.display._fb)
ROWS = []
CFG = {}
def _fake_start(on_frame=None, on_button=None, fps=20):
    CFG["f"] = on_frame
    CFG["b"] = on_button
    CFG["fps"] = fps
passport.start = _fake_start
SHOW = [0]
_orig_show = passport.display.show
def _timed_show():
    t = _real_time.ticks_us()
    _orig_show()
    SHOW[0] += _real_time.ticks_diff(_real_time.ticks_us(), t)
passport.display.show = _timed_show
src = open("/main_perf.py").read()
g = {"__name__": "__main__"}
exec(compile(src, "/main.py", "exec"), g)
passport.display.reload_fonts()
fps = max(1, min(30, int(CFG.get("fps", 20))))
interval = max(16, 1000 // fps)
PRESSES = json.loads('${presses}')
for i in range(${frames}):
    fake_time.NOW[0] += interval
    gc.collect()
    s0 = st7789.STATS[0]
    b0 = st7789.STATS[1]
    o0 = OPENS[0]
    f0 = FBC[0]
    SHOW[0] = 0
    gc.disable()
    a0 = gc.mem_alloc()
    t0 = _real_time.ticks_us()
    k = PRESSES.get(str(i))
    if k and CFG.get("b") is not None:
        CFG["b"](k, "press")
    if CFG.get("f") is not None:
        CFG["f"](interval)
    if passport.display._pending_flush:
        passport.display.show()
    us = _real_time.ticks_diff(_real_time.ticks_us(), t0)
    a1 = gc.mem_alloc()
    gc.enable()
    ROWS.append([us, SHOW[0], st7789.STATS[0] - s0, st7789.STATS[1] - b0, OPENS[0] - o0, a1 - a0, FBC[0] - f0, st7789.crc() if st7789.CAPTURE[0] else 0])
print("PERFJSON:" + json.dumps({"fps": fps, "rows": ROWS, "opens": OPEN_PATHS}))
`);
  // 另一次 runPython 才 gc（同一次呼叫內 WASM 的保守式堆疊掃描會誤留暫存物件）
  mp.runPython('ROWS = None\ngc.collect()\ngc.collect()\nprint("HEAP:" + str(gc.mem_alloc()))');
  const lines = out.slice(before);
  const heap = Number((lines.find((l) => l.startsWith('HEAP:')) ?? 'HEAP:0').slice(5));
  const line = lines.filter((l) => l.startsWith('PERFJSON:')).pop();
  if (!line) throw new Error(`效能基準沒有輸出：\n${lines.join('\n')}`);
  const r = JSON.parse(line.slice(9)) as { fps: number; rows: number[][]; opens: Record<string, number> };
  return {
    fps: r.fps,
    out: lines,
    openPaths: r.opens,
    heap,
    frames: r.rows.map(([us, showUs, spi, blits, opens, alloc, fb, crc]) => ({ us, showUs, spi, blits, opens, alloc, fb, crc })),
  };
}

/** 在同一個 WASM 執行環境量「x = x + 1 迴圈一圈」的微秒數，用來把 WASM 時間換算成迴圈圈數 */
export async function calibrateLoopUs(): Promise<number> {
  const { mp, out } = await loadNodeMicroPython();
  const before = out.length;
  mp.runPython(`
import time
def _bench():
    x = 0
    t = time.ticks_us()
    for i in range(300000):
        x = x + 1
    return time.ticks_diff(time.ticks_us(), t)
_bench()
best = min(_bench() for _ in range(3))
print("CAL:" + str(best / 300000))
`);
  const l = out.slice(before).find((s) => s.startsWith('CAL:'));
  return Number(l?.slice(4) ?? 'NaN');
}

/**
 * 估算實機幀時間（估算，不是量測）：
 * - CPU：WASM 時間換成「簡單迴圈圈數」，ESP32-C3 160 MHz 的 MicroPython 假設每秒 25 萬～50 萬圈（中位 35 萬）；
 * - SPI：80 MHz 理論 10 MB/s，實際（ESP-IDF 分段 DMA＋Python 呼叫）以 7 MB/s 計，每次 blit 另加約 0.25 ms 的視窗命令與 Python 開銷。
 */
export function estimateDeviceMs(stat: { us: number; spi: number; blits: number }, loopUs: number, itersPerSec = 350000) {
  const loops = stat.us / loopUs;
  const cpu = (loops / itersPerSec) * 1000;
  const spi = (stat.spi / 7_000_000) * 1000 + stat.blits * 0.25;
  return { cpu, spi, total: cpu + spi };
}

export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
