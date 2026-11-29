import { describe, expect, it } from 'vitest';
import { MELODY_CATEGORY_LABELS, MELODY_LIBRARY, findLibraryMelody, libraryMelodyToTrack } from '../src/data/melodyLibrary';
import { SDK_MAX_NOTES, STEPS_PER_SECTION, trackActiveNoteCount, trackToNotePairs } from '../src/services/bgmTrack';
import { formatAudioMediaBlock, formatMelodyLibraryBlock } from '../src/services/promptTemplates';

describe('內建原創旋律庫', () => {
  it('至少 16 首、id 唯一，且 8 種情境分類都有曲子', () => {
    expect(MELODY_LIBRARY.length).toBeGreaterThanOrEqual(16);
    const ids = MELODY_LIBRARY.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const cat of Object.keys(MELODY_CATEGORY_LABELS)) {
      expect(MELODY_LIBRARY.some((m) => m.category === cat)).toBe(true);
    }
    for (const id of ids) expect(id).toMatch(/^[a-z0-9_]+$/);
  });

  it('每段剛好 16 格、可解析、音域在掌機 80~4000 Hz 內、總音符數不超過 SDK 上限', () => {
    for (const mel of MELODY_LIBRARY) {
      for (const src of Object.values(mel.sections)) {
        expect(src!.trim().split(/\s+/)).toHaveLength(STEPS_PER_SECTION);
      }
      const track = libraryMelodyToTrack(mel);
      for (const sid of mel.order) expect(track.sections!.some((s) => s.id === sid)).toBe(true);
      const pairs = trackToNotePairs(track);
      expect(pairs.length).toBeLessThanOrEqual(SDK_MAX_NOTES);
      for (const [f] of pairs) {
        if (f > 0) {
          expect(f).toBeGreaterThanOrEqual(80);
          expect(f).toBeLessThanOrEqual(4000);
        }
      }
      expect(trackActiveNoteCount(track)).toBeGreaterThan(6);
    }
  });

  it('轉成音樂工坊軌道時記錄 libraryId，並可由 id 找回', () => {
    const t = libraryMelodyToTrack(MELODY_LIBRARY[0]);
    expect(t.libraryId).toBe(MELODY_LIBRARY[0].id);
    expect(findLibraryMelody('boss_final')?.category).toBe('boss');
    expect(findLibraryMelody('not_exist')).toBeUndefined();
  });

  it('提示詞：沒有自選音樂時列出旋律庫 id；有自選音樂時改為平台自動播放說明', () => {
    const lib = formatMelodyLibraryBlock();
    for (const m of MELODY_LIBRARY) expect(lib).toContain(`"${m.id}"`);
    expect(lib).toContain('bgm_library');
    const withTrack = formatAudioMediaBlock(libraryMelodyToTrack(MELODY_LIBRARY[2]), [
      { id: 'snd_1', name: '耶', tag: 'score', durationMs: 900 },
    ]);
    expect(withTrack).toContain('自動');
    expect(withTrack).not.toContain('BGM_NOTES =');
    expect(withTrack).not.toContain('"adventure_hero"');
    expect(withTrack).toContain('play_clip("snd_1")');
    expect(withTrack).toContain('sfx("coin")');
  });
});
