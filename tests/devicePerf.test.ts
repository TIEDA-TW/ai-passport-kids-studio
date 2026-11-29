// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_TEMPLATES } from '../src/data/templates';
import { PERF_EDGE_CASES, PERF_GAMES } from './fixtures/perfGames';
import { calibrateLoopUs, estimateDeviceMs, FAKE_TIME_PY, median, PERF_ST7789_PY, runDevicePerf, type FrameStat } from './helpers/devicePerf';
import { FAKE_ES8311_PY, FAKE_MACHINE_PY, loadNodeMicroPython } from './helpers/micropythonNode';
import { parsePerfLines, summarizePerf } from '../src/services/mpremoteWeb';

// 掌機效能基準（模擬量測＋估算，不是實機數字）。
// 在 MicroPython WASM 用「實機 SDK」跑 6 個內建範本與 3 個 AI 風格作品，統計每幀的運算量、SPI 位元組、開檔次數與配置量。
// 另外把同一腳本交給「優化前的 SDK」（tests/fixtures/passport_sdk_perf_baseline.py）跑，逐幀比對整個螢幕的 CRC，
// 確保優化沒有改變任何一個像素。設 PERF_REPORT=1 會印出優化前後的對照表。

const ROOT = resolve(__dirname, '..');
const BASELINE = readFileSync(resolve(ROOT, 'tests/fixtures/passport_sdk_perf_baseline.py'), 'utf-8');
const SCENARIOS = [
  ...BUILTIN_TEMPLATES.map((t) => ({ id: t.id, code: t.code })),
  ...PERF_GAMES.map((g) => ({ id: g.id, code: g.code })),
];
const FRAMES = 60;
const REPORT = !!process.env.PERF_REPORT;

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);

function summarize(frames: FrameStat[]) {
  const steady = frames.slice(5);
  return {
    us: median(steady.map((f) => f.us)),
    usMean: steady.reduce((a, f) => a + f.us, 0) / steady.length,
    usMax: Math.max(...steady.map((f) => f.us)),
    spiMean: steady.reduce((a, f) => a + f.spi, 0) / steady.length,
    showUs: median(steady.map((f) => f.showUs)),
    spi: median(steady.map((f) => f.spi)),
    spiMax: Math.max(...steady.map((f) => f.spi)),
    blits: median(steady.map((f) => f.blits)),
    opens: steady.reduce((a, f) => a + f.opens, 0),
    alloc: median(steady.map((f) => f.alloc)),
    fb: median(steady.map((f) => f.fb)),
    fbMean: mean(steady.map((f) => f.fb)),
    blitsMean: mean(steady.map((f) => f.blits)),
    allocMean: mean(steady.map((f) => f.alloc)),
  };
}

