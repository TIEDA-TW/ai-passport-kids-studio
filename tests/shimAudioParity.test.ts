// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FAKE_ES8311_PY,
  FAKE_MACHINE_PY,
  loadNodeMicroPython,
  runPyJson,
  type NodeMp,
} from './helpers/micropythonNode';

// 模擬器墊片 (micropythonWorker.ts PASSPORT_SHIM_PY) 與實機 SDK 必須有相同的音訊 API 行為
const SDK_PY = fs.readFileSync(path.resolve(__dirname, '../firmware-base/passport_sdk.py'), 'utf8');

async function loadShimSource(): Promise<{ shim: string; defaultMedia: string }> {
  // Worker 模組頂層會設定 self.onmessage，Node 環境先補一個 self
  (globalThis as unknown as { self: unknown }).self = globalThis;
  const mod = await import('../src/services/micropythonWorker');
  return { shim: mod.PASSPORT_SHIM_PY, defaultMedia: mod.DEFAULT_PLATFORM_MEDIA_PY };
}

interface HostEvent {
  type: string;
  args: unknown[];
}

async function bootShim(mediaPy?: string): Promise<{ mp: NodeMp; out: string[]; events: HostEvent[] }> {
  const { shim, defaultMedia } = await loadShimSource();
  const { mp, out } = await loadNodeMicroPython();
  const events: HostEvent[] = [];
  const rec =
    (type: string) =>
    (...args: unknown[]) => {
      events.push({ type, args });
    };
  mp.registerJsModule('_passport_host', {
    pushJson: () => undefined,
    flush: () => undefined,
    setMuted: rec('setMuted'),
    beep: rec('beep'),
    beepDelayed: rec('beepDelayed'),
    sweep: rec('sweep'),
    bgmStartJson: rec('bgmStart'),
    bgmStop: rec('bgmStop'),
    bgmPause: rec('bgmPause'),
    bgmResume: rec('bgmResume'),
    bgmVolume: rec('bgmVolume'),
    playClip: rec('playClip'),
    stopClip: rec('stopClip'),
    micUsed: rec('micUsed'),
    getMicLevel: () => 42,
    storageGetJson: () => null,
    storageSetJson: () => undefined,
    startLoop: rec('startLoop'),
  });
  mp.FS.writeFile('/platform_media.py', mediaPy || defaultMedia);
  mp.FS.writeFile('/passport.py', shim);
  mp.runPython('import time, json\nimport passport\na = passport.audio');
  return { mp, out, events };
}

async function bootFirmware(files: Record<string, string | Uint8Array> = {}): Promise<{ mp: NodeMp; out: string[] }> {
  const { mp, out } = await loadNodeMicroPython();
  mp.FS.writeFile('/machine.py', FAKE_MACHINE_PY);
  mp.FS.writeFile('/es8311.py', FAKE_ES8311_PY);
  for (const [n, c] of Object.entries(files)) mp.FS.writeFile(`/${n}`, c);
  mp.FS.writeFile('/passport.py', SDK_PY);
  mp.runPython('import time, json, machine\nimport passport\na = passport.audio');
  return { mp, out };
}

// 同一段「遊戲程式」在兩邊執行，逐步比較公開 API 的回傳值與播放狀態
const SCENARIO = `
steps = []
def snap(label, ret=None):
    steps.append([label, ret, a.bgm_playing(), a.clip_playing()])
passport._platform_setup((240, True, (330, 2, 0, 1)), {}, {"snd_1": ("snd_1.raw", 3200, "score"), "snd_3": ("snd_3.raw", 3200, "custom")}, None)
snap("setup")
snap("llm_bgm_start", a.bgm_start(((100, 1),), tempo_ms=300))
snap("stop", a.bgm_stop())
snap("resume", a.bgm_resume())
snap("sfx_coin", a.sfx("coin"))
snap("stop_clip", a.stop_clip())
snap("clip_by_slot", a.play_clip(3))
snap("clip_by_tag", a.play_clip("score"))
snap("clip_missing", a.play_clip("snd_6"))
snap("library_locked", a.bgm_library("adventure_hero"))
snap("ids", a.clip_ids())
passport._platform_setup("off", None, None, None)
snap("off_setup")
snap("off_bgm_start", a.bgm_start(((440, 1),)))
passport._platform_setup(None, {"cute_kitten": (250, (698, 1, 0, 1))}, None, None)
snap("free_setup")
snap("free_library", a.bgm_library("cute_kitten"))
snap("free_missing_library", a.bgm_library("nope"))
snap("free_bgm_start", a.bgm_start(((440, 1), (0, 2))))
snap("mute", a.mute(True))
snap("clip_when_muted", a.play_clip("snd_1"))
print("JSON:" + json.dumps(steps))
`;

