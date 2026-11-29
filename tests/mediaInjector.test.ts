import { describe, expect, it } from 'vitest';
import { libraryMelodyToTrack, MELODY_LIBRARY } from '../src/data/melodyLibrary';
import { buildMergedFirmwareFromBase, getVfsSourceFiles, packageStandalonePy } from '../src/services/binPackager';
import { extractFat12Files } from '../src/services/fat12Builder';
import {
  auditMediaUsage,
  buildDeviceMediaFiles,
  buildMediaBundle,
  buildPlatformMediaConfig,
  buildSimMediaPayload,
  buildStandaloneMediaPreamble,
  extractLibraryIds,
  renderPlatformMediaPy,
  resolveAutostartClip,
} from '../src/services/mediaInjector';
import type { CustomBgmTrack, ProjectRecording, RecordingTag } from '../src/types/app';

const track: CustomBgmTrack = {
  id: 'bgm_x',
  name: '我的歌',
  tempoBpm: 125,
  steps: [523, null, 659, null, null, null, null, null, null, null, null, null, null, null, null, null],
  selected: true,
  createdAt: 1,
};

function rec(slot: number, tag: RecordingTag, bytes = 3200, name = `聲音${slot}`): ProjectRecording {
  const pcm = new Uint8Array(bytes);
  for (let i = 0; i < bytes; i++) pcm[i] = (i * 7 + slot) & 0xff;
  return { id: `r${slot}`, projectId: 'p1', slot, name, tag, pcm, sampleRate: 16000, durationMs: bytes / 32, createdAt: slot };
}

const LLM_CODE_WITH_OWN_BGM = `import passport
BGM_NOTES = ((262, 1), (294, 1))
passport.audio.bgm_start(BGM_NOTES, tempo_ms=200, loop=True)
def on_button(btn, ev):
    passport.audio.sfx("coin")
passport.start(None, on_button)
`;

