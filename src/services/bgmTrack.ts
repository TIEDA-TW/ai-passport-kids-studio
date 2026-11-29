import type { BgmSection, BgmSectionId, CustomBgmTrack } from '../types/app';

// 背景音樂軌道資料模型與音符轉換（音樂工坊、旋律庫、平台注入共用）
//
// 資料模型：一首歌 = 最多 4 段（A/B/C/D）× 每段 16 格 + 播放順序（例如 A A B C，最多 8 段）。
// 每格可以是：音（頻率 Hz）、休止（null）、或「延音」（ties[i] = true，延續前一格的音形成長音）。
// 轉成 SDK 格式時會變成 (頻率, 拍數) 序列：連續延音合併成一個長拍、連續休止也會合併。

export const STEPS_PER_SECTION = 16;
export const MAX_SECTIONS = 4;
export const MAX_ORDER_LENGTH = 8;
export const SECTION_IDS: BgmSectionId[] = ['A', 'B', 'C', 'D'];

// SDK 上限（passport_sdk.py 與模擬器墊片 _BGM_MAX_NOTES / _BGM_MAX_BEATS 必須一致）
// 4 段 × 16 格 × 播放順序最多 8 段 = 128 格，最壞情況（每格都是不同音）就是 128 個音。
export const SDK_MAX_NOTES = 128;
export const SDK_MAX_BEATS = 16;

const NOTE_OFFSETS: Record<string, number> = {
  C: -9,
  D: -7,
  E: -5,
  F: -4,
  G: -2,
  A: 0,
  B: 2,
};