describe('掌機效能基準（MicroPython WASM 模擬量測）', () => {
  it('優化前後每一幀的螢幕像素完全相同（CRC32 逐幀比對）', async () => {
    for (const s of [...SCENARIOS, ...PERF_EDGE_CASES]) {
      const now = await runDevicePerf(s.code, { frames: 50, capture: true });
      const old = await runDevicePerf(s.code, { frames: 50, capture: true, sdkSource: BASELINE });
      expect(now.frames.map((f) => f.crc), s.id).toEqual(old.frames.map((f) => f.crc));
    }
  }, 240000);

  it('靜態畫面：第一幀整頁送出，之後每幀 0 bytes SPI、0 次 blit（差異更新）', async () => {
    const code = `import passport
d = passport.display
def on_frame(dt):
    d.clear(passport.CREAM)
    d.hud_bar("靜態畫面", "OK", hearts=2)
    d.asset("ani_owl_big", 96, 120)
    d.text_center("沒有東西在動", 200, passport.BROWN, size=1)
    d.show()
passport.start(on_frame, None, fps=20)
`;
    const r = await runDevicePerf(code, { frames: 12 });
    expect(r.frames[0].spi).toBe(240 * 320 * 2);
    for (const f of r.frames.slice(1)) {
      expect(f.spi).toBe(0);
      expect(f.blits).toBe(0);
    }
  }, 60000);

  it('每幀運算量、SPI 傳輸量與開檔次數在回歸上限內（確定性指標）', async () => {
    const loopUs = await calibrateLoopUs();
    const rows: string[] = [];
    const checks: Array<() => void> = [];
    for (const s of SCENARIOS) {
      const nowRun = await runDevicePerf(s.code, { frames: FRAMES });
      const now = summarize(nowRun.frames);
      const cnt = summarize((await runDevicePerf(s.code, { frames: FRAMES, mode: 'count' })).frames);
      const est = estimateDeviceMs({ us: now.usMean, spi: now.spiMean, blits: now.blitsMean }, loopUs);
      const binOpens = Object.entries(nowRun.openPaths)
        .filter(([p]) => p.endsWith('.bin'))
        .reduce((a, [, n]) => a + n, 0);
      if (REPORT) {
        const oldRun = await runDevicePerf(s.code, { frames: FRAMES, sdkSource: BASELINE });
        const old = summarize(oldRun.frames);
        const oldCnt = summarize((await runDevicePerf(s.code, { frames: FRAMES, mode: 'count', sdkSource: BASELINE })).frames);
        const oldEst = estimateDeviceMs({ us: old.usMean, spi: old.spiMean, blits: old.blitsMean }, loopUs);
        rows.push(
          [
            s.id.padEnd(18),
            `迴圈圈數 平均 ${Math.round(old.usMean / loopUs)}→${Math.round(now.usMean / loopUs)} 最大 ${Math.round(old.usMax / loopUs)}→${Math.round(now.usMax / loopUs)}`,
            `fb呼叫 ${oldCnt.fbMean.toFixed(0)}→${cnt.fbMean.toFixed(0)}`,
            `SPI 平均 ${Math.round(old.spiMean)}→${Math.round(now.spiMean)} B`,
            `blit ${old.blitsMean.toFixed(1)}→${now.blitsMean.toFixed(1)}`,
            `開檔 ${old.opens}→${now.opens} ${JSON.stringify(nowRun.openPaths)}`,
            `配置 ${Math.round(old.allocMean)}→${Math.round(now.allocMean)} B/幀`,
            `常駐堆積 ${oldRun.heap}→${nowRun.heap} B`,
            `估實機 ${oldEst.total.toFixed(0)}→${est.total.toFixed(0)} ms (cpu ${est.cpu.toFixed(0)} + spi ${est.spi.toFixed(0)})`,
          ].join(' | ')
        );
      }
      checks.push(() => {
        // 字形／貼圖只在第一次用到時讀檔（之後都在 RAM 快取）
        expect(binOpens, `${s.id} font/assets.bin 開檔次數`).toBeLessThanOrEqual(24);
        // 每幀最多整頁 153600 bytes
        expect(now.spiMax, `${s.id} 每幀 SPI 位元組`).toBeLessThanOrEqual(240 * 320 * 2);
        // framebuf 原生呼叫次數 ≈ Python 繪圖迴圈圈數（優化前捲動遊戲每幀 1500～4200 次，優化後 < 250）
        expect(cnt.fbMean, `${s.id} 每幀 framebuf 呼叫`).toBeLessThan(400);
        // 估算的實機 CPU 時間（受 WASM 計時雜訊影響，寬鬆上限）
        expect(est.cpu, `${s.id} 估算 CPU ms`).toBeLessThan(120);
      });
    }
    if (REPORT) console.info(`[perf] loop=${loopUs.toFixed(3)}us\n` + rows.join('\n'));
    for (const c of checks) c();
  }, 600000);

  // 真正的 passport.start 主迴圈（假時間：sleep_ms 會推進時間），on_frame 每幀假裝耗時 workMs
  async function runRealLoop(sdk: string, workMs: number, frames: number, extra: Record<string, string> = {}) {
    const { mp, out } = await loadNodeMicroPython();
    mp.FS.writeFile('/machine.py', FAKE_MACHINE_PY);
    mp.FS.writeFile('/es8311.py', FAKE_ES8311_PY);
    mp.FS.writeFile('/st7789.py', PERF_ST7789_PY);
    mp.FS.writeFile('/fake_time.py', FAKE_TIME_PY);
    mp.FS.writeFile('/passport.py', sdk.replace(/\r\n/g, '\n'));
    for (const [n, c] of Object.entries(extra)) mp.FS.writeFile(`/${n}`, c);
    const before = out.length;
    mp.runPython(`
import sys, json
import fake_time
sys.modules["time"] = fake_time
import passport
class _Done(Exception):
    pass
N = [0]
T0 = [0]
def on_frame(dt):
    if N[0] == 0:
        T0[0] = fake_time.NOW[0]
    N[0] += 1
    if N[0] > ${frames}:
        raise _Done()
    fake_time.NOW[0] += ${workMs}
    passport.display.clear(passport.NAVY)
    passport.display.text("貓 " + str(N[0]), 10, 10)
    passport.display.show()
try:
    passport.start(on_frame, None, fps=20)
except _Done:
    pass
print("LOOPJSON:" + json.dumps({"period": (fake_time.NOW[0] - T0[0]) / ${frames}}))
`);
    const lines = out.slice(before);
    const j = JSON.parse(lines.find((l) => l.startsWith('LOOPJSON:'))!.slice(9)) as { period: number };
    return { period: j.period, lines };
  }

  it('主迴圈：畫面落後時不再每幀多睡 10 ms；每 2 秒印一行 ===PASSPORT_PERF===（/noperf 可關閉）', async () => {
    const sdk = readFileSync(resolve(ROOT, 'firmware-base/passport_sdk.py'), 'utf-8');
    // 每幀工作 70 ms、目標 20 fps（50 ms）：舊版 = 70 + 10 ms 固定睡眠；新版只讓出 1 ms
    const old = await runRealLoop(BASELINE, 70, 60);
    const now = await runRealLoop(sdk, 70, 60);
    expect(old.period).toBeGreaterThanOrEqual(79);
    expect(now.period).toBeLessThanOrEqual(72);
    // 工作量小於一幀時仍維持目標幀率（不會跑太快）
    const light = await runRealLoop(sdk, 5, 60);
    expect(light.period).toBeGreaterThanOrEqual(49);
    expect(light.period).toBeLessThanOrEqual(56);
    const perf = now.lines.filter((l) => l.startsWith('===PASSPORT_PERF==='));
    expect(perf.length).toBeGreaterThanOrEqual(1);
    expect(perf[0]).toMatch(/fps=\d+\.\d target=20 frame_ms=\d+ max_ms=\d+ logic_ms=\d+ draw_ms=\d+ spi_ms=\d+ spi_kb=\d+ bands=\d+\.\d io=\d+ gc=\d+ late=\d+ rle=\d+ bmp_kb=\d+ free=\d+/);
    expect(perf[0]).toMatch(/fps=1[34]\.\d/); // 1000 / 71 ms ≈ 14 fps
    // 網頁端的解析器能讀懂實機 SDK 印出的格式
    const parsed = parsePerfLines(now.lines.join('\n'));
    expect(parsed.length).toBe(perf.length);
    expect(parsed[0].target).toBe(20);
    expect(parsed[0].fps).toBeGreaterThan(13);
    expect(summarizePerf(parsed)?.bottleneck).toBe('logic');
    const off = await runRealLoop(sdk, 5, 60, { noperf: '' });
    expect(off.lines.some((l) => l.startsWith('===PASSPORT_PERF==='))).toBe(false);
  }, 120000);
});