describe('mediaInjector 平台決定性媒體注入', () => {
  it('沒有任何媒體：BGM = None（平台不介入），但仍產生 platform_media.py 覆蓋裝置舊設定', () => {
    const bundle = buildMediaBundle({});
    const cfg = buildPlatformMediaConfig('import passport', bundle);
    expect(cfg.bgm).toBeNull();
    const files = buildDeviceMediaFiles('import passport', bundle);
    expect(files.map((f) => f.name)).toEqual(['platform_media.py']);
    expect(files[0].content).toContain('BGM = None');
    expect(files[0].content).toContain('CLIPS = {}');
  });

  it('作品選了音樂：不論 LLM 是否自己寫了 bgm_start，都注入作品配樂（SDK 執行期再以平台配樂優先）', () => {
    const bundle = buildMediaBundle({ bgm: { kind: 'track', track } });
    const cfg = buildPlatformMediaConfig(LLM_CODE_WITH_OWN_BGM, bundle);
    expect(cfg.bgm).toEqual({ tempoMs: 240, loop: true, flat: [523, 1, 0, 1, 659, 1, 0, 13] });
    const py = renderPlatformMediaPy(cfg);
    expect(py).toContain('BGM = (240, True, (523, 1, 0, 1, 659, 1, 0, 13))');
    // 不改寫 LLM 程式碼（行號不位移）
    const sim = buildSimMediaPayload(LLM_CODE_WITH_OWN_BGM, bundle);
    expect(sim.mediaPy).toBe(py);
  });

  it('換歌：同一份程式碼（含時光機舊版本）不必重新生成，下一次注入就是新歌', () => {
    const oldVersionCode = 'import passport\npassport.start()';
    const newVersionCode = LLM_CODE_WITH_OWN_BGM;
    const song2 = libraryMelodyToTrack(MELODY_LIBRARY[4]);
    const b1 = buildMediaBundle({ bgm: { kind: 'track', track } });
    const b2 = buildMediaBundle({ bgm: { kind: 'track', track: song2 } });
    const cfgOld = buildPlatformMediaConfig(oldVersionCode, b2);
    const cfgNew = buildPlatformMediaConfig(newVersionCode, b2);
    expect(cfgOld.bgm).toEqual(cfgNew.bgm);
    expect(buildPlatformMediaConfig(oldVersionCode, b1).bgm).not.toEqual(cfgOld.bgm);
  });

  it('取消音樂：off 會讓 SDK 連 LLM 寫死的 BGM_NOTES 一起靜音；空白軌道視為未設定', () => {
    const cfg = buildPlatformMediaConfig(LLM_CODE_WITH_OWN_BGM, buildMediaBundle({ bgm: { kind: 'off' } }));
    expect(cfg.bgm).toBe('off');
    expect(renderPlatformMediaPy(cfg)).toContain('BGM = "off"');
    const empty = buildMediaBundle({
      bgm: { kind: 'track', track: { ...track, steps: new Array(16).fill(null) } },
    });
    expect(empty.bgm).toBeUndefined();
  });

  it('旋律庫：只注入程式真的有呼叫且存在的 id', () => {
    const code = `passport.audio.bgm_library("space_drift")\nx = 1\npassport.audio.bgm_library('nope_id')\n`;
    expect(extractLibraryIds(code)).toEqual(['space_drift', 'nope_id']);
    const cfg = buildPlatformMediaConfig(code, buildMediaBundle({}));
    expect(Object.keys(cfg.library)).toEqual(['space_drift']);
    expect(cfg.library.space_drift.flat.length % 2).toBe(0);
    expect(renderPlatformMediaPy(cfg)).toMatch(/"space_drift": \(\d+, \(/);
  });

  it('錄音：最多 6 段、依槽號命名 snd_<n>.raw、輸出全 ASCII（中文名稱不進裝置檔）', () => {
    const bundle = buildMediaBundle({ recordings: [rec(2, 'gameover'), rec(1, 'score'), rec(9, 'custom')] });
    expect(bundle.clips.map((c) => c.id)).toEqual(['snd_1', 'snd_2']);
    const files = buildDeviceMediaFiles('', bundle);
    expect(files.map((f) => f.name)).toEqual(['platform_media.py', 'snd_1.raw', 'snd_2.raw']);
    const py = files[0].content as string;
    expect(py).toContain('"snd_1": ("snd_1.raw", 3200, "score")');
    expect(/^[\x00-\x7f]*$/.test(py)).toBe(true);
  });

  it('「開始」錄音：程式沒有觸發時平台開機自動播放；有 sfx("start") 就交給程式', () => {
    const bundle = buildMediaBundle({ recordings: [rec(3, 'start')] });
    expect(resolveAutostartClip('passport.start()', bundle)).toBe('snd_3');
    expect(resolveAutostartClip('passport.audio.sfx("start")', bundle)).toBeNull();
    expect(resolveAutostartClip('passport.audio.play_clip("snd_3")', bundle)).toBeNull();
    expect(renderPlatformMediaPy(buildPlatformMediaConfig('', bundle))).toContain('AUTOSTART = "snd_3"');
  });

  it('生成後檢查：自訂錄音沒被呼叫、得分錄音沒有 sfx("coin") 時提出提醒', () => {
    const bundle = buildMediaBundle({
      recordings: [rec(1, 'score', 3200, '耶'), rec(2, 'custom', 3200, '跳跳'), rec(3, 'start'), rec(4, 'gameover')],
    });
    const none = auditMediaUsage('passport.start()', bundle);
    expect(none.warnings).toHaveLength(3); // 開始錄音由平台自動播放，不提醒
    expect(none.hookedClipIds).toEqual(['snd_3']);
    const good = auditMediaUsage(
      'a.sfx("coin")\na.play_clip("snd_2")\na.sfx("gameover")\n',
      bundle
    );
    expect(good.warnings).toEqual([]);
  });

  it('單檔 .py：保留背景音樂、略過錄音並回傳降級提示；前置區塊呼叫 _platform_setup 完整重設', () => {
    const bundle = buildMediaBundle({ bgm: { kind: 'track', track }, recordings: [rec(1, 'score')] });
    const { preamble, warnings } = buildStandaloneMediaPreamble('a.bgm_library("cute_kitten")', bundle);
    expect(preamble).toContain('_platform_setup((240, True, (523, 1, 0, 1, 659, 1, 0, 13)), {"cute_kitten": (');
    expect(preamble).toContain(', None, None)');
    expect(warnings[0]).toContain('.bin');
    const out = packageStandalonePy('測試', 'import passport\npassport.start()', undefined, bundle);
    expect(out.content.indexOf('_platform_setup')).toBeLessThan(out.content.indexOf('passport.start()'));
    expect(out.warnings).toHaveLength(1);
    // 沒有媒體也要重設（避免殘留舊 .bin 的 platform_media.py）
    const plain = packageStandalonePy('x', 'import passport', undefined);
    expect(plain.content).toContain('_platform_setup(None, {}, None, None)');
    expect(plain.warnings).toEqual([]);
  });
});

describe('FAT12 打包內含聲音檔（可反解析）', () => {
  it('.bin 的 VFS 內有 platform_media.py 與 snd_N.raw，內容逐位元組一致', () => {
    const bundle = buildMediaBundle({
      bgm: { kind: 'track', track },
      recordings: [rec(1, 'score', 96000), rec(6, 'custom', 5000)],
    });
    const fakeBase = new Uint8Array(64 * 1024).fill(0x11);
    const { vfsTrimmedBin } = buildMergedFirmwareFromBase(fakeBase, 'import passport\n', undefined, bundle);
    const files = extractFat12Files(vfsTrimmedBin);
    expect(files['snd_1.raw']).toEqual(bundle.clips[0].pcm);
    expect(files['snd_6.raw']).toEqual(bundle.clips[1].pcm);
    const mediaPy = new TextDecoder().decode(files['platform_media.py']);
    expect(mediaPy).toContain('"snd_6": ("snd_6.raw", 5000, "custom")');
    expect(mediaPy).toContain('BGM = (240, True,');
    // USB 同步用的檔案清單同樣包含二進位錄音
    const vfs = getVfsSourceFiles('import passport\n', undefined, bundle);
    expect(vfs.find((f) => f.name === 'snd_1.raw')?.content).toBeInstanceOf(Uint8Array);
  });
});
