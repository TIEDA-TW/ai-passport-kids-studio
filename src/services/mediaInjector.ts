import { findLibraryMelody, libraryMelodyToTrack } from '../data/melodyLibrary';
import type { ProjectBgmChoice, ProjectRecording, RecordingTag } from '../types/app';
import { CLIP_SAMPLE_RATE, MAX_CLIPS_PER_PROJECT, pcmDurationMs } from './audioClip';
import { bpmToStepMs, trackActiveNoteCount, trackToPlatformBgm } from './bgmTrack';
import type { SimMediaPayload } from './simulatorClient';

// 平台決定性媒體注入（不依賴 LLM 記得寫音樂）
//
// 原則：
// 1. 不改寫 LLM 產生的 main.py（模擬器錯誤行號、修 Bug 的 >>> 標記都依賴原始行號）。
//    改為產生獨立的 platform_media.py；passport SDK（實機 passport.py 與模擬器墊片）在 import 時
//    自動載入它並呼叫 _platform_setup()，因此在任何使用者程式（含頂層 bgm_start）執行前就生效。
// 2. 衝突處理在 SDK 執行期決定：作品有指定配樂時，LLM 寫的 bgm_start / bgm_library 一律改播平台配樂；
//    作品明確「取消音樂」(off) 時，連舊程式寫死的 BGM_NOTES 也靜音；未設定時平台完全不介入。
// 3. 音樂選擇跟著作品（projectId）存，不寫進版本：換歌或取消後，所有舊版本（時光機）下次執行／匯出
//    都會套用目前的選擇，不必重新生成。
// 4. 產生點：模擬器執行、離屏驗證、.bin 打包、USB 同步、單檔 .py 匯出全部經過這裡。

export interface PlatformClipInfo {
  id: string;
  slot: number;
  name: string;
  tag: RecordingTag;
  fileName: string;
  byteLength: number;
  durationMs: number;
  pcm: Uint8Array;
}

export interface PlatformMediaBundle {
  bgm?: ProjectBgmChoice;
  clips: PlatformClipInfo[];
}

export interface PlatformMediaConfig {
  bgm: null | 'off' | { tempoMs: number; loop: boolean; flat: number[] };
  library: Record<string, { tempoMs: number; flat: number[] }>;
  clips: Record<string, { fileName: string; bytes: number; tag: RecordingTag }>;
  autostart: string | null;
}

export const EMPTY_MEDIA_BUNDLE: PlatformMediaBundle = { clips: [] };

export function clipIdForSlot(slot: number): string {
  return `snd_${slot}`;
}

export function buildMediaBundle(input: {
  bgm?: ProjectBgmChoice;
  recordings?: ProjectRecording[];
}): PlatformMediaBundle {
  const recs = [...(input.recordings || [])]
    .filter((r) => r.pcm && r.pcm.length >= 2 && r.slot >= 1 && r.slot <= MAX_CLIPS_PER_PROJECT)
    .sort((a, b) => a.slot - b.slot);
  const seen = new Set<number>();
  const clips: PlatformClipInfo[] = [];
  for (const r of recs) {
    if (seen.has(r.slot)) continue;
    seen.add(r.slot);
    // 位元組數必須是偶數（s16le），奇數尾端捨棄
    const pcm = r.pcm.length % 2 === 0 ? r.pcm : r.pcm.subarray(0, r.pcm.length - 1);
    clips.push({
      id: clipIdForSlot(r.slot),
      slot: r.slot,
      name: r.name,
      tag: r.tag,
      fileName: `snd_${r.slot}.raw`,
      byteLength: pcm.length,
      durationMs: pcmDurationMs(pcm, r.sampleRate || CLIP_SAMPLE_RATE),
      pcm,
    });
  }
  let bgm = input.bgm;
  if (bgm?.kind === 'track' && trackActiveNoteCount(bgm.track) === 0) bgm = undefined;
  return { bgm, clips };
}

