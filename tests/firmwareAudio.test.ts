// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  FAKE_ES8311_PY,
  FAKE_MACHINE_PY,
  loadNodeMicroPython,
  runPyJson,
  type NodeMp,
} from './helpers/micropythonNode';

// 以真正的 MicroPython (WASM) 執行實機 SDK，搭配假的 I2S 驅動檢查音訊幫浦行為
const SDK_PY = fs.readFileSync(path.resolve(__dirname, '../firmware-base/passport_sdk.py'), 'utf8');

async function bootSdk(extraFiles: Record<string, string | Uint8Array> = {}): Promise<{ mp: NodeMp; out: string[] }> {
  const { mp, out } = await loadNodeMicroPython();
  mp.FS.writeFile('/machine.py', FAKE_MACHINE_PY);
  mp.FS.writeFile('/es8311.py', FAKE_ES8311_PY);
  for (const [name, content] of Object.entries(extraFiles)) mp.FS.writeFile(`/${name}`, content);
  mp.FS.writeFile('/passport.py', SDK_PY);
  mp.runPython('import time, json, machine\nimport passport\na = passport.audio');
  return { mp, out };
}

describe('firmware passport_sdk.py 音訊引擎（MicroPython WASM 實跑）', () => {
  let mp: NodeMp;
  let out: string[];

  beforeEach(async () => {
    ({ mp, out } = await bootSdk());
  });

  it('背景音樂幫浦：單次寫入不超過 1024 bytes、預存量不超過 64 ms，且一秒內補滿約 32000 bytes', () => {
    const r = runPyJson<{ first: number[]; total: number; maxWrite: number; ibuf: number }>(
      mp,
      out,
      `
a.bgm_start(((523, 2), (0, 1), (659, 1)), tempo_ms=200)
t = time.ticks_ms()
first = [a._pump(t), a._pump(t), a._pump(t)]
tot = 0
for k in range(1, 101):
    tot += a._pump(time.ticks_add(t, k * 10))
ws = [e[1] for e in machine.LOG if e[0] == "w"]
ibuf = [e[2] for e in machine.LOG if e[0] == "init"][0]
print("JSON:" + json.dumps({"first": first, "total": tot, "maxWrite": max(ws), "ibuf": ibuf}))
`
    );
    expect(r.first).toEqual([1024, 1024, 0]);
    expect(r.maxWrite).toBeLessThanOrEqual(1024);
    expect(r.ibuf).toBe(4096);
    // 100 次 × 10ms = 1 秒 → 32 bytes/ms
    expect(r.total).toBeGreaterThanOrEqual(31000);
    expect(r.total).toBeLessThanOrEqual(33100);
  });

  it('音效不阻塞主迴圈：sfx 當下只預存約 100 ms（每次 write ≤ 1024），其餘由幫浦補完，總長度與舊版阻塞寫入相同', () => {
    const r = runPyJson<{ now: number; maxWrite: number; total: number; expect: number; restSleep: boolean; micInit: boolean; busyAfter: boolean }>(
      mp,
      out,
      `
a.sfx("gameover")
now = sum(e[1] for e in machine.LOG if e[0] == "w")
t0 = time.ticks_ms()
a.play_melody(((0, 120), (440, 60)))
slept = [time.ticks_diff(time.ticks_ms(), t0)]
t = time.ticks_ms()
for k in range(1, 200):
    a._pump(time.ticks_add(t, k * 10))
ws = [e[1] for e in machine.LOG if e[0] == "w"]
# 舊版：每個音 = 時長×32 bytes（至少 64 取樣）＋ 256 bytes 靜音；休止符改成等長靜音
exp = (110 + 110 + 200) * 32 + 3 * 256 + 120 * 32 + 60 * 32 + 256
# 音效播放中呼叫 mic.level()：不切換 I2S 成錄音（音效不被截斷）
a._mark_empty()
n_log = len(machine.LOG)
a.sfx("click")
passport.mic.level()
mic_init = any(e[0] == "init" and e[1] == machine.I2S.RX for e in machine.LOG[n_log:])
busy = a._sfx_busy()
print("JSON:" + json.dumps({"now": now, "maxWrite": max(ws), "total": sum(ws), "expect": exp, "restSleep": slept[0] >= 100, "micInit": mic_init, "busyAfter": busy}))
`
    );
    expect(r.now).toBeGreaterThan(2000);
    expect(r.now).toBeLessThanOrEqual(100 * 32);
    expect(r.maxWrite).toBeLessThanOrEqual(1024);
    expect(r.total).toBe(r.expect);
    expect(r.restSleep).toBe(false);
    expect(r.micInit).toBe(false);
    expect(r.busyAfter).toBe(true);
  });

  it('每個音完整持續（85% 發聲 + 15% 斷音），不再是 36ms 滴答聲', () => {
    const r = runPyJson<{ segs: Array<[boolean, number]> }>(
      mp,
      out,
      `
a.bgm_start(((523, 2), (0, 1), (659, 1)), tempo_ms=200, loop=False)
t = time.ticks_ms()
machine.LOG.clear()
for k in range(0, 120):
    a._pump(time.ticks_add(t, k * 10))
segs = []
for e in machine.LOG:
    if e[0] != "w":
        continue
    if segs and segs[-1][0] == e[2]:
        segs[-1][1] += e[1]
    else:
        segs.append([e[2], e[1]])
print("JSON:" + json.dumps({"segs": segs}))
`
    );
    // 第一個音 2 拍 × 200ms = 400ms → 85% = 340ms = 10880 bytes 發聲
    expect(r.segs[0][0]).toBe(true);
    expect(r.segs[0][1]).toBe(10880);
    // 斷音 60ms + 休止 200ms = 260ms 靜音
    expect(r.segs[1]).toEqual([false, 1920 + 6400]);
    // 第二個音 1 拍 → 170ms 發聲
    expect(r.segs[2]).toEqual([true, 5440]);
    // loop=False：播完即停止
    expect(runPyJson<boolean>(mp, out, 'print("JSON:" + json.dumps(a.bgm_playing()))')).toBe(false);
  });

  it('方波快取以整數週期相位累加，高音頻率誤差 < 0.5%（修正舊版 C6 約偏高 9%）', () => {
    const r = runPyJson<Array<[number, number]>>(
      mp,
      out,
      `
res = []
for f in (131, 262, 523, 1046, 1175, 1319):
    w = passport._build_square(f, 4000)
    n = len(w) // 2
    flips = 0
    prev = w[1] < 128
    for i in range(1, n):
        cur = w[i * 2 + 1] < 128
        if cur != prev:
            flips += 1
        prev = cur
    periods = (flips + 1) // 2
    res.append([f, periods * 16000 / n])
print("JSON:" + json.dumps(res))
`
    );
    for (const [target, actual] of r) {
      expect(Math.abs(actual - target) / target).toBeLessThan(0.005);
    }
  });

  it('bgm_stop 保留位置、bgm_resume 接續、bgm_restart 從頭', () => {
    const r = runPyJson<{ afterStop: number; resumed: boolean; afterRestart: number; playing: boolean }>(
      mp,
      out,
      `
a.bgm_start(((440, 1), (494, 1), (523, 1), (587, 1), (659, 1), (698, 1), (784, 1), (880, 1)), tempo_ms=100)
t = time.ticks_ms()
for k in range(0, 25):
    a._pump(time.ticks_add(t, k * 10))
a.bgm_stop()
idx_stop = a._bgm_idx
n_written = a._pump(time.ticks_add(t, 400))
a.bgm_resume()
resumed = a.bgm_playing() and a._bgm_idx == idx_stop
a.bgm_restart()
print("JSON:" + json.dumps({"afterStop": n_written, "resumed": resumed, "afterRestart": a._bgm_idx, "playing": a.bgm_playing()}))
`
    );
    expect(r.afterStop).toBe(0);
    expect(r.resumed).toBe(true);
    expect(r.afterRestart).toBe(0);
    expect(r.playing).toBe(true);
  });

  it('平台配樂優先：LLM 寫的 bgm_start / bgm_library 改播作品配樂；off 會靜音；None 會解除', () => {
    const r = runPyJson<Record<string, unknown>>(
      mp,
      out,
      `
passport._platform_setup((240, True, (330, 2, 0, 1)), {"adventure_hero": (214, (523, 1))}, None, None)
s1 = a.bgm_playing()
a.bgm_start(((100, 1),), tempo_ms=300)
first_after_llm = [a._bgm[0], a._bgm[1], a._bgm_tempo_ms]
lib_ok = a.bgm_library("adventure_hero")
first_after_lib = a._bgm[0]
passport._platform_setup("off", None, None, None)
a.bgm_start(((100, 1),))
off_playing = a.bgm_playing()
passport._platform_setup(None, None, None, None)
a.bgm_start(((100, 1),))
free_first = a._bgm[0]
passport._platform_setup(None, {"adventure_hero": (214, (523, 1, 0, 1))}, None, None)
lib2 = a.bgm_library("adventure_hero")
lib2_first = a._bgm[0]
missing = a.bgm_library("nope")
print("JSON:" + json.dumps({"s1": s1, "first": first_after_llm, "lib_ok": lib_ok, "first_lib": first_after_lib,
  "off": off_playing, "free": free_first, "lib2": lib2, "lib2_first": lib2_first, "missing": missing}))
`
    );
    expect(r.s1).toBe(true);
    expect(r.first).toEqual([330, 2, 240]);
    expect(r.lib_ok).toBe(true);
    expect(r.first_lib).toBe(330);
    expect(r.off).toBe(false);
    expect(r.free).toBe(100);
    expect(r.lib2).toBe(true);
    expect(r.lib2_first).toBe(523);
    expect(r.missing).toBe(false);
  });

  it('麥克風使用中背景音樂暫停讓出 I2S(0)，停用 300ms 後自動接續', () => {
    const r = runPyJson<{ during: number; after: number }>(
      mp,
      out,
      `
a.bgm_start(((440, 4),), tempo_ms=200)
passport.mic.level()
t = time.ticks_ms()
during = a._pump(t)
after = a._pump(time.ticks_add(t, 400))
print("JSON:" + json.dumps({"during": during, "after": after}))
`
    );
    expect(r.during).toBe(0);
    expect(r.after).toBeGreaterThan(0);
  });
});

