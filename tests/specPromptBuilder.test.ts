import { describe, expect, it } from 'vitest';
import {
  EMPTY_GAME_SPEC,
  bgmTrackToPythonNotes,
  compileGameSpecToPrompt,
  hasAnySpecContent,
} from '../src/services/specPromptBuilder';
import type { CustomBgmTrack } from '../src/types/app';

describe('specPromptBuilder (進階結構化 Spec 與自彈音樂轉譯)', () => {
  it('將 6 大維度結構化遊戲設計書整合成完整 Spec 提示詞與按鍵提示', () => {
    expect(hasAnySpecContent(EMPTY_GAME_SPEC)).toBe(false);

    const spec = {
      genre: '閃躲接寶物',
      characters: '奶油小金魚對抗大白鯊',
      controlsUp: '往上游泳',
      controlsOk: '衝刺加速',
      controlsDown: '往下潛水',
      rules: '吃到小餅乾+10分、3顆愛心',
      world: '深藍海底世界',
      specialFx: '撞擊震動＋星星火花',
    };
    expect(hasAnySpecContent(spec)).toBe(true);

    const compiled = compileGameSpecToPrompt(spec);
    expect(compiled.promptText).toContain('【1. 遊戲類型與核心玩法】');
    expect(compiled.promptText).toContain('【2. 主角、敵人與道具設計】');
    expect(compiled.promptText).toContain('【3. 按鍵操作規格】');
    expect(compiled.promptText).toContain('▲ UP 鍵：往上游泳');
    expect(compiled.promptText).toContain('【4. 得分、生命值與勝負條件】');
    expect(compiled.promptText).toContain('【5. 舞台場景與畫面氣氛】');
    expect(compiled.promptText).toContain('【6. 特別機關、音效與特效】');
    expect(compiled.buttonHints).toEqual({
      up: '往上游泳',
      ok: '衝刺加速',
      down: '往下潛水',
    });
  });

  it('正確將 16 拍自彈音符陣列壓縮成 MicroPython BGM tuple 字面值與拍速', () => {
    const track: CustomBgmTrack = {
      id: 't1',
      name: '海洋進行曲',
      tempoBpm: 120,
      steps: [523, 659, 784, null, null, 523, null, null, 440, 523, null, null, null, null, null, null],
      selected: true,
      createdAt: 1,
    };

    const out = bgmTrackToPythonNotes(track);
    expect(out.activeNoteCount).toBe(6);
    expect(out.tempoMs).toBe(250);
    expect(out.notesLiteral.startsWith('(')).toBe(true);
    expect(out.notesLiteral).toContain('(523, 1)');
    expect(out.notesLiteral).toContain('(0, 2)');
  });
});