describe('模擬器墊片 ↔ 實機 SDK 音訊 API 一致性（MicroPython WASM）', () => {
  it('相同腳本得到相同的回傳值與 bgm_playing / clip_playing 狀態', async () => {
    const pcm = new Uint8Array(3200).fill(3);
    // 注意：同一時間只能操作最後載入的 MicroPython 實例（WASM 模組為單例），所以依序執行
    const fw = await bootFirmware({ 'snd_1.raw': pcm, 'snd_3.raw': pcm });
    const fwSteps = runPyJson<unknown[]>(fw.mp, fw.out, SCENARIO);
    const sim = await bootShim();
    const simSteps = runPyJson<unknown[]>(sim.mp, sim.out, SCENARIO);
    expect(simSteps).toEqual(fwSteps);
    // 健全性：確認腳本真的走過關鍵狀態
    const byLabel = Object.fromEntries((fwSteps as Array<[string, unknown, boolean, boolean]>).map((s) => [s[0], s]));
    expect(byLabel.setup[2]).toBe(true);
    expect(byLabel.stop[2]).toBe(false);
    expect(byLabel.resume[2]).toBe(true);
    expect(byLabel.sfx_coin[3]).toBe(true);
    expect(byLabel.clip_missing[1]).toBe(false);
    expect(byLabel.off_bgm_start[2]).toBe(false);
    expect(byLabel.free_library[1]).toBe(true);
    expect(byLabel.free_missing_library[1]).toBe(false);
    expect(byLabel.clip_when_muted[1]).toBe(false);
  });

  it('墊片把平台配樂送到主執行緒：LLM 的 bgm_start 改送平台音符、stop/resume 轉成 pause/resume', async () => {
    const { mp, out, events } = await bootShim(`BGM = (240, True, (330, 2, 0, 1))
LIBRARY = {}
CLIPS = {"snd_1": ("snd_1.raw", 3200, "score")}
AUTOSTART = None
`);
    runPyJson(mp, out, `
a.bgm_start(((100, 1),))
a.bgm_stop()
a.bgm_resume()
a.sfx("coin")
print("JSON:1")
`);
    const types = events.map((e) => e.type);
    // import 時平台自動播放 + LLM bgm_start 觸發從頭重播
    expect(types.filter((t) => t === 'bgmStart')).toHaveLength(2);
    const lastStart = [...events].reverse().find((e) => e.type === 'bgmStart')!;
    expect(JSON.parse(lastStart.args[0] as string)).toEqual([
      [330, 2],
      [0, 1],
    ]);
    expect(lastStart.args[1]).toBe(240);
    expect(types).toContain('bgmPause');
    expect(types).toContain('bgmResume');
    const clip = events.find((e) => e.type === 'playClip')!;
    expect(clip.args).toEqual(['snd_1', 100]);
  });

  it('端對端：mediaInjector 產生的 platform_media.py 在模擬器與實機 SDK 都能載入並生效', async () => {
    const { buildMediaBundle, buildPlatformMediaConfig, renderPlatformMediaPy, buildStandaloneMediaPreamble } =
      await import('../src/services/mediaInjector');
    const track = {
      id: 't',
      name: '歌',
      tempoBpm: 125,
      steps: [523, null, 659, null, null, null, null, null, null, null, null, null, null, null, null, null],
      selected: true,
      createdAt: 1,
    };
    const pcm = new Uint8Array(640).fill(5);
    const bundle = buildMediaBundle({
      bgm: { kind: 'track', track },
      recordings: [
        { id: 'r', projectId: 'p', slot: 2, name: '開始囉', tag: 'start', pcm, sampleRate: 16000, durationMs: 20, createdAt: 1 },
      ],
    });
    const code = 'import passport\npassport.audio.bgm_library("boss_final")\n';
    const mediaPy = renderPlatformMediaPy(buildPlatformMediaConfig(code, bundle));

    const fw = await bootFirmware({ 'platform_media.py': mediaPy, 'snd_2.raw': pcm });
    const fwState = runPyJson<Record<string, unknown>>(
      fw.mp,
      fw.out,
      'print("JSON:" + json.dumps({"lock": a._plat_lock, "first": a._bgm[0], "lib": sorted(a._library), "clip": a.clip_playing()}))'
    );
    expect(fwState).toEqual({ lock: true, first: 523, lib: ['boss_final'], clip: true });

    const sim = await bootShim(mediaPy);
    const simState = runPyJson<Record<string, unknown>>(
      sim.mp,
      sim.out,
      'print("JSON:" + json.dumps({"lock": a._plat_lock, "first": a._bgm[0], "lib": sorted(a._library), "clip": a.clip_playing()}))'
    );
    expect(simState).toEqual(fwState);
    expect(sim.events.find((e) => e.type === 'playClip')?.args[0]).toBe('snd_2');

    // 單檔 .py 前置區塊：可被 MicroPython 執行，並重設殘留的舊設定
    const { preamble } = buildStandaloneMediaPreamble(code, buildMediaBundle({ bgm: { kind: 'off' } }));
    runPyJson(sim.mp, sim.out, `${preamble}\nprint("JSON:1")`);
    const afterPre = runPyJson<Record<string, unknown>>(
      sim.mp,
      sim.out,
      'print("JSON:" + json.dumps({"lock": a._plat_lock, "n": a._bgm_n, "clips": a.clip_ids()}))'
    );
    expect(afterPre).toEqual({ lock: true, n: 0, clips: [] });
  });

  it('mic.level() 通知主執行緒暫停背景音樂（節流）', async () => {
    const { mp, out, events } = await bootShim();
    const lvl = runPyJson<number>(mp, out, 'v = passport.mic.level()\npassport.mic.level()\nprint("JSON:" + json.dumps(v))');
    expect(lvl).toBe(42);
    expect(events.filter((e) => e.type === 'micUsed')).toHaveLength(1);
  });
});