describe('單檔 .py 前置區塊在「舊版 SDK」裝置上也不會出錯', () => {
  // tests/fixtures/passport_sdk_legacy_v0.py = 本次修改前（git HEAD）的實機 SDK，沒有 bgm_library / play_clip 等新 API
  const LEGACY_SDK = fs.readFileSync(path.resolve(__dirname, 'fixtures/passport_sdk_legacy_v0.py'), 'utf8');
  const CALL_ALL_NEW_APIS = `
r = []
r.append(a.bgm_library("boss_final"))
r.append(a.bgm_restart())
r.append(a.bgm_stop())
r.append(a.bgm_resume())
r.append(a.bgm_playing())
r.append(a.bgm_volume(50))
r.append(a.play_clip("snd_1"))
r.append(a.clip_playing())
r.append(a.stop_clip())
r.append(a.bgm_start(((100, 1),)))
print("JSON:" + json.dumps({"r": r, "notes": [list(x) for x in a._bgm_notes[:2]], "active": a._bgm_active}))
`;

  async function runLegacy(bundleInput: Parameters<typeof import('../src/services/mediaInjector').buildMediaBundle>[0], code: string) {
    const { buildMediaBundle, buildStandaloneMediaPreamble } = await import('../src/services/mediaInjector');
    const { preamble } = buildStandaloneMediaPreamble(code, buildMediaBundle(bundleInput));
    const { mp, out } = await loadNodeMicroPython();
    mp.FS.writeFile('/machine.py', FAKE_MACHINE_PY);
    mp.FS.writeFile('/es8311.py', FAKE_ES8311_PY);
    mp.FS.writeFile('/passport.py', LEGACY_SDK);
    mp.runPython(`import time, json, machine\nimport passport\na = passport.audio\n${preamble}`);
    return runPyJson<{ r: unknown[]; notes: number[][]; active: boolean }>(mp, out, CALL_ALL_NEW_APIS);
  }

  const track = {
    id: 't',
    name: '歌',
    tempoBpm: 125,
    steps: [523, null, 659, null, null, null, null, null, null, null, null, null, null, null, null, null],
    selected: true,
    createdAt: 1,
  };

  it('作品有配樂：補上新 API，所有呼叫都改播作品配樂（舊 bgm_start 格式 ≤8 拍）', async () => {
    const res = await runLegacy({ bgm: { kind: 'track', track } }, 'a.bgm_library("boss_final")');
    expect(res.r).toEqual([true, true, null, true, false, null, false, false, null, true]);
    expect(res.notes).toEqual([
      [523, 1],
      [0, 1],
    ]);
    expect(res.active).toBe(true);
  });

  it('作品取消音樂：bgm_start / bgm_library 都不出聲', async () => {
    const res = await runLegacy({ bgm: { kind: 'off' } }, '');
    expect(res.r[0]).toBe(false);
    expect(res.active).toBe(false);
  });

  it('沒有自選音樂：bgm_library 播放平台注入的旋律庫曲目，未知 id 回傳 False', async () => {
    const res = await runLegacy({}, 'a.bgm_library("boss_final")');
    expect(res.r[0]).toBe(true);
    // 沒有平台配樂時，LLM 自己的 bgm_start 照常（最後一個呼叫覆蓋為 100 Hz）
    expect(res.r[9]).toBeNull();
    expect(res.notes[0][0]).toBe(100);
    const unknown = await runLegacy({}, '');
    expect(unknown.r[0]).toBe(false);
  });
});

