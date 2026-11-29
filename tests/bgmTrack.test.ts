import { describe, expect, it } from 'vitest';
import {
  SDK_MAX_BEATS,
  SDK_MAX_NOTES,
  bpmToStepMs,
  freqToNoteName,
  noteNameToFreq,
  normalizeBgmTrack,
  parseMelodyString,
  trackActiveNoteCount,
  trackToNotePairs,
  trackToPlatformBgm,
  withLegacySteps,
} from '../src/services/bgmTrack';
import { bgmTrackToPythonNotes } from '../src/services/specPromptBuilder';
import type { CustomBgmTrack } from '../src/types/app';

function v1Track(steps: Array<number | null>): CustomBgmTrack {
  return { id: 'v1', name: '舊曲', tempoBpm: 120, steps, selected: true, createdAt: 1 };
}

describe('bgmTrack 音符轉換', () => {
  it('音名 ↔ 頻率（等律、A4=440）', () => {
    expect(noteNameToFreq('A4')).toBe(440);
    expect(noteNameToFreq('C4')).toBe(262);
    expect(noteNameToFreq('C5')).toBe(523);
    expect(noteNameToFreq('E3')).toBe(165);
    expect(noteNameToFreq('F#4')).toBe(370);
    expect(noteNameToFreq('Bb3')).toBe(233);
    expect(noteNameToFreq('H2')).toBeNull();
    expect(freqToNoteName(523)).toBe('C5');
    expect(freqToNoteName(370)).toBe('F#4');
  });

  it('旋律字串解析：音／休止／延音', () => {
    const r = parseMelodyString('C5 - . E5');
    expect(r.steps).toEqual([523, null, null, 659]);
    expect(r.ties).toEqual([false, true, false, false]);
    expect(() => parseMelodyString('C5 X9')).toThrow();
  });

  it('向下相容 v1（16 格 steps）：轉成單段 A、播放順序 [A]，與舊版輸出一致', () => {
    const t = v1Track([523, 659, 784, null, null, 523, null, null, 440, 523, null, null, null, null, null, null]);
    const norm = normalizeBgmTrack(t);
    expect(norm.sections).toHaveLength(1);
    expect(norm.sections[0].id).toBe('A');
    expect(norm.order).toEqual(['A']);
    expect(trackToNotePairs(t)).toEqual([
      [523, 1],
      [659, 1],
      [784, 1],
      [0, 2],
      [523, 1],
      [0, 2],
      [440, 1],
      [523, 1],
      [0, 6],
    ]);
    expect(bgmTrackToPythonNotes(t).tempoMs).toBe(250);
  });

  it('v1 超過 16 格的舊資料會切成 B/C/D 段；不足補休止', () => {
    const steps = new Array(40).fill(null).map((_, i) => (i % 2 === 0 ? 440 : null));
    const norm = normalizeBgmTrack(v1Track(steps));
    expect(norm.sections.map((s) => s.id)).toEqual(['A', 'B', 'C']);
    expect(norm.sections[2].steps).toHaveLength(16);
    expect(norm.order).toEqual(['A', 'B', 'C']);
  });

  it('v2：多段＋播放順序＋長音合併成拍數', () => {
    const t: CustomBgmTrack = {
      ...v1Track([]),
      sections: [
        { id: 'A', ...parseMelodyString('C5 - - . E5 . . . . . . . . . . .') },
        { id: 'B', ...parseMelodyString('G5 - - - - - - - - - - - - - - -') },
      ],
      order: ['A', 'A', 'B'],
    };
    const pairs = trackToNotePairs(t);
    // A：C5 3 拍、休止 1、E5 1、休止 11；A 重複；B：G5 16 拍
    expect(pairs.slice(0, 4)).toEqual([
      [523, 3],
      [0, 1],
      [659, 1],
      [0, 11],
    ]);
    expect(pairs[pairs.length - 1]).toEqual([784, 16]);
    expect(trackActiveNoteCount(t)).toBe(5);
    const plat = trackToPlatformBgm(t);
    expect(plat.flat.length).toBe(pairs.length * 2);
    expect(plat.loop).toBe(true);
  });

  it('超過 16 拍的長音拆成兩個音；每組拍數不超過 SDK 上限，總數不超過 128 個音', () => {
    const t: CustomBgmTrack = {
      ...v1Track([]),
      sections: [
        { id: 'A', ...parseMelodyString('C5 - - - - - - - - - - - - - - -') },
        { id: 'B', ...parseMelodyString('- - - - . . . . . . . . . . . .') },
      ],
      order: ['A', 'B'],
    };
    const pairs = trackToNotePairs(t);
    expect(pairs[0]).toEqual([523, 16]);
    expect(pairs[1]).toEqual([523, 4]);
    for (const [, b] of pairs) expect(b).toBeLessThanOrEqual(SDK_MAX_BEATS);

    // 最壞情況：8 段 × 16 格每格不同音 = 128 個音（剛好等於上限）
    const busy = 'C5 D5 E5 F5 G5 A5 B5 C6 C5 D5 E5 F5 G5 A5 B5 C6';
    const worst: CustomBgmTrack = {
      ...v1Track([]),
      sections: [{ id: 'A', ...parseMelodyString(busy) }],
      order: ['A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A'],
    };
    expect(normalizeBgmTrack(worst).order).toHaveLength(8);
    expect(trackToNotePairs(worst)).toHaveLength(SDK_MAX_NOTES);
  });

  it('速度換算（每格 = 八分音符）與 withLegacySteps 寫回第一段', () => {
    expect(bpmToStepMs(95)).toBe(316);
    expect(bpmToStepMs(125)).toBe(240);
    expect(bpmToStepMs(155)).toBe(194);
    const t = withLegacySteps({
      ...v1Track([]),
      sections: [{ id: 'B', ...parseMelodyString('E5 . . . . . . . . . . . . . . .') }],
    });
    expect(t.steps[0]).toBe(659);
    expect(t.order).toEqual(['B']);
  });
});