const LIBRARY_CALL_RE = /bgm_library\(\s*(?:melody_id\s*=\s*)?["']([A-Za-z0-9_]+)["']/g;

export function extractLibraryIds(code: string): string[] {
  const ids = new Set<string>();
  for (const m of code.matchAll(LIBRARY_CALL_RE)) ids.add(m[1]);
  return Array.from(ids);
}

function codeCallsSfx(code: string, name: string): boolean {
  return new RegExp(`\\.sfx\\(\\s*["']${name}["']`).test(code);
}

function codeCallsClip(code: string, clip: PlatformClipInfo): boolean {
  const keys = [clip.id, String(clip.slot), clip.tag].map((k) => k.replace(/[^A-Za-z0-9_]/g, ''));
  const re = new RegExp(`play_clip\\(\\s*(?:["'](?:${keys.join('|')})["']|${clip.slot}\\s*\\))`);
  return re.test(code);
}

// 標籤 → 平台掛勾：得分→sfx("coin")、開始→sfx("start")、結束→sfx("gameover")（SDK 會自動改播錄音）
const TAG_SFX: Partial<Record<RecordingTag, string>> = { score: 'coin', start: 'start', gameover: 'gameover' };

// 「開始」錄音：若程式沒有在任何地方觸發（sfx("start") 或 play_clip），平台在開機時自動播放一次
export function resolveAutostartClip(code: string, bundle: PlatformMediaBundle): string | null {
  const startClip = bundle.clips.find((c) => c.tag === 'start');
  if (!startClip) return null;
  if (codeCallsSfx(code, 'start') || codeCallsClip(code, startClip)) return null;
  return startClip.id;
}

export function buildPlatformMediaConfig(
  code: string,
  bundle: PlatformMediaBundle,
  opts: { includeClips?: boolean } = {}
): PlatformMediaConfig {
  const includeClips = opts.includeClips !== false;
  let bgm: PlatformMediaConfig['bgm'] = null;
  if (bundle.bgm?.kind === 'off') bgm = 'off';
  else if (bundle.bgm?.kind === 'track') bgm = trackToPlatformBgm(bundle.bgm.track);

  // 只注入程式真的有呼叫的旋律庫曲目（節省裝置 RAM）；作品有自己的配樂時 SDK 會忽略，但仍保留資料
  const library: PlatformMediaConfig['library'] = {};
  for (const id of extractLibraryIds(code)) {
    const mel = findLibraryMelody(id);
    if (!mel) continue;
    const { flat } = trackToPlatformBgm(libraryMelodyToTrack(mel));
    library[id] = { tempoMs: bpmToStepMs(mel.tempoBpm), flat };
  }

  const clips: PlatformMediaConfig['clips'] = {};
  if (includeClips) {
    for (const c of bundle.clips) clips[c.id] = { fileName: c.fileName, bytes: c.byteLength, tag: c.tag };
  }
  return {
    bgm,
    library,
    clips,
    autostart: includeClips ? resolveAutostartClip(code, bundle) : null,
  };
}

function pyStr(s: string): string {
  return JSON.stringify(s.replace(/[^\x20-\x7e]/g, '_'));
}

function pyIntTuple(nums: number[]): string {
  const clean = nums.map((n) => String(Math.max(0, Math.round(n))));
  if (clean.length === 1) return `(${clean[0]},)`;
  return `(${clean.join(', ')})`;
}

// 只輸出 ASCII（避免字型子集化把平台檔也掃進去，也避免任何編碼問題）
export function renderPlatformMediaPy(cfg: PlatformMediaConfig): string {
  const lines: string[] = ['# AI Passport platform media (auto-generated by the web studio; do not edit)'];
  if (cfg.bgm === null) lines.push('BGM = None');
  else if (cfg.bgm === 'off') lines.push('BGM = "off"');
  else lines.push(`BGM = (${cfg.bgm.tempoMs}, ${cfg.bgm.loop ? 'True' : 'False'}, ${pyIntTuple(cfg.bgm.flat)})`);
  const libEntries = Object.entries(cfg.library).map(
    ([id, v]) => `    ${pyStr(id)}: (${v.tempoMs}, ${pyIntTuple(v.flat)}),`
  );
  lines.push(libEntries.length ? `LIBRARY = {\n${libEntries.join('\n')}\n}` : 'LIBRARY = {}');
  const clipEntries = Object.entries(cfg.clips).map(
    ([id, v]) => `    ${pyStr(id)}: (${pyStr(v.fileName)}, ${v.bytes}, ${pyStr(v.tag)}),`
  );
  lines.push(clipEntries.length ? `CLIPS = {\n${clipEntries.join('\n')}\n}` : 'CLIPS = {}');
  lines.push(`AUTOSTART = ${cfg.autostart ? pyStr(cfg.autostart) : 'None'}`);
  return `${lines.join('\n')}\n`;
}

// 模擬器：platform_media.py 文字 + 錄音 PCM
export function buildSimMediaPayload(code: string, bundle: PlatformMediaBundle): SimMediaPayload {
  const cfg = buildPlatformMediaConfig(code, bundle);
  const clips: Record<string, Uint8Array> = {};
  for (const c of bundle.clips) clips[c.id] = c.pcm;
  return { mediaPy: renderPlatformMediaPy(cfg), clips };
}

// 實機 .bin / USB 同步：永遠寫入 platform_media.py（即使沒有媒體，也用空設定覆蓋裝置上舊的檔案）
export function buildDeviceMediaFiles(
  code: string,
  bundle: PlatformMediaBundle
): Array<{ name: string; content: string | Uint8Array }> {
  const cfg = buildPlatformMediaConfig(code, bundle);
  const files: Array<{ name: string; content: string | Uint8Array }> = [
    { name: 'platform_media.py', content: renderPlatformMediaPy(cfg) },
  ];
  for (const c of bundle.clips) files.push({ name: c.fileName, content: c.pcm });
  return files;
}

// 單檔 .py（iPad 無線傳檔）：熱點上傳只會寫入 /main.py，無法另外傳 .raw 檔；
// 而 96 KB 的錄音若內嵌成字串，ESP32-C3（無 PSRAM）編譯時就會記憶體不足。
// 因此單檔匯出「保留背景音樂、略過錄音」（play_clip 會以短嗶聲代替），並回傳提示訊息給 UI。
export function buildStandaloneMediaPreamble(
  code: string,
  bundle: PlatformMediaBundle
): { preamble: string; warnings: string[] } {
  const cfg = buildPlatformMediaConfig(code, bundle, { includeClips: false });
  const warnings: string[] = [];
  if (bundle.clips.length > 0) {
    warnings.push(
      `單檔 .py 無法夾帶錄音（${bundle.clips.length} 段），實機會以短嗶聲代替；要聽到錄音請改用「下載 .bin」或 USB 同步`
    );
  }
  const bgmLit =
    cfg.bgm === null
      ? 'None'
      : cfg.bgm === 'off'
        ? '"off"'
        : `(${cfg.bgm.tempoMs}, ${cfg.bgm.loop ? 'True' : 'False'}, ${pyIntTuple(cfg.bgm.flat)})`;
  const libEntries = Object.entries(cfg.library)
    .map(([id, v]) => `${pyStr(id)}: (${v.tempoMs}, ${pyIntTuple(v.flat)})`)
    .join(', ');
  // 舊版 SDK 相容（裝置之前燒的 .bin 還沒有新音訊 API，學生改用 iPad 熱點只上傳 main.py）：
  // 在 audio 實例上補上新 API 的安全替代，避免 AttributeError；舊 bgm_start 上限 64 音、每音 8 拍
  const legacyPairs = (flat: number[]): string => {
    const pairs: string[] = [];
    for (let i = 0; i + 1 < flat.length && pairs.length < 64; i += 2) {
      pairs.push(`(${Math.max(0, Math.round(flat[i]))}, ${Math.max(1, Math.min(8, Math.round(flat[i + 1])))})`);
    }
    return pairs.length === 1 ? `(${pairs[0]},)` : `(${pairs.join(', ')})`;
  };
  const fallbackTrack =
    cfg.bgm && cfg.bgm !== 'off' ? `(${cfg.bgm.tempoMs}, ${legacyPairs(cfg.bgm.flat)})` : 'None';
  const fallbackLib = Object.entries(cfg.library)
    .map(([id, v]) => `${pyStr(id)}: (${v.tempoMs}, ${legacyPairs(v.flat)})`)
    .join(', ');
  // 每次都呼叫 _platform_setup 完整重設，避免裝置上殘留舊 .bin 的 platform_media.py 影響本作品
  const preamble = [
    '# --- AI Passport platform media (auto-generated) ---',
    'import passport as _pm_media',
    'if hasattr(_pm_media, "_platform_setup"):',
    `    _pm_media._platform_setup(${bgmLit}, {${libEntries}}, None, None)`,
    'else:',
    '    _pm_a = _pm_media.audio',
    '    _pm_bgm0 = _pm_a.bgm_start',
    `    _pm_track = ${fallbackTrack}`,
    `    _pm_lib = {${fallbackLib}}`,
    `    _pm_off = ${cfg.bgm === 'off' ? 'True' : 'False'}`,
    '    def _pm_play(*a, **k):',
    '        if _pm_track:',
    '            _pm_bgm0(_pm_track[1], tempo_ms=_pm_track[0], loop=True)',
    '            return True',
    '        return False',
    '    def _pm_library(melody_id="", *a, **k):',
    '        if _pm_track or _pm_off:',
    '            return _pm_play()',
    '        e = _pm_lib.get(str(melody_id))',
    '        if not e:',
    '            return False',
    '        _pm_bgm0(e[1], tempo_ms=e[0], loop=True)',
    '        return True',
    '    def _pm_clip(*a, **k):',
    '        _pm_a.beep(660, 60)',
    '        return False',
    '    if _pm_off or _pm_track:',
    '        _pm_a.bgm_start = _pm_play',
    '    _pm_a.bgm_restart = _pm_play',
    '    _pm_a.bgm_resume = _pm_play',
    '    _pm_a.bgm_library = _pm_library',
    '    _pm_a.bgm_playing = lambda *a, **k: False',
    '    _pm_a.bgm_volume = lambda *a, **k: None',
    '    _pm_a.play_clip = _pm_clip',
    '    _pm_a.clip_playing = lambda *a, **k: False',
    '    _pm_a.stop_clip = lambda *a, **k: None',
    '    _pm_play()',
    'del _pm_media',
    '# --- end platform media ---',
  ].join('\n');
  return { preamble, warnings };
}

export interface MediaAuditResult {
  warnings: string[];
  /** 平台已決定性掛勾的錄音 id（sfx 對應或開機自動播放） */
  hookedClipIds: string[];
}

// 生成後檢查：自訂錄音是否被呼叫、得分／結束錄音是否有對應的 sfx 觸發點
export function auditMediaUsage(code: string, bundle: PlatformMediaBundle): MediaAuditResult {
  const warnings: string[] = [];
  const hooked: string[] = [];
  const autostart = resolveAutostartClip(code, bundle);
  for (const c of bundle.clips) {
    if (codeCallsClip(code, c)) {
      hooked.push(c.id);
      continue;
    }
    const sfxName = TAG_SFX[c.tag];
    if (sfxName && codeCallsSfx(code, sfxName)) {
      hooked.push(c.id);
      continue;
    }
    if (c.id === autostart) {
      hooked.push(c.id);
      continue;
    }
    warnings.push(`錄音「${c.name}」目前遊戲裡還沒有用到，可以跟 AI 說「在○○的時候播放我的錄音 ${c.name}」`);
  }
  return { warnings, hookedClipIds: hooked };
}