describe('firmware 錄音片段串流與平台注入模組', () => {
  it('play_clip 從檔案以 ≤1KB 分塊讀取寫入、sfx("coin") 自動改播「得分」錄音，播完背景音樂接續', async () => {
    const clip = new Uint8Array(3000).fill(7);
    const { mp, out } = await bootSdk({ 'snd_1.raw': clip });
    const r = runPyJson<{ playing0: boolean; clipBytes: number; maxWrite: number; bgmAfter: boolean; ended: boolean }>(
      mp,
      out,
      `
passport._platform_setup((200, True, (440, 1)), None, {"snd_1": ("snd_1.raw", 3000, "score")}, None)
a.sfx("coin")
playing0 = a.clip_playing()
t = time.ticks_ms()
machine.LOG.clear()
a._pump(t)
a._pump(t)
ws = [e for e in machine.LOG if e[0] == "w"]
clip_bytes = 0
for e in ws:
    clip_bytes += e[1]
ended = not a.clip_playing()
print("JSON:" + json.dumps({"playing0": playing0, "clipBytes": clip_bytes, "maxWrite": max(e[1] for e in ws), "bgmAfter": a.bgm_playing(), "ended": ended}))
`
    );
    expect(r.playing0).toBe(true);
    // 兩次幫浦共 2048 bytes：前 3000 bytes 片段尚未播完 → 全部來自片段
    expect(r.clipBytes).toBe(2048);
    expect(r.maxWrite).toBeLessThanOrEqual(1024);
    expect(r.ended).toBe(false);
    expect(r.bgmAfter).toBe(true);
  });

  it('找不到錄音時 play_clip 回傳 False 並以短嗶聲代替（不會丟例外）', async () => {
    const { mp, out } = await bootSdk();
    const r = runPyJson<{ ok: boolean; beeped: boolean }>(
      mp,
      out,
      `
machine.LOG.clear()
ok = a.play_clip("snd_4")
print("JSON:" + json.dumps({"ok": ok, "beeped": any(e[0] == "w" for e in machine.LOG)}))
`
    );
    expect(r.ok).toBe(false);
    expect(r.beeped).toBe(true);
  });

  it('import passport 時自動載入 platform_media.py（含 AUTOSTART 開機錄音）', async () => {
    const mediaPy = `BGM = (220, True, (523, 1, 659, 1))
LIBRARY = {}
CLIPS = {"snd_2": ("snd_2.raw", 64, "start")}
AUTOSTART = "snd_2"
`;
    const { mp, out } = await bootSdk({ 'platform_media.py': mediaPy, 'snd_2.raw': new Uint8Array(64).fill(1) });
    const r = runPyJson<{ lock: boolean; playing: boolean; clip: boolean; sfxMap: Record<string, string> }>(
      mp,
      out,
      'print("JSON:" + json.dumps({"lock": a._plat_lock, "playing": a.bgm_playing(), "clip": a.clip_playing(), "sfxMap": a._sfx_clip}))'
    );
    expect(r.lock).toBe(true);
    expect(r.playing).toBe(true);
    expect(r.clip).toBe(true);
    expect(r.sfxMap).toEqual({ start: 'snd_2' });
  });
});