// 音名（C4、F#5、Bb3）轉為等律頻率（四捨五入到整數 Hz，A4 = 440）
export function noteNameToFreq(name: string): number | null {
  const m = name.trim().match(/^([A-Ga-g])([#b]?)(-?\d)$/);
  if (!m) return null;
  const letter = m[1].toUpperCase();
  let semis = NOTE_OFFSETS[letter];
  if (m[2] === '#') semis += 1;
  if (m[2] === 'b') semis -= 1;
  const octave = Number(m[3]);
  semis += (octave - 4) * 12;
  return Math.round(440 * Math.pow(2, semis / 12));
}

// 由頻率反查最接近的音名（供 UI 顯示與測試）
export function freqToNoteName(freq: number): string {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const midi = Math.round(69 + 12 * Math.log2(freq / 440));
  const octave = Math.floor(midi / 12) - 1;
  return `${names[((midi % 12) + 12) % 12]}${octave}`;
}

// 旋律字串解析：以空白分隔，每個記號佔一格
//   C5 / F#4 = 音；"." = 休止；"-" = 延續前一格（長音）
// 例："C5 - E5 G5 . G5 - -" → 8 格
export function parseMelodyString(src: string): { steps: Array<number | null>; ties: boolean[] } {
  const steps: Array<number | null> = [];
  const ties: boolean[] = [];
  for (const tok of src.trim().split(/\s+/).filter(Boolean)) {
    if (tok === '.') {
      steps.push(null);
      ties.push(false);
    } else if (tok === '-') {
      steps.push(null);
      ties.push(true);
    } else {
      const f = noteNameToFreq(tok);
      if (f === null) throw new Error(`無法解析的音符記號：${tok}`);
      steps.push(f);
      ties.push(false);
    }
  }
  return { steps, ties };
}

function padSection(id: BgmSectionId, steps: Array<number | null>, ties?: boolean[]): BgmSection {
  const outSteps: Array<number | null> = [];
  const outTies: boolean[] = [];
  for (let i = 0; i < STEPS_PER_SECTION; i++) {
    const v = steps[i];
    outSteps.push(typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : null);
    outTies.push(Boolean(ties?.[i]) && !(typeof v === 'number' && v > 0));
  }
  return { id, steps: outSteps, ties: outTies };
}

export function createEmptySection(id: BgmSectionId): BgmSection {
  return padSection(id, [], []);
}

// 向下相容：把 v1（只有 16 格 steps）或任何不完整資料正規化成 v2（sections + order）
export function normalizeBgmTrack(track: CustomBgmTrack): {
  sections: BgmSection[];
  order: BgmSectionId[];
} {
  let sections: BgmSection[];
  if (Array.isArray(track.sections) && track.sections.length > 0) {
    const seen = new Set<BgmSectionId>();
    sections = [];
    for (const s of track.sections) {
      if (!s || !SECTION_IDS.includes(s.id) || seen.has(s.id)) continue;
      seen.add(s.id);
      sections.push(padSection(s.id, s.steps || [], s.ties));
      if (sections.length >= MAX_SECTIONS) break;
    }
    if (sections.length === 0) sections = [padSection('A', track.steps || [])];
  } else {
    // v1 舊資料：steps 可能超過或不足 16 格，超過部分依序切成 B/C/D 段
    const raw = Array.isArray(track.steps) ? track.steps : [];
    sections = [];
    for (let i = 0; i < Math.max(1, Math.ceil(raw.length / STEPS_PER_SECTION)) && i < MAX_SECTIONS; i++) {
      sections.push(padSection(SECTION_IDS[i], raw.slice(i * STEPS_PER_SECTION, (i + 1) * STEPS_PER_SECTION)));
    }
  }
  const available = new Set(sections.map((s) => s.id));
  let order = (Array.isArray(track.order) ? track.order : []).filter((id) => available.has(id));
  if (order.length === 0) order = sections.map((s) => s.id);
  order = order.slice(0, MAX_ORDER_LENGTH);
  return { sections, order };
}

// 依播放順序展開所有格子
export function flattenTrackCells(track: CustomBgmTrack): Array<{ freq: number | null; tie: boolean }> {
  const { sections, order } = normalizeBgmTrack(track);
  const byId = new Map(sections.map((s) => [s.id, s]));
  const cells: Array<{ freq: number | null; tie: boolean }> = [];
  for (const id of order) {
    const sec = byId.get(id);
    if (!sec) continue;
    for (let i = 0; i < STEPS_PER_SECTION; i++) {
      cells.push({ freq: sec.steps[i] ?? null, tie: Boolean(sec.ties?.[i]) });
    }
  }
  return cells;
}

// 轉為 SDK 的 (頻率, 拍數) 序列；0 = 休止
// - 延音格併入前一個音（休止後的延音視為休止）
// - 連續休止合併（每組最多 SDK_MAX_BEATS 拍）
// - 超過 SDK_MAX_BEATS 的長音會切成兩個音（會重新起音，極少發生）
export function trackToNotePairs(track: CustomBgmTrack): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  for (const cell of flattenTrackCells(track)) {
    const last = pairs[pairs.length - 1];
    if (cell.freq !== null) {
      pairs.push([Math.max(80, Math.min(4000, cell.freq)), 1]);
    } else if (last && (cell.tie || last[0] === 0) && last[1] < SDK_MAX_BEATS) {
      last[1] += 1;
    } else if (cell.tie && last && last[0] > 0) {
      pairs.push([last[0], 1]);
    } else {
      pairs.push([0, 1]);
    }
  }
  return pairs.slice(0, SDK_MAX_NOTES);
}

export function trackActiveNoteCount(track: CustomBgmTrack): number {
  return flattenTrackCells(track).filter((c) => c.freq !== null).length;
}

// 每一格 = 八分音符（半拍）；與舊版 bgmTrackToPythonNotes 相同換算
export function bpmToStepMs(bpm: number): number {
  const clean = Math.max(60, Math.min(200, Math.round(bpm || 120)));
  return Math.max(100, Math.min(450, Math.round(60000 / clean / 2)));
}

// 平台注入用：扁平化 (f, b, f, b, ...) 整數序列，裝置端直接存成 array('H')，比 tuple-of-tuple 省記憶體
export function trackToPlatformBgm(track: CustomBgmTrack): {
  tempoMs: number;
  loop: boolean;
  flat: number[];
} {
  const flat: number[] = [];
  for (const [f, b] of trackToNotePairs(track)) flat.push(f, b);
  return { tempoMs: bpmToStepMs(track.tempoBpm), loop: true, flat };
}

// 儲存前把第一段寫回 steps，讓只認得 v1 的舊程式仍能讀取
export function withLegacySteps(track: CustomBgmTrack): CustomBgmTrack {
  const { sections, order } = normalizeBgmTrack(track);
  return { ...track, sections, order, steps: [...sections[0].steps] };
}

// 總格數（播放順序展開後）
export function trackTotalCells(track: CustomBgmTrack): number {
  return normalizeBgmTrack(track).order.length * STEPS_PER_SECTION;
}
